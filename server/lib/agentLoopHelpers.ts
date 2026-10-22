/**
 * Session-scoped helpers to make the agent loop cheaper and smarter:
 *  - Read-only tool call deduplication (avoid re-reading files / re-grepping identical queries)
 *  - Conversation compaction (trim old turns while preserving recent context)
 *
 * Both are best-effort: if anything looks off, callers fall through to the normal path.
 */

/** Tools whose results are safe to cache within a single agent iteration cycle. */
const CACHEABLE_READ_TOOLS = new Set<string>([
  "read_file",
  "read_files",
  "read_file_range",
  "list_files",
  "search_files",
  "search_filesystem",
  "grep_code",
  "project_map",
  "project_health",
  "symbol_outline",
  "inspect_dependencies",
  "git_status",
  "git_diff",
  "git_log",
]);

/**
 * Tools that can change project state. Any of these invalidates the entire read
 * cache — we err on the side of coarse invalidation because false-fresh reads are
 * far worse than paying for a real read.
 *
 * Includes indirect mutators like restore_checkpoint (rewrites files),
 * request_secrets/ask_secrets (writes .env), sketchfab_download (writes assets),
 * and copy_attachment_to_sandbox (writes uploads).
 */
const MUTATING_TOOLS = new Set<string>([
  // Direct file writes / edits
  "write_file",
  "write_files",
  "edit_file",
  "edit_files",
  "edit_file_range",
  "edit_file_ranges",
  "delete_file",
  "str_replace_editor",
  // Boilerplates / templates
  "create_boilerplate",
  "create_game_boilerplate",
  // Shell / code execution (can write anywhere)
  "run_shell",
  "bash",
  "run_code",
  "shell_command_application_feedback_tool",
  "vnc_window_application_feedback",
  // App / workflow lifecycle
  "restart_application",
  "restart_workflow",
  "configure_workflow",
  "workflows_set_run_config_tool",
  "workflows_remove_run_config_tool",
  // Package / language installs
  "packager_tool",
  "programming_language_install_tool",
  // Checkpoints (restore rewrites files; create is safe but cheap to invalidate too)
  "restore_checkpoint",
  // Secrets → .env writes
  "request_secrets",
  "ask_secrets",
  // Database mutations
  "execute_sql_tool",
  "create_postgresql_database_tool",
  // Asset downloads & attachments
  "sketchfab_download",
  "copy_attachment_to_sandbox",
  // Memory / agent-context writes
  "update_memory",
  // Formatting rewrites files
  "format_code",
]);

function stableStringify(value: unknown): string {
  const seen = new WeakSet<object>();
  const walk = (v: any): any => {
    if (v === null || typeof v !== "object") return v;
    if (seen.has(v)) return null;
    seen.add(v);
    if (Array.isArray(v)) return v.map(walk);
    const out: Record<string, any> = {};
    for (const key of Object.keys(v).sort()) {
      out[key] = walk(v[key]);
    }
    return out;
  };
  try {
    return JSON.stringify(walk(value));
  } catch {
    return "";
  }
}

export interface ToolResultCacheEntry {
  result: any;
  summary: string;
  cachedAt: number;
}

export class ToolResultCache {
  private store = new Map<string, ToolResultCacheEntry>();

  private keyFor(toolName: string, args: unknown): string | null {
    if (!CACHEABLE_READ_TOOLS.has(toolName)) return null;
    const argsKey = stableStringify(args ?? {});
    if (!argsKey) return null;
    return `${toolName}::${argsKey}`;
  }

  get(toolName: string, args: unknown): ToolResultCacheEntry | null {
    const key = this.keyFor(toolName, args);
    if (!key) return null;
    return this.store.get(key) || null;
  }

  set(toolName: string, args: unknown, result: any, summary: string): void {
    const key = this.keyFor(toolName, args);
    if (!key) return;
    // Do not cache error results — the next call might succeed under changed conditions.
    if (result && typeof result === "object" && (result.error || result.success === false)) return;
    this.store.set(key, { result, summary, cachedAt: Date.now() });
  }

  invalidateAll(): void {
    this.store.clear();
  }

  /**
   * Invalidate anything that could have been affected by a write. Called after any
   * mutating tool runs. Cheap and coarse — clears the whole read cache.
   */
  onMutation(toolName: string): void {
    const mutating = MUTATING_TOOLS;
    if (mutating.has(toolName)) this.store.clear();
  }
}

/**
 * Compact the assistant/user turn history if it grows past a threshold.
 * Keeps the most recent turns intact (where the current work lives) and collapses
 * older assistant text blocks + tool_result blocks into a summary user turn.
 *
 * Anthropic requires assistant tool_use blocks to be paired with a following
 * user tool_result. We only compact when we can drop *complete* consecutive turn
 * pairs from the front — never mid-pair.
 */
export interface CompactionResult {
  messages: any[];
  compacted: boolean;
  removedTurns: number;
}

export function compactMessagesIfNeeded(
  messages: any[],
  opts: { keepRecent?: number; triggerAt?: number } = {},
): CompactionResult {
  const keepRecent = Math.max(6, opts.keepRecent ?? 12);
  const triggerAt = Math.max(keepRecent + 4, opts.triggerAt ?? 30);

  if (!Array.isArray(messages) || messages.length <= triggerAt) {
    return { messages, compacted: false, removedTurns: 0 };
  }

  // Find a safe cut point: it must be a user turn (so the remaining history starts
  // with a user message and any assistant tool_use blocks in the kept range have
  // their matching tool_result blocks preserved).
  const targetCutIndex = messages.length - keepRecent;
  let cut = targetCutIndex;
  while (cut > 0 && messages[cut]?.role !== "user") cut--;

  // Also ensure we don't cut immediately after an assistant tool_use without its result.
  while (cut > 0) {
    const prev = messages[cut - 1];
    if (prev?.role === "assistant" && hasToolUse(prev.content)) {
      // The kept-side must begin with the matching user tool_result. Step forward
      // until we land on a "clean" user message that is not a tool_result-only reply.
      cut++;
      if (cut >= messages.length) break;
      continue;
    }
    break;
  }

  if (cut <= 0 || cut >= messages.length) {
    return { messages, compacted: false, removedTurns: 0 };
  }

  const dropped = messages.slice(0, cut);
  const kept = messages.slice(cut);
  if (dropped.length === 0) {
    return { messages, compacted: false, removedTurns: 0 };
  }

  const summaryText = summarizeDroppedTurns(dropped);
  const summaryMessage = {
    role: "user" as const,
    content: [
      {
        type: "text" as const,
        text: `[Conversation history compacted for context length. Summary of earlier turns:]\n${summaryText}\n[End of summary. Continuing with recent turns.]`,
      },
    ],
  };

  return {
    messages: [summaryMessage, ...kept],
    compacted: true,
    removedTurns: dropped.length,
  };
}

function hasToolUse(content: unknown): boolean {
  if (!Array.isArray(content)) return false;
  return content.some((block: any) => block?.type === "tool_use");
}

function summarizeDroppedTurns(dropped: any[]): string {
  const userAsks: string[] = [];
  const toolStats = new Map<string, number>();
  const filePaths = new Set<string>();
  let lastAssistantText = "";

  for (const msg of dropped) {
    if (msg?.role === "user") {
      const text = extractTextFromContent(msg.content);
      if (text && text.trim() && !isToolResultShaped(msg.content)) {
        userAsks.push(text.trim().slice(0, 280));
      }
    } else if (msg?.role === "assistant") {
      const text = extractTextFromContent(msg.content);
      if (text) lastAssistantText = text.trim().slice(0, 400);
      if (Array.isArray(msg.content)) {
        for (const block of msg.content) {
          if (block?.type === "tool_use" && typeof block.name === "string") {
            toolStats.set(block.name, (toolStats.get(block.name) || 0) + 1);
            const args = block.input || {};
            if (typeof args?.path === "string") filePaths.add(args.path);
            if (Array.isArray(args?.paths)) {
              for (const p of args.paths) if (typeof p === "string") filePaths.add(p);
            }
          }
        }
      }
    }
  }

  const lines: string[] = [];
  if (userAsks.length) {
    lines.push(`User asked (${userAsks.length} messages): ${userAsks.slice(-3).join(" | ")}`);
  }
  if (toolStats.size) {
    const toolSummary = Array.from(toolStats.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([name, count]) => `${name}×${count}`)
      .join(", ");
    lines.push(`Tools used: ${toolSummary}`);
  }
  if (filePaths.size) {
    const paths = Array.from(filePaths).slice(0, 20);
    lines.push(`Files touched: ${paths.join(", ")}${filePaths.size > 20 ? ` (+${filePaths.size - 20} more)` : ""}`);
  }
  if (lastAssistantText) {
    lines.push(`Last progress note: ${lastAssistantText}`);
  }
  return lines.join("\n") || "(no summary available)";
}

function extractTextFromContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const block of content) {
    if (block?.type === "text" && typeof block.text === "string") parts.push(block.text);
  }
  return parts.join("\n");
}

function isToolResultShaped(content: unknown): boolean {
  if (!Array.isArray(content)) return false;
  return content.every((block: any) => block?.type === "tool_result");
}
