import { storage } from "../storage";
import {
  executeShellCommand,
  getSandboxUrl,
  readFileFromSandbox,
  takeSandboxScreenshot,
  writeFileToSandbox,
} from "./e2b";
import { parseEnv, mergeEnv } from "./envFile";
import { grepProjectFiles, readProjectFileRanges } from "./projectIntelligence";
import { provisionDigitalOceanPostgres, redactDigitalOceanDatabaseUrl } from "./digitalOceanDatabases";

export type McpCompatResult = {
  result: any;
  summary: string;
};

type PersistTextFile = (projectId: string, path: unknown, content: unknown) => Promise<any>;
type ReplaceExactContent = (currentContent: string, oldStr: unknown, newStr: unknown, pathValue: unknown) => string;
type ReplaceLineRangeContent = (
  currentContent: string,
  startLineValue: unknown,
  endLineValue: unknown,
  newStrValue: unknown,
  pathValue: unknown,
  expectedOldStrValue?: unknown,
) => { content: string; removedText: string; startLine: number; endLine: number };

export interface McpCompatContext {
  projectId: string;
  persistTextFile: PersistTextFile;
  replaceExactContent: ReplaceExactContent;
  replaceLineRangeContent: ReplaceLineRangeContent;
}

export const MCP_COMPAT_TOOL_NAMES = [
  "restart_workflow",
  "search_filesystem",
  "packager_tool",
  "programming_language_install_tool",
  "create_postgresql_database_tool",
  "check_database_status",
  "str_replace_editor",
  "bash",
  "workflows_set_run_config_tool",
  "workflows_remove_run_config_tool",
  "execute_sql_tool",
  "suggest_deploy",
  "report_progress",
  "web_application_feedback_tool",
  "shell_command_application_feedback_tool",
  "vnc_window_application_feedback",
  "ask_secrets",
  "check_secrets",
] as const;

export const MCP_COMPAT_NATIVE_TOOLS = [
  {
    name: "restart_workflow",
    description: "Restart or start a named workflow using the project workflow command. Compatibility wrapper for MCP-style workflow control.",
    input_schema: {
      type: "object" as const,
      properties: {
        name: { type: "string", description: "Workflow name. Defaults to Server." },
      },
      required: ["name"],
    },
  },
  {
    name: "search_filesystem",
    description: "Search the project filesystem by function names, class names, exact code snippets, or a natural-language description. Opens relevant matching snippets from project files.",
    input_schema: {
      type: "object" as const,
      properties: {
        class_names: { type: "array", items: { type: "string" }, description: "Class names to search for." },
        code: { type: "array", items: { type: "string" }, description: "Exact code snippets to search for." },
        function_names: { type: "array", items: { type: "string" }, description: "Function or method names to search for." },
        query_description: { type: "string", description: "Plain-English description of code/files to find." },
      },
      required: [],
    },
  },
  {
    name: "packager_tool",
    description: "Install or uninstall project dependencies in the sandbox using npm, pip, bun, pnpm, yarn, or apt for system packages.",
    input_schema: {
      type: "object" as const,
      properties: {
        dependency_list: { type: "array", items: { type: "string" }, description: "Packages to install or uninstall." },
        install_or_uninstall: { type: "string", enum: ["install", "uninstall"], description: "Install or uninstall dependencies." },
        language_or_system: { type: "string", description: "nodejs, python, bun, pnpm, yarn, or system." },
      },
      required: ["install_or_uninstall", "language_or_system"],
    },
  },
  {
    name: "programming_language_install_tool",
    description: "Install programming language runtimes in the sandbox when missing, such as python-3.11, nodejs-20, go, rust, or ruby.",
    input_schema: {
      type: "object" as const,
      properties: {
        programming_languages: { type: "array", items: { type: "string" }, description: "Runtime IDs to install." },
      },
      required: ["programming_languages"],
    },
  },
  {
    name: "create_postgresql_database_tool",
    description: "Create and configure a project-scoped PostgreSQL database. Uses DigitalOcean managed Postgres when DIGITALOCEAN_API_TOKEN and cluster settings are configured, otherwise falls back to a temporary sandbox Postgres database. Writes DATABASE_URL and PG* variables to the project .env.",
    input_schema: {
      type: "object" as const,
      properties: {},
      required: [],
    },
  },
  {
    name: "check_database_status",
    description: "Check whether the project DATABASE_URL exists and is reachable from the sandbox.",
    input_schema: {
      type: "object" as const,
      properties: {},
      required: [],
    },
  },
  {
    name: "str_replace_editor",
    description: "MCP-compatible file editor supporting view, create, str_replace, insert, and checkpoint-based undo guidance.",
    input_schema: {
      type: "object" as const,
      properties: {
        command: { type: "string", enum: ["view", "create", "str_replace", "insert", "undo_edit"], description: "Editor command." },
        path: { type: "string", description: "Project-relative or absolute path." },
        file_text: { type: "string", description: "Content for create." },
        old_str: { type: "string", description: "Exact text to replace." },
        new_str: { type: "string", description: "Replacement or inserted text." },
        insert_line: { type: "number", description: "Insert after this 1-based line number." },
        view_range: { type: "array", items: { type: "number" }, description: "Optional [start, end] line range." },
      },
      required: ["command", "path"],
    },
  },
  {
    name: "bash",
    description: "Run a bash command in the project sandbox. Compatibility wrapper for run_shell.",
    input_schema: {
      type: "object" as const,
      properties: {
        command: { type: "string", description: "Command to run." },
        restart: { type: "boolean", description: "Restart the bash session marker without running a command." },
      },
      required: [],
    },
  },
  {
    name: "workflows_set_run_config_tool",
    description: "Configure and start a named background workflow command in the sandbox.",
    input_schema: {
      type: "object" as const,
      properties: {
        name: { type: "string", description: "Workflow name." },
        command: { type: "string", description: "Command to run." },
        wait_for_port: { type: "number", description: "Optional port to wait for." },
      },
      required: ["name", "command"],
    },
  },
  {
    name: "workflows_remove_run_config_tool",
    description: "Remove the configured named workflow for this project.",
    input_schema: {
      type: "object" as const,
      properties: {
        name: { type: "string", description: "Workflow name." },
      },
      required: ["name"],
    },
  },
  {
    name: "execute_sql_tool",
    description: "Execute SQL against the project DATABASE_URL from .env using psql in the sandbox. Use create_postgresql_database_tool first if no database is configured.",
    input_schema: {
      type: "object" as const,
      properties: {
        sql_query: { type: "string", description: "SQL query to execute." },
      },
      required: ["sql_query"],
    },
  },
  {
    name: "suggest_deploy",
    description: "Mark the project as ready for deployment suggestion. Does not trigger external deployment automatically.",
    input_schema: {
      type: "object" as const,
      properties: {},
      required: [],
    },
  },
  {
    name: "report_progress",
    description: "Report concise progress when the user explicitly confirms a major task is complete.",
    input_schema: {
      type: "object" as const,
      properties: {
        summary: { type: "string", description: "Concise progress summary." },
      },
      required: ["summary"],
    },
  },
  {
    name: "web_application_feedback_tool",
    description: "Capture web app status, screenshot, logs, and preview URL for a named workflow so the agent can evaluate the running app.",
    input_schema: {
      type: "object" as const,
      properties: {
        query: { type: "string", description: "Question or feedback focus." },
        workflow_name: { type: "string", description: "Workflow name." },
        website_route: { type: "string", description: "Optional route such as /dashboard." },
      },
      required: ["query", "workflow_name"],
    },
  },
  {
    name: "shell_command_application_feedback_tool",
    description: "Run an interactive or CLI command in the sandbox and return output for feedback-oriented verification.",
    input_schema: {
      type: "object" as const,
      properties: {
        query: { type: "string", description: "Feedback question." },
        shell_command: { type: "string", description: "Command to execute." },
        workflow_name: { type: "string", description: "Existing workflow name." },
      },
      required: ["query", "shell_command", "workflow_name"],
    },
  },
  {
    name: "vnc_window_application_feedback",
    description: "Run a native-window command for diagnostics. InfonexAgent returns command output because VNC windows are not exposed in this environment.",
    input_schema: {
      type: "object" as const,
      properties: {
        query: { type: "string", description: "Feedback question." },
        vnc_execution_command: { type: "string", description: "Command that starts the native application." },
        workflow_name: { type: "string", description: "Workflow name." },
      },
      required: ["query", "vnc_execution_command", "workflow_name"],
    },
  },
  {
    name: "ask_secrets",
    description: "Ask the user to provide secret environment variables. The request is routed through InfonexAgent's secure secret request UI.",
    input_schema: {
      type: "object" as const,
      properties: {
        secret_keys: { type: "array", items: { type: "string" }, description: "Environment variable names needed." },
        user_message: { type: "string", description: "Message explaining why these secrets are needed." },
      },
      required: ["secret_keys", "user_message"],
    },
  },
  {
    name: "check_secrets",
    description: "Check whether secret environment variables exist without revealing their values.",
    input_schema: {
      type: "object" as const,
      properties: {
        secret_keys: { type: "array", items: { type: "string" }, description: "Environment variable names to check." },
      },
      required: ["secret_keys"],
    },
  },
];

const WORKFLOW_COMMANDS = new Map<string, { command: string; waitForPort: number | null; configuredAt: number }>();
const PROJECT_DATABASE_PORT = 5433;

function normalizePath(path: unknown): string {
  const raw = String(path || "").replace(/\\/g, "/").trim();
  return raw
    .replace(/^\/(?:home\/user|workspace|repo|app|mnt\/data)\//, "")
    .replace(/^\/+/, "")
    .trim();
}

function toStringArray(value: unknown, limit = 20): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => String(item || "").trim()).filter(Boolean).slice(0, limit);
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function commandForPackageTool(language: string, operation: string, deps: string[]): string {
  const install = operation !== "uninstall";
  const packages = deps.map(shellQuote).join(" ");
  if (language === "system") {
    return install
      ? `DEBIAN_FRONTEND=noninteractive apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y ${packages}`
      : `apt-get remove -y ${packages}`;
  }
  if (["python", "python3", "python-3.11", "python-3.10", "pip"].includes(language)) {
    return install ? `python -m pip install ${packages}` : `python -m pip uninstall -y ${packages}`;
  }
  if (["bun"].includes(language)) {
    return install ? `bun add ${packages}` : `bun remove ${packages}`;
  }
  if (["pnpm"].includes(language)) {
    return install ? `pnpm add ${packages}` : `pnpm remove ${packages}`;
  }
  if (["yarn"].includes(language)) {
    return install ? `yarn add ${packages}` : `yarn remove ${packages}`;
  }
  return install ? `npm install ${packages}` : `npm uninstall ${packages}`;
}

function commandForLanguageInstall(languages: string[]): string {
  const aptPackages = new Set<string>();
  for (const language of languages) {
    const value = language.toLowerCase();
    if (value.startsWith("python")) {
      aptPackages.add("python3");
      aptPackages.add("python3-pip");
      aptPackages.add("python3-venv");
    } else if (value.startsWith("nodejs") || value === "node") {
      aptPackages.add("nodejs");
      aptPackages.add("npm");
    } else if (value === "ruby") {
      aptPackages.add("ruby");
    } else if (value === "go" || value === "golang") {
      aptPackages.add("golang");
    } else if (value === "rust") {
      aptPackages.add("cargo");
      aptPackages.add("rustc");
    } else {
      aptPackages.add(value);
    }
  }
  return `DEBIAN_FRONTEND=noninteractive apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y ${Array.from(aptPackages).map(shellQuote).join(" ")}`;
}

async function readProjectEnv(projectId: string): Promise<{ content: string; map: Record<string, string> }> {
  const envFile = await storage.getFileByPath(projectId, ".env");
  const content = envFile?.content || "";
  return { content, map: parseEnv(content) };
}

async function writeProjectEnv(projectId: string, existingContent: string, values: Record<string, string>) {
  const merged = mergeEnv(existingContent, values);
  const existing = await storage.getFileByPath(projectId, ".env");
  if (existing) {
    await storage.updateFile(existing.id, { content: merged, size: Buffer.byteLength(merged, "utf-8") });
  } else {
    await storage.createFile({ projectId, path: ".env", content: merged, size: Buffer.byteLength(merged, "utf-8") });
  }
  await writeFileToSandbox(projectId, ".env", merged).catch((err) => {
    console.warn("Failed to write MCP .env to sandbox:", err?.message || err);
  });
  return merged;
}

async function viewEditorPath(projectId: string, rawPath: unknown, viewRange: unknown) {
  const targetPath = normalizePath(rawPath);
  if (!targetPath) throw new Error("str_replace_editor view requires a path.");

  const projectFile = await storage.getFileByPath(projectId, targetPath);
  if (projectFile) {
    const ranges = Array.isArray(viewRange) && viewRange.length > 0
      ? [{ path: targetPath, start_line: Number(viewRange[0]) || 1, end_line: Number(viewRange[1]) || undefined }]
      : [{ path: targetPath, start_line: 1, end_line: undefined }];
    return readProjectFileRanges(projectId, ranges, 40000);
  }

  const files = await storage.getFilesByProjectId(projectId);
  const prefix = targetPath === "." ? "" : targetPath.replace(/\/+$/, "") + "/";
  const children = files
    .map((file) => normalizePath(file.path))
    .filter((path) => path.startsWith(prefix))
    .map((path) => path.slice(prefix.length))
    .filter((rest) => rest && rest.split("/").length <= 2)
    .slice(0, 200);

  if (children.length > 0) {
    return { path: targetPath, directory: true, entries: children };
  }

  try {
    const content = await readFileFromSandbox(projectId, targetPath);
    return { path: targetPath, content, source: "sandbox", lineCount: content.split(/\r\n|\r|\n/).length };
  } catch {
    throw new Error(`Path not found: ${targetPath}`);
  }
}

async function runSearchFilesystem(projectId: string, args: Record<string, any>) {
  const queries = [
    ...toStringArray(args.function_names),
    ...toStringArray(args.class_names),
    ...toStringArray(args.code),
  ];
  if (typeof args.query_description === "string" && args.query_description.trim()) {
    queries.push(args.query_description.trim());
  }
  if (queries.length === 0) {
    const files = await storage.getFilesByProjectId(projectId);
    return {
      result: { queries: [], files: files.slice(0, 80).map((file) => ({ path: file.path, size: file.size })) },
      summary: `Listed ${Math.min(files.length, 80)} project files`,
    };
  }

  const searches = [];
  for (const query of queries.slice(0, 8)) {
    const result = await grepProjectFiles(projectId, {
      query,
      regex: false,
      caseSensitive: false,
      contextLines: 2,
      maxResults: 20,
      maxMatchesPerFile: 5,
    });
    searches.push({ ...result, requestedQuery: query });
  }

  return {
    result: { queries, searches },
    summary: `Searched filesystem for ${queries.length} query${queries.length === 1 ? "" : "ies"}`,
  };
}

async function runPackagerTool(projectId: string, args: Record<string, any>) {
  const deps = toStringArray(args.dependency_list, 40);
  const operation = String(args.install_or_uninstall || "install");
  const language = String(args.language_or_system || "nodejs").toLowerCase();
  if (deps.length === 0) {
    return {
      result: { success: true, skipped: true, message: "No dependencies requested." },
      summary: "No dependencies requested",
    };
  }
  const command = commandForPackageTool(language, operation, deps);
  const result = await executeShellCommand(projectId, command);
  return {
    result: { ...result, command, dependencyList: deps, languageOrSystem: language, operation },
    summary: `${operation === "uninstall" ? "Uninstalled" : "Installed"} ${deps.length} package${deps.length === 1 ? "" : "s"}`,
  };
}

async function runProgrammingLanguageInstall(projectId: string, args: Record<string, any>) {
  const languages = toStringArray(args.programming_languages, 20);
  if (languages.length === 0) throw new Error("programming_language_install_tool requires programming_languages.");
  const command = commandForLanguageInstall(languages);
  const result = await executeShellCommand(projectId, command);
  return {
    result: { ...result, command, programmingLanguages: languages },
    summary: `Installed language runtime${languages.length === 1 ? "" : "s"}: ${languages.join(", ")}`,
  };
}

async function runCreateSandboxPostgresDatabase(projectId: string) {
  const databaseUrl = `postgresql://postgres:postgres@127.0.0.1:${PROJECT_DATABASE_PORT}/infonex_app`;
  const command = [
    "DEBIAN_FRONTEND=noninteractive apt-get update",
    "DEBIAN_FRONTEND=noninteractive apt-get install -y postgresql postgresql-client",
    `PG_BIN="$(dirname "$(find /usr/lib/postgresql -name initdb 2>/dev/null | sort -V | tail -1)")"`,
    `test -n "$PG_BIN"`,
    "mkdir -p /tmp/infonex-pg",
    `test -f /tmp/infonex-pg/PG_VERSION || "$PG_BIN/initdb" -D /tmp/infonex-pg -U postgres`,
    `"$PG_BIN/pg_ctl" -D /tmp/infonex-pg -o "-F -p ${PROJECT_DATABASE_PORT} -h 127.0.0.1" -l /tmp/infonex-pg.log start || true`,
    "sleep 2",
    `"$PG_BIN/createdb" -h 127.0.0.1 -p ${PROJECT_DATABASE_PORT} -U postgres infonex_app 2>/dev/null || true`,
    `"$PG_BIN/psql" -h 127.0.0.1 -p ${PROJECT_DATABASE_PORT} -U postgres -d infonex_app -c "select 1"`,
  ].join(" && ");
  const result = await executeShellCommand(projectId, command);
  const { content } = await readProjectEnv(projectId);
  await writeProjectEnv(projectId, content, {
    DATABASE_URL: databaseUrl,
    PGPORT: String(PROJECT_DATABASE_PORT),
    PGUSER: "postgres",
    PGPASSWORD: "postgres",
    PGDATABASE: "infonex_app",
    PGHOST: "127.0.0.1",
  });
  return {
    result: {
      ...result,
      databaseUrl,
      envKeys: ["DATABASE_URL", "PGPORT", "PGUSER", "PGPASSWORD", "PGDATABASE", "PGHOST"],
      message: "Project-scoped PostgreSQL database configured in the sandbox and .env.",
    },
    summary: "Created project PostgreSQL database",
  };
}

async function runCreatePostgresDatabase(projectId: string) {
  const project = await storage.getProject(projectId);
  const { content } = await readProjectEnv(projectId);
  const digitalOcean = await provisionDigitalOceanPostgres({
    projectId,
    projectName: project?.name || null,
  }).catch((error) => {
    const allowFallback = !/^(0|false|no)$/i.test(process.env.DIGITALOCEAN_DATABASE_FALLBACK_TO_SANDBOX || "true");
    if (!allowFallback) throw error;
    console.warn("DigitalOcean database provisioning failed; falling back to sandbox Postgres:", error?.message || error);
    return null;
  });

  if (digitalOcean) {
    await writeProjectEnv(projectId, content, {
      DATABASE_URL: digitalOcean.databaseUrl,
      PGHOST: digitalOcean.host,
      PGPORT: String(digitalOcean.port),
      PGUSER: digitalOcean.userName,
      PGPASSWORD: digitalOcean.password,
      PGDATABASE: digitalOcean.databaseName,
      PGSSLMODE: "require",
      DATABASE_PROVIDER: "digitalocean",
      DIGITALOCEAN_DATABASE_CLUSTER_ID: digitalOcean.clusterId,
      DIGITALOCEAN_DATABASE_NAME: digitalOcean.databaseName,
      DIGITALOCEAN_DATABASE_USER: digitalOcean.userName,
    });
    return {
      result: {
        provider: "digitalocean",
        clusterId: digitalOcean.clusterId,
        clusterName: digitalOcean.clusterName,
        clusterStatus: digitalOcean.clusterStatus,
        databaseName: digitalOcean.databaseName,
        userName: digitalOcean.userName,
        host: digitalOcean.host,
        port: digitalOcean.port,
        sslMode: digitalOcean.sslMode,
        createdCluster: digitalOcean.createdCluster,
        createdDatabase: digitalOcean.createdDatabase,
        createdUser: digitalOcean.createdUser,
        databaseUrl: redactDigitalOceanDatabaseUrl(digitalOcean.databaseUrl),
        envKeys: [
          "DATABASE_URL",
          "PGHOST",
          "PGPORT",
          "PGUSER",
          "PGPASSWORD",
          "PGDATABASE",
          "PGSSLMODE",
          "DATABASE_PROVIDER",
          "DIGITALOCEAN_DATABASE_CLUSTER_ID",
          "DIGITALOCEAN_DATABASE_NAME",
          "DIGITALOCEAN_DATABASE_USER",
        ],
        message: "Persistent DigitalOcean PostgreSQL database/user created and saved to the project .env.",
      },
      summary: "Created DigitalOcean PostgreSQL database",
    };
  }

  return runCreateSandboxPostgresDatabase(projectId);
}

async function runCheckDatabaseStatus(projectId: string) {
  const { map } = await readProjectEnv(projectId);
  const databaseUrl = map.DATABASE_URL || "";
  if (!databaseUrl) {
    return {
      result: { available: false, error: "DATABASE_URL is not set in the project .env." },
      summary: "Database unavailable",
    };
  }
  const command = `command -v psql >/dev/null 2>&1 || (DEBIAN_FRONTEND=noninteractive apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y postgresql-client); psql ${shellQuote(databaseUrl)} -c "select current_database() as database, current_user as user, now() as checked_at"`;
  const result = await executeShellCommand(projectId, command);
  return {
    result: { ...result, available: result.exitCode === 0, command, hasDatabaseUrl: true },
    summary: result.exitCode === 0 ? "Database is accessible" : "Database check failed",
  };
}

async function runExecuteSql(projectId: string, args: Record<string, any>) {
  const sqlQuery = String(args.sql_query || "").trim();
  if (!sqlQuery) throw new Error("execute_sql_tool requires sql_query.");
  const { map } = await readProjectEnv(projectId);
  const databaseUrl = map.DATABASE_URL || "";
  if (!databaseUrl) throw new Error("DATABASE_URL is not set in the project .env. Use create_postgresql_database_tool first.");
  const command = `command -v psql >/dev/null 2>&1 || (DEBIAN_FRONTEND=noninteractive apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y postgresql-client); psql ${shellQuote(databaseUrl)} -v ON_ERROR_STOP=1 -c ${shellQuote(sqlQuery)}`;
  const result = await executeShellCommand(projectId, command);
  return {
    result: { ...result, command, sqlQuery },
    summary: result.exitCode === 0 ? "Executed SQL query" : "SQL query failed",
  };
}

async function runStrReplaceEditor(ctx: McpCompatContext, args: Record<string, any>) {
  const command = String(args.command || "");
  const targetPath = normalizePath(args.path);
  if (!targetPath) throw new Error("str_replace_editor requires path.");

  if (command === "view") {
    const result = await viewEditorPath(ctx.projectId, targetPath, args.view_range);
    return { result, summary: `Viewed ${targetPath}` };
  }
  if (command === "create") {
    const existing = await storage.getFileByPath(ctx.projectId, targetPath);
    if (existing) throw new Error(`Cannot create ${targetPath}; file already exists.`);
    const result = await ctx.persistTextFile(ctx.projectId, targetPath, String(args.file_text || ""));
    return { result, summary: `Created ${targetPath}` };
  }
  if (command === "str_replace") {
    const existing = await storage.getFileByPath(ctx.projectId, targetPath);
    if (!existing) throw new Error(`File not found: ${targetPath}`);
    const content = ctx.replaceExactContent(existing.content || "", args.old_str, args.new_str, targetPath);
    const result = await ctx.persistTextFile(ctx.projectId, targetPath, content);
    return { result, summary: `Edited ${targetPath}` };
  }
  if (command === "insert") {
    const existing = await storage.getFileByPath(ctx.projectId, targetPath);
    if (!existing) throw new Error(`File not found: ${targetPath}`);
    const line = Number(args.insert_line);
    if (!Number.isFinite(line)) throw new Error("insert command requires insert_line.");
    const lines = (existing.content || "").split(/\r\n|\r|\n/);
    const index = Math.max(0, Math.min(lines.length, Math.trunc(line)));
    lines.splice(index, 0, String(args.new_str || ""));
    const result = await ctx.persistTextFile(ctx.projectId, targetPath, lines.join((existing.content || "").includes("\r\n") ? "\r\n" : "\n"));
    return { result, summary: `Inserted into ${targetPath}` };
  }
  if (command === "undo_edit") {
    return {
      result: { success: false, unsupported: true, message: "Undo is handled by Infonex checkpoints. Use restore_checkpoint when rollback is needed." },
      summary: "Undo edit unavailable",
    };
  }
  throw new Error(`Unsupported str_replace_editor command: ${command}`);
}

async function runWorkflowSetConfig(projectId: string, args: Record<string, any>) {
  const name = String(args.name || "Server").trim();
  const command = String(args.command || "").trim();
  if (!command) throw new Error("workflows_set_run_config_tool requires command.");
  const waitForPort = args.wait_for_port === null || args.wait_for_port === undefined ? null : Number(args.wait_for_port);
  WORKFLOW_COMMANDS.set(`${projectId}:${name}`, {
    command,
    waitForPort: Number.isFinite(waitForPort) ? waitForPort : null,
    configuredAt: Date.now(),
  });
  await storage.updateProject(projectId, { workflowCommand: command });
  executeShellCommand(projectId, command).catch((err) => {
    console.error("MCP workflow background command failed:", err?.message || err);
  });
  return {
    result: { success: true, name, command, waitForPort, message: "Workflow configured and started in the sandbox." },
    summary: `Configured workflow ${name}`,
  };
}

async function runWorkflowRestart(projectId: string, args: Record<string, any>) {
  const name = String(args.name || "Server").trim();
  const configured = WORKFLOW_COMMANDS.get(`${projectId}:${name}`);
  const project = await storage.getProject(projectId);
  const command = configured?.command || project?.workflowCommand || "";
  if (!command) throw new Error(`No workflow command is configured for ${name}.`);
  await executeShellCommand(projectId, "fuser -k 3000/tcp 2>/dev/null; pkill -f 'vite' 2>/dev/null; pkill -f 'npm run dev' 2>/dev/null; true").catch(() => null);
  executeShellCommand(projectId, command).catch((err) => {
    console.error("MCP workflow restart failed:", err?.message || err);
  });
  return {
    result: { success: true, name, command, waitForPort: configured?.waitForPort ?? 3000 },
    summary: `Restarted workflow ${name}`,
  };
}

async function runWorkflowRemove(projectId: string, args: Record<string, any>) {
  const name = String(args.name || "Server").trim();
  WORKFLOW_COMMANDS.delete(`${projectId}:${name}`);
  await storage.updateProject(projectId, { workflowCommand: null });
  return {
    result: { success: true, name, removed: true },
    summary: `Removed workflow ${name}`,
  };
}

async function runWebFeedback(projectId: string, args: Record<string, any>) {
  const workflowName = String(args.workflow_name || "Server");
  const route = typeof args.website_route === "string" && args.website_route.startsWith("/") ? args.website_route : "/";
  const screenshot = await takeSandboxScreenshot(projectId);
  const previewUrl = await getSandboxUrl(projectId, 3000).catch(() => "");
  return {
    result: {
      workflowName,
      query: args.query || "",
      websiteRoute: route,
      previewUrl: previewUrl ? `${previewUrl}${route === "/" ? "" : route}` : "",
      isRunning: screenshot.isServerRunning,
      httpStatus: screenshot.httpStatus,
      pageTitle: screenshot.pageTitle,
      hasScreenshot: !!screenshot.screenshot,
      screenshotProvider: screenshot.screenshotProvider,
      screenshotUrl: screenshot.screenshotUrl || previewUrl,
      processes: screenshot.processes,
      recentErrors: screenshot.recentErrors,
      error: screenshot.error,
      _screenshotBase64: screenshot.screenshot,
      note: "InfonexAgent cannot pause for interactive user feedback inside a tool call; use the returned screenshot/logs to decide next steps, then ask the user in normal chat if needed.",
    },
    summary: screenshot.isServerRunning ? "Captured web app feedback context" : "Web app is not responding",
  };
}

async function runCheckSecrets(projectId: string, args: Record<string, any>) {
  const keys = toStringArray(args.secret_keys, 50);
  const { map } = await readProjectEnv(projectId);
  const envSnapshot = process.env;
  const secrets = keys.map((key) => ({
    key,
    exists: Boolean(map[key] || envSnapshot[key]),
    source: map[key] ? "project_env" : envSnapshot[key] ? "server_env" : "missing",
  }));
  return {
    result: { secrets },
    summary: `Checked ${keys.length} secret${keys.length === 1 ? "" : "s"}`,
  };
}

async function runAskSecrets(args: Record<string, any>) {
  const keys = toStringArray(args.secret_keys, 20).filter((key) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(key));
  if (keys.length === 0) throw new Error("ask_secrets requires valid secret_keys.");
  return {
    result: {
      forwardToRequestSecrets: true,
      keys: keys.map((name) => ({ name })),
      reason: String(args.user_message || "These secrets are needed for the requested integration."),
    },
    summary: `Prepared secret request for ${keys.length} key${keys.length === 1 ? "" : "s"}`,
  };
}

export async function runMcpCompatTool(toolName: string, args: Record<string, any>, ctx: McpCompatContext): Promise<McpCompatResult> {
  switch (toolName) {
    case "search_filesystem":
      return runSearchFilesystem(ctx.projectId, args);
    case "packager_tool":
      return runPackagerTool(ctx.projectId, args);
    case "programming_language_install_tool":
      return runProgrammingLanguageInstall(ctx.projectId, args);
    case "create_postgresql_database_tool":
      return runCreatePostgresDatabase(ctx.projectId);
    case "check_database_status":
      return runCheckDatabaseStatus(ctx.projectId);
    case "execute_sql_tool":
      return runExecuteSql(ctx.projectId, args);
    case "str_replace_editor":
      return runStrReplaceEditor(ctx, args);
    case "bash": {
      if (args.restart === true && !args.command) {
        return { result: { success: true, restarted: true }, summary: "Restarted bash session" };
      }
      const command = String(args.command || "").trim();
      if (!command) throw new Error("bash requires command unless restart is true.");
      const result = await executeShellCommand(ctx.projectId, command);
      return { result: { ...result, command }, summary: `Ran bash command` };
    }
    case "workflows_set_run_config_tool":
      return runWorkflowSetConfig(ctx.projectId, args);
    case "restart_workflow":
      return runWorkflowRestart(ctx.projectId, args);
    case "workflows_remove_run_config_tool":
      return runWorkflowRemove(ctx.projectId, args);
    case "web_application_feedback_tool":
      return runWebFeedback(ctx.projectId, args);
    case "shell_command_application_feedback_tool": {
      const command = String(args.shell_command || "").trim();
      if (!command) throw new Error("shell_command_application_feedback_tool requires shell_command.");
      const result = await executeShellCommand(ctx.projectId, command);
      return {
        result: { ...result, command, query: args.query || "", workflowName: args.workflow_name || "" },
        summary: "Ran interactive shell feedback command",
      };
    }
    case "vnc_window_application_feedback": {
      const command = String(args.vnc_execution_command || "").trim();
      if (!command) throw new Error("vnc_window_application_feedback requires vnc_execution_command.");
      const result = await executeShellCommand(ctx.projectId, command);
      return {
        result: {
          ...result,
          command,
          query: args.query || "",
          workflowName: args.workflow_name || "",
          note: "Native VNC windows are not exposed in InfonexAgent; command output is returned for diagnostics.",
        },
        summary: "Ran VNC application command",
      };
    }
    case "suggest_deploy":
      return {
        result: { ready: true, message: "Project appears ready for deployment suggestion. InfonexAgent does not trigger external deployment automatically." },
        summary: "Suggested deployment",
      };
    case "report_progress":
      return {
        result: { summary: String(args.summary || "").slice(0, 1000), asksNextStep: true },
        summary: "Reported progress",
      };
    case "check_secrets":
      return runCheckSecrets(ctx.projectId, args);
    case "ask_secrets":
      return runAskSecrets(args);
    default:
      throw new Error(`Unsupported MCP compatibility tool: ${toolName}`);
  }
}
