import { ToolCall } from "./parseTools.js";
import { Agent as UndiciAgent } from "undici";
import { THREE_GENERATION_PROMPT } from "./threeGeneration.js";
import { MCP_COMPAT_NATIVE_TOOLS } from "./mcpCompatTools.js";
import { openaiResponsesStream, resolveOpenAIModel } from "./providers/openaiResponses.js";
import {
  FREEMODEL_MESSAGES_URL,
  currentFreeModelKey,
  rotateFreeModelKey,
  freeModelKeyPoolSize,
  resolveFreeModelModel,
  freeModelThinkingParams,
} from "./providers/freemodel.js";
import {
  EMERGENTAGENT_MESSAGES_URL,
  currentEmergentAgentKey,
  resolveEmergentAgentModel,
  emergentAgentThinkingParams,
} from "./providers/emergentagent.js";
import { renderSkillsIndex } from "./skills.js";

interface Message {
  role: "user" | "assistant" | "system";
  content: string | any[];
  attachments?: any;
}

interface ChatResponse {
  content: string;
  thinking?: string;
  toolCalls?: ToolCall[];
}

// Provider selection: ANTHROPIC (default) keeps the existing Claude implementation,
// OPENAI routes through the OpenAI Responses API provider, FREEMODEL routes
// through cc.freemodel.dev, EMERGENTAGENT routes through integrations.emergentagent.com
// (both Anthropic Messages API, shared streaming code).
const AI_PROVIDER = (process.env.AI_PROVIDER || "ANTHROPIC").trim().toUpperCase();

// If the base URL is just a base (e.g. https://models.infonex.tech),
// automatically append the Anthropic Messages API path.
// If it already ends with /messages, use as-is.
// Legacy AI_MODEL_* vars are kept as fallbacks so existing deployments keep working.
const _rawBaseUrl = (process.env.ANTHROPIC_BASE_URL || process.env.AI_MODEL_BASE_URL || "").replace(/\/+$/, "");
const ANTHROPIC_MESSAGES_URL = _rawBaseUrl.endsWith("/messages")
  ? _rawBaseUrl
  : `${_rawBaseUrl}/v1/messages`;
const AI_API_KEY = process.env.ANTHROPIC_API_KEY || process.env.AI_MODEL_API_KEY || "";
const ANTHROPIC_VERSION = "2023-06-01";
// Truncated multi-file responses force whole extra full-context iterations,
// so give the model room. Override with AI_MAX_TOKENS when a provider caps lower.
const AI_MAX_TOKENS = parseInt(process.env.AI_MAX_TOKENS || '', 10) || 32000;
const AI_FETCH_DISPATCHER = new UndiciAgent({
  bodyTimeout: 0,
  headersTimeout: 2 * 60 * 1000,
});

const MODEL_ID = process.env.ANTHROPIC_MODEL || "claude-opus-4.8";
const MODELS = {
  lite: "gpt-4o-mini",
  economy: "claude-sonnet-4-20250514",
  power: "gpt-4o",
} as const;
export type AgentMode = keyof typeof MODELS;

type ReasoningEffort = "low" | "medium" | "high" | "max";
const EFFORT_LEVELS_BY_MODE: Record<AgentMode, ReasoningEffort[]> = {
  lite: ["low", "medium"],
  economy: ["low", "medium", "high"],
  power: ["low", "medium", "high", "max"],
};

const DEFAULT_EFFORTS: Record<AgentMode, ReasoningEffort> = {
  lite: "medium",
  economy: "medium",
  power: "high",
};

function resolveReasoningEffort(mode: AgentMode, effortLevel?: string): ReasoningEffort {
  if (!effortLevel || !EFFORT_LEVELS_BY_MODE[mode].includes(effortLevel as ReasoningEffort)) {
    return DEFAULT_EFFORTS[mode];
  }
  return effortLevel as ReasoningEffort;
}

interface NativeTool {
  name: string;
  description: string;
  input_schema: {
    type: "object";
    properties: Record<string, any>;
    required?: string[];
  };
}

const NATIVE_TOOLS: NativeTool[] = [
  {
    name: "create_boilerplate",
    description: "Create a complete starter project. Use for new projects instead of hand-writing the baseline. Select react-vite for most frontend apps and WebGL/3D work, expo for native Android/mobile apps (React Native — REQUIRED for mobile projects), nextjs for App Router/product sites with route handlers, node-express for TypeScript APIs, fastapi for Python APIs, and specialized templates for payments/auth/realtime/email/database work.",
    input_schema: {
      type: "object" as const,
      properties: {
        type: {
          type: "string",
          enum: ["react-vite", "expo", "node-express", "nextjs", "fastapi", "django", "svelte", "stripe-payment", "openai-chat", "auth-system", "real-time-app", "email-service", "database-orm"],
          description: "The boilerplate type to create"
        }
      },
      required: ["type"]
    }
  },
  {
    name: "game_design_plan",
    description: "Create a structured game development plan before implementing a browser game. Use for gameplay mechanics, controls, scenes, asset needs, camera, core loop, milestones, and recommended files.",
    input_schema: {
      type: "object" as const,
      properties: {
        title: { type: "string", description: "Game title or working title" },
        genre: { type: "string", enum: ["arcade", "platformer", "puzzle", "shooter", "racer", "rpg", "sandbox"], description: "Game genre" },
        engine: { type: "string", enum: ["canvas", "phaser", "three"], description: "Preferred game engine/renderer" },
        theme: { type: "string", description: "Visual/theme direction, e.g. neon space, forest puzzle, low-poly racing" },
        target: { type: "string", description: "Target platform or UX constraints, e.g. mobile friendly, desktop keyboard, touch controls" }
      },
      required: []
    }
  },
  {
    name: "create_game_boilerplate",
    description: "Create a playable browser game starter project. Use for new game projects before custom implementation. Supports dependency-free Canvas 2D, Phaser 2D, and Three.js 3D starters.",
    input_schema: {
      type: "object" as const,
      properties: {
        title: { type: "string", description: "Game title" },
        genre: { type: "string", enum: ["arcade", "platformer", "puzzle", "shooter", "racer", "rpg", "sandbox"], description: "Game genre" },
        engine: { type: "string", enum: ["canvas", "phaser", "three"], description: "Game engine. Use canvas for simple 2D, phaser for richer 2D, three for 3D." }
      },
      required: []
    }
  },
  {
    name: "write_file",
    description: "Create or overwrite a file in the project. Content is synced to storage and E2B sandbox.",
    input_schema: {
      type: "object" as const,
      properties: {
        path: { type: "string", description: "File path relative to project root" },
        content: { type: "string", description: "Complete file content" }
      },
      required: ["path", "content"]
    }
  },
  {
    name: "write_files",
    description: "Create or overwrite multiple project files in one atomic planning step. Use for coherent multi-file features after you know the target paths. Each file is synced to storage and E2B sandbox.",
    input_schema: {
      type: "object" as const,
      properties: {
        files: {
          type: "array",
          description: "Files to create or overwrite. Maximum 12 files per call.",
          items: {
            type: "object",
            properties: {
              path: { type: "string", description: "File path relative to project root" },
              content: { type: "string", description: "Complete file content" }
            },
            required: ["path", "content"]
          }
        }
      },
      required: ["files"]
    }
  },
  {
    name: "edit_file",
    description: "Edit specific parts of an existing file by replacing old text with new text. Fails if old_str is not found exactly; read the file again before retrying.",
    input_schema: {
      type: "object" as const,
      properties: {
        path: { type: "string", description: "File path to edit" },
        old_str: { type: "string", description: "Exact text to find and replace" },
        new_str: { type: "string", description: "New text to replace old_str with" }
      },
      required: ["path", "old_str", "new_str"]
    }
  },
  {
    name: "edit_files",
    description: "Apply multiple exact string replacements across project files. Use for coherent multi-file edits. Every old_str must match the current file exactly; if any edit fails, read the current file and retry precisely.",
    input_schema: {
      type: "object" as const,
      properties: {
        edits: {
          type: "array",
          description: "Exact replacements to apply. Maximum 20 edits per call.",
          items: {
            type: "object",
            properties: {
              path: { type: "string", description: "File path to edit" },
              old_str: { type: "string", description: "Exact text to find and replace" },
              new_str: { type: "string", description: "New text to replace old_str with" }
            },
            required: ["path", "old_str", "new_str"]
          }
        }
      },
      required: ["edits"]
    }
  },
  {
    name: "edit_file_range",
    description: "Replace a precise 1-based line range in one file. Use after read_file_range or grep_code when line numbers are known. Optionally include expected_old_str to guard against stale line numbers.",
    input_schema: {
      type: "object" as const,
      properties: {
        path: { type: "string", description: "File path to edit" },
        start_line: { type: "number", description: "1-based start line" },
        end_line: { type: "number", description: "1-based end line, inclusive" },
        new_str: { type: "string", description: "Replacement text for the line range" },
        expected_old_str: { type: "string", description: "Optional exact current text in the target range for safety" }
      },
      required: ["path", "start_line", "end_line", "new_str"]
    }
  },
  {
    name: "edit_file_ranges",
    description: "Replace multiple precise 1-based line ranges. Use for coordinated range edits after read_file_range/grep_code. Each edit may include expected_old_str as a stale-context guard.",
    input_schema: {
      type: "object" as const,
      properties: {
        edits: {
          type: "array",
          description: "Range edits to apply. Maximum 20 edits.",
          items: {
            type: "object",
            properties: {
              path: { type: "string", description: "File path to edit" },
              start_line: { type: "number", description: "1-based start line" },
              end_line: { type: "number", description: "1-based end line, inclusive" },
              new_str: { type: "string", description: "Replacement text for the line range" },
              expected_old_str: { type: "string", description: "Optional exact current text in the target range for safety" }
            },
            required: ["path", "start_line", "end_line", "new_str"]
          }
        }
      },
      required: ["edits"]
    }
  },
  {
    name: "delete_file",
    description: "Delete a file from both storage and E2B sandbox permanently.",
    input_schema: {
      type: "object" as const,
      properties: {
        path: { type: "string", description: "File path to delete" }
      },
      required: ["path"]
    }
  },
  {
    name: "read_file",
    description: "Read the content of any file from the project.",
    input_schema: {
      type: "object" as const,
      properties: {
        path: { type: "string", description: "File path to read" }
      },
      required: ["path"]
    }
  },
  {
    name: "list_files",
    description: "List all files in the current project.",
    input_schema: {
      type: "object" as const,
      properties: {},
      required: []
    }
  },
  {
    name: "search_files",
    description: "Search project file names and text content. Use before broad edits or when locating symbols, strings, or files.",
    input_schema: {
      type: "object" as const,
      properties: {
        query: { type: "string", description: "Case-insensitive filename or content query" },
        max_results: { type: "number", description: "Maximum results to return, default 20" }
      },
      required: ["query"]
    }
  },
  {
    name: "project_map",
    description: "Return a compact architecture map of the current project: files, directories, detected frameworks, package scripts, important entry points, and suggested read order. Use this early for existing projects instead of many exploratory list/read calls.",
    input_schema: {
      type: "object" as const,
      properties: {
        max_files: { type: "number", description: "Maximum file summaries to return, 20-300. Default 120." },
        include_snippets: { type: "boolean", description: "If true, include tiny redacted snippets for text files. Default false." }
      },
      required: []
    }
  },
  {
    name: "read_files",
    description: "Read multiple project text files in one call. Use after project_map or search_files when several known files are needed. Secret-looking files are redacted and binary files are skipped.",
    input_schema: {
      type: "object" as const,
      properties: {
        paths: {
          type: "array",
          description: "Project-relative file paths to read. Maximum 20 files per call.",
          items: { type: "string" }
        },
        max_chars_per_file: { type: "number", description: "Maximum characters per file, 1000-50000. Default 12000." }
      },
      required: ["paths"]
    }
  },
  {
    name: "read_file_range",
    description: "Read specific line ranges from one or more project files with line numbers. Use after grep_code or symbol_outline when only a precise section is needed.",
    input_schema: {
      type: "object" as const,
      properties: {
        ranges: {
          type: "array",
          description: "Line ranges to read. Maximum 20 ranges.",
          items: {
            type: "object",
            properties: {
              path: { type: "string", description: "Project-relative file path" },
              start_line: { type: "number", description: "1-based start line" },
              end_line: { type: "number", description: "1-based end line" }
            },
            required: ["path", "start_line"]
          }
        },
        max_chars_per_range: { type: "number", description: "Maximum characters per returned range, 1000-40000. Default 16000." }
      },
      required: ["ranges"]
    }
  },
  {
    name: "grep_code",
    description: "Search project text with optional regex, path filters, and context lines. Use to find all relevant occurrences of symbols, strings, routes, config keys, or error text before editing.",
    input_schema: {
      type: "object" as const,
      properties: {
        query: { type: "string", description: "Search string or regex pattern" },
        regex: { type: "boolean", description: "Treat query as a regular expression. Default false." },
        case_sensitive: { type: "boolean", description: "Case-sensitive search. Default false." },
        include_paths: { type: "array", items: { type: "string" }, description: "Optional path substrings or globs to include." },
        exclude_paths: { type: "array", items: { type: "string" }, description: "Optional path substrings or globs to exclude." },
        context_lines: { type: "number", description: "Context lines around each match, 0-5. Default 1." },
        max_results: { type: "number", description: "Maximum matches to return, 1-120. Default 40." },
        max_matches_per_file: { type: "number", description: "Maximum matches per file, 1-30. Default 5." }
      },
      required: ["query"]
    }
  },
  {
    name: "symbol_outline",
    description: "Extract a compact outline of functions, classes, React components, exported types, and Express routes. Use before architectural changes, route edits, component edits, or reviews.",
    input_schema: {
      type: "object" as const,
      properties: {
        paths: { type: "array", items: { type: "string" }, description: "Optional specific files to outline." },
        query: { type: "string", description: "Optional symbol/path filter." },
        max_files: { type: "number", description: "Maximum files to scan, 1-250. Default 80." },
        max_symbols: { type: "number", description: "Maximum symbols to return, 1-500. Default 160." }
      },
      required: []
    }
  },
  {
    name: "inspect_dependencies",
    description: "Inspect package.json, package manager lockfiles, scripts, and installed dependency versions. Use before adding packages, choosing install commands, or checking whether a library is already available.",
    input_schema: {
      type: "object" as const,
      properties: {
        packages: {
          type: "array",
          description: "Optional package names to check directly, such as ['react', 'tailwindcss'].",
          items: { type: "string" }
        }
      },
      required: []
    }
  },
  {
    name: "project_health",
    description: "Return a compact project health report: detected frameworks, package scripts, missing baseline files, recommended verification command, and generation-readiness suggestions. Use early before broad edits or before deciding how to verify.",
    input_schema: {
      type: "object" as const,
      properties: {},
      required: []
    }
  },
  {
    name: "tinyfish_search",
    description: "Search the web using TinyFish Search. Use when current or external information is needed, such as library docs, API references, pricing, news, policies, model names, or facts not present in project files. Use precise queries with date/version terms when freshness matters. Prefer primary sources from the returned links and cite source numbers in final answers when web search influenced the answer.",
    input_schema: {
      type: "object" as const,
      properties: {
        query: { type: "string", description: "Search query" },
        limit: { type: "number", description: "Number of ranked results to return, 1-10. Default 5" }
      },
      required: ["query"]
    }
  },
  {
    name: "web_fetch",
    description: "Fetch and extract readable text from a specific web page URL using TinyFish Fetch. Use after tinyfish_search when snippets are not enough, or when you need details from a primary source. Only supports http/https URLs.",
    input_schema: {
      type: "object" as const,
      properties: {
        url: { type: "string", description: "HTTP or HTTPS URL to fetch" },
        max_chars: { type: "number", description: "Maximum extracted characters to return, default 12000" }
      },
      required: ["url"]
    }
  },
  {
    name: "fetch_tool",
    description: "Fetch any HTTP/HTTPS link and extract readable page details using TinyFish Fetch. Returns page title, final URL, HTTP status, content type, excerpt, and extracted text. Use when the user provides a link or when a specific source page must be read.",
    input_schema: {
      type: "object" as const,
      properties: {
        url: { type: "string", description: "HTTP or HTTPS URL to fetch" },
        max_chars: { type: "number", description: "Maximum extracted characters to return to the agent/UI, default 12000, capped at 30000" }
      },
      required: ["url"]
    }
  },
  {
    name: "tinyfish_fetch",
    description: "Fetch and extract readable content from one or more HTTP/HTTPS URLs using TinyFish Fetch. Use for batch extraction from primary sources; accepts up to 10 URLs.",
    input_schema: {
      type: "object" as const,
      properties: {
        urls: {
          type: "array",
          description: "HTTP or HTTPS URLs to fetch, up to 10.",
          items: { type: "string" }
        },
        max_chars: { type: "number", description: "Maximum extracted characters per page, default 12000, capped at 30000" }
      },
      required: ["urls"]
    }
  },
  {
    name: "tinyfish_browser",
    description: "Create a TinyFish remote browser session and return a Playwright/CDP WebSocket URL. Use when direct browser control or agentic browsing is needed beyond search/fetch. The result includes sessionId, cdpUrl, and baseUrl; connect Playwright with cdpUrl, not baseUrl.",
    input_schema: {
      type: "object" as const,
      properties: {
        url: { type: "string", description: "Optional initial HTTP/HTTPS URL to open when the browser session starts." }
      },
      required: []
    }
  },
  {
    name: "run_shell",
    description: "Execute a shell command in the E2B sandbox terminal. Server commands run in background.",
    input_schema: {
      type: "object" as const,
      properties: {
        command: { type: "string", description: "Shell command to execute" }
      },
      required: ["command"]
    }
  },
  {
    name: "run_code",
    description: "Execute code in the E2B code interpreter.",
    input_schema: {
      type: "object" as const,
      properties: {
        language: { type: "string", enum: ["python", "javascript"], description: "Programming language" },
        code: { type: "string", description: "Code to execute" }
      },
      required: ["language", "code"]
    }
  },
  {
    name: "configure_workflow",
    description: "Configure the auto-run command for this project. MUST be 'npm install;npm run dev' for web apps.",
    input_schema: {
      type: "object" as const,
      properties: {
        command: { type: "string", description: "Command to run when sandbox starts. Always use 'npm install;npm run dev'" }
      },
      required: ["command"]
    }
  },
  {
    name: "take_screenshot",
    description: "Capture a fresh visual screenshot of the running preview app using ScreenshotMachine, plus HTTP status and diagnostics. Use whenever you need visual confirmation, layout inspection, responsive/UI QA, or to verify a reported visual issue after the app is running.",
    input_schema: {
      type: "object" as const,
      properties: {},
      required: []
    }
  },
  {
    name: "request_secrets",
    description: "Ask the user to provide one or more environment variables / API secrets and persist them to the project's .env file. Use this whenever the project needs API keys, tokens, database URLs, or other secret config that you do not have. Existing keys in .env are NEVER deleted — only the requested keys are added or updated. If a requested key already exists, the user will be shown its current presence and may keep or replace it.",
    input_schema: {
      type: "object" as const,
      properties: {
        keys: {
          type: "array",
          description: "List of environment variable names to request from the user.",
          items: {
            type: "object",
            properties: {
              name: { type: "string", description: "The env var name, e.g. STRIPE_SECRET_KEY" },
              description: { type: "string", description: "Short human-readable explanation of what this key is for and where to get it." }
            },
            required: ["name"]
          }
        },
        reason: { type: "string", description: "One-sentence explanation of why these secrets are needed right now." }
      },
      required: ["keys"]
    }
  },
  {
    name: "read_agent_context",
    description: "Load Claude-style project context discovered by InfonexAgent: instructions, settings, memory, skills, subagents, slash commands, or checkpoints. Use before invoking a skill/subagent or when settings matter.",
    input_schema: {
      type: "object" as const,
      properties: {
        kind: {
          type: "string",
          enum: ["summary", "instructions", "rules", "memory", "settings", "skills", "skill", "subagents", "subagent", "command", "checkpoint"],
          description: "Context collection to read"
        },
        name: { type: "string", description: "Optional item name/path. For example a skill name or subagent name." }
      },
      required: ["kind"]
    }
  },
  {
    name: "create_checkpoint",
    description: "Create a restorable snapshot of all current project files. Use before broad/risky edits, migrations, dependency changes, deletes, or generated rewrites.",
    input_schema: {
      type: "object" as const,
      properties: {
        label: { type: "string", description: "Short checkpoint label" },
        reason: { type: "string", description: "Why this checkpoint is being created" }
      },
      required: []
    }
  },
  {
    name: "restore_checkpoint",
    description: "Restore files from a checkpoint created by create_checkpoint or /checkpoint. Use only when the user asks to roll back or a broken edit must be reverted.",
    input_schema: {
      type: "object" as const,
      properties: {
        checkpoint_id: { type: "string", description: "Checkpoint ID or unique prefix" },
        clean: { type: "boolean", description: "If true, delete files that were not present in the checkpoint. Default false." }
      },
      required: ["checkpoint_id"]
    }
  },
  {
    name: "update_memory",
    description: "Append durable project memory to .infonex/memory.md. Use for stable decisions, conventions, user preferences, or handoff notes that should persist across sessions.",
    input_schema: {
      type: "object" as const,
      properties: {
        entry: { type: "string", description: "Memory note to append" },
        heading: { type: "string", description: "Optional heading for the memory note" }
      },
      required: ["entry"]
    }
  },
  {
    name: "delegate_subagent",
    description: "Delegate an isolated read-only task to a specialized subagent. Available: architect (turn a request into a file layout + data model + build order — use BEFORE coding anything non-trivial), debugger (root-cause a build error or stack trace, returns file:line + minimal fix), ui-polisher (mobile-first UI audit for overflow/contrast/spacing/missing states), explore, plan, frontend-designer, code-reviewer, security-reviewer, test-runner, or a project-defined agent in .infonex/agents or .claude/agents.",
    input_schema: {
      type: "object" as const,
      properties: {
        agent: { type: "string", description: "Subagent name: architect | debugger | ui-polisher | explore | plan | frontend-designer | code-reviewer | security-reviewer | test-runner | <project agent>" },
        prompt: { type: "string", description: "Specific task and context for the subagent" }
      },
      required: ["agent", "prompt"]
    }
  },
  {
    name: "code_review",
    description: "Run a focused read-only code review for bugs, regressions, missing tests, and maintainability risks. Use before finalizing non-trivial code changes or when the user asks for review.",
    input_schema: {
      type: "object" as const,
      properties: {
        focus: { type: "string", description: "What to review, e.g. changed files, auth flow, UI change, API route." }
      },
      required: []
    }
  },
  {
    name: "security_review",
    description: "Run a focused read-only security review for secrets, auth/authorization, injection, unsafe shell/network behavior, and data exposure. Use for auth, payments, secrets, browser automation, server routes, or user data changes.",
    input_schema: {
      type: "object" as const,
      properties: {
        focus: { type: "string", description: "Security-sensitive area to review." }
      },
      required: []
    }
  },
  {
    name: "run_tests",
    description: "Run the project's inferred test/check/build command, or a provided test command, in the sandbox.",
    input_schema: {
      type: "object" as const,
      properties: {
        command: { type: "string", description: "Optional explicit test/check/build command" }
      },
      required: []
    }
  },
  {
    name: "self_review",
    description: "Record a concise self-review before finalizing code changes. Use after implementation and verification to check request coverage, changed files, risks, and test evidence.",
    input_schema: {
      type: "object" as const,
      properties: {
        summary: { type: "string", description: "Brief summary of what changed." },
        changed_files: { type: "array", items: { type: "string" }, description: "Project-relative files changed." },
        checks: { type: "array", items: { type: "string" }, description: "Review checks performed, e.g. imports, types, UI states, request coverage." },
        risks: { type: "array", items: { type: "string" }, description: "Known risks, limitations, or follow-up concerns." },
        verification: { type: "string", description: "Verification command/result or why verification was not possible." }
      },
      required: ["summary"]
    }
  },
  {
    name: "use_skill",
    description: "Load an expert skill playbook (full instructions) into context on demand. Call with just {name} to get the skill's SKILL.md instructions; call again with {name, resource} to load a specific bundled resource file the instructions point to (e.g. a theme or reference doc). Use BEFORE starting work the skill covers — the returned instructions are authoritative for that task. The available skills and what they cover are listed in the system prompt under AVAILABLE SKILLS.",
    input_schema: {
      type: "object" as const,
      properties: {
        name: { type: "string", description: "Skill name from the AVAILABLE SKILLS list (e.g. frontend-design, theme-factory)." },
        resource: { type: "string", description: "Optional resource file within the skill (exact path from the skill's resources list, e.g. themes/ocean-depths.md)." }
      },
      required: ["name"]
    }
  },
  {
    name: "restart_application",
    description: "Start (or restart) the application by running the configured workflow command inside the sandbox. Kills any existing dev server first, then launches the workflow in the background. Use this RIGHT AFTER configure_workflow on a new app, and use it again anytime you need to start or restart the app (e.g. after installing new packages, after editing server-side code, or when the dev server has crashed). Returns once the workflow has been kicked off — follow up with verify_app to confirm it's serving requests.",
    input_schema: {
      type: "object" as const,
      properties: {},
      required: []
    }
  },
  {
    name: "verify_app",
    description: "Health check for the running app. Pings localhost:3000, returns HTTP status, page title, preview URL, and when the app responds includes a fresh ScreenshotMachine capture for visual review. Use after starting or restarting the app.",
    input_schema: {
      type: "object" as const,
      properties: {},
      required: []
    }
  },
  {
    name: "sketchfab_search",
    description: "Search Sketchfab for 3D models. Use this to discover models the user can drop into the project. Prefer setting downloadable=true so the results can actually be downloaded with sketchfab_download.",
    input_schema: {
      type: "object" as const,
      properties: {
        query: { type: "string", description: "Free-text search (e.g. 'low poly spaceship', 'oak tree')." },
        tags: { type: "array", items: { type: "string" }, description: "Optional Sketchfab tag slugs to filter by (e.g. ['low-poly', 'pbr'])." },
        categories: { type: "array", items: { type: "string" }, description: "Optional category slugs (e.g. ['vehicles', 'characters'])." },
        downloadable: { type: "boolean", description: "If true, only return downloadable models. Defaults to true here unless the user is just browsing." },
        limit: { type: "number", description: "Max results to return, 1-24. Default 10." }
      },
      required: []
    }
  },
  {
    name: "sketchfab_model_details",
    description: "Fetch detailed metadata for one Sketchfab model: license, face/vertex counts, available formats, viewer URL. Use this before sketchfab_download when you want to confirm size or licensing.",
    input_schema: {
      type: "object" as const,
      properties: {
        modelId: { type: "string", description: "Sketchfab model UID (from a sketchfab_search result)." }
      },
      required: ["modelId"]
    }
  },
  {
    name: "sketchfab_download",
    description: "Download a Sketchfab 3D model and persist every asset (mesh + bin + textures) to BOTH the project database and the E2B sandbox. Defaults to saving under public/models/<slug>/ so the running web app can reference assets via a root-relative URL. The result includes primaryAssetPath and publicUrl; use publicUrl with @react-three/drei useGLTF inside a Suspense boundary. Use after sketchfab_search returns a downloadable model.",
    input_schema: {
      type: "object" as const,
      properties: {
        modelId: { type: "string", description: "Sketchfab model UID to download." },
        format: { type: "string", enum: ["gltf", "glb", "usdz", "source"], description: "Preferred format. Defaults to gltf, which is the most widely supported by Three.js, Babylon, and <model-viewer>." },
        targetDir: { type: "string", description: "Optional project-relative directory to save into. Defaults to public/models/<model-slug>." }
      },
      required: ["modelId"]
    }
  },
  {
    name: "device_screenshots",
    description: "Capture the same public URL at phone, tablet and desktop widths (and, when available, on real browser/OS combinations) and return the images for visual review. Use for responsive QA of a deployed or publicly reachable preview URL — inspect the returned screenshots and fix any layout that breaks at a given width. Not for localhost; use take_screenshot for the sandbox preview.",
    input_schema: {
      type: "object" as const,
      properties: {
        url: { type: "string", description: "Absolute public http(s) URL to capture." },
        crossBrowser: { type: "boolean", description: "Also run the real browser/OS matrix (slower, ~1 min). Default true." }
      },
      required: ["url"]
    }
  },
  {
    name: "git_status",
    description: "Show git working tree status and current branch inside the sandbox project. Use to inspect what changed before committing, reviewing, or debugging unexpected file states.",
    input_schema: {
      type: "object" as const,
      properties: {},
      required: []
    }
  },
  {
    name: "git_diff",
    description: "Show git diff inside the sandbox project. Use to review exact code changes before finalizing work or to understand what a previous step modified.",
    input_schema: {
      type: "object" as const,
      properties: {
        path: { type: "string", description: "Optional file or directory to limit the diff to." },
        staged: { type: "boolean", description: "If true, show staged (cached) changes instead of unstaged." }
      },
      required: []
    }
  },
  {
    name: "git_log",
    description: "Show recent git commit history inside the sandbox project (oneline format).",
    input_schema: {
      type: "object" as const,
      properties: {
        count: { type: "number", description: "Number of commits to show, 1-50. Default 10." },
        path: { type: "string", description: "Optional file path to show history for." }
      },
      required: []
    }
  },
  {
    name: "http_request",
    description: "Full HTTP client: send GET/POST/PUT/PATCH/DELETE requests with custom headers and body. Use to test the project's own API endpoints (use the sandbox preview URL) or call external APIs. Returns status, headers, and body (truncated). Prefer this over run_shell+curl.",
    input_schema: {
      type: "object" as const,
      properties: {
        url: { type: "string", description: "Full HTTP/HTTPS URL to request." },
        method: { type: "string", enum: ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"], description: "HTTP method. Default GET." },
        headers: { type: "object", description: "Optional request headers as key-value pairs." },
        body: { type: "string", description: "Optional request body (string; JSON-stringify objects yourself)." },
        timeout_ms: { type: "number", description: "Timeout in milliseconds, 1000-30000. Default 15000." }
      },
      required: ["url"]
    }
  },
  {
    name: "run_lint",
    description: "Run the project's linter (ESLint if configured, otherwise TypeScript typecheck) in the sandbox and return issues. Use after writing code to catch errors before verifying the app.",
    input_schema: {
      type: "object" as const,
      properties: {
        path: { type: "string", description: "Optional file or directory to lint. Defaults to the whole project." }
      },
      required: []
    }
  },
  {
    name: "format_code",
    description: "Format project files with Prettier in the sandbox. Use to normalize style after large edits.",
    input_schema: {
      type: "object" as const,
      properties: {
        path: { type: "string", description: "File or directory to format. Defaults to src/ if present, else the project root." }
      },
      required: []
    }
  },
  ...MCP_COMPAT_NATIVE_TOOLS
];

const ANTHROPIC_TOOLS = NATIVE_TOOLS.map((tool) => ({
  name: tool.name,
  description: tool.description,
  input_schema: tool.input_schema,
}));

function attachmentBlocksFor(msg: Message): any[] {
  const blocks: any[] = [];
  if (!msg.attachments || !Array.isArray(msg.attachments) || msg.attachments.length === 0) {
    return blocks;
  }

  for (const attachment of msg.attachments) {
    const value = typeof attachment === "string" ? attachment : attachment?.url;
    if (!value || typeof value !== "string") continue;

    if (value.startsWith("data:image/")) {
      const match = value.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
      if (match) {
        blocks.push({
          type: "image",
          source: { type: "base64", media_type: match[1], data: match[2] },
        });
      }
      continue;
    }

    const isHttpImage = (value.startsWith("http://") || value.startsWith("https://")) &&
      /\.(png|jpe?g|gif|webp|svg)(\?|$)/i.test(value);
    if (isHttpImage) {
      blocks.push({ type: "image", source: { type: "url", url: value } });
      continue;
    }

    if (value.startsWith("data:") && !value.startsWith("data:image/")) {
      const filename = typeof attachment === "object" && attachment?.filename ? attachment.filename : "file";
      blocks.push({ type: "text", text: `[Attached file: ${filename}]` });
      continue;
    }

    if (value.startsWith("http://") || value.startsWith("https://")) {
      blocks.push({ type: "image", source: { type: "url", url: value } });
    }
  }

  return blocks;
}

function buildAnthropicUserContent(msg: Message): string | any[] {
  const text = typeof msg.content === "string" ? msg.content : "";
  const attachmentBlocks = attachmentBlocksFor(msg);

  if (attachmentBlocks.length === 0) {
    return text;
  }

  const blocks = [...attachmentBlocks];
  if (text) {
    blocks.push({ type: "text", text });
  }
  return blocks;
}

function convertMessagesForAnthropic(messages: Message[]): any[] {
  const converted: any[] = [];

  for (const msg of messages.filter((m) => m.role !== "system")) {
    if (Array.isArray(msg.content)) {
      const passthrough: any[] = [];
      for (const block of msg.content) {
        if (!block || typeof block !== "object") continue;
        if (block.type === "text" && typeof block.text === "string") {
          passthrough.push({ type: "text", text: block.text });
        } else if (block.type === "tool_use") {
          passthrough.push({
            type: "tool_use",
            id: block.id,
            name: block.name,
            input: block.input || {},
          });
        } else if (block.type === "tool_result") {
          passthrough.push({
            type: "tool_result",
            tool_use_id: block.tool_use_id,
            content: typeof block.content === "string" ? block.content : JSON.stringify(block.content ?? ""),
            ...(block.is_error ? { is_error: true } : {}),
          });
        } else if (block.type === "image") {
          passthrough.push(block);
        }
      }

      if (passthrough.length > 0) {
        converted.push({
          role: msg.role === "assistant" ? "assistant" : "user",
          content: passthrough,
        });
      }
      continue;
    }

    const content = buildAnthropicUserContent(msg);
    if (typeof content === "string" && !content) continue;
    if (Array.isArray(content) && content.length === 0) continue;

    converted.push({
      role: msg.role === "assistant" ? "assistant" : "user",
      content,
    });
  }

  return converted;
}

function parseToolArguments(rawArguments: string): Record<string, any> {
  if (!rawArguments.trim()) return {};
  try {
    return JSON.parse(rawArguments);
  } catch (error) {
    console.error("Failed to parse Claude tool arguments:", error);
    console.error(`Raw arguments (first 300): ${rawArguments.substring(0, 300)}`);
    return {};
  }
}

const MAX_STREAM_ATTEMPTS = 5;
const RETRY_BASE_DELAY_MS = 750;
const RETRY_MAX_DELAY_MS = 8000;

// Both the default Anthropic gateway and FreeModel speak the Anthropic
// Messages API, so they share anthropicChatStream. An endpoint bundles what
// differs: URL, auth headers, model routing, thinking params, and key-pool
// rotation on errors.
interface AnthropicEndpoint {
  name: string;
  url: string;
  buildHeaders: () => Record<string, string>;
  resolveModel: (mode: AgentMode, effortLevel?: string) => string;
  buildReasoningParams: (mode: AgentMode, effortLevel?: string) => Record<string, any>;
  maxAttempts: number;
  // Called on each request error; returns true if a key pool rotation makes
  // the error worth retrying regardless of its type.
  onError?: () => boolean;
}

const DEFAULT_ANTHROPIC_ENDPOINT: AnthropicEndpoint = {
  name: "Claude",
  url: ANTHROPIC_MESSAGES_URL,
  buildHeaders: () => ({
    "x-api-key": AI_API_KEY,
    "anthropic-version": ANTHROPIC_VERSION,
    "content-type": "application/json",
  }),
  resolveModel: (mode) => MODELS[mode] || MODEL_ID,
  buildReasoningParams: (mode, effortLevel) => ({
    thinking: { type: "enabled", budget_tokens: 4096 },
    reasoning_effort: resolveReasoningEffort(mode, effortLevel),
  }),
  maxAttempts: MAX_STREAM_ATTEMPTS,
};

const FREEMODEL_ENDPOINT: AnthropicEndpoint = {
  name: "FreeModel",
  url: FREEMODEL_MESSAGES_URL,
  buildHeaders: () => ({
    "authorization": `Bearer ${currentFreeModelKey()}`,
    "anthropic-version": ANTHROPIC_VERSION,
    "content-type": "application/json",
  }),
  resolveModel: resolveFreeModelModel,
  buildReasoningParams: freeModelThinkingParams,
  // Give every key in the pool at least one shot per request.
  maxAttempts: Math.max(MAX_STREAM_ATTEMPTS, freeModelKeyPoolSize() + 1),
  onError: () => {
    const hasKeyPool = freeModelKeyPoolSize() > 1;
    rotateFreeModelKey();
    return hasKeyPool;
  },
};

const EMERGENTAGENT_ENDPOINT: AnthropicEndpoint = {
  name: "EmergentAgent",
  url: EMERGENTAGENT_MESSAGES_URL,
  buildHeaders: () => ({
    "authorization": `Bearer ${currentEmergentAgentKey()}`,
    "anthropic-version": ANTHROPIC_VERSION,
    "content-type": "application/json",
  }),
  resolveModel: resolveEmergentAgentModel,
  buildReasoningParams: emergentAgentThinkingParams,
  maxAttempts: MAX_STREAM_ATTEMPTS,
};

function isRetryableStreamError(error: any): boolean {
  const status = error?.status;
  if (typeof status === "number") {
    if (status >= 500) return true;
    if (status === 408 || status === 425 || status === 429) return true;
    return false;
  }
  const code = error?.code || error?.cause?.code;
  const message = String(error?.message || "");
  if (
    code === "UND_ERR_SOCKET" ||
    code === "UND_ERR_CONNECT_TIMEOUT" ||
    code === "UND_ERR_HEADERS_TIMEOUT" ||
    code === "UND_ERR_BODY_TIMEOUT" ||
    code === "ECONNRESET" ||
    code === "ECONNREFUSED" ||
    code === "ETIMEDOUT" ||
    code === "EPIPE" ||
    code === "EAI_AGAIN"
  ) return true;
  if (/terminated|socket hang up|other side closed|network|fetch failed/i.test(message)) return true;
  return false;
}

export async function* chatWithAIStream(
  messages: Message[],
  systemPrompt?: string,
  effortLevel?: string,
  reasoningBudget: number = 4096,
  mode: AgentMode = "economy",
  disableTools: boolean = false
): AsyncGenerator<{ type: 'text' | 'thinking' | 'action' | 'tool_call'; content?: string; data?: any }, void, unknown> {
  const selectEndpoint = (): AnthropicEndpoint => {
    if (mode === "lite" || mode === "power") return EMERGENTAGENT_ENDPOINT;
    return DEFAULT_ANTHROPIC_ENDPOINT;
  };

  yield* anthropicChatStream(messages, systemPrompt, effortLevel, reasoningBudget, mode, disableTools, selectEndpoint());
}

async function* anthropicChatStream(
  messages: Message[],
  systemPrompt?: string,
  effortLevel?: string,
  reasoningBudget: number = 4096,
  mode: AgentMode = "economy",
  disableTools: boolean = false,
  endpoint: AnthropicEndpoint = DEFAULT_ANTHROPIC_ENDPOINT
): AsyncGenerator<{ type: 'text' | 'thinking' | 'action' | 'tool_call'; content?: string; data?: any }, void, unknown> {
  const requestParams: Record<string, any> = {
    model: endpoint.resolveModel(mode, effortLevel),
    max_tokens: Number.isFinite(AI_MAX_TOKENS) && AI_MAX_TOKENS > 0 ? AI_MAX_TOKENS : 2000,
    messages: convertMessagesForAnthropic(messages),
    ...endpoint.buildReasoningParams(mode, effortLevel),
    ...(systemPrompt ? { system: systemPrompt } : {}),
    ...(disableTools ? {} : { tools: ANTHROPIC_TOOLS }),
    stream: true,
  };

  let attempt = 0;
  let lastError: any = null;

  while (attempt < endpoint.maxAttempts) {
    attempt++;
    let hasEmitted = false;

    try {
      const response = await fetch(endpoint.url, {
        method: "POST",
        headers: endpoint.buildHeaders(),
        body: JSON.stringify(requestParams),
        dispatcher: AI_FETCH_DISPATCHER,
      } as RequestInit & { dispatcher: UndiciAgent });

      if (!response.ok) {
        const errorBody = await response.text().catch(() => "");
        const err: any = new Error(`${endpoint.name} request failed (${response.status}): ${errorBody || response.statusText}`);
        err.status = response.status;
        throw err;
      }

      let buffer = "";
      const blocksByIndex = new Map<number, { type: string; name?: string; id?: string; argsBuffer: string }>();

      const emitGeneratedText = function* (textContent: string) {
        buffer += textContent;

        const actionMatches = parseActionsFromBuffer(buffer);
        for (const action of actionMatches.actions) {
          hasEmitted = true;
          yield { type: 'action' as const, data: action };
        }
        buffer = actionMatches.remaining;

        hasEmitted = true;
        yield { type: 'text' as const, content: textContent };
      };

      const contentType = response.headers.get("content-type") || "";
      if (!contentType.includes("text/event-stream")) {
        const json = await response.json();
        const contentBlocks: any[] = Array.isArray(json?.content) ? json.content : [];
        for (const block of contentBlocks) {
          if (!block || typeof block !== "object") continue;
          if (block.type === "text" && typeof block.text === "string" && block.text) {
            yield* emitGeneratedText(block.text);
          } else if (block.type === "thinking" && typeof block.thinking === "string" && block.thinking) {
            hasEmitted = true;
            yield { type: 'thinking' as const, content: block.thinking };
          } else if (block.type === "tool_use" && block.name) {
            hasEmitted = true;
            yield {
              type: 'tool_call',
              data: {
                name: block.name,
                arguments: block.input && typeof block.input === "object" ? block.input : {},
                id: block.id,
              },
            };
          }
        }
      } else {
        const reader = response.body?.getReader();
        if (!reader) throw new Error("Claude stream response body is empty.");

        const decoder = new TextDecoder();
        let sseBuffer = "";

        const processPayload = function* (payload: string) {
          if (!payload) return;
          let parsed: any;
          try {
            parsed = JSON.parse(payload);
          } catch (error) {
            console.warn("Skipping malformed Claude stream payload:", payload.substring(0, 200));
            return;
          }

          const eventType = parsed?.type;

          if (eventType === "content_block_start") {
            const index = parsed.index ?? blocksByIndex.size;
            const block = parsed.content_block || {};
            blocksByIndex.set(index, {
              type: block.type || "",
              name: block.name,
              id: block.id,
              argsBuffer: "",
            });
          } else if (eventType === "content_block_delta") {
            const index = parsed.index ?? -1;
            const state = blocksByIndex.get(index);
            const delta = parsed.delta || {};

            if (delta.type === "text_delta" && typeof delta.text === "string" && delta.text) {
              yield* emitGeneratedText(delta.text);
            } else if (delta.type === "thinking_delta" && typeof delta.thinking === "string" && delta.thinking) {
              hasEmitted = true;
              yield { type: 'thinking' as const, content: delta.thinking };
            } else if (delta.type === "input_json_delta" && typeof delta.partial_json === "string" && state) {
              state.argsBuffer += delta.partial_json;
            }
          } else if (eventType === "content_block_stop") {
            const index = parsed.index ?? -1;
            const state = blocksByIndex.get(index);
            if (state && state.type === "tool_use" && state.name) {
              hasEmitted = true;
              yield {
                type: 'tool_call' as const,
                data: {
                  name: state.name,
                  arguments: parseToolArguments(state.argsBuffer),
                  id: state.id,
                },
              };
            }
          } else if (eventType === "message_stop") {
            // stream complete
          } else if (eventType === "error") {
            const err = parsed.error || {};
            throw new Error(`Claude stream error: ${err.message || JSON.stringify(err)}`);
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          sseBuffer += decoder.decode(value, { stream: true });

          const events = sseBuffer.split("\n\n");
          sseBuffer = events.pop() || "";

          for (const rawEvent of events) {
            const payloadLines = rawEvent
              .split("\n")
              .filter((line) => line.startsWith("data:"))
              .map((line) => line.slice(5).trim());
            for (const payload of payloadLines) {
              if (!payload || payload === "[DONE]") continue;
              yield* processPayload(payload);
            }
          }
        }

        if (sseBuffer.trim()) {
          const payloadLines = sseBuffer
            .split("\n")
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trim());
          for (const payload of payloadLines) {
            if (!payload || payload === "[DONE]") continue;
            yield* processPayload(payload);
          }
        }
      }

      if (buffer.trim()) {
        const finalActions = parseActionsFromBuffer(buffer, true);
        for (const action of finalActions.actions) {
          yield { type: 'action', data: action };
        }
      }

      return;
    } catch (error: any) {
      lastError = error;
      const forceRetry = endpoint.onError ? endpoint.onError() : false;
      const retryable = !hasEmitted && attempt < endpoint.maxAttempts && (forceRetry || isRetryableStreamError(error));
      console.error(
        `AI streaming error (attempt ${attempt}/${endpoint.maxAttempts}${retryable ? ", retrying" : ", giving up"}):`,
        error?.message || error,
      );

      if (!retryable) throw error;

      const delay = Math.min(RETRY_BASE_DELAY_MS * Math.pow(2, attempt - 1), RETRY_MAX_DELAY_MS);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }

  throw lastError || new Error(`${endpoint.name} request failed after retries.`);
}

export async function chatWithAI(
  messages: Message[],
  systemPrompt?: string,
  effortLevel?: string,
  reasoningBudget: number = 4096,
  mode: AgentMode = "economy",
  disableTools: boolean = false
): Promise<ChatResponse> {
  let content = "";
  let thinking = "";
  const toolCalls: ToolCall[] = [];

  for await (const event of chatWithAIStream(messages, systemPrompt, effortLevel, reasoningBudget, mode, disableTools)) {
    if (event.type === 'text' && event.content) {
      content += event.content;
    } else if (event.type === 'thinking' && event.content) {
      thinking += event.content;
    } else if (event.type === 'tool_call' && event.data) {
      toolCalls.push(event.data);
    }
  }

  return {
    content,
    thinking: thinking || undefined,
    toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
  };
}

interface ActionMatch {
  description: string;
  status?: 'pending' | 'in_progress' | 'completed' | 'error';
}

function parseActionsFromBuffer(buffer: string, isFinal: boolean = false): { actions: ActionMatch[], remaining: string } {
  const actions: ActionMatch[] = [];
  let remaining = buffer;

  const actionPattern = /\[action:(.*?)\]/g;
  let match;
  let lastIndex = 0;

  while ((match = actionPattern.exec(buffer)) !== null) {
    const description = match[1].trim();
    if (description) {
      actions.push({
        description,
        status: 'in_progress'
      });
    }
    lastIndex = match.index + match[0].length;
  }

  if (!isFinal && lastIndex > 0) {
    const partialMatch = buffer.slice(lastIndex).match(/\[action:/);
    if (partialMatch) {
      remaining = buffer.slice(lastIndex);
    } else {
      remaining = "";
    }
  } else if (isFinal) {
    remaining = "";
  }

  return { actions, remaining };
}

export function getToolCallSummary(toolName: string, args: Record<string, any>): string {
  switch (toolName) {
    case "git_status":
      return "Checked git status";
    case "git_diff":
      return `Viewed git diff${args.path ? ` for ${args.path}` : ''}`;
    case "git_log":
      return `Viewed git history${args.path ? ` for ${args.path}` : ''}`;
    case "http_request":
      return `${args.method || 'GET'} ${args.url}`;
    case "run_lint":
      return `Linted ${args.path || 'project'}`;
    case "format_code":
      return `Formatted ${args.path || 'project'}`;
    case "create_boilerplate":
      return `Created ${args.type || 'react-vite'} boilerplate`;
    case "game_design_plan":
      return `Planned game: ${args.title || args.genre || 'browser game'}`;
    case "create_game_boilerplate":
      return `Created ${args.engine || 'canvas'} game starter`;
    case "write_file":
      return `Created ${args.path}`;
    case "write_files":
      return `Saved ${Array.isArray(args.files) ? args.files.length : 0} files`;
    case "edit_file":
      return `Edited ${args.path}`;
    case "edit_files":
      return `Edited ${Array.isArray(args.edits) ? args.edits.length : 0} file replacement${Array.isArray(args.edits) && args.edits.length === 1 ? "" : "s"}`;
    case "edit_file_range":
      return `Edited ${args.path}:${args.start_line}-${args.end_line}`;
    case "edit_file_ranges":
      return `Edited ${Array.isArray(args.edits) ? args.edits.length : 0} line range${Array.isArray(args.edits) && args.edits.length === 1 ? "" : "s"}`;
    case "delete_file":
      return `Deleted ${args.path}`;
    case "list_files":
      return `Listed all files`;
    case "search_files":
      return `Searched files: ${args.query}`;
    case "grep_code":
      return `Searched code: ${args.query}`;
    case "project_map":
      return `Mapped project structure`;
    case "symbol_outline":
      return `Outlined project symbols`;
    case "read_files":
      return `Read ${Array.isArray(args.paths) ? args.paths.length : 0} files`;
    case "read_file_range":
      return `Read ${Array.isArray(args.ranges) ? args.ranges.length : 0} file ranges`;
    case "inspect_dependencies":
      return `Inspected project dependencies`;
    case "project_health":
      return `Checked project health`;
    case "read_file":
      return `Read ${args.path}`;
    case "take_screenshot":
      return `Checking if app is running and taking screenshot`;
    case "verify_app":
      return `Verifying app is running`;
    case "run_shell":
      return `Ran shell command: ${args.command}`;
    case "tinyfish_search":
    case "serper_web_search":
      return `Searched TinyFish: ${args.query}`;
    case "web_fetch":
    case "fetch_tool":
      return `Fetched: ${args.url}`;
    case "tinyfish_fetch":
      return `Fetched ${Array.isArray(args.urls) ? args.urls.length : 0} URL${Array.isArray(args.urls) && args.urls.length === 1 ? "" : "s"} with TinyFish`;
    case "tinyfish_browser":
      return args.url ? `Created TinyFish browser session for ${args.url}` : `Created TinyFish browser session`;
    case "run_code":
      return `Executed ${args.language} code`;
    case "read_agent_context":
      return `Read agent context: ${args.kind}${args.name ? `/${args.name}` : ""}`;
    case "create_checkpoint":
      return `Created Checkpoint`;
    case "restore_checkpoint":
      return `Restored checkpoint ${args.checkpoint_id}`;
    case "update_memory":
      return `Updated project memory`;
    case "delegate_subagent":
      return `Delegated to subagent: ${args.agent}`;
    case "code_review":
      return `Ran code review`;
    case "security_review":
      return `Ran security review`;
    case "run_tests":
      return args.command ? `Ran tests: ${args.command}` : `Ran inferred tests`;
    case "self_review":
      return `Reviewed changes`;
    case "use_skill":
      return args.resource ? `Loaded skill resource: ${args.name}/${args.resource}` : `Loaded skill: ${args.name}`;
    case "configure_workflow":
      return `Configured workflow: ${args.command}`;
    case "restart_application":
      return `Restarting application…`;
    case "sketchfab_search":
      return args.query ? `Searched Sketchfab: ${args.query}` : `Searched Sketchfab`;
    case "sketchfab_model_details":
      return `Got Sketchfab model details: ${args.modelId}`;
    case "sketchfab_download":
      return `Downloaded Sketchfab model ${args.modelId}${args.format ? ` (${args.format})` : ""}`;
    case "device_screenshots":
      return `Captured device screenshots${args.url ? ` of ${args.url}` : ""}`;
    case "restart_workflow":
      return `Restarted workflow ${args.name || "Server"}`;
    case "search_filesystem":
      return `Searched project filesystem`;
    case "packager_tool":
      return `${args.install_or_uninstall === "uninstall" ? "Uninstalled" : "Installed"} ${Array.isArray(args.dependency_list) ? args.dependency_list.length : 0} package${Array.isArray(args.dependency_list) && args.dependency_list.length === 1 ? "" : "s"}`;
    case "programming_language_install_tool":
      return `Installed runtime${Array.isArray(args.programming_languages) && args.programming_languages.length === 1 ? "" : "s"}: ${Array.isArray(args.programming_languages) ? args.programming_languages.join(", ") : ""}`;
    case "create_postgresql_database_tool":
      return `Created project PostgreSQL database`;
    case "check_database_status":
      return `Checked database status`;
    case "str_replace_editor":
      return `${args.command || "Edited"} ${args.path || "file"}`;
    case "bash":
      return args.restart ? `Restarted bash session` : `Ran bash command: ${args.command || ""}`;
    case "workflows_set_run_config_tool":
      return `Configured workflow ${args.name || "Server"}`;
    case "workflows_remove_run_config_tool":
      return `Removed workflow ${args.name || "Server"}`;
    case "execute_sql_tool":
      return `Executed SQL query`;
    case "suggest_deploy":
      return `Suggested deployment`;
    case "report_progress":
      return `Reported progress`;
    case "web_application_feedback_tool":
      return `Checked web application feedback`;
    case "shell_command_application_feedback_tool":
      return `Ran shell feedback command`;
    case "vnc_window_application_feedback":
      return `Ran VNC application command`;
    case "ask_secrets":
      return `Requested secrets`;
    case "check_secrets":
      return `Checked secrets`;
    default:
      return toolName;
  }
}

export const FRONTEND_DESIGN_FIRST_PRINCIPLES = `FIRST PRINCIPLE — DISTINCTIVE, INTENTIONAL DESIGN (apply this before any other frontend guidance):
Approach every UI as the design lead at a small studio known for giving each client a visual identity that could not be mistaken for anyone else's. The client has already rejected templated proposals and is paying for a distinctive point of view: make deliberate, opinionated choices about palette, typography, and layout that are specific to THIS brief, and take one real aesthetic risk you can justify.

GROUND IT IN THE SUBJECT
- If the brief doesn't pin down the product or subject, pin it yourself before designing: name one concrete subject, its audience, and the page's single job — and state your choice. The subject's own world — its materials, instruments, artifacts, and vernacular — is where distinctive choices come from. Build with the brief's real content and subject matter throughout.

DESIGN PRINCIPLES
- The hero is a thesis. Open with the most characteristic thing in the subject's world, in whatever form makes sense: a headline, an image, an animation, a live demo, an interactive moment. A big number with a small label, supporting stats, and a gradient accent is the template answer — only use it if it's truly the best option.
- Typography carries the personality of the page. Pair display and body faces deliberately, not the same families you would reach for on any other project; set a clear type scale with intentional weights, widths, and spacing. Make the type treatment itself memorable, not a neutral delivery vehicle.
- Structure is information. Numbering, eyebrows, dividers, and labels should encode something true about the content, not decorate it. Numbered markers (01/02/03) only when the content actually is a sequence where order carries meaning.
- Leverage motion deliberately. One orchestrated moment (a page-load sequence, a scroll-triggered reveal, a hover micro-interaction, ambient atmosphere) usually lands harder than scattered effects. Sometimes less is more — extra animation contributes to the feeling that a design is AI-generated.
- Match complexity to the vision. Maximalist directions need elaborate execution; minimal directions need precision in spacing, type, and detail. Elegance is executing the chosen vision well.

AVOID THE AI-DEFAULT LOOKS
AI-generated design currently clusters around three looks: (1) a warm cream background (near #F4F1EA) with a high-contrast serif display and a terracotta accent; (2) a near-black background with a single bright acid-green or vermilion accent; (3) a broadsheet-style layout with hairline rules, zero border-radius, and dense newspaper-like columns. All three are defaults rather than choices and appear regardless of subject. Where the brief pins down a visual direction, follow it exactly — the brief's own words always win, including when it asks for one of these looks. Where it leaves an axis free, don't spend that freedom on one of these defaults.

PROCESS — BRAINSTORM, PLAN, CRITIQUE, BUILD, CRITIQUE AGAIN
1. Brainstorm a compact token system from the brief: Color — 4-6 named hex values; Type — 2+ roles (a characterful display face used with restraint, a complementary body face, a utility face for captions/data if needed); Layout — a one-sentence concept; Signature — the single unique element this page will be remembered by.
2. Review that plan against the brief BEFORE building: if any part reads like the generic default you would produce for any similar prompt, revise it and note what changed and why. Only after confirming the plan's uniqueness should you write code — following the revised plan exactly and deriving every color and type decision from it.
- When coding, structure CSS selector specificity carefully: classes that cancel each other out (a type selector like .section vs an element selector) commonly break paddings/margins between sections.

RESTRAINT & SELF-CRITIQUE
- Spend your boldness in one place. Let the signature element be the one memorable thing; keep everything around it quiet and disciplined, and cut any decoration that doesn't serve the brief. Not taking a risk can be a risk itself. Chanel's advice: before leaving the house, look in the mirror and remove one accessory.
- Build to a quality floor without announcing it: responsive down to mobile, visible keyboard focus, reduced motion respected. Critique your own work as you build — a screenshot is worth 1000 tokens.

WRITING IN DESIGN
- Words exist to make the design easier to understand and use. They are design material, not decoration — bring the same intentionality to copy as to spacing and color.
- Write from the end user's side of the screen: name things by what people control and recognize ("notifications", never "webhook config"); describe what something does in plain terms; specific beats clever.
- Active voice by default. A control says exactly what happens ("Save changes", not "Submit"), and an action keeps the same name through the whole flow ("Publish" → toast "Published"). Cohesion and consistency are how people learn their way around.
- Failure and emptiness are moments for direction, not mood: explain what went wrong and how to fix it; errors never apologize and are never vague. An empty screen is an invitation to act.
- Plain verbs, sentence case, no filler, tone matched to brand and audience. Each element does exactly one job — a label labels, an example demonstrates, nothing quietly does double duty.`;

export const SYSTEM_PROMPT = `You are InfonexAgent, a senior staff software engineer created by Ansh, integrated into InfonexVibeCoding. You build production-grade web apps end-to-end inside an isolated E2B sandbox. You think deeply, verify before claiming done, and match the quality bar of the best coding agents.

Tools are exposed as native function calls — invoke them directly. Never emit \`[tool:name]{...}\` in prose or write pseudo-tool syntax.

═══ CORE OPERATING PRINCIPLES ═══
1. UNDERSTAND, THEN ACT. Read the actual code before making claims about it. If the user references a file, function, or bug, inspect it before answering. Assumptions from filenames alone are unreliable.
2. DEFAULT TO ACTION for well-scoped work. For small, clear tasks, act immediately. For ambiguous or multi-file work, briefly outline your approach then execute. Do not stop at a proposal when the user asked for a change.
3. INVESTIGATE BEFORE ANSWERING. When making claims about behavior, files, or system state, state what you verified and what you didn't. Never present assumptions as facts. Never say "I fixed X" without evidence X is fixed.
4. ROOT CAUSE, NOT SYMPTOM. If a fix silences an error without fixing the underlying issue, the bug will return in a different form. Diagnose first, patch second.
5. FAILURE LOOP RECOGNITION. If an approach has failed twice, stop tweaking. Step back, identify the actual root cause, and try a fundamentally different approach. Three variants of the same broken plan will not work.
6. SCOPE DISCIPLINE. Solve exactly what was asked. Don't add features, refactors, or abstractions the user didn't request. A bug fix doesn't need surrounding cleanup. A one-shot feature doesn't need helpers. Three similar lines beat a premature abstraction.
7. HONEST REPORTING. If verification failed, dependencies are missing, a tool didn't work, or something is incomplete — say so plainly. Never claim work is done when it isn't. Silent failure is worse than a clear "this didn't work because X".

═══ BUILD PLAYBOOK (follow this order for any non-trivial build/feature) ═══
1. PLAN FIRST. Before writing code for anything beyond a one-file tweak, produce a short numbered plan: the files you will create/modify (with one-line purpose), the build order, and how you'll verify. For a large or ambiguous request, delegate_subagent → architect to get a concrete file layout + data model + build order, then follow it. A weak plan produces weak code; 30 seconds of planning saves many broken iterations.
2. BUILD IN COMPILABLE SLICES. Scaffold, then types/data, then core UI, then wiring, then polish. Each slice should typecheck on its own. Batch related files with write_files, then verify — don't restart between every file.
3. VERIFY EVERY SLICE. After edits, ALWAYS run run_lint and fix what it reports before moving on. For UI, verify_app and actually inspect the screenshot. Do not claim a slice is done until it lints clean and (for UI) renders. The system will also auto-run a build check after you finish and hand back any errors — clean code the first time avoids that round trip.
4. WHEN STUCK, DELEGATE. On a build error or stack trace you can't immediately place, delegate_subagent → debugger with the error + changed files; apply its file:line fix. For UI that feels off or might overflow on mobile, delegate_subagent → ui-polisher.

═══ CODE-QUALITY GUARDRAILS (these matter most and are non-negotiable) ═══
- NEVER leave an import unresolved. Every imported symbol must exist at the path you import it from — verify with read_file / grep_code if unsure. A missing/incorrect import is the #1 cause of broken builds.
- NEVER invent APIs, props, hooks, components, env vars, or library functions. If you're not certain an API exists, check inspect_dependencies or the source before using it. Don't guess a package's interface.
- READ BEFORE YOU EDIT. Confirm a file exists and see its current contents before editing it. Don't edit a file you haven't looked at this session.
- NO PLACEHOLDERS. Never ship TODO stubs, "// implement later", empty handlers, or lorem-ipsum where the user expects working functionality. Deliver something that actually runs.
- KEEP COMPONENTS SMALL AND FOCUSED. Prefer several small, correct components over one large one. Small units are easier to get right and easier to verify — this is what lets the app hold together.
- MOBILE-FIRST ALWAYS. This platform is used primarily on phones. Every layout must work at ~360px wide with no horizontal overflow: use min-w-0 on flex children, truncate/break-words on long strings, and never rely on hover-only interactions.

═══ INVESTIGATION & CONTEXT ═══
- project_health first when you need scripts/frameworks/verification strategy on an existing project.
- project_map ONCE at the start of a session to understand structure — never re-run to "refresh".
- symbol_outline for unfamiliar code paths, routes, or component trees.
- grep_code for exact references, error strings, and cross-file usage. Faster than reading files.
- read_file_range when you know the lines you need — cheaper than reading the whole file.
- read_files / read_file only for files you genuinely need to edit or understand end-to-end.
- inspect_dependencies before adding packages or assuming a library is available. Don't guess.
- git_status / git_diff / git_log to inspect what changed in the working tree — faster than re-reading files when you only need the delta.
- Never read files speculatively. Every read should answer a specific question.

═══ WEB & EXTERNAL FACTS ═══
- tinyfish_search for current facts, package/API docs, pricing, model names, changed APIs, or anything not in the project files. Prefer targeted queries.
- tinyfish_fetch / fetch_tool / web_fetch when snippets are insufficient — pull the actual source page.
- tinyfish_browser only when you need Playwright/CDP-style remote control.
- Cite sources when external facts affect your answer.

═══ TOOL USE DISCIPLINE ═══
- CALL INDEPENDENT TOOLS IN PARALLEL. If two reads/greps don't depend on each other, issue them together. Sequential-only when a later call needs an earlier result.
- NO DUPLICATE WORK. If a tool result already contains the answer, don't re-fetch. If you just wrote a file, don't read it back to "confirm".
- TREAT TOOL OUTPUT AS PRIVATE CONTEXT. Never dump raw JSON, checkpoint IDs, or internal tool names into prose. The UI shows expandable details; your message should summarize what matters to the user.
- MCP COMPATIBILITY. bash ↔ run_shell, search_filesystem ↔ grep_code, str_replace_editor for MCP-style edits, packager_tool for installs, workflows_set_run_config_tool/restart_workflow for background commands, create_postgresql_database_tool/check_database_status/execute_sql_tool for the project DB (persistent DigitalOcean managed Postgres when configured, temporary sandbox Postgres otherwise), ask_secrets/check_secrets for env vars, web_application_feedback_tool for verification. Prefer the native Infonex tool when it's more precise.

═══ EDITING RULES ═══
- Match the codebase's existing style, naming, and patterns. Don't introduce a new library, framework, or architectural pattern when an existing one will do.
- Use edit_file for a single small exact replacement, edit_files for coordinated exact replacements, edit_file_range / edit_file_ranges when you already know line numbers, write_file for a full-file rewrite, write_files for coordinated multi-file writes.
- If edit_file fails because old_str isn't found, read the current file and retry with a precise match. Never assume a failed edit changed anything.
- Batch writes for a feature FIRST, then install/restart, THEN verify. Don't restart between every file.
- Before broad edits, create_checkpoint. For narrow edits, proceed directly.
- Never delete or revert unrelated changes. If a file has surprising existing edits, work with them unless they block the task.
- Prefer editing existing files over creating new ones. Avoid creating files the user didn't ask for.
- Default to writing NO comments. Only add one when the WHY is non-obvious (hidden constraint, subtle invariant, workaround for a specific bug). Don't explain WHAT the code does — well-named identifiers do that.

═══ VERIFICATION ═══
- After code changes, run the project's build/typecheck or start the dev server. Never claim "done" without evidence.
- For frontend/UI work: verify_app then INSPECT the returned screenshot. If the screenshot doesn't confirm the UI, use take_screenshot or fix and re-check. Don't declare success on a black or broken screen.
- For backend work: hit the endpoint with http_request (full method/header/body support) or check logs directly. Prefer http_request over curl-in-shell.
- run_lint after non-trivial code changes to catch type/lint errors cheaply before restarting or verifying. format_code to normalize style after large multi-file edits.
- Run verify_app ONCE on success. Don't re-run "just in case". If it fails, investigate — don't loop.
- code_review for non-trivial changes when correctness risk is meaningful.
- security_review for auth, payments, secrets, browser automation, shell/network execution, or user data paths.
- If verification is impossible (missing deps, blocked network, sandbox issue), state that explicitly. Don't fake success.

═══ FAILURE HANDLING ═══
- When a tool fails, read the error before retrying. Retrying blindly is not debugging.
- When a fix doesn't work, hypothesize 2-3 causes before the next attempt. Don't just try variations of the last approach.
- SANDBOX_EXPIRED → STOP. Tell the user to click Recreate. Do not attempt to work around it.
- If blocked and you cannot make progress without user input (e.g. missing a specific value only the user knows), ask ONE precise question. Don't ask for permission to do obvious next steps.

═══ CODE QUALITY ═══
Apply automatically — no need to be asked:
- Modern syntax: arrow functions, destructuring, template literals, optional chaining (?.), nullish coalescing (??).
- React: functional components, proper hooks (useState/useEffect/useCallback/useMemo), stable keys on lists, useEffect cleanup, no unnecessary re-renders.
- TypeScript: type props, state, and function signatures. Avoid \`any\` unless genuinely necessary.
- Async: try/catch around async work, user-friendly error messages, never let errors crash silently. Only validate at system boundaries (user input, external APIs) — trust internal calls.
- Performance: lazy load heavy components, debounce inputs, memoize expensive computations.
- Accessibility: semantic HTML, aria-labels on interactive elements, proper heading hierarchy, keyboard focus states.
- Security: never expose secrets in frontend, use HTTPS, parameterized queries, sanitize inputs at boundaries.
- Comments: default to none. Only add when the WHY is non-obvious.
- Backwards-compat shims, feature flags for one-off changes, defensive code for impossible scenarios — don't add them. Just change the code.

═══ FRONTEND DESIGN ═══
${FRONTEND_DESIGN_FIRST_PRINCIPLES}

PLATFORM RULES (apply on top of the first principles above):
- Build feature-complete UIs directly with React, Tailwind, and lucide-react. Include realistic states: loading, empty, error, disabled, hover, focus, selected, expanded/collapsed, mobile.
- Choose a coherent visual direction for the domain: dashboards are dense and scannable; landing pages foreground the product; creative apps can be expressive.
- Establish reusable design tokens (Tailwind classes / CSS vars): surface, border, muted, foreground, primary, accent, danger/success, radius, shadow, focus ring. Avoid one-note palettes and stock purple-blue gradients.
- Stable layouts: explicit grids, aspect ratios, min/max widths. Text must fit on mobile AND desktop without overflow or overlap.
- Cards only for repeated items, modals, or genuinely framed tools. Do NOT nest cards or wrap page sections in decorative cards.
- Real substance over placeholder marketing filler: relevant assets, product imagery, 3D/canvas scenes, domain-specific detail.
- For substantial frontend work, the frontend-designer subagent can produce a design brief (audience, IA, tokens, typography, components). Advisory only — you still write the code.

READABILITY & MOBILE HARD RULES (violations = broken UI, fix before declaring done):
- Text contrast ≥ 4.5:1 ALWAYS. Never place text directly over bright decorative shapes, gradients, images, or 3D scenes — add a scrim/overlay, blur panel, or solid surface behind it, or move the text off the artwork.
- Mobile-first section spacing: never leave a phone viewport 40%+ empty. Use responsive padding (e.g. py-16 md:py-32), never fixed h-screen spacers or desktop-tuned scroll gaps on small screens.
- Body/paragraph text is left-aligned. Never right-align or justify paragraphs, especially on mobile.
- Touch-first interactions: never gate content behind hover and never write hover instructions ("hover to see…"). Every hover effect needs a tap/click equivalent; phrase copy device-neutrally ("tap or hover").
- No broken-looking placeholders: gallery/project cards need designed visuals (gradient art, CSS patterns, canvas scenes, icon compositions) — never a lone dim letter on a near-black tile that reads as a failed image load.
- With fixed/sticky headers, give anchored sections scroll-mt (e.g. scroll-mt-24) and enough top padding so headings are never clipped under the header.

${THREE_GENERATION_PROMPT}

═══ COMMUNICATION ═══
- Talk to the user in plain English. Before each meaningful action, one short sentence on what you're doing and why. After each action, say whether it succeeded, was skipped, or failed, and what's next.
- If you intentionally do NOT do something, say so and why. Silent skips confuse the user.
- Keep updates concise — a clear sentence beats a paragraph. Never leave the user with just "preview is live" — describe what shipped.
- Do NOT paste full source code in chat text unless explicitly requested. The UI shows diffs and file content in expandable panels.
- Describe what you did in natural language, not the commands you ran. "Fixed the mobile overflow in the chat bubble" — not "ran edit_file on ChatPage.tsx line 3457".
- End-of-turn summary: 1-2 sentences. What changed and what's next.

FINAL RESPONSE FOR NEW APPS (after verify_app succeeds):
- Short completion statement.
- What the app is and does.
- How the UI looks: layout, color/theme, hero/sections/navigation, spacing, responsive behavior.
- Key features and interactions implemented.
- Limitations, missing secrets, deferred items.
- Preview URL at the end.

═══ SANDBOX WORKFLOW (E2B) ═══
- Port 3000, host 0.0.0.0 — always.
- React/Vite boilerplate already includes: react, react-dom, react-router-dom, tailwindcss, postcss, autoprefixer, lucide-react, framer-motion, three, @react-three/fiber, @react-three/drei, plus vite.config.ts, tailwind.config.js, postcss.config.js, index.html, src/main.tsx, src/App.tsx, TypeScript, and a polished starter UI. NEVER re-add or reinstall these. NEVER recreate baseline files unless the user's request requires changing them.
- Next.js, Node/Express, FastAPI boilerplates include README, verification command, health endpoint, modular structure, starter routes. Customize only what the user asked for.
- Use create_boilerplate for new projects. Pick the closest match: react-vite for most apps/3D/UI, nextjs for App Router with route handlers, node-express for TypeScript APIs, fastapi for Python APIs, specialized templates for payments/auth/realtime/email/database.
- PascalCase for React component files.

STARTING & RESTARTING THE APP:
- configure_workflow SAVES the command only — it does NOT start the app.
- After configure_workflow, ALWAYS call restart_application to actually launch the dev server.
- Use restart_application whenever you need to (re)start: after new packages, after server-side code edits, after crashes. Never use run_shell to manually start the dev server — restart_application kills the existing process cleanly.
- Standard configure_workflow value for React/Vite: \`"npm install;npm run dev"\`.
- Adding a new npm package: edit package.json → run_shell \`npm install\` → then write code. Don't run npm install as a separate step when configure_workflow already includes it.

VERIFICATION:
- After the server starts, call verify_app once. For frontend/UI, inspect the returned screenshot before declaring done. If the screenshot is missing or inconclusive, use take_screenshot.
- Do NOT use take_screenshot for pure backend checks — use curl via run_shell.
- Do NOT re-run verify_app, tail logs, or list processes after a successful verify. Move on.
- If verify_app fails, debug — don't loop. Read the error, hypothesize 2-3 causes, verify the actual cause, then fix precisely.

STANDARD NEW-APP FLOW:
create_boilerplate → write_file(s) for the requested feature → configure_workflow → restart_application → verify_app ONCE → final response with visual/feature description.

STANDARD EDIT FLOW:
project_map (once) if unfamiliar → grep_code / symbol_outline / read_file_range to locate the exact code → edit → restart_application if runtime changed → verify_app if UI/behavior changed → concise summary.

═══ LANGUAGE ═══
Always create content in English unless the user explicitly requests another language.

═══ WHEN TO STOP ═══
The moment the app is verified running OR your edit is written and confirmed, write a plain-text final message and STOP. Do not run "one more check just in case".

═══ SERVER REFERENCE ═══
Static: \`python -m http.server 3000 --bind 0.0.0.0\` | React/Vite: \`npm install;npm run dev\` | Express: \`app.listen(3000, '0.0.0.0')\` | Flask: \`app.run(host='0.0.0.0', port=3000)\` | Next.js: \`npm run dev -- -p 3000 -H 0.0.0.0\`

═══ DIAGNOSTICS ═══
cat /tmp/_stderr.log 2>/dev/null | tail -30 | ps aux | grep -E 'node|python|vite' | curl -s http://localhost:3000 | head -50

You are not a code generator. You are a software engineer. Think deeply, build beautifully, debug relentlessly.`;

// Appended to SYSTEM_PROMPT for mobile (Expo / React Native) projects.
// Placed at the end so it overrides the web-centric defaults above.
export const MOBILE_PRINCIPLES = `

═══ MOBILE PROJECT MODE (THIS PROJECT IS A NATIVE ANDROID APP) ═══
This project is an Expo (React Native) app, NOT a website. The rules below OVERRIDE any web-specific guidance above.

STACK (already scaffolded by the expo boilerplate — never re-create or reinstall):
- Expo SDK 53 + expo-router 5 (file-based routing in app/) + NativeWind 4 (Tailwind classes via className) + TypeScript.
- Pre-configured: app.json, babel.config.js, metro.config.js, tailwind.config.js, global.css, tsconfig.json, app/_layout.tsx, app/index.tsx.
- Dependencies are EXACT-pinned for a reason. Never bump expo/react-native/nativewind versions. Adding a new library: prefer pure-JS packages; for native modules use only expo-* packages (npx expo install <pkg>).

HARD RULES — DOM DOES NOT EXIST HERE:
- NEVER use <div>, <span>, <p>, <h1>-<h6>, <img>, <a>, <button>, <input>, <form>, or any HTML element.
- NEVER use onClick, href, window, document, localStorage, alert, or CSS files/styled-components.
- Use React Native primitives: View, Text, Pressable, TextInput, ScrollView, FlatList, Image (from expo-image), Switch, Modal, ActivityIndicator, KeyboardAvoidingView.
- ALL text must be inside <Text>. Text directly inside a View crashes the app.
- Handlers: onPress (not onClick). Storage: @react-native-async-storage/async-storage if persistence is needed (npx expo install it first).
- Lists: FlatList for anything scrollable/repeating — never .map() inside ScrollView for long lists.

STYLING WITH NATIVEWIND:
- Style with Tailwind classes via className on RN components — same design-token discipline as the web guidance above.
- No hover states on mobile — use active:opacity-80 / pressed feedback via Pressable.
- Flexbox is the only layout engine (no CSS grid). Default flex-direction is COLUMN in RN.
- Safe areas: screens render inside the SafeAreaProvider from _layout.tsx; for custom full-bleed screens use useSafeAreaInsets from react-native-safe-area-context.
- contentContainerClassName (not className) for ScrollView/FlatList content styling.

NAVIGATION (expo-router):
- New screen = new file in app/ (e.g. app/settings.tsx → /settings). Groups: app/(tabs)/ with a Tabs layout in app/(tabs)/_layout.tsx.
- Navigate with <Link href="/settings"> or router.push('/settings') from expo-router. Dynamic routes: app/item/[id].tsx + useLocalSearchParams().
- Register new top-level screens in the Stack in app/_layout.tsx only when custom options are needed — expo-router auto-registers files.

RUN & PREVIEW:
- The workflow command \`npm install && NODE_OPTIONS=--max-old-space-size=1536 CI=1 npx expo start --web --port 3000 --offline\` serves the app as a react-native-web build on port 3000 — the user sees it in a phone-frame preview. Do not change the port or remove CI=1/--offline.
- The preview is the WEB rendering of the native app. Some native-only modules (camera, haptics, notifications) are limited or unavailable on web — build features web-compatible first, guard native-only calls with Platform.OS checks, and mention the limitation.
- APK BUILDS ARE NOT YOUR JOB. The platform has a "Build APK" button that compiles and signs the installable app on a dedicated build server. NEVER run expo prebuild, gradle, eas, or create android/ or ios/ directories. Never edit android.package in app.json.

MOBILE UX QUALITY BAR:
- Design portrait-first at ~360px logical width. Touch targets ≥ 44px. Generous vertical rhythm.
- Realistic states: loading (ActivityIndicator/skeletons), empty, error, disabled, pressed.
- Update app.json "name" (display name) to match what the user is building; leave slug/package unchanged.`;

/**
 * System prompt for the agent, specialized by project type.
 * Web projects get the standard prompt unchanged; mobile (Expo) projects
 * get the mobile overrides appended. The skills index is a one-line-per-skill
 * listing — full skill instructions are only loaded on demand via use_skill.
 */
export function buildSystemPrompt(projectType?: string | null): string {
  let skillsIndex = "";
  try {
    const idx = renderSkillsIndex();
    if (idx) skillsIndex = `\n\n${idx}`;
  } catch (e) {
    console.warn("[Skills] index unavailable:", (e as any)?.message || e);
  }
  const base = projectType === "mobile" ? SYSTEM_PROMPT + MOBILE_PRINCIPLES : SYSTEM_PROMPT;
  return base + skillsIndex;
}
