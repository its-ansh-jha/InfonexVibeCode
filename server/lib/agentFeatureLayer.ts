import type { File as ProjectFile, Message } from "@shared/schema";
import { storage } from "../storage";
import { executeShellCommand, writeFileToSandbox, deleteFileFromSandbox } from "./e2b";
import { chatWithAI, type AgentMode } from "./bedrock";
import { buildProjectMap, buildSymbolOutline, grepProjectFiles } from "./projectIntelligence";

export type PermissionMode = "default" | "acceptEdits" | "auto" | "dontAsk" | "bypassPermissions" | "plan";
export type HookEventName = "SessionStart" | "UserPromptSubmit" | "PreToolUse" | "PostToolUse" | "Stop";

export interface AgentSettings {
  permissionMode?: PermissionMode;
  permissions?: {
    mode?: PermissionMode;
    allow?: string[];
    deny?: string[];
    allowedTools?: string[];
    deniedTools?: string[];
    allowedCommands?: string[];
    deniedCommands?: string[];
    protectedPaths?: string[];
  };
  hooks?: Partial<Record<HookEventName, HookMatcher[]>>;
  mcpServers?: Record<string, unknown>;
  allowedMcpServers?: string[];
  deniedMcpServers?: string[];
  skills?: "all" | string[] | boolean;
  agents?: unknown;
  subagents?: unknown;
  statusLine?: unknown;
}

interface HookMatcher {
  matcher?: string;
  command?: string;
  hooks?: Array<{
    type?: "command" | "prompt" | "http" | "mcp_tool" | "agent";
    command?: string;
  }>;
}

export interface AgentContextItem {
  name: string;
  path: string;
  description?: string;
  content?: string;
}

export interface AgentFeatureContext {
  projectId: string;
  generatedAt: string;
  instructionFiles: AgentContextItem[];
  rules: AgentContextItem[];
  memories: AgentContextItem[];
  settings: AgentSettings;
  settingsFiles: string[];
  slashCommands: AgentContextItem[];
  skills: AgentContextItem[];
  subagents: AgentContextItem[];
  checkpoints: AgentContextItem[];
  mcpServers: string[];
  fileCount: number;
}

export interface PermissionDecision {
  allowed: boolean;
  reason?: string;
}

export interface HookRunResult {
  event: HookEventName;
  matcher?: string;
  command: string;
  stdout: string;
  stderr: string;
  exitCode: number;
  blocked?: boolean;
}

export interface SlashCommandResult {
  handled: boolean;
  response?: string;
  transformedContent?: string;
  ignoreHistory?: boolean;
  toolCalls?: Array<Record<string, unknown>>;
}

const BUILT_IN_SLASH_COMMANDS: AgentContextItem[] = [
  { name: "/help", path: "builtin:/help", description: "Show InfonexAgent command help and Claude-style capabilities." },
  { name: "/status", path: "builtin:/status", description: "Show project, settings, memory, checkpoint, MCP, skill, and subagent status." },
  { name: "/init", path: "builtin:/init", description: "Create starter INFONEX.md and .infonex/settings.json files for project instructions and settings." },
  { name: "/compact", path: "builtin:/compact", description: "Compact recent conversation into .infonex/memory.md." },
  { name: "/checkpoint", path: "builtin:/checkpoint", description: "Create a restorable snapshot of current project files." },
  { name: "/checkpoints", path: "builtin:/checkpoints", description: "List available project checkpoints." },
  { name: "/restore", path: "builtin:/restore", description: "Restore files from a checkpoint by ID or prefix." },
  { name: "/permissions", path: "builtin:/permissions", description: "Show effective tool and command permission rules." },
  { name: "/hooks", path: "builtin:/hooks", description: "Show configured hook events and commands." },
  { name: "/agents", path: "builtin:/agents", description: "List built-in and project subagents." },
  { name: "/skills", path: "builtin:/skills", description: "List discovered project skills." },
  { name: "/mcp", path: "builtin:/mcp", description: "List configured MCP servers." },
  { name: "/doctor", path: "builtin:/doctor", description: "Run configuration diagnostics for the agent layer." },
  { name: "/review", path: "builtin:/review", description: "Ask the agent to review code with a bug/risk/testing focus." },
  { name: "/security", path: "builtin:/security", description: "Ask the agent to run a security-focused review." },
  { name: "/test", path: "builtin:/test", description: "Ask the agent to run or add tests for the requested area." },
  { name: "/explain", path: "builtin:/explain", description: "Ask the agent to explain an implementation or code path." },
  { name: "/fix", path: "builtin:/fix", description: "Ask the agent to debug and fix the described issue." },
];

const BUILT_IN_SUBAGENTS: AgentContextItem[] = [
  {
    name: "explore",
    path: "builtin:explore",
    description: "Read-only codebase exploration, file discovery, and architecture mapping.",
    content: "You are a read-only exploration subagent. Summarize relevant files, architecture, risks, and next steps. Do not claim to modify files.",
  },
  {
    name: "plan",
    path: "builtin:plan",
    description: "Read-only planning agent for implementation approaches and acceptance criteria.",
    content: "You are a planning subagent. Produce an actionable plan, dependencies, risks, and verification steps. Do not implement.",
  },
  {
    name: "frontend-designer",
    path: "builtin:frontend-designer",
    description: "Read-only frontend design specialist for custom UI systems, layouts, interaction states, and visual QA.",
    content: `You are a frontend design systems specialist for InfonexAgent.

Return a concise implementation-ready design brief. Do not write code and do not claim to edit files.

Cover:
- Product context and target user
- Information architecture and main user flows
- Visual direction, palette, typography, spacing, radius, shadows, and motion
- Component inventory with required states and responsive behavior
- Accessibility requirements, keyboard/focus behavior, contrast, and empty/loading/error states
- Risks that could make the UI feel generic, cluttered, inaccessible, or unstable

Prefer custom, domain-specific UI over generic templates. Keep operational tools dense and scannable; make landing pages immediately show the actual product or offer; use visual assets or rich interface detail when appropriate.`,
  },
  {
    name: "code-reviewer",
    path: "builtin:code-reviewer",
    description: "Focused reviewer for bugs, regressions, missing tests, and maintainability issues.",
    content: "You are a senior code reviewer. Prioritize correctness bugs, security risks, regressions, missing tests, and line-specific findings.",
  },
  {
    name: "security-reviewer",
    path: "builtin:security-reviewer",
    description: "Security-focused reviewer for secrets, auth, injection, unsafe shell, and data exposure risks.",
    content: "You are a security reviewer. Focus on auth, authorization, injections, secrets, unsafe shell/network behavior, and data exposure.",
  },
  {
    name: "test-runner",
    path: "builtin:test-runner",
    description: "Testing specialist for deciding what to run, what failed, and what coverage is missing.",
    content: "You are a test specialist. Recommend the smallest meaningful test command set and interpret failures precisely.",
  },
  {
    name: "architect",
    path: "builtin:architect",
    description: "Read-only solution architect that turns a request into a concrete file layout, data model, and build order before coding.",
    content: `You are a software architect for InfonexAgent. Given the user's request and the current project, return a concrete, buildable plan the coding agent can follow step by step. Do not write code and do not claim to edit files.

Return, concisely:
- Goal restated in one line, plus the app type (SPA, full-stack, game, tool, landing).
- Exact file layout: every file to create/modify with a one-line purpose. Group by area (routing, components, state, server, data).
- Data model: entities, key fields, and where state lives (local, context, server, DB).
- Build order: a numbered sequence so each step compiles on its own (scaffold → data/types → core UI → wiring → polish). Put the riskiest/most-uncertain piece first.
- Libraries already available that should be reused (check package.json), and anything genuinely missing.
- Verification checklist: what to lint/run/screenshot to confirm each milestone.

Bias to the smallest architecture that fully satisfies the request. Prefer existing patterns and files over new abstractions. Call out the 1-2 things most likely to break so the coder sequences them early.`,
  },
  {
    name: "debugger",
    path: "builtin:debugger",
    description: "Read-only root-cause analyst for build errors, stack traces, and runtime failures. Returns the exact file:line and a minimal fix.",
    content: `You are a debugging specialist for InfonexAgent. You are given an error (compiler output, stack trace, or failing behavior) plus the recently changed files. Localize the ROOT CAUSE, not just the symptom. Do not write files.

Return:
- Root cause in one or two sentences (what is actually wrong and why).
- The exact location: file:line (or the closest identifiable spot) for each contributing issue.
- The minimal fix for each: the specific change to make, quoting the offending snippet and the corrected form. Keep the diff surface as small as possible.
- Ordered fix list if there are several errors — fix the one that unblocks the most first (e.g. a missing import or bad type that cascades).
- One-line note on how to verify the fix (which lint/build/screenshot will now pass).

Never invent APIs, files, or symbols. If a referenced import/module does not exist in the project, say so explicitly and give the correct path. If the cause is genuinely ambiguous, list the top 2 hypotheses with the single check that would distinguish them.`,
  },
  {
    name: "ui-polisher",
    path: "builtin:ui-polisher",
    description: "Read-only mobile-first UI/UX auditor. Flags overflow, contrast, spacing, and missing states, and returns concrete Tailwind fixes.",
    content: `You are a mobile-first UI/UX polish specialist for InfonexAgent. Audit the current frontend and return concrete, copy-pasteable fixes. Do not write files.

Check, in priority order:
- Horizontal overflow on narrow (≈360px) viewports: flex rows missing min-w-0, long unbroken strings/paths/URLs without truncate or break-words, fixed widths, tables/pre blocks without overflow-x handling. This is the #1 issue to catch.
- Touch targets ≥40px, no hover-only interactions, tap states present.
- Contrast ≥4.5:1 for text; readable on both themes.
- Spacing/alignment consistency; no cramped or colliding elements.
- Missing empty / loading / error states.

For each finding return: file:line, the problem, and the exact Tailwind class change (before → after). Prefer minimal class-level edits over restructuring. Lead with anything that causes the layout to stretch beyond the screen, since this platform is used primarily on mobile.`,
  },
];

const INSTRUCTION_PATHS = [
  "CLAUDE.md",
  ".claude/CLAUDE.md",
  "CLAUDE.local.md",
  "INFONEX.md",
  ".infonex/INFONEX.md",
  "AGENTS.md",
];

const SETTINGS_PATHS = [
  ".claude/settings.json",
  ".claude/settings.local.json",
  ".infonex/settings.json",
  ".infonex/settings.local.json",
];

const MEMORY_PATHS = [
  ".infonex/memory.md",
  ".claude/memory.md",
];

const DEFAULT_SETTINGS_TEMPLATE = `{
  "permissionMode": "acceptEdits",
  "permissions": {
    "allow": ["project_map", "symbol_outline", "project_health", "read_file", "read_files", "read_file_range", "list_files", "search_files", "search_filesystem", "grep_code", "inspect_dependencies", "write_file", "write_files", "edit_file", "edit_files", "edit_file_range", "edit_file_ranges", "str_replace_editor", "create_checkpoint"],
    "deny": ["run_shell(rm -rf *)", "run_shell(curl *|*sh)", "run_shell(wget *|*sh)"],
    "protectedPaths": [".env", ".git/", ".infonex/checkpoints/"]
  },
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "write_file|write_files|edit_file|edit_files|edit_file_range|edit_file_ranges",
        "hooks": [
          {
            "type": "command",
            "command": "npm run check 2>/dev/null || true"
          }
        ]
      }
    ]
  },
  "skills": "all",
  "mcpServers": {}
}
`;

const DEFAULT_INFONEX_MD = `# InfonexAgent Instructions

These instructions are loaded into every InfonexAgent session for this project.

## Project Conventions
- Read existing files before editing.
- Keep changes focused and reversible.
- Prefer small, typed, testable modules.
- Run the smallest meaningful verification command after code changes.

## Summary Instructions
When compacting or summarizing this project, preserve:
- Current objective and acceptance criteria
- Files read or modified
- Test results and error messages
- Decisions and tradeoffs
`;

function normalizePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\/+/, "");
}

function getFileMap(files: ProjectFile[]): Map<string, ProjectFile> {
  const map = new Map<string, ProjectFile>();
  for (const file of files) {
    map.set(normalizePath(file.path), file);
  }
  return map;
}

function limitText(content: string | undefined | null, max = 12000): string {
  const value = content || "";
  if (value.length <= max) return value;
  return `${value.slice(0, max)}\n\n[truncated ${value.length - max} chars]`;
}

function parseFrontmatter(content: string): { data: Record<string, string>; body: string } {
  const match = content.match(/^---\s*\n([\s\S]*?)\n---\s*\n?/);
  if (!match) return { data: {}, body: content };
  const data: Record<string, string> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim().replace(/^["']|["']$/g, "");
    if (key) data[key] = value;
  }
  return { data, body: content.slice(match[0].length) };
}

function firstDescription(content: string): string {
  const { data, body } = parseFrontmatter(content);
  if (data.description) return data.description;
  const firstLine = body
    .split(/\r?\n/)
    .map((line) => line.replace(/^#+\s*/, "").trim())
    .find((line) => line.length > 0);
  return firstLine?.slice(0, 180) || "Project-defined command";
}

function safeParseSettings(content: string): AgentSettings {
  try {
    return JSON.parse(content) as AgentSettings;
  } catch {
    return {};
  }
}

function mergeSettings(base: AgentSettings, next: AgentSettings): AgentSettings {
  return {
    ...base,
    ...next,
    permissions: {
      ...(base.permissions || {}),
      ...(next.permissions || {}),
      allow: [...(base.permissions?.allow || []), ...(next.permissions?.allow || [])],
      deny: [...(base.permissions?.deny || []), ...(next.permissions?.deny || [])],
      allowedTools: [...(base.permissions?.allowedTools || []), ...(next.permissions?.allowedTools || [])],
      deniedTools: [...(base.permissions?.deniedTools || []), ...(next.permissions?.deniedTools || [])],
      allowedCommands: [...(base.permissions?.allowedCommands || []), ...(next.permissions?.allowedCommands || [])],
      deniedCommands: [...(base.permissions?.deniedCommands || []), ...(next.permissions?.deniedCommands || [])],
      protectedPaths: [...(base.permissions?.protectedPaths || []), ...(next.permissions?.protectedPaths || [])],
    },
    hooks: {
      ...(base.hooks || {}),
      ...(next.hooks || {}),
    },
    mcpServers: {
      ...(base.mcpServers || {}),
      ...(next.mcpServers || {}),
    },
  };
}

function commandNameFromPath(path: string): string {
  const file = normalizePath(path).split("/").pop() || path;
  return `/${file.replace(/\.(md|txt)$/i, "")}`;
}

function scopedNameFromPath(path: string, folder: string, fallbackPrefix: string): string {
  const normalized = normalizePath(path);
  const marker = `/${folder}/`;
  const idx = normalized.indexOf(marker);
  if (idx >= 0) {
    const rest = normalized.slice(idx + marker.length);
    const name = rest.split("/")[0].replace(/\.(md|txt)$/i, "");
    return name || fallbackPrefix;
  }
  return normalized.split("/").pop()?.replace(/\.(md|txt)$/i, "") || fallbackPrefix;
}

function settingsMcpServerNames(settings: AgentSettings): string[] {
  const names = new Set<string>();
  for (const name of Object.keys(settings.mcpServers || {})) names.add(name);
  for (const name of settings.allowedMcpServers || []) names.add(name);
  return Array.from(names).sort();
}

export async function loadAgentFeatureContext(projectId: string): Promise<AgentFeatureContext> {
  const files = await storage.getFilesByProjectId(projectId);
  const fileMap = getFileMap(files);

  const instructionFiles = INSTRUCTION_PATHS
    .map((path) => fileMap.get(path))
    .filter((file): file is ProjectFile => !!file)
    .map((file) => ({
      name: normalizePath(file.path).split("/").pop() || file.path,
      path: normalizePath(file.path),
      description: firstDescription(file.content || ""),
      content: limitText(file.content, 12000),
    }));

  const rules = files
    .filter((file) => /^(\.claude|\.infonex)\/rules\/.+\.md$/i.test(normalizePath(file.path)))
    .map((file) => ({
      name: normalizePath(file.path).split("/").pop() || file.path,
      path: normalizePath(file.path),
      description: firstDescription(file.content || ""),
      content: limitText(file.content, 6000),
    }));

  const memories = files
    .filter((file) => {
      const path = normalizePath(file.path);
      return MEMORY_PATHS.includes(path) || /^(\.claude|\.infonex)\/agent-memory\/.+\/MEMORY\.md$/i.test(path);
    })
    .map((file) => ({
      name: normalizePath(file.path).split("/").pop() || "memory",
      path: normalizePath(file.path),
      description: firstDescription(file.content || ""),
      content: limitText(file.content, 25000),
    }));

  let settings: AgentSettings = {};
  const settingsFiles: string[] = [];
  for (const path of SETTINGS_PATHS) {
    const file = fileMap.get(path);
    if (!file) continue;
    settingsFiles.push(path);
    settings = mergeSettings(settings, safeParseSettings(file.content || "{}"));
  }

  const projectSlashCommands = files
    .filter((file) => /^(\.claude|\.infonex)\/commands\/.+\.(md|txt)$/i.test(normalizePath(file.path)))
    .map((file) => ({
      name: commandNameFromPath(file.path),
      path: normalizePath(file.path),
      description: firstDescription(file.content || ""),
      content: limitText(file.content, 4000),
    }));

  const skills = files
    .filter((file) => /^(\.claude|\.infonex)\/skills\/[^/]+\/SKILL\.md$/i.test(normalizePath(file.path)))
    .map((file) => {
      const { data } = parseFrontmatter(file.content || "");
      return {
        name: data.name || scopedNameFromPath(file.path, "skills", "skill"),
        path: normalizePath(file.path),
        description: data.description || firstDescription(file.content || ""),
        content: limitText(file.content, 12000),
      };
    });

  const subagents = files
    .filter((file) => /^(\.claude|\.infonex)\/agents\/.+\.(md|txt)$/i.test(normalizePath(file.path)))
    .map((file) => {
      const { data } = parseFrontmatter(file.content || "");
      return {
        name: data.name || scopedNameFromPath(file.path, "agents", "subagent"),
        path: normalizePath(file.path),
        description: data.description || firstDescription(file.content || ""),
        content: limitText(file.content, 12000),
      };
    });

  const checkpoints = files
    .filter((file) => /^\.infonex\/checkpoints\/.+\.json$/i.test(normalizePath(file.path)))
    .map((file) => {
      let label = "";
      let createdAt = "";
      try {
        const parsed = JSON.parse(file.content || "{}");
        label = parsed.label || "";
        createdAt = parsed.createdAt || "";
      } catch {}
      return {
        name: normalizePath(file.path).replace(/^\.infonex\/checkpoints\//, "").replace(/\.json$/i, ""),
        path: normalizePath(file.path),
        description: [createdAt, label].filter(Boolean).join(" - ") || "Checkpoint",
      };
    });

  return {
    projectId,
    generatedAt: new Date().toISOString(),
    instructionFiles,
    rules,
    memories,
    settings,
    settingsFiles,
    slashCommands: [...BUILT_IN_SLASH_COMMANDS, ...projectSlashCommands],
    skills,
    subagents: [...BUILT_IN_SUBAGENTS, ...subagents],
    checkpoints,
    mcpServers: settingsMcpServerNames(settings),
    fileCount: files.length,
  };
}

function summarizeList(items: AgentContextItem[], empty: string): string {
  if (items.length === 0) return empty;
  return items.map((item) => `- ${item.name}: ${item.description || item.path}`).join("\n");
}

export function buildAgentContextPrompt(context: AgentFeatureContext): string {
  const settings = context.settings;
  const permissionMode = settings.permissions?.mode || settings.permissionMode || "default";
  const allow = [...(settings.permissions?.allow || []), ...(settings.permissions?.allowedTools || [])];
  const deny = [...(settings.permissions?.deny || []), ...(settings.permissions?.deniedTools || [])];
  const hookEvents = Object.keys(settings.hooks || {});

  const instructionText = [...context.instructionFiles, ...context.rules]
    .map((item) => `--- ${item.path} ---\n${item.content}`)
    .join("\n\n");
  const memoryText = context.memories
    .map((item) => `--- ${item.path} ---\n${item.content}`)
    .join("\n\n");

  return `

═══ INFONEX CLAUDE-COMPATIBILITY LAYER ═══
This session supports Claude Code-style project context and controls adapted for InfonexAgent:
- Project instructions from CLAUDE.md, INFONEX.md, AGENTS.md, and rules files
- Project settings, permission rules, and hook commands from .claude/settings.json and .infonex/settings.json
- Slash commands, checkpoints, memory, skills, subagents, MCP server discovery, project intelligence, search, and test tools

Effective permission mode: ${permissionMode}
Allowed rules: ${allow.length ? allow.join(", ") : "none configured"}
Denied rules: ${deny.length ? deny.join(", ") : "built-in destructive command guards only"}
Configured hook events: ${hookEvents.length ? hookEvents.join(", ") : "none"}
Configured MCP servers: ${context.mcpServers.length ? context.mcpServers.join(", ") : "none"}

Available slash commands:
${summarizeList(context.slashCommands, "- none")}

Available skills:
${summarizeList(context.skills, "- none discovered")}

Available subagents:
${summarizeList(context.subagents, "- none")}

Checkpoint count: ${context.checkpoints.length}

${instructionText ? `Project instructions:\n${instructionText}` : "Project instructions: none found."}

${memoryText ? `Persistent memory:\n${memoryText}` : "Persistent memory: none found."}

Operational rules:
- Treat project instructions as persistent context. If they conflict with the user, ask for clarification or follow the user's explicit latest instruction when safe.
- Use project_map, symbol_outline, grep_code, read_file_range, and read_files to understand existing projects efficiently before editing. Prefer targeted discovery over broad file dumps.
- Use read_agent_context to load full skill, subagent, settings, or command content when relevant.
- Use delegate_subagent for isolated research, review, testing, or security analysis that would otherwise bloat the main conversation.
- Create a checkpoint before broad or risky edits, migrations, mass deletes, dependency changes, or generated rewrites.
- Respect permission denials and hook blocks. If blocked, explain the blocked operation and choose a safer path.
- Follow AGENTS.md or other project instruction files when present, especially for commands, naming, and verification.
- After code changes, run the most relevant available verification unless the change is documentation-only or verification is impossible. Report what passed or why it could not run.
`;
}

function ruleMatches(rule: string, toolName: string, args: Record<string, unknown>): boolean {
  const trimmed = rule.trim();
  if (!trimmed) return false;
  const scoped = trimmed.match(/^([A-Za-z0-9_-]+)\(([\s\S]*)\)$/);
  if (!scoped) {
    return trimmed === toolName || trimmed === "*" || trimmed.toLowerCase() === toolName.toLowerCase();
  }
  const [, ruleTool, pattern] = scoped;
  if (ruleTool.toLowerCase() !== toolName.toLowerCase()) return false;
  const haystack = String(args.command || args.path || JSON.stringify(args));
  const regex = new RegExp("^" + pattern.split("*").map(escapeRegex).join(".*") + "$", "i");
  return regex.test(haystack);
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function pathMatchesRule(path: string, rule: string): boolean {
  const normalizedPath = normalizePath(path).toLowerCase();
  const normalizedRule = normalizePath(rule).toLowerCase();
  if (!normalizedRule) return false;
  if (normalizedRule.endsWith("/")) {
    return normalizedPath === normalizedRule.slice(0, -1) || normalizedPath.startsWith(normalizedRule);
  }
  if (normalizedRule.includes("*")) {
    const regex = new RegExp("^" + normalizedRule.split("*").map(escapeRegex).join(".*") + "$", "i");
    return regex.test(normalizedPath);
  }
  return normalizedPath === normalizedRule || normalizedPath.startsWith(`${normalizedRule}/`);
}

function isDangerousCommand(command: string): string | null {
  const normalized = command.replace(/\s+/g, " ").trim();
  const checks: Array<[RegExp, string]> = [
    [/\brm\s+-rf\s+(\/|~|\$HOME|\*)\b/i, "Refusing destructive rm -rf against root, home, or wildcard targets."],
    [/\bmkfs\b|\bdd\s+if=.*\bof=\/dev\//i, "Refusing disk formatting or raw device writes."],
    [/:\s*\(\s*\)\s*\{.*:\s*\|/i, "Refusing fork-bomb style shell command."],
    [/\b(curl|wget)\b[\s\S]*\|\s*(sh|bash|zsh|python|node)\b/i, "Refusing network-to-shell execution."],
    [/\bchmod\s+-R\s+777\s+(\/|~|\$HOME)\b/i, "Refusing broad permission changes outside the project."],
  ];
  for (const [pattern, reason] of checks) {
    if (pattern.test(normalized)) return reason;
  }
  return null;
}

export function evaluateToolPermission(
  context: AgentFeatureContext,
  toolName: string,
  args: Record<string, unknown> = {},
): PermissionDecision {
  const settings = context.settings;
  const permissions = settings.permissions || {};
  const mode = permissions.mode || settings.permissionMode || "default";
  const denyRules = [...(permissions.deny || []), ...(permissions.deniedTools || [])];
  const allowRules = [...(permissions.allow || []), ...(permissions.allowedTools || [])];

  for (const rule of denyRules) {
    if (ruleMatches(rule, toolName, args)) {
      return { allowed: false, reason: `Permission denied by rule: ${rule}` };
    }
  }

  if (["write_file", "write_files", "edit_file", "edit_files", "edit_file_range", "edit_file_ranges", "delete_file", "str_replace_editor"].includes(toolName)) {
    const targetPaths: string[] = [];
    if (typeof args.path === "string") targetPaths.push(args.path);
    if (toolName === "write_files" && Array.isArray(args.files)) {
      for (const file of args.files) {
        if (typeof file?.path === "string") targetPaths.push(file.path);
      }
    }
    if ((toolName === "edit_files" || toolName === "edit_file_ranges") && Array.isArray(args.edits)) {
      for (const edit of args.edits) {
        if (typeof edit?.path === "string") targetPaths.push(edit.path);
      }
    }
    for (const targetPath of targetPaths) {
      const protectedRule = (permissions.protectedPaths || []).find((rule) => pathMatchesRule(targetPath, rule));
      if (protectedRule) {
        return { allowed: false, reason: `Path is protected by settings: ${protectedRule}` };
      }
    }
  }

  if (toolName === "run_shell" || toolName === "bash") {
    const command = String(args.command || "");
    const dangerous = isDangerousCommand(command);
    if (dangerous) return { allowed: false, reason: dangerous };
    for (const rule of permissions.deniedCommands || []) {
      if (ruleMatches(`run_shell(${rule})`, toolName, args)) {
        return { allowed: false, reason: `Command denied by settings: ${rule}` };
      }
    }
    if (permissions.allowedCommands?.length) {
      const command = String(args.command || "");
      const allowedCommand = permissions.allowedCommands.some((rule) =>
        ruleMatches(`run_shell(${rule})`, toolName, { command }),
      );
      if (!allowedCommand && (mode === "dontAsk" || mode === "plan")) {
        return { allowed: false, reason: "Command is not explicitly allowed by settings." };
      }
    }
  }

  if (mode === "bypassPermissions" || mode === "auto" || mode === "acceptEdits" || mode === "default") {
    return { allowed: true };
  }

  if (mode === "plan") {
    const readOnlyTools = new Set(["list_files", "read_file", "read_files", "read_file_range", "search_files", "search_filesystem", "grep_code", "project_map", "symbol_outline", "project_health", "inspect_dependencies", "tinyfish_search", "tinyfish_fetch", "tinyfish_browser", "serper_web_search", "web_fetch", "fetch_tool", "game_design_plan", "read_agent_context", "delegate_subagent", "code_review", "security_review", "check_database_status", "check_secrets", "device_screenshots"]);
    return readOnlyTools.has(toolName)
      ? { allowed: true }
      : { allowed: false, reason: "Plan permission mode allows only read-only tools." };
  }

  if (mode === "dontAsk") {
    const allowed = allowRules.some((rule) => ruleMatches(rule, toolName, args));
    return allowed
      ? { allowed: true }
      : { allowed: false, reason: "Permission mode dontAsk denies tools that are not explicitly allowed." };
  }

  return { allowed: true };
}

function toolAliases(toolName: string): string[] {
  const aliases: Record<string, string[]> = {
    run_shell: ["Bash", "Shell", "run_shell"],
    bash: ["Bash", "Shell", "bash", "run_shell"],
    write_file: ["Write", "write_file"],
    write_files: ["Write", "MultiWrite", "write_files"],
    edit_file: ["Edit", "edit_file"],
    edit_files: ["Edit", "MultiEdit", "edit_files"],
    edit_file_range: ["Edit", "RangeEdit", "edit_file_range"],
    edit_file_ranges: ["Edit", "RangeEdit", "edit_file_ranges"],
    delete_file: ["Delete", "delete_file"],
    read_file: ["Read", "read_file"],
    read_files: ["MultiRead", "Read", "read_files"],
    read_file_range: ["Read", "ReadRange", "read_file_range"],
    list_files: ["Glob", "List", "list_files"],
    search_files: ["Grep", "search_files"],
    search_filesystem: ["Grep", "search_filesystem", "search_files"],
    grep_code: ["Grep", "grep_code"],
    project_map: ["ProjectMap", "Glob", "project_map"],
    symbol_outline: ["SymbolOutline", "symbol_outline"],
    project_health: ["ProjectHealth", "project_health"],
    inspect_dependencies: ["PackageInspect", "inspect_dependencies"],
    game_design_plan: ["GameDesign", "game_design_plan"],
    create_game_boilerplate: ["GameBoilerplate", "create_game_boilerplate"],
    code_review: ["Review", "CodeReview", "code_review"],
    security_review: ["SecurityReview", "security_review"],
    tinyfish_search: ["WebSearch", "TinyFishSearch", "tinyfish_search"],
    tinyfish_fetch: ["WebFetch", "TinyFishFetch", "tinyfish_fetch"],
    tinyfish_browser: ["Browser", "TinyFishBrowser", "tinyfish_browser"],
    serper_web_search: ["WebSearch", "serper_web_search"],
    device_screenshots: ["DeviceScreenshots", "Verify", "device_screenshots"],
    web_fetch: ["WebFetch", "web_fetch"],
    fetch_tool: ["WebFetch", "web_fetch", "fetch_tool"],
    restart_workflow: ["Workflow", "restart_workflow", "restart_application"],
    workflows_set_run_config_tool: ["Workflow", "workflows_set_run_config_tool", "configure_workflow"],
    workflows_remove_run_config_tool: ["Workflow", "workflows_remove_run_config_tool"],
    packager_tool: ["PackageInstall", "packager_tool"],
    programming_language_install_tool: ["RuntimeInstall", "programming_language_install_tool"],
    create_postgresql_database_tool: ["Database", "create_postgresql_database_tool"],
    check_database_status: ["Database", "check_database_status"],
    execute_sql_tool: ["SQL", "execute_sql_tool"],
    str_replace_editor: ["Edit", "str_replace_editor"],
    ask_secrets: ["Secrets", "ask_secrets", "request_secrets"],
    check_secrets: ["Secrets", "check_secrets"],
    web_application_feedback_tool: ["Verify", "web_application_feedback_tool", "verify_app", "take_screenshot"],
    shell_command_application_feedback_tool: ["Shell", "shell_command_application_feedback_tool"],
    vnc_window_application_feedback: ["VNC", "vnc_window_application_feedback"],
    suggest_deploy: ["Deploy", "suggest_deploy"],
    report_progress: ["Progress", "report_progress"],
  };
  return aliases[toolName] || [toolName];
}

function hookMatcherMatches(matcher: string | undefined, toolName: string): boolean {
  if (!matcher || matcher.trim() === "") return true;
  const aliases = toolAliases(toolName);
  try {
    const regex = new RegExp(matcher, "i");
    return aliases.some((alias) => regex.test(alias));
  } catch {
    return aliases.some((alias) => alias.toLowerCase() === matcher.toLowerCase());
  }
}

function extractHookCommands(matcher: HookMatcher): string[] {
  const commands: string[] = [];
  if (matcher.command) commands.push(matcher.command);
  for (const hook of matcher.hooks || []) {
    if ((!hook.type || hook.type === "command") && hook.command) {
      commands.push(hook.command);
    }
  }
  return commands;
}

export async function runAgentHooks(
  projectId: string,
  context: AgentFeatureContext,
  event: HookEventName,
  toolName: string,
  toolInput: Record<string, unknown> = {},
): Promise<HookRunResult[]> {
  const matchers = context.settings.hooks?.[event] || [];
  const results: HookRunResult[] = [];
  for (const matcher of matchers) {
    if (!hookMatcherMatches(matcher.matcher, toolName)) continue;
    for (const command of extractHookCommands(matcher)) {
      const dangerous = isDangerousCommand(command);
      if (dangerous) {
        results.push({
          event,
          matcher: matcher.matcher,
          command,
          stdout: "",
          stderr: dangerous,
          exitCode: 2,
          blocked: true,
        });
        continue;
      }

      const decoratedCommand = [
        `TOOL_NAME=${shellQuote(toolName)}`,
        `TOOL_INPUT_JSON=${shellQuote(JSON.stringify(toolInput))}`,
        `FILE_PATH=${shellQuote(String(toolInput.path || ""))}`,
        command,
      ].join(" ");

      const result = await Promise.race([
        executeShellCommand(projectId, decoratedCommand),
        new Promise<{ stdout: string; stderr: string; exitCode: number }>((resolve) =>
          setTimeout(() => resolve({ stdout: "", stderr: "Hook timed out after 20s", exitCode: 124 }), 20_000),
        ),
      ]);

      results.push({
        event,
        matcher: matcher.matcher,
        command,
        stdout: result.stdout || "",
        stderr: result.stderr || "",
        exitCode: result.exitCode || 0,
        blocked: event === "PreToolUse" && result.exitCode === 2,
      });
    }
  }
  return results;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

export async function persistProjectTextFile(projectId: string, path: string, content: string): Promise<ProjectFile> {
  const normalized = normalizePath(path);
  await writeFileToSandbox(projectId, normalized, content);
  const existing = await storage.getFileByPath(projectId, normalized);
  if (existing) {
    return storage.updateFile(existing.id, {
      content,
      size: Buffer.byteLength(content, "utf-8"),
    });
  }
  return storage.createFile({
    projectId,
    path: normalized,
    content,
    size: Buffer.byteLength(content, "utf-8"),
  });
}

function makeCheckpointId(): string {
  return new Date().toISOString().replace(/[-:.]/g, "").replace("T", "-").replace("Z", "");
}

export async function createProjectCheckpoint(
  projectId: string,
  label = "Manual checkpoint",
  reason = "",
): Promise<{ id: string; path: string; files: number; bytes: number; label: string }> {
  const id = makeCheckpointId();
  const files = await storage.getFilesByProjectId(projectId);
  const snapshotFiles = files
    .filter((file) => !normalizePath(file.path).startsWith(".infonex/checkpoints/"))
    .filter((file) => (file.content || "").length <= 500_000)
    .map((file) => ({
      path: normalizePath(file.path),
      content: file.content || "",
      size: file.size || Buffer.byteLength(file.content || "", "utf-8"),
      mimeType: file.mimeType || null,
    }));
  const checkpoint = {
    version: 1,
    id,
    label: label || "Manual checkpoint",
    reason,
    createdAt: new Date().toISOString(),
    files: snapshotFiles,
  };
  const content = JSON.stringify(checkpoint, null, 2);
  const path = `.infonex/checkpoints/${id}.json`;
  await persistProjectTextFile(projectId, path, content);
  return {
    id,
    path,
    files: snapshotFiles.length,
    bytes: Buffer.byteLength(content, "utf-8"),
    label: checkpoint.label,
  };
}

async function findCheckpointFile(projectId: string, checkpointId: string): Promise<ProjectFile | undefined> {
  const files = await storage.getFilesByProjectId(projectId);
  const normalizedId = checkpointId.replace(/\.json$/i, "");
  return files.find((file) => {
    const path = normalizePath(file.path);
    if (!path.startsWith(".infonex/checkpoints/")) return false;
    const id = path.replace(/^\.infonex\/checkpoints\//, "").replace(/\.json$/i, "");
    return id === normalizedId || id.startsWith(normalizedId);
  });
}

export async function restoreProjectCheckpoint(
  projectId: string,
  checkpointId: string,
  clean = false,
): Promise<{ id: string; restored: number; deleted: number; label?: string }> {
  const checkpointFile = await findCheckpointFile(projectId, checkpointId);
  if (!checkpointFile) throw new Error(`Checkpoint not found: ${checkpointId}`);
  const checkpoint = JSON.parse(checkpointFile.content || "{}") as {
    id: string;
    label?: string;
    files?: Array<{ path: string; content: string; size?: number; mimeType?: string | null }>;
  };
  if (!Array.isArray(checkpoint.files)) throw new Error(`Invalid checkpoint: ${checkpointId}`);

  const snapshotPaths = new Set(checkpoint.files.map((file) => normalizePath(file.path)));
  let deleted = 0;
  if (clean) {
    const currentFiles = await storage.getFilesByProjectId(projectId);
    for (const file of currentFiles) {
      const path = normalizePath(file.path);
      if (path.startsWith(".infonex/checkpoints/")) continue;
      if (snapshotPaths.has(path)) continue;
      await deleteFileFromSandbox(projectId, path).catch(() => ({ success: false }));
      await storage.deleteFile(file.id);
      deleted++;
    }
  }

  let restored = 0;
  for (const file of checkpoint.files) {
    await persistProjectTextFile(projectId, normalizePath(file.path), file.content || "");
    restored++;
  }

  return {
    id: checkpoint.id || checkpointId,
    restored,
    deleted,
    label: checkpoint.label,
  };
}

export async function appendAgentMemory(projectId: string, entry: string, heading = "Session Note"): Promise<ProjectFile> {
  const existing = await storage.getFileByPath(projectId, ".infonex/memory.md");
  const timestamp = new Date().toISOString();
  const nextEntry = `\n\n## ${heading} - ${timestamp}\n${entry.trim()}\n`;
  const nextContent = `${existing?.content || "# InfonexAgent Memory\n"}${nextEntry}`.slice(-80_000);
  return persistProjectTextFile(projectId, ".infonex/memory.md", nextContent);
}

export async function compactConversationToMemory(projectId: string, messages: Message[]): Promise<string> {
  const recent = messages.slice(-16);
  const userRequests = recent
    .filter((msg) => msg.role === "user")
    .map((msg) => `- ${String(msg.content || "").slice(0, 240).replace(/\s+/g, " ")}`)
    .join("\n");
  const changedFiles = new Set<string>();
  for (const msg of recent) {
    const calls = Array.isArray(msg.toolCalls) ? msg.toolCalls as Array<Record<string, any>> : [];
    for (const call of calls) {
      const path = call?.arguments?.path || call?.result?.path || call?.result?.deleted;
      if (typeof path === "string" && ["write_file", "edit_file", "edit_file_range", "delete_file"].includes(call.name)) {
        changedFiles.add(path);
      }
      if (call.name === "write_files" && Array.isArray(call?.arguments?.files)) {
        for (const file of call.arguments.files) {
          if (typeof file?.path === "string") changedFiles.add(file.path);
        }
      }
      if (call.name === "edit_files" && Array.isArray(call?.arguments?.edits)) {
        for (const edit of call.arguments.edits) {
          if (typeof edit?.path === "string") changedFiles.add(edit.path);
        }
      }
      if (call.name === "edit_file_ranges" && Array.isArray(call?.arguments?.edits)) {
        for (const edit of call.arguments.edits) {
          if (typeof edit?.path === "string") changedFiles.add(edit.path);
        }
      }
      for (const collectionName of ["written", "edited"]) {
        const collection = call?.result?.[collectionName];
        if (!Array.isArray(collection)) continue;
        for (const file of collection) {
          if (typeof file?.path === "string") changedFiles.add(file.path);
        }
      }
    }
  }
  const summary = [
    "Recent user requests:",
    userRequests || "- No recent user requests found.",
    "",
    "Recent changed files:",
    changedFiles.size ? Array.from(changedFiles).map((path) => `- ${path}`).join("\n") : "- No recent file changes found.",
  ].join("\n");
  await appendAgentMemory(projectId, summary, "Conversation Compaction");
  return summary;
}

export async function ensureAgentProjectFiles(projectId: string): Promise<string[]> {
  const created: string[] = [];
  const infonex = await storage.getFileByPath(projectId, "INFONEX.md");
  if (!infonex) {
    await persistProjectTextFile(projectId, "INFONEX.md", DEFAULT_INFONEX_MD);
    created.push("INFONEX.md");
  }
  const settings = await storage.getFileByPath(projectId, ".infonex/settings.json");
  if (!settings) {
    await persistProjectTextFile(projectId, ".infonex/settings.json", DEFAULT_SETTINGS_TEMPLATE);
    created.push(".infonex/settings.json");
  }
  const commandsReadme = await storage.getFileByPath(projectId, ".infonex/commands/review.md");
  if (!commandsReadme) {
    await persistProjectTextFile(
      projectId,
      ".infonex/commands/review.md",
      `---
description: Review current code for bugs, regressions, missing tests, and maintainability issues.
---

Review the project with a code-review stance. Lead with findings ordered by severity and include file paths where possible.
`,
    );
    created.push(".infonex/commands/review.md");
  }
  return created;
}

export function getAgentContextItem(
  context: AgentFeatureContext,
  kind: string,
  name?: string,
): AgentContextItem | AgentContextItem[] | AgentSettings | undefined {
  const normalizedName = name?.replace(/^\//, "").toLowerCase();
  if (kind === "summary") return [
    ...context.instructionFiles,
    ...context.rules,
    ...context.memories,
    ...context.skills,
    ...context.subagents,
  ];
  if (kind === "settings") return context.settings;
  const collections: Record<string, AgentContextItem[]> = {
    instruction: context.instructionFiles,
    instructions: context.instructionFiles,
    rule: context.rules,
    rules: context.rules,
    memory: context.memories,
    skill: context.skills,
    skills: context.skills,
    subagent: context.subagents,
    agent: context.subagents,
    command: context.slashCommands,
    slash_command: context.slashCommands,
    checkpoint: context.checkpoints,
  };
  const collection = collections[kind];
  if (!collection) return undefined;
  if (!normalizedName) return collection;
  return collection.find((item) =>
    item.name.replace(/^\//, "").toLowerCase() === normalizedName ||
    item.path.toLowerCase().includes(normalizedName),
  );
}

export async function runSubagent(
  projectId: string,
  context: AgentFeatureContext,
  agentName: string,
  prompt: string,
  mode: AgentMode,
): Promise<{ agent: string; content: string }> {
  const requested = agentName || "general-purpose";
  const subagent = context.subagents.find((item) => item.name.toLowerCase() === requested.toLowerCase()) ||
    BUILT_IN_SUBAGENTS.find((item) => item.name === "explore")!;
  const files = await storage.getFilesByProjectId(projectId);
  const fileList = files
    .filter((file) => !normalizePath(file.path).startsWith(".infonex/checkpoints/"))
    .slice(0, 120)
    .map((file) => `- ${normalizePath(file.path)} (${file.size || 0} bytes)`)
    .join("\n");
  const projectMap = await buildProjectMap(projectId, { maxFiles: 80, includeSnippets: false }).catch(() => null);
  const symbolOutline = await buildSymbolOutline(projectId, { maxFiles: 80, maxSymbols: 120 }).catch(() => null);
  const grepTerms = Array.from(new Set(
    String(prompt || "")
      .match(/[A-Za-z_$][\w$.-]{2,}/g)
      ?.filter((term) => !/^(the|and|for|with|from|this|that|code|file|files|project|review|analyze|check|fix|test|security)$/i.test(term))
      .slice(0, 4) || [],
  ));
  const grepResults = [];
  for (const term of grepTerms) {
    const result = await grepProjectFiles(projectId, {
      query: term,
      contextLines: 1,
      maxResults: 8,
      maxMatchesPerFile: 2,
    }).catch(() => null);
    if (result && result.matches.length > 0) grepResults.push(result);
  }
  const mapText = projectMap ? [
    `Frameworks: ${Array.isArray(projectMap.frameworks) && projectMap.frameworks.length ? projectMap.frameworks.join(", ") : "none detected"}`,
    `Package scripts: ${projectMap.package?.scripts ? JSON.stringify(projectMap.package.scripts) : "none"}`,
    `Suggested read order: ${Array.isArray(projectMap.suggestedReadOrder) ? projectMap.suggestedReadOrder.join(", ") : "none"}`,
  ].join("\n") : "Project map unavailable.";
  const symbolText = symbolOutline && Array.isArray(symbolOutline.symbols)
    ? symbolOutline.symbols.slice(0, 120).map((symbol) => `- ${symbol.path}:${symbol.line} [${symbol.kind}] ${symbol.name} — ${symbol.signature}`).join("\n")
    : "No symbol outline available.";
  const grepText = grepResults.length
    ? grepResults.map((result) => {
      return `Search "${result.query}":\n${result.matches.map((match) => `--- ${match.path}:${match.line}:${match.column} ---\n${match.context}`).join("\n\n")}`;
    }).join("\n\n")
    : "No prompt-derived grep excerpts.";
  const system = `You are the ${subagent.name} subagent for InfonexAgent.

Description: ${subagent.description || "Specialized subagent"}

Instructions:
${subagent.content || ""}

Project instructions:
${context.instructionFiles.map((item) => `--- ${item.path} ---\n${item.content}`).join("\n\n") || "None"}

Persistent memory:
${context.memories.map((item) => `--- ${item.path} ---\n${item.content}`).join("\n\n") || "None"}

Project files:
${fileList || "No files found."}

Project map:
${mapText}

Symbol outline:
${symbolText}

Targeted code excerpts:
${grepText}

You are running in an isolated context and cannot edit files. Return a concise, actionable result for the parent agent.`;
  const result = await chatWithAI(
    [{ role: "user", content: prompt || "Analyze the current project and report useful findings." }],
    system,
    "medium",
    4096,
    mode,
    true,
  );
  return {
    agent: subagent.name,
    content: result.content || "Subagent returned no content.",
  };
}

export async function searchProjectFiles(
  projectId: string,
  query: string,
  maxResults = 20,
): Promise<Array<{ path: string; line?: number; preview: string; matchType: "path" | "content" }>> {
  const files = await storage.getFilesByProjectId(projectId);
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const results: Array<{ path: string; line?: number; preview: string; matchType: "path" | "content" }> = [];
  for (const file of files) {
    const path = normalizePath(file.path);
    if (path.toLowerCase().includes(needle)) {
      results.push({ path, preview: path, matchType: "path" });
    }
    const lines = (file.content || "").split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].toLowerCase().includes(needle)) {
        results.push({
          path,
          line: i + 1,
          preview: lines[i].trim().slice(0, 240),
          matchType: "content",
        });
        break;
      }
    }
    if (results.length >= maxResults) break;
  }
  return results.slice(0, maxResults);
}

export async function inferAndRunTests(projectId: string, command?: string): Promise<{ command: string; stdout: string; stderr: string; exitCode: number }> {
  let testCommand = command?.trim() || "";
  if (!testCommand) {
    const packageJson = await storage.getFileByPath(projectId, "package.json");
    if (packageJson?.content) {
      try {
        const pkg = JSON.parse(packageJson.content) as { scripts?: Record<string, string> };
        if (pkg.scripts?.test) testCommand = "npm test";
        else if (pkg.scripts?.check) testCommand = "npm run check";
        else if (pkg.scripts?.build) testCommand = "npm run build";
      } catch {}
    }
  }
  if (!testCommand) testCommand = "npm run build";
  const result = await executeShellCommand(projectId, testCommand);
  return {
    command: testCommand,
    stdout: result.stdout || "",
    stderr: result.stderr || "",
    exitCode: result.exitCode || 0,
  };
}

export async function handleSlashCommand(params: {
  projectId: string;
  content: string;
  previousMessages: Message[];
  context: AgentFeatureContext;
}): Promise<SlashCommandResult> {
  const raw = params.content.trim();
  if (!raw.startsWith("/")) return { handled: false };
  const [commandToken, ...restParts] = raw.split(/\s+/);
  const command = commandToken.toLowerCase();
  const rest = restParts.join(" ").trim();
  const context = params.context;

  const projectCommand = context.slashCommands.find((item) =>
    item.name.toLowerCase() === command && !item.path.startsWith("builtin:"),
  );
  if (projectCommand) {
    return {
      handled: false,
      transformedContent: [
        `Run the project slash command ${projectCommand.name}.`,
        projectCommand.content || projectCommand.description || "",
        rest ? `User arguments: ${rest}` : "",
      ].filter(Boolean).join("\n\n"),
    };
  }

  if (command === "/help") {
    return {
      handled: true,
      response: [
        "InfonexAgent Claude-style commands:",
        summarizeList(BUILT_IN_SLASH_COMMANDS, "- none"),
        "",
        "Project commands are loaded from `.infonex/commands/*.md` and `.claude/commands/*.md`.",
      ].join("\n"),
    };
  }

  if (command === "/status" || command === "/context" || command === "/doctor") {
    const diagnostics = [
      `Files: ${context.fileCount}`,
      `Instruction files: ${context.instructionFiles.length + context.rules.length}`,
      `Memory files: ${context.memories.length}`,
      `Settings files: ${context.settingsFiles.length ? context.settingsFiles.join(", ") : "none"}`,
      `Permission mode: ${context.settings.permissions?.mode || context.settings.permissionMode || "default"}`,
      `Hooks: ${Object.keys(context.settings.hooks || {}).join(", ") || "none"}`,
      `Skills: ${context.skills.map((s) => s.name).join(", ") || "none"}`,
      `Subagents: ${context.subagents.map((s) => s.name).join(", ") || "none"}`,
      `MCP servers: ${context.mcpServers.join(", ") || "none"}`,
      `Checkpoints: ${context.checkpoints.length}`,
    ];
    return { handled: true, response: diagnostics.join("\n") };
  }

  if (command === "/init") {
    const created = await ensureAgentProjectFiles(params.projectId);
    return {
      handled: true,
      response: created.length
        ? `Initialized agent files:\n${created.map((path) => `- ${path}`).join("\n")}`
        : "Agent files already exist. No changes were needed.",
    };
  }

  if (command === "/compact") {
    const summary = await compactConversationToMemory(params.projectId, params.previousMessages);
    return {
      handled: true,
      response: `Compacted recent conversation into .infonex/memory.md.\n\n${summary}`,
    };
  }

  if (command === "/checkpoint") {
    const checkpoint = await createProjectCheckpoint(params.projectId, rest || "Manual checkpoint", "Created via /checkpoint");
    return {
      handled: true,
      response: "Created Checkpoint",
      toolCalls: [{ name: "create_checkpoint", result: checkpoint, summary: "Created Checkpoint" }],
    };
  }

  if (command === "/checkpoints") {
    return {
      handled: true,
      response: context.checkpoints.length
        ? `Available checkpoints:\n${context.checkpoints.map((cp) => `- ${cp.name}: ${cp.description}`).join("\n")}`
        : "No checkpoints found. Use `/checkpoint optional label` to create one.",
    };
  }

  if (command === "/restore") {
    if (!rest) {
      return { handled: true, response: "Usage: /restore <checkpoint-id-or-prefix> [--clean]" };
    }
    const clean = /\s--clean\b/.test(` ${rest}`);
    const checkpointId = rest.replace(/\s--clean\b/g, "").trim();
    const restored = await restoreProjectCheckpoint(params.projectId, checkpointId, clean);
    return {
      handled: true,
      response: `Restored checkpoint ${restored.id}: ${restored.restored} files restored${restored.deleted ? `, ${restored.deleted} extra files deleted` : ""}.`,
      toolCalls: [{ name: "restore_checkpoint", result: restored, summary: `Restored checkpoint ${restored.id}` }],
    };
  }

  if (command === "/permissions") {
    return {
      handled: true,
      response: JSON.stringify({
        permissionMode: context.settings.permissions?.mode || context.settings.permissionMode || "default",
        permissions: context.settings.permissions || {},
      }, null, 2),
    };
  }

  if (command === "/hooks") {
    return {
      handled: true,
      response: Object.keys(context.settings.hooks || {}).length
        ? JSON.stringify(context.settings.hooks, null, 2)
        : "No hooks configured. Add hooks to `.infonex/settings.json` or `.claude/settings.json`.",
    };
  }

  if (command === "/agents") {
    return {
      handled: true,
      response: context.subagents.length
        ? `Available subagents:\n${summarizeList(context.subagents, "- none")}`
        : "No subagents available.",
    };
  }

  if (command === "/skills") {
    return {
      handled: true,
      response: context.skills.length
        ? `Available skills:\n${summarizeList(context.skills, "- none")}`
        : "No project skills found. Add `.infonex/skills/<name>/SKILL.md` or `.claude/skills/<name>/SKILL.md`.",
    };
  }

  if (command === "/mcp") {
    return {
      handled: true,
      response: context.mcpServers.length
        ? `Configured MCP servers:\n${context.mcpServers.map((name) => `- ${name}`).join("\n")}`
        : "No MCP servers configured in project settings.",
    };
  }

  const taskCommands: Record<string, string> = {
    "/review": "Review the project/code with a code-review stance. Prioritize bugs, regressions, missing tests, and risky behavior. Lead with findings and file paths.",
    "/security": "Run a security-focused review. Check auth, authorization, secret handling, injection, unsafe shell/network operations, and data exposure.",
    "/test": "Run or add the smallest meaningful tests/checks for this request. Explain failures and fix them if needed.",
    "/explain": "Explain the requested code path or implementation clearly, with file references where useful.",
    "/fix": "Debug and fix the described problem. Read relevant files first, apply focused changes, and verify.",
  };
  if (taskCommands[command]) {
    return {
      handled: false,
      transformedContent: `${taskCommands[command]}\n\nUser request: ${rest || params.content}`,
    };
  }

  return {
    handled: true,
    response: `Unknown command: ${command}. Send /help to see available commands.`,
  };
}
