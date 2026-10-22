import { storage } from "../storage";
import {
  recreateSandbox,
  writeFileToSandbox,
  writeBinaryFileToSandbox,
  startWorkflowCommand,
  type SandboxInfo,
} from "./e2b";
import { isBinaryStoredFile, decodeStoredFileContent } from "./binaryFiles";

export interface RecreateResult {
  sandboxInfo: SandboxInfo;
  filesSynced: number;
  workflowCommand: string | null;
}

// Single-flight: concurrent proxy requests / API calls for the same project
// share one recreate. A short backoff after failure prevents a dead E2B API
// from being hammered on every preview request.
const inflightRecreates = new Map<string, Promise<RecreateResult>>();
const lastFailureAt = new Map<string, number>();
const FAILURE_BACKOFF_MS = 10_000;

// Callbacks invoked after a recreate completes (e.g. proxy cache invalidation).
const recreateListeners: Array<(projectId: string) => void> = [];

export function onSandboxRecreated(listener: (projectId: string) => void): void {
  recreateListeners.push(listener);
}

export function isRecreateInFlight(projectId: string): boolean {
  return inflightRecreates.has(projectId);
}

export async function recreateAndRestoreSandbox(projectId: string): Promise<RecreateResult> {
  const existing = inflightRecreates.get(projectId);
  if (existing) return existing;

  const failedAt = lastFailureAt.get(projectId);
  if (failedAt && Date.now() - failedAt < FAILURE_BACKOFF_MS) {
    throw new Error("Sandbox recreation recently failed; retrying shortly");
  }

  const promise = (async () => {
    try {
      const sandboxInfo = await recreateSandbox(projectId);

      await storage.updateProject(projectId, {
        sandboxId: sandboxInfo.sandboxId,
        sandboxUrl: sandboxInfo.url,
      });

      const files = await storage.getFilesByProjectId(projectId);
      for (const file of files) {
        try {
          if (isBinaryStoredFile(file)) {
            await writeBinaryFileToSandbox(projectId, file.path, decodeStoredFileContent(file));
          } else {
            await writeFileToSandbox(projectId, file.path, file.content || "");
          }
        } catch (error) {
          console.error(`Failed to sync file ${file.path} to new sandbox:`, error);
        }
      }

      const project = await storage.getProject(projectId);
      if (project?.workflowCommand) {
        startWorkflowCommand(projectId, project.workflowCommand).catch((err) =>
          console.error("Background workflow command error:", err)
        );
      }

      lastFailureAt.delete(projectId);
      return {
        sandboxInfo,
        filesSynced: files.length,
        workflowCommand: project?.workflowCommand || null,
      };
    } catch (error) {
      lastFailureAt.set(projectId, Date.now());
      throw error;
    } finally {
      inflightRecreates.delete(projectId);
      for (const listener of recreateListeners) {
        try {
          listener(projectId);
        } catch {}
      }
    }
  })();

  inflightRecreates.set(projectId, promise);
  return promise;
}
