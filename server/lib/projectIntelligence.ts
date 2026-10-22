import type { File as ProjectFile } from "@shared/schema";
import { storage } from "../storage";

type DependencySection = "dependencies" | "devDependencies" | "optionalDependencies" | "peerDependencies";

interface DependencyHit {
  name: string;
  found: boolean;
  version?: string;
  section?: DependencySection;
  inLockfile?: boolean;
}

function normalizePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\/+/, "");
}

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(parsed)));
}

function countLines(content: string): number {
  if (!content) return 0;
  return content.split(/\r\n|\r|\n/).length;
}

function extensionFor(path: string): string {
  const file = normalizePath(path).split("/").pop() || "";
  const dot = file.lastIndexOf(".");
  return dot > 0 ? file.slice(dot + 1).toLowerCase() : "(none)";
}

function isCheckpoint(path: string): boolean {
  return normalizePath(path).startsWith(".infonex/checkpoints/");
}

function isLikelyTextFile(file: ProjectFile): boolean {
  const path = normalizePath(file.path);
  const mime = file.mimeType || "";
  if (mime.startsWith("text/")) return true;
  if (/application\/(json|javascript|typescript|xml|yaml|x-yaml|toml)/i.test(mime)) return true;
  return /\.(tsx?|jsx?|css|scss|html|md|txt|json|ya?ml|toml|env|sh|bash|py|rb|go|rs|java|c|cpp|h|hpp|sql|xml|csv|ini|cfg|conf|lock|gitignore)$/i.test(path);
}

function redactSecretLines(path: string, content: string): string {
  const normalized = normalizePath(path).toLowerCase();
  if (!/(^|\/)\.env($|[.\w-])|secret|credential|token|key/i.test(normalized)) return content;
  return content
    .split(/\r?\n/)
    .map((line) => {
      const envMatch = line.match(/^(\s*[A-Za-z_][A-Za-z0-9_]*\s*=\s*)(.*)$/);
      if (envMatch && envMatch[2].trim()) return `${envMatch[1]}[redacted]`;
      const jsonSecret = line.match(/^(\s*"[^"]*(?:key|secret|token|password|credential)[^"]*"\s*:\s*)("[^"]*"|[^,]+)(,?\s*)$/i);
      if (jsonSecret) return `${jsonSecret[1]}"[redacted]"${jsonSecret[3] || ""}`;
      return line;
    })
    .join("\n");
}

function safeJsonParse<T = Record<string, unknown>>(content: string | undefined | null): T | null {
  if (!content) return null;
  try {
    return JSON.parse(content) as T;
  } catch {
    return null;
  }
}

function getPackageJson(files: ProjectFile[]): Record<string, any> | null {
  const packageFile = files.find((file) => normalizePath(file.path) === "package.json");
  return safeJsonParse<Record<string, any>>(packageFile?.content);
}

function dependencyEntries(pkg: Record<string, any> | null): Array<{ name: string; version: string; section: DependencySection }> {
  if (!pkg) return [];
  const sections: DependencySection[] = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];
  const entries: Array<{ name: string; version: string; section: DependencySection }> = [];
  for (const section of sections) {
    const deps = pkg[section];
    if (!deps || typeof deps !== "object" || Array.isArray(deps)) continue;
    for (const [name, version] of Object.entries(deps)) {
      entries.push({ name, version: String(version), section });
    }
  }
  return entries.sort((a, b) => a.name.localeCompare(b.name));
}

function detectFrameworks(files: ProjectFile[], pkg: Record<string, any> | null): string[] {
  const deps = new Set(dependencyEntries(pkg).map((dep) => dep.name));
  const paths = new Set(files.map((file) => normalizePath(file.path)));
  const frameworks: string[] = [];

  if (deps.has("react") || paths.has("client/src/main.tsx") || paths.has("src/main.tsx")) frameworks.push("React");
  if (deps.has("vite") || paths.has("vite.config.ts") || paths.has("vite.config.js")) frameworks.push("Vite");
  if (deps.has("next")) frameworks.push("Next.js");
  if (deps.has("express") || paths.has("server/index.ts")) frameworks.push("Express");
  if (deps.has("tailwindcss") || paths.has("tailwind.config.ts") || paths.has("tailwind.config.js")) frameworks.push("Tailwind CSS");
  if (deps.has("typescript") || files.some((file) => /\.(ts|tsx)$/i.test(normalizePath(file.path)))) frameworks.push("TypeScript");
  if (deps.has("drizzle-orm") || paths.has("drizzle.config.ts")) frameworks.push("Drizzle ORM");
  if (deps.has("firebase") || deps.has("firebase-admin")) frameworks.push("Firebase");
  if (deps.has("framer-motion")) frameworks.push("Framer Motion");

  return Array.from(new Set(frameworks));
}

function classifyImportantFiles(files: ProjectFile[]): string[] {
  const priority = [
    "package.json",
    "client/src/main.tsx",
    "client/src/App.tsx",
    "src/main.tsx",
    "src/App.tsx",
    "server/index.ts",
    "server/routes.ts",
    "shared/schema.ts",
    "vite.config.ts",
    "tailwind.config.ts",
    "tailwind.config.js",
    "postcss.config.js",
    "drizzle.config.ts",
    "INFONEX.md",
    "AGENTS.md",
    "CLAUDE.md",
  ];
  const paths = new Set(files.map((file) => normalizePath(file.path)));
  const matched = priority.filter((path) => paths.has(path));
  const pageFiles = files
    .map((file) => normalizePath(file.path))
    .filter((path) => /(^|\/)(pages|routes|app)\//i.test(path) && /\.(tsx?|jsx?)$/i.test(path))
    .slice(0, 12);
  return Array.from(new Set([...matched, ...pageFiles])).slice(0, 24);
}

function lockfileInfo(files: ProjectFile[]): { packageManager: string; lockfiles: string[] } {
  const paths = new Set(files.map((file) => normalizePath(file.path)));
  const lockfiles = ["package-lock.json", "pnpm-lock.yaml", "yarn.lock", "bun.lockb", "bun.lock"].filter((path) => paths.has(path));
  let packageManager = "npm";
  if (paths.has("pnpm-lock.yaml")) packageManager = "pnpm";
  else if (paths.has("yarn.lock")) packageManager = "yarn";
  else if (paths.has("bun.lockb") || paths.has("bun.lock")) packageManager = "bun";
  return { packageManager, lockfiles };
}

function commandForScript(packageManager: string, scriptName: string): string {
  if (packageManager === "pnpm") return `pnpm run ${scriptName}`;
  if (packageManager === "yarn") return `yarn ${scriptName}`;
  if (packageManager === "bun") return `bun run ${scriptName}`;
  return `npm run ${scriptName}`;
}

function chooseVerificationCommand(packageManager: string, scripts: Record<string, unknown>): string | null {
  for (const scriptName of ["check", "typecheck", "test", "lint", "build"]) {
    if (typeof scripts[scriptName] === "string" && scripts[scriptName].trim()) {
      return commandForScript(packageManager, scriptName);
    }
  }
  return null;
}

export async function buildProjectMap(
  projectId: string,
  options: { maxFiles?: unknown; includeSnippets?: unknown } = {},
) {
  const maxFiles = clampNumber(options.maxFiles, 120, 20, 300);
  const includeSnippets = options.includeSnippets === true;
  const allFiles = await storage.getFilesByProjectId(projectId);
  const files = allFiles
    .filter((file) => !isCheckpoint(file.path))
    .sort((a, b) => normalizePath(a.path).localeCompare(normalizePath(b.path)));
  const pkg = getPackageJson(files);
  const lock = lockfileInfo(files);

  const directories = new Map<string, { path: string; files: number; bytes: number; extensions: Map<string, number> }>();
  for (const file of files) {
    const normalized = normalizePath(file.path);
    const root = normalized.includes("/") ? normalized.split("/")[0] : ".";
    const current = directories.get(root) || { path: root, files: 0, bytes: 0, extensions: new Map<string, number>() };
    current.files++;
    current.bytes += file.size || Buffer.byteLength(file.content || "", "utf-8");
    const ext = extensionFor(normalized);
    current.extensions.set(ext, (current.extensions.get(ext) || 0) + 1);
    directories.set(root, current);
  }

  const fileSummaries = files.slice(0, maxFiles).map((file) => {
    const content = file.content || "";
    const summary: Record<string, unknown> = {
      path: normalizePath(file.path),
      size: file.size || Buffer.byteLength(content, "utf-8"),
      lines: countLines(content),
      type: isLikelyTextFile(file) ? "text" : "binary-or-encoded",
    };
    if (includeSnippets && isLikelyTextFile(file)) {
      summary.snippet = redactSecretLines(file.path, content).slice(0, 260);
    }
    return summary;
  });

  const dependencyList = dependencyEntries(pkg);
  const scripts = pkg?.scripts && typeof pkg.scripts === "object" ? pkg.scripts : {};
  const importantFiles = classifyImportantFiles(files);

  return {
    generatedAt: new Date().toISOString(),
    fileCount: files.length,
    omittedFiles: Math.max(0, files.length - fileSummaries.length),
    totalBytes: files.reduce((total, file) => total + (file.size || Buffer.byteLength(file.content || "", "utf-8")), 0),
    package: pkg ? {
      name: typeof pkg.name === "string" ? pkg.name : null,
      version: typeof pkg.version === "string" ? pkg.version : null,
      type: typeof pkg.type === "string" ? pkg.type : null,
      packageManager: lock.packageManager,
      scripts,
      dependencyCount: dependencyList.filter((dep) => dep.section === "dependencies").length,
      devDependencyCount: dependencyList.filter((dep) => dep.section === "devDependencies").length,
      notableDependencies: dependencyList
        .filter((dep) => /^(react|next|vite|express|tailwindcss|typescript|drizzle-orm|firebase|@tanstack\/react-query|framer-motion|lucide-react|zod)$/i.test(dep.name))
        .slice(0, 20),
    } : null,
    frameworks: detectFrameworks(files, pkg),
    directories: Array.from(directories.values())
      .sort((a, b) => b.files - a.files)
      .map((dir) => ({
        path: dir.path,
        files: dir.files,
        bytes: dir.bytes,
        extensions: Array.from(dir.extensions.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 8)
          .map(([extension, count]) => ({ extension, count })),
      })),
    importantFiles,
    suggestedReadOrder: importantFiles.slice(0, 10),
    files: fileSummaries,
  };
}

export async function readProjectFiles(
  projectId: string,
  paths: unknown,
  maxCharsPerFile?: unknown,
) {
  const requested = Array.isArray(paths)
    ? paths.map((path) => normalizePath(String(path || ""))).filter(Boolean)
    : [];
  if (requested.length === 0) {
    throw new Error("read_files requires a non-empty paths array.");
  }

  const maxChars = clampNumber(maxCharsPerFile, 12000, 1000, 50000);
  const files = await storage.getFilesByProjectId(projectId);
  const fileMap = new Map(files.map((file) => [normalizePath(file.path), file]));
  let totalChars = 0;
  const maxTotalChars = 80000;

  const results = requested.slice(0, 20).map((path) => {
    const file = fileMap.get(path);
    if (!file) {
      return { path, exists: false, error: "File not found" };
    }
    if (isCheckpoint(file.path)) {
      return { path, exists: false, error: "Checkpoint files are not readable through read_files." };
    }
    if (!isLikelyTextFile(file)) {
      return {
        path,
        exists: true,
        readable: false,
        size: file.size || Buffer.byteLength(file.content || "", "utf-8"),
        error: "Skipped binary or encoded file",
      };
    }

    const content = redactSecretLines(path, file.content || "");
    const remaining = Math.max(0, maxTotalChars - totalChars);
    const limit = Math.min(maxChars, remaining);
    const clipped = content.slice(0, limit);
    totalChars += clipped.length;
    return {
      path,
      exists: true,
      readable: true,
      size: file.size || Buffer.byteLength(file.content || "", "utf-8"),
      lineCount: countLines(content),
      truncated: clipped.length < content.length,
      content: clipped,
    };
  });

  return {
    requested: requested.length,
    returned: results.length,
    totalChars,
    maxCharsPerFile: maxChars,
    files: results,
  };
}

function arrayOfStrings(value: unknown, limit = 30): string[] {
  return Array.isArray(value)
    ? value.map((item) => normalizePath(String(item || ""))).filter(Boolean).slice(0, limit)
    : [];
}

function pathMatchesAny(path: string, patterns: string[]): boolean {
  if (patterns.length === 0) return true;
  const normalized = normalizePath(path).toLowerCase();
  return patterns.some((pattern) => {
    const value = normalizePath(pattern).toLowerCase();
    if (!value) return false;
    if (value.includes("*")) {
      const regex = new RegExp("^" + value.split("*").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$", "i");
      return regex.test(normalized);
    }
    return normalized.includes(value);
  });
}

function safeRegex(query: string, flags: string): RegExp | null {
  try {
    return new RegExp(query, flags);
  } catch {
    return null;
  }
}

export async function readProjectFileRanges(
  projectId: string,
  ranges: unknown,
  maxCharsPerRange?: unknown,
) {
  const requested = Array.isArray(ranges) ? ranges.slice(0, 20) : [];
  if (requested.length === 0) {
    throw new Error("read_file_range requires a non-empty ranges array.");
  }

  const maxChars = clampNumber(maxCharsPerRange, 16000, 1000, 40000);
  const files = await storage.getFilesByProjectId(projectId);
  const fileMap = new Map(files.map((file) => [normalizePath(file.path), file]));
  let totalChars = 0;
  const maxTotalChars = 70000;

  const results = requested.map((request) => {
    const path = normalizePath(String(request?.path || ""));
    const file = fileMap.get(path);
    if (!path) return { path, exists: false, error: "Path is required" };
    if (!file) return { path, exists: false, error: "File not found" };
    if (isCheckpoint(file.path)) return { path, exists: false, error: "Checkpoint files are not readable through read_file_range." };
    if (!isLikelyTextFile(file)) {
      return {
        path,
        exists: true,
        readable: false,
        size: file.size || Buffer.byteLength(file.content || "", "utf-8"),
        error: "Skipped binary or encoded file",
      };
    }

    const content = redactSecretLines(path, file.content || "");
    const lines = content.split(/\r\n|\r|\n/);
    const lineCount = lines.length;
    const startLine = clampNumber(request?.start_line, 1, 1, Math.max(1, lineCount));
    const defaultEnd = Math.min(lineCount, startLine + 119);
    const endLine = clampNumber(request?.end_line, defaultEnd, startLine, lineCount);
    const numbered = lines
      .slice(startLine - 1, endLine)
      .map((line, index) => `${startLine + index}: ${line}`)
      .join("\n");
    const remaining = Math.max(0, maxTotalChars - totalChars);
    const limit = Math.min(maxChars, remaining);
    const clipped = numbered.slice(0, limit);
    totalChars += clipped.length;
    return {
      path,
      exists: true,
      readable: true,
      size: file.size || Buffer.byteLength(file.content || "", "utf-8"),
      lineCount,
      startLine,
      endLine,
      truncated: clipped.length < numbered.length,
      content: clipped,
    };
  });

  return {
    requested: requested.length,
    returned: results.length,
    totalChars,
    maxCharsPerRange: maxChars,
    ranges: results,
  };
}

export async function grepProjectFiles(
  projectId: string,
  options: {
    query?: unknown;
    regex?: unknown;
    caseSensitive?: unknown;
    includePaths?: unknown;
    excludePaths?: unknown;
    contextLines?: unknown;
    maxResults?: unknown;
    maxMatchesPerFile?: unknown;
  } = {},
) {
  const query = String(options.query || "").trim();
  if (!query) throw new Error("grep_code requires a non-empty query.");

  const regexMode = options.regex === true;
  const caseSensitive = options.caseSensitive === true;
  const contextLines = clampNumber(options.contextLines, 1, 0, 5);
  const maxResults = clampNumber(options.maxResults, 40, 1, 120);
  const maxMatchesPerFile = clampNumber(options.maxMatchesPerFile, 5, 1, 30);
  const includePaths = arrayOfStrings(options.includePaths, 40);
  const excludePaths = arrayOfStrings(options.excludePaths, 40);
  const regex = regexMode ? safeRegex(query, caseSensitive ? "" : "i") : null;
  if (regexMode && !regex) throw new Error(`Invalid grep_code regex: ${query}`);
  const lowerQuery = caseSensitive ? query : query.toLowerCase();

  const files = (await storage.getFilesByProjectId(projectId))
    .filter((file) => !isCheckpoint(file.path))
    .filter((file) => isLikelyTextFile(file))
    .sort((a, b) => normalizePath(a.path).localeCompare(normalizePath(b.path)));
  const matches: Array<{
    path: string;
    line: number;
    column: number;
    preview: string;
    context: string;
  }> = [];
  const searchedFiles: string[] = [];

  for (const file of files) {
    const path = normalizePath(file.path);
    if (includePaths.length > 0 && !pathMatchesAny(path, includePaths)) continue;
    if (excludePaths.length > 0 && pathMatchesAny(path, excludePaths)) continue;
    searchedFiles.push(path);

    const content = redactSecretLines(path, file.content || "");
    const lines = content.split(/\r\n|\r|\n/);
    let fileMatchCount = 0;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const haystack = caseSensitive ? line : line.toLowerCase();
      const index = regexMode && regex ? line.search(regex) : haystack.indexOf(lowerQuery);
      if (index < 0) continue;
      const contextStart = Math.max(0, i - contextLines);
      const contextEnd = Math.min(lines.length, i + contextLines + 1);
      matches.push({
        path,
        line: i + 1,
        column: index + 1,
        preview: line.trim().slice(0, 260),
        context: lines
          .slice(contextStart, contextEnd)
          .map((contextLine, offset) => `${contextStart + offset + 1}: ${contextLine}`)
          .join("\n")
          .slice(0, 1600),
      });
      fileMatchCount++;
      if (matches.length >= maxResults || fileMatchCount >= maxMatchesPerFile) break;
    }
    if (matches.length >= maxResults) break;
  }

  return {
    query,
    regex: regexMode,
    caseSensitive,
    searchedFiles: searchedFiles.length,
    returned: matches.length,
    maxResults,
    matches,
  };
}

function extractSymbolsFromContent(path: string, content: string): Array<{ path: string; line: number; kind: string; name: string; signature: string }> {
  const lines = content.split(/\r\n|\r|\n/);
  const symbols: Array<{ path: string; line: number; kind: string; name: string; signature: string }> = [];
  const patterns: Array<{ kind: string; regex: RegExp; nameIndex: number }> = [
    { kind: "class", regex: /^\s*(?:export\s+)?(?:default\s+)?class\s+([A-Za-z_$][\w$]*)/, nameIndex: 1 },
    { kind: "function", regex: /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/, nameIndex: 1 },
    { kind: "component", regex: /^\s*(?:export\s+)?const\s+([A-Z][A-Za-z0-9_$]*)\s*[:=]/, nameIndex: 1 },
    { kind: "function", regex: /^\s*(?:export\s+)?const\s+([a-zA-Z_$][\w$]*)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>/, nameIndex: 1 },
    { kind: "type", regex: /^\s*export\s+(?:interface|type)\s+([A-Za-z_$][\w$]*)/, nameIndex: 1 },
    { kind: "route", regex: /\b(?:app|router)\.(get|post|put|patch|delete|use)\s*\(\s*["'`]([^"'`]+)["'`]/, nameIndex: 2 },
  ];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const pattern of patterns) {
      const match = line.match(pattern.regex);
      if (!match) continue;
      symbols.push({
        path,
        line: i + 1,
        kind: pattern.kind,
        name: match[pattern.nameIndex] || match[1] || "(anonymous)",
        signature: line.trim().slice(0, 240),
      });
      break;
    }
  }
  return symbols;
}

export async function buildSymbolOutline(
  projectId: string,
  options: { paths?: unknown; query?: unknown; maxFiles?: unknown; maxSymbols?: unknown } = {},
) {
  const requestedPaths = arrayOfStrings(options.paths, 80);
  const query = String(options.query || "").trim().toLowerCase();
  const maxFiles = clampNumber(options.maxFiles, 80, 1, 250);
  const maxSymbols = clampNumber(options.maxSymbols, 160, 1, 500);
  const allFiles = await storage.getFilesByProjectId(projectId);
  const requestedSet = new Set(requestedPaths);
  const files = allFiles
    .filter((file) => !isCheckpoint(file.path))
    .filter((file) => isLikelyTextFile(file))
    .filter((file) => /\.(tsx?|jsx?|mjs|cjs|py|rb|go|rs|java|php)$/i.test(normalizePath(file.path)))
    .filter((file) => requestedSet.size === 0 || requestedSet.has(normalizePath(file.path)))
    .sort((a, b) => normalizePath(a.path).localeCompare(normalizePath(b.path)))
    .slice(0, maxFiles);

  const symbols = files.flatMap((file) => {
    const path = normalizePath(file.path);
    return extractSymbolsFromContent(path, redactSecretLines(path, file.content || ""));
  }).filter((symbol) => {
    if (!query) return true;
    return `${symbol.path} ${symbol.kind} ${symbol.name} ${symbol.signature}`.toLowerCase().includes(query);
  }).slice(0, maxSymbols);

  return {
    fileCount: files.length,
    symbolCount: symbols.length,
    omittedSymbols: Math.max(0, files.reduce((total, file) => total + extractSymbolsFromContent(normalizePath(file.path), file.content || "").length, 0) - symbols.length),
    symbols,
  };
}

export async function inspectProjectDependencies(projectId: string, packages?: unknown) {
  const requested = Array.isArray(packages)
    ? packages.map((name) => String(name || "").trim()).filter(Boolean).slice(0, 30)
    : [];
  const files = await storage.getFilesByProjectId(projectId);
  const pkg = getPackageJson(files);
  const lock = lockfileInfo(files);
  const packageLock = files.find((file) => normalizePath(file.path) === "package-lock.json")?.content || "";
  const deps = dependencyEntries(pkg);
  const byName = new Map(deps.map((dep) => [dep.name.toLowerCase(), dep]));

  const requestedPackages: DependencyHit[] = requested.map((name) => {
    const dep = byName.get(name.toLowerCase());
    const lockPattern = new RegExp(`node_modules/${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["/]`, "i");
    return dep
      ? {
          name,
          found: true,
          version: dep.version,
          section: dep.section,
          inLockfile: packageLock ? lockPattern.test(packageLock) : undefined,
        }
      : {
          name,
          found: false,
          inLockfile: packageLock ? lockPattern.test(packageLock) : undefined,
        };
  });

  const scripts = pkg?.scripts && typeof pkg.scripts === "object" ? pkg.scripts : {};
  const installCommand = lock.packageManager === "pnpm"
    ? "pnpm add <package>"
    : lock.packageManager === "yarn"
      ? "yarn add <package>"
      : lock.packageManager === "bun"
        ? "bun add <package>"
        : "npm install <package>";

  return {
    hasPackageJson: !!pkg,
    packageName: typeof pkg?.name === "string" ? pkg.name : null,
    packageManager: lock.packageManager,
    lockfiles: lock.lockfiles,
    scripts,
    installCommand,
    dependencyCount: deps.filter((dep) => dep.section === "dependencies").length,
    devDependencyCount: deps.filter((dep) => dep.section === "devDependencies").length,
    optionalDependencyCount: deps.filter((dep) => dep.section === "optionalDependencies").length,
    requestedPackages,
    dependencies: deps.slice(0, 120),
    omittedDependencies: Math.max(0, deps.length - 120),
  };
}

export async function analyzeProjectHealth(projectId: string) {
  const files = (await storage.getFilesByProjectId(projectId))
    .filter((file) => !isCheckpoint(file.path))
    .sort((a, b) => normalizePath(a.path).localeCompare(normalizePath(b.path)));
  const paths = new Set(files.map((file) => normalizePath(file.path)));
  const pkg = getPackageJson(files);
  const lock = lockfileInfo(files);
  const scripts = pkg?.scripts && typeof pkg.scripts === "object" ? pkg.scripts : {};
  const frameworks = detectFrameworks(files, pkg);
  const dependencies = dependencyEntries(pkg);
  const depNames = new Set(dependencies.map((dep) => dep.name));
  const recommendations: string[] = [];
  const missing: string[] = [];

  if (!pkg) {
    missing.push("package.json");
    recommendations.push("Create or restore package.json before installing dependencies or running scripts.");
  }
  if (frameworks.includes("React") && !paths.has("src/main.tsx") && !paths.has("client/src/main.tsx")) {
    missing.push("React entry point");
    recommendations.push("Add a React entry point such as src/main.tsx or client/src/main.tsx.");
  }
  if (frameworks.includes("Vite") && !paths.has("vite.config.ts") && !paths.has("vite.config.js")) {
    missing.push("vite.config");
    recommendations.push("Add a Vite config only if this is not an Infonex-managed generated app.");
  }
  if (frameworks.includes("Tailwind CSS") && !paths.has("tailwind.config.js") && !paths.has("tailwind.config.ts")) {
    missing.push("tailwind.config");
    recommendations.push("Add Tailwind config when the UI depends on Tailwind utility classes.");
  }
  if (frameworks.includes("TypeScript") && !paths.has("tsconfig.json")) {
    missing.push("tsconfig.json");
    recommendations.push("Add tsconfig.json so type checking and editor intelligence work reliably.");
  }

  const verificationCommand = chooseVerificationCommand(lock.packageManager, scripts);
  if (!verificationCommand) {
    recommendations.push("No check/test/lint/build script was found. Use direct runtime verification or add a focused script when appropriate.");
  }

  const hasThreeStack = depNames.has("three") && depNames.has("@react-three/fiber") && depNames.has("@react-three/drei");
  const hasMotion = depNames.has("framer-motion") || depNames.has("gsap");
  if (frameworks.includes("React") && !hasMotion) {
    recommendations.push("Consider framer-motion or gsap for richer UI transitions when the requested app benefits from motion.");
  }
  if (frameworks.includes("React") && !hasThreeStack) {
    recommendations.push("For 3D/WebGL requests, add three, @react-three/fiber, and @react-three/drei before generating 3D scenes.");
  }

  return {
    generatedAt: new Date().toISOString(),
    fileCount: files.length,
    totalBytes: files.reduce((total, file) => total + (file.size || Buffer.byteLength(file.content || "", "utf-8")), 0),
    frameworks,
    package: pkg ? {
      name: typeof pkg.name === "string" ? pkg.name : null,
      packageManager: lock.packageManager,
      lockfiles: lock.lockfiles,
      scripts,
      dependencyCount: dependencies.filter((dep) => dep.section === "dependencies").length,
      devDependencyCount: dependencies.filter((dep) => dep.section === "devDependencies").length,
    } : null,
    verificationCommand,
    missing,
    recommendations,
    importantFiles: classifyImportantFiles(files),
    hasThreeStack,
    hasMotion,
  };
}
