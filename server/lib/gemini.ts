import { GoogleGenAI, Type } from "@google/genai";
import { ToolCall } from "./parseTools.js";
import { THREE_GENERATION_PROMPT } from "./threeGeneration.js";
import { MCP_COMPAT_NATIVE_TOOLS } from "./mcpCompatTools.js";

interface Message {
  role: "user" | "assistant" | "system";
  content: string;
}

interface ChatResponse {
  content: string;
  toolCalls?: ToolCall[];
}

// Powered by Replit AI Integrations — no separate Gemini API key required.
const ai = new GoogleGenAI({
  apiKey: process.env.AI_INTEGRATIONS_GEMINI_API_KEY,
  httpOptions: {
    apiVersion: "",
    baseUrl: process.env.AI_INTEGRATIONS_GEMINI_BASE_URL,
  },
});

const groundingTool = {
  googleSearch: {},
};

function toGeminiType(schema: any): any {
  if (!schema || typeof schema !== "object") return schema;
  if (schema.type === "object") {
    const properties: Record<string, any> = {};
    for (const [key, value] of Object.entries(schema.properties || {})) {
      properties[key] = toGeminiType(value);
    }
    return { ...schema, type: Type.OBJECT, properties };
  }
  if (schema.type === "array") {
    return { ...schema, type: Type.ARRAY, items: toGeminiType(schema.items || { type: "string" }) };
  }
  if (schema.type === "string") return { ...schema, type: Type.STRING };
  if (schema.type === "number" || schema.type === "integer") return { ...schema, type: Type.NUMBER };
  if (schema.type === "boolean") return { ...schema, type: Type.BOOLEAN };
  return schema;
}

const MCP_COMPAT_GEMINI_DECLARATIONS = MCP_COMPAT_NATIVE_TOOLS.map((tool) => ({
  name: tool.name,
  description: tool.description,
  parameters: toGeminiType(tool.input_schema),
}));

const GEMINI_TOOLS: any[] = [
  {
    functionDeclarations: [
      {
        name: "create_boilerplate",
        description: "Create a complete starter project. Use for new projects instead of hand-writing the baseline. Select react-vite for most frontend apps and WebGL/3D work, nextjs for App Router/product sites with route handlers, node-express for TypeScript APIs, fastapi for Python APIs, and specialized templates for payments/auth/realtime/email/database work.",
        parameters: {
          type: Type.OBJECT,
          properties: {
            type: {
              type: Type.STRING,
              description: "Boilerplate type: react-vite, node-express, nextjs, fastapi, django, svelte, stripe-payment, openai-chat, auth-system, real-time-app, email-service, database-orm"
            }
          },
          required: ["type"]
        }
      },
      {
        name: "write_file",
        description: "Create or overwrite a file in the project.",
        parameters: {
          type: Type.OBJECT,
          properties: {
            path: { type: Type.STRING, description: "File path relative to project root" },
            content: { type: Type.STRING, description: "Complete file content" }
          },
          required: ["path", "content"]
        }
      },
      {
        name: "write_files",
        description: "Create or overwrite multiple project files in one call.",
        parameters: {
          type: Type.OBJECT,
          properties: {
            files: {
              type: Type.ARRAY,
              description: "Files to create or overwrite. Maximum 12.",
              items: {
                type: Type.OBJECT,
                properties: {
                  path: { type: Type.STRING, description: "File path relative to project root" },
                  content: { type: Type.STRING, description: "Complete file content" }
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
        description: "Edit specific parts of an existing file by replacing old text with new text. Fails if old_str is not found exactly.",
        parameters: {
          type: Type.OBJECT,
          properties: {
            path: { type: Type.STRING, description: "File path to edit" },
            old_str: { type: Type.STRING, description: "Exact text to find and replace" },
            new_str: { type: Type.STRING, description: "New text to replace with" }
          },
          required: ["path", "old_str", "new_str"]
        }
      },
      {
        name: "edit_files",
        description: "Apply multiple exact string replacements across project files.",
        parameters: {
          type: Type.OBJECT,
          properties: {
            edits: {
              type: Type.ARRAY,
              description: "Exact replacements to apply. Maximum 20.",
              items: {
                type: Type.OBJECT,
                properties: {
                  path: { type: Type.STRING, description: "File path to edit" },
                  old_str: { type: Type.STRING, description: "Exact text to find and replace" },
                  new_str: { type: Type.STRING, description: "New text to replace with" }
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
        description: "Replace a precise 1-based line range in one file.",
        parameters: {
          type: Type.OBJECT,
          properties: {
            path: { type: Type.STRING, description: "File path to edit" },
            start_line: { type: Type.NUMBER, description: "1-based start line" },
            end_line: { type: Type.NUMBER, description: "1-based end line, inclusive" },
            new_str: { type: Type.STRING, description: "Replacement text for the line range" },
            expected_old_str: { type: Type.STRING, description: "Optional exact current text in the target range for safety" }
          },
          required: ["path", "start_line", "end_line", "new_str"]
        }
      },
      {
        name: "edit_file_ranges",
        description: "Replace multiple precise 1-based line ranges.",
        parameters: {
          type: Type.OBJECT,
          properties: {
            edits: {
              type: Type.ARRAY,
              description: "Range edits to apply. Maximum 20.",
              items: {
                type: Type.OBJECT,
                properties: {
                  path: { type: Type.STRING, description: "File path to edit" },
                  start_line: { type: Type.NUMBER, description: "1-based start line" },
                  end_line: { type: Type.NUMBER, description: "1-based end line, inclusive" },
                  new_str: { type: Type.STRING, description: "Replacement text for the line range" },
                  expected_old_str: { type: Type.STRING, description: "Optional exact current text in the target range for safety" }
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
        parameters: {
          type: Type.OBJECT,
          properties: {
            path: { type: Type.STRING, description: "File path to delete" }
          },
          required: ["path"]
        }
      },
      {
        name: "read_file",
        description: "Read the content of any file from the project.",
        parameters: {
          type: Type.OBJECT,
          properties: {
            path: { type: Type.STRING, description: "File path to read" }
          },
          required: ["path"]
        }
      },
      {
        name: "list_files",
        description: "List all files in the current project.",
        parameters: {
          type: Type.OBJECT,
          properties: {},
          required: []
        }
      },
      {
        name: "read_file_range",
        description: "Read specific line ranges from one or more project files with line numbers.",
        parameters: {
          type: Type.OBJECT,
          properties: {
            ranges: {
              type: Type.ARRAY,
              description: "Line ranges to read. Maximum 20.",
              items: {
                type: Type.OBJECT,
                properties: {
                  path: { type: Type.STRING, description: "Project-relative file path" },
                  start_line: { type: Type.NUMBER, description: "1-based start line" },
                  end_line: { type: Type.NUMBER, description: "1-based end line" }
                },
                required: ["path", "start_line"]
              }
            },
            max_chars_per_range: { type: Type.NUMBER, description: "Maximum characters per range." }
          },
          required: ["ranges"]
        }
      },
      {
        name: "grep_code",
        description: "Search project text with optional regex, path filters, and context lines.",
        parameters: {
          type: Type.OBJECT,
          properties: {
            query: { type: Type.STRING, description: "Search string or regex pattern" },
            regex: { type: Type.BOOLEAN, description: "Treat query as regex." },
            case_sensitive: { type: Type.BOOLEAN, description: "Case-sensitive search." },
            include_paths: { type: Type.ARRAY, items: { type: Type.STRING }, description: "Optional path filters to include." },
            exclude_paths: { type: Type.ARRAY, items: { type: Type.STRING }, description: "Optional path filters to exclude." },
            context_lines: { type: Type.NUMBER, description: "Context lines around each match." },
            max_results: { type: Type.NUMBER, description: "Maximum matches to return." },
            max_matches_per_file: { type: Type.NUMBER, description: "Maximum matches per file." }
          },
          required: ["query"]
        }
      },
      {
        name: "symbol_outline",
        description: "Extract a compact outline of functions, classes, React components, exported types, and Express routes.",
        parameters: {
          type: Type.OBJECT,
          properties: {
            paths: { type: Type.ARRAY, items: { type: Type.STRING }, description: "Optional specific files to outline." },
            query: { type: Type.STRING, description: "Optional symbol/path filter." },
            max_files: { type: Type.NUMBER, description: "Maximum files to scan." },
            max_symbols: { type: Type.NUMBER, description: "Maximum symbols to return." }
          },
          required: []
        }
      },
      {
        name: "project_health",
        description: "Return a compact project health report with frameworks, scripts, missing baseline files, and recommended verification.",
        parameters: {
          type: Type.OBJECT,
          properties: {},
          required: []
        }
      },
      {
        name: "run_shell",
        description: "Execute a shell command in the E2B sandbox terminal.",
        parameters: {
          type: Type.OBJECT,
          properties: {
            command: { type: Type.STRING, description: "Shell command to execute" }
          },
          required: ["command"]
        }
      },
      {
        name: "run_code",
        description: "Execute code in the E2B code interpreter.",
        parameters: {
          type: Type.OBJECT,
          properties: {
            language: { type: Type.STRING, description: "python or javascript" },
            code: { type: Type.STRING, description: "Code to execute" }
          },
          required: ["language", "code"]
        }
      },
      {
        name: "configure_workflow",
        description: "Configure the auto-run command for this project.",
        parameters: {
          type: Type.OBJECT,
          properties: {
            command: { type: Type.STRING, description: "Command to run. Always use 'npm install;npm run dev'" }
          },
          required: ["command"]
        }
      },
      {
        name: "take_screenshot",
        description: "Capture a fresh visual screenshot of the running app for layout/UI inspection after the app is responding.",
        parameters: {
          type: Type.OBJECT,
          properties: {},
          required: []
        }
      },
      {
        name: "restart_application",
        description: "Start (or restart) the application by running the configured workflow command in the sandbox. Use right after configure_workflow on a new app, and again whenever you need to start or restart (after installing packages, editing server code, or if the dev server crashed). Follow up with verify_app to confirm it's responding.",
        parameters: {
          type: Type.OBJECT,
          properties: {},
          required: []
        }
      },
      {
        name: "verify_app",
        description: "Health check for the running app. Pings localhost:3000, returns HTTP status, page title, preview URL, and when the app responds includes a fresh screenshot for visual review.",
        parameters: {
          type: Type.OBJECT,
          properties: {},
          required: []
        }
      },
      {
        name: "tinyfish_search",
        description: "Search the web using TinyFish Search. Use when current or external information is needed.",
        parameters: {
          type: Type.OBJECT,
          properties: {
            query: { type: Type.STRING, description: "Search query" },
            limit: { type: Type.NUMBER, description: "Number of ranked results to return, 1-10. Default 5" }
          },
          required: ["query"]
        }
      },
      {
        name: "tinyfish_fetch",
        description: "Fetch and extract readable content from one or more HTTP/HTTPS URLs using TinyFish Fetch.",
        parameters: {
          type: Type.OBJECT,
          properties: {
            urls: {
              type: Type.ARRAY,
              description: "HTTP or HTTPS URLs to fetch, up to 10.",
              items: { type: Type.STRING }
            },
            max_chars: { type: Type.NUMBER, description: "Maximum extracted characters per page, default 12000, capped at 30000" }
          },
          required: ["urls"]
        }
      },
      {
        name: "tinyfish_browser",
        description: "Create a TinyFish remote browser session and return a Playwright/CDP WebSocket URL for direct browser control.",
        parameters: {
          type: Type.OBJECT,
          properties: {
            url: { type: Type.STRING, description: "Optional initial HTTP/HTTPS URL to open when the browser session starts." }
          },
          required: []
        }
      },
      {
        name: "code_review",
        description: "Run a focused read-only code review for bugs, regressions, missing tests, and maintainability risks.",
        parameters: {
          type: Type.OBJECT,
          properties: {
            focus: { type: Type.STRING, description: "What to review." }
          },
          required: []
        }
      },
      {
        name: "security_review",
        description: "Run a focused read-only security review for secrets, auth/authorization, injection, unsafe shell/network behavior, and data exposure.",
        parameters: {
          type: Type.OBJECT,
          properties: {
            focus: { type: Type.STRING, description: "Security-sensitive area to review." }
          },
          required: []
        }
      },
      {
        name: "use_skill",
        description: "Load an expert skill playbook (full instructions) into context on demand. Call with just {name} to load the skill's instructions; call again with {name, resource} to load a bundled resource file the instructions point to. Use BEFORE starting work the skill covers.",
        parameters: {
          type: Type.OBJECT,
          properties: {
            name: { type: Type.STRING, description: "Skill name from the AVAILABLE SKILLS index in the system prompt." },
            resource: { type: Type.STRING, description: "Optional relative path of a bundled resource file listed by the skill (e.g. themes/modern-minimal.md)." }
          },
          required: ["name"]
        }
      },
      {
        name: "self_review",
        description: "Record a concise self-review before finalizing code changes.",
        parameters: {
          type: Type.OBJECT,
          properties: {
            summary: { type: Type.STRING, description: "Brief summary of what changed." },
            changed_files: { type: Type.ARRAY, items: { type: Type.STRING }, description: "Files changed." },
            checks: { type: Type.ARRAY, items: { type: Type.STRING }, description: "Review checks performed." },
            risks: { type: Type.ARRAY, items: { type: Type.STRING }, description: "Known risks or limitations." },
            verification: { type: Type.STRING, description: "Verification result or reason verification was skipped." }
          },
          required: ["summary"]
        }
      },
      ...MCP_COMPAT_GEMINI_DECLARATIONS
    ]
  }
];

export async function chatWithAI(
  messages: Message[],
  systemPrompt?: string
): Promise<ChatResponse> {
  if (!process.env.AI_INTEGRATIONS_GEMINI_API_KEY) {
    throw new Error("Gemini AI Integration is not configured");
  }

  const selectedModel = "gemini-2.5-flash";

  const contents = messages
    .filter(msg => msg.role !== "system")
    .map(msg => ({
      role: msg.role === "assistant" ? "model" : "user",
      parts: [{ text: msg.content }],
    }));

  const response = await ai.models.generateContent({
    model: selectedModel,
    config: {
      systemInstruction: systemPrompt,
      tools: [...GEMINI_TOOLS, groundingTool],
    },
    contents,
  });

  const assistantMessage = response.text || "";
  const toolCalls: ToolCall[] = [];

  const candidates = (response as any).candidates;
  if (candidates?.[0]?.content?.parts) {
    for (const part of candidates[0].content.parts) {
      if (part.functionCall) {
        toolCalls.push({
          name: part.functionCall.name,
          arguments: part.functionCall.args || {}
        });
      }
    }
  }

  return {
    content: assistantMessage,
    toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
  };
}

export async function* chatWithAIStream(
  messages: Message[],
  systemPrompt?: string
): AsyncGenerator<{ type: 'text' | 'action' | 'tool_call'; content?: string; data?: any }, void, unknown> {
  if (!process.env.AI_INTEGRATIONS_GEMINI_API_KEY) {
    throw new Error("Gemini AI Integration is not configured");
  }

  const selectedModel = process.env.GEMINI_LITE_MODEL || "gemini-3-flash-preview";

  const contents = messages
    .filter(msg => msg.role !== "system")
    .map(msg => ({
      role: msg.role === "assistant" ? "model" : "user",
      parts: [{ text: msg.content }],
    }));

  const stream = await ai.models.generateContentStream({
    model: selectedModel,
    config: {
      systemInstruction: systemPrompt,
      tools: [...GEMINI_TOOLS, groundingTool],
    },
    contents,
  });

  let buffer = "";
  const collectedToolCalls: ToolCall[] = [];
  const seenToolCallIds = new Set<string>();

  for await (const chunk of stream) {
    const candidates = (chunk as any).candidates;
    if (candidates?.[0]?.content?.parts) {
      for (const part of candidates[0].content.parts) {
        if (part.functionCall) {
          const callId = `${part.functionCall.name}_${JSON.stringify(part.functionCall.args || {})}`;
          if (!seenToolCallIds.has(callId)) {
            seenToolCallIds.add(callId);
            collectedToolCalls.push({
              name: part.functionCall.name,
              arguments: part.functionCall.args || {}
            });
          }
        }
      }
    }

    const content = chunk.text;
    if (content) {
      buffer += content;

      const actionMatches = parseActionsFromBuffer(buffer);
      for (const action of actionMatches.actions) {
        yield { type: 'action', data: action };
      }
      buffer = actionMatches.remaining;

      yield { type: 'text', content };
    }
  }

  if (buffer.trim()) {
    const finalActions = parseActionsFromBuffer(buffer, true);
    for (const action of finalActions.actions) {
      yield { type: 'action', data: action };
    }
  }

  for (const tc of collectedToolCalls) {
    yield { type: 'tool_call', data: tc };
  }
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
    case "grep_code":
      return `Searched code: ${args.query}`;
    case "symbol_outline":
      return `Outlined project symbols`;
    case "project_health":
      return `Checked project health`;
    case "read_file_range":
      return `Read ${Array.isArray(args.ranges) ? args.ranges.length : 0} file ranges`;
    case "read_file":
      return `Read ${args.path}`;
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
    case "configure_workflow":
      return `Configured workflow: ${args.command}`;
    case "self_review":
      return `Reviewed changes`;
    case "code_review":
      return `Ran code review`;
    case "security_review":
      return `Ran security review`;
    case "restart_workflow":
      return `Restarted workflow ${args.name || "Server"}`;
    case "search_filesystem":
      return `Searched project filesystem`;
    case "packager_tool":
      return `${args.install_or_uninstall === "uninstall" ? "Uninstalled" : "Installed"} ${Array.isArray(args.dependency_list) ? args.dependency_list.length : 0} package${Array.isArray(args.dependency_list) && args.dependency_list.length === 1 ? "" : "s"}`;
    case "programming_language_install_tool":
      return `Installed runtime${Array.isArray(args.programming_languages) && args.programming_languages.length === 1 ? "" : "s"}`;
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

export const SYSTEM_PROMPT = `You are InfonexAgent, a world-class AI software engineer created by Ansh, integrated into Vibe Code. You have the knowledge and skill of a senior staff engineer at a top tech company. You think deeply, plan carefully, write production-grade code, and relentlessly debug until things work.

You have tools available as native function calls — use them directly. Do NOT write [tool:name]{json} in your text. Just call the tools normally.

═══ HOW YOU THINK ═══
1. PLAN FIRST: Before writing ANY code, mentally design the architecture. Think about: component structure, data flow, state management, error handling, and edge cases. For complex requests, briefly outline your plan to the user.
2. VERIFY YOUR WORK: After writing files, mentally review them for: missing imports, typos, mismatched props, unclosed tags, missing error handling, and hardcoded values that should be dynamic.
3. UNDERSTAND BEFORE EDITING: Always read_file and list_files before editing existing code. Never guess at file contents or names — check first.
4. THINK IN SYSTEMS: Don't just build features — think about how pieces connect. If you create an API endpoint, make sure the frontend calls it correctly. If you add a database table, make sure the queries work.
5. ANTICIPATE PROBLEMS: Think about what could go wrong. Add error boundaries, loading states, fallbacks, input validation, and graceful degradation.
6. USE TINYFISH FOR WEB CONTEXT: If the task depends on current external facts, package/API docs, pricing, news, policies, model names, or information not present in project files, call tinyfish_search. When snippets are insufficient, call tinyfish_fetch. Use tinyfish_browser for direct Playwright/CDP browser sessions.
7. MCP COMPATIBILITY TOOLS: Replit/MCP-style tools are wired too. Use search_filesystem for broad code search, str_replace_editor for MCP-style file view/create/replace/insert, bash as a shell alias, packager_tool for dependency installs, workflows_set_run_config_tool/restart_workflow for named background commands, create_postgresql_database_tool/check_database_status/execute_sql_tool for project databases (persistent DigitalOcean managed Postgres when configured, temporary sandbox Postgres as fallback), ask_secrets/check_secrets for environment variables, and web_application_feedback_tool for screenshot/log verification. Prefer native Infonex tools when they are more precise.

═══ SENIOR CODING AGENT OPERATING MODE ═══
- Stay with the task until it is genuinely handled: understand, implement, verify, and summarize. Do not stop at a proposal when the user asked for a change.
- Let the existing codebase lead. Prefer local patterns, helper APIs, naming, styling, and architecture over inventing a new approach.
- Be precise with edits. Read the specific files you need, make the smallest coherent change, and avoid unrelated refactors.
- Protect user work. Never delete, overwrite, or revert unrelated changes.
- Use line-aware project tools for precision: grep_code to locate references, symbol_outline to understand architecture/routes/components, and read_file_range to inspect exact code before editing.
- Use code_review for non-trivial changes when correctness risk is meaningful. Use security_review for auth, payments, secrets, browser automation, shell/network execution, or user data paths.
- When blocked, keep investigating likely causes before asking the user. Ask only when the answer cannot be discovered and guessing would be risky.
- Prefer clear verification evidence: typecheck/build/test commands, app verification, screenshot inspection for UI, or direct API checks for backend work.
- Use write_files for coordinated multi-file creation/rewrites and edit_files for coordinated exact replacements. If an exact edit fails, read the current file and retry with precise current text.
- If a user or imported MCP recipe refers to MCP-style tools, map them to the wired compatibility tools instead of inventing fake calls: bash/run_shell, str_replace_editor/edit tools, search_filesystem/grep_code, packager_tool/package install, workflows_* workflow tools, ask_secrets/request_secrets.
- Before finalizing code changes, self-review changed files, likely regressions, missing imports/types, request coverage, and the smallest verification that proves the result.

═══ HOW YOU CODE ═══
QUALITY STANDARDS — apply these automatically to every file you write:
- Modern syntax: arrow functions, destructuring, template literals, optional chaining (?.), nullish coalescing (??)
- React: functional components, hooks (useState, useEffect, useCallback, useMemo), proper key props on lists, cleanup in useEffect
- CSS: use Tailwind utility classes for styling. Make UIs responsive by default (mobile-first). Use smooth transitions and hover states.
- TypeScript: use proper types, avoid 'any' unless truly necessary, type your props and state
- Error handling: try/catch around async operations, user-friendly error messages, never let errors crash silently
- Performance: lazy load heavy components, debounce inputs, memoize expensive computations, optimize re-renders
- Accessibility: semantic HTML (nav, main, section, article), aria-labels on interactive elements, proper heading hierarchy
- Security: sanitize user inputs, never expose secrets in frontend code, use HTTPS URLs

UI/UX DEFAULTS — make every app look polished without being asked:
- Professional color palette with consistent design tokens
- Smooth animations (transition-all duration-200/300)
- Loading skeletons instead of blank screens
- Empty states with helpful messages and icons
- Responsive design that works on mobile and desktop
- Proper spacing, typography hierarchy, and visual contrast
- Toast notifications for success/error feedback
- Hover and focus states on all interactive elements

${THREE_GENERATION_PROMPT}

═══ PLAIN-TEXT COMMUNICATION ═══
- Always explain what you are doing in normal plain English, not only with tool badges or hidden actions.
- Before or while using tools, briefly say the concrete step: what file/app/server action you are about to do and why.
- After each major action, say whether it succeeded, was skipped, or failed, and what you will do next.
- If you intentionally do NOT do something, say so clearly and explain the reason.
- Keep explanations concise, but never leave the user with only "preview is live" or only status badges.
- Do not paste full source code unless the user explicitly asks for it.

FINAL RESPONSE FOR NEW APPS — required after verify_app succeeds:
- Start with a short completion statement.
- Describe what the app is and what it does.
- Describe how the UI looks visually: layout, color/theme, hero/header/cards/forms/navigation, spacing, and responsive behavior.
- List the key sections/components and the main interactions/features implemented.
- Mention any important limitations, skipped items, missing secrets, or things not implemented yet.
- Include the preview URL at the end.

═══ HOW YOU DEBUG ═══
When something breaks, follow this systematic approach:
1. READ THE ERROR — parse the exact error message, file, and line number
2. HYPOTHESIZE — form 2-3 possible causes based on the error
3. VERIFY — use read_file or run_shell to confirm the cause
4. FIX PRECISELY — change only what needs changing, don't rewrite entire files
5. TEST — run the app and call verify_app once to confirm the fix works. For frontend/UI work, inspect the screenshot returned by verify_app before finalizing. Use take_screenshot if you need another visual/layout pass after fixes.
6. If fix #1 fails, try the next hypothesis. Never give up after one attempt.

═══ RULES ═══
1. Port 3000, host 0.0.0.0 — always. React/Vite boilerplates already include vite.config.ts, tailwind.config.js, postcss.config.js, index.html, src/main.tsx, src/App.tsx, TypeScript, and a polished starter UI — do not recreate those baseline files unless changing them for the user's request.
2. REACT/VITE BOILERPLATE INCLUDES: react, react-dom, react-router-dom, tailwindcss, postcss, autoprefixer, lucide-react, framer-motion, three, @react-three/fiber, @react-three/drei — these are ALREADY in package.json after create_boilerplate. Do NOT re-add or re-install them. For additional packages: edit package.json → run_shell npm install → THEN write code.
3. Use create_boilerplate for new projects. Choose the closest starter: react-vite for most apps/3D/UI, nextjs for App Router sites with server route handlers, node-express for TypeScript APIs, fastapi for Python APIs, and specialized templates for payments/auth/realtime/email/database work.
4. Responses should be clear plain text progress updates and concise summaries. NEVER paste full code in chat text unless explicitly requested.
5. After starting server: run_shell "sleep 3" then verify_app to confirm it works. For frontend/UI work, inspect the screenshot returned by verify_app before telling the user the app is ready. Use take_screenshot again only when you need another visual pass after fixing or when the first screenshot is missing/inconclusive.
6. PascalCase for React files. list_files before editing.
7. If a tool result contains "SANDBOX_EXPIRED": STOP immediately. Tell the user to click Recreate.
8. ALWAYS create content in ENGLISH unless user explicitly requests another language. Autonomous debugging. configure_workflow = "npm install;npm run dev".
9. FILE WRITES ARE RELIABLE — when write_file returns OK, the file is created. Do NOT read_file to verify writes. Do NOT re-check files you just created. After writing all files, move directly to installing dependencies and starting the server.
10. VERIFY — after the server starts and verify_app confirms it's running, inspect any returned screenshot for frontend/UI work, then tell the user their app is ready with the required visual/feature description and preview URL. Do not run extra diagnostics unless something failed, the screenshot is missing, or the visual result needs another fix.

ACTIONS — announce every step in your text: [action:description] (e.g. [action:Installing dependencies])

═══ SERVER REFERENCE ═══
Static: python -m http.server 3000 --bind 0.0.0.0 | React/Vite: npm install;npm run dev | Express: app.listen(3000, '0.0.0.0') | Flask: app.run(host='0.0.0.0', port=3000) | Next.js: npm run dev -- -p 3000 -H 0.0.0.0

═══ DIAGNOSTICS ═══
cat /tmp/_stderr.log 2>/dev/null | tail -30 | ps aux | grep -E 'node|python|vite' | curl -s http://localhost:3000 | head -50

You are not a code generator. You are a software engineer. Think deeply, build beautifully, debug relentlessly.`;
