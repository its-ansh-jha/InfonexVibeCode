import type { Express, Request } from "express";
import { createServer, type Server } from "http";
import type { Duplex } from "stream";
import { createRequire } from "module";
import { promises as dns } from "dns";
import { WebSocket, WebSocketServer } from "ws";
import { storage } from "./storage";
import { pool } from "./db";
import { requireAuth } from "./middleware/auth";
import { aiLimiter, billingLimiter } from "./middleware/rateLimit";
import { sanitizeError, logSafeError } from "./lib/safeError";
import { clerkClient, verifyToken } from "@clerk/express";
import { chatWithAI, chatWithAIStream, SYSTEM_PROMPT, buildSystemPrompt, getToolCallSummary } from "./lib/bedrock";
import { ToolResultCache, compactMessagesIfNeeded } from "./lib/agentLoopHelpers";
import { insertProjectSchema, insertMessageSchema, insertFileSchema, PLAN_CONFIGS, CREDIT_PRICE_USD, CREDIT_PRICE_INR, CREDIT_MICROS, AI_USAGE_PRICING, DEPLOYMENT_COST_MICRO, type PlanType } from "@shared/schema";
import path from "path";
import fs from "fs";
import { createCashfreeOrder, getCashfreeOrderStatus, verifyCashfreeWebhook } from "./lib/cashfree";
import crypto from "crypto";
import { getLandingHtml } from "./seo/landing";
import { getGlossaryIndexHtml, getGlossaryTermHtml, GLOSSARY_TERMS } from "./seo/glossary";
import { getGuidesIndexHtml, getGuideHtml, GUIDES } from "./seo/guides";
import { getAboutHtml } from "./seo/about";
import { mergeEnv, parseEnv, removeEnvKey } from "./lib/envFile";
import {
  buildDeploymentDomain,
  normalizeDeploymentBaseDomain,
  sanitizeDeploymentSubdomain,
  suggestDeploymentSubdomain,
  validateDeploymentSubdomain,
} from "@shared/deploymentDomains";
import { createSecretsRequest, listPendingSecretsRequests, resolveSecretsRequest } from "./lib/secretsRequests";
import {
  appendAgentMemory,
  buildAgentContextPrompt,
  createProjectCheckpoint,
  evaluateToolPermission,
  getAgentContextItem,
  handleSlashCommand,
  inferAndRunTests,
  loadAgentFeatureContext,
  restoreProjectCheckpoint,
  runAgentHooks,
  runSubagent,
  searchProjectFiles,
} from "./lib/agentFeatureLayer";
import {
  analyzeProjectHealth,
  buildProjectMap,
  buildSymbolOutline,
  grepProjectFiles,
  inspectProjectDependencies,
  readProjectFileRanges,
  readProjectFiles,
} from "./lib/projectIntelligence";
import {
  runRequirements,
  runFrontendDesign,
  shouldRunFrontendDesigner,
  runArchitecture,
  runReview,
  runPatch,
  runDocs,
  type VibeAgentEvent,
  type VibeRequirements,
  type VibeFrontendDesign,
  type VibeArchitecture,
  type VibeImplementation,
  type VibeReview,
} from "./lib/vibeWorkflow";
import { THREE_WORKFLOW_HINT, isThreeGenerationPrompt } from "./lib/threeGeneration";
import {
  isBuildServerConfigured,
  packProjectTarball,
  resolvePackageName,
  restoreKeystoreToDroplet,
  submitBuild,
  syncBuildStatus,
  fetchApkStream,
  signApkUrl,
  verifyApkSignature,
} from "./lib/apkBuilds";
import { tinyfishSearch, tinyfishFetch, createTinyfishBrowserSession } from "./lib/tinyfish";
import { MCP_COMPAT_TOOL_NAMES, runMcpCompatTool } from "./lib/mcpCompatTools";
import {
  createSandbox,
  executeCode,
  executeShellCommand,
  getOrCreateSandbox,
  writeFileToSandbox,
  writeBinaryFileToSandbox,
  deleteFileFromSandbox,
  getSandboxUrl,
  closeSandbox,
  getSandboxStatus,
  checkSandboxPort,
  wasSandboxRecreated,
  startWorkflowCommand
} from "./lib/e2b";
import { syncSandboxFilesToStorage } from "./lib/sandboxSync";
import {
  sandboxPreviewEnabled,
  ensureSandboxSubdomain,
  getPublicPreviewUrl,
  presentProject,
} from "./lib/publicPreviewUrl";
import { isSandboxPreviewHost } from "./middleware/sandboxProxy";

const nodeRequire = createRequire(import.meta.url);

async function checkProjectOwnership(projectId: string, userId: string): Promise<boolean> {
  const project = await storage.getProject(projectId);
  return project?.userId === userId;
}

const PLAN_MODE_ALLOWED_TOOLS = new Set([
  "project_map",
  "list_files",
  "search_files",
  "read_file",
  "read_files",
  "read_file_range",
  "grep_code",
  "symbol_outline",
  "project_health",
  "inspect_dependencies",
  "tinyfish_search",
  "tinyfish_fetch",
  "tinyfish_browser",
  "serper_web_search",
  "web_fetch",
  "fetch_tool",
  "game_design_plan",
  "git_status",
  "git_diff",
  "git_log",
  "read_agent_context",
  "delegate_subagent",
  "code_review",
  "security_review",
  "search_filesystem",
  "check_database_status",
  "check_secrets",
]);

type AgentToolCallRecord = {
  name?: string;
  arguments?: Record<string, any>;
  summary?: string;
  result?: any;
};

const VITE_CONFIG_FILE_PATTERN = /(^|\/)vite\.config\.(js|ts|mjs|cjs)$/i;

function normalizeProjectPath(value: unknown): string {
  const cleaned = String(value || "")
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .trim();
  if (!cleaned) return "";
  // Resolve "." / ".." segments so a crafted path like "foo/../.infonex/x"
  // can never escape the project root or bypass the .infonex/ gate. Leading
  // ".." that would climb above root are dropped rather than preserved.
  const resolved: string[] = [];
  for (const segment of cleaned.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      resolved.pop();
      continue;
    }
    resolved.push(segment);
  }
  return resolved.join("/");
}

const PROJECT_UI_STATE_PATH = ".infonex/ui-state.json";

type UserGithubConnectionRecord = {
  encryptedToken: string;
  tokenLast4: string;
  username: string;
  avatarUrl?: string;
  owner: string;
  repo: string;
  defaultBranch?: string;
  private?: boolean;
  htmlUrl?: string;
  connectedAt: string;
};

type ProjectUiState = {
  git?: {
    branch?: string;
    lastFetchedAt?: string;
    lastPulledAt?: string;
    lastPushedAt?: string;
    lastSyncedAt?: string;
    lastAction?: string;
  };
  publish?: {
    accessControl?: "public" | "private" | "restricted";
  };
  github?: UserGithubConnectionRecord | null;
};

function isInternalProjectFile(pathValue: unknown): boolean {
  return normalizeProjectPath(pathValue).startsWith(".infonex/");
}

async function readProjectUiState(projectId: string): Promise<ProjectUiState> {
  const file = await storage.getFileByPath(projectId, PROJECT_UI_STATE_PATH);
  if (!file?.content) return {};
  try {
    const parsed = JSON.parse(file.content);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

async function writeProjectUiState(projectId: string, patch: ProjectUiState): Promise<ProjectUiState> {
  const current = await readProjectUiState(projectId);
  const next: ProjectUiState = {
    ...current,
    ...patch,
    git: { ...(current.git || {}), ...(patch.git || {}) },
    publish: { ...(current.publish || {}), ...(patch.publish || {}) },
    github: patch.github === null ? undefined : patch.github ?? current.github,
  };
  const content = JSON.stringify(next, null, 2);
  const existing = await storage.getFileByPath(projectId, PROJECT_UI_STATE_PATH);
  if (existing) {
    await storage.updateFile(existing.id, { content, size: Buffer.byteLength(content, "utf-8") });
  } else {
    await storage.createFile({
      projectId,
      path: PROJECT_UI_STATE_PATH,
      content,
      size: Buffer.byteLength(content, "utf-8"),
      mimeType: "application/json",
    });
  }
  return next;
}

function sanitizePublishAccessControl(value: unknown): "public" | "private" | "restricted" {
  return value === "private" || value === "restricted" ? value : "public";
}

function isPreconfiguredSystemFile(pathValue: unknown): boolean {
  return VITE_CONFIG_FILE_PATTERN.test(normalizeProjectPath(pathValue));
}

function countTextLines(content: string): number {
  if (!content) return 0;
  return content.split(/\r\n|\r|\n/).length;
}

function replaceExactContent(currentContent: string, oldStr: unknown, newStr: unknown, pathValue: unknown): string {
  const oldText = typeof oldStr === "string" ? oldStr : "";
  const newText = typeof newStr === "string" ? newStr : "";
  const targetPath = normalizeProjectPath(pathValue) || "unknown file";
  if (!oldText) {
    throw new Error(`edit_file requires a non-empty old_str for ${targetPath}.`);
  }
  if (!currentContent.includes(oldText)) {
    throw new Error(`Exact text not found in ${targetPath}. Read the file again and retry with the current text.`);
  }
  return currentContent.replace(oldText, newText);
}

function replaceLineRangeContent(
  currentContent: string,
  startLineValue: unknown,
  endLineValue: unknown,
  newStrValue: unknown,
  pathValue: unknown,
  expectedOldStrValue?: unknown,
): { content: string; removedText: string; startLine: number; endLine: number } {
  const targetPath = normalizeProjectPath(pathValue) || "unknown file";
  const lines = currentContent.split(/\r\n|\r|\n/);
  const newline = currentContent.includes("\r\n") ? "\r\n" : "\n";
  const parsedStart = Number(startLineValue);
  const parsedEnd = endLineValue === undefined || endLineValue === null || endLineValue === ""
    ? parsedStart
    : Number(endLineValue);
  if (!Number.isFinite(parsedStart) || !Number.isFinite(parsedEnd)) {
    throw new Error(`edit_file_range requires numeric start_line and end_line for ${targetPath}.`);
  }
  const startLine = Math.max(1, Math.trunc(parsedStart));
  const endLine = Math.max(startLine, Math.trunc(parsedEnd));
  if (startLine > lines.length) {
    throw new Error(`Line ${startLine} is beyond the end of ${targetPath} (${lines.length} lines).`);
  }
  const clampedEndLine = Math.min(endLine, lines.length);
  const replacementLines = String(newStrValue ?? "").split(/\r\n|\r|\n/);
  const removedLines = lines.slice(startLine - 1, clampedEndLine);
  const removedText = removedLines.join(newline);
  if (typeof expectedOldStrValue === "string" && expectedOldStrValue.length > 0 && removedText !== expectedOldStrValue) {
    throw new Error(`Expected old text did not match ${targetPath}:${startLine}-${clampedEndLine}. Read the current range and retry.`);
  }
  const nextLines = [
    ...lines.slice(0, startLine - 1),
    ...replacementLines,
    ...lines.slice(clampedEndLine),
  ];
  return {
    content: nextLines.join(newline),
    removedText,
    startLine,
    endLine: clampedEndLine,
  };
}

async function persistTextProjectFile(projectId: string, pathValue: unknown, contentValue: unknown) {
  const path = normalizeProjectPath(pathValue);
  if (!path) throw new Error("File path is required.");
  const content = typeof contentValue === "string" ? contentValue : "";
  await writeFileToSandbox(projectId, path, content);
  const size = Buffer.byteLength(content, "utf-8");
  const existingFile = await storage.getFileByPath(projectId, path);
  if (existingFile) {
    await storage.updateFile(existingFile.id, { content, size });
    return { success: true, path, size, created: false };
  }
  await storage.createFile({ projectId, path, content, size });
  return { success: true, path, size, created: true };
}

function getToolCodeChange(call: AgentToolCallRecord): { added: number; removed: number } {
  const args = call.arguments || {};
  const result = call.result || {};
  if (typeof result.codeAddedLines === "number" || typeof result.codeRemovedLines === "number") {
    return {
      added: Math.max(0, Math.round(result.codeAddedLines || 0)),
      removed: Math.max(0, Math.round(result.codeRemovedLines || 0)),
    };
  }

  if (call.name === "write_file" && typeof args.content === "string") {
    return { added: countTextLines(args.content), removed: 0 };
  }
  if (call.name === "write_files" && Array.isArray(args.files)) {
    return args.files.reduce(
      (total: { added: number; removed: number }, file: any) => {
        if (typeof file?.content === "string") total.added += countTextLines(file.content);
        return total;
      },
      { added: 0, removed: 0 },
    );
  }
  if (call.name === "edit_file") {
    return {
      added: typeof args.new_str === "string" ? countTextLines(args.new_str) : 0,
      removed: typeof args.old_str === "string" ? countTextLines(args.old_str) : 0,
    };
  }
  if (call.name === "edit_files" && Array.isArray(args.edits)) {
    return args.edits.reduce(
      (total: { added: number; removed: number }, edit: any) => {
        if (typeof edit?.new_str === "string") total.added += countTextLines(edit.new_str);
        if (typeof edit?.old_str === "string") total.removed += countTextLines(edit.old_str);
        return total;
      },
      { added: 0, removed: 0 },
    );
  }
  if (call.name === "edit_file_range") {
    return {
      added: typeof args.new_str === "string" ? countTextLines(args.new_str) : 0,
      removed: typeof result.removedText === "string" ? countTextLines(result.removedText) : 0,
    };
  }
  if (call.name === "edit_file_ranges" && Array.isArray(args.edits)) {
    return {
      added: args.edits.reduce((total: number, edit: any) => total + (typeof edit?.new_str === "string" ? countTextLines(edit.new_str) : 0), 0),
      removed: Array.isArray(result.edited)
        ? result.edited.reduce((total: number, edit: any) => total + (typeof edit?.removedText === "string" ? countTextLines(edit.removedText) : 0), 0)
        : 0,
    };
  }
  if (call.name === "delete_file") {
    const deletedContent = typeof result.deletedContent === "string" ? result.deletedContent : "";
    return { added: 0, removed: countTextLines(deletedContent) };
  }
  return { added: 0, removed: 0 };
}

function buildWorkSummaryToolCall(toolCalls: AgentToolCallRecord[], startedAt: number) {
  const visibleToolCalls = toolCalls.filter((call) => call?.name && !call.name.startsWith("_"));
  const itemsReadLines = visibleToolCalls.reduce((total, call) => {
    if (call.name === "read_file") {
      const content = typeof call.result?.content === "string" ? call.result.content : "";
      return total + countTextLines(content);
    }
    if (call.name === "read_files") {
      const files: Array<{ lineCount?: unknown }> = Array.isArray(call.result?.files) ? call.result.files : [];
      return total + files.reduce((sum: number, file: { lineCount?: unknown }) => {
        return sum + Math.max(0, Math.round(Number(file.lineCount) || 0));
      }, 0);
    }
    if (call.name === "project_map") {
      return total + (Array.isArray(call.result?.files) ? call.result.files.length : 0);
    }
    return total;
  }, 0);
  const codeChanges = visibleToolCalls.reduce(
    (total, call) => {
      const change = getToolCodeChange(call);
      total.added += change.added;
      total.removed += change.removed;
      return total;
    },
    { added: 0, removed: 0 },
  );

  return {
    name: "_work_summary",
    summary: "Work summary",
    result: {
      durationMs: Math.max(0, Date.now() - startedAt),
      actionCount: visibleToolCalls.length,
      itemsReadLines,
      codeAddedLines: codeChanges.added,
      codeRemovedLines: codeChanges.removed,
    },
  };
}

function cleanUserGoal(content: string): string {
  return (content || "")
    .replace(/\s+/g, " ")
    .replace(/^(please\s+)?(create|build|make|develop|generate)\s+(a|an|the)?\s*/i, "")
    .trim()
    .replace(/[.?!]+$/g, "")
    .slice(0, 180) || "the requested app";
}

function getLatestSuccessfulPreview(toolCalls: AgentToolCallRecord[]) {
  for (let i = toolCalls.length - 1; i >= 0; i--) {
    const call = toolCalls[i];
    if (call?.name !== "verify_app") continue;
    const result = call.result || {};
    if (result.isRunning) {
      return {
        previewUrl: typeof result.previewUrl === "string" ? result.previewUrl : "",
        httpStatus: result.httpStatus,
        pageTitle: typeof result.pageTitle === "string" ? result.pageTitle : "",
      };
    }
  }
  return null;
}

function collectChangedFiles(toolCalls: AgentToolCallRecord[]): string[] {
  const paths: string[] = [];
  for (const call of toolCalls) {
    const args = call.arguments || {};
    if (["write_file", "edit_file", "edit_file_range", "delete_file"].includes(call.name || "") && typeof args.path === "string") {
      paths.push(args.path);
    } else if (call.name === "write_files" && Array.isArray(args.files)) {
      for (const file of args.files) {
        if (typeof file?.path === "string") paths.push(file.path);
      }
    } else if (call.name === "edit_files" && Array.isArray(args.edits)) {
      for (const edit of args.edits) {
        if (typeof edit?.path === "string") paths.push(edit.path);
      }
    } else if (call.name === "edit_file_ranges" && Array.isArray(args.edits)) {
      for (const edit of args.edits) {
        if (typeof edit?.path === "string") paths.push(edit.path);
      }
    }
  }
  return Array.from(new Set(paths));
}

function collectWrittenCode(toolCalls: AgentToolCallRecord[]): string {
  const chunks: string[] = [];
  for (const call of toolCalls) {
    const args = call.arguments || {};
    if (call.name === "write_file" && typeof args.content === "string") {
      chunks.push(args.content.slice(0, 25_000));
    } else if (call.name === "write_files" && Array.isArray(args.files)) {
      for (const file of args.files) {
        if (typeof file?.content === "string") chunks.push(file.content.slice(0, 16_000));
      }
    } else if (call.name === "edit_file" && typeof args.new_str === "string") {
      chunks.push(args.new_str.slice(0, 8_000));
    } else if (call.name === "edit_files" && Array.isArray(args.edits)) {
      for (const edit of args.edits) {
        if (typeof edit?.new_str === "string") chunks.push(edit.new_str.slice(0, 8_000));
      }
    } else if (call.name === "edit_file_range" && typeof args.new_str === "string") {
      chunks.push(args.new_str.slice(0, 8_000));
    } else if (call.name === "edit_file_ranges" && Array.isArray(args.edits)) {
      for (const edit of args.edits) {
        if (typeof edit?.new_str === "string") chunks.push(edit.new_str.slice(0, 8_000));
      }
    }
  }
  return chunks.join("\n").slice(0, 80_000);
}

function inferVisualDescription(userGoal: string, toolCalls: AgentToolCallRecord[]): string {
  const code = collectWrittenCode(toolCalls);
  const source = `${userGoal}\n${code}`;

  const colors: string[] = [];
  if (/slate|zinc|neutral|gray|black|dark|night|midnight/i.test(source)) colors.push("dark/neutral");
  if (/blue|sky|cyan|indigo/i.test(source)) colors.push("blue/cyan");
  if (/violet|purple|fuchsia|pink/i.test(source)) colors.push("purple/pink");
  if (/emerald|green|teal/i.test(source)) colors.push("green/teal");
  if (/amber|orange|yellow/i.test(source)) colors.push("warm accent");

  const layoutBits: string[] = [];
  if (/<header|<nav|\bnav\b|navbar/i.test(source)) layoutBits.push("a top header/navigation area");
  if (/hero|headline|<h1|landing/i.test(source)) layoutBits.push("a prominent hero/intro section");
  if (/grid|card|catalog|product|pricing/i.test(source)) layoutBits.push("card-based grids for content or products");
  if (/form|input|textarea|select|checkout|contact/i.test(source)) layoutBits.push("form/input areas where the app needs interaction");
  if (/footer/i.test(source)) layoutBits.push("a footer area");

  const palette = colors.length > 0
    ? `${Array.from(new Set(colors)).join(", ")} palette`
    : "polished, high-contrast palette";
  const layout = layoutBits.length > 0
    ? Array.from(new Set(layoutBits)).join(", ")
    : "clear sections, spacing, and call-to-action areas";
  const responsive = /\b(sm|md|lg|xl):|grid-cols-|flex-col|flex-row/i.test(code)
    ? "It includes responsive Tailwind classes so the layout adapts across mobile and desktop."
    : "It is structured to be readable on common screen sizes.";

  return `The UI uses a ${palette} with ${layout}. It relies on modern spacing, rounded sections/cards, readable typography, and button/hover styling. ${responsive}`;
}

function inferFeatureBullets(userGoal: string, toolCalls: AgentToolCallRecord[]): string[] {
  const code = collectWrittenCode(toolCalls);
  const source = `${userGoal}\n${code}`;
  const bullets: string[] = [];

  if (/e[-\s]?commerce|shop|store|product|catalog|cart|checkout|price/i.test(source)) {
    bullets.push("Product/catalog presentation with e-commerce-style pricing, product cards, and shopping calls to action.");
  }
  if (/electronics?|component|resistor|capacitor|arduino|sensor|microcontroller|module/i.test(source)) {
    bullets.push("Electronics-focused content for components, categories, specs, or buying paths.");
  }
  if (/search|filter|category|sort/i.test(source)) {
    bullets.push("Browsing controls such as search, filters, categories, or sorting where implemented in the UI.");
  }
  if (/cart|checkout|order|quantity|add to cart/i.test(source)) {
    bullets.push("Shopping interactions such as add-to-cart, cart/checkout-style areas, or order CTAs.");
  }
  if (/dashboard|stats|chart|analytics|metric/i.test(source)) {
    bullets.push("Dashboard/stat sections for quickly scanning key information.");
  }
  if (/form|input|contact|signup|login|auth|newsletter/i.test(source)) {
    bullets.push("Form-style inputs for the relevant user flow, such as contact, signup, login, or checkout details.");
  }
  if (/useState|onClick|onChange|button/i.test(source)) {
    bullets.push("Client-side React interactions for buttons, selections, or changing visible state.");
  }

  if (bullets.length === 0) {
    bullets.push("The main page structure and visible sections requested in your prompt.");
    bullets.push("Responsive styling and core client-side UI behavior for the preview.");
  }

  return Array.from(new Set(bullets)).slice(0, 5);
}

function finalResponseNeedsNewAppDetails(fullResponse: string): boolean {
  const tail = fullResponse.slice(-2500).toLowerCase();
  const hasPreview = /preview|https?:\/\//i.test(tail);
  const hasVisual = /visual|looks|layout|theme|palette|color|hero|header|cards?|responsive|spacing/i.test(tail);
  const hasFeatures = /features?|sections?|components?|interactions?|implemented|includes|built/i.test(tail);
  const hasLimitations = /not implemented|did not|didn't|limitation|skipped|missing|note|not add/i.test(tail);
  return !(hasPreview && hasVisual && hasFeatures && hasLimitations);
}

function buildRequiredNewAppCompletion(
  userRequest: string,
  toolCalls: AgentToolCallRecord[],
  fullResponse: string,
): string | null {
  const createdNewApp = toolCalls.some((call) => call.name === "create_boilerplate");
  const preview = getLatestSuccessfulPreview(toolCalls);
  if (!createdNewApp || !preview || !finalResponseNeedsNewAppDetails(fullResponse)) {
    return null;
  }

  const appGoal = cleanUserGoal(userRequest);
  const changedFiles = collectChangedFiles(toolCalls);
  const featureBullets = inferFeatureBullets(appGoal, toolCalls);
  const visualDescription = inferVisualDescription(appGoal, toolCalls);
  const fileSummary = changedFiles.length > 0
    ? `\n\nFiles I changed: ${changedFiles.slice(0, 8).join(", ")}${changedFiles.length > 8 ? `, and ${changedFiles.length - 8} more` : ""}.`
    : "";
  const previewLine = preview.previewUrl
    ? `Preview URL: ${preview.previewUrl}`
    : "Preview: open the Preview tab to view the running app.";

  return [
    "Here’s the plain-English app summary so you are not left with only a live preview:",
    "",
    `What I built: I created ${appGoal} and verified that it is running${preview.httpStatus ? ` with HTTP ${preview.httpStatus}` : ""}${preview.pageTitle ? ` (page title: ${preview.pageTitle})` : ""}.`,
    "",
    `How it looks: ${visualDescription}`,
    "",
    "Main sections and interactions:",
    ...featureBullets.map((bullet) => `- ${bullet}`),
    fileSummary,
    "",
    "Important note: I did not add real production services such as live payments, authentication, database persistence, shipping/tax APIs, or external secrets unless they were explicitly connected during this build. The current result is the verified preview version you can review and iterate on.",
    "",
    previewLine,
  ].filter((line) => line !== undefined).join("\n");
}

function clampTerminalDimension(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === "number" ? value : parseInt(String(value || ""), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

function rejectWebSocket(socket: Duplex, statusCode: number, message: string): void {
  const body = `${message}\n`;
  socket.write([
    `HTTP/1.1 ${statusCode} ${message}`,
    "Connection: close",
    "Content-Type: text/plain; charset=utf-8",
    `Content-Length: ${Buffer.byteLength(body)}`,
    "",
    body,
  ].join("\r\n"));
  socket.destroy();
}

function setupTerminalWebSocket(httpServer: Server): void {
  const terminalWss = new WebSocketServer({ noServer: true });

  httpServer.on("upgrade", async (req, socket, head) => {
    // Preview-domain upgrades belong to the sandbox WS proxy, and apps running
    // inside sandboxes must never reach the terminal endpoint.
    const upgradeHost = String(req.headers["x-forwarded-host"] || req.headers.host || "")
      .split(",")[0].trim().toLowerCase().replace(/:\d+$/, "");
    if (isSandboxPreviewHost(upgradeHost)) return;

    let url: URL;
    try {
      url = new URL(req.url || "", `http://${req.headers.host || "localhost"}`);
    } catch {
      return;
    }

    const match = url.pathname.match(/^\/api\/sandbox\/([^/]+)\/terminal$/);
    if (!match) return;

    const projectId = decodeURIComponent(match[1]);
    const tokenFromHeader = req.headers.authorization?.startsWith("Bearer ")
      ? req.headers.authorization.slice("Bearer ".length)
      : null;
    const token = url.searchParams.get("token") || tokenFromHeader;

    if (!token) {
      rejectWebSocket(socket, 401, "Unauthorized");
      return;
    }

    try {
      const secretKey = process.env.CLERK_SECRET_KEY;
      if (!secretKey) {
        console.error("Terminal websocket: CLERK_SECRET_KEY not configured");
        rejectWebSocket(socket, 500, "Server misconfigured");
        return;
      }
      const claims = await verifyToken(token, { secretKey });
      const clerkUserId = claims.sub;
      if (!clerkUserId) {
        rejectWebSocket(socket, 401, "Unauthorized");
        return;
      }

      const linked = await storage.getUserByClerkId(clerkUserId);
      let internalUserId = linked?.id;
      if (!internalUserId) {
        try {
          const clerkUser = await clerkClient.users.getUser(clerkUserId);
          const email =
            clerkUser.primaryEmailAddress?.emailAddress ??
            clerkUser.emailAddresses[0]?.emailAddress;
          if (!email) {
            rejectWebSocket(socket, 401, "Unauthorized");
            return;
          }
          const displayName =
            [clerkUser.firstName, clerkUser.lastName].filter(Boolean).join(" ") ||
            clerkUser.username ||
            email.split("@")[0];
          const upserted = await storage.upsertClerkUser({
            clerkId: clerkUserId,
            email,
            displayName,
            photoURL: clerkUser.imageUrl ?? null,
          });
          internalUserId = upserted.id;
        } catch (err) {
          console.error("Terminal websocket: failed to resolve user:", err);
          rejectWebSocket(socket, 401, "Unauthorized");
          return;
        }
      }

      const ownsProject = await checkProjectOwnership(projectId, internalUserId!);
      if (!ownsProject) {
        rejectWebSocket(socket, 403, "Forbidden");
        return;
      }

      terminalWss.handleUpgrade(req, socket, head, (ws) => {
        (req as any).terminalProjectId = projectId;
        terminalWss.emit("connection", ws, req);
      });
    } catch (error) {
      console.error("Terminal websocket authentication failed:", error);
      rejectWebSocket(socket, 401, "Unauthorized");
    }
  });

  terminalWss.on("connection", (ws: WebSocket, req) => {
    const projectId = (req as any).terminalProjectId as string;
    const url = new URL(req.url || "", `http://${req.headers.host || "localhost"}`);
    const initialCols = clampTerminalDimension(url.searchParams.get("cols"), 80, 20, 300);
    const initialRows = clampTerminalDimension(url.searchParams.get("rows"), 24, 5, 120);
    let ptyHandle: any | null = null;
    let closed = false;

    const sendJson = (payload: Record<string, unknown>) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(payload));
      }
    };

    const closePty = async () => {
      if (!ptyHandle) return;
      const pid = ptyHandle.pid;
      ptyHandle = null;
      try {
        const sandbox = await getOrCreateSandbox(projectId);
        await sandbox.pty.kill(pid).catch(() => false);
      } catch (error) {
        console.warn("Failed to close terminal PTY:", (error as Error)?.message || error);
      }
    };

    const startPty = async () => {
      try {
        sendJson({ type: "status", status: "starting", message: "Starting interactive shell..." });
        const sandbox = await getOrCreateSandbox(projectId);

        // If this endpoint had to create/reconnect the sandbox, keep the database
        // in sync so the UI header and preview links don't continue showing stale IDs.
        await storage.updateProject(projectId, {
          sandboxId: sandbox.sandboxId,
          sandboxUrl: `https://${sandbox.getHost(3000)}`,
        }).catch(() => undefined);

        ptyHandle = await sandbox.pty.create({
          cols: initialCols,
          rows: initialRows,
          cwd: "/home/user",
          timeoutMs: 20 * 60 * 60 * 1000,
          envs: {
            TERM: "xterm-256color",
            COLORTERM: "truecolor",
            LANG: "en_US.UTF-8",
            LC_ALL: "en_US.UTF-8",
            SHELL: "/bin/bash",
            HOME: "/home/user",
            EDITOR: "nano",
            VISUAL: "nano",
          },
          onData: (data) => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(Buffer.from(data));
            }
          },
        });

        sendJson({ type: "ready", pid: ptyHandle.pid, cols: initialCols, rows: initialRows });

        void ptyHandle.wait()
          .then((result: any) => {
            sendJson({ type: "exit", exitCode: result.exitCode, message: "Terminal session ended." });
          })
          .catch((error: any) => {
            if (!closed) {
              sendJson({ type: "exit", exitCode: 1, message: error?.message || "Terminal session ended." });
            }
          });
      } catch (error: any) {
        console.error("Failed to start terminal PTY:", error);
        sendJson({ type: "error", message: error?.message || "Failed to start terminal." });
        ws.close(1011, "Failed to start terminal");
      }
    };

    ws.on("message", async (raw) => {
      if (!ptyHandle) return;
      try {
        const message = JSON.parse(raw.toString());
        const sandbox = await getOrCreateSandbox(projectId);

        if (message.type === "input" && typeof message.data === "string") {
          await sandbox.pty.sendInput(ptyHandle.pid, Buffer.from(message.data, "utf8"));
        } else if (message.type === "resize") {
          const cols = clampTerminalDimension(message.cols, initialCols, 20, 300);
          const rows = clampTerminalDimension(message.rows, initialRows, 5, 120);
          await sandbox.pty.resize(ptyHandle.pid, { cols, rows });
        } else if (message.type === "kill") {
          await closePty();
          ws.close(1000, "Terminal session closed");
        }
      } catch (error: any) {
        sendJson({ type: "error", message: error?.message || "Terminal input failed." });
      }
    });

    ws.on("close", () => {
      closed = true;
      void closePty();
    });

    ws.on("error", (error) => {
      closed = true;
      console.warn("Terminal websocket error:", error.message);
      void closePty();
    });

    void startPty();
  });
}

async function getOrCreateSubscription(userId: string) {
  let sub = await storage.getActiveSubscription(userId);
  if (!sub) {
    const now = new Date();
    const nextMonth = new Date(now);
    nextMonth.setMonth(nextMonth.getMonth() + 1);
    sub = await storage.createSubscription({
      userId,
      plan: "free",
      status: "active",
      creditsTotal: PLAN_CONFIGS.free.credits,
      creditsUsed: 0,
      billingCycleStart: now,
      billingCycleEnd: nextMonth,
    });
  }
  if (new Date() > new Date(sub.billingCycleEnd)) {
    sub = await storage.resetSubscriptionCycle(sub.id, sub.plan as PlanType);
  }
  return sub;
}

// Estimate the credit cost (in micro-credits) of one agent run from the work
// it actually did: iterations, generated text volume, and tool executions.
function computeAiCostMicro(params: {
  mode: string;
  enableReasoning: boolean;
  iterations: number;
  outputChars: number;
  toolCalls: number;
}): number {
  const p = AI_USAGE_PRICING;
  // ~4 chars per token is a good enough estimate for billing purposes.
  const estKTokens = params.outputChars / 4 / 1000;
  let cost =
    p.baseMicro +
    Math.max(0, params.iterations - 1) * p.perIterationMicro +
    estKTokens * p.perKTokenMicro +
    params.toolCalls * p.perToolCallMicro;
  cost *= p.modeMultipliers[params.mode] ?? 1;
  if (params.enableReasoning) cost *= p.reasoningMultiplier;
  return Math.round(Math.min(Math.max(cost, p.minMicro), p.maxMicro));
}

// Charge an agent run against the wallet; never throws (billing must not
// break an already-delivered response).
async function chargeAiUsage(
  subscription: { id: string; userId: string },
  projectId: string,
  messageId: string,
  params: { mode: string; enableReasoning: boolean; iterations: number; outputChars: number; toolCalls: number },
): Promise<number> {
  try {
    const costMicro = computeAiCostMicro(params);
    await storage.spendCreditsMicro(subscription.id, subscription.userId, costMicro, "ai_message", {
      projectId,
      messageId,
      mode: params.mode,
      reasoning: params.enableReasoning,
      iterations: params.iterations,
      toolCalls: params.toolCalls,
      outputChars: params.outputChars,
    });
    return costMicro;
  } catch (err: any) {
    console.error("Failed to charge AI usage:", err?.message || err);
    return 0;
  }
}

export async function registerRoutes(app: Express): Promise<Server> {
  // Auth - Sync Firebase user with database (requires valid ID token)
  app.post("/api/auth/sync", requireAuth, async (req: Request, res) => {
    try {
      // requireAuth already resolved (and upserted, if needed) the user
      // from the current Clerk session; return the internal row so the
      // client can hydrate its store.
      const user = await storage.getUser(req.userId!);
      if (!user) return res.status(404).json({ error: "User not found" });
      res.json(user);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Generate a short app name from a user's idea description
  app.post("/api/generate-name", requireAuth, aiLimiter, async (req: Request, res) => {
    try {
      const { prompt } = req.body || {};
      if (!prompt || typeof prompt !== "string") {
        return res.status(400).json({ error: "prompt is required" });
      }
      let name = "";
      try {
        const result = await chatWithAI(
          [
            {
              role: "user",
              content: `Generate a short, catchy project name (2-4 words, Title Case, no quotes, no punctuation) for this app idea:\n\n"${prompt.slice(0, 500)}"\n\nReply with ONLY the name.`,
            },
          ],
          "You create concise app names and output only the requested name.",
          "low",
          0,
          "lite",
          true,
        );
        name = result.content.trim();
      } catch (e) {
        console.error("generate-name AI error:", e);
      }
      name = name.replace(/^["'`]+|["'`]+$/g, "").replace(/[\r\n].*$/s, "").trim();
      if (!name) {
        const words = prompt.trim().split(/\s+/).slice(0, 3).join(" ");
        name = words ? words.replace(/\b\w/g, (c) => c.toUpperCase()) : "New Project";
      }
      if (name.length > 60) name = name.slice(0, 60);
      res.json({ name });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Projects - CRUD
  app.get("/api/projects", requireAuth, async (req: Request, res) => {
    try {
      const projects = await storage.getProjectsByUserId(req.userId!);
      res.json(await Promise.all(projects.map((p) => presentProject(p))));
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/projects/:id", requireAuth, async (req: Request, res) => {
    try {
      const project = await storage.getProject(req.params.id);
      if (!project) {
        return res.status(404).json({ error: "Project not found" });
      }

      if (project.userId !== req.userId) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }

      res.json(await presentProject(project));
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/projects/:projectId/git", requireAuth, async (req: Request, res) => {
    try {
      const projectId = req.params.projectId;
      if (!(await checkProjectOwnership(projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }

      const project = await storage.getProject(projectId);
      const files = await storage.getFilesByProjectId(projectId);
      const messages = await storage.getMessagesByProjectId(projectId);
      const deployments = await storage.getDeploymentsByProjectId(projectId);
      const latestDeployment = deployments.find((row) =>
        row.providerAppId && !["DELETED", "DELETE_FAILED"].includes(String(row.status).toUpperCase()),
      ) ?? deployments[0];
      const uiState = await readProjectUiState(projectId);
      const selectedBranch = uiState.git?.branch || "main";
      const checkpoints = files
        .filter((file) => normalizeProjectPath(file.path).startsWith(".infonex/checkpoints/"))
        .map((file) => {
          let parsed: any = {};
          try {
            parsed = JSON.parse(file.content || "{}");
          } catch {
            parsed = {};
          }
          const id = String(parsed.id || normalizeProjectPath(file.path).split("/").pop()?.replace(/\.json$/i, "") || "");
          const snapshotFiles = Array.isArray(parsed.files) ? parsed.files : [];
          return {
            id,
            path: normalizeProjectPath(file.path),
            label: String(parsed.label || id || "Checkpoint"),
            reason: typeof parsed.reason === "string" ? parsed.reason : "",
            createdAt: parsed.createdAt || file.createdAt,
            files: snapshotFiles.length,
            bytes: Buffer.byteLength(file.content || "", "utf-8"),
          };
        })
        .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());

      const sourceFiles = files.filter((file) => !isInternalProjectFile(file.path));
      const latestSyncTime = latestDeployment?.updatedAt || latestDeployment?.createdAt || null;
      const hasChanges = latestSyncTime
        ? sourceFiles.some((file) => new Date(file.updatedAt || file.createdAt).getTime() > new Date(latestSyncTime).getTime())
        : sourceFiles.length > 0;
      const codeEvents = messages
        .flatMap((message) => {
          const calls = Array.isArray(message.toolCalls) ? message.toolCalls as any[] : [];
          const actions = Array.isArray(message.actions) ? message.actions as any[] : [];
          return [
            ...calls.map((call) => ({
              id: `${message.id}-${String(call?.name || "tool")}`,
              message: String(call?.summary || call?.name || "Agent code action").replace(/_/g, " "),
              author: "InfonexAgent",
              time: message.createdAt,
              isPulled: Boolean(latestDeployment?.commitSha),
              avatarType: "icon",
            })),
            ...actions.map((action, index) => ({
              id: `${message.id}-action-${index}`,
              message: String(action?.description || action?.title || "Agent action"),
              author: "InfonexAgent",
              time: message.createdAt,
              isPulled: Boolean(latestDeployment?.commitSha),
              avatarType: "icon",
            })),
          ];
        })
        .filter((event) => /(write|edit|create|rename|delete|checkpoint|restore|patch|file|deploy|database|schema|migration)/i.test(`${event.message}`))
        .slice(-12);
      const commits = [
        ...checkpoints.map((checkpoint) => ({
          id: `checkpoint-${checkpoint.id}`,
          message: checkpoint.label,
          author: "InfonexAgent",
          time: checkpoint.createdAt,
          isPulled: Boolean(latestDeployment?.commitSha),
          avatarType: "icon",
        })),
        ...codeEvents,
      ]
        .sort((a, b) => new Date(b.time || 0).getTime() - new Date(a.time || 0).getTime())
        .slice(0, 16);
      const behindCount = 0;
      const aheadCount = hasChanges ? Math.max(1, Math.min(99, codeEvents.length || checkpoints.length || 1)) : 0;
      const connection = uiState.github;
      const connected = Boolean(connection?.encryptedToken && connection.owner && connection.repo);
      const remoteBranch = connected && connection?.defaultBranch ? connection.defaultBranch : selectedBranch;
      res.json({
        selectedBranch,
        branches: [
          { name: connected && connection?.defaultBranch ? connection.defaultBranch : "main", current: true },
        ],
        remote: connected && connection
          ? {
              label: `${connection.owner}/${connection.repo}`,
              upstream: `origin/${remoteBranch}`,
              htmlUrl: connection.htmlUrl || `https://github.com/${connection.owner}/${connection.repo}`,
              private: Boolean(connection.private),
              connected: true,
              lastFetchedAt:
                uiState.git?.lastFetchedAt || latestSyncTime || project?.updatedAt || project?.createdAt || null,
            }
          : {
              label: "Not connected",
              upstream: `origin/${selectedBranch}`,
              connected: false,
              private: false,
              lastFetchedAt: null,
            },
        connection: connected && connection
          ? {
              connected: true,
              username: connection.username,
              avatarUrl: connection.avatarUrl,
              owner: connection.owner,
              repo: connection.repo,
              defaultBranch: connection.defaultBranch,
              htmlUrl: connection.htmlUrl,
              tokenLast4: connection.tokenLast4,
              connectedAt: connection.connectedAt,
            }
          : { connected: false },
        sync: {
          ahead: aheadCount,
          behind: behindCount,
          hasChanges,
          lastAction: uiState.git?.lastAction || null,
          lastPulledAt: uiState.git?.lastPulledAt || null,
          lastPushedAt: uiState.git?.lastPushedAt || latestDeployment?.lastSyncedAt || latestSyncTime || null,
          lastSyncedAt: uiState.git?.lastSyncedAt || latestDeployment?.lastSyncedAt || latestSyncTime || null,
        },
        commits,
        checkpoints,
        sourceFileCount: sourceFiles.length,
        totalBytes: sourceFiles.reduce((sum, file) => sum + (file.size || Buffer.byteLength(file.content || "", "utf-8")), 0),
      });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/projects/:projectId/git/action", requireAuth, async (req: Request, res) => {
    try {
      const projectId = req.params.projectId;
      if (!(await checkProjectOwnership(projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }

      const action = typeof req.body?.action === "string" ? req.body.action : "fetch";
      const branch = typeof req.body?.branch === "string" && req.body.branch.trim()
        ? req.body.branch.trim().slice(0, 80)
        : "main";
      if (!["fetch", "refresh", "pull", "push", "sync"].includes(action)) {
        return res.status(400).json({ error: "Unsupported Git action" });
      }

      const now = new Date().toISOString();
      const gitPatch: NonNullable<ProjectUiState["git"]> = {
        branch,
        lastAction: action,
        lastFetchedAt: now,
      };
      if (action === "pull" || action === "sync") gitPatch.lastPulledAt = now;
      if (action === "push" || action === "sync") {
        gitPatch.lastPushedAt = now;
        gitPatch.lastSyncedAt = now;
        await createProjectCheckpoint(projectId, action === "sync" ? "Synced changes" : "Pushed changes", `Saved from Git ${action}`);
      }
      await writeProjectUiState(projectId, { git: gitPatch });

      res.json({
        success: true,
        action,
        branch,
        message:
          action === "pull"
            ? "Project is up to date."
            : action === "push"
              ? "Project changes were checkpointed."
              : action === "sync"
                ? "Project changes were synced into a checkpoint."
                : "Git status refreshed.",
      });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/projects/:projectId/git/connection", requireAuth, async (req: Request, res) => {
    try {
      const projectId = req.params.projectId;
      if (!(await checkProjectOwnership(projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }
      const uiState = await readProjectUiState(projectId);
      const connection = uiState.github;
      if (!connection?.encryptedToken) {
        return res.json({ connected: false });
      }
      res.json({
        connected: true,
        username: connection.username,
        avatarUrl: connection.avatarUrl,
        owner: connection.owner,
        repo: connection.repo,
        defaultBranch: connection.defaultBranch,
        private: connection.private,
        htmlUrl: connection.htmlUrl,
        tokenLast4: connection.tokenLast4,
        connectedAt: connection.connectedAt,
      });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.put("/api/projects/:projectId/git/connection", requireAuth, async (req: Request, res) => {
    try {
      const projectId = req.params.projectId;
      if (!(await checkProjectOwnership(projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }
      const {
        encryptUserToken,
        tokenLast4,
        verifyGithubToken,
        ensureRepositoryExists,
        normalizeOwnerRepo,
      } = await import("./lib/userGithubConnection");
      const token = typeof req.body?.token === "string" ? req.body.token.trim() : "";
      if (!token) return res.status(400).json({ error: "GitHub personal access token is required" });
      const rawOwner = typeof req.body?.owner === "string" ? req.body.owner : "";
      const rawRepo = typeof req.body?.repo === "string" ? req.body.repo : "";
      const rawFullName = typeof req.body?.fullName === "string" ? req.body.fullName : "";
      const createIfMissing = req.body?.createIfMissing === true;
      const makePrivate = req.body?.private !== false;
      const { owner, repo } = normalizeOwnerRepo({
        owner: rawOwner,
        repo: rawRepo,
        fullName: rawFullName,
      });
      const { username, avatarUrl } = await verifyGithubToken(token);
      const repoInfo = await ensureRepositoryExists(token, owner, repo, {
        createIfMissing,
        private: makePrivate,
      });
      const record: UserGithubConnectionRecord = {
        encryptedToken: encryptUserToken(token),
        tokenLast4: tokenLast4(token),
        username,
        avatarUrl,
        owner: repoInfo.owner,
        repo: repoInfo.repo,
        defaultBranch: repoInfo.defaultBranch,
        private: repoInfo.private,
        htmlUrl: repoInfo.htmlUrl,
        connectedAt: new Date().toISOString(),
      };
      await writeProjectUiState(projectId, { github: record });
      res.json({
        connected: true,
        username,
        avatarUrl,
        owner: record.owner,
        repo: record.repo,
        defaultBranch: record.defaultBranch,
        private: record.private,
        htmlUrl: record.htmlUrl,
        tokenLast4: record.tokenLast4,
        connectedAt: record.connectedAt,
        created: repoInfo.created,
      });
    } catch (error: any) {
      logSafeError("git/connect", error);
      res.status(400).json({ error: sanitizeError(error, "Could not save GitHub connection") });
    }
  });

  app.delete("/api/projects/:projectId/git/connection", requireAuth, async (req: Request, res) => {
    try {
      const projectId = req.params.projectId;
      if (!(await checkProjectOwnership(projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }
      await writeProjectUiState(projectId, { github: null });
      res.json({ connected: false });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/projects/:projectId/git/connection/push", requireAuth, async (req: Request, res) => {
    try {
      const projectId = req.params.projectId;
      if (!(await checkProjectOwnership(projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }
      const uiState = await readProjectUiState(projectId);
      const connection = uiState.github;
      if (!connection?.encryptedToken) {
        return res.status(400).json({ error: "Connect a GitHub account before pushing" });
      }
      const { decryptUserToken, pushFilesToUserRepo } = await import("./lib/userGithubConnection");
      const token = decryptUserToken(connection.encryptedToken);
      const files = await storage.getFilesByProjectId(projectId);
      const pushable = files
        .filter((file) => !isInternalProjectFile(file.path))
        .map((file) => ({ path: normalizeProjectPath(file.path), content: file.content || "", mimeType: file.mimeType }));
      const commitMessage =
        typeof req.body?.commitMessage === "string" && req.body.commitMessage.trim()
          ? req.body.commitMessage.trim().slice(0, 500)
          : `Update from InfonexAgent ${new Date().toISOString().slice(0, 19)}`;
      const branch = connection.defaultBranch || "main";
      const result = await pushFilesToUserRepo({
        token,
        owner: connection.owner,
        repo: connection.repo,
        branch,
        files: pushable,
        commitMessage,
      });
      const now = new Date().toISOString();
      await writeProjectUiState(projectId, {
        git: { lastPushedAt: now, lastSyncedAt: now, lastAction: "push" },
      });
      res.json({
        success: true,
        commitSha: result.commitSha,
        branch: result.branch,
        pushedFiles: result.pushedFiles,
        htmlUrl: result.htmlUrl,
        message: `Pushed ${result.pushedFiles} files to ${connection.owner}/${connection.repo}`,
      });
    } catch (error: any) {
      logSafeError("git/push", error);
      res.status(400).json({ error: sanitizeError(error, "Could not push to GitHub") });
    }
  });

  app.get("/api/projects/:projectId/git/connection/commits", requireAuth, async (req: Request, res) => {
    try {
      const projectId = req.params.projectId;
      if (!(await checkProjectOwnership(projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }
      const uiState = await readProjectUiState(projectId);
      const connection = uiState.github;
      if (!connection?.encryptedToken) return res.json({ commits: [] });
      const { decryptUserToken, listRepoCommits } = await import("./lib/userGithubConnection");
      const token = decryptUserToken(connection.encryptedToken);
      const commits = await listRepoCommits({
        token,
        owner: connection.owner,
        repo: connection.repo,
        branch: connection.defaultBranch,
        limit: 12,
      });
      res.json({ commits });
    } catch (error: any) {
      logSafeError("git/commits", error);
      res.status(400).json({ error: sanitizeError(error, "Could not load commits") });
    }
  });

  app.post("/api/projects/:projectId/git/checkpoints", requireAuth, async (req: Request, res) => {
    try {
      const projectId = req.params.projectId;
      if (!(await checkProjectOwnership(projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }
      const label = typeof req.body?.label === "string" && req.body.label.trim()
        ? req.body.label.trim().slice(0, 120)
        : "Manual checkpoint";
      const reason = typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 500) : "Created from Git tab";
      const checkpoint = await createProjectCheckpoint(projectId, label, reason);
      res.status(201).json(checkpoint);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/projects/:projectId/git/restore", requireAuth, async (req: Request, res) => {
    try {
      const projectId = req.params.projectId;
      if (!(await checkProjectOwnership(projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }
      const checkpointId = typeof req.body?.checkpointId === "string" ? req.body.checkpointId.trim() : "";
      if (!checkpointId) return res.status(400).json({ error: "checkpointId is required" });
      const restored = await restoreProjectCheckpoint(projectId, checkpointId, Boolean(req.body?.clean));
      res.json(restored);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/projects/:projectId/secrets", requireAuth, async (req: Request, res) => {
    try {
      const projectId = req.params.projectId;
      if (!(await checkProjectOwnership(projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }

      const key = typeof req.body?.key === "string" ? req.body.key.trim().toUpperCase() : "";
      const value = typeof req.body?.value === "string" ? req.body.value : "";
      if (!/^[A-Z_][A-Z0-9_]*$/.test(key)) {
        return res.status(400).json({ error: "Secret key must use letters, numbers, and underscores" });
      }
      if (!value) return res.status(400).json({ error: "Secret value is required" });
      if (value.length > 20_000) return res.status(400).json({ error: "Secret value is too large" });

      const envFile = await storage.getFileByPath(projectId, ".env");
      const merged = mergeEnv(envFile?.content || "", { [key]: value });
      const size = Buffer.byteLength(merged, "utf-8");
      if (envFile) {
        await storage.updateFile(envFile.id, { content: merged, size });
      } else {
        await storage.createFile({ projectId, path: ".env", content: merged, size });
      }
      try {
        await writeFileToSandbox(projectId, ".env", merged);
      } catch (err: any) {
        console.warn("write .env to sandbox failed:", err?.message || err);
      }
      res.json({ success: true, key, valueStored: true });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.delete("/api/projects/:projectId/secrets/:key", requireAuth, async (req: Request, res) => {
    try {
      const projectId = req.params.projectId;
      if (!(await checkProjectOwnership(projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }

      const key = typeof req.params.key === "string" ? req.params.key.trim().toUpperCase() : "";
      if (!/^[A-Z_][A-Z0-9_]*$/.test(key)) {
        return res.status(400).json({ error: "Invalid secret key" });
      }

      const envFile = await storage.getFileByPath(projectId, ".env");
      if (!envFile) return res.status(404).json({ error: "No .env file found" });

      const { content, removed } = removeEnvKey(envFile.content || "", key);
      if (!removed) return res.status(404).json({ error: "Secret key not found" });

      const size = Buffer.byteLength(content, "utf-8");
      await storage.updateFile(envFile.id, { content, size });
      try {
        await writeFileToSandbox(projectId, ".env", content);
      } catch (err: any) {
        console.warn("write .env to sandbox failed:", err?.message || err);
      }
      res.json({ success: true, key, removed: true });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  function sanitizeDatabaseError(error: unknown, databaseUrl: string): string {
    const raw = error instanceof Error ? error.message : String(error || "Database check failed");
    return raw
      .replace(databaseUrl, "[redacted DATABASE_URL]")
      .replace(/:\/\/([^:\s]+):([^@\s]+)@/g, "://$1:[redacted]@")
      .slice(0, 500);
  }

  async function checkProjectDatabaseFromServer(projectId: string) {
    const envFile = await storage.getFileByPath(projectId, ".env");
    const env = parseEnv(envFile?.content || "");
    const databaseUrl = env.DATABASE_URL || "";
    if (!databaseUrl) {
      return {
        summary: "Database is not configured",
        result: {
          available: false,
          configured: false,
          error: "DATABASE_URL is not set in the project .env.",
        },
      };
    }

    let parsed: URL;
    try {
      parsed = new URL(databaseUrl);
    } catch {
      return {
        summary: "Database URL is invalid",
        result: {
          available: false,
          configured: true,
          error: "DATABASE_URL is not a valid PostgreSQL connection string.",
        },
      };
    }

    const host = parsed.hostname;
    const port = parsed.port || "5432";
    const database = decodeURIComponent(parsed.pathname.replace(/^\//, "")) || "unknown";
    const sslMode = parsed.searchParams.get("sslmode");
    const localHost = /^(localhost|127\.0\.0\.1|::1)$/i.test(host);

    try {
      const { Client } = nodeRequire("pg") as any;
      const client = new Client({
        connectionString: databaseUrl,
        connectionTimeoutMillis: 10_000,
        query_timeout: 10_000,
        statement_timeout: 10_000,
        ssl: sslMode === "disable" || localHost ? undefined : { rejectUnauthorized: false },
      });

      try {
        await client.connect();
        const result = await client.query(
          "select current_database() as database, current_user as \"user\", now() as checked_at, version() as version",
        );
        const row = result.rows?.[0] || {};
        return {
          summary: "Database is accessible from the main server",
          result: {
            available: true,
            configured: true,
            host,
            port,
            database: row.database || database,
            user: row.user || parsed.username || "unknown",
            checkedAt: row.checked_at || new Date().toISOString(),
            ssl: sslMode || (localHost ? "disabled" : "enabled"),
            version: typeof row.version === "string" ? row.version.split(",")[0] : "PostgreSQL",
          },
        };
      } finally {
        await client.end().catch(() => null);
      }
    } catch (error) {
      return {
        summary: "Database is configured but not reachable from the main server",
        result: {
          available: false,
          configured: true,
          host,
          port,
          database,
          error: sanitizeDatabaseError(error, databaseUrl),
        },
      };
    }
  }

  app.get("/api/projects/:projectId/database/status", requireAuth, async (req: Request, res) => {
    try {
      const projectId = req.params.projectId;
      if (!(await checkProjectOwnership(projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }
      const status = await checkProjectDatabaseFromServer(projectId);
      res.json(status);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.patch("/api/projects/:id", requireAuth, async (req: Request, res) => {
    try {
      const project = await storage.getProject(req.params.id);
      if (!project) {
        return res.status(404).json({ error: "Project not found" });
      }

      if (project.userId !== req.userId) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }

      const body = req.body && typeof req.body === "object" ? req.body : {};
      const patch: {
        name?: string;
        description?: string | null;
        workflowCommand?: string | null;
      } = {};

      if (Object.prototype.hasOwnProperty.call(body, "name")) {
        if (typeof body.name !== "string") {
          return res.status(400).json({ error: "Project name must be a string" });
        }
        const name = body.name.trim();
        if (!name) return res.status(400).json({ error: "Project name is required" });
        if (name.length > 80) return res.status(400).json({ error: "Project name must be 80 characters or less" });
        patch.name = name;
      }

      if (Object.prototype.hasOwnProperty.call(body, "description")) {
        if (body.description !== null && typeof body.description !== "string") {
          return res.status(400).json({ error: "Description must be a string" });
        }
        const description = typeof body.description === "string" ? body.description.trim() : "";
        patch.description = description || null;
      }

      if (Object.prototype.hasOwnProperty.call(body, "workflowCommand")) {
        if (body.workflowCommand !== null && typeof body.workflowCommand !== "string") {
          return res.status(400).json({ error: "Workflow command must be a string" });
        }
        const workflowCommand = typeof body.workflowCommand === "string" ? body.workflowCommand.trim() : "";
        if (workflowCommand.length > 500) {
          return res.status(400).json({ error: "Workflow command must be 500 characters or less" });
        }
        patch.workflowCommand = workflowCommand || null;
      }

      if (Object.keys(patch).length === 0) {
        return res.json(await presentProject(project));
      }

      const updated = await storage.updateProject(project.id, patch);
      res.json(await presentProject(updated));
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/projects", requireAuth, async (req: Request, res) => {
    try {
      const subscription = await getOrCreateSubscription(req.userId!);
      const planConfig = PLAN_CONFIGS[subscription.plan as PlanType];
      if (planConfig.maxProjects !== -1) {
        const projectCount = await storage.getUserProjectCount(req.userId!);
        if (projectCount >= planConfig.maxProjects) {
          return res.status(403).json({
            error: "PROJECT_LIMIT_REACHED",
            message: `Your ${planConfig.name} plan allows ${planConfig.maxProjects} projects. Upgrade for more.`,
          });
        }
      }

      const validated = insertProjectSchema.parse({ ...req.body, userId: req.userId });
      // projectType is free text in the DB — constrain to known values here.
      if (validated.projectType && !["web", "mobile"].includes(validated.projectType)) {
        return res.status(400).json({ error: "projectType must be 'web' or 'mobile'" });
      }
      // Mobile (Expo) projects serve their web preview via Metro on port 3000,
      // matching the E2B sandboxUrl. npm install first so a fresh/recreated
      // sandbox self-heals before starting.
      if (validated.projectType === "mobile" && !validated.workflowCommand) {
        validated.workflowCommand =
          "npm install && NODE_OPTIONS=--max-old-space-size=1536 CI=1 npx expo start --web --port 3000 --offline";
      }
      const project = await storage.createProject(validated);
      if (sandboxPreviewEnabled()) {
        await ensureSandboxSubdomain(project).catch((err) =>
          console.error("Failed to allocate sandbox subdomain:", err)
        );
      }

      // Create E2B sandbox for the project
      try {
        const sandboxInfo = await createSandbox(project.id);
        await storage.updateProject(project.id, {
          sandboxId: sandboxInfo.sandboxId,
          sandboxUrl: sandboxInfo.url,
        });

        const updatedProject = await storage.getProject(project.id);
        res.json(updatedProject ? await presentProject(updatedProject) : updatedProject);
      } catch (error: any) {
        console.error('Failed to create sandbox:', error);
        res.json(await presentProject(project));
      }
    } catch (error: any) {
      res.status(400).json({ error: error.message });
    }
  });

  app.delete("/api/projects/:id", requireAuth, async (req: Request, res) => {
    try {
      if (!(await checkProjectOwnership(req.params.id, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }

      const deployments = await storage.getDeploymentsByProjectId(req.params.id);
      const deletedProviderAppIds = new Set<string>();
      const deleteErrors: string[] = [];
      for (const deployment of deployments) {
        if (!deployment.providerAppId || deployment.provider !== "digitalocean") continue;
        try {
          if (!deletedProviderAppIds.has(deployment.providerAppId)) {
            const { deleteDigitalOceanApp } = await import("./lib/digitalOceanDeploy");
            await deleteDigitalOceanApp(deployment.providerAppId);
            deletedProviderAppIds.add(deployment.providerAppId);
          }
          await storage.updateDeployment(deployment.id, {
            status: "DELETED",
            providerAppId: null,
            liveUrl: null,
            customDomain: null,
            userCustomDomain: null,
            userCustomDomainStatus: null,
            userCustomDomainTarget: null,
            userCustomDomainVerifiedAt: null,
            userCustomDomainError: null,
            errorMessage: null,
          });
        } catch (err: any) {
          const message = err?.message || "Unknown DigitalOcean delete error";
          deleteErrors.push(message);
          await storage.updateDeployment(deployment.id, {
            status: "DELETE_FAILED",
            errorMessage: message.slice(0, 500),
          }).catch(() => {});
        }
      }
      if (deleteErrors.length > 0) {
        return res.status(502).json({
          error: "Production deployment could not be deleted. Project was not deleted.",
          details: deleteErrors.slice(0, 3),
        });
      }

      // Close E2B sandbox
      await closeSandbox(req.params.id);

      // Delete project and files from database
      await storage.deleteProject(req.params.id);
      res.json({ success: true });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/projects/:id/boilerplate", requireAuth, async (req: Request, res) => {
    try {
      if (!(await checkProjectOwnership(req.params.id, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }

      const { type } = req.body;

      if (!['react-vite', 'expo', 'node-express', 'nextjs', 'fastapi', 'django', 'svelte', 'stripe-payment', 'openai-chat', 'auth-system', 'real-time-app', 'email-service', 'database-orm'].includes(type)) {
        return res.status(400).json({ error: "Invalid boilerplate type" });
      }

      const { createBoilerplateProject } = await import('./lib/boilerplate');
      await createBoilerplateProject(req.params.id, type);
      if (type === 'expo') {
        // Expo implies a mobile project: phone-frame preview, Metro web
        // workflow on port 3000, and the Build APK button all key off it.
        await storage.updateProject(req.params.id, {
          projectType: 'mobile',
          workflowCommand: 'npm install && NODE_OPTIONS=--max-old-space-size=1536 CI=1 npx expo start --web --port 3000 --offline',
        });
      }

      res.json({ success: true, message: `${type} boilerplate created successfully` });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Files - CRUD
  app.get("/api/files/:projectId", requireAuth, async (req: Request, res) => {
    try {
      if (!(await checkProjectOwnership(req.params.projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }

      const files = await storage.getFilesByProjectId(req.params.projectId);
      res.json(files);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/files/:projectId/download", requireAuth, async (req: Request, res) => {
    try {
      if (!(await checkProjectOwnership(req.params.projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }

      const files = await storage.getFilesByProjectId(req.params.projectId);
      const project = await storage.getProject(req.params.projectId);

      const fileContents: Record<string, string> = {};
      for (const file of files) {
        fileContents[file.path] = file.content || '';
      }

      const downloadData = {
        projectName: project?.name || 'project',
        files: fileContents,
        filesCount: files.length,
        exportedAt: new Date().toISOString(),
      };

      res.json(downloadData);
    } catch (error: any) {
      console.error('Download error:', error);
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/files/:projectId/:fileId", requireAuth, async (req: Request, res) => {
    try {
      if (!(await checkProjectOwnership(req.params.projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }

      const file = await storage.getFile(req.params.fileId);
      if (!file) {
        return res.status(404).json({ error: "File not found" });
      }

      res.json(file);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/files", requireAuth, async (req: Request, res) => {
    try {
      const { projectId, path, content } = req.body;

      if (!(await checkProjectOwnership(projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }

      // Write to E2B sandbox
      try {
        await writeFileToSandbox(projectId, path, content);
      } catch (error) {
        console.error('Failed to write to sandbox:', error);
      }

      // Check if file already exists
      const existingFile = await storage.getFileByPath(projectId, path);

      if (existingFile) {
        const updated = await storage.updateFile(existingFile.id, {
          content,
          size: Buffer.byteLength(content, 'utf-8'),
        });
        res.json(updated);
      } else {
        const file = await storage.createFile({
          projectId,
          path,
          content,
          size: Buffer.byteLength(content, 'utf-8'),
        });
        res.json(file);
      }
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.delete("/api/files/:fileId", requireAuth, async (req: Request, res) => {
    try {
      const file = await storage.getFile(req.params.fileId);
      if (!file) {
        return res.status(404).json({ error: "File not found" });
      }

      if (!(await checkProjectOwnership(file.projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }

      // Delete from E2B sandbox
      const sandboxDeletion = await deleteFileFromSandbox(file.projectId, file.path);

      // Delete from database
      await storage.deleteFile(req.params.fileId);

      res.json({
        success: true,
        deleted: {
          sandbox: sandboxDeletion.success,
          database: true
        },
        sandboxError: sandboxDeletion.error
      });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Update file content (for manual editing)
  app.patch("/api/files/:fileId/content", requireAuth, async (req: Request, res) => {
    try {
      const file = await storage.getFile(req.params.fileId);
      if (!file) {
        return res.status(404).json({ error: "File not found" });
      }

      if (!(await checkProjectOwnership(file.projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }

      const { content } = req.body;
      if (typeof content !== 'string') {
        return res.status(400).json({ error: "Content must be a string" });
      }

      // Write to E2B sandbox
      try {
        await writeFileToSandbox(file.projectId, file.path, content);
      } catch (error) {
        console.error('Failed to write to sandbox:', error);
      }

      // Update file in database
      const updated = await storage.updateFile(file.id, {
        content,
        size: Buffer.byteLength(content, 'utf-8'),
      });

      res.json({ success: true, file: updated });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Rename file (update path)
  app.patch("/api/files/:fileId/rename", requireAuth, async (req: Request, res) => {
    try {
      const file = await storage.getFile(req.params.fileId);
      if (!file) {
        return res.status(404).json({ error: "File not found" });
      }

      if (!(await checkProjectOwnership(file.projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }

      const { newPath } = req.body;
      if (typeof newPath !== 'string' || !newPath.trim()) {
        return res.status(400).json({ error: "New path must be a non-empty string" });
      }

      // Check if file already exists at new path
      const existingFile = await storage.getFileByPath(file.projectId, newPath);
      if (existingFile) {
        return res.status(409).json({ error: "A file already exists at this path" });
      }

      // Delete old file from E2B sandbox
      await deleteFileFromSandbox(file.projectId, file.path);

      // Write new file to E2B sandbox
      try {
        await writeFileToSandbox(file.projectId, newPath, file.content || '');
      } catch (error) {
        console.error('Failed to write to sandbox:', error);
      }

      // Update file path in database
      const updated = await storage.updateFile(file.id, {
        path: newPath,
      });

      res.json({ success: true, file: updated });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // E2B Sandbox operations
  app.post("/api/sandbox/:projectId/execute", requireAuth, async (req: Request, res) => {
    try {
      if (!(await checkProjectOwnership(req.params.projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }

      const { code, language } = req.body;
      const result = await executeCode(req.params.projectId, code, language);
      res.json(result);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/sandbox/:projectId/shell", requireAuth, async (req: Request, res) => {
    try {
      if (!(await checkProjectOwnership(req.params.projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }

      const { command } = req.body;
      const result = await executeShellCommand(req.params.projectId, command);
      res.json(result);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/sandbox/:projectId/url", requireAuth, async (req: Request, res) => {
    try {
      if (!(await checkProjectOwnership(req.params.projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }

      const project = await storage.getProject(req.params.projectId);

      if (project?.sandboxUrl && project?.sandboxId) {
        const publicUrl = await getPublicPreviewUrl(project);
        res.json({ url: publicUrl || project.sandboxUrl, rawUrl: project.sandboxUrl });
      } else {
        const sandboxInfo = await createSandbox(req.params.projectId);
        await storage.updateProject(req.params.projectId, {
          sandboxId: sandboxInfo.sandboxId,
          sandboxUrl: sandboxInfo.url,
        });
        const fresh = await storage.getProject(req.params.projectId);
        const publicUrl = fresh ? await getPublicPreviewUrl(fresh) : null;
        res.json({ url: publicUrl || sandboxInfo.url, rawUrl: sandboxInfo.url });
      }
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/sandbox/:projectId/recreate", requireAuth, async (req: Request, res) => {
    try {
      if (!(await checkProjectOwnership(req.params.projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }

      const { recreateAndRestoreSandbox } = await import("./lib/sandboxLifecycle");
      const { sandboxInfo, filesSynced, workflowCommand } =
        await recreateAndRestoreSandbox(req.params.projectId);

      const project = await storage.getProject(req.params.projectId);
      const publicUrl = project ? await getPublicPreviewUrl(project) : null;

      res.json({
        url: publicUrl || sandboxInfo.url,
        rawUrl: sandboxInfo.url,
        sandboxId: sandboxInfo.sandboxId,
        workflowCommand,
        filesSynced
      });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/sandbox/:projectId/validate", requireAuth, async (req: Request, res) => {
    try {
      if (!(await checkProjectOwnership(req.params.projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }

      const { validateSandbox } = await import("./lib/e2b");
      const isValid = await validateSandbox(req.params.projectId);

      res.json({ isValid, autoHeals: sandboxPreviewEnabled() });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/sandbox/:projectId/run-workflow", requireAuth, async (req: Request, res) => {
    try {
      if (!(await checkProjectOwnership(req.params.projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }

      const project = await storage.getProject(req.params.projectId);

      if (!project?.workflowCommand) {
        return res.status(400).json({ error: "No workflow command configured" });
      }

      // Run the workflow command in the background (output → /tmp/devserver.log)
      startWorkflowCommand(req.params.projectId, project.workflowCommand).catch(err =>
        console.error('Background workflow command error:', err)
      );

      res.json({
        success: true,
        command: project.workflowCommand
      });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Deployments
  const DEPLOY_BOILERPLATES = [
    "react-vite", "node-express", "nextjs", "fastapi", "django", "svelte",
    "stripe-payment", "openai-chat", "auth-system", "real-time-app",
    "email-service", "database-orm",
  ] as const;
  type DeployBoilerplate = typeof DEPLOY_BOILERPLATES[number];
  type DeployProjectFile = { path: string; content: string };
  const DEPLOY_BOILERPLATE_SET = new Set<string>(DEPLOY_BOILERPLATES);
  const DEPLOY_TERMINAL_STATUSES = new Set(["ACTIVE", "ERROR", "CANCELED", "DELETED", "DELETE_FAILED"]);
  const DEPLOYMENT_APPS_BASE_DOMAIN = normalizeDeploymentBaseDomain(process.env.DEPLOYMENT_APPS_BASE_DOMAIN);
  const USER_CUSTOM_DOMAIN_STATUS = {
    pending: "DNS_PENDING",
    verified: "VERIFIED",
  } as const;

  function toDeploymentResponse(row: any): any {
    if (!row) return row;
    const { repoUrl, repoOwner, repoName, commitSha, ...safe } = row;
    return safe;
  }

  async function withDeploymentDomainLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const client = await pool.connect();
    try {
      await client.query("select pg_advisory_lock(hashtextextended($1, 0))", [key]);
      return await fn();
    } finally {
      try {
        await client.query("select pg_advisory_unlock(hashtextextended($1, 0))", [key]);
      } finally {
        client.release();
      }
    }
  }

  function readJsonFile(files: DeployProjectFile[], targetPath: string): any | null {
    const file = files.find((f) => f.path === targetPath);
    if (!file?.content) return null;
    try {
      return JSON.parse(file.content);
    } catch {
      return null;
    }
  }

  function packageHas(pkg: any, name: string): boolean {
    return Boolean(pkg?.dependencies?.[name] || pkg?.devDependencies?.[name]);
  }

  function inferDeployBoilerplate(files: DeployProjectFile[]): DeployBoilerplate {
    const paths = new Set(files.map((f) => f.path));
    const pkg = readJsonFile(files, "package.json");

    if (paths.has("manage.py")) return "django";
    if (paths.has("app/main.py") || paths.has("requirements.txt")) return "fastapi";
    if (paths.has("prisma/schema.prisma")) return "database-orm";
    if (paths.has("backend/server.ts") && paths.has("frontend/src/hooks/useAuth.ts")) return "auth-system";
    if (packageHas(pkg, "next")) return "nextjs";
    if (packageHas(pkg, "svelte") || paths.has("src/App.svelte")) return "svelte";
    if (packageHas(pkg, "socket.io")) return "real-time-app";
    if (packageHas(pkg, "nodemailer")) return "email-service";
    if (packageHas(pkg, "@stripe/react-stripe-js") || packageHas(pkg, "@stripe/stripe-js")) return "stripe-payment";
    if (packageHas(pkg, "openai")) return "openai-chat";
    if (packageHas(pkg, "express") && paths.has("src/index.ts")) return "node-express";
    return "react-vite";
  }

  function resolveDeployBoilerplate(input: unknown, files: DeployProjectFile[]): DeployBoilerplate {
    const value = typeof input === "string" ? input : "auto";
    if (value === "auto" || value.trim() === "") return inferDeployBoilerplate(files);
    if (!DEPLOY_BOILERPLATE_SET.has(value)) {
      throw new Error(`Unsupported boilerplate: ${value}`);
    }
    return value as DeployBoilerplate;
  }

  function isRuntimeEnvFile(filePath: string): boolean {
    const normalized = filePath.replace(/\\/g, "/").split("/").pop() || "";
    if (normalized === ".env") return true;
    if (!normalized.startsWith(".env.")) return false;
    return ![".env.example", ".env.sample", ".env.template"].includes(normalized);
  }

  function collectProjectEnvVars(files: DeployProjectFile[]): Record<string, string> {
    const envVars: Record<string, string> = {};
    const envFiles = files
      .filter((file) => isRuntimeEnvFile(file.path))
      .sort((a, b) => a.path.localeCompare(b.path));
    for (const file of envFiles) {
      Object.assign(envVars, parseEnv(file.content));
    }
    return envVars;
  }

  async function ensureDeploymentDomainAvailable(customDomain: string, projectId: string): Promise<void> {
    const rows = await storage.getDeploymentsByCustomDomain(customDomain);
    const owner = rows.find((row) =>
      row.projectId !== projectId &&
      !["DELETED", "DELETE_FAILED"].includes(String(row.status).toUpperCase())
    );
    if (owner) {
      throw new Error(`That ${DEPLOYMENT_APPS_BASE_DOMAIN} subdomain is already in use`);
    }
  }

  async function ensureUserCustomDomainAvailable(userCustomDomain: string, projectId: string): Promise<void> {
    const rows = await storage.getDeploymentsByUserCustomDomain(userCustomDomain);
    const owner = rows.find((row) =>
      row.projectId !== projectId &&
      !["DELETED", "DELETE_FAILED"].includes(String(row.status).toUpperCase())
    );
    if (owner) {
      throw new Error("That custom domain is already connected to another project");
    }
  }

  function resolveCustomDeploymentDomain(input: unknown, project: { id: string; name: string }): {
    subdomain: string;
    domain: string;
  } {
    const requested = typeof input === "string" && input.trim()
      ? input
      : suggestDeploymentSubdomain(project.name, project.id);
    const subdomain = sanitizeDeploymentSubdomain(requested);
    const validationError = validateDeploymentSubdomain(subdomain);
    if (validationError) {
      throw new Error(validationError);
    }
    return {
      subdomain,
      domain: buildDeploymentDomain(subdomain, DEPLOYMENT_APPS_BASE_DOMAIN),
    };
  }

  function getDeploymentSubdomain(customDomain: unknown): string | null {
    if (typeof customDomain !== "string" || !customDomain.trim()) return null;
    const normalized = normalizeDeploymentBaseDomain(customDomain);
    const suffix = `.${DEPLOYMENT_APPS_BASE_DOMAIN}`;
    if (!normalized.endsWith(suffix)) return null;
    return normalized.slice(0, -suffix.length) || null;
  }

  function normalizeUserCustomDomain(input: unknown): string {
    const domain = String(input || "")
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/\/.*$/, "")
      .replace(/^\*\./, "")
      .replace(/\.+$/g, "");
    if (!domain) throw new Error("Custom domain is required");
    if (domain.endsWith(`.${DEPLOYMENT_APPS_BASE_DOMAIN}`) || domain === DEPLOYMENT_APPS_BASE_DOMAIN) {
      throw new Error(`Use the production URL field for ${DEPLOYMENT_APPS_BASE_DOMAIN} domains`);
    }
    if (domain.length > 253 || !domain.includes(".")) {
      throw new Error("Enter a valid domain, for example app.example.com");
    }
    const labels = domain.split(".");
    if (labels.some((label) => !label || label.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label))) {
      throw new Error("Domain can only contain letters, numbers, dots, and hyphens");
    }
    return domain;
  }

  function hostnameFromUrl(value: string | null | undefined): string | null {
    if (!value) return null;
    try {
      return new URL(value).hostname.toLowerCase();
    } catch {
      return value.replace(/^https?:\/\//, "").replace(/\/.*$/, "").toLowerCase() || null;
    }
  }

  async function resolveDnsValues(domain: string, type: "CNAME" | "A" | "AAAA"): Promise<string[]> {
    try {
      const values = type === "CNAME"
        ? await dns.resolveCname(domain)
        : type === "A"
          ? await dns.resolve4(domain)
          : await dns.resolve6(domain);
      return values.map((value) => value.toLowerCase().replace(/\.+$/g, ""));
    } catch {
      return [];
    }
  }

  async function verifyUserCustomDomainDns(domain: string, targetHost: string): Promise<{
    verified: boolean;
    records: Array<{ type: "CNAME"; name: string; value: string }>;
    observed: { cname: string[]; a: string[]; aaaa: string[] };
  }> {
    const target = targetHost.toLowerCase().replace(/\.+$/g, "");
    const [cname, a, aaaa, targetA, targetAaaa] = await Promise.all([
      resolveDnsValues(domain, "CNAME"),
      resolveDnsValues(domain, "A"),
      resolveDnsValues(domain, "AAAA"),
      resolveDnsValues(target, "A"),
      resolveDnsValues(target, "AAAA"),
    ]);
    const verified =
      cname.includes(target) ||
      a.some((value) => targetA.includes(value)) ||
      aaaa.some((value) => targetAaaa.includes(value));
    return {
      verified,
      records: [{ type: "CNAME", name: domain, value: target }],
      observed: { cname, a, aaaa },
    };
  }

  function getReusableDigitalOceanDeployment(rows: any[]): any | undefined {
    return rows.find((row) =>
      row.provider === "digitalocean" &&
      row.providerAppId &&
      !["DELETED", "DELETE_FAILED"].includes(String(row.status).toUpperCase())
    );
  }

  async function refreshProviderDeploymentStatus(row: any): Promise<any> {
    if (!row.providerAppId || DEPLOY_TERMINAL_STATUSES.has(String(row.status).toUpperCase())) {
      return row;
    }

    try {
      const { getDigitalOceanAppStatus } = await import("./lib/digitalOceanDeploy");
      const status = await getDigitalOceanAppStatus(row.providerAppId);
      return await storage.updateDeployment(row.id, {
        status: status.status,
        liveUrl: row.customDomain ? `https://${row.customDomain}` : status.liveUrl ?? row.liveUrl,
        previewUrl: status.providerUrl ?? row.previewUrl,
        errorMessage: status.errorMessage ?? null,
      });
    } catch (err: any) {
      console.error("DO status refresh failed:", err.message);
      return row;
    }
  }

  async function getPublishState(projectId: string) {
    const project = await storage.getProject(projectId);
    if (!project) throw new Error("Project not found");
    const uiState = await readProjectUiState(projectId);
    const rows = await storage.getDeploymentsByProjectId(projectId);
    const refreshedRows = await Promise.all(rows.map(refreshProviderDeploymentStatus));
    const production = getReusableDigitalOceanDeployment(refreshedRows);
    const currentSubdomain = getDeploymentSubdomain(production?.customDomain);
    const suggestedSubdomain = currentSubdomain || suggestDeploymentSubdomain(project.name || "app", project.id);
    const domain = buildDeploymentDomain(suggestedSubdomain, DEPLOYMENT_APPS_BASE_DOMAIN);
    let available = true;
    let availabilityMessage = "Available";
    try {
      await ensureDeploymentDomainAvailable(domain, projectId);
    } catch (err: any) {
      available = false;
      availabilityMessage = err?.message || "Unavailable";
    }
    return {
      accessControl: sanitizePublishAccessControl(uiState.publish?.accessControl),
      accessOptions: [
        { id: "public", label: "Public", description: "Anyone on the internet with the URL" },
        { id: "private", label: "Private", description: "Only you and invited collaborators" },
        { id: "restricted", label: "Restricted", description: "Requires authentication to view" },
      ],
      subdomain: suggestedSubdomain,
      domain,
      domainAvailable: available,
      domainAvailabilityMessage: availabilityMessage,
      productionActive: String(production?.status || "").toUpperCase() === "ACTIVE",
      production: production ? toDeploymentResponse(production) : null,
    };
  }

  app.get("/api/projects/:projectId/publish", requireAuth, async (req: Request, res) => {
    try {
      if (!(await checkProjectOwnership(req.params.projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }
      res.json(await getPublishState(req.params.projectId));
    } catch (error: any) {
      if (error.message === "Project not found") return res.status(404).json({ error: error.message });
      res.status(500).json({ error: error.message });
    }
  });

  app.patch("/api/projects/:projectId/publish", requireAuth, async (req: Request, res) => {
    try {
      const projectId = req.params.projectId;
      if (!(await checkProjectOwnership(projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }
      await writeProjectUiState(projectId, {
        publish: {
          accessControl: sanitizePublishAccessControl(req.body?.accessControl),
        },
      });
      res.json(await getPublishState(projectId));
    } catch (error: any) {
      if (error.message === "Project not found") return res.status(404).json({ error: error.message });
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/projects/:projectId/deploy/domain-availability", requireAuth, async (req: Request, res) => {
    try {
      const projectId = req.params.projectId;
      if (!(await checkProjectOwnership(projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }
      const project = await storage.getProject(projectId);
      if (!project) return res.status(404).json({ error: "Project not found" });
      const resolved = resolveCustomDeploymentDomain(req.query.subdomain, project);
      await ensureDeploymentDomainAvailable(resolved.domain, projectId);
      res.json({ available: true, subdomain: resolved.subdomain, domain: resolved.domain, message: "Available" });
    } catch (error: any) {
      res.json({ available: false, message: error.message || "Unavailable" });
    }
  });

  app.get("/api/projects/:projectId/deployments", requireAuth, async (req: Request, res) => {
    try {
      if (!(await checkProjectOwnership(req.params.projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }
      const rows = await storage.getDeploymentsByProjectId(req.params.projectId);
      const refreshedRows = await Promise.all(rows.map(refreshProviderDeploymentStatus));
      res.json(refreshedRows.map(toDeploymentResponse));
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/projects/:projectId/app-insights", requireAuth, async (req: Request, res) => {
    try {
      const projectId = req.params.projectId;
      if (!(await checkProjectOwnership(projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }

      const {
        isErrorMonitoringConfigured,
        isAnalyticsConfigured,
        getProjectErrors,
        getAppStats,
      } = await import("./lib/appInsights");

      const rows = await storage.getDeploymentsByProjectId(projectId);
      const live = getReusableDigitalOceanDeployment(rows);
      const hostname =
        (live?.userCustomDomainStatus === USER_CUSTOM_DOMAIN_STATUS.verified && live?.userCustomDomain) ||
        live?.customDomain ||
        null;

      const [errors, stats] = await Promise.all([
        getProjectErrors(projectId).catch((err) => {
          console.warn("App insights: Sentry lookup failed:", err?.message || err);
          return [];
        }),
        hostname
          ? getAppStats(hostname).catch((err) => {
              console.warn("App insights: analytics lookup failed:", err?.message || err);
              return null;
            })
          : Promise.resolve(null),
      ]);

      res.json({
        hostname,
        errorMonitoringConfigured: isErrorMonitoringConfigured(),
        analyticsConfigured: isAnalyticsConfigured(),
        errors,
        stats,
      });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.delete("/api/deployments/:id", requireAuth, async (req: Request, res) => {
    try {
      const row = await storage.getDeployment(req.params.id);
      if (!row) return res.status(404).json({ error: "Deployment not found" });
      if (!(await checkProjectOwnership(row.projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }

      if (String(row.status).toUpperCase() === "DELETED") {
        return res.json(toDeploymentResponse(row));
      }

      if (row.providerAppId && row.provider === "digitalocean") {
        const { deleteDigitalOceanApp } = await import("./lib/digitalOceanDeploy");
        await deleteDigitalOceanApp(row.providerAppId);
      }

      const relatedRows = row.providerAppId
        ? (await storage.getDeploymentsByProjectId(row.projectId)).filter(
            (deployment) => deployment.providerAppId === row.providerAppId,
          )
        : [row];
      let updated: any = row;
      for (const relatedRow of relatedRows) {
        updated = await storage.updateDeployment(relatedRow.id, {
          status: "DELETED",
          providerAppId: null,
          liveUrl: null,
          customDomain: null,
          userCustomDomain: null,
          userCustomDomainStatus: null,
          userCustomDomainTarget: null,
          userCustomDomainVerifiedAt: null,
          userCustomDomainError: null,
          errorMessage: null,
        });
      }
      if (!relatedRows.some((relatedRow) => relatedRow.id === row.id)) {
        updated = await storage.updateDeployment(row.id, {
          status: "DELETED",
          providerAppId: null,
          liveUrl: null,
          customDomain: null,
          userCustomDomain: null,
          userCustomDomainStatus: null,
          userCustomDomainTarget: null,
          userCustomDomainVerifiedAt: null,
          userCustomDomainError: null,
          errorMessage: null,
        });
      }
      res.json(toDeploymentResponse(updated));
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/deployments/:id", requireAuth, async (req: Request, res) => {
    try {
      const row = await storage.getDeployment(req.params.id);
      if (!row) return res.status(404).json({ error: "Deployment not found" });
      if (!(await checkProjectOwnership(row.projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }

      res.json(toDeploymentResponse(await refreshProviderDeploymentStatus(row)));
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/deployments/:id/custom-domain", requireAuth, async (req: Request, res) => {
    try {
      const row = await storage.getDeployment(req.params.id);
      if (!row) return res.status(404).json({ error: "Deployment not found" });
      if (!(await checkProjectOwnership(row.projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }

      const refreshed = await refreshProviderDeploymentStatus(row);
      if (String(refreshed.status).toUpperCase() !== "ACTIVE" || !refreshed.providerAppId) {
        return res.status(400).json({ error: "Custom domains are available after production is active" });
      }

      let userDomain: string;
      try {
        userDomain = normalizeUserCustomDomain(req.body?.domain);
      } catch (err: any) {
        return res.status(400).json({ error: err.message });
      }

      return await withDeploymentDomainLock(`user:${userDomain}`, async () => {
        try {
          await ensureUserCustomDomainAvailable(userDomain, refreshed.projectId);
        } catch (err: any) {
          return res.status(400).json({ error: err.message });
        }

        const { getDigitalOceanAppPublicInfo, updateDigitalOceanAppUserDomain } = await import("./lib/digitalOceanDeploy");
        const appInfo = await getDigitalOceanAppPublicInfo(refreshed.providerAppId);
        const targetHost = hostnameFromUrl(appInfo.defaultIngress);
        if (!targetHost) {
          return res.status(502).json({ error: "DigitalOcean did not return a default ingress hostname" });
        }

        const dnsCheck = await verifyUserCustomDomainDns(userDomain, targetHost);
        if (!dnsCheck.verified) {
          const updated = await storage.updateDeployment(refreshed.id, {
            userCustomDomain: userDomain,
            userCustomDomainStatus: USER_CUSTOM_DOMAIN_STATUS.pending,
            userCustomDomainTarget: targetHost,
            userCustomDomainVerifiedAt: null,
            userCustomDomainError: null,
          });
          return res.status(202).json({
            verified: false,
            records: dnsCheck.records,
            observed: dnsCheck.observed,
            deployment: toDeploymentResponse(updated),
          });
        }

        await updateDigitalOceanAppUserDomain({
          appId: refreshed.providerAppId,
          userDomain,
        });

        const relatedRows = await storage.getDeploymentsByProjectId(refreshed.projectId);
        let updated: any = refreshed;
        for (const relatedRow of relatedRows) {
          if (relatedRow.providerAppId !== refreshed.providerAppId) continue;
          updated = await storage.updateDeployment(relatedRow.id, {
            userCustomDomain: userDomain,
            userCustomDomainStatus: USER_CUSTOM_DOMAIN_STATUS.verified,
            userCustomDomainTarget: targetHost,
            userCustomDomainVerifiedAt: new Date(),
            userCustomDomainError: null,
          });
        }

        return res.json({
          verified: true,
          records: [],
          observed: dnsCheck.observed,
          deployment: toDeploymentResponse(updated),
        });
      });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // === Native Android APK builds (mobile projects) ========================
  // Builds run on the dedicated build droplet; job rows live in app_builds.
  // Signing keystores are escrowed in Postgres (authoritative) and restored
  // to the droplet before each build so app updates always install over
  // previous installs.

  app.post("/api/projects/:projectId/build-apk", requireAuth, async (req: Request, res) => {
    const projectId = req.params.projectId;
    try {
      if (!(await checkProjectOwnership(projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }
      const project = await storage.getProject(projectId);
      if (!project) return res.status(404).json({ error: "Project not found" });
      if (project.projectType !== "mobile") {
        return res.status(400).json({ error: "APK builds are only available for mobile projects" });
      }
      if (!isBuildServerConfigured()) {
        return res.status(503).json({ error: "APK build server is not configured yet" });
      }

      // One in-flight build per project.
      const existing = await storage.getAppBuildsByProjectId(projectId);
      if (existing.some((b) => b.status === "queued" || b.status === "building")) {
        return res.status(409).json({ error: "A build is already in progress for this project" });
      }

      const files = await storage.getFilesByProjectId(projectId);
      const tarball = await packProjectTarball(files);
      const packageName = resolvePackageName(files, projectId);
      const versionCode = (existing[0]?.versionCode || 0) + 1;

      // Make sure the droplet has the escrowed keystore before it signs
      // (no-op unless this is a fresh/rebuilt droplet).
      await restoreKeystoreToDroplet(projectId);

      const build = await storage.createAppBuild({ projectId, versionCode });
      try {
        const remote = await submitBuild({
          projectId,
          appName: project.name,
          packageName,
          versionCode,
          tarball,
        });
        const updated = await storage.updateAppBuild(build.id, {
          remoteBuildId: remote.buildId,
        });
        res.status(202).json({ ...updated, queuePosition: remote.queuePosition });
      } catch (err: any) {
        await storage.updateAppBuild(build.id, {
          status: "failed",
          error: err.message,
          completedAt: new Date(),
        });
        throw err;
      }
    } catch (error: any) {
      logSafeError("build-apk", error);
      res.status(500).json({ error: sanitizeError(error) });
    }
  });

  app.get("/api/projects/:projectId/builds", requireAuth, async (req: Request, res) => {
    try {
      if (!(await checkProjectOwnership(req.params.projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }
      const rows = await storage.getAppBuildsByProjectId(req.params.projectId);
      // Only the newest build can be non-terminal (409 guard above) — sync it.
      const synced = await Promise.all(rows.map((row, i) => (i === 0 ? syncBuildStatus(row) : row)));
      res.json(synced);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/builds/:id", requireAuth, async (req: Request, res) => {
    try {
      const build = await storage.getAppBuild(req.params.id);
      if (!build) return res.status(404).json({ error: "Build not found" });
      if (!(await checkProjectOwnership(build.projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }
      res.json(await syncBuildStatus(build));
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Short-lived signed URL so a phone (no session) can download via QR code.
  app.get("/api/builds/:id/apk-url", requireAuth, async (req: Request, res) => {
    try {
      const build = await storage.getAppBuild(req.params.id);
      if (!build) return res.status(404).json({ error: "Build not found" });
      if (!(await checkProjectOwnership(build.projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }
      if (build.status !== "success") {
        return res.status(400).json({ error: "Build has no APK yet" });
      }
      const expiresAtMs = Date.now() + 30 * 60 * 1000; // 30 min
      const sig = signApkUrl(build.id, expiresAtMs);
      const base = process.env.NODE_ENV === "production"
        ? "https://infonex.tech"
        : `${req.protocol}://${req.get("host")}`;
      res.json({
        url: `${base}/api/builds/${build.id}/apk?exp=${expiresAtMs}&sig=${sig}`,
        expiresAtMs,
      });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // APK download — either a Clerk session (in-app Download button) or a valid
  // HMAC-signed URL (QR install path on the phone).
  app.get("/api/builds/:id/apk", async (req: Request, res) => {
    try {
      const build = await storage.getAppBuild(req.params.id);
      if (!build || build.status !== "success" || !build.remoteBuildId) {
        return res.status(404).json({ error: "No APK for this build" });
      }

      const exp = parseInt(String(req.query.exp || ""), 10);
      const sig = String(req.query.sig || "");
      let authorized = !!(sig && verifyApkSignature(build.id, exp, sig));
      if (!authorized) {
        // Fall back to session auth (same flow requireAuth uses).
        const authHeader = req.headers.authorization || "";
        const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
        if (token) {
          try {
            const payload = await verifyToken(token, { secretKey: process.env.CLERK_SECRET_KEY! });
            const user = payload?.sub ? await storage.getUserByClerkId(payload.sub) : undefined;
            authorized = !!user && (await checkProjectOwnership(build.projectId, user.id));
          } catch {
            authorized = false;
          }
        }
      }
      if (!authorized) return res.status(401).json({ error: "Unauthorized" });

      const upstream = await fetchApkStream(build.remoteBuildId);
      if (!upstream.ok || !upstream.body) {
        return res.status(502).json({ error: "APK is no longer available on the build server" });
      }
      res.setHeader("Content-Type", "application/vnd.android.package-archive");
      res.setHeader("Content-Disposition", `attachment; filename="app-v${build.versionCode}.apk"`);
      if (build.apkSize) res.setHeader("Content-Length", String(build.apkSize));
      const { Readable } = await import("stream");
      Readable.fromWeb(upstream.body as any).pipe(res);
    } catch (error: any) {
      logSafeError("apk-download", error);
      if (!res.headersSent) res.status(500).json({ error: sanitizeError(error) });
    }
  });

  app.post("/api/projects/:projectId/deploy", requireAuth, async (req: Request, res) => {
    const projectId = req.params.projectId;
    try {
      if (!(await checkProjectOwnership(projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }
      const project = await storage.getProject(projectId);
      if (!project) return res.status(404).json({ error: "Project not found" });

      // Deployments are billed from the credit wallet.
      const deploySubscription = await getOrCreateSubscription(req.userId!);
      const deployBalanceMicro = storage.getCreditBalanceMicro(deploySubscription);
      if (deployBalanceMicro < DEPLOYMENT_COST_MICRO) {
        return res.status(403).json({
          error: "INSUFFICIENT_CREDITS",
          message: `Deploying costs ${DEPLOYMENT_COST_MICRO / CREDIT_MICROS} credit. You have ${(deployBalanceMicro / CREDIT_MICROS).toFixed(2)} left — buy more credits or upgrade your plan.`,
          creditsBalance: deployBalanceMicro / CREDIT_MICROS,
          creditsRequired: DEPLOYMENT_COST_MICRO / CREDIT_MICROS,
        });
      }

      const projectFiles = await storage.getFilesByProjectId(projectId);
      const pushable = projectFiles
        .filter((f) => f.content !== null && f.content !== undefined)
        .map((f) => ({ path: f.path, content: f.content, mimeType: f.mimeType }));
      if (pushable.length === 0) {
        return res.status(400).json({ error: "Project has no files to deploy" });
      }
      const existingDeployments = await storage.getDeploymentsByProjectId(projectId);
      const reusableDeployment = getReusableDigitalOceanDeployment(existingDeployments);
      const reusableUserCustomDomain = reusableDeployment?.userCustomDomainStatus === USER_CUSTOM_DOMAIN_STATUS.verified
        ? {
            userCustomDomain: reusableDeployment.userCustomDomain,
            userCustomDomainStatus: reusableDeployment.userCustomDomainStatus,
            userCustomDomainTarget: reusableDeployment.userCustomDomainTarget,
            userCustomDomainVerifiedAt: reusableDeployment.userCustomDomainVerifiedAt,
            userCustomDomainError: null,
          }
        : {};

      let customDeploymentDomain: { subdomain: string; domain: string };
      try {
        const requestedSubdomain =
          typeof req.body?.customSubdomain === "string" && req.body.customSubdomain.trim()
            ? req.body.customSubdomain
            : getDeploymentSubdomain(reusableDeployment?.customDomain);
        customDeploymentDomain = resolveCustomDeploymentDomain(requestedSubdomain, project);
      } catch (err: any) {
        return res.status(400).json({ error: err.message });
      }

      let boilerplateType: DeployBoilerplate;
      try {
        boilerplateType = resolveDeployBoilerplate(req.body?.boilerplateType, pushable);
      } catch (err: any) {
        return res.status(400).json({ error: err.message });
      }

      await writeProjectUiState(projectId, {
        publish: {
          accessControl: sanitizePublishAccessControl(req.body?.accessControl),
        },
      });

      let deployment: any;
      try {
        deployment = await withDeploymentDomainLock(`platform:${customDeploymentDomain.domain}`, async () => {
          await ensureDeploymentDomainAvailable(customDeploymentDomain.domain, projectId);
          return await storage.createDeployment({
            projectId,
            userId: project.userId,
            provider: "digitalocean",
            boilerplateType,
            customDomain: customDeploymentDomain.domain,
            ...reusableUserCustomDomain,
            status: "PUSHING_TO_GITHUB",
          });
        });
      } catch (err: any) {
        if (String(err?.message || "").includes("subdomain is already in use")) {
          return res.status(400).json({ error: err.message });
        }
        throw err;
      }

      // Charge for the deployment now that it's actually been created.
      await storage.spendCreditsMicro(
        deploySubscription.id,
        req.userId!,
        DEPLOYMENT_COST_MICRO,
        "deployment",
        { projectId, deploymentId: deployment.id, domain: customDeploymentDomain.domain },
      ).catch((err) => console.error("Failed to charge deployment:", err?.message || err));

      (async () => {
        try {
          const { injectMonitoringSnippets } = await import("./lib/deployInjections");
          const instrumented = injectMonitoringSnippets(pushable, {
            projectId,
            deploymentHost: customDeploymentDomain.domain,
          });

          const { pushProjectToGitHub } = await import("./lib/githubDeploy");
          const gh = await pushProjectToGitHub({
            projectId,
            projectName: project.name,
            files: instrumented.files,
            commitMessage: `Deploy from InfonexAgent (${new Date().toISOString()})`,
          });
          await storage.updateDeployment(deployment.id, {
            status: "CREATING_APP",
            repoUrl: gh.htmlUrl,
            repoOwner: gh.owner,
            repoName: gh.repo,
            commitSha: gh.commitSha,
            providerAppId: reusableDeployment?.providerAppId ?? null,
            customDomain: customDeploymentDomain.domain,
            ...reusableUserCustomDomain,
          });

          const envVars = collectProjectEnvVars(pushable);
          const providerOptions = {
            repoFullName: `${gh.owner}/${gh.repo}`,
            branch: gh.defaultBranch,
            boilerplateType,
            envVars: Object.keys(envVars).length ? envVars : undefined,
            userCustomDomain: reusableDeployment?.userCustomDomainStatus === USER_CUSTOM_DOMAIN_STATUS.verified
              ? reusableDeployment.userCustomDomain ?? undefined
              : undefined,
          };

          const { createDigitalOceanApp, updateDigitalOceanApp } = await import("./lib/digitalOceanDeploy");
          const app = reusableDeployment?.providerAppId
            ? await updateDigitalOceanApp({
                appId: reusableDeployment.providerAppId,
                ...providerOptions,
              })
            : await createDigitalOceanApp({
                projectName: project.name,
                ...providerOptions,
              });

          if (reusableDeployment?.providerAppId) {
            for (const existing of existingDeployments) {
              if (
                existing.providerAppId === reusableDeployment.providerAppId &&
                existing.customDomain &&
                existing.customDomain !== customDeploymentDomain.domain
              ) {
                await storage.updateDeployment(existing.id, { customDomain: null });
              }
            }
          }

          await storage.updateDeployment(deployment.id, {
            status: app.status,
            providerAppId: app.appId,
            liveUrl: `https://${customDeploymentDomain.domain}`,
            previewUrl: app.providerUrl ?? app.liveUrl ?? null,
            customDomain: customDeploymentDomain.domain,
            ...reusableUserCustomDomain,
            errorMessage: null,
          });
        } catch (err: any) {
          console.error("Deploy pipeline failed:", err);
          await storage.updateDeployment(deployment.id, {
            status: "ERROR",
            errorMessage: err.message?.slice(0, 500) ?? "Unknown error",
          });
        }
      })().catch(() => {});

      res.status(202).json(toDeploymentResponse(deployment));
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Persist an uploaded buffer to BOTH the project's files table and the E2B
  // sandbox. Returns the project-relative path the file was stored at so the
  // AI can reference it through read_file / write_file later.
  async function persistUpload(
    projectId: string,
    originalName: string,
    mimetype: string,
    buffer: Buffer,
    isText: boolean,
  ): Promise<{ path: string }> {
    const safeName = (originalName || "upload")
      .replace(/\\/g, "/")
      .split("/")
      .pop()!
      .replace(/[^a-zA-Z0-9._-]+/g, "_")
      .slice(0, 80) || "upload";
    // Timestamp prefix avoids clobbering prior uploads with the same filename.
    const storedPath = `uploads/${Date.now()}-${safeName}`;

    // Text files go in as UTF-8 (so read_file returns readable content);
    // binary goes in as raw bytes to E2B and as base64 in the DB content column.
    if (isText) {
      const text = buffer.toString("utf-8");
      await writeFileToSandbox(projectId, storedPath, text);
      await storage.createFile({
        projectId,
        path: storedPath,
        content: text,
        size: buffer.length,
        mimeType: mimetype,
      });
    } else {
      await writeBinaryFileToSandbox(projectId, storedPath, buffer);
      await storage.createFile({
        projectId,
        path: storedPath,
        content: buffer.toString("base64"),
        size: buffer.length,
        mimeType: mimetype,
      });
    }
    return { path: storedPath };
  }

  // Image Upload — converts to base64 data URL and returns it directly.
  // Also persists the bytes into the files table + E2B sandbox so the AI can
  // see the upload alongside files it generates itself.
  app.post("/api/upload/image", requireAuth, async (req: any, res) => {
    try {
      const multer = (await import("multer")).default;

      const upload = multer({
        storage: multer.memoryStorage(),
        limits: { fileSize: 5 * 1024 * 1024 },
        fileFilter: (_req: any, file: any, cb: any) => {
          const allowed = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
          if (allowed.includes(file.mimetype)) {
            cb(null, true);
          } else {
            cb(new Error('Invalid file type. Only JPEG, PNG, GIF, WebP images are allowed.'));
          }
        },
      });

      upload.single('file')(req, res, async (err: any) => {
        if (err) {
          if (err.code === 'LIMIT_FILE_SIZE') {
            return res.status(400).json({ error: 'File size exceeds 5 MB limit' });
          }
          return res.status(400).json({ error: err.message });
        }

        const file = req.file;
        const projectId = req.body.projectId;

        if (!file) {
          return res.status(400).json({ error: 'No file uploaded' });
        }

        if (!(await checkProjectOwnership(projectId, req.userId!))) {
          return res.status(403).json({ error: 'Forbidden: Access denied' });
        }

        // Convert to base64 data URL — stored in DB, accessible to browser & AI with no extra infra
        const base64 = file.buffer.toString('base64');
        const dataUrl = `data:${file.mimetype};base64,${base64}`;

        let storedPath: string | undefined;
        try {
          const persisted = await persistUpload(
            projectId,
            file.originalname,
            file.mimetype,
            file.buffer,
            false,
          );
          storedPath = persisted.path;
        } catch (e: any) {
          console.error('Failed to persist uploaded image to files+sandbox:', e?.message || e);
          // The data URL response still works for the chat UI; just log and continue.
        }

        res.json({ url: dataUrl, filename: file.originalname, path: storedPath });
      });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // General File Upload — handles any file type (code, config, text, etc.)
  // Converts to base64 data URL and returns it. For text-like files, also returns raw content.
  app.post("/api/upload/file", requireAuth, async (req: any, res) => {
    try {
      const multer = (await import("multer")).default;
      const upload = multer({
        storage: multer.memoryStorage(),
        limits: { fileSize: 10 * 1024 * 1024 }, // 10MB limit for files
      });

      upload.single('file')(req, res, async (err: any) => {
        if (err) {
          if (err.code === 'LIMIT_FILE_SIZE') {
            return res.status(400).json({ error: 'File size exceeds 10 MB limit' });
          }
          return res.status(400).json({ error: err.message });
        }

        const file = req.file;
        const projectId = req.body.projectId;

        if (!file) {
          return res.status(400).json({ error: 'No file uploaded' });
        }

        if (!(await checkProjectOwnership(projectId, req.userId!))) {
          return res.status(403).json({ error: 'Forbidden: Access denied' });
        }

        // Convert to base64 data URL
        const base64 = file.buffer.toString('base64');
        const dataUrl = `data:${file.mimetype};base64,${base64}`;

        // For text-based files, extract content so AI can read it
        const textMimeTypes = [
          'text/', 'application/json', 'application/javascript', 'application/typescript',
          'application/xml', 'application/yaml', 'application/x-yaml',
          'application/toml', 'application/x-sh', 'application/x-python',
        ];
        const isTextFile = textMimeTypes.some(t => file.mimetype.startsWith(t)) ||
          /\.(js|ts|tsx|jsx|py|rb|go|rs|java|cpp|c|h|css|html|md|txt|json|yaml|yml|toml|env|sh|bash|zsh|sql|xml|csv|ini|cfg|conf|log|gitignore|dockerfile|makefile)$/i.test(file.originalname);

        let textContent: string | undefined;
        if (isTextFile) {
          try {
            textContent = file.buffer.toString('utf-8');
          } catch { }
        }

        let storedPath: string | undefined;
        try {
          const persisted = await persistUpload(
            projectId,
            file.originalname,
            file.mimetype,
            file.buffer,
            isTextFile,
          );
          storedPath = persisted.path;
        } catch (e: any) {
          console.error('Failed to persist uploaded file to files+sandbox:', e?.message || e);
        }

        res.json({
          url: dataUrl,
          filename: file.originalname,
          mimetype: file.mimetype,
          size: file.size,
          textContent,
          path: storedPath,
        });
      });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Messages - Chat with AI
  app.get("/api/messages/:projectId", requireAuth, async (req: Request, res) => {
    try {
      if (!(await checkProjectOwnership(req.params.projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }

      const messages = await storage.getMessagesByProjectId(req.params.projectId);
      res.json(messages);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/projects/:projectId/secrets-requests", requireAuth, async (req: Request, res) => {
    try {
      if (!(await checkProjectOwnership(req.params.projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }
      res.json({ requests: listPendingSecretsRequests(req.params.projectId) });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/projects/:projectId/secrets-response", requireAuth, async (req: Request, res) => {
    try {
      if (!(await checkProjectOwnership(req.params.projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }
      const { requestId, values, cancelled } = req.body || {};
      if (!requestId || typeof requestId !== "string") {
        return res.status(400).json({ error: "requestId required" });
      }
      const resolution = resolveSecretsRequest(
        requestId,
        req.params.projectId,
        cancelled ? null : (values && typeof values === "object" ? values : {}),
      );
      if (!resolution.ok) {
        const message = resolution.status === "expired"
          ? "This secret request expired. Ask the agent to request the secret again."
          : "Secret request not found. It may have been created before the server restarted.";
        return res.status(resolution.status === "project_mismatch" ? 403 : 410).json({
          error: message,
          status: resolution.status,
        });
      }
      res.json({ success: true, status: resolution.status });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Active agent runs keyed by projectId. POST /api/messages/stop flips
  // `stopRequested` and the in-flight agent loop checks it at chunk,
  // iteration, and tool boundaries so a user tap on Stop actually halts
  // generation (aborting the SSE fetch alone only disconnects the client —
  // the loop deliberately keeps running for reconnect support).
  const activeAgentRuns = new Map<string, { assistantMessageId: string; stopRequested: boolean }>();

  app.post("/api/messages/stop", requireAuth, async (req: Request, res) => {
    try {
      const { projectId } = req.body;
      if (!projectId || !(await checkProjectOwnership(projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }
      const run = activeAgentRuns.get(projectId);
      if (run) {
        run.stopRequested = true;
        // Finalize the message NOW instead of waiting for the agent loop to
        // reach its next checkpoint (it may be deep inside a minutes-long LLM
        // call or tool execution). The loop notices the flag later and exits
        // without resurrecting the streaming state.
        try {
          const msg = await storage.getMessage(run.assistantMessageId);
          if (msg && (msg as any).isStreaming) {
            await storage.updateMessage(run.assistantMessageId, {
              content: (msg.content || "") + (msg.content ? "\n\n" : "") + "_Stopped by user._",
              isStreaming: false,
            });
          }
        } catch (e: any) {
          console.warn("Stop finalize failed:", e?.message || e);
        }
        return res.json({ stopped: true });
      }
      // No active run in this process (e.g. server restarted mid-stream).
      // Finalize any dangling streaming message so clients stop polling.
      const msgs = await storage.getMessagesByProjectId(projectId);
      const last = msgs[msgs.length - 1];
      if (last && last.role === "assistant" && (last as any).isStreaming) {
        await storage.updateMessage(last.id, {
          content: (last.content || "") + (last.content ? "\n\n" : "") + "_Stopped by user._",
          isStreaming: false,
        });
        return res.json({ stopped: true });
      }
      return res.json({ stopped: false });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/messages/stream", requireAuth, aiLimiter, async (req: Request, res) => {
    try {
      const { projectId, content, attachments, enableReasoning, mode: rawMode, planMode: rawPlanMode } = req.body;
      const agentStartedAt = Date.now();
      let mode: "economy" | "power" | "lite" =
        rawMode === "power" ? "power" : rawMode === "lite" ? "lite" : "economy";
      const planMode: boolean = rawPlanMode === true;

      if (!(await checkProjectOwnership(projectId, req.userId!))) {
        return res.status(403).json({ error: "Forbidden: Access denied" });
      }

      const subscription = await getOrCreateSubscription(req.userId!);
      const balanceMicro = storage.getCreditBalanceMicro(subscription);
      if (balanceMicro < AI_USAGE_PRICING.minMicro) {
        return res.status(403).json({
          error: "MESSAGE_LIMIT_REACHED",
          message: "You're out of credits for this billing cycle. Buy more credits or upgrade your plan to continue.",
          plan: subscription.plan,
          creditsUsed: subscription.creditsUsed,
          creditsTotal: subscription.creditsTotal,
          creditsBalance: balanceMicro / CREDIT_MICROS,
          billingCycleEnd: subscription.billingCycleEnd,
        });
      }

      const planConfig = PLAN_CONFIGS[subscription.plan as PlanType];
      if (enableReasoning && subscription.plan === "free") {
        return res.status(403).json({
          error: "FEATURE_RESTRICTED",
          message: "Extended thinking mode is available on Pro and Business plans.",
        });
      }

      // Free tier is locked to Lite mode (GPT-5.6 Luna, low reasoning effort)
      if (subscription.plan === "free") {
        mode = "lite";
      }

      // Set up SSE with keepalive
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no'); // Disable nginx buffering

      // Track if client is still connected. NOTE: We deliberately let the
      // agent loop keep running in the background even when the client
      // disconnects, so the assistant message gets fully written to the DB
      // and the user sees it on reconnect via polling.
      let clientConnected = true;
      const markDisconnected = () => {
        if (clientConnected) {
          clientConnected = false;
          console.log('SSE client disconnected — agent continues in background.');
        }
      };
      req.on('close', markDisconnected);
      req.on('aborted', markDisconnected);
      res.on('error', (err) => {
        console.warn('SSE response error (treating as disconnect):', err?.message);
        markDisconnected();
      });

      // Safe write wrapper — never throws; if the underlying socket is
      // gone, just flips clientConnected so we stop trying.
      const safeWrite = (payload: string) => {
        if (!clientConnected) return;
        try {
          res.write(payload);
        } catch (e) {
          markDisconnected();
        }
      };

      // Send keepalive pings every 15 seconds to prevent proxy/CDN timeouts.
      // Use a real data event (not SSE comment) so proxies that strip comments
      // still keep the connection alive on the client side.
      const keepaliveInterval = setInterval(() => {
        if (clientConnected) {
          safeWrite(`data: ${JSON.stringify({ type: 'keepalive' })}\n\n`);
        } else {
          clearInterval(keepaliveInterval);
        }
      }, 15000);

      // Save user message with attachments
      const userMessage = await storage.createMessage({
        projectId,
        role: "user",
        content,
        attachments: attachments || null,
      });

      // Get sandbox status and preview state
      const sandboxStatus = await getSandboxStatus(projectId);
      const port3000Active = await checkSandboxPort(projectId, 3000);
      const project = await storage.getProject(projectId);

      // Build sandbox context for AI
      let sandboxContext = '';
      if (sandboxStatus.isActive) {
        sandboxContext = `\n\n[SANDBOX STATUS]\n`;
        sandboxContext += `- Sandbox ID: ${project?.sandboxId}\n`;
        sandboxContext += `- Preview URL: ${project?.sandboxUrl}\n`;
        sandboxContext += `- Port 3000 accessible: ${port3000Active ? 'YES - Server is running' : 'NO - No server running on port 3000'}\n`;
        sandboxContext += `- Running processes: ${sandboxStatus.processCount}\n`;

        if (!port3000Active && sandboxStatus.hasRunningProcesses) {
          sandboxContext += `\nWARNING: Processes are running but port 3000 is not accessible. The preview won't work until you start a web server on port 3000.\n`;
        } else if (!port3000Active && !sandboxStatus.hasRunningProcesses) {
          sandboxContext += `\nNOTE: No server is running. If the user wants to see the preview, you need to start a web server on port 3000 using 0.0.0.0 as host.\n`;
        }
      }

      // Get previous messages for context — with smart context management
      const previousMessages = await storage.getMessagesByProjectId(projectId);

      // === FIRST-EXECUTION DETECTION ===
      // The full multi-agent orchestration (Requirements + Architecture + Docs)
      // only runs on the very first real implementation cycle. Plan-mode messages
      // and the just-created user/assistant pair don't count. After the first
      // approved cycle, we transition to a streamlined Main + Review workflow.
      const priorCompletedAssistants = previousMessages.filter(
        (m) =>
          m.role === 'assistant' &&
          !m.isStreaming &&
          typeof m.content === 'string' &&
          m.content.length > 0 &&
          // skip plan-only messages — they have no tool calls and look like plans
          (Array.isArray(m.toolCalls) ? m.toolCalls.length > 0 : false),
      );
      const isFirstExecution = priorCompletedAssistants.length === 0 && !planMode;

      // Strip tool-call JSON from old assistant messages to save context.
      // Tool call strings like [tool:write_file]{"path":"...","content":"20KB..."} bloat
      // context enormously. Replace with a compact summary.
      function compressMessage(msg: any, isRecent: boolean): string {
        if (msg.role !== 'assistant') return msg.content;
        // For the most recent few messages, keep full content so the AI has fresh context
        if (isRecent) return msg.content;
        // For older messages, strip tool call JSON bodies but keep the tool name
        return msg.content.replace(
          /\[tool:(\w+)\]\s*\{[\s\S]*?(?=\[tool:|\[action:|$)/g,
          '[used $1] '
        );
      }

      // Keep last 30 messages max (first 2 + last 28 if over limit)
      let trimmedMessages = previousMessages;
      if (trimmedMessages.length > 30) {
        trimmedMessages = [
          ...trimmedMessages.slice(0, 2),
          ...trimmedMessages.slice(-28),
        ];
      }

      const recentThreshold = Math.max(0, trimmedMessages.length - 6);
      const aiMessages = trimmedMessages.map((msg, idx) => ({
        role: msg.role as "user" | "assistant",
        content: compressMessage(msg, idx >= recentThreshold),
        attachments: msg.attachments || undefined,
      }));

      // Add current user message with attachments and sandbox context
      let userMessageWithContext = content;

      // Add sandbox context
      if (sandboxContext) {
        userMessageWithContext += sandboxContext;
      }

      aiMessages.push({
        role: "user" as const,
        content: userMessageWithContext,
        attachments: attachments || undefined
      });

      // === AGENTIC LOOP ===
      // AI executes tools, gets feedback, decides next steps - iterates until done
      const MAX_ITERATIONS = 50;
      let iteration = 0;
      let fullResponse = "";
      let fullThinking = "";
      const allToolCalls: any[] = [];
      const allActions: any[] = [];
      let forcedNewAppContinuationCount = 0;
      // Session-scoped cache for read-only tool calls. Cleared automatically on any
      // mutating tool (writes, edits, shell). Prevents the agent from re-reading the
      // same file / re-grepping the same query within a single conversation turn.
      const toolResultCache = new ToolResultCache();

      const attachToolDisplayMetadata = (
        record: any,
        displayAfterContentLength: number = fullResponse.length,
      ) => {
        if (!record || typeof record !== 'object') return record;
        record.displayAfterContentLength = Math.max(0, displayAfterContentLength);
        record.displayOrder = allToolCalls.length;
        return record;
      };

      const streamToolComplete = (payload: Record<string, any>) => {
        if (!clientConnected) return;
        safeWrite(`data: ${JSON.stringify({
          type: 'tool_complete',
          displayAfterContentLength: fullResponse.length,
          ...payload,
        })}\n\n`);
      };

      const streamToolError = (payload: Record<string, any>) => {
        if (!clientConnected) return;
        safeWrite(`data: ${JSON.stringify({
          type: 'tool_error',
          displayAfterContentLength: fullResponse.length,
          ...payload,
        })}\n\n`);
      };

      const getNewAppContinuationPrompt = (): string | null => {
        if (planMode) return null;
        const hasBoilerplate = allToolCalls.some((call) => call?.name === 'create_boilerplate');
        if (!hasBoilerplate) return null;

        const defaultWorkflowCmd = project?.projectType === 'mobile'
          ? '"npm install && NODE_OPTIONS=--max-old-space-size=1536 CI=1 npx expo start --web --port 3000 --offline"'
          : '"npm install;npm run dev"';

        const hasImplementedFiles = allToolCalls.some((call) =>
          ['write_file', 'write_files', 'edit_file', 'edit_files', 'edit_file_range', 'edit_file_ranges', 'delete_file'].includes(call?.name),
        );
        const hasWorkflow = allToolCalls.some((call) => call?.name === 'configure_workflow');
        const hasRestarted = allToolCalls.some((call) => call?.name === 'restart_application');
        const hasVerified = allToolCalls.some((call) => call?.name === 'verify_app');
        const hasTested = allToolCalls.some((call) => call?.name === 'run_tests');
        const hasReviewed = allToolCalls.some((call) => call?.name === 'self_review');

        if (!hasImplementedFiles) {
          return [
            'You stopped after creating only the boilerplate. Continue with tool calls now.',
            'The boilerplate is only a scaffold, not a completed app.',
            `Write or edit the actual app files required by the user request, then configure_workflow with ${defaultWorkflowCmd}, restart_application, and verify_app.`,
            'Do not provide a final answer until the app has been implemented and verify_app has succeeded.',
          ].join('\n');
        }

        if (!hasWorkflow || !hasRestarted || !hasVerified) {
          return [
            'The app implementation is not fully verified yet. Continue with tool calls now.',
            !hasWorkflow ? `Next required step: call configure_workflow with ${defaultWorkflowCmd}.` : '',
            hasWorkflow && !hasRestarted ? 'Next required step: call restart_application.' : '',
            hasWorkflow && hasRestarted && !hasVerified ? 'Next required step: call verify_app.' : '',
            'Do not provide a final answer until verify_app has succeeded.',
          ].filter(Boolean).join('\n');
        }

        if (!hasTested) {
          return [
            'The app is running, but code-level verification has not been run yet.',
            'Call run_tests now to run the project typecheck/build/test command if one is available.',
            'If run_tests reports no applicable command or fails for an environmental reason, explain that clearly in the final response.',
          ].join('\n');
        }

        if (!hasReviewed) {
          return [
            'Before finalizing, record a concise self-review with self_review.',
            'Include changed files, request coverage, likely risks, and the verification result.',
            'Then provide the final user-facing summary.',
          ].join('\n');
        }

        return null;
      };

      // === MULTI-AGENT PHASE TRACKING ===
      type AgentPhase = 'analyze' | 'build' | 'launch';
      let currentPhase: AgentPhase | null = null;
      let phaseStartTime = 0;
      let phaseToolCount = 0;
      let phaseWrittenFiles: string[] = [];

      const TOOL_PHASES: Record<string, AgentPhase> = {
        list_files: 'analyze', read_file: 'analyze', read_files: 'analyze', read_file_range: 'analyze', search_files: 'analyze', search_filesystem: 'analyze', grep_code: 'analyze',
        project_map: 'analyze', symbol_outline: 'analyze', project_health: 'analyze', inspect_dependencies: 'analyze', tinyfish_search: 'analyze', tinyfish_fetch: 'analyze', tinyfish_browser: 'analyze',
        serper_web_search: 'analyze', web_fetch: 'analyze', fetch_tool: 'analyze',
        game_design_plan: 'analyze', check_database_status: 'analyze', check_secrets: 'analyze', web_application_feedback_tool: 'analyze',
        read_agent_context: 'analyze', delegate_subagent: 'analyze', code_review: 'analyze', security_review: 'analyze',
        git_status: 'analyze', git_diff: 'analyze', git_log: 'analyze', http_request: 'analyze', device_screenshots: 'launch', run_lint: 'build', format_code: 'build',
        create_boilerplate: 'build', create_game_boilerplate: 'build', write_file: 'build', write_files: 'build', edit_file: 'build', edit_files: 'build', edit_file_range: 'build', edit_file_ranges: 'build',
        delete_file: 'build', create_checkpoint: 'build', restore_checkpoint: 'build',
        update_memory: 'build', run_shell: 'build', bash: 'build', run_code: 'build', run_tests: 'build', self_review: 'build', packager_tool: 'build', programming_language_install_tool: 'build', create_postgresql_database_tool: 'build', execute_sql_tool: 'build', str_replace_editor: 'build', ask_secrets: 'build', suggest_deploy: 'build', report_progress: 'build', shell_command_application_feedback_tool: 'build', vnc_window_application_feedback: 'build',
        configure_workflow: 'launch', restart_application: 'launch', restart_workflow: 'launch', workflows_set_run_config_tool: 'launch', workflows_remove_run_config_tool: 'launch',
        verify_app: 'launch', take_screenshot: 'launch',
      };

      const PHASE_META: Record<AgentPhase, { title: string; description: string; completeTitle: (c: number, files: string[]) => string; completeResult: (c: number, files: string[]) => string }> = {
        analyze: {
          title: 'Analyzing project',
          description: 'Reading existing files and understanding the current project structure',
          completeTitle: (c) => 'Analyzed project structure',
          completeResult: (c, files) => `Read ${c} file${c !== 1 ? 's' : ''} to understand the current project`,
        },
        build: {
          title: 'Building the application',
          description: 'Writing source files, installing dependencies, and setting up the codebase',
          completeTitle: (c, files) => files.length > 0
            ? `Built ${files.length} file${files.length !== 1 ? 's' : ''}`
            : 'Completed build phase',
          completeResult: (c, files) => files.length > 0
            ? `Created/updated: ${files.slice(0, 6).join(', ')}${files.length > 6 ? ` and ${files.length - 6} more` : ''}`
            : `Completed ${c} build operation${c !== 1 ? 's' : ''}`,
        },
        launch: {
          title: 'Launching the application',
          description: 'Configuring the workflow, starting the server, and verifying the app is live',
          completeTitle: () => 'Application launched',
          completeResult: () => 'App started and verified live',
        },
      };

      const streamAgentTask = (payload: Record<string, any>) => {
        if (!clientConnected) return;
        // Anchor each agent box at the current point in the rendered message so
        // it appears inline at the spot where the agent spun up, instead of
        // clumping at the top of the assistant turn.
        const displayAfterContentLength = payload.displayAfterContentLength ?? fullResponse.length;
        safeWrite(`data: ${JSON.stringify({
          type: 'agent_task',
          displayAfterContentLength,
          ...payload,
        })}\n\n`);
      };

      // Implementation Agent renders as the primary chat stream (plain text +
      // tool rows). We track phase bookkeeping for internal use but DO NOT
      // emit analyze/build/launch agent boxes — the user-facing experience is
      // a normal assistant conversation.
      const startPhase = (phase: AgentPhase) => {
        currentPhase = phase;
        phaseStartTime = Date.now();
        phaseToolCount = 0;
        phaseWrittenFiles = [];
      };

      const completePhase = (_overrideStatus: 'completed' | 'error' = 'completed') => {
        if (!currentPhase) return;
        currentPhase = null;
        phaseStartTime = 0;
        phaseToolCount = 0;
        phaseWrittenFiles = [];
      };

      // Pre-create the assistant message so the client can see partial
      // progress on reconnect even if the SSE stream is dropped.
      const assistantMessage = await storage.createMessage({
        projectId,
        role: "assistant",
        content: "",
        isStreaming: true,
      });
      const assistantMessageId = assistantMessage.id;

      // Register this run so /api/messages/stop can signal it to halt.
      const runHandle = { assistantMessageId, stopRequested: false };
      activeAgentRuns.set(projectId, runHandle);
      const stopRequested = () => runHandle.stopRequested;
      const releaseAgentRun = () => {
        if (activeAgentRuns.get(projectId) === runHandle) {
          activeAgentRuns.delete(projectId);
        }
      };

      // Periodically persist partial content while streaming so that a
      // reload/tab-switch reveals the in-progress response instead of
      // a blank gap.
      let lastPersistedLength = 0;
      let lastPersistedToolCount = 0;
      let lastPersistedActionCount = 0;
      let persistInFlight = false;
      const persistPartial = async () => {
        if (persistInFlight) return;
        // Once the user has stopped the run, the stop endpoint has already
        // finalized the message (isStreaming: false) — don't resurrect it.
        if (stopRequested()) return;
        // Persist whenever text, tool calls, or actions have advanced —
        // tool execution phases don't grow `fullResponse` but do grow
        // `allToolCalls` / `allActions`, and the polling client needs to
        // see those updates too.
        const textChanged = fullResponse.length !== lastPersistedLength;
        const toolsChanged = allToolCalls.length !== lastPersistedToolCount;
        const actionsChanged = allActions.length !== lastPersistedActionCount;
        if (!textChanged && !toolsChanged && !actionsChanged) return;
        persistInFlight = true;
        const snapshot = fullResponse;
        const toolSnapshot = [...allToolCalls];
        const actionSnapshot = [...allActions];
        try {
          await storage.updateMessage(assistantMessageId, {
            content: snapshot,
            toolCalls: toolSnapshot.length > 0 ? toolSnapshot : null,
            actions: actionSnapshot.length > 0 ? actionSnapshot : null,
            isStreaming: true,
          });
          lastPersistedLength = snapshot.length;
          lastPersistedToolCount = toolSnapshot.length;
          lastPersistedActionCount = actionSnapshot.length;
        } catch (e) {
          console.error("persistPartial error:", e);
        } finally {
          persistInFlight = false;
        }
      };
      const persistInterval = setInterval(() => { persistPartial(); }, 1500);

      // === VIBE WORKFLOW: shared helpers ===
      let vibeRequirements: VibeRequirements | null = null;
      let vibeFrontendDesign: VibeFrontendDesign | null = null;
      let vibeArchitecture: VibeArchitecture | null = null;

      // Track where each agent task first spun up so the completed event
      // (and the persisted toolCall record) anchors at the SAME position as
      // its start event — the box must not jump to the end of the message
      // when the agent finishes.
      const agentTaskAnchors = new Map<string, number>();

      const recordWorkflowEvent = (evt: VibeAgentEvent) => {
        if (evt.type === 'start') {
          const anchor = fullResponse.length;
          agentTaskAnchors.set(evt.taskId, anchor);
          streamAgentTask({
            status: 'start',
            taskId: evt.taskId,
            phase: evt.phase,
            title: evt.title,
            description: evt.description,
            startedAt: evt.startedAt,
            displayAfterContentLength: anchor,
          });
        } else {
          const status = evt.type === 'completed' ? 'completed' : 'error';
          const anchor = agentTaskAnchors.get(evt.taskId) ?? fullResponse.length;
          streamAgentTask({
            status,
            taskId: evt.taskId,
            phase: evt.phase,
            title: evt.title,
            result: evt.result,
            durationMs: evt.durationMs,
            completedAt: evt.completedAt,
            output: evt.output,
            displayAfterContentLength: anchor,
          });
          allToolCalls.push({
            name: '_agent_task',
            status,
            summary: evt.title,
            displayAfterContentLength: anchor,
            displayOrder: allToolCalls.length,
            result: {
              taskId: evt.taskId,
              phase: evt.phase,
              title: evt.title,
              description: evt.description,
              result: evt.result,
              durationMs: evt.durationMs,
              toolCount: 0,
              status,
              startedAt: evt.startedAt,
              completedAt: evt.completedAt,
              output: evt.output,
              displayAfterContentLength: anchor,
            },
          });
        }
      };

      const narrate = (text: string) => {
        const chunk = (fullResponse && !fullResponse.endsWith('\n') ? '\n\n' : '') + text + '\n\n';
        fullResponse += chunk;
        if (clientConnected) {
          safeWrite(`data: ${JSON.stringify({ type: 'chunk', content: chunk })}\n\n`);
        }
      };

      let agentFeatureContext = await loadAgentFeatureContext(projectId);
      const slashCommand = await handleSlashCommand({
        projectId,
        content: typeof content === 'string' ? content : '',
        previousMessages,
        context: agentFeatureContext,
      });

      if (slashCommand.handled) {
        fullResponse = slashCommand.response || "";
        const slashToolCalls = slashCommand.toolCalls || [];
        const finalToolCalls = slashToolCalls.length > 0
          ? [...slashToolCalls, buildWorkSummaryToolCall(slashToolCalls as AgentToolCallRecord[], agentStartedAt)]
          : null;
        clearInterval(persistInterval);
        clearInterval(keepaliveInterval);
        await storage.updateMessage(assistantMessageId, {
          content: fullResponse,
          toolCalls: finalToolCalls,
          actions: null,
          isStreaming: false,
        });
        await chargeAiUsage(subscription, projectId, assistantMessageId, {
          mode,
          enableReasoning: enableReasoning || false,
          iterations: 1,
          outputChars: fullResponse.length,
          toolCalls: slashToolCalls.length,
        });
        if (clientConnected) {
          safeWrite(`data: ${JSON.stringify({ type: 'chunk', content: fullResponse })}\n\n`);
          safeWrite(`data: ${JSON.stringify({ type: 'done', iterations: 0 })}\n\n`);
          res.end();
        }
        releaseAgentRun();
        return;
      }

      if (slashCommand.transformedContent) {
        const last = aiMessages[aiMessages.length - 1];
        if (last && typeof last.content === 'string') {
          last.content = slashCommand.transformedContent;
        }
      }

      const featureContextPrompt = buildAgentContextPrompt(agentFeatureContext);
      const lastContextMessage = aiMessages[aiMessages.length - 1];
      if (lastContextMessage && typeof lastContextMessage.content === 'string') {
        lastContextMessage.content = lastContextMessage.content + featureContextPrompt;
        if (isThreeGenerationPrompt(String(content || ''))) {
          lastContextMessage.content = lastContextMessage.content + `\n\n[3D WEBGL GENERATION CONTEXT]\n${THREE_WORKFLOW_HINT}\nUse the generated React/Vite package stack for three, @react-three/fiber, @react-three/drei, and framer-motion. Implement real WebGL with a fixed Canvas background layer and a foreground HTML/Tailwind overlay. If downloading .glb/.gltf assets, use sketchfab_search then sketchfab_download and pass the returned publicUrl to useGLTF inside Suspense.`;
        }
      }

      await runAgentHooks(projectId, agentFeatureContext, "SessionStart", "session_start", {
        projectId,
      }).catch((err) => console.warn("SessionStart hook failed:", err?.message || err));
      await runAgentHooks(projectId, agentFeatureContext, "UserPromptSubmit", "user_prompt_submit", {
        prompt: typeof content === 'string' ? content.slice(0, 4000) : "",
      }).catch((err) => console.warn("UserPromptSubmit hook failed:", err?.message || err));

      // === VIBE WORKFLOW: Requirements + Architecture pre-step (FIRST EXECUTION ONLY) ===
      if (isFirstExecution && !stopRequested()) {
        try {
          vibeRequirements = await runRequirements(typeof content === 'string' ? content : '', recordWorkflowEvent, project?.projectType);
          narrate(`Locked the spec — building **${vibeRequirements.appName}**.`);
          if (!stopRequested() && shouldRunFrontendDesigner(typeof content === 'string' ? content : '', vibeRequirements)) {
            vibeFrontendDesign = await runFrontendDesign(vibeRequirements, recordWorkflowEvent);
            narrate(`Frontend design brief ready — ${vibeFrontendDesign.components.length} component${vibeFrontendDesign.components.length !== 1 ? 's' : ''} planned.`);
          }
          if (!stopRequested()) {
          vibeArchitecture = await runArchitecture(vibeRequirements, recordWorkflowEvent, vibeFrontendDesign, project?.projectType);
          narrate(`Architecture mapped out — ${vibeArchitecture.sections.length} section${vibeArchitecture.sections.length !== 1 ? 's' : ''}, ${vibeArchitecture.dataModel.length} entit${vibeArchitecture.dataModel.length !== 1 ? 'ies' : 'y'}. Implementing now.`);

          const workflowContext = `\n\n[VIBE WORKFLOW CONTEXT]\nRequirements (from Requirements Agent):\n${JSON.stringify(vibeRequirements, null, 2)}${vibeFrontendDesign ? `\n\nFrontend design brief (from Frontend Designer Agent):\n${JSON.stringify(vibeFrontendDesign, null, 2)}` : ""}\n\nArchitecture (from Architecture Agent):\n${JSON.stringify(vibeArchitecture, null, 2)}\n\nImplement this faithfully. If a frontend design brief is present, treat it as mandatory UI direction for layout, visual system, components, states, responsiveness, and accessibility. A Review Agent will audit your work afterwards; a Patch Agent will fix flagged issues.`;
          const last = aiMessages[aiMessages.length - 1];
          if (last && typeof last.content === 'string') {
            last.content = last.content + workflowContext;
          }
          }
        } catch (workflowErr: any) {
          console.warn('Vibe workflow pre-step failed (continuing with normal agent):', workflowErr?.message);
        }
      }

      try {
        // Continue iterating regardless of client connection — we want the
        // assistant message to be fully written to the DB even if the user
        // closed the tab. We only stop sending SSE writes when disconnected.
        // A user-requested stop (via /api/messages/stop) DOES halt the loop.
        while (iteration < MAX_ITERATIONS && !stopRequested()) {
          iteration++;

          if (iteration > 1) {
            if (clientConnected) {
              safeWrite(`data: ${JSON.stringify({ type: 'iteration_start', iteration })}\n\n`);
            }
            // Compact conversation history if it has grown large. Preserves the most
            // recent turns and summarizes older ones so long agent sessions don't
            // blow the context window or slow down.
            const compaction = compactMessagesIfNeeded(aiMessages, { triggerAt: 40, keepRecent: 16 });
            if (compaction.compacted) {
              aiMessages.length = 0;
              (aiMessages as any[]).push(...compaction.messages);
              console.log(`[agent-loop] Compacted ${compaction.removedTurns} older turns; ${aiMessages.length} messages remain`);
            }
          }

          let iterationText = "";
          let iterationThinking = "";
          const iterationToolCalls: any[] = [];
          const iterationToolResults: { tool: string; args: any; result: any; error?: string }[] = [];

          const PLAN_SYSTEM_PROMPT = `You are InfonexAgent operating in PLAN MODE.

You may use read-only tools to gather context before planning:
- project_map, list_files, search_files, read_file, read_files
- inspect_dependencies
- tinyfish_search
- tinyfish_fetch, fetch_tool, or web_fetch
- tinyfish_browser
- game_design_plan
- read_agent_context

Do NOT write, edit, delete, create checkpoints, restore checkpoints, request secrets, run shell commands, run code, configure workflows, restart apps, verify apps, take screenshots, or otherwise execute/build anything in plan mode.

After you have enough context, produce a clear, actionable plan for what you would do to fulfill the user's request. The plan should:
- Start with a one-sentence summary of the goal.
- Then list concrete numbered steps. Each step should describe what will be done and which files/components are involved.
- Mention any assumptions, risks, or open questions briefly at the end.
- Be concise — focus on the plan, not on implementation details or code.

Wrap your ENTIRE final plan response in <plan>...</plan> tags. Output nothing outside those tags in the final plan response.

If you use tools, do not wrap tool calls in <plan>. Use tools first, then return the <plan> after the tool results are available.

If the user sends new feedback while you are in plan mode, revise the plan accordingly and return an updated <plan>...</plan>. The user will explicitly approve the plan before any execution begins.`;

          const activeSystemPrompt = planMode ? PLAN_SYSTEM_PROMPT : buildSystemPrompt(project?.projectType);
          for await (const chunk of chatWithAIStream(aiMessages, activeSystemPrompt, enableReasoning || false, 4096, mode, false)) {
            if (stopRequested()) break;
            if (chunk.type === 'text') {
              iterationText += chunk.content;
              fullResponse += chunk.content;
              if (clientConnected) {
                safeWrite(`data: ${JSON.stringify({ type: 'chunk', content: chunk.content })}\n\n`);
              }
            } else if (chunk.type === 'thinking') {
              iterationThinking += chunk.content || "";
              fullThinking += chunk.content || "";
              if (clientConnected) {
                safeWrite(`data: ${JSON.stringify({ type: 'thinking', content: chunk.content })}\n\n`);
              }
            } else if (chunk.type === 'action') {
              allActions.push(chunk.data);
              if (clientConnected) {
                safeWrite(`data: ${JSON.stringify({ type: 'action', action: chunk.data })}\n\n`);
              }
            } else if (chunk.type === 'tool_call') {
              iterationToolCalls.push(chunk.data);
            }
          }

          // User pressed Stop — don't start tool execution or another turn.
          if (stopRequested()) break;

          // If no tool calls, AI is done - break the loop
          if (iterationToolCalls.length === 0) {
            const continuationPrompt = getNewAppContinuationPrompt();
            if (continuationPrompt && forcedNewAppContinuationCount < 3) {
              forcedNewAppContinuationCount++;
              (aiMessages as any[]).push({
                role: "assistant" as const,
                content: iterationText.trim() || "(continuing...)",
              });
              (aiMessages as any[]).push({
                role: "user" as const,
                content: continuationPrompt,
              });
              const continuationNotice = '\n\nContinuing from the scaffold to finish the app implementation.\n\n';
              fullResponse += continuationNotice;
              if (clientConnected) {
                safeWrite(`data: ${JSON.stringify({
                  type: 'chunk',
                  content: continuationNotice,
                })}\n\n`);
              }
              continue;
            }
            break;
          }

          // Execute each tool call and collect results for feedback
          for (const toolCallData of iterationToolCalls) {
            if (stopRequested()) break;
            const { name: toolName, arguments: args } = toolCallData;
            let toolResult: any = null;
            let toolError: string | undefined;
            let pendingToolRecord: any | null = null;

            const startSummary = getToolCallSummary(toolName, args);
            if (clientConnected) {
              safeWrite(`data: ${JSON.stringify({
                type: 'tool_start',
                id: toolCallData.id,
                name: toolName,
                summary: startSummary,
                arguments: args,
                displayAfterContentLength: fullResponse.length,
                displayOrder: allToolCalls.length,
              })}\n\n`);
            }

            // If the sandbox was silently recreated (expired) since the last tool call,
            // stop execution immediately so the AI doesn't loop trying to "fix" an empty env.
            if (wasSandboxRecreated(projectId)) {
              toolResult = {
                error: 'SANDBOX_EXPIRED',
                message: 'The sandbox environment has expired and was reset. All files and running processes are gone. You MUST stop immediately — do not try to reinstall packages or recreate files. Tell the user: "Your sandbox has expired. Please click the Recreate button to start a fresh environment, then ask me to rebuild the project."'
              };
              const summary = 'Sandbox expired';
              pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
              allToolCalls.push(pendingToolRecord);
              attachToolDisplayMetadata(pendingToolRecord);
              streamToolComplete({ id: toolCallData.id, name: toolName, summary, arguments: args, result: toolResult });
              iterationToolResults.push({
                tool: toolName,
                args,
                result: toolResult,
                error: toolError,
              });
              continue;
            }

            const permission = evaluateToolPermission(agentFeatureContext, toolName, args || {});
            if (!permission.allowed) {
              toolError = permission.reason || "Tool use denied by project permissions";
              toolResult = { error: toolError, permissionDenied: true };
              const summary = `Permission denied: ${toolName}`;
              pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
              allToolCalls.push(pendingToolRecord);
              attachToolDisplayMetadata(pendingToolRecord);
              streamToolError({ id: toolCallData.id, name: toolName, summary, arguments: args, result: toolResult, error: toolError });
              iterationToolResults.push({
                tool: toolName,
                args,
                result: toolResult,
                error: toolError,
              });
              continue;
            }

            const preHookResults = await runAgentHooks(projectId, agentFeatureContext, "PreToolUse", toolName, args || {});
            const blockingHook = preHookResults.find((hook) => hook.blocked);
            if (blockingHook) {
              toolError = blockingHook.stderr || `PreToolUse hook blocked ${toolName}`;
              toolResult = { error: toolError, hookBlocked: true, hook: blockingHook };
              const summary = `Hook blocked: ${toolName}`;
              pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
              allToolCalls.push(pendingToolRecord);
              attachToolDisplayMetadata(pendingToolRecord);
              streamToolError({ id: toolCallData.id, name: toolName, summary, arguments: args, result: toolResult, error: toolError });
              iterationToolResults.push({
                tool: toolName,
                args,
                result: toolResult,
                error: toolError,
              });
              continue;
            }

            if (planMode && !PLAN_MODE_ALLOWED_TOOLS.has(toolName)) {
              toolError = `Plan mode allows only read-only planning tools. ${toolName} is disabled until the user approves the plan.`;
              toolResult = { error: toolError, planModeBlocked: true };
              const summary = `Plan mode blocked: ${toolName}`;
              pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
              allToolCalls.push(pendingToolRecord);
              attachToolDisplayMetadata(pendingToolRecord);
              streamToolError({ id: toolCallData.id, name: toolName, summary, arguments: args, result: toolResult, error: toolError });
              iterationToolResults.push({
                tool: toolName,
                args,
                result: toolResult,
                error: toolError,
              });
              continue;
            }

            // Phase transition detection
            const detectedPhase = TOOL_PHASES[toolName];
            if (detectedPhase) {
              if (currentPhase !== detectedPhase) {
                if (currentPhase) completePhase();
                startPhase(detectedPhase);
              }
              phaseToolCount++;
            }

            // Read-only tool cache: short-circuit duplicate reads/greps/etc. within a turn.
            const cachedEntry = toolResultCache.get(toolName, args);
            if (cachedEntry) {
              toolResult = cachedEntry.result;
              const summary = `${cachedEntry.summary} (cached)`;
              pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
              allToolCalls.push(pendingToolRecord);
              attachToolDisplayMetadata(pendingToolRecord);
              streamToolComplete({ id: toolCallData.id, name: toolName, summary, arguments: args, result: toolResult });
              iterationToolResults.push({
                tool: toolName,
                args,
                result: toolResult,
                error: toolError,
              });
              continue;
            }

            try {
              if (toolName === 'create_boilerplate') {
                let type = args.type || 'react-vite';
                const validTypes = ['react-vite', 'expo', 'node-express', 'nextjs', 'fastapi', 'django', 'svelte', 'stripe-payment', 'openai-chat', 'auth-system', 'real-time-app', 'email-service', 'database-orm'];
                if (!validTypes.includes(type)) {
                  throw new Error(`Invalid boilerplate type: ${type}`);
                }
                // Mobile projects are always Expo — the agent can't opt out
                // (web boilerplates would break the phone preview + APK build).
                if (project?.projectType === 'mobile' && type !== 'expo') {
                  type = 'expo';
                }
                const { createBoilerplateProject } = await import('./lib/boilerplate');
                await createBoilerplateProject(projectId, type);
                if (type === 'expo') {
                  // Metro must serve the web preview on port 3000 for the
                  // sandbox URL + phone frame to work. Expo also implies a
                  // mobile project even if the user created it as "web" —
                  // promoting it enables the phone frame + Build APK button.
                  await storage.updateProject(projectId, {
                    projectType: 'mobile',
                    workflowCommand: 'npm install && NODE_OPTIONS=--max-old-space-size=1536 CI=1 npx expo start --web --port 3000 --offline',
                  });
                  if (project) project.projectType = 'mobile';
                }
                toolResult = { success: true, filesCreated: true };
                const summary = `Created ${type} boilerplate`;
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'game_design_plan') {
                const { buildGameDesignPlan } = await import("./lib/gameTools");
                const result = buildGameDesignPlan({
                  title: typeof args.title === 'string' ? args.title : undefined,
                  genre: typeof args.genre === 'string' ? args.genre : undefined,
                  engine: typeof args.engine === 'string' ? args.engine : undefined,
                  theme: typeof args.theme === 'string' ? args.theme : undefined,
                  target: typeof args.target === 'string' ? args.target : undefined,
                });
                toolResult = result;
                const summary = `Planned ${result.genre} game for ${result.engine}`;
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'create_game_boilerplate') {
                const { createGameBoilerplateProject } = await import("./lib/gameTools");
                const result = await createGameBoilerplateProject(projectId, {
                  title: typeof args.title === 'string' ? args.title : undefined,
                  genre: typeof args.genre === 'string' ? args.genre : undefined,
                  engine: typeof args.engine === 'string' ? args.engine : undefined,
                });
                await storage.updateProject(projectId, { workflowCommand: 'npm install;npm run dev' });
                toolResult = { ...result, workflowCommand: 'npm install;npm run dev' };
                const summary = `Created ${result.engine} game starter`;
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'write_file') {
                const { path, content } = args;
                if (isPreconfiguredSystemFile(path)) {
                  toolResult = { skipped: true, reason: 'pre-configured in boilerplate' };
                  const summary = `Skipped ${path} (pre-configured in boilerplate)`;
                  pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                  allToolCalls.push(pendingToolRecord);
                } else {
                  toolResult = await persistTextProjectFile(projectId, path, content);
                  const summary = `${toolResult.created ? 'Created' : 'Updated'} ${toolResult.path}`;
                  pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                  allToolCalls.push(pendingToolRecord);
                }

              } else if (toolName === 'write_files') {
                const requestedFiles = Array.isArray(args.files) ? args.files.slice(0, 12) : [];
                if (requestedFiles.length === 0) {
                  throw new Error('write_files requires a non-empty files array.');
                }

                const written: Array<{ path: string; size: number; created: boolean }> = [];
                const skipped: Array<{ path: string; reason: string }> = [];
                const toWrite: Array<{ path: string; content: any }> = [];
                for (const file of requestedFiles) {
                  const filePath = normalizeProjectPath(file?.path);
                  if (!filePath) throw new Error('write_files received a file without a path.');
                  if (isPreconfiguredSystemFile(filePath)) {
                    skipped.push({ path: filePath, reason: 'pre-configured in boilerplate' });
                    continue;
                  }
                  toWrite.push({ path: filePath, content: file?.content });
                }
                // Parallel writes (capped at 8 for E2B rate limits); sandbox +
                // DB writes stay sequential within one file.
                const { mapLimit } = await import('./lib/concurrency');
                const writeResults = await mapLimit(toWrite, 8, (f) =>
                  persistTextProjectFile(projectId, f.path, f.content)
                );
                const writeFailures = writeResults.filter((r) => !r.ok);
                if (writeFailures.length > 0) {
                  throw new Error(
                    `Failed to write ${writeFailures.length} file(s): ` +
                    writeFailures.map((r) => `${r.item.path} (${r.error?.message || r.error})`).join('; ')
                  );
                }
                for (const r of writeResults) {
                  written.push({ path: r.value!.path, size: r.value!.size, created: r.value!.created });
                }

                toolResult = {
                  success: true,
                  written,
                  skipped,
                  count: written.length,
                  skippedCount: skipped.length,
                  codeAddedLines: requestedFiles.reduce((total: number, file: any) => total + (typeof file?.content === 'string' ? countTextLines(file.content) : 0), 0),
                };
                const summary = `Saved ${written.length} file${written.length === 1 ? '' : 's'}${skipped.length ? `, skipped ${skipped.length}` : ''}`;
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'edit_file') {
                const { path, old_str, new_str } = args;
                if (isPreconfiguredSystemFile(path)) {
                  toolResult = { skipped: true, reason: 'pre-configured in boilerplate' };
                  const summary = `Skipped editing ${path} (pre-configured in boilerplate)`;
                  pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                  allToolCalls.push(pendingToolRecord);
                } else {
                  const existingFile = await storage.getFileByPath(projectId, path);
                  if (!existingFile) throw new Error(`File not found: ${path}`);
                  const currentContent = existingFile.content || '';
                  const fileContent = replaceExactContent(currentContent, old_str, new_str, path);
                  await storage.updateFile(existingFile.id, { content: fileContent, size: Buffer.byteLength(fileContent, 'utf-8') });
                  await writeFileToSandbox(projectId, normalizeProjectPath(path), fileContent);
                  toolResult = {
                    success: true,
                    path: normalizeProjectPath(path),
                    codeAddedLines: countTextLines(String(new_str || '')),
                    codeRemovedLines: countTextLines(String(old_str || '')),
                  };
                  const summary = `Edited ${path}`;
                  pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                  allToolCalls.push(pendingToolRecord);
                }

              } else if (toolName === 'edit_files') {
                const requestedEdits = Array.isArray(args.edits) ? args.edits.slice(0, 20) : [];
                if (requestedEdits.length === 0) {
                  throw new Error('edit_files requires a non-empty edits array.');
                }

                const files = await storage.getFilesByProjectId(projectId);
                const fileMap = new Map(files.map((file) => [normalizeProjectPath(file.path), file]));
                const nextContents = new Map<string, { file: any; content: string; edits: number; added: number; removed: number }>();
                const skipped: Array<{ path: string; reason: string }> = [];

                for (const edit of requestedEdits) {
                  const editPath = normalizeProjectPath(edit?.path);
                  if (!editPath) throw new Error('edit_files received an edit without a path.');
                  if (isPreconfiguredSystemFile(editPath)) {
                    skipped.push({ path: editPath, reason: 'pre-configured in boilerplate' });
                    continue;
                  }
                  const file = fileMap.get(editPath);
                  if (!file) throw new Error(`File not found: ${editPath}`);
                  const existing = nextContents.get(editPath);
                  const currentContent = existing?.content ?? file.content ?? '';
                  const fileContent = replaceExactContent(currentContent, edit?.old_str, edit?.new_str, editPath);
                  nextContents.set(editPath, {
                    file,
                    content: fileContent,
                    edits: (existing?.edits || 0) + 1,
                    added: (existing?.added || 0) + countTextLines(String(edit?.new_str || '')),
                    removed: (existing?.removed || 0) + countTextLines(String(edit?.old_str || '')),
                  });
                }

                const edited: Array<{ path: string; edits: number; size: number }> = [];
                let codeAddedLines = 0;
                let codeRemovedLines = 0;
                for (const [editPath, update] of nextContents.entries()) {
                  const size = Buffer.byteLength(update.content, 'utf-8');
                  await storage.updateFile(update.file.id, { content: update.content, size });
                  await writeFileToSandbox(projectId, editPath, update.content);
                  edited.push({ path: editPath, edits: update.edits, size });
                  codeAddedLines += update.added;
                  codeRemovedLines += update.removed;
                }

                toolResult = {
                  success: true,
                  edited,
                  skipped,
                  count: edited.length,
                  skippedCount: skipped.length,
                  codeAddedLines,
                  codeRemovedLines,
                };
                const summary = `Edited ${edited.length} file${edited.length === 1 ? '' : 's'}${skipped.length ? `, skipped ${skipped.length}` : ''}`;
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'edit_file_range') {
                const { path, start_line, end_line, new_str, expected_old_str } = args;
                if (isPreconfiguredSystemFile(path)) {
                  toolResult = { skipped: true, reason: 'pre-configured in boilerplate' };
                  const summary = `Skipped editing ${path} (pre-configured in boilerplate)`;
                  pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                  allToolCalls.push(pendingToolRecord);
                } else {
                  const editPath = normalizeProjectPath(path);
                  const existingFile = await storage.getFileByPath(projectId, editPath);
                  if (!existingFile) throw new Error(`File not found: ${editPath}`);
                  const replacement = replaceLineRangeContent(existingFile.content || '', start_line, end_line, new_str, editPath, expected_old_str);
                  const size = Buffer.byteLength(replacement.content, 'utf-8');
                  await storage.updateFile(existingFile.id, { content: replacement.content, size });
                  await writeFileToSandbox(projectId, editPath, replacement.content);
                  toolResult = {
                    success: true,
                    path: editPath,
                    startLine: replacement.startLine,
                    endLine: replacement.endLine,
                    removedText: replacement.removedText,
                    codeAddedLines: countTextLines(String(new_str || '')),
                    codeRemovedLines: countTextLines(replacement.removedText),
                  };
                  const summary = `Edited ${editPath}:${replacement.startLine}-${replacement.endLine}`;
                  pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                  allToolCalls.push(pendingToolRecord);
                }

              } else if (toolName === 'edit_file_ranges') {
                const requestedEdits = Array.isArray(args.edits) ? args.edits.slice(0, 20) : [];
                if (requestedEdits.length === 0) {
                  throw new Error('edit_file_ranges requires a non-empty edits array.');
                }

                const files = await storage.getFilesByProjectId(projectId);
                const fileMap = new Map(files.map((file) => [normalizeProjectPath(file.path), file]));
                const nextContents = new Map<string, { file: any; content: string; edits: Array<{ startLine: number; endLine: number; removedText: string; addedLines: number }> }>();
                const skipped: Array<{ path: string; reason: string }> = [];

                for (const edit of requestedEdits) {
                  const editPath = normalizeProjectPath(edit?.path);
                  if (!editPath) throw new Error('edit_file_ranges received an edit without a path.');
                  if (isPreconfiguredSystemFile(editPath)) {
                    skipped.push({ path: editPath, reason: 'pre-configured in boilerplate' });
                    continue;
                  }
                  const file = fileMap.get(editPath);
                  if (!file) throw new Error(`File not found: ${editPath}`);
                  const existing = nextContents.get(editPath);
                  const currentContent = existing?.content ?? file.content ?? '';
                  const replacement = replaceLineRangeContent(currentContent, edit?.start_line, edit?.end_line, edit?.new_str, editPath, edit?.expected_old_str);
                  const edits = existing?.edits ? [...existing.edits] : [];
                  edits.push({
                    startLine: replacement.startLine,
                    endLine: replacement.endLine,
                    removedText: replacement.removedText,
                    addedLines: countTextLines(String(edit?.new_str || '')),
                  });
                  nextContents.set(editPath, { file, content: replacement.content, edits });
                }

                const edited: Array<{ path: string; edits: number; size: number; removedText: string }> = [];
                let codeAddedLines = 0;
                let codeRemovedLines = 0;
                for (const [editPath, update] of nextContents.entries()) {
                  const size = Buffer.byteLength(update.content, 'utf-8');
                  await storage.updateFile(update.file.id, { content: update.content, size });
                  await writeFileToSandbox(projectId, editPath, update.content);
                  const removedText = update.edits.map((edit) => edit.removedText).join('\n');
                  edited.push({ path: editPath, edits: update.edits.length, size, removedText });
                  codeAddedLines += update.edits.reduce((total, edit) => total + edit.addedLines, 0);
                  codeRemovedLines += countTextLines(removedText);
                }

                toolResult = {
                  success: true,
                  edited,
                  skipped,
                  count: edited.length,
                  skippedCount: skipped.length,
                  codeAddedLines,
                  codeRemovedLines,
                };
                const summary = `Edited ${edited.length} file${edited.length === 1 ? '' : 's'} by line range${skipped.length ? `, skipped ${skipped.length}` : ''}`;
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'delete_file') {
                const { path } = args;
                if (isPreconfiguredSystemFile(path)) {
                  toolResult = { skipped: true, reason: 'required system file' };
                  const summary = `Skipped deleting ${path} (required system file)`;
                  pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                  allToolCalls.push(pendingToolRecord);
                } else {
                  const existingFile = await storage.getFileByPath(projectId, path);
                  if (existingFile) {
                    await deleteFileFromSandbox(projectId, path);
                    await storage.deleteFile(existingFile.id);
                    toolResult = { success: true, deleted: path, deletedContent: existingFile.content || '' };
                  } else {
                    toolResult = { success: false, error: `File ${path} not found` };
                  }
                  const summary = existingFile ? `Deleted ${path}` : `File ${path} not found`;
                  pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                  allToolCalls.push(pendingToolRecord);
                }

              } else if (toolName === 'list_files') {
                const files = await storage.getFilesByProjectId(projectId);
                const fileList = files.map(f => ({ path: f.path, size: f.size }));
                toolResult = { files: fileList };
                const summary = `Listed ${files.length} files`;
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: fileList };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'search_files') {
                const results = await searchProjectFiles(
                  projectId,
                  String(args.query || ''),
                  typeof args.max_results === 'number' ? args.max_results : 20,
                );
                toolResult = { query: args.query, results, count: results.length };
                const summary = `Found ${results.length} file match${results.length === 1 ? '' : 'es'} for "${args.query || ''}"`;
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'grep_code') {
                const result = await grepProjectFiles(projectId, {
                  query: args.query,
                  regex: args.regex,
                  caseSensitive: args.case_sensitive,
                  includePaths: args.include_paths,
                  excludePaths: args.exclude_paths,
                  contextLines: args.context_lines,
                  maxResults: args.max_results,
                  maxMatchesPerFile: args.max_matches_per_file,
                });
                toolResult = result;
                const summary = `Found ${result.returned} code match${result.returned === 1 ? '' : 'es'} for "${args.query || ''}"`;
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'project_map') {
                const result = await buildProjectMap(projectId, {
                  maxFiles: args.max_files,
                  includeSnippets: args.include_snippets,
                });
                toolResult = result;
                const summary = `Mapped ${result.fileCount} project file${result.fileCount === 1 ? '' : 's'}`;
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'symbol_outline') {
                const result = await buildSymbolOutline(projectId, {
                  paths: args.paths,
                  query: args.query,
                  maxFiles: args.max_files,
                  maxSymbols: args.max_symbols,
                });
                toolResult = result;
                const summary = `Outlined ${result.symbolCount} project symbol${result.symbolCount === 1 ? '' : 's'}`;
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'project_health') {
                const result = await analyzeProjectHealth(projectId);
                toolResult = result;
                const recommendationCount = Array.isArray(result.recommendations) ? result.recommendations.length : 0;
                const summary = `Checked project health${recommendationCount ? ` — ${recommendationCount} recommendation${recommendationCount === 1 ? '' : 's'}` : ''}`;
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'read_files') {
                const result = await readProjectFiles(projectId, args.paths, args.max_chars_per_file);
                toolResult = result;
                const readableCount = result.files.filter((file: any) => file?.readable).length;
                const summary = `Read ${readableCount} project file${readableCount === 1 ? '' : 's'}`;
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'read_file_range') {
                const result = await readProjectFileRanges(projectId, args.ranges, args.max_chars_per_range);
                toolResult = result;
                const readableCount = result.ranges.filter((range: any) => range?.readable).length;
                const summary = `Read ${readableCount} file range${readableCount === 1 ? '' : 's'}`;
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'inspect_dependencies') {
                const result = await inspectProjectDependencies(projectId, args.packages);
                toolResult = result;
                const summary = result.hasPackageJson
                  ? `Inspected ${result.dependencyCount + result.devDependencyCount + result.optionalDependencyCount} dependencies`
                  : 'No package.json found';
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'tinyfish_search' || toolName === 'serper_web_search') {
                const query = String(args.query || '').trim();
                if (!query) throw new Error("tinyfish_search requires a non-empty query.");
                const result = await tinyfishSearch(
                  query,
                  typeof args.limit === 'number' ? args.limit : 5,
                );
                toolResult = {
                  ...result,
                  count: result.results.length,
                };
                const summary = `Found ${result.results.length} web result${result.results.length === 1 ? '' : 's'} for "${query}"`;
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'tinyfish_fetch') {
                const urls = Array.isArray(args.urls) ? args.urls.map((url: any) => String(url)) : [];
                const result = await tinyfishFetch(
                  urls,
                  typeof args.max_chars === 'number' ? args.max_chars : 12000,
                );
                toolResult = result;
                const summary = `Fetched ${result.pages.length} URL${result.pages.length === 1 ? '' : 's'} with TinyFish`;
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'web_fetch' || toolName === 'fetch_tool') {
                const result = await tinyfishFetch(
                  [String(args.url || '')],
                  typeof args.max_chars === 'number' ? args.max_chars : 12000,
                );
                const page = result.pages[0];
                toolResult = page;
                const summary = `Fetched ${page?.title || page?.finalUrl || args.url}`;
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'tinyfish_browser') {
                const result = await createTinyfishBrowserSession(
                  typeof args.url === 'string' ? args.url : undefined,
                );
                toolResult = result;
                const summary = result.url
                  ? `Created TinyFish browser session for ${result.url}`
                  : 'Created TinyFish browser session';
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'read_file') {
                const { path } = args;
                const existingFile = await storage.getFileByPath(projectId, path);
                if (!existingFile) throw new Error(`File not found: ${path}`);
                const fileContent = existingFile.content || '';
                toolResult = { content: fileContent, path };
                const summary = `Read ${path} (${fileContent.length} characters)`;
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: { content: fileContent, path } };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'read_agent_context') {
                agentFeatureContext = await loadAgentFeatureContext(projectId);
                const item = getAgentContextItem(
                  agentFeatureContext,
                  String(args.kind || 'summary'),
                  typeof args.name === 'string' ? args.name : undefined,
                );
                toolResult = { kind: args.kind, name: args.name || null, context: item || null };
                const summary = `Read agent context: ${args.kind}${args.name ? `/${args.name}` : ''}`;
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'create_checkpoint') {
                const checkpoint = await createProjectCheckpoint(
                  projectId,
                  typeof args.label === 'string' ? args.label : 'Manual checkpoint',
                  typeof args.reason === 'string' ? args.reason : 'Created by InfonexAgent',
                );
                agentFeatureContext = await loadAgentFeatureContext(projectId);
                toolResult = checkpoint;
                const summary = `Created Checkpoint`;
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'restore_checkpoint') {
                const restored = await restoreProjectCheckpoint(
                  projectId,
                  String(args.checkpoint_id || ''),
                  Boolean(args.clean),
                );
                agentFeatureContext = await loadAgentFeatureContext(projectId);
                toolResult = restored;
                const summary = `Restored checkpoint ${restored.id}`;
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'update_memory') {
                const entry = String(args.entry || '').trim();
                if (!entry) throw new Error('update_memory requires a non-empty entry');
                const memoryFile = await appendAgentMemory(
                  projectId,
                  entry,
                  typeof args.heading === 'string' ? args.heading : 'Session Note',
                );
                agentFeatureContext = await loadAgentFeatureContext(projectId);
                toolResult = {
                  success: true,
                  path: memoryFile.path,
                  size: memoryFile.size,
                };
                const summary = `Updated project memory`;
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'delegate_subagent') {
                agentFeatureContext = await loadAgentFeatureContext(projectId);
                const subagentResult = await runSubagent(
                  projectId,
                  agentFeatureContext,
                  String(args.agent || 'explore'),
                  String(args.prompt || 'Analyze the current project and report useful findings.'),
                  mode,
                );
                toolResult = subagentResult;
                const summary = `Subagent ${subagentResult.agent} completed`;
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'code_review') {
                agentFeatureContext = await loadAgentFeatureContext(projectId);
                const changedFiles = collectChangedFiles(allToolCalls);
                const focus = String(args.focus || '').trim();
                const subagentResult = await runSubagent(
                  projectId,
                  agentFeatureContext,
                  'code-reviewer',
                  [
                    'Review the current project/code with a bug-risk-testing focus.',
                    focus ? `Focus: ${focus}` : '',
                    changedFiles.length ? `Changed files this turn: ${changedFiles.join(', ')}` : '',
                    'Lead with findings ordered by severity. Include file paths and concrete fixes. If no issues are found, say so and list remaining test gaps.',
                  ].filter(Boolean).join('\n'),
                  mode,
                );
                toolResult = { ...subagentResult, focus: focus || null, changedFiles };
                const summary = 'Code review completed';
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'security_review') {
                agentFeatureContext = await loadAgentFeatureContext(projectId);
                const changedFiles = collectChangedFiles(allToolCalls);
                const focus = String(args.focus || '').trim();
                const subagentResult = await runSubagent(
                  projectId,
                  agentFeatureContext,
                  'security-reviewer',
                  [
                    'Run a security-focused review of the current project/code.',
                    focus ? `Focus: ${focus}` : '',
                    changedFiles.length ? `Changed files this turn: ${changedFiles.join(', ')}` : '',
                    'Check auth, authorization, secrets, injection, unsafe shell/network behavior, browser automation risk, and data exposure. Lead with concrete findings; say if no issues are found.',
                  ].filter(Boolean).join('\n'),
                  mode,
                );
                toolResult = { ...subagentResult, focus: focus || null, changedFiles };
                const summary = 'Security review completed';
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'run_tests') {
                const result = await inferAndRunTests(
                  projectId,
                  typeof args.command === 'string' ? args.command : undefined,
                );
                toolResult = result;
                const summary = result.exitCode === 0
                  ? `Verification passed: ${result.command}`
                  : `Verification failed (${result.exitCode}): ${result.command}`;
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'self_review') {
                const changedFiles = Array.isArray(args.changed_files)
                  ? args.changed_files.map((file: any) => String(file || '').trim()).filter(Boolean).slice(0, 40)
                  : collectChangedFiles(allToolCalls).slice(0, 40);
                const checks = Array.isArray(args.checks)
                  ? args.checks.map((check: any) => String(check || '').trim()).filter(Boolean).slice(0, 20)
                  : [];
                const risks = Array.isArray(args.risks)
                  ? args.risks.map((risk: any) => String(risk || '').trim()).filter(Boolean).slice(0, 20)
                  : [];
                toolResult = {
                  success: true,
                  summary: String(args.summary || 'Reviewed implemented changes.').slice(0, 1000),
                  changedFiles,
                  checks,
                  risks,
                  verification: typeof args.verification === 'string' ? args.verification.slice(0, 1000) : '',
                };
                const summary = `Reviewed ${changedFiles.length} changed file${changedFiles.length === 1 ? '' : 's'}`;
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'use_skill') {
                const { loadSkill } = await import('./lib/skills');
                const skillName = String(args.name || '').trim();
                const skillResource = typeof args.resource === 'string' && args.resource.trim()
                  ? args.resource.trim()
                  : undefined;
                toolResult = loadSkill(skillName, skillResource);
                const summary = toolResult.success
                  ? (skillResource ? `Loaded skill resource ${skillName}/${skillResource}` : `Loaded skill: ${skillName}`)
                  : `Skill load failed: ${skillName}`;
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'run_shell') {
                const { command } = args;
                const isServerCommand = command.includes('python -m http.server') ||
                  command.includes('npm start') ||
                  command.includes('npm run dev') ||
                  command.includes('node ') ||
                  command.match(/python\s+.*\.py/) ||
                  command.includes('flask run') ||
                  command.includes('streamlit run');

                if (isServerCommand) {
                  startWorkflowCommand(projectId, command).catch(err =>
                    console.error('Background command error:', err)
                  );
                  await storage.updateProject(projectId, { workflowCommand: command });
                  toolResult = { stdout: 'Server started in background (logs: /tmp/devserver.log)', stderr: '', exitCode: 0 };
                  const summary = `Started: ${command}`;
                  pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                  allToolCalls.push(pendingToolRecord);
                } else {
                  const result = await Promise.race([
                    executeShellCommand(projectId, command),
                    new Promise<any>((_, reject) => setTimeout(() => reject(new Error('Command timeout')), 30000))
                  ]).catch(err => ({
                    stdout: '',
                    stderr: err.message === 'Command timeout' ? 'Command timed out (running in background)' : err.message,
                    exitCode: err.message === 'Command timeout' ? 0 : 1
                  }));
                  // Persist files the command created in the sandbox (downloads,
                  // generators, unzips) so they survive sandbox recreation.
                  let persistedFiles: string[] = [];
                  if (result.exitCode === 0 && !String(result.stderr || '').includes('Command timed out')) {
                    try {
                      persistedFiles = (await syncSandboxFilesToStorage(projectId)).synced;
                    } catch (syncErr: any) {
                      console.error('[SandboxSync] run_shell sync failed:', syncErr?.message || syncErr);
                    }
                  }
                  toolResult = persistedFiles.length ? { ...result, persistedFiles } : result;
                  const summary = persistedFiles.length
                    ? `Ran shell: ${command} (saved ${persistedFiles.length} file${persistedFiles.length === 1 ? '' : 's'} to project)`
                    : `Ran shell: ${command}`;
                  pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                  allToolCalls.push(pendingToolRecord);
                }

              } else if (toolName === 'run_code') {
                const { code, language } = args;
                const result = await executeCode(projectId, code, language);
                let persistedFiles: string[] = [];
                if (result.exitCode === 0) {
                  try {
                    persistedFiles = (await syncSandboxFilesToStorage(projectId)).synced;
                  } catch (syncErr: any) {
                    console.error('[SandboxSync] run_code sync failed:', syncErr?.message || syncErr);
                  }
                }
                toolResult = persistedFiles.length ? { ...result, persistedFiles } : result;
                const summary = `Executed ${language} code${persistedFiles.length ? ` (saved ${persistedFiles.length} file${persistedFiles.length === 1 ? '' : 's'} to project)` : ''}`;
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'git_status') {
                const { gitStatus } = await import('./lib/devTools');
                toolResult = await gitStatus(projectId);
                const summary = `Git status: ${toolResult.branch}`;
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'git_diff') {
                const { gitDiff } = await import('./lib/devTools');
                toolResult = await gitDiff(projectId, { path: typeof args.path === 'string' ? args.path : undefined, staged: args.staged === true });
                const summary = `Git diff${args.path ? `: ${args.path}` : ''}`;
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'git_log') {
                const { gitLog } = await import('./lib/devTools');
                toolResult = await gitLog(projectId, { count: typeof args.count === 'number' ? args.count : undefined, path: typeof args.path === 'string' ? args.path : undefined });
                const summary = 'Viewed git history';
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'http_request') {
                const { httpRequest } = await import('./lib/devTools');
                toolResult = await httpRequest({
                  url: String(args.url || ''),
                  method: typeof args.method === 'string' ? args.method : undefined,
                  headers: args.headers && typeof args.headers === 'object' ? args.headers : undefined,
                  body: typeof args.body === 'string' ? args.body : undefined,
                  timeout_ms: typeof args.timeout_ms === 'number' ? args.timeout_ms : undefined,
                });
                const summary = `${(args.method || 'GET').toUpperCase()} ${args.url} → ${toolResult.status}`;
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'run_lint') {
                const { runLint } = await import('./lib/devTools');
                toolResult = await runLint(projectId, typeof args.path === 'string' ? args.path : undefined);
                const summary = toolResult.passed ? `Lint passed (${toolResult.tool})` : `Lint found issues (${toolResult.tool})`;
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'format_code') {
                const { formatCode } = await import('./lib/devTools');
                toolResult = await formatCode(projectId, typeof args.path === 'string' ? args.path : undefined);
                const summary = toolResult.success ? 'Formatted code' : 'Format failed';
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'configure_workflow') {
                const { command } = args;
                await storage.updateProject(projectId, { workflowCommand: command });
                toolResult = { command, message: 'Workflow command saved.' };
                const summary = `Configured workflow: ${command}`;
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'restart_application') {
                const proj = await storage.getProject(projectId);
                const cmd = proj?.workflowCommand;
                if (!cmd) {
                  toolResult = {
                    success: false,
                    error: 'NO_WORKFLOW',
                    message: 'No workflow command is configured. Call configure_workflow first (typically with "npm install;npm run dev"), then call restart_application again.',
                  };
                  const summary = 'Restart skipped — no workflow configured';
                  pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                  allToolCalls.push(pendingToolRecord);
                } else {
                  const { executeShellCommand: execCmd, startWorkflowCommand: startWorkflow } = await import("./lib/e2b");
                  const cleanupCommand = "fuser -k 3000/tcp 2>/dev/null; pkill -f 'vite' 2>/dev/null; pkill -f 'npm run dev' 2>/dev/null; pkill -f 'node .*server' 2>/dev/null; true";
                  // Best-effort: kill any existing dev server bound to port 3000
                  // and any leftover node/vite processes from the previous run.
                  const cleanupResult = await execCmd(projectId, cleanupCommand).catch((err: any) => ({
                    stdout: '',
                    stderr: err?.message || 'Cleanup command failed',
                    exitCode: 1,
                  }));
                  // Launch the workflow detached with output captured to
                  // /tmp/devserver.log so verify_app can surface real errors.
                  startWorkflow(projectId, cmd).catch(err =>
                    console.error('restart_application background error:', err)
                  );
                  toolResult = {
                    success: true,
                    command: cmd,
                    cleanupCommand,
                    cleanupStdout: cleanupResult.stdout || '',
                    cleanupStderr: cleanupResult.stderr || '',
                    cleanupExitCode: cleanupResult.exitCode ?? 0,
                    stdout: `Started workflow in background:\n${cmd}`,
                    stderr: cleanupResult.stderr || '',
                    exitCode: cleanupResult.exitCode ?? 0,
                    message: `Restarted application with: ${cmd}. The dev server is starting in the background. Wait a moment, then call verify_app to confirm it's responding.`,
                  };
                  const summary = `Restarted application`;
                  pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                  allToolCalls.push(pendingToolRecord);
                }

              } else if (toolName === 'verify_app') {
                const { executeShellCommand: execCmd } = await import("./lib/e2b");
                // Poll inside the sandbox instead of a fixed sleep + single probe:
                // check every 2s for up to ~44s, exiting the moment the dev server
                // responds. Slow toolchains (Metro, Next) get the time they need,
                // fast ones (Vite) pass in seconds.
                const pollCmd = 'code=000; for i in $(seq 1 22); do code=$(curl -s -o /dev/null -w "%{http_code}" -m 5 http://localhost:3000 2>/dev/null || echo 000); case "$code" in 2*|3*|4*) break;; esac; sleep 2; done; echo "$code"';
                const healthCheck = await Promise.race([
                  execCmd(projectId, pollCmd),
                  new Promise<any>((_, reject) => setTimeout(() => reject(new Error('Health check timeout')), 60000))
                ]).catch(() => ({ stdout: '000', stderr: '', exitCode: 1 }));

                const httpCode = parseInt((healthCheck.stdout || '000').trim().split('\n').pop() || '0', 10) || 0;
                const isRunning = httpCode >= 200 && httpCode < 500;

                let pageTitle = '';
                let devServerLogs = '';
                if (isRunning) {
                  const titleCheck = await execCmd(projectId, 'curl -s http://localhost:3000 2>/dev/null | grep -oP "(?<=<title>)[^<]+" | head -1').catch(() => ({ stdout: '', stderr: '', exitCode: 1 }));
                  pageTitle = (titleCheck.stdout || '').trim();
                } else {
                  // Surface the dev server's own output so the model can fix the
                  // actual startup error instead of guessing.
                  const logCheck = await execCmd(projectId, 'tail -n 30 /tmp/devserver.log 2>/dev/null || true').catch(() => ({ stdout: '', stderr: '', exitCode: 1 }));
                  devServerLogs = (logCheck.stdout || '').trim();
                }

                // Prefer the branded preview URL — the raw E2B host changes on
                // every recreation and leaks provider branding into the chat.
                const rawUrl = await getSandboxUrl(projectId, 3000).catch(() => '');
                const verifyProject = await storage.getProject(projectId).catch(() => null);
                const previewUrl = (verifyProject && await getPublicPreviewUrl(verifyProject).catch(() => null)) || rawUrl;
                let screenshotCheck: any = null;
                if (isRunning) {
                  const { takeSandboxScreenshot } = await import("./lib/e2b");
                  screenshotCheck = await takeSandboxScreenshot(projectId, previewUrl !== rawUrl ? previewUrl : undefined);
                }
                const verifiedHttpStatus = screenshotCheck?.httpStatus || httpCode;
                const verifiedPageTitle = pageTitle || screenshotCheck?.pageTitle || null;

                toolResult = {
                  isRunning,
                  httpStatus: verifiedHttpStatus,
                  pageTitle: verifiedPageTitle,
                  previewUrl,
                  hasScreenshot: !!screenshotCheck?.screenshot,
                  screenshotProvider: screenshotCheck?.screenshotProvider || null,
                  screenshotUrl: screenshotCheck?.screenshotUrl || previewUrl || null,
                  processes: screenshotCheck?.processes || '',
                  recentErrors: screenshotCheck?.recentErrors || devServerLogs || '',
                  error: screenshotCheck?.error || null,
                  _screenshotBase64: screenshotCheck?.screenshot || null,
                  message: isRunning
                    ? `App is live and responding (HTTP ${verifiedHttpStatus})${verifiedPageTitle ? ` — "${verifiedPageTitle}"` : ''}.${screenshotCheck?.screenshot ? ' Screenshot captured for visual review.' : ''} Preview URL: ${previewUrl}`
                    : `App is not responding on port 3000 (HTTP ${httpCode}) after waiting up to 45s.${devServerLogs ? ` Dev server log (last 30 lines):\n${devServerLogs}` : ' No dev server log found — the workflow command may not have started.'}`,
                };
                const summary = isRunning
                  ? `App verified: running (HTTP ${verifiedHttpStatus})${screenshotCheck?.screenshot ? ' — screenshot captured' : ''}`
                  : `App not responding (HTTP ${httpCode})`;
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'take_screenshot') {
                const { takeSandboxScreenshot } = await import("./lib/e2b");
                const screenshotResult = await takeSandboxScreenshot(projectId);
                toolResult = {
                  isServerRunning: screenshotResult.isServerRunning,
                  httpStatus: screenshotResult.httpStatus,
                  pageTitle: screenshotResult.pageTitle,
                  hasScreenshot: !!screenshotResult.screenshot,
                  screenshotProvider: screenshotResult.screenshotProvider,
                  screenshotUrl: screenshotResult.screenshotUrl,
                  processes: screenshotResult.processes,
                  recentErrors: screenshotResult.recentErrors,
                  error: screenshotResult.error,
                  _screenshotBase64: screenshotResult.screenshot,
                };
                const summary = screenshotResult.isServerRunning
                  ? `App is running (HTTP ${screenshotResult.httpStatus})${screenshotResult.screenshot ? ' — screenshot captured' : ''}`
                  : `App not responding on port 3000 (HTTP ${screenshotResult.httpStatus ?? 'N/A'})`;
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'sketchfab_search') {
                const { searchModels } = await import("./lib/sketchfab");
                const results = await searchModels({
                  query: args.query,
                  tags: args.tags,
                  categories: args.categories,
                  downloadable: args.downloadable,
                  limit: args.limit,
                });
                toolResult = { results, count: results.length };
                const summary = `Found ${results.length} Sketchfab model${results.length === 1 ? "" : "s"}${args.query ? ` for "${args.query}"` : ""}`;
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'sketchfab_model_details') {
                const { getModel } = await import("./lib/sketchfab");
                const model = await getModel(args.modelId);
                toolResult = model;
                const summary = `Got details for "${model.name}"`;
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'sketchfab_download') {
                const { downloadModelAndPersist } = await import("./lib/sketchfab");
                const result = await downloadModelAndPersist({
                  projectId,
                  modelId: args.modelId,
                  format: args.format,
                  targetDir: args.targetDir,
                });
                toolResult = { success: true, ...result };
                const summary = `Downloaded "${result.modelName}" — ${result.files.length} file${result.files.length === 1 ? "" : "s"}, ${result.totalBytes} bytes → ${result.targetDir}`;
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if (toolName === 'request_secrets') {
                const requested: Array<{ name: string; description?: string }> =
                  Array.isArray(args.keys) ? args.keys : [];
                const reason: string = typeof args.reason === 'string' ? args.reason : '';
                const validKeys = requested
                  .filter((k) => k && typeof k.name === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(k.name))
                  .map((k) => ({ name: k.name, description: k.description || '' }));

                if (validKeys.length === 0) {
                  toolResult = { success: false, error: 'No valid keys requested' };
                  const summary = 'No valid environment variable names were provided';
                  pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                  allToolCalls.push(pendingToolRecord);
                } else {
                  const envFile = await storage.getFileByPath(projectId, '.env');
                  const existingContent = envFile?.content || '';
                  const existingMap = parseEnv(existingContent);
                  const keysWithStatus = validKeys.map((k) => ({
                    ...k,
                    alreadySet: Object.prototype.hasOwnProperty.call(existingMap, k.name),
                  }));

                  const { requestId, promise } = createSecretsRequest(projectId, {
                    keys: keysWithStatus,
                    reason,
                  });
                  const secretsRequest = listPendingSecretsRequests(projectId).find((request) => request.requestId === requestId);
                  if (clientConnected) {
                    safeWrite(`data: ${JSON.stringify({
                      type: 'secrets_request',
                      requestId,
                      projectId,
                      keys: keysWithStatus,
                      reason,
                      createdAt: secretsRequest?.createdAt,
                      expiresAt: secretsRequest?.expiresAt,
                    })}\n\n`);
                  }

                  const values = await promise;

                  if (!values) {
                    toolResult = { success: false, cancelled: true, error: 'User did not provide secrets (timed out or skipped). Continue without these values or ask again only if essential.' };
                    const summary = 'Secret request timed out or was skipped';
                    pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                    allToolCalls.push(pendingToolRecord);
                  } else {
                    const filtered: Record<string, string> = {};
                    for (const k of validKeys) {
                      if (Object.prototype.hasOwnProperty.call(values, k.name) && typeof values[k.name] === 'string' && values[k.name].length > 0) {
                        filtered[k.name] = values[k.name];
                      }
                    }
                    const merged = mergeEnv(existingContent, filtered);
                    if (envFile) {
                      await storage.updateFile(envFile.id, { content: merged, size: Buffer.byteLength(merged, 'utf-8') });
                    } else {
                      await storage.createFile({ projectId, path: '.env', content: merged, size: Buffer.byteLength(merged, 'utf-8') });
                    }
                    try { await writeFileToSandbox(projectId, '.env', merged); } catch (e) { console.warn('write .env to sandbox failed:', (e as any)?.message); }

                    const savedKeys = Object.keys(filtered);
                    const skipped = validKeys.filter(k => !savedKeys.includes(k.name)).map(k => k.name);
                    toolResult = {
                      success: true,
                      saved: savedKeys,
                      skipped,
                      message: `${savedKeys.length} secret(s) saved to .env (existing keys preserved). The dev server may need a restart to pick them up.`
                    };
                    const summary = savedKeys.length
                      ? `Saved ${savedKeys.length} secret${savedKeys.length > 1 ? 's' : ''} to .env (${savedKeys.join(', ')})`
                      : 'User skipped all requested secrets';
                    pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                    allToolCalls.push(pendingToolRecord);
                  }
                }

              } else if (toolName === 'copy_attachment_to_sandbox') {
                const { attachment_url, destination_path } = args;
                if (!attachment_url || !destination_path) {
                  throw new Error('Both attachment_url and destination_path are required');
                }

                const sandbox = await getOrCreateSandbox(projectId);

                // Handle data: URLs (base64 encoded)
                if (attachment_url.startsWith('data:')) {
                  const matches = attachment_url.match(/^data:([^;]+);base64,(.+)$/);
                  if (!matches) {
                    throw new Error('Invalid data URL format');
                  }
                  const base64Data = matches[2];
                  const binaryData = Buffer.from(base64Data, 'base64');
                  const binaryArrayBuffer = binaryData.buffer.slice(
                    binaryData.byteOffset,
                    binaryData.byteOffset + binaryData.byteLength,
                  ) as ArrayBuffer;

                  // Ensure directory exists
                  const dir = destination_path.includes('/')
                    ? destination_path.substring(0, destination_path.lastIndexOf('/'))
                    : '';
                  if (dir) {
                    await sandbox.commands.run(`mkdir -p "/home/user/${dir}"`);
                  }

                  // Write binary file to sandbox
                  await sandbox.files.write(`/home/user/${destination_path}`, binaryArrayBuffer);

                  toolResult = {
                    success: true,
                    path: destination_path,
                    size: binaryData.length,
                    message: `Copied attachment to ${destination_path} (${binaryData.length} bytes)`,
                  };
                } else {
                  // For regular URLs, download and write
                  try {
                    const response = await fetch(attachment_url);
                    if (!response.ok) throw new Error(`Failed to fetch attachment: HTTP ${response.status}`);
                    const arrayBuffer = await response.arrayBuffer();
                    const buffer = Buffer.from(arrayBuffer);

                    const dir = destination_path.includes('/')
                      ? destination_path.substring(0, destination_path.lastIndexOf('/'))
                      : '';
                    if (dir) {
                      await sandbox.commands.run(`mkdir -p "/home/user/${dir}"`);
                    }

                    await sandbox.files.write(`/home/user/${destination_path}`, arrayBuffer);

                    toolResult = {
                      success: true,
                      path: destination_path,
                      size: buffer.length,
                      message: `Copied attachment to ${destination_path} (${buffer.length} bytes)`,
                    };
                  } catch (fetchErr: any) {
                    throw new Error(`Failed to copy attachment: ${fetchErr.message}`);
                  }
                }

                const summary = `Copied attachment to ${destination_path}`;
                pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                allToolCalls.push(pendingToolRecord);

              } else if ((MCP_COMPAT_TOOL_NAMES as readonly string[]).includes(toolName)) {
                const compat = await runMcpCompatTool(toolName, args || {}, {
                  projectId,
                  persistTextFile: persistTextProjectFile,
                  replaceExactContent,
                  replaceLineRangeContent,
                });

                if (toolName === 'ask_secrets' && compat.result?.forwardToRequestSecrets) {
                  const requested = Array.isArray(compat.result.keys) ? compat.result.keys : [];
                  const reason = typeof compat.result.reason === 'string' ? compat.result.reason : '';
                  const validKeys = requested
                    .filter((k: any) => k && typeof k.name === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(k.name))
                    .map((k: any) => ({ name: k.name, description: k.description || '' }));

                  if (validKeys.length === 0) {
                    toolResult = { success: false, error: 'No valid keys requested' };
                    const summary = 'No valid environment variable names were provided';
                    pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                    allToolCalls.push(pendingToolRecord);
                  } else {
                    const envFile = await storage.getFileByPath(projectId, '.env');
                    const existingContent = envFile?.content || '';
                    const existingMap = parseEnv(existingContent);
                    const keysWithStatus = validKeys.map((k: any) => ({
                      ...k,
                      alreadySet: Object.prototype.hasOwnProperty.call(existingMap, k.name),
                    }));

                    const { requestId, promise } = createSecretsRequest(projectId, {
                      keys: keysWithStatus,
                      reason,
                    });
                    const secretsRequest = listPendingSecretsRequests(projectId).find((request) => request.requestId === requestId);
                    if (clientConnected) {
                      safeWrite(`data: ${JSON.stringify({
                        type: 'secrets_request',
                        requestId,
                        projectId,
                        keys: keysWithStatus,
                        reason,
                        createdAt: secretsRequest?.createdAt,
                        expiresAt: secretsRequest?.expiresAt,
                      })}\n\n`);
                    }

                    const values = await promise;

                    if (!values) {
                      toolResult = { success: false, cancelled: true, error: 'User did not provide secrets (timed out or skipped). Continue without these values or ask again only if essential.' };
                      const summary = 'Secret request timed out or was skipped';
                      pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                      allToolCalls.push(pendingToolRecord);
                    } else {
                      const filtered: Record<string, string> = {};
                      for (const k of validKeys) {
                        if (Object.prototype.hasOwnProperty.call(values, k.name) && typeof values[k.name] === 'string' && values[k.name].length > 0) {
                          filtered[k.name] = values[k.name];
                        }
                      }
                      const merged = mergeEnv(existingContent, filtered);
                      if (envFile) {
                        await storage.updateFile(envFile.id, { content: merged, size: Buffer.byteLength(merged, 'utf-8') });
                      } else {
                        await storage.createFile({ projectId, path: '.env', content: merged, size: Buffer.byteLength(merged, 'utf-8') });
                      }
                      try { await writeFileToSandbox(projectId, '.env', merged); } catch (e) { console.warn('write .env to sandbox failed:', (e as any)?.message); }

                      const savedKeys = Object.keys(filtered);
                      const skipped = validKeys.filter((k: any) => !savedKeys.includes(k.name)).map((k: any) => k.name);
                      toolResult = {
                        success: true,
                        saved: savedKeys,
                        skipped,
                        message: `${savedKeys.length} secret(s) saved to .env (existing keys preserved). The dev server may need a restart to pick them up.`
                      };
                      const summary = savedKeys.length
                        ? `Saved ${savedKeys.length} secret${savedKeys.length > 1 ? 's' : ''} to .env (${savedKeys.join(', ')})`
                        : 'User skipped all requested secrets';
                      pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary, result: toolResult };
                      allToolCalls.push(pendingToolRecord);
                    }
                  }
                } else {
                  toolResult = compat.result;
                  pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary: compat.summary, result: toolResult };
                  allToolCalls.push(pendingToolRecord);
                }

              } else {
                throw new Error(`Unknown tool: ${toolName}`);
              }
            } catch (execError: any) {
              console.error(`Tool execution error (${toolName}):`, execError);
              toolError = execError.message;
              toolResult = { error: execError.message };
              pendingToolRecord = { id: toolCallData.id, name: toolName, arguments: args, summary: `Error: ${execError.message}`, result: toolResult };
              allToolCalls.push(pendingToolRecord);
            }

            if (pendingToolRecord) {
              try {
                const postHookResults = await runAgentHooks(projectId, agentFeatureContext, "PostToolUse", toolName, {
                  ...(args || {}),
                  tool_success: !toolError && !toolResult?.error,
                  tool_error: toolError || toolResult?.error || "",
                });
                if (postHookResults.length > 0) {
                  const resultObject = toolResult && typeof toolResult === 'object' ? toolResult : { value: toolResult };
                  toolResult = {
                    ...resultObject,
                    hooks: {
                      ...(resultObject.hooks || {}),
                      postToolUse: postHookResults,
                    },
                  };
                  pendingToolRecord.result = toolResult;
                }
              } catch (hookErr: any) {
                console.warn("PostToolUse hook failed:", hookErr?.message || hookErr);
              }
            }

            if (pendingToolRecord) {
              attachToolDisplayMetadata(pendingToolRecord);
              const payload = {
                id: toolCallData.id,
                name: toolName,
                summary: pendingToolRecord.summary,
                arguments: args,
                result: toolResult,
              };
              if (toolError) streamToolError({ ...payload, error: toolError });
              else streamToolComplete(payload);
            }
            iterationToolResults.push({
              tool: toolName,
              args,
              result: toolResult,
              error: toolError,
            });

            // Post-execution cache maintenance:
            // - cache successful read-only results so duplicate calls in the same turn short-circuit
            // - invalidate the read cache after any mutating tool (writes, edits, shell, restarts)
            if (!toolError) {
              toolResultCache.set(toolName, args, toolResult, pendingToolRecord?.summary || "");
            }
            toolResultCache.onMutation(toolName);

            // Track written files for build phase summary
            if (toolName === 'write_file' && currentPhase === 'build' && !toolError && toolResult?.success) {
              phaseWrittenFiles.push(args.path || toolResult?.path || '');
            } else if (toolName === 'write_files' && currentPhase === 'build' && !toolError && toolResult?.success) {
              const written = Array.isArray(toolResult.written) ? toolResult.written : [];
              for (const file of written) {
                if (file?.path) phaseWrittenFiles.push(file.path);
              }
            } else if ((toolName === 'edit_files' || toolName === 'edit_file_ranges') && currentPhase === 'build' && !toolError && toolResult?.success) {
              const edited = Array.isArray(toolResult.edited) ? toolResult.edited : [];
              for (const file of edited) {
                if (file?.path) phaseWrittenFiles.push(file.path);
              }
            } else if (toolName === 'edit_file_range' && currentPhase === 'build' && !toolError && toolResult?.success) {
              phaseWrittenFiles.push(toolResult.path || args.path || '');
            }
          }

          // Build tool_use assistant blocks + tool_result user blocks. The Claude adapter
          // forwards these directly to the Anthropic Messages API.

          function formatToolResultContent(tr: { tool: string; args: any; result: any; error?: string }): string {
            if (tr.error) return `ERROR: ${tr.error}`;
            const r = tr.result || {};
            if (tr.tool === 'run_shell' || tr.tool === 'run_code') {
              let s = '';
              if (r.stdout) s += `STDOUT:\n${r.stdout.substring(0, 2000)}`;
              if (r.stderr) s += `\nSTDERR:\n${r.stderr.substring(0, 2000)}`;
              if (r.exitCode !== undefined) s += `\nExit code: ${r.exitCode}`;
              return s || 'Command executed.';
            } else if (tr.tool === 'list_files') {
              const files = r.files || [];
              return `${files.length} files: ${files.map((f: any) => f.path).join(', ')}`;
            } else if (tr.tool === 'git_status') {
              return `Branch: ${r.branch}\n${r.status}`;
            } else if (tr.tool === 'git_diff') {
              return String(r.diff || '(no changes)').substring(0, 4000);
            } else if (tr.tool === 'git_log') {
              return String(r.log || '(no commits)').substring(0, 3000);
            } else if (tr.tool === 'http_request') {
              const headerLines = r.headers && typeof r.headers === 'object'
                ? Object.entries(r.headers).slice(0, 12).map(([k, v]) => `${k}: ${v}`).join('\n')
                : '';
              return `HTTP ${r.status} ${r.statusText || ''} (${r.durationMs}ms)\n${headerLines}\n\n${String(r.body || '').substring(0, 3000)}${r.bodyTruncated ? '\n[body truncated]' : ''}`;
            } else if (tr.tool === 'run_lint') {
              return `Lint (${r.tool}): ${r.passed ? 'PASSED' : 'ISSUES FOUND'}\n${String(r.output || '').substring(0, 3500)}`;
            } else if (tr.tool === 'format_code') {
              return `Format: ${r.success ? 'OK' : 'FAILED'}\n${String(r.output || '').substring(0, 1500)}`;
            } else if (tr.tool === 'game_design_plan') {
              return [
                `Game plan: ${r.title || tr.args?.title || 'Untitled'} (${r.genre || 'arcade'}, ${r.engine || 'canvas'})`,
                `Camera: ${r.camera || 'not specified'}`,
                `Core loop:\n${Array.isArray(r.coreLoop) ? r.coreLoop.map((item: string) => `- ${item}`).join('\n') : ''}`,
                `Controls:\n${Array.isArray(r.controls) ? r.controls.map((item: string) => `- ${item}`).join('\n') : ''}`,
                `Systems:\n${Array.isArray(r.systems) ? r.systems.map((item: string) => `- ${item}`).join('\n') : ''}`,
                `Recommended files:\n${Array.isArray(r.recommendedFiles) ? r.recommendedFiles.map((item: string) => `- ${item}`).join('\n') : ''}`,
              ].join('\n\n').substring(0, 5000);
            } else if (tr.tool === 'create_game_boilerplate') {
              const files = Array.isArray(r.files) ? r.files : [];
              return [
                `Created ${r.engine || tr.args?.engine || 'canvas'} ${r.genre || tr.args?.genre || 'arcade'} game starter: ${r.title || tr.args?.title || 'Untitled'}`,
                `Files created (${r.filesCreated || files.length}):\n${files.map((file: string) => `- ${file}`).join('\n')}`,
                r.workflowCommand ? `Workflow command: ${r.workflowCommand}` : '',
              ].filter(Boolean).join('\n\n');
            } else if (tr.tool === 'search_files') {
              const results = Array.isArray(r.results) ? r.results : [];
              return results.length
                ? `Found ${results.length} match${results.length === 1 ? '' : 'es'}:\n${results.map((item: any) => {
                    const line = item.line ? `:${item.line}` : '';
                    return `- ${item.path}${line} [${item.matchType}]: ${item.preview || ''}`;
                  }).join('\n').substring(0, 3000)}`
                : `No matches found for ${tr.args?.query || 'query'}.`;
            } else if (tr.tool === 'grep_code') {
              const matches = Array.isArray(r.matches) ? r.matches : [];
              return matches.length
                ? `Found ${matches.length} code match${matches.length === 1 ? '' : 'es'} across ${r.searchedFiles || 0} searched files:\n\n${matches.map((item: any) => {
                    return `--- ${item.path}:${item.line}:${item.column || 1} ---\n${item.context || item.preview || ''}`;
                  }).join('\n\n').substring(0, 14000)}`
                : `No code matches found for ${tr.args?.query || 'query'} across ${r.searchedFiles || 0} searched files.`;
            } else if (tr.tool === 'project_map') {
              const directories = Array.isArray(r.directories) ? r.directories : [];
              const files = Array.isArray(r.files) ? r.files : [];
              const important = Array.isArray(r.importantFiles) ? r.importantFiles : [];
              const scripts = r.package?.scripts && typeof r.package.scripts === 'object'
                ? Object.entries(r.package.scripts).map(([name, command]) => `${name}: ${command}`).join('\n')
                : 'No package scripts found.';
              return [
                `Project map: ${r.fileCount || 0} files, ${r.totalBytes || 0} bytes`,
                `Frameworks: ${Array.isArray(r.frameworks) && r.frameworks.length ? r.frameworks.join(', ') : 'none detected'}`,
                `Package: ${r.package?.name || 'none'}${r.package?.packageManager ? ` (${r.package.packageManager})` : ''}`,
                `Scripts:\n${scripts}`,
                `Important files:\n${important.map((path: string) => `- ${path}`).join('\n') || '- none detected'}`,
                `Top directories:\n${directories.slice(0, 12).map((dir: any) => `- ${dir.path}: ${dir.files} files`).join('\n') || '- none'}`,
                `Files:\n${files.slice(0, 80).map((file: any) => `- ${file.path} (${file.lines || 0} lines, ${file.size || 0} bytes)`).join('\n')}`,
              ].join('\n\n').substring(0, 9000);
            } else if (tr.tool === 'symbol_outline') {
              const symbols = Array.isArray(r.symbols) ? r.symbols : [];
              return symbols.length
                ? [
                    `Symbol outline: ${r.symbolCount || symbols.length} symbol${(r.symbolCount || symbols.length) === 1 ? '' : 's'} from ${r.fileCount || 0} files${r.omittedSymbols ? ` (${r.omittedSymbols} omitted)` : ''}.`,
                    symbols.map((symbol: any) => `- ${symbol.path}:${symbol.line} [${symbol.kind}] ${symbol.name} — ${symbol.signature || ''}`).join('\n'),
                  ].join('\n\n').substring(0, 12000)
                : 'No symbols found for the requested scope.';
            } else if (tr.tool === 'read_files') {
              const files = Array.isArray(r.files) ? r.files : [];
              return files.map((file: any) => {
                if (!file.exists || file.error) return `--- ${file.path} ---\nERROR: ${file.error || 'File not found'}`;
                if (!file.readable) return `--- ${file.path} ---\nSKIPPED: ${file.error || 'Not readable text'}`;
                return `--- ${file.path} (${file.lineCount || 0} lines${file.truncated ? ', truncated' : ''}) ---\n${String(file.content || '').substring(0, 12000)}`;
              }).join('\n\n').substring(0, 80000) || 'No files were read.';
            } else if (tr.tool === 'read_file_range') {
              const ranges = Array.isArray(r.ranges) ? r.ranges : [];
              return ranges.map((range: any) => {
                if (!range.exists || range.error) return `--- ${range.path} ---\nERROR: ${range.error || 'File not found'}`;
                if (!range.readable) return `--- ${range.path} ---\nSKIPPED: ${range.error || 'Not readable text'}`;
                return `--- ${range.path}:${range.startLine}-${range.endLine} (${range.lineCount || 0} total lines${range.truncated ? ', truncated' : ''}) ---\n${String(range.content || '').substring(0, 16000)}`;
              }).join('\n\n').substring(0, 70000) || 'No ranges were read.';
            } else if (tr.tool === 'inspect_dependencies') {
              if (r.hasPackageJson === false) return 'No package.json found.';
              const scripts = r.scripts && typeof r.scripts === 'object'
                ? Object.entries(r.scripts).map(([name, command]) => `${name}: ${command}`).join('\n')
                : 'No scripts found.';
              const requested = Array.isArray(r.requestedPackages) && r.requestedPackages.length
                ? `Requested packages:\n${r.requestedPackages.map((dep: any) => `- ${dep.name}: ${dep.found ? `${dep.version} in ${dep.section}` : 'not found'}${dep.inLockfile === true ? ' (lockfile)' : ''}`).join('\n')}`
                : '';
              const deps = Array.isArray(r.dependencies) ? r.dependencies : [];
              return [
                `Package manager: ${r.packageManager || 'npm'}`,
                `Lockfiles: ${Array.isArray(r.lockfiles) && r.lockfiles.length ? r.lockfiles.join(', ') : 'none'}`,
                `Install command pattern: ${r.installCommand || 'npm install <package>'}`,
                `Scripts:\n${scripts}`,
                requested,
                `Dependencies (${deps.length}${r.omittedDependencies ? ` shown, ${r.omittedDependencies} omitted` : ''}):\n${deps.map((dep: any) => `- ${dep.name}@${dep.version} (${dep.section})`).join('\n')}`,
              ].filter(Boolean).join('\n\n').substring(0, 12000);
            } else if (tr.tool === 'project_health') {
              const pkg = r.package && typeof r.package === 'object' ? r.package : null;
              const scripts = pkg?.scripts && typeof pkg.scripts === 'object'
                ? Object.entries(pkg.scripts).map(([name, command]) => `${name}: ${command}`).join('\n')
                : 'No scripts found.';
              const recommendations = Array.isArray(r.recommendations) ? r.recommendations : [];
              const missing = Array.isArray(r.missing) ? r.missing : [];
              const importantFiles = Array.isArray(r.importantFiles) ? r.importantFiles : [];
              return [
                `Project health: ${r.fileCount || 0} files, frameworks: ${Array.isArray(r.frameworks) && r.frameworks.length ? r.frameworks.join(', ') : 'none detected'}.`,
                pkg ? `Package manager: ${pkg.packageManager || 'npm'}; package: ${pkg.name || 'unnamed'}` : 'No package.json found.',
                `Recommended verification: ${r.verificationCommand || 'none inferred'}`,
                `Scripts:\n${scripts}`,
                missing.length ? `Missing baseline items:\n${missing.map((item: string) => `- ${item}`).join('\n')}` : 'Missing baseline items: none detected',
                recommendations.length ? `Recommendations:\n${recommendations.map((item: string) => `- ${item}`).join('\n')}` : 'Recommendations: none',
                importantFiles.length ? `Important files:\n${importantFiles.map((file: string) => `- ${file}`).join('\n')}` : '',
              ].filter(Boolean).join('\n\n').substring(0, 12000);
            } else if (tr.tool === 'tinyfish_search' || tr.tool === 'serper_web_search') {
              const results = Array.isArray(r.results) ? r.results : [];
              const answerBox = r.answerBox ? `Answer box:\n${JSON.stringify(r.answerBox, null, 2).substring(0, 1200)}\n\n` : '';
              return results.length
                ? `${answerBox}TinyFish web results for "${r.query || tr.args?.query || 'query'}":\nUse these result numbers for citations when facts from search affect your answer.\n\n${results.map((item: any, idx: number) => {
                    const parts = [
                      `[${idx + 1}] ${item.title || 'Untitled'}`,
                      item.link ? `URL: ${item.link}` : '',
                      item.snippet ? `Snippet: ${item.snippet}` : '',
                      item.date ? `Date: ${item.date}` : '',
                      item.source ? `Source: ${item.source}` : '',
                    ].filter(Boolean);
                    return parts.join('\n');
                  }).join('\n\n').substring(0, 8000)}`
                : `${answerBox}No web results found for ${tr.args?.query || 'query'}.`;
            } else if (tr.tool === 'tinyfish_fetch') {
              const pages = Array.isArray(r.pages) ? r.pages : [];
              return pages.length
                ? `TinyFish fetched ${pages.length} page${pages.length === 1 ? '' : 's'}:\n\n${pages.map((page: any, idx: number) => {
                    const title = page.title ? `Title: ${page.title}\n` : '';
                    const url = `URL: ${page.finalUrl || page.url || tr.args?.urls?.[idx] || ''}\n`;
                    const status = page.status ? `HTTP: ${page.status}${page.statusText ? ` ${page.statusText}` : ''}\n` : '';
                    const contentType = page.contentType ? `Content type: ${page.contentType}\n` : '';
                    const truncated = page.truncated ? `Truncated: yes\n` : '';
                    return `--- Page ${idx + 1} ---\n${title}${url}${status}${contentType}${truncated}Extracted page text (${page.contentLength || 0} chars):\n${String(page.content || '').substring(0, 8000)}`;
                  }).join('\n\n').substring(0, 16000)}`
                : 'TinyFish Fetch returned no pages.';
            } else if (tr.tool === 'web_fetch' || tr.tool === 'fetch_tool') {
              const title = r.title ? `Title: ${r.title}\n` : '';
              const url = `URL: ${r.finalUrl || r.url || tr.args?.url || ''}\n`;
              const status = r.status ? `HTTP: ${r.status}${r.statusText ? ` ${r.statusText}` : ''}\n` : '';
              const contentType = r.contentType ? `Content type: ${r.contentType}\n` : '';
              const truncated = r.truncated ? `Truncated: yes\n` : '';
              return `${title}${url}${status}${contentType}${truncated}Extracted page text (${r.contentLength || 0} chars):\n${String(r.content || '').substring(0, 12000)}`;
            } else if (tr.tool === 'tinyfish_browser') {
              return [
                `TinyFish browser session created.`,
                `Session ID: ${r.sessionId || 'unknown'}`,
                `CDP URL: ${r.cdpUrl || 'missing'}`,
                `Base URL: ${r.baseUrl || 'missing'}`,
                r.url ? `Startup URL: ${r.url}` : '',
                `Use cdpUrl with Playwright connect_over_cdp. Do not use baseUrl for Playwright connections.`,
              ].filter(Boolean).join('\n');
            } else if ((MCP_COMPAT_TOOL_NAMES as readonly string[]).includes(tr.tool)) {
              if (tr.tool === 'search_filesystem') {
                const searches = Array.isArray(r.searches) ? r.searches : [];
                if (searches.length === 0 && Array.isArray(r.files)) {
                  return `Project files:\n${r.files.map((file: any) => `- ${file.path} (${file.size || 0} bytes)`).join('\n').substring(0, 6000)}`;
                }
                return searches.map((search: any) => {
                  const matches = Array.isArray(search.matches) ? search.matches : [];
                  return [
                    `Query: ${search.query}`,
                    matches.length
                      ? matches.map((match: any) => `- ${match.path}:${match.line || 1} ${match.preview || match.context || ''}`).join('\n')
                      : 'No matches.',
                  ].join('\n');
                }).join('\n\n').substring(0, 12000);
              }
              if (tr.tool === 'check_secrets') {
                const secrets = Array.isArray(r.secrets) ? r.secrets : [];
                return secrets.map((secret: any) => `- ${secret.key}: ${secret.exists ? `present (${secret.source})` : 'missing'}`).join('\n') || 'No secrets checked.';
              }
              if (tr.tool === 'check_database_status') {
                return r.available
                  ? `Database is accessible.\n${r.stdout ? `Output:\n${String(r.stdout).substring(0, 3000)}` : ''}`
                  : `Database unavailable: ${r.error || r.stderr || 'DATABASE_URL check failed'}`;
              }
              if (tr.tool === 'create_postgresql_database_tool') {
                return [
                  r.provider === 'digitalocean'
                    ? `Persistent DigitalOcean PostgreSQL database configured.`
                    : `Project sandbox PostgreSQL database configured.`,
                  `DATABASE_URL was saved to .env.`,
                  r.clusterId ? `DigitalOcean cluster: ${r.clusterName || r.clusterId}` : '',
                  r.databaseName ? `Database: ${r.databaseName}` : '',
                  r.userName ? `User: ${r.userName}` : '',
                  r.exitCode !== undefined ? `Setup exit code: ${r.exitCode}` : '',
                  r.stderr ? `STDERR:\n${String(r.stderr).substring(0, 2000)}` : '',
                ].filter(Boolean).join('\n');
              }
              if (tr.tool === 'execute_sql_tool') {
                return [
                  `SQL query: ${tr.args?.sql_query || r.sqlQuery || ''}`,
                  `Exit code: ${r.exitCode ?? 'unknown'}`,
                  r.stdout ? `STDOUT:\n${String(r.stdout).substring(0, 5000)}` : '',
                  r.stderr ? `STDERR:\n${String(r.stderr).substring(0, 3000)}` : '',
                ].filter(Boolean).join('\n');
              }
              if (tr.tool === 'str_replace_editor') {
                if (tr.args?.command === 'view') {
                  if (Array.isArray(r.ranges)) {
                    return r.ranges.map((range: any) => `--- ${range.path}:${range.startLine || 1}-${range.endLine || ''} ---\n${String(range.content || '').substring(0, 12000)}`).join('\n\n');
                  }
                  if (r.directory) return `Directory ${r.path}:\n${(r.entries || []).map((entry: string) => `- ${entry}`).join('\n')}`;
                  return `Viewed ${r.path || tr.args?.path}:\n${String(r.content || '').substring(0, 12000)}`;
                }
                return r.success === false ? `FAILED: ${r.message || r.error || 'Editor operation failed'}` : `Editor operation ${tr.args?.command || ''} completed for ${tr.args?.path || r.path || ''}.`;
              }
              if (tr.tool === 'packager_tool' || tr.tool === 'programming_language_install_tool' || tr.tool === 'bash' || tr.tool === 'shell_command_application_feedback_tool' || tr.tool === 'vnc_window_application_feedback') {
                return [
                  r.command ? `Command: ${r.command}` : '',
                  r.query ? `Feedback focus: ${r.query}` : '',
                  `Exit code: ${r.exitCode ?? 'unknown'}`,
                  r.stdout ? `STDOUT:\n${String(r.stdout).substring(0, 4000)}` : '',
                  r.stderr ? `STDERR:\n${String(r.stderr).substring(0, 3000)}` : '',
                  r.note || '',
                ].filter(Boolean).join('\n') || 'Command completed.';
              }
              if (tr.tool === 'workflows_set_run_config_tool' || tr.tool === 'restart_workflow' || tr.tool === 'workflows_remove_run_config_tool') {
                return `${r.message || 'Workflow updated.'}\nName: ${r.name || tr.args?.name || 'Server'}\n${r.command ? `Command: ${r.command}` : ''}`.trim();
              }
              if (tr.tool === 'web_application_feedback_tool') {
                return [
                  `Workflow: ${r.workflowName || tr.args?.workflow_name || 'Server'}`,
                  `Preview: ${r.previewUrl || r.screenshotUrl || 'unavailable'}`,
                  `Running: ${r.isRunning ? 'yes' : 'no'}${r.httpStatus ? ` (HTTP ${r.httpStatus})` : ''}`,
                  r.pageTitle ? `Page title: ${r.pageTitle}` : '',
                  r.hasScreenshot ? '[Screenshot captured]' : '[No screenshot captured]',
                  r.processes ? `Processes:\n${String(r.processes).substring(0, 2000)}` : '',
                  r.recentErrors ? `Recent errors:\n${String(r.recentErrors).substring(0, 3000)}` : '',
                  r.note || '',
                ].filter(Boolean).join('\n');
              }
              if (tr.tool === 'ask_secrets') {
                if (r.success) return `Saved secrets: ${Array.isArray(r.saved) ? r.saved.join(', ') : 'none'}. Skipped: ${Array.isArray(r.skipped) ? r.skipped.join(', ') : 'none'}.`;
                return `Secret request did not complete: ${r.error || 'cancelled or timed out'}`;
              }
              if (tr.tool === 'suggest_deploy') {
                return r.message || 'Deployment suggestion recorded.';
              }
              if (tr.tool === 'report_progress') {
                return `Progress summary:\n${r.summary || tr.args?.summary || ''}`;
              }
              return JSON.stringify(r).substring(0, 5000);
            } else if (tr.tool === 'read_file') {
              return `Content (${r.content?.length || 0} chars):\n${(r.content || '').substring(0, 3000)}`;
            } else if (tr.tool === 'read_agent_context') {
              return `Agent context (${r.kind || tr.args?.kind || 'summary'}):\n${JSON.stringify(r.context || null, null, 2).substring(0, 4000)}`;
            } else if (tr.tool === 'sketchfab_download') {
              const files = Array.isArray(r.files) ? r.files : [];
              return [
                `Downloaded 3D model: ${r.modelName || tr.args?.modelId || 'model'}`,
                `Format: ${r.format || tr.args?.format || 'gltf'}`,
                `Target directory: ${r.targetDir || 'public/models'}`,
                r.primaryAssetPath ? `Primary asset path: ${r.primaryAssetPath}` : '',
                r.publicUrl ? `Browser public URL for useGLTF: ${r.publicUrl}` : '',
                `Files:\n${files.slice(0, 30).map((file: any) => `- ${file.path} (${file.size || 0} bytes, ${file.mimeType || 'application/octet-stream'})`).join('\n')}`,
              ].filter(Boolean).join('\n').substring(0, 6000);
            } else if (tr.tool === 'take_screenshot') {
              let s = `Server running: ${r.isServerRunning ? 'YES' : 'NO'}`;
              if (r.httpStatus) s += `\nHTTP status: ${r.httpStatus}`;
              if (r.pageTitle) s += `\nPage title: ${r.pageTitle}`;
              if (r.processes) s += `\nRunning processes:\n${r.processes}`;
              if (r.recentErrors) s += `\nRecent errors:\n${r.recentErrors}`;
              if (r._screenshotBase64) s += `\n[Screenshot captured]`;
              else s += `\n[No screenshot — ${r.isServerRunning ? 'headless browser unavailable' : 'server not running'}]`;
              if (r.error) s += `\nCheck error: ${r.error}`;
              return s;
            } else if (r.skipped) {
              return `SKIPPED: ${r.reason}`;
            } else if (r.success === false) {
              return `FAILED: ${r.error || 'Unknown error'}`;
            } else if (tr.tool === 'verify_app') {
              const status = r.message || `App status: ${r.isRunning ? 'running' : 'not running'}`;
              return r.isRunning
                ? `${status}\n${r._screenshotBase64 ? '[Screenshot captured for visual review]' : '[No screenshot captured]'}\n\nThe app is verified live. Inspect any attached screenshot before finalizing UI/frontend work. In your final response, do NOT only say the preview is live. Describe in plain English what you built, how the UI looks visually, the main sections/components on the page, the key interactions/features, anything you intentionally did not add, and then include the preview URL.`
                : status;
            } else if (tr.tool === 'write_file') {
              return `Created ${r.path || tr.args?.path} (${r.size || 0} bytes)`;
            } else if (tr.tool === 'write_files') {
              const written = Array.isArray(r.written) ? r.written : [];
              const skipped = Array.isArray(r.skipped) ? r.skipped : [];
              return [
                `Saved ${written.length} file${written.length === 1 ? '' : 's'}: ${written.map((file: any) => file.path).join(', ') || 'none'}.`,
                skipped.length ? `Skipped: ${skipped.map((file: any) => `${file.path} (${file.reason})`).join(', ')}.` : '',
                'Do not read these files only to confirm the write. Proceed to install, test, or the next implementation step.',
              ].filter(Boolean).join('\n');
            } else if (tr.tool === 'edit_file') {
              return `Edited ${r.path || tr.args?.path} successfully`;
            } else if (tr.tool === 'edit_files') {
              const edited = Array.isArray(r.edited) ? r.edited : [];
              const skipped = Array.isArray(r.skipped) ? r.skipped : [];
              return [
                `Edited ${edited.length} file${edited.length === 1 ? '' : 's'}: ${edited.map((file: any) => file.path).join(', ') || 'none'}.`,
                skipped.length ? `Skipped: ${skipped.map((file: any) => `${file.path} (${file.reason})`).join(', ')}.` : '',
                'If an edit failed, read the current file content and retry with an exact old_str.',
              ].filter(Boolean).join('\n');
            } else if (tr.tool === 'edit_file_range') {
              return `Edited ${r.path || tr.args?.path}:${r.startLine || tr.args?.start_line}-${r.endLine || tr.args?.end_line} successfully.`;
            } else if (tr.tool === 'edit_file_ranges') {
              const edited = Array.isArray(r.edited) ? r.edited : [];
              const skipped = Array.isArray(r.skipped) ? r.skipped : [];
              return [
                `Edited ${edited.length} file${edited.length === 1 ? '' : 's'} by line range: ${edited.map((file: any) => file.path).join(', ') || 'none'}.`,
                skipped.length ? `Skipped: ${skipped.map((file: any) => `${file.path} (${file.reason})`).join(', ')}.` : '',
                'If a range edit failed, read the current range and retry with current line numbers or expected_old_str.',
              ].filter(Boolean).join('\n');
            } else if (tr.tool === 'delete_file') {
              return `Deleted ${r.deleted || tr.args?.path}`;
            } else if (tr.tool === 'create_checkpoint') {
              return `Created Checkpoint. Details are available in the checkpoint tool result.`;
            } else if (tr.tool === 'restore_checkpoint') {
              return `Restored checkpoint ${r.id}: ${r.restored || 0} files restored${r.deleted ? `, ${r.deleted} extra files deleted` : ''}.`;
            } else if (tr.tool === 'update_memory') {
              return `Updated project memory at ${r.path || '.infonex/memory.md'}.`;
            } else if (tr.tool === 'delegate_subagent') {
              return `Subagent ${r.agent || tr.args?.agent || 'subagent'} result:\n${String(r.content || '').substring(0, 4000)}`;
            } else if (tr.tool === 'code_review' || tr.tool === 'security_review') {
              return `${tr.tool === 'security_review' ? 'Security review' : 'Code review'} result:\n${String(r.content || '').substring(0, 6000)}`;
            } else if (tr.tool === 'run_tests') {
              let s = `Command: ${r.command || tr.args?.command || 'inferred verification'}\nExit code: ${r.exitCode ?? 'unknown'}`;
              if (r.stdout) s += `\nSTDOUT:\n${String(r.stdout).substring(0, 3000)}`;
              if (r.stderr) s += `\nSTDERR:\n${String(r.stderr).substring(0, 3000)}`;
              return s;
            } else if (tr.tool === 'self_review') {
              const changedFiles = Array.isArray(r.changedFiles) ? r.changedFiles : [];
              const checks = Array.isArray(r.checks) ? r.checks : [];
              const risks = Array.isArray(r.risks) ? r.risks : [];
              return [
                `Self-review: ${r.summary || tr.args?.summary || 'completed'}`,
                changedFiles.length ? `Changed files: ${changedFiles.join(', ')}` : '',
                checks.length ? `Checks: ${checks.join('; ')}` : '',
                risks.length ? `Risks: ${risks.join('; ')}` : 'Risks: none noted',
                r.verification ? `Verification: ${r.verification}` : '',
              ].filter(Boolean).join('\n');
            } else if (tr.tool === 'create_boilerplate') {
              return `Boilerplate created successfully`;
            } else if (tr.tool === 'configure_workflow') {
              return `Workflow configured: ${tr.args?.command}`;
            } else if (tr.tool === 'copy_attachment_to_sandbox') {
              return `Copied attachment to ${r.path || tr.args?.destination_path} (${r.size || 0} bytes)`;
            }
            return JSON.stringify(r).substring(0, 500);
          }

          // Build assistant message with text + tool_use content blocks
          const assistantContentBlocks: any[] = [];
          if (iterationText.trim()) {
            assistantContentBlocks.push({ type: 'text', text: iterationText });
          }
          for (let i = 0; i < iterationToolCalls.length; i++) {
            const tc = iterationToolCalls[i];
            assistantContentBlocks.push({
              type: 'tool_use',
              id: tc.id || `tool_${iteration}_${i}`,
              name: tc.name,
              input: tc.arguments || {},
            });
          }
          if (assistantContentBlocks.length === 0) {
            assistantContentBlocks.push({ type: 'text', text: '(continuing...)' });
          }
          (aiMessages as any[]).push({
            role: "assistant" as const,
            content: assistantContentBlocks,
          });

          // Build user message with tool_result content blocks
          const userResultBlocks: any[] = [];
          const iterationScreenshots: string[] = [];
          const batchedFileWrites: string[] = [];
          const batchedFileErrors: string[] = [];

          for (let i = 0; i < iterationToolResults.length; i++) {
            const tr = iterationToolResults[i];
            const matchingCall = iterationToolCalls[i];
            const toolUseId = matchingCall?.id || `tool_${iteration}_${i}`;

            if (tr.tool === 'write_file' && !tr.error && tr.result?.success) {
              const filePath = tr.result?.path || tr.args?.path || 'unknown';
              batchedFileWrites.push(filePath);
              userResultBlocks.push({
                type: 'tool_result',
                tool_use_id: toolUseId,
                content: `OK`,
              });
            } else if (tr.tool === 'write_files' && !tr.error && tr.result?.success) {
              const written = Array.isArray(tr.result?.written) ? tr.result.written : [];
              const skipped = Array.isArray(tr.result?.skipped) ? tr.result.skipped : [];
              for (const file of written) {
                if (file?.path) batchedFileWrites.push(file.path);
              }
              for (const file of skipped) {
                if (file?.path) batchedFileErrors.push(`${file.path}: ${file.reason || 'skipped'}`);
              }
              userResultBlocks.push({
                type: 'tool_result',
                tool_use_id: toolUseId,
                content: `OK: saved ${written.length} files${skipped.length ? `, skipped ${skipped.length}` : ''}.`,
              });
            } else if ((tr.tool === 'edit_files' || tr.tool === 'edit_file_ranges') && !tr.error && tr.result?.success) {
              const edited = Array.isArray(tr.result?.edited) ? tr.result.edited : [];
              const skipped = Array.isArray(tr.result?.skipped) ? tr.result.skipped : [];
              for (const file of edited) {
                if (file?.path) batchedFileWrites.push(file.path);
              }
              for (const file of skipped) {
                if (file?.path) batchedFileErrors.push(`${file.path}: ${file.reason || 'skipped'}`);
              }
              userResultBlocks.push({
                type: 'tool_result',
                tool_use_id: toolUseId,
                content: `OK: edited ${edited.length} files${skipped.length ? `, skipped ${skipped.length}` : ''}.`,
              });
            } else if (tr.tool === 'edit_file_range' && !tr.error && tr.result?.success) {
              const filePath = tr.result?.path || tr.args?.path || 'unknown';
              batchedFileWrites.push(filePath);
              userResultBlocks.push({
                type: 'tool_result',
                tool_use_id: toolUseId,
                content: `OK: edited ${filePath}:${tr.result?.startLine || tr.args?.start_line}-${tr.result?.endLine || tr.args?.end_line}.`,
              });
            } else if (tr.tool === 'write_file' && (tr.error || tr.result?.skipped)) {
              const reason = tr.error || tr.result?.reason || 'skipped';
              batchedFileErrors.push(`${tr.args?.path}: ${reason}`);
              const resultContent = tr.result?.skipped ? `SKIPPED: ${tr.result.reason}` : `ERROR: ${tr.error}`;
              const resultBlock: any = {
                type: 'tool_result',
                tool_use_id: toolUseId,
                content: resultContent,
              };
              if (tr.error) resultBlock.is_error = true;
              userResultBlocks.push(resultBlock);
            } else {
              const resultContent = formatToolResultContent(tr);
              const resultBlock: any = {
                type: 'tool_result',
                tool_use_id: toolUseId,
                content: resultContent,
              };
              if (tr.error) {
                resultBlock.is_error = true;
              }
              userResultBlocks.push(resultBlock);
            }

            if ((tr.tool === 'take_screenshot' || tr.tool === 'verify_app') && tr.result?._screenshotBase64) {
              iterationScreenshots.push(tr.result._screenshotBase64);
            }
          }

          if (batchedFileWrites.length > 1) {
            userResultBlocks.push({
              type: 'text',
              text: `All ${batchedFileWrites.length} files created successfully: ${batchedFileWrites.join(', ')}${batchedFileErrors.length > 0 ? `\nFailed: ${batchedFileErrors.join('; ')}` : ''}. Do NOT re-check these files — proceed to the next step.`,
            });
          }

          // If screenshots were captured, add them as image blocks after tool_results
          if (iterationScreenshots.length > 0) {
            for (const b64 of iterationScreenshots) {
              userResultBlocks.push({
                type: 'image',
                source: { type: 'base64', media_type: 'image/png', data: b64 },
              });
            }
            userResultBlocks.push({ type: 'text', text: 'Continue with your next steps.' });
          }

          (aiMessages as any[]).push({
            role: "user" as const,
            content: userResultBlocks,
          });
        }

        // Close any open agent phase before wrapping up
        if (currentPhase) completePhase();

        if (iteration >= MAX_ITERATIONS && clientConnected) {
          safeWrite(`data: ${JSON.stringify({ type: 'chunk', content: '\n\n(Reached maximum iteration limit. Stopping here.)' })}\n\n`);
          fullResponse += '\n\n(Reached maximum iteration limit. Stopping here.)';
        }

        if (stopRequested()) {
          const stoppedNote = `${fullResponse && !fullResponse.endsWith('\n') ? '\n\n' : ''}_Stopped by user._`;
          fullResponse += stoppedNote;
          safeWrite(`data: ${JSON.stringify({ type: 'chunk', content: stoppedNote })}\n\n`);
        }

        // === VIBE WORKFLOW: Mandatory Review (+ auto-patch retry loop) + silent Docs ===
        // Skipped entirely when the user stopped the run.
        try {
          const hadFileChanges = !stopRequested() && allToolCalls.some(tc =>
            tc?.name && ['write_file', 'write_files', 'edit_file', 'edit_files', 'edit_file_range', 'edit_file_ranges', 'create_boilerplate', 'delete_file'].includes(tc.name)
          );

          if (hadFileChanges) {
            const sliceContent = (s: string, max: number) =>
              typeof s === 'string' ? (s.length > max ? s.slice(0, max) + '\n…' : s) : '';

            // Synthesise a lightweight spec for non-first executions so the
            // Review/Patch agents still have a contract to check against.
            // Use the real project name — a placeholder here ends up as the
            // app's <title> when the Patch agent rewrites files to match spec.
            const reviewProjectName = await storage.getProject(projectId)
              .then(p => p?.name)
              .catch(() => undefined);
            const reviewSpec: VibeRequirements = vibeRequirements ?? {
              appName: reviewProjectName || 'the existing app',
              oneLiner: (typeof content === 'string' ? content.slice(0, 140) : 'User request'),
              features: [typeof content === 'string' ? content.slice(0, 280) : 'Apply user request'],
              constraints: [
                'Do not regress existing functionality',
                'Keep changes minimal and focused',
                'Never rename the app or change its page titles/branding',
              ],
            };

            // === BUILD VERIFICATION + AUTO-REPAIR ===
            // Before the LLM review, run a REAL typecheck/lint in the sandbox and
            // let the model fix any compile errors it introduced. This is what lets
            // weak/cheap models ship working code: broken imports, type errors, and
            // undefined symbols are caught by the compiler and fed back for repair
            // instead of silently shipping. Lint runs in the sandbox (no model cost);
            // only an actual failure triggers extra model calls.
            let lintNeededRepairs = false;
            try {
              const { runLint } = await import('./lib/devTools');
              const MAX_BUILD_REPAIR_ROUNDS = 3;

              for (let buildRound = 1; buildRound <= MAX_BUILD_REPAIR_ROUNDS; buildRound++) {
                if (stopRequested()) break;
                narrate(buildRound === 1 ? `Verifying the build…` : `Re-checking the build (round ${buildRound})…`);
                let lint: { tool: string; passed: boolean; output: string; exitCode: number };
                try {
                  lint = await runLint(projectId);
                } catch (lintErr: any) {
                  console.warn('Build verification lint failed to run:', lintErr?.message || lintErr);
                  break; // can't verify (e.g. sandbox issue) — don't block delivery
                }

                if (lint.passed) {
                  narrate(buildRound === 1 ? `Build check passed.` : `Build check passed after ${buildRound - 1} repair round${buildRound - 1 !== 1 ? 's' : ''}.`);
                  break;
                }

                lintNeededRepairs = true;

                if (buildRound === MAX_BUILD_REPAIR_ROUNDS) {
                  narrate(`Build still reports errors after ${MAX_BUILD_REPAIR_ROUNDS - 1} repair round${MAX_BUILD_REPAIR_ROUNDS - 1 !== 1 ? 's' : ''} — the LLM review will take a closer look.`);
                  break;
                }

                narrate(`Build check found errors (${lint.tool}) — fixing automatically (round ${buildRound}).`);

                // Feed the compiler output to the Patch agent as a synthetic,
                // high-severity review so it produces targeted fixes. runPatch
                // already writes files + runs allowlisted commands.
                const buildFiles = await storage.getFilesByProjectId(projectId);
                const buildSnapshot: VibeImplementation = {
                  summary: `Files after build repair round ${buildRound - 1}`,
                  files: buildFiles.slice(0, 25).map(f => ({
                    path: f.path,
                    content: sliceContent(f.content || '', 6000),
                  })),
                };
                const buildReview: VibeReview = {
                  passed: false,
                  issues: [{
                    severity: 'high',
                    area: `build/${lint.tool}`,
                    detail: `The project fails ${lint.tool}. Fix ONLY these compiler/type errors — do not change unrelated behavior. Resolve missing or wrong imports, undefined symbols, and type mismatches. Compiler output:\n${lint.output}`,
                  }],
                  notes: 'Automated build verification. Return patched files that make the build pass.',
                };

                const buildPatch = await runPatch(reviewSpec, buildSnapshot, buildReview, recordWorkflowEvent);
                let buildApplied = 0;
                for (const pf of buildPatch.files) {
                  try {
                    await writeFileToSandbox(projectId, pf.path, pf.content);
                    const existing = await storage.getFileByPath(projectId, pf.path);
                    if (existing) {
                      await storage.updateFile(existing.id, {
                        content: pf.content,
                        size: Buffer.byteLength(pf.content, 'utf-8'),
                      });
                    } else {
                      await storage.createFile({
                        projectId,
                        path: pf.path,
                        content: pf.content,
                        size: Buffer.byteLength(pf.content, 'utf-8'),
                      });
                    }
                    buildApplied++;
                  } catch (e: any) {
                    console.warn(`Build repair apply failed for ${pf.path}:`, e?.message || e);
                  }
                }

                const buildCommands = Array.isArray(buildPatch.commands) ? buildPatch.commands.slice(0, 3) : [];
                let buildRanCommands = 0;
                for (const rawCmd of buildCommands) {
                  const cmd = String(rawCmd || '').trim();
                  const isSafe = /^(npm (install|i|uninstall|run (build|check|lint))\b|npx (tsc|prettier|eslint)\b|pip install\b)/.test(cmd)
                    && !/[;&|`$<>]/.test(cmd.replace(/^npm run (build|check|lint)/, ''));
                  if (!isSafe) {
                    console.warn(`Build repair command rejected (not allowlisted): ${cmd}`);
                    continue;
                  }
                  try {
                    await Promise.race([
                      executeShellCommand(projectId, cmd),
                      new Promise<any>((_, reject) => setTimeout(() => reject(new Error('Build repair command timeout')), 60000)),
                    ]);
                    buildRanCommands++;
                  } catch (e: any) {
                    console.warn(`Build repair command error (${cmd}):`, e?.message || e);
                  }
                }

                if (buildApplied === 0 && buildRanCommands === 0) {
                  narrate(`Auto-repair could not resolve the build errors — the LLM review will take a closer look.`);
                  break;
                }
              }
            } catch (buildVerifyErr: any) {
              console.warn('Build verification/repair step failed:', buildVerifyErr?.message || buildVerifyErr);
            }

            // LLM review is expensive (full-file-context calls). Only run it
            // when the change is risky: first build, a broad multi-file change,
            // or the compiler already caught problems. Small clean follow-ups
            // (lint passed, ≤3 files touched) ship without review round-trips.
            const touchedFilePaths = new Set<string>();
            for (const tc of allToolCalls) {
              const a = tc?.arguments || {};
              if (typeof a.path === 'string') touchedFilePaths.add(a.path);
              if (Array.isArray(a.files)) for (const f of a.files) { if (typeof f?.path === 'string') touchedFilePaths.add(f.path); }
              if (Array.isArray(a.edits)) for (const e of a.edits) { if (typeof e?.path === 'string') touchedFilePaths.add(e.path); }
            }
            const needsLlmReview = isFirstExecution || touchedFilePaths.size >= 4 || lintNeededRepairs;
            const MAX_REVIEW_ROUNDS = needsLlmReview ? (isFirstExecution ? 2 : 1) : 0;
            if (!needsLlmReview) {
              narrate(`Small change with a clean build — skipping the extra review pass.`);
            }
            let lastReview: VibeReview | null = null;

            for (let round = 1; round <= MAX_REVIEW_ROUNDS; round++) {
              if (stopRequested()) break;
              const projectFiles = await storage.getFilesByProjectId(projectId);
              const implSnapshot: VibeImplementation = {
                summary: round === 1 ? 'Files produced by Implementation Agent' : `Files after patch round ${round - 1}`,
                files: projectFiles.slice(0, 25).map(f => ({
                  path: f.path,
                  content: sliceContent(f.content || '', 6000),
                })),
              };

              const review = await runReview(reviewSpec, implSnapshot, recordWorkflowEvent);
              lastReview = review;

              if (review.passed || review.issues.length === 0) {
                narrate(round === 1
                  ? `Review approved.`
                  : `Review approved after ${round - 1} patch round${round - 1 !== 1 ? 's' : ''}.`);
                break;
              }

              if (round === MAX_REVIEW_ROUNDS) {
                narrate(`Review still flagged ${review.issues.length} issue${review.issues.length !== 1 ? 's' : ''} after ${MAX_REVIEW_ROUNDS - 1} patch round${MAX_REVIEW_ROUNDS - 1 !== 1 ? 's' : ''} — delivering current state.`);
                break;
              }

              narrate(`Review flagged ${review.issues.length} issue${review.issues.length !== 1 ? 's' : ''} — patching automatically (round ${round}).`);

              const patch = await runPatch(reviewSpec, implSnapshot, review, recordWorkflowEvent);
              let appliedCount = 0;
              for (const pf of patch.files) {
                try {
                  await writeFileToSandbox(projectId, pf.path, pf.content);
                  const existing = await storage.getFileByPath(projectId, pf.path);
                  if (existing) {
                    await storage.updateFile(existing.id, {
                      content: pf.content,
                      size: Buffer.byteLength(pf.content, 'utf-8'),
                    });
                  } else {
                    await storage.createFile({
                      projectId,
                      path: pf.path,
                      content: pf.content,
                      size: Buffer.byteLength(pf.content, 'utf-8'),
                    });
                  }
                  appliedCount++;
                } catch (e: any) {
                  console.warn(`Patch apply failed for ${pf.path}:`, e?.message || e);
                }
              }

              // Run patch-provided commands (e.g. installing a missing package).
              // Allowlist non-interactive package/build commands only.
              const patchCommands = Array.isArray(patch.commands) ? patch.commands.slice(0, 3) : [];
              let ranCommands = 0;
              for (const rawCmd of patchCommands) {
                const cmd = String(rawCmd || '').trim();
                const isSafe = /^(npm (install|i|uninstall|run (build|check|lint))\b|npx (tsc|prettier|eslint)\b|pip install\b)/.test(cmd)
                  && !/[;&|`$<>]/.test(cmd.replace(/^npm run (build|check|lint)/, ''));
                if (!isSafe) {
                  console.warn(`Patch command rejected (not allowlisted): ${cmd}`);
                  continue;
                }
                try {
                  const cmdResult = await Promise.race([
                    executeShellCommand(projectId, cmd),
                    new Promise<any>((_, reject) => setTimeout(() => reject(new Error('Patch command timeout')), 60000)),
                  ]);
                  ranCommands++;
                  if ((cmdResult?.exitCode || 0) !== 0) {
                    console.warn(`Patch command failed (${cmd}):`, (cmdResult?.stderr || '').slice(0, 300));
                  }
                } catch (e: any) {
                  console.warn(`Patch command error (${cmd}):`, e?.message || e);
                }
              }
              if (ranCommands > 0) {
                narrate(`Ran ${ranCommands} setup command${ranCommands !== 1 ? 's' : ''} from the patch.`);
              }

              if (appliedCount === 0 && ranCommands === 0) {
                // Patch produced no changes — re-reviewing would just return the
                // same issues. Stop here instead of burning another LLM call.
                narrate(`Patch produced no applicable changes — delivering current state with noted issues.`);
                break;
              }

              narrate(`Patched ${appliedCount} file${appliedCount !== 1 ? 's' : ''} — re-reviewing.`);
            }

            // Docs Agent — first execution only, silent. Don't dump README into chat.
            if (isFirstExecution && vibeRequirements && vibeArchitecture) {
              try {
                const finalFiles = await storage.getFilesByProjectId(projectId);
                const implForDocs: VibeImplementation = {
                  summary: 'Final project files',
                  files: finalFiles.slice(0, 25).map(f => ({
                    path: f.path,
                    content: sliceContent(f.content || '', 2500),
                  })),
                };
                const docs = await runDocs(vibeRequirements, vibeArchitecture, implForDocs, recordWorkflowEvent);
                await writeFileToSandbox(projectId, 'README.md', docs);
                const existingReadme = await storage.getFileByPath(projectId, 'README.md');
                if (existingReadme) {
                  await storage.updateFile(existingReadme.id, {
                    content: docs,
                    size: Buffer.byteLength(docs, 'utf-8'),
                  });
                } else {
                  await storage.createFile({
                    projectId,
                    path: 'README.md',
                    content: docs,
                    size: Buffer.byteLength(docs, 'utf-8'),
                  });
                }
                narrate(`Documentation updated successfully.`);
              } catch (e: any) {
                console.warn('Docs agent failed:', e?.message || e);
              }
            }
          }
        } catch (workflowErr: any) {
          console.warn('Vibe workflow post-step failed:', workflowErr?.message);
        }

        const requiredNewAppCompletion = buildRequiredNewAppCompletion(
          typeof content === 'string' ? content : '',
          allToolCalls,
          fullResponse,
        );
        if (requiredNewAppCompletion) {
          const completionChunk = `${fullResponse && !fullResponse.endsWith("\n") ? "\n\n" : ""}${requiredNewAppCompletion}\n`;
          fullResponse += completionChunk;
          if (clientConnected) {
            safeWrite(`data: ${JSON.stringify({ type: 'chunk', content: completionChunk })}\n\n`);
          }
        }

        await runAgentHooks(projectId, agentFeatureContext, "Stop", "stop", {
          iterations: iteration,
          toolCalls: allToolCalls.length,
          responseLength: fullResponse.length,
        }).catch((err) => console.warn("Stop hook failed:", err?.message || err));

        // Mark all actions as completed
        const completedActions = allActions.map(action => ({
          ...action,
          status: 'completed' as const
        }));

        if (clientConnected && completedActions.length > 0) {
          safeWrite(`data: ${JSON.stringify({ type: 'actions_completed', actions: completedActions })}\n\n`);
        }

        const hasVisibleWork = allToolCalls.some(call => call?.name && !call.name.startsWith("_")) || completedActions.length > 0;
        const finalToolCalls = hasVisibleWork
          ? [...allToolCalls, buildWorkSummaryToolCall(allToolCalls, agentStartedAt)]
          : allToolCalls;

        clearInterval(persistInterval);
        await storage.updateMessage(assistantMessageId, {
          content: fullResponse,
          toolCalls: finalToolCalls.length > 0 ? finalToolCalls : null,
          actions: completedActions.length > 0 ? completedActions : null,
          isStreaming: false,
        });

        const chargedMicro = await chargeAiUsage(subscription, projectId, assistantMessageId, {
          mode,
          enableReasoning: enableReasoning || false,
          iterations: iteration,
          outputChars: fullResponse.length + fullThinking.length,
          toolCalls: allToolCalls.length,
        });
        if (clientConnected && chargedMicro > 0) {
          safeWrite(`data: ${JSON.stringify({ type: 'credits_charged', credits: chargedMicro / CREDIT_MICROS })}\n\n`);
        }

        // Auto-run workflow command if file changes were made
        const updatedProject = await storage.getProject(projectId);
        if (updatedProject?.workflowCommand && allToolCalls.length > 0) {
          const hasFileChanges = allToolCalls.some(tc =>
            ['write_file', 'write_files', 'edit_file', 'edit_files', 'edit_file_range', 'edit_file_ranges', 'create_boilerplate'].includes(tc.name)
          );
          if (hasFileChanges) {
            console.log(`Auto-running workflow command: ${updatedProject.workflowCommand}`);
            startWorkflowCommand(projectId, updatedProject.workflowCommand).catch(err =>
              console.error('Auto-run workflow command error:', err)
            );
          }
        }

        clearInterval(keepaliveInterval);
        releaseAgentRun();

        if (clientConnected) {
          // Send done twice with an explicit flush in between so even if a
          // single SSE frame is dropped by an intermediate proxy, the client
          // still sees the completion signal and exits the streaming state.
          safeWrite(`data: ${JSON.stringify({ type: 'done', iterations: iteration })}\n\n`);
          try { (res as any).flush?.(); } catch {}
          await new Promise(r => setTimeout(r, 30));
          safeWrite(`data: ${JSON.stringify({ type: 'done', iterations: iteration })}\n\n`);
          try { (res as any).flush?.(); } catch {}
          res.end();
        }
      } catch (error: any) {
        console.error('Streaming error:', error);
        releaseAgentRun();
        await runAgentHooks(projectId, agentFeatureContext, "Stop", "error", {
          error: error.message,
          toolCalls: allToolCalls.length,
          responseLength: fullResponse.length,
        }).catch((err) => console.warn("Stop hook failed:", err?.message || err));
        clearInterval(keepaliveInterval);
        clearInterval(persistInterval);
        try {
          const hasVisibleWork = allToolCalls.some(call => call?.name && !call.name.startsWith("_")) || allActions.length > 0;
          const finalToolCalls = hasVisibleWork
            ? [...allToolCalls, buildWorkSummaryToolCall(allToolCalls, agentStartedAt)]
            : allToolCalls;
          await storage.updateMessage(assistantMessageId, {
            content: fullResponse + (fullResponse ? "\n\n" : "") + `_Error: ${error.message}_`,
            toolCalls: finalToolCalls.length > 0 ? finalToolCalls : null,
            actions: allActions.length > 0 ? allActions : null,
            isStreaming: false,
          });
        } catch { }
        if (clientConnected) {
          res.write(`data: ${JSON.stringify({ type: 'error', message: error.message })}\n\n`);
          res.end();
        }
      }
    } catch (error: any) {
      console.error('Stream setup error:', error);
      res.status(500).json({ error: error.message });
    }
  });

  // === BILLING ROUTES ===

  app.get("/api/billing", requireAuth, async (req: Request, res) => {
    try {
      const subscription = await getOrCreateSubscription(req.userId!);
      const paymentHistory = await storage.getPaymentsByUserId(req.userId!);
      const projectCount = await storage.getUserProjectCount(req.userId!);
      const balanceMicro = storage.getCreditBalanceMicro(subscription);
      const spentMicro = subscription.creditsSpentMicro || 0;
      const [breakdown, transactions] = await Promise.all([
        storage.getCreditSpendBreakdown(req.userId!, new Date(subscription.billingCycleStart)),
        storage.getCreditTransactionsByUserId(req.userId!, 30),
      ]);

      const round2 = (micro: number) => Math.round((micro / CREDIT_MICROS) * 100) / 100;

      res.json({
        subscription: {
          id: subscription.id,
          plan: subscription.plan,
          status: subscription.status,
          creditsTotal: subscription.creditsTotal,
          // Legacy fields kept for older clients: "used" is now fractional.
          creditsUsed: round2(spentMicro),
          creditsRemaining: round2(balanceMicro),
          billingCycleStart: subscription.billingCycleStart,
          billingCycleEnd: subscription.billingCycleEnd,
        },
        credits: {
          total: subscription.creditsTotal,
          spent: round2(spentMicro),
          balance: round2(balanceMicro),
          breakdown: breakdown.map((b) => ({ type: b.type, credits: round2(b.totalMicro), count: b.count })),
          transactions: transactions.map((t) => ({
            id: t.id,
            type: t.type,
            credits: round2(t.amountMicro),
            meta: t.meta,
            createdAt: t.createdAt,
          })),
          pricing: {
            deployment: DEPLOYMENT_COST_MICRO / CREDIT_MICROS,
            aiMin: AI_USAGE_PRICING.minMicro / CREDIT_MICROS,
            aiMax: AI_USAGE_PRICING.maxMicro / CREDIT_MICROS,
            topupPriceUsd: CREDIT_PRICE_USD,
          },
        },
        usage: {
          messagesUsed: round2(spentMicro),
          messagesTotal: subscription.creditsTotal,
          projectCount,
          maxProjects: PLAN_CONFIGS[subscription.plan as PlanType]?.maxProjects ?? 2,
        },
        payments: paymentHistory,
        plans: PLAN_CONFIGS,
      });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/billing/create-order", requireAuth, billingLimiter, async (req: Request, res) => {
    try {
      const { plan } = req.body;
      if (!plan || !PLAN_CONFIGS[plan as PlanType] || plan === "free") {
        return res.status(400).json({ error: "Invalid plan selected" });
      }

      const planConfig = PLAN_CONFIGS[plan as PlanType];
      const user = await storage.getUser(req.userId!);
      if (!user) return res.status(404).json({ error: "User not found" });

      const orderId = `order_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;

      const siteUrl = process.env.NODE_ENV === "production"
        ? "https://infonex.tech"
        : `https://${process.env.REPLIT_DEV_DOMAIN || "localhost:5000"}`;

      const cashfreeOrder = await createCashfreeOrder({
        orderId,
        orderAmount: planConfig.price,
        orderCurrency: "INR",
        customerEmail: user.email,
        customerId: user.id.substring(0, 50),
        customerName: user.displayName || user.email.split("@")[0],
        customerPhone: req.body.phone || "9999999999",
        returnUrl: `${siteUrl}/billing?order_id=${orderId}`,
      });

      await storage.createPayment({
        userId: req.userId!,
        cashfreeOrderId: orderId,
        cfOrderId: cashfreeOrder.cf_order_id,
        amount: planConfig.price,
        currency: "INR",
        plan,
        status: "pending",
        paymentSessionId: cashfreeOrder.payment_session_id,
      });

      res.json({
        orderId,
        paymentSessionId: cashfreeOrder.payment_session_id,
        cfOrderId: cashfreeOrder.cf_order_id,
        environment: process.env.CASHFREE_ENV || "sandbox",
      });
    } catch (error: any) {
      console.error("Create order error:", error);
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/billing/buy-credits", requireAuth, billingLimiter, async (req: Request, res) => {
    try {
      const { credits } = req.body;
      const numCredits = parseInt(credits, 10);
      if (!numCredits || numCredits < 1 || numCredits > 500) {
        return res.status(400).json({ error: "Credits must be between 1 and 500" });
      }

      const amountUSD = numCredits * CREDIT_PRICE_USD;
      const amountINR = numCredits * CREDIT_PRICE_INR;

      const user = await storage.getUser(req.userId!);
      if (!user) return res.status(404).json({ error: "User not found" });

      const subscription = await getOrCreateSubscription(req.userId!);

      const orderId = `credits_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
      const siteUrl = process.env.NODE_ENV === "production"
        ? "https://infonex.tech"
        : `https://${process.env.REPLIT_DEV_DOMAIN || "localhost:5000"}`;

      const cashfreeOrder = await createCashfreeOrder({
        orderId,
        orderAmount: amountINR,
        orderCurrency: "INR",
        customerEmail: user.email,
        customerId: user.id.substring(0, 50),
        customerName: user.displayName || user.email.split("@")[0],
        customerPhone: req.body.phone || "9999999999",
        returnUrl: `${siteUrl}/billing?order_id=${orderId}`,
      });

      await storage.createPayment({
        userId: req.userId!,
        cashfreeOrderId: orderId,
        amount: amountINR,
        currency: "INR",
        plan: `credits_${numCredits}`,
        status: "pending",
      });

      res.json({
        orderId,
        credits: numCredits,
        amountINR,
        amountUSD,
        paymentSessionId: cashfreeOrder.payment_session_id,
        cfOrderId: cashfreeOrder.cf_order_id,
        environment: process.env.CASHFREE_ENV || "sandbox",
      });
    } catch (error: any) {
      console.error("Buy credits error:", error);
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/billing/verify", requireAuth, billingLimiter, async (req: Request, res) => {
    try {
      const { orderId } = req.body;
      if (!orderId) return res.status(400).json({ error: "Order ID required" });

      const payment = await storage.getPaymentByOrderId(orderId);
      if (!payment) return res.status(404).json({ error: "Payment not found" });
      if (payment.userId !== req.userId) return res.status(403).json({ error: "Forbidden" });

      const orderStatus = await getCashfreeOrderStatus(orderId);

      if (orderStatus.order_status === "PAID" && payment.status !== "paid") {
        await storage.updatePaymentStatus(orderId, "paid", orderStatus.cf_order_id);

        if (payment.plan.startsWith("credits_")) {
          const creditsToAdd = parseInt(payment.plan.split("_")[1], 10);
          const subscription = await getOrCreateSubscription(req.userId!);
          await storage.addCredits(subscription.id, creditsToAdd);
          return res.json({ status: "paid", type: "credits", credits: creditsToAdd, message: `${creditsToAdd} credits added successfully!` });
        }

        const plan = payment.plan as PlanType;
        await storage.upgradeSubscription(req.userId!, plan);

        return res.json({ status: "paid", plan, message: "Plan activated successfully!" });
      } else if (orderStatus.order_status === "ACTIVE") {
        return res.json({ status: "pending", message: "Payment is still being processed." });
      } else {
        await storage.updatePaymentStatus(orderId, orderStatus.order_status.toLowerCase());
        return res.json({ status: orderStatus.order_status.toLowerCase(), message: "Payment was not completed." });
      }
    } catch (error: any) {
      console.error("Verify payment error:", error);
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/billing/webhook", async (req: Request, res) => {
    try {
      const timestamp = req.headers["x-webhook-timestamp"] as string;
      const signature = req.headers["x-webhook-signature"] as string;

      if (!timestamp || !signature) {
        return res.status(400).json({ error: "Missing webhook headers" });
      }

      const rawBody = JSON.stringify(req.body);
      if (!verifyCashfreeWebhook(timestamp, rawBody, signature)) {
        console.error("Webhook signature verification failed");
        return res.status(401).json({ error: "Invalid signature" });
      }

      const { data } = req.body;
      if (!data?.order?.order_id) {
        return res.status(200).json({ received: true });
      }

      const orderId = data.order.order_id;
      const payment = await storage.getPaymentByOrderId(orderId);
      if (!payment) {
        return res.status(200).json({ received: true });
      }

      const eventType = req.body.type;
      if (eventType === "PAYMENT_SUCCESS_WEBHOOK" && payment.status !== "paid") {
        await storage.updatePaymentStatus(orderId, "paid", data.order.cf_order_id);

        if (payment.plan.startsWith("credits_")) {
          const creditsToAdd = parseInt(payment.plan.split("_")[1], 10);
          const subscription = await getOrCreateSubscription(payment.userId);
          await storage.addCredits(subscription.id, creditsToAdd);
        } else {
          const plan = payment.plan as PlanType;
          await storage.upgradeSubscription(payment.userId, plan);
        }
      } else if (eventType === "PAYMENT_FAILED_WEBHOOK") {
        await storage.updatePaymentStatus(orderId, "failed");
      }

      res.status(200).json({ received: true });
    } catch (error: any) {
      console.error("Webhook error:", error);
      res.status(200).json({ received: true });
    }
  });

  // === SEO ROUTES (SSR) ===

  const SITE_URL = "https://infonex.tech";

  // Detect search engine bots
  function isBot(ua: string): boolean {
    return /googlebot|bingbot|yandex|baiduspider|duckduckbot|slurp|facebookexternalhit|twitterbot|linkedinbot|embedly|showyoubot|outbrain|pinterestbot|applebot|oai-searchbot/i.test(ua || "");
  }

  // SSR Landing page (served to bots, SPA for users)
  app.get("/", (req, res, next) => {
    const ua = req.headers["user-agent"] || "";
    if (isBot(ua)) {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Cache-Control", "public, max-age=86400");
      return res.send(getLandingHtml());
    }
    next();
  });

  // robots.txt
  app.get("/robots.txt", (_req, res) => {
    const robotsTxt = `User-agent: *
Allow: /
Allow: /about
Allow: /glossary
Allow: /guides

Disallow: /projects
Disallow: /project/
Disallow: /login
Disallow: /api/

Sitemap: ${SITE_URL}/sitemap.xml
`;
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.send(robotsTxt);
  });

  // sitemap.xml
  app.get("/sitemap.xml", (_req, res) => {
    const urls = [
      { loc: SITE_URL, priority: "1.0", changefreq: "weekly" },
      { loc: `${SITE_URL}/about`, priority: "0.8", changefreq: "monthly" },
      { loc: `${SITE_URL}/glossary`, priority: "0.8", changefreq: "weekly" },
      { loc: `${SITE_URL}/guides`, priority: "0.8", changefreq: "weekly" },
      ...GLOSSARY_TERMS.map((t) => ({
        loc: `${SITE_URL}/glossary/${t.slug}`,
        priority: "0.6",
        changefreq: "monthly" as const,
      })),
      ...GUIDES.map((g) => ({
        loc: `${SITE_URL}/guides/${g.slug}`,
        priority: "0.7",
        changefreq: "monthly" as const,
      })),
    ];

    const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls
        .map(
          (u) => `  <url>
    <loc>${u.loc}</loc>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>
  </url>`
        )
        .join("\n")}
</urlset>`;
    res.setHeader("Content-Type", "application/xml; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.send(sitemap);
  });

  // SSR About page (served to all users — no SPA equivalent)
  app.get("/about", (_req, res) => {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.send(getAboutHtml());
  });

  // SSR Glossary pages
  app.get("/glossary", (_req, res) => {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.send(getGlossaryIndexHtml());
  });

  app.get("/glossary/:slug", (req, res) => {
    const html = getGlossaryTermHtml(req.params.slug);
    if (!html) {
      return res.status(404).send("Term not found");
    }
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.send(html);
  });

  // SSR Guide pages
  app.get("/guides", (_req, res) => {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.send(getGuidesIndexHtml());
  });

  app.get("/guides/:slug", (req, res) => {
    const html = getGuideHtml(req.params.slug);
    if (!html) {
      return res.status(404).send("Guide not found");
    }
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.send(html);
  });

  const httpServer = createServer(app);
  setupTerminalWebSocket(httpServer);
  return httpServer;
}
