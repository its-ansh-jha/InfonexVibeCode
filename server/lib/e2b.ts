import { Sandbox } from '@e2b/code-interpreter';
import { captureScreenshotMachine } from './screenshotMachine';

const E2B_API_KEY = process.env.E2B_API_KEY!;

export interface SandboxInfo {
  sandboxId: string;
  url: string;
}

export interface ExecutionResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  error?: string;
}

interface SandboxEntry {
  sandbox: Sandbox;
  lastAccessTime: number;
  createdAt: number;
}

const activeSandboxes = new Map<string, SandboxEntry>();
const heartbeatIntervals = new Map<string, NodeJS.Timeout>();

// Projects whose sandbox was silently recreated mid-session
// (files and processes are gone — agent must stop and tell the user)
const recreatedProjects = new Set<string>();

/** Returns true (and clears the flag) if this project's sandbox was recreated since the last check */
export function wasSandboxRecreated(projectId: string): boolean {
  if (recreatedProjects.has(projectId)) {
    recreatedProjects.delete(projectId);
    return true;
  }
  return false;
}

// Sandbox max lifetime: 20 hours
const SANDBOX_MAX_LIFETIME = 20 * 60 * 60 * 1000;
// Sandbox max idle time: 1 hour
const SANDBOX_MAX_IDLE_TIME = 60 * 60 * 1000;
// E2B-side inactivity timeout: 1 hour. The heartbeat keeps resetting this
// while the sandbox is tracked, so E2B only kills it after a genuine hour
// of us not touching it (e.g. server crashed or entry was dropped).
const SANDBOX_E2B_TIMEOUT = 60 * 60 * 1000;

export async function createSandbox(projectId: string): Promise<SandboxInfo> {
  try {
    const templateId = process.env.E2B_TEMPLATE_ID;
    const sandboxOpts = { apiKey: E2B_API_KEY, timeoutMs: SANDBOX_E2B_TIMEOUT };
    const sandbox = templateId
      ? await Sandbox.create(templateId, sandboxOpts)
      : await Sandbox.create(sandboxOpts);

    const now = Date.now();
    activeSandboxes.set(projectId, {
      sandbox,
      lastAccessTime: now,
      createdAt: now,
    });

    startHeartbeat(projectId);

    console.log(`[E2B] Created sandbox ${sandbox.sandboxId} for project ${projectId} (template: ${templateId || 'default'}, 1h inactivity timeout)`);

    return {
      sandboxId: sandbox.sandboxId,
      url: `https://${sandbox.getHost(3000)}`,
    };
  } catch (error: any) {
    throw new Error(`Failed to create E2B sandbox: ${error.message}`);
  }
}

function startHeartbeat(projectId: string): void {
  stopHeartbeat(projectId);

  const interval = setInterval(async () => {
    const entry = activeSandboxes.get(projectId);
    if (!entry) {
      stopHeartbeat(projectId);
      return;
    }

    try {
      await entry.sandbox.commands.run('echo heartbeat', { timeoutMs: 10000 });
      // Reset E2B's inactivity countdown so an actively-tracked sandbox
      // only dies after a genuine hour without us (heartbeat stops when
      // the entry is dropped).
      await entry.sandbox.setTimeout(SANDBOX_E2B_TIMEOUT).catch(() => {});
      entry.lastAccessTime = Date.now();
    } catch (err: any) {
      console.warn(`[E2B] Heartbeat failed for ${projectId}:`, err.message);
      stopHeartbeat(projectId);
    }
  }, 60 * 1000);

  heartbeatIntervals.set(projectId, interval);
}

function stopHeartbeat(projectId: string): void {
  const existing = heartbeatIntervals.get(projectId);
  if (existing) {
    clearInterval(existing);
    heartbeatIntervals.delete(projectId);
  }
}

export async function getSandbox(projectId: string): Promise<Sandbox | null> {
  const entry = activeSandboxes.get(projectId);
  if (!entry) return null;
  
  // Update last access time
  entry.lastAccessTime = Date.now();
  return entry.sandbox;
}

// Injected by server/index.ts (avoids the sandboxLifecycle → e2b circular
// import). When set, mid-run recreation restores project files from the DB
// and reruns the workflow command instead of handing back an empty sandbox.
let recreateHandler: ((projectId: string) => Promise<unknown>) | null = null;

export function setRecreateHandler(fn: (projectId: string) => Promise<unknown>): void {
  recreateHandler = fn;
}

async function performRecreate(projectId: string): Promise<void> {
  if (recreateHandler) {
    await recreateHandler(projectId);
  } else {
    await recreateSandbox(projectId);
  }
}

export async function getOrCreateSandbox(projectId: string): Promise<Sandbox> {
  let entry = activeSandboxes.get(projectId);

  // Check if sandbox needs recreation
  if (entry) {
    const now = Date.now();
    const lifetime = now - entry.createdAt;
    const idleTime = now - entry.lastAccessTime;

    // Recreate if: exceeded max lifetime OR idle too long
    if (lifetime > SANDBOX_MAX_LIFETIME || idleTime > SANDBOX_MAX_IDLE_TIME) {
      console.log(`[E2B] Sandbox expired (lifetime: ${lifetime}ms, idle: ${idleTime}ms). Recreating...`);
      await performRecreate(projectId);
      recreatedProjects.add(projectId); // flag so agent stops and informs user
      entry = activeSandboxes.get(projectId);
    } else {
      // Validate sandbox is still alive
      try {
        const isAlive = await validateSandbox(projectId);
        if (!isAlive) {
          console.log(`[E2B] Sandbox health check failed. Recreating...`);
          await performRecreate(projectId);
          recreatedProjects.add(projectId);
          entry = activeSandboxes.get(projectId);
        }
      } catch (error) {
        console.log(`[E2B] Sandbox validation error. Recreating...`, error);
        await performRecreate(projectId);
        recreatedProjects.add(projectId);
        entry = activeSandboxes.get(projectId);
      }
    }
  }

  if (!entry) {
    const sandboxInfo = await createSandbox(projectId);
    entry = activeSandboxes.get(projectId);

    if (!entry) {
      throw new Error('Failed to retrieve sandbox after creation');
    }
  }

  // Update last access time
  entry.lastAccessTime = Date.now();
  return entry.sandbox;
}

/**
 * Cheap, synchronous host lookup for the preview proxy hot path.
 * Only returns a host when the sandbox is already tracked in this process.
 */
export function getActiveSandboxHost(projectId: string, port: number = 3000): string | null {
  const entry = activeSandboxes.get(projectId);
  if (!entry) return null;
  entry.lastAccessTime = Date.now();
  return entry.sandbox.getHost(port);
}

// Single-flight guard so a burst of proxy requests after a server restart
// triggers one Sandbox.connect, not dozens.
const inflightConnects = new Map<string, Promise<string | null>>();

/**
 * Reconnect to a sandbox that exists at E2B but isn't tracked in this process
 * (typically after a server restart). Registers it in activeSandboxes and
 * restarts the heartbeat. Returns the port-3000 host, or null if the sandbox
 * is gone.
 */
export async function connectToExistingSandbox(
  projectId: string,
  sandboxId: string,
  port: number = 3000
): Promise<string | null> {
  const existing = inflightConnects.get(projectId);
  if (existing) return existing;

  const promise = (async () => {
    try {
      const sandbox = await Sandbox.connect(sandboxId, { apiKey: E2B_API_KEY });
      const result = await sandbox.commands.run('echo alive', { timeoutMs: 10000 });
      if (result.exitCode !== 0) return null;
      await sandbox.setTimeout(SANDBOX_E2B_TIMEOUT).catch(() => {});

      const now = Date.now();
      activeSandboxes.set(projectId, {
        sandbox,
        lastAccessTime: now,
        createdAt: now,
      });
      startHeartbeat(projectId);
      console.log(`[E2B] Reconnected to sandbox ${sandboxId} for project ${projectId}`);
      return sandbox.getHost(port);
    } catch (error: any) {
      console.log(`[E2B] Could not reconnect to sandbox ${sandboxId}: ${error.message}`);
      return null;
    } finally {
      inflightConnects.delete(projectId);
    }
  })();

  inflightConnects.set(projectId, promise);
  return promise;
}

export async function executeCode(
  projectId: string,
  code: string,
  language: 'python' | 'javascript' = 'python'
): Promise<ExecutionResult> {
  try {
    const sandbox = await getOrCreateSandbox(projectId);

    const execution = await sandbox.runCode(code);

    return {
      stdout: execution.logs.stdout.join('\n'),
      stderr: execution.logs.stderr.join('\n'),
      exitCode: execution.error ? 1 : 0,
      error: execution.error?.name,
    };
  } catch (error: any) {
    return {
      stdout: '',
      stderr: error.message,
      exitCode: 1,
      error: error.message,
    };
  }
}

export async function executeShellCommand(
  projectId: string,
  command: string
): Promise<ExecutionResult> {
  try {
    const sandbox = await getOrCreateSandbox(projectId);

    const result = await sandbox.commands.run(command);

    return {
      stdout: result.stdout || '',
      stderr: result.stderr || '',
      exitCode: result.exitCode || 0,
    };
  } catch (error: any) {
    return {
      stdout: '',
      stderr: error.message,
      exitCode: 1,
      error: error.message,
    };
  }
}

/**
 * Launch a long-running workflow/dev-server command in the background with
 * its output captured to /tmp/devserver.log, so verify_app can surface the
 * actual startup error instead of guessing. Returns immediately.
 */
export async function startWorkflowCommand(
  projectId: string,
  command: string
): Promise<ExecutionResult> {
  try {
    const sandbox = await getOrCreateSandbox(projectId);
    // Single-quote-safe embedding of the command inside sh -c '...'
    const escaped = command.replace(/'/g, `'\\''`);
    const wrapped = `: > /tmp/devserver.log; nohup sh -c '${escaped}' >> /tmp/devserver.log 2>&1 & echo started`;
    const result = await sandbox.commands.run(wrapped, { timeoutMs: 15000 });
    return {
      stdout: result.stdout || '',
      stderr: result.stderr || '',
      exitCode: result.exitCode || 0,
    };
  } catch (error: any) {
    return { stdout: '', stderr: error.message, exitCode: 1, error: error.message };
  }
}

// Delete file from sandbox - returns success status
export async function deleteFileFromSandbox(
  projectId: string,
  filePath: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const sandbox = await getOrCreateSandbox(projectId);
    const result = await sandbox.commands.run(`rm -f "${filePath}"`);
    
    // Check if deletion was successful
    if (result.exitCode === 0) {
      return { success: true };
    } else {
      return { 
        success: false, 
        error: result.stderr || 'Unknown error during deletion' 
      };
    }
  } catch (error: any) {
    return { 
      success: false, 
      error: error.message 
    };
  }
}

export async function writeFileToSandbox(
  projectId: string,
  filePath: string,
  content: string
): Promise<void> {
  try {
    const sandbox = await getOrCreateSandbox(projectId);
    await sandbox.files.write(filePath, content);
  } catch (error: any) {
    throw new Error(`Failed to write file to sandbox: ${error.message}`);
  }
}

export async function writeBinaryFileToSandbox(
  projectId: string,
  filePath: string,
  data: Buffer
): Promise<void> {
  try {
    const sandbox = await getOrCreateSandbox(projectId);
    // E2B SDK accepts ArrayBuffer for binary writes. Slice to the exact view
    // so we don't ship the unused tail of a shared pool buffer.
    const ab = data.buffer.slice(
      data.byteOffset,
      data.byteOffset + data.byteLength
    ) as ArrayBuffer;
    await sandbox.files.write(filePath, ab);
  } catch (error: any) {
    throw new Error(`Failed to write binary file to sandbox: ${error.message}`);
  }
}

export async function readBinaryFileFromSandbox(
  projectId: string,
  filePath: string
): Promise<Buffer> {
  try {
    const sandbox = await getOrCreateSandbox(projectId);
    const data = await sandbox.files.read(filePath, { format: 'bytes' });
    return Buffer.from(data);
  } catch (error: any) {
    throw new Error(`Failed to read binary file from sandbox: ${error.message}`);
  }
}

export async function readFileFromSandbox(
  projectId: string,
  filePath: string
): Promise<string> {
  try {
    const sandbox = await getOrCreateSandbox(projectId);
    const content = await sandbox.files.read(filePath);
    return content;
  } catch (error: any) {
    throw new Error(`Failed to read file from sandbox: ${error.message}`);
  }
}

export async function listFilesInSandbox(
  projectId: string,
  dirPath: string = '/'
): Promise<string[]> {
  try {
    const sandbox = await getOrCreateSandbox(projectId);
    const files = await sandbox.files.list(dirPath);
    return files.map((f: any) => f.name);
  } catch (error: any) {
    throw new Error(`Failed to list files in sandbox: ${error.message}`);
  }
}

export async function closeSandbox(projectId: string): Promise<void> {
  stopHeartbeat(projectId);
  const entry = activeSandboxes.get(projectId);

  if (entry) {
    try {
      await entry.sandbox.kill();
      console.log(`[E2B] Closed sandbox for project ${projectId}`);
    } catch (error) {
      console.error(`[E2B] Error closing sandbox:`, error);
    }
    activeSandboxes.delete(projectId);
  }
}

export async function getSandboxUrl(projectId: string, port: number = 3000): Promise<string> {
  const sandbox = await getOrCreateSandbox(projectId);
  const url = `https://${sandbox.getHost(port)}`;
  console.log(`[E2B] Sandbox URL for project ${projectId}: ${url}`);
  return url;
}

export async function getSandboxStatus(projectId: string): Promise<{ 
  isActive: boolean; 
  hasRunningProcesses: boolean;
  processCount: number;
  sandboxAge: number;
  idleTime: number;
}> {
  try {
    const entry = activeSandboxes.get(projectId);
    if (!entry) {
      return { isActive: false, hasRunningProcesses: false, processCount: 0, sandboxAge: 0, idleTime: 0 };
    }

    const now = Date.now();
    const processes = await entry.sandbox.commands.list();

    return { 
      isActive: true, 
      hasRunningProcesses: processes.length > 0,
      processCount: processes.length,
      sandboxAge: now - entry.createdAt,
      idleTime: now - entry.lastAccessTime,
    };
  } catch (error: any) {
    return { isActive: false, hasRunningProcesses: false, processCount: 0, sandboxAge: 0, idleTime: 0 };
  }
}

export async function checkSandboxPort(projectId: string, port: number = 3000): Promise<boolean> {
  try {
    const entry = activeSandboxes.get(projectId);
    if (!entry) return false;

    const url = `https://${entry.sandbox.getHost(port)}`;
    const response = await fetch(url, { method: 'HEAD' });
    return response.ok;
  } catch {
    return false;
  }
}

export async function validateSandbox(projectId: string): Promise<boolean> {
  try {
    const entry = activeSandboxes.get(projectId);
    if (!entry) return false;

    // Try to execute a simple command to check if sandbox is still alive
    const result = await entry.sandbox.commands.run('echo "alive"');
    return result.exitCode === 0;
  } catch (error) {
    console.error('Sandbox validation failed:', error);
    return false;
  }
}

export async function recreateSandbox(projectId: string): Promise<SandboxInfo> {
  try {
    console.log(`[E2B] Recreating sandbox for project ${projectId}...`);
    
    // Close existing sandbox if any
    await closeSandbox(projectId);

    // Small delay to ensure old sandbox is fully closed
    await new Promise(resolve => setTimeout(resolve, 500));

    // Create new sandbox
    const sandboxInfo = await createSandbox(projectId);
    console.log(`[E2B] Successfully recreated sandbox ${sandboxInfo.sandboxId}`);
    return sandboxInfo;
  } catch (error: any) {
    throw new Error(`Failed to recreate sandbox: ${error.message}`);
  }
}

export interface ScreenshotResult {
  isServerRunning: boolean;
  httpStatus: number | null;
  pageTitle: string | null;
  screenshot: string | null; // base64-encoded PNG
  screenshotUrl?: string | null;
  screenshotProvider?: string;
  processes: string;
  recentErrors: string;
  error: string | null;
}

export async function takeSandboxScreenshot(projectId: string, overrideUrl?: string): Promise<ScreenshotResult> {
  try {
    const sandbox = await getOrCreateSandbox(projectId);

    // 1. HTTP health check
    const curlResult = await sandbox.commands.run(
      'curl -s -o /tmp/_app_page.html -w "%{http_code}" http://localhost:3000 --max-time 10 2>/dev/null'
    );
    const httpStatus = parseInt(curlResult.stdout.trim()) || 0;
    const isServerRunning = httpStatus >= 100 && httpStatus < 600;

    // 2. Extract page title from fetched HTML
    const titleResult = await sandbox.commands.run(
      "grep -oi '<title>[^<]*</title>' /tmp/_app_page.html 2>/dev/null | head -1 | sed 's/<[^>]*>//g'"
    );
    const pageTitle = titleResult.stdout.trim() || null;

    // 3. Running processes (node, python, vite, etc.)
    const psResult = await sandbox.commands.run(
      "ps aux 2>/dev/null | grep -E 'node|python|vite|serve|flask|uvicorn|deno|bun' | grep -v grep | awk '{print $11,$12,$13}' | head -8"
    );
    const processes = psResult.stdout.trim();

    // 4. Recent stderr/error lines from any log files
    const errResult = await sandbox.commands.run(
      "cat /tmp/_stderr.log 2>/dev/null | tail -20 || echo ''"
    );
    const recentErrors = errResult.stdout.trim();

    // 5. Best-effort ScreenshotMachine capture (non-fatal). Uses the branded
    // preview URL when the caller provides one (overrideUrl), falling back to
    // the raw E2B host. cacheLimit=0 keeps every visual verification fresh.
    let screenshot: string | null = null;
    let screenshotUrl: string | null = null;
    if (isServerRunning) {
      try {
        const publicUrl = overrideUrl || `https://${sandbox.getHost(3000)}`;
        const capture = await captureScreenshotMachine(publicUrl, {
          dimension: '1024x768',
          cacheLimit: 0,
        });
        screenshot = capture.screenshot;
        screenshotUrl = capture.sourceUrl;
      } catch (err) {
        console.error('[ScreenshotMachine] Screenshot capture failed (non-fatal):', err);
      }
    }

    return {
      isServerRunning,
      httpStatus: httpStatus || null,
      pageTitle,
      screenshot,
      screenshotUrl,
      screenshotProvider: 'screenshotmachine',
      processes,
      recentErrors,
      error: null,
    };
  } catch (error: any) {
    return { isServerRunning: false, httpStatus: null, pageTitle: null, screenshot: null, screenshotUrl: null, screenshotProvider: 'screenshotmachine', processes: '', recentErrors: '', error: error.message };
  }
}

// Keep-alive heartbeat to prevent sandbox expiration
export async function keepSandboxAlive(projectId: string): Promise<boolean> {
  try {
    const entry = activeSandboxes.get(projectId);
    if (!entry) return false;

    // Update last access time to reset idle counter
    entry.lastAccessTime = Date.now();
    
    // Perform a lightweight health check
    const result = await entry.sandbox.commands.run('true');
    return result.exitCode === 0;
  } catch (error) {
    console.error('Keep-alive check failed:', error);
    return false;
  }
}
