import { useCallback, useState, useRef, useEffect, useMemo, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useParams, useLocation } from "wouter";
import { Send, Bot, User as UserIcon, Loader2, Wrench, FileCode, Terminal, Play, Copy, Check, Sparkles, Image as ImageIcon, X, MessageSquare, Brain, AlertCircle, Crown, Gauge, Lock, Paperclip, File as FileIcon, ClipboardList, LayoutTemplate, Code2, ShieldCheck, Wand2, BookText, Maximize2, Clock, CheckCircle2, XCircle, Search, ExternalLink, Gamepad2, Box, Download as DownloadIcon } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { usePlan } from "@/hooks/usePlan";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Checkbox } from "@/components/ui/checkbox";
import { Logo } from "@/components/Logo";
import { ChevronDown, ChevronUp, ArrowUp, Square } from "lucide-react";
import { AgentModeSelector } from "@/components/AgentModeSelector";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { queryClient } from "@/lib/queryClient";
import { setLocalAgentBusy } from "@/hooks/useAgentBusy";
import { useAuth } from "@/hooks/useAuth";
import { getAuthToken } from "@/lib/authToken";
import type { Message } from "@shared/schema";
import { cn, shortenPaths } from "@/lib/utils";
import { formatDistanceToNow } from "date-fns";
import { ActionSteps } from "@/components/ActionSteps";
import { SecretsRequestCard, type SecretsRequest } from "@/components/SecretsRequestCard";

interface ToolCall {
  id?: string;
  name: string;
  summary?: string;
  arguments?: any;
  result?: any;
  status?: 'in_progress' | 'completed' | 'error';
  displayAfterContentLength?: number;
  displayOrder?: number;
}

interface Action {
  description: string;
  status?: 'pending' | 'in_progress' | 'completed' | 'error';
}

interface AgentTask {
  taskId: string;
  phase: string;
  title: string;
  description?: string;
  status: 'in_progress' | 'completed' | 'error';
  result?: string;
  durationMs?: number;
  toolCount?: number;
  startedAt: number;
  displayAfterContentLength?: number;
  output?: string;
}

interface WorkSummaryStats {
  durationMs?: number;
  actionCount: number;
  itemsReadLines: number;
  codeAddedLines: number;
  codeRemovedLines: number;
}

const MAX_ATTACHMENTS = 5;

function mergeSecretsRequests(current: SecretsRequest[], incoming: SecretsRequest[]): SecretsRequest[] {
  if (incoming.length === 0) return current;
  const byId = new Map(current.map((request) => [request.requestId, request]));
  for (const request of incoming) {
    const existing = byId.get(request.requestId);
    byId.set(request.requestId, {
      ...existing,
      ...request,
      resolved: existing?.resolved ?? request.resolved,
    });
  }
  return Array.from(byId.values()).sort(
    (a, b) => (a.createdAt || 0) - (b.createdAt || 0),
  );
}

// InfonexAgent brand icon using the official logo
function AgentGridIcon({ className = "" }: { className?: string }) {
  return <Logo className={className} />;
}

// Animated working indicator. The label escalates with elapsed time so the
// user knows things are still happening, and a few playful phrases get mixed
// in early on so a long wait doesn't feel like a frozen "Working...".
const WORKING_PHASES: { until: number; phrases: string[] }[] = [
  // 0–30s: light & playful
  {
    until: 30_000,
    phrases: ["Working", "Cooking", "Brewing", "Crunching", "Whipping it up"],
  },
  // 30s–60s: shift to "Thinking"
  {
    until: 60_000,
    phrases: ["Thinking", "Reasoning it through", "Mulling it over"],
  },
  // 60s–120s: "Still thinking"
  {
    until: 120_000,
    phrases: ["Still thinking", "Deep in thought", "Working through it"],
  },
  // 120s+: reassurance
  {
    until: Infinity,
    phrases: [
      "Hang tight, almost there",
      "This one's a doozy — still on it",
      "Heavy lifting in progress",
      "Don't worry, still cooking",
      "Untangling the tricky bits",
    ],
  },
];

function pickPhrase(elapsedMs: number): string {
  const phase = WORKING_PHASES.find((p) => elapsedMs < p.until) ?? WORKING_PHASES[WORKING_PHASES.length - 1];
  // Rotate every ~7s within a phase so the line changes without flicker.
  const slot = Math.floor(elapsedMs / 7_000) % phase.phrases.length;
  return phase.phrases[slot];
}

function WorkingIndicator() {
  const [dots, setDots] = useState(".");
  const [phrase, setPhrase] = useState(() => pickPhrase(0));

  useEffect(() => {
    const startedAt = Date.now();
    const frames = [".", "..", "..."];
    let i = 0;
    const id = setInterval(() => {
      i = (i + 1) % frames.length;
      setDots(frames[i]);
      setPhrase(pickPhrase(Date.now() - startedAt));
    }, 480);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="flex items-center gap-2 px-1 py-0.5 animate-in fade-in duration-300">
      <span className="relative flex h-4 w-4 shrink-0">
        {/* Outer pulse ring */}
        <span className="absolute inset-0 rounded-full bg-primary/25 animate-ping" />
        <AgentGridIcon className="relative h-4 w-4 text-primary" />
      </span>
      <span className="text-sm text-muted-foreground font-medium">
        {phrase}<span className="inline-block w-5 text-left">{dots}</span>
      </span>
    </div>
  );
}

function CodeBlock({ code, language = "javascript" }: { code: string; language?: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="relative group my-3 max-w-full">
      <div className="flex items-center justify-between px-3 sm:px-4 py-2 bg-muted/50 border border-border rounded-t-lg">
        <span className="text-xs font-mono text-muted-foreground uppercase truncate">{language}</span>
        <Button
          variant="ghost"
          size="sm"
          onClick={handleCopy}
          className="h-6 px-2 text-xs opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity flex-shrink-0"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 mr-1" />
              Copied
            </>
          ) : (
            <>
              <Copy className="h-3 w-3 mr-1" />
              Copy
            </>
          )}
        </Button>
      </div>
      <pre className="overflow-x-auto rounded-b-lg border border-t-0 border-border bg-muted/30 p-3 sm:p-4 text-sm max-w-full">
        <code className="font-mono text-[10px] xs:text-xs sm:text-sm block break-all whitespace-pre-wrap">{code}</code>
      </pre>
    </div>
  );
}

function getToolIcon(toolName: string) {
  if (toolName === 'create_boilerplate') return <Sparkles className="h-3.5 w-3.5" />;
  if (toolName === 'game_design_plan') return <Gamepad2 className="h-3.5 w-3.5" />;
  if (toolName === 'create_game_boilerplate') return <Gamepad2 className="h-3.5 w-3.5" />;
  if (toolName === 'write_file' || toolName === 'write_files') return <FileCode className="h-3.5 w-3.5" />;
  if (toolName === 'edit_file' || toolName === 'edit_files' || toolName === 'edit_file_range' || toolName === 'edit_file_ranges') return <FileCode className="h-3.5 w-3.5" />;
  if (toolName === 'delete_file') return <X className="h-3.5 w-3.5" />;
  if (toolName === 'list_files') return <FileCode className="h-3.5 w-3.5" />;
  if (toolName === 'read_file') return <FileCode className="h-3.5 w-3.5" />;
  if (toolName === 'read_files') return <BookText className="h-3.5 w-3.5" />;
  if (toolName === 'read_file_range') return <BookText className="h-3.5 w-3.5" />;
  if (toolName === 'grep_code' || toolName === 'search_filesystem') return <Search className="h-3.5 w-3.5" />;
  if (toolName === 'project_map') return <LayoutTemplate className="h-3.5 w-3.5" />;
  if (toolName === 'project_health') return <Gauge className="h-3.5 w-3.5" />;
  if (toolName === 'symbol_outline') return <LayoutTemplate className="h-3.5 w-3.5" />;
  if (toolName === 'inspect_dependencies' || toolName === 'packager_tool' || toolName === 'programming_language_install_tool') return <ClipboardList className="h-3.5 w-3.5" />;
  if (toolName === 'create_postgresql_database_tool' || toolName === 'check_database_status' || toolName === 'execute_sql_tool') return <Terminal className="h-3.5 w-3.5" />;
  if (toolName === 'tinyfish_search' || toolName === 'serper_web_search') return <Search className="h-3.5 w-3.5" />;
  if (toolName === 'tinyfish_fetch' || toolName === 'web_fetch' || toolName === 'fetch_tool') return <BookText className="h-3.5 w-3.5" />;
  if (toolName === 'tinyfish_browser') return <ExternalLink className="h-3.5 w-3.5" />;
  if (toolName === 'run_shell' || toolName === 'bash' || toolName === 'shell_command_application_feedback_tool' || toolName === 'vnc_window_application_feedback') return <Terminal className="h-3.5 w-3.5" />;
  if (toolName === 'run_code') return <Play className="h-3.5 w-3.5" />;
  if (toolName === 'configure_workflow' || toolName === 'workflows_set_run_config_tool') return <Wrench className="h-3.5 w-3.5" />;
  if (toolName === 'restart_application' || toolName === 'restart_workflow' || toolName === 'workflows_remove_run_config_tool') return <Wrench className="h-3.5 w-3.5" />;
  if (toolName === 'verify_app' || toolName === 'web_application_feedback_tool') return <Wrench className="h-3.5 w-3.5" />;
  if (toolName === 'take_screenshot') return <Wrench className="h-3.5 w-3.5" />;
  if (toolName === 'self_review' || toolName === 'report_progress') return <ClipboardList className="h-3.5 w-3.5" />;
  if (toolName === 'code_review' || toolName === 'security_review') return <ShieldCheck className="h-3.5 w-3.5" />;
  if (toolName === 'copy_attachment_to_sandbox') return <Paperclip className="h-3.5 w-3.5" />;
  if (toolName === 'ask_secrets' || toolName === 'check_secrets') return <Lock className="h-3.5 w-3.5" />;
  if (toolName === 'sketchfab_search' || toolName === 'sketchfab_model_details') return <Box className="h-3.5 w-3.5" />;
  if (toolName === 'sketchfab_download') return <DownloadIcon className="h-3.5 w-3.5" />;
  return <Wrench className="h-3.5 w-3.5" />;
}

function getToolDisplayText(tool: ToolCall): string {
  const args = tool.arguments || {};
  const filePath = typeof args.path === 'string' ? args.path : '';
  const command = typeof args.command === 'string' ? args.command : '';

  switch (tool.name) {
    case 'create_boilerplate':
      return `Created ${args.type || 'react-vite'} boilerplate`;
    case 'game_design_plan':
      return `Planned game systems`;
    case 'create_game_boilerplate':
      return `Created game starter`;
    case 'write_file':
      return `Created ${filePath}`;
    case 'write_files':
      return `Saved ${Array.isArray(args.files) ? args.files.length : 0} files`;
    case 'edit_file':
      return `Edited ${filePath}`;
    case 'edit_files':
      return `Edited ${Array.isArray(args.edits) ? args.edits.length : 0} replacements`;
    case 'edit_file_range':
      return `Edited ${filePath}:${args.start_line || '?'}-${args.end_line || '?'}`;
    case 'edit_file_ranges':
      return `Edited ${Array.isArray(args.edits) ? args.edits.length : 0} line ranges`;
    case 'delete_file':
      return `Deleted ${filePath}`;
    case 'read_file':
      return `Opened ${filePath}`;
    case 'read_files':
      return `Opened ${Array.isArray(args.paths) ? args.paths.length : 0} files`;
    case 'read_file_range':
      return `Opened ${Array.isArray(args.ranges) ? args.ranges.length : 0} file ranges`;
    case 'list_files':
      return `Listed project files`;
    case 'grep_code':
      return `Searched code for ${args.query || 'matches'}`;
    case 'search_filesystem':
      return `Searched filesystem`;
    case 'project_map':
      return `Mapped project`;
    case 'project_health':
      return `Checked project health`;
    case 'symbol_outline':
      return `Outlined symbols`;
    case 'inspect_dependencies':
      return `Inspected dependencies`;
    case 'packager_tool':
      return `${args.install_or_uninstall === 'uninstall' ? 'Uninstalled' : 'Installed'} packages`;
    case 'programming_language_install_tool':
      return `Installed language runtime`;
    case 'create_postgresql_database_tool':
      return `Created PostgreSQL database`;
    case 'check_database_status':
      return `Checked database status`;
    case 'execute_sql_tool':
      return `Executed SQL`;
    case 'tinyfish_search':
    case 'serper_web_search':
      return `Searched TinyFish for ${args.query || 'information'}`;
    case 'tinyfish_fetch':
      return `Fetched ${Array.isArray(args.urls) ? args.urls.length : 0} link${Array.isArray(args.urls) && args.urls.length === 1 ? '' : 's'}`;
    case 'web_fetch':
    case 'fetch_tool':
      return `Fetched link`;
    case 'run_shell':
      return `Ran: ${command}`;
    case 'bash':
      return args.restart ? `Restarted bash session` : `Ran: ${command}`;
    case 'tinyfish_browser':
      return `Created browser session`;
    case 'run_code':
      return `Executed ${args.language || 'code'} snippet`;
    case 'configure_workflow':
      return `Configured workflow`;
    case 'workflows_set_run_config_tool':
      return `Configured ${args.name || 'workflow'}`;
    case 'restart_application':
      return `Restarted application`;
    case 'restart_workflow':
      return `Restarted ${args.name || 'workflow'}`;
    case 'workflows_remove_run_config_tool':
      return `Removed ${args.name || 'workflow'}`;
    case 'verify_app':
      return `Verified app is running`;
    case 'take_screenshot':
      return `Captured screenshot`;
    case 'web_application_feedback_tool':
      return `Checked app feedback`;
    case 'shell_command_application_feedback_tool':
      return `Ran shell feedback command`;
    case 'vnc_window_application_feedback':
      return `Ran VNC command`;
    case 'self_review':
      return `Reviewed changes`;
    case 'code_review':
      return `Ran code review`;
    case 'security_review':
      return `Ran security review`;
    case 'request_secrets':
    case 'ask_secrets':
      return `Requested secrets`;
    case 'check_secrets':
      return `Checked secrets`;
    case 'report_progress':
      return `Reported progress`;
    case 'suggest_deploy':
      return `Suggested deployment`;
    case 'str_replace_editor':
      return `${args.command || 'Edited'} ${filePath || args.path || 'file'}`;
    case 'copy_attachment_to_sandbox':
      return `Copied attachment to ${args.destination_path || 'project'}`;
    case 'sketchfab_search':
      return `Searched 3D models`;
    case 'sketchfab_model_details':
      return `Checked 3D model details`;
    case 'sketchfab_download':
      return `Downloaded 3D model`;
    default:
      return tool.summary || tool.name;
  }
}

function getToolHeadlineText(tool: ToolCall): string {
  const args = tool.arguments || {};
  switch (tool.name) {
    case 'run_shell':
    case 'bash':
    case 'run_code':
      return 'Ran command';
    case 'restart_application':
    case 'restart_workflow':
      return 'Restarted application';
    case 'workflows_set_run_config_tool':
      return 'Configured workflow';
    case 'workflows_remove_run_config_tool':
      return 'Removed workflow';
    case 'game_design_plan':
      return 'Planned game systems';
    case 'create_game_boilerplate':
      return 'Created game starter';
    case 'project_map':
      return 'Mapped project';
    case 'project_health':
      return 'Checked project health';
    case 'read_files':
      return 'Read project files';
    case 'read_file_range':
      return 'Read file ranges';
    case 'grep_code':
      return 'Searched code';
    case 'search_filesystem':
      return 'Searched filesystem';
    case 'inspect_dependencies':
      return 'Inspected dependencies';
    case 'packager_tool':
      return 'Updated packages';
    case 'programming_language_install_tool':
      return 'Installed runtime';
    case 'create_postgresql_database_tool':
      return 'Created database';
    case 'check_database_status':
      return 'Checked database';
    case 'execute_sql_tool':
      return 'Executed SQL';
    case 'symbol_outline':
      return 'Outlined symbols';
    case 'write_file':
      return `Created ${typeof args.path === 'string' ? args.path : 'file'}`;
    case 'write_files':
      return `Saved ${Array.isArray(args.files) ? args.files.length : 0} files`;
    case 'edit_file':
      return `Edited ${typeof args.path === 'string' ? args.path : 'file'}`;
    case 'edit_files':
      return `Edited ${Array.isArray(args.edits) ? args.edits.length : 0} replacements`;
    case 'edit_file_range':
      return `Edited ${typeof args.path === 'string' ? args.path : 'file'}:${args.start_line || '?'}-${args.end_line || '?'}`;
    case 'edit_file_ranges':
      return `Edited ${Array.isArray(args.edits) ? args.edits.length : 0} line ranges`;
    case 'tinyfish_search':
    case 'serper_web_search':
      return 'Searched TinyFish';
    case 'tinyfish_fetch':
      return 'Fetched links';
    case 'web_fetch':
    case 'fetch_tool':
      return 'Fetched link';
    case 'tinyfish_browser':
      return 'Created browser session';
    case 'self_review':
      return 'Reviewed changes';
    case 'code_review':
      return 'Ran code review';
    case 'security_review':
      return 'Ran security review';
    case 'ask_secrets':
      return 'Requested secrets';
    case 'check_secrets':
      return 'Checked secrets';
    case 'web_application_feedback_tool':
      return 'Checked app feedback';
    case 'shell_command_application_feedback_tool':
      return 'Ran shell feedback';
    case 'vnc_window_application_feedback':
      return 'Ran VNC command';
    case 'str_replace_editor':
      return `${args.command || 'Edited'} ${typeof args.path === 'string' ? args.path : 'file'}`;
    default:
      return getToolDisplayText(tool);
  }
}

function isSerperTool(tool: ToolCall): boolean {
  return tool.name === 'tinyfish_search' || tool.name === 'serper_web_search';
}

function isCheckpointTool(tool: ToolCall): boolean {
  return tool.name === 'create_checkpoint';
}

function isRestartTool(tool: ToolCall): boolean {
  return tool.name === 'restart_application';
}

function isVisualCheckTool(tool: ToolCall): boolean {
  return tool.name === 'verify_app' || tool.name === 'take_screenshot';
}

function isWebFetchTool(tool: ToolCall): boolean {
  return tool.name === 'tinyfish_fetch' || tool.name === 'web_fetch' || tool.name === 'fetch_tool';
}

function isProjectMapTool(tool: ToolCall): boolean {
  return tool.name === 'project_map';
}

function isProjectHealthTool(tool: ToolCall): boolean {
  return tool.name === 'project_health';
}

function isReadFilesTool(tool: ToolCall): boolean {
  return tool.name === 'read_files' || tool.name === 'read_file_range';
}

function isDependencyTool(tool: ToolCall): boolean {
  return tool.name === 'inspect_dependencies';
}

function isGameTool(tool: ToolCall): boolean {
  return tool.name === 'game_design_plan' || tool.name === 'create_game_boilerplate';
}

function isModelSearchTool(tool: ToolCall): boolean {
  return tool.name === 'sketchfab_search';
}

function isModelDetailsTool(tool: ToolCall): boolean {
  return tool.name === 'sketchfab_model_details';
}

function isModelDownloadTool(tool: ToolCall): boolean {
  return tool.name === 'sketchfab_download';
}

function is3DModelTool(tool: ToolCall): boolean {
  return isModelSearchTool(tool) || isModelDetailsTool(tool) || isModelDownloadTool(tool);
}

function isWriteFileTool(tool: ToolCall): boolean {
  return tool.name === 'write_file' || tool.name === 'write_files';
}

function isEditFileTool(tool: ToolCall): boolean {
  return tool.name === 'edit_file' || tool.name === 'edit_files' ||
    tool.name === 'edit_file_range' || tool.name === 'edit_file_ranges';
}

function get3DModelLabel(tool: ToolCall): string {
  if (isModelSearchTool(tool)) {
    if (tool.status === 'in_progress') return 'Searching 3D models';
    if (tool.status === 'error') return '3D model search failed';
    return 'Searched 3D models';
  }
  if (isModelDetailsTool(tool)) {
    if (tool.status === 'in_progress') return 'Loading 3D model details';
    if (tool.status === 'error') return '3D model lookup failed';
    return 'Checked 3D model details';
  }
  if (isModelDownloadTool(tool)) {
    if (tool.status === 'in_progress') return 'Downloading 3D model';
    if (tool.status === 'error') return '3D model download failed';
    return 'Downloaded 3D model';
  }
  return '3D model tool';
}

function getSerperLabel(tool: ToolCall): string {
  if (tool.status === 'in_progress') return 'Searching on web';
  if (tool.status === 'error') return 'Web search failed';
  return 'Searched on web';
}

function getCheckpointLabel(tool: ToolCall): string {
  if (tool.status === 'in_progress') return 'Creating checkpoint';
  if (tool.status === 'error') return 'Checkpoint failed';
  return 'Created Checkpoint';
}

function getWebFetchLabel(tool: ToolCall): string {
  if (tool.status === 'in_progress') return 'Fetching link';
  if (tool.status === 'error') return 'Fetch failed';
  return 'Fetched link';
}

function getSerperSources(tool: ToolCall): Array<{ title: string; link: string; snippet?: string; source?: string; date?: string }> {
  const results = tool.result?.results;
  if (!Array.isArray(results)) return [];
  return results
    .map((item: any) => ({
      title: typeof item?.title === 'string' && item.title.trim() ? item.title.trim() : 'Untitled source',
      link: typeof item?.link === 'string' ? item.link : '',
      snippet: typeof item?.snippet === 'string' ? item.snippet : '',
      source: typeof item?.source === 'string' ? item.source : '',
      date: typeof item?.date === 'string' ? item.date : '',
    }))
    .filter((item) => item.link || item.snippet || item.title);
}

function getSerperAnswerSummary(answerBox: unknown): string {
  if (!answerBox || typeof answerBox !== 'object') return '';
  const box = answerBox as Record<string, any>;
  const candidates = [
    box.answer,
    box.snippet,
    box.title,
    Array.isArray(box.snippetHighlighted) ? box.snippetHighlighted.join(', ') : undefined,
  ];
  return candidates.find((value) => typeof value === 'string' && value.trim())?.trim() || '';
}

function hasToolDetails(tool: ToolCall): boolean {
  if (isSerperTool(tool)) {
    return tool.status !== 'in_progress' && (getSerperSources(tool).length > 0 || !!getSerperAnswerSummary(tool.result?.answerBox));
  }
  if (isCheckpointTool(tool)) {
    return tool.status !== 'in_progress' && !!tool.result && typeof tool.result === 'object';
  }
  if (isRestartTool(tool)) {
    return tool.status !== 'in_progress' && !!tool.result && typeof tool.result === 'object';
  }
  if (isVisualCheckTool(tool)) {
    return tool.status !== 'in_progress' && !!tool.result && typeof tool.result === 'object';
  }
  if (isWebFetchTool(tool)) {
    return tool.status !== 'in_progress' && !!tool.result && typeof tool.result === 'object';
  }
  if (isProjectMapTool(tool) || isProjectHealthTool(tool) || isReadFilesTool(tool) || isDependencyTool(tool)) {
    return tool.status !== 'in_progress' && !!tool.result && typeof tool.result === 'object';
  }
  if (isGameTool(tool)) {
    return tool.status !== 'in_progress' && !!tool.result && typeof tool.result === 'object';
  }
  if (is3DModelTool(tool)) {
    return tool.status !== 'in_progress';
  }
  const args = tool.arguments || {};
  if (tool.name === 'run_shell' || tool.name === 'bash' || tool.name === 'run_code') {
    return typeof args.command === 'string' && args.command.length > 0;
  }
  if (tool.name === 'write_file') {
    return typeof args.content === 'string' && args.content.length > 0;
  }
  if (tool.name === 'write_files') {
    return Array.isArray(args.files) && args.files.length > 0;
  }
  if (tool.name === 'edit_file') {
    return (typeof args.old_str === 'string' && args.old_str.length > 0) ||
      (typeof args.new_str === 'string' && args.new_str.length > 0);
  }
  if (tool.name === 'edit_files' || tool.name === 'edit_file_ranges') {
    return Array.isArray(args.edits) && args.edits.length > 0;
  }
  if (tool.name === 'edit_file_range') {
    return typeof args.new_content === 'string' && args.new_content.length > 0;
  }
  return false;
}

const CODE_KEYWORDS = new Set([
  'abstract', 'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue',
  'default', 'delete', 'do', 'else', 'enum', 'export', 'extends', 'false', 'finally',
  'for', 'from', 'function', 'if', 'implements', 'import', 'in', 'interface', 'let',
  'new', 'null', 'of', 'private', 'protected', 'public', 'return', 'static', 'super',
  'switch', 'this', 'throw', 'true', 'try', 'type', 'typeof', 'undefined', 'var',
  'void', 'while', 'with', 'yield',
]);

function getLanguageFromPath(path?: string): string {
  const extension = (path || '').split('?')[0].split('.').pop()?.toLowerCase() || '';
  const map: Record<string, string> = {
    tsx: 'tsx',
    ts: 'typescript',
    jsx: 'jsx',
    js: 'javascript',
    mjs: 'javascript',
    cjs: 'javascript',
    css: 'css',
    scss: 'scss',
    html: 'html',
    json: 'json',
    md: 'markdown',
    py: 'python',
    sh: 'shell',
    bash: 'shell',
    yml: 'yaml',
    yaml: 'yaml',
    sql: 'sql',
  };
  return map[extension] || extension || 'code';
}

function tokenClass(token: string, language: string): string {
  if (/^(\/\/|\/\*|\*\/|\*)/.test(token) || (/^#/.test(token) && !['css', 'scss'].includes(language))) {
    return 'text-slate-500 italic';
  }
  if (/^(['"`])/.test(token)) return 'text-emerald-400';
  if (/^<\/?[A-Za-z]/.test(token)) return 'text-pink-400';
  if (/^#[0-9a-fA-F]{3,8}\b/.test(token)) return 'text-amber-300';
  if (/^\b\d/.test(token)) return 'text-amber-300';
  if (CODE_KEYWORDS.has(token)) return 'text-sky-400';
  if (/^[A-Za-z_$][\w$]*(?=\s*\()/.test(token)) return 'text-violet-300';
  if (/^[{}()[\].,;:]$/.test(token)) return 'text-slate-300';
  return '';
}

function highlightCodeLine(line: string, language: string): ReactNode[] {
  const comment = ['css', 'scss'].includes(language) ? String.raw`\/\*.*?\*\/` : String.raw`\/\/.*|\/\*.*?\*\/|#.*`;
  const pattern = new RegExp(
    [
      comment,
      String.raw`"(?:\\.|[^"\\])*"`,
      String.raw`'(?:\\.|[^'\\])*'`,
      String.raw`` + "`" + String.raw`(?:\\.|[^` + "`" + String.raw`\\])*` + "`",
      String.raw`<\/?[A-Za-z][\w:.-]*`,
      String.raw`#[0-9a-fA-F]{3,8}\b`,
      String.raw`\b\d+(?:\.\d+)?\b`,
      String.raw`\b[A-Za-z_$][\w$]*(?=\s*\()`,
      String.raw`\b[A-Za-z_$][\w$]*\b`,
      String.raw`[{}()[\].,;:]`,
    ].join('|'),
    'g',
  );

  const nodes: ReactNode[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(line)) !== null) {
    if (match.index > cursor) nodes.push(line.slice(cursor, match.index));
    const token = match[0];
    const className = tokenClass(token, language);
    nodes.push(className ? <span key={`${match.index}-${token}`} className={className}>{token}</span> : token);
    cursor = match.index + token.length;
  }
  if (cursor < line.length) nodes.push(line.slice(cursor));
  return nodes.length ? nodes : [' '];
}

function CodePreview({
  code,
  path,
  tone = 'neutral',
  label,
  maxHeight = 'max-h-72',
}: {
  code: string;
  path?: string;
  tone?: 'neutral' | 'add' | 'remove';
  label?: string;
  maxHeight?: string;
}) {
  const language = getLanguageFromPath(path);
  const lines = (code || '').split(/\r?\n/);
  const toneClass = tone === 'add'
    ? 'border-emerald-500/35'
    : tone === 'remove'
      ? 'border-red-500/35'
      : 'border-slate-700/80';

  return (
    <div className={cn("max-w-full overflow-hidden rounded-md border bg-[#0d0b12] text-slate-100 shadow-sm", toneClass)}>
      <div className="flex items-center justify-between gap-3 border-b border-slate-700/70 px-2.5 py-1.5 text-[10px]">
        <span className="min-w-0 truncate font-mono text-slate-400">{label || path || language}</span>
        <span className="shrink-0 rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono uppercase text-slate-400">
          {language}
        </span>
      </div>
      <pre className={cn("max-w-full overflow-auto p-0 text-[11px] leading-relaxed", maxHeight)}>
        {lines.map((line, index) => (
          <div key={index} className="grid min-w-0 grid-cols-[2.5rem_minmax(0,1fr)] border-b border-slate-800/50 last:border-b-0">
            <span className="select-none border-r border-slate-800/80 px-2 py-0.5 text-right font-mono text-slate-600">
              {index + 1}
            </span>
            <code className="min-w-0 whitespace-pre-wrap break-words px-2 py-0.5 font-mono text-[11px]">
              {highlightCodeLine(line, language)}
            </code>
          </div>
        ))}
      </pre>
    </div>
  );
}

function ToolDetailsPanel({ tool }: { tool: ToolCall }) {
  const args = tool.arguments || {};
  if (isSerperTool(tool)) {
    const sources = getSerperSources(tool);
    const answerSummary = getSerperAnswerSummary(tool.result?.answerBox);
    return (
      <div className="mt-1 mb-1.5 min-w-0 max-w-full border-l border-border/40 pl-2 py-1.5 animate-in fade-in slide-in-from-top-1 duration-150 sm:ml-6 sm:pl-3">
        <div className="web-source-tray rounded-md border border-border/40 bg-muted/15 p-2">
          <div className="web-source-strip">
            {answerSummary && (
              <div className="web-source-card rounded-md border border-border/40 bg-background/80 px-2.5 py-2 text-[12px] leading-relaxed text-foreground/85 whitespace-normal break-words">
                <p className="mb-1 text-[10px] font-medium uppercase text-muted-foreground">Answer</p>
                <p>{answerSummary}</p>
              </div>
            )}
            {sources.length > 0 ? (
              <>
                {sources.map((source, index) => (
                  <div key={`${source.link || source.title}-${index}`} className="web-source-card rounded-md border border-border/35 bg-background/80 px-2.5 py-2">
                    <div className="flex items-start gap-2">
                      <span className="mt-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-muted text-[10px] font-medium text-muted-foreground">
                        {index + 1}
                      </span>
                      <div className="min-w-0 flex-1 space-y-1 overflow-hidden">
                        {source.link ? (
                          <a
                            href={source.link}
                            target="_blank"
                            rel="noreferrer"
                            className="flex max-w-full items-start gap-1 text-[12px] font-medium text-foreground hover:text-primary"
                          >
                            <span className="min-w-0 flex-1 whitespace-normal break-words">{source.title}</span>
                            <ExternalLink className="mt-0.5 h-3 w-3 shrink-0" />
                          </a>
                        ) : (
                          <p className="text-[12px] font-medium text-foreground break-words">{source.title}</p>
                        )}
                        {(source.source || source.date) && (
                          <p className="text-[10px] text-muted-foreground break-words">
                            {[source.source, source.date].filter(Boolean).join(' • ')}
                          </p>
                        )}
                        {source.snippet && (
                          <p className="text-[11px] leading-relaxed text-muted-foreground/90 whitespace-normal break-words">
                            {source.snippet}
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </>
            ) : (
              <p className="web-source-card text-[12px] text-muted-foreground">No sources were returned for this search.</p>
            )}
          </div>
        </div>
      </div>
    );
  }
  if (isCheckpointTool(tool)) {
    const result = tool.result || {};
    const details = [
      ['Checkpoint ID', result.id],
      ['Label', result.label],
      ['Files', result.files],
      ['Bytes', result.bytes],
      ['Path', result.path],
      ['Created at', result.createdAt],
    ].filter(([, value]) => value !== undefined && value !== null && String(value).length > 0);
    return (
      <div className="ml-6 mt-1 mb-1.5 min-w-0 max-w-[calc(100%-1.5rem)] border-l border-border/40 pl-3 py-1.5 animate-in fade-in slide-in-from-top-1 duration-150">
        <div className="max-w-full overflow-hidden rounded-md border border-border/40 bg-muted/20">
          {details.map(([label, value]) => (
            <div key={label} className="grid grid-cols-[88px_minmax(0,1fr)] gap-2 border-b border-border/30 px-2.5 py-2 last:border-b-0">
              <span className="text-[10px] font-medium uppercase text-muted-foreground">{label}</span>
              <span className="min-w-0 break-all text-[12px] text-foreground/85">{String(value)}</span>
            </div>
          ))}
        </div>
      </div>
    );
  }
  if (isRestartTool(tool)) {
    const result = tool.result || {};
    const cleanupCommand = typeof result.cleanupCommand === 'string' ? result.cleanupCommand : '';
    const command = typeof result.command === 'string' ? result.command : '';
    const cleanupStdout = typeof result.cleanupStdout === 'string' ? result.cleanupStdout : '';
    const cleanupStderr = typeof result.cleanupStderr === 'string' ? result.cleanupStderr : '';
    const stdout = typeof result.stdout === 'string' ? result.stdout : '';
    const stderr = typeof result.stderr === 'string' ? result.stderr : '';
    const exitCode = result.exitCode ?? result.cleanupExitCode;
    return (
      <div className="ml-6 mt-1 mb-1.5 border-l border-border/40 pl-3 py-1 space-y-1.5 animate-in fade-in slide-in-from-top-1 duration-150">
        {cleanupCommand && (
          <pre className="text-[12px] font-mono whitespace-pre-wrap break-all rounded-md bg-muted/40 border border-border/30 px-2 py-1.5 text-foreground/80 max-w-full overflow-hidden">
            $ {cleanupCommand}
          </pre>
        )}
        {(cleanupStdout || cleanupStderr) && (
          <pre className="text-[11px] font-mono whitespace-pre-wrap break-all rounded-md bg-muted/25 border border-border/20 px-2 py-1.5 text-muted-foreground/85 max-w-full overflow-hidden max-h-40 overflow-y-auto">
            {cleanupStdout}{cleanupStderr ? (cleanupStdout ? '\n' : '') + cleanupStderr : ''}
          </pre>
        )}
        {command && (
          <pre className="text-[12px] font-mono whitespace-pre-wrap break-all rounded-md bg-muted/40 border border-border/30 px-2 py-1.5 text-foreground/80 max-w-full overflow-hidden">
            $ {command}
          </pre>
        )}
        {(stdout || stderr || exitCode !== undefined) && (
          <pre className="text-[11px] font-mono whitespace-pre-wrap break-all rounded-md bg-muted/25 border border-border/20 px-2 py-1.5 text-muted-foreground/85 max-w-full overflow-hidden max-h-48 overflow-y-auto">
            {stdout}{stderr ? (stdout ? '\n' : '') + stderr : ''}{exitCode !== undefined ? `${stdout || stderr ? '\n' : ''}Exit code: ${exitCode}` : ''}
          </pre>
        )}
      </div>
    );
  }
  if (isWebFetchTool(tool)) {
    const result = tool.result || {};
    const title = typeof result.title === 'string' && result.title.trim() ? result.title : 'Web source';
    const url = typeof result.finalUrl === 'string' ? result.finalUrl : (typeof result.url === 'string' ? result.url : '');
    const excerpt = typeof result.excerpt === 'string' ? result.excerpt : '';
    const content = typeof result.content === 'string' ? result.content : '';
    const status = result.status ? `${result.status}${result.statusText ? ` ${result.statusText}` : ''}` : '';
    const contentType = typeof result.contentType === 'string' ? result.contentType : '';
    const wordCount = typeof result.wordCount === 'number' ? result.wordCount : null;
    const contentLength = typeof result.contentLength === 'number' ? result.contentLength : content.length;
    return (
      <div className="ml-6 mt-1 mb-1.5 min-w-0 max-w-[calc(100%-1.5rem)] border-l border-border/40 pl-3 py-1.5 animate-in fade-in slide-in-from-top-1 duration-150">
        <div className="max-w-full overflow-hidden rounded-md border border-border/40 bg-muted/20">
          <div className="space-y-1.5 border-b border-border/30 px-2.5 py-2">
            <div className="flex min-w-0 items-start justify-between gap-2">
              {url ? (
                <a
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex min-w-0 items-start gap-1 text-[12px] font-medium text-foreground hover:text-primary"
                >
                  <span className="min-w-0 flex-1 break-words">{title}</span>
                  <ExternalLink className="mt-0.5 h-3 w-3 shrink-0" />
                </a>
              ) : (
                <p className="min-w-0 text-[12px] font-medium text-foreground break-words">{title}</p>
              )}
            </div>
            {url && <p className="text-[10px] text-muted-foreground break-all">{url}</p>}
            <div className="flex flex-wrap gap-1.5 text-[10px] text-muted-foreground">
              {status && <span className="rounded bg-background/70 px-1.5 py-0.5">HTTP {status}</span>}
              {contentType && <span className="max-w-full break-all rounded bg-background/70 px-1.5 py-0.5">{contentType}</span>}
              <span className="rounded bg-background/70 px-1.5 py-0.5">{contentLength.toLocaleString()} chars</span>
              {wordCount !== null && <span className="rounded bg-background/70 px-1.5 py-0.5">{wordCount.toLocaleString()} words</span>}
              {result.truncated && <span className="rounded bg-background/70 px-1.5 py-0.5">truncated</span>}
            </div>
          </div>
          {excerpt && (
            <div className="border-b border-border/30 px-2.5 py-2">
              <p className="mb-1 text-[10px] font-medium uppercase text-muted-foreground">Excerpt</p>
              <p className="text-[11px] leading-relaxed text-muted-foreground/90 break-words">{excerpt}</p>
            </div>
          )}
          {content && (
            <div className="px-2.5 py-2">
              <p className="mb-1 text-[10px] font-medium uppercase text-muted-foreground">Fetched Output</p>
              <pre className="max-h-72 max-w-full overflow-auto whitespace-pre-wrap break-words rounded border border-border/25 bg-background/70 px-2 py-1.5 text-[11px] leading-relaxed text-foreground/80">
                {content}
              </pre>
            </div>
          )}
        </div>
      </div>
    );
  }
  if (isVisualCheckTool(tool)) {
    const result = tool.result || {};
    const isRunning = Boolean(result.isRunning ?? result.isServerRunning);
    const httpStatus = result.httpStatus ?? null;
    const pageTitle = typeof result.pageTitle === 'string' ? result.pageTitle : '';
    const previewUrl = typeof result.previewUrl === 'string'
      ? result.previewUrl
      : typeof result.screenshotUrl === 'string'
        ? result.screenshotUrl
        : '';
    const provider = typeof result.screenshotProvider === 'string' ? result.screenshotProvider : '';
    const screenshot = typeof result._screenshotBase64 === 'string' && result._screenshotBase64
      ? result._screenshotBase64
      : '';
    const processes = typeof result.processes === 'string' ? result.processes : '';
    const recentErrors = typeof result.recentErrors === 'string' ? result.recentErrors : '';
    const error = typeof result.error === 'string' ? result.error : '';

    return (
      <div className="ml-6 mt-1 mb-1.5 min-w-0 max-w-[calc(100%-1.5rem)] border-l border-border/40 pl-3 py-1.5 animate-in fade-in slide-in-from-top-1 duration-150">
        <div className="max-w-full overflow-hidden rounded-md border border-border/40 bg-muted/20">
          <div className="grid grid-cols-2 gap-2 border-b border-border/30 px-2.5 py-2 text-[12px]">
            <div className="min-w-0">
              <p className="text-[10px] font-medium uppercase text-muted-foreground">Status</p>
              <p className={cn("font-medium", isRunning ? "text-emerald-600 dark:text-emerald-400" : "text-destructive")}>
                {isRunning ? "Running" : "Not responding"}{httpStatus ? ` (${httpStatus})` : ""}
              </p>
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-medium uppercase text-muted-foreground">Screenshot</p>
              <p className="truncate font-medium text-foreground/85">
                {screenshot ? `Captured${provider ? ` via ${provider}` : ""}` : "Not available"}
              </p>
            </div>
          </div>
          {(pageTitle || previewUrl) && (
            <div className="space-y-1 border-b border-border/30 px-2.5 py-2 text-[12px]">
              {pageTitle && (
                <p className="min-w-0 break-words text-foreground/85">
                  <span className="text-muted-foreground">Title: </span>{pageTitle}
                </p>
              )}
              {previewUrl && (
                <a
                  href={previewUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="flex min-w-0 items-start gap-1 text-primary hover:underline"
                >
                  <span className="min-w-0 break-all">{previewUrl}</span>
                  <ExternalLink className="mt-0.5 h-3 w-3 shrink-0" />
                </a>
              )}
            </div>
          )}
          {screenshot && (
            <div className="max-w-full overflow-hidden border-b border-border/30 bg-background/60 p-2">
              <div className="max-h-[52vh] max-w-full overflow-auto rounded-md border border-border/35 bg-background">
                <img
                  src={`data:image/png;base64,${screenshot}`}
                  alt="App screenshot"
                  className="block h-auto max-h-[52vh] max-w-full object-contain"
                  loading="lazy"
                />
              </div>
            </div>
          )}
          {(processes || recentErrors || error) && (
            <div className="space-y-1.5 px-2.5 py-2">
              {processes && (
                <pre className="max-h-28 max-w-full overflow-auto rounded border border-border/25 bg-background/50 px-2 py-1.5 text-[10px] text-muted-foreground whitespace-pre-wrap break-all">
                  {processes}
                </pre>
              )}
              {recentErrors && (
                <pre className="max-h-32 max-w-full overflow-auto rounded border border-destructive/20 bg-destructive/5 px-2 py-1.5 text-[10px] text-destructive/80 whitespace-pre-wrap break-all">
                  {recentErrors}
                </pre>
              )}
              {error && (
                <p className="break-words text-[11px] text-destructive/80">{error}</p>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }
  if (isProjectMapTool(tool)) {
    const result = tool.result || {};
    const frameworks = Array.isArray(result.frameworks) ? result.frameworks : [];
    const importantFiles = Array.isArray(result.importantFiles) ? result.importantFiles : [];
    const directories = Array.isArray(result.directories) ? result.directories : [];
    const scripts = result.package?.scripts && typeof result.package.scripts === 'object'
      ? Object.entries(result.package.scripts).slice(0, 8)
      : [];
    return (
      <div className="ml-6 mt-1 mb-1.5 min-w-0 max-w-[calc(100%-1.5rem)] border-l border-border/40 pl-3 py-1.5 animate-in fade-in slide-in-from-top-1 duration-150">
        <div className="max-w-full overflow-hidden rounded-md border border-border/40 bg-muted/20">
          <div className="grid grid-cols-2 gap-2 border-b border-border/30 px-2.5 py-2 text-[12px]">
            <div>
              <p className="text-[10px] font-medium uppercase text-muted-foreground">Files</p>
              <p className="font-medium text-foreground/85">{Number(result.fileCount || 0).toLocaleString()}</p>
            </div>
            <div>
              <p className="text-[10px] font-medium uppercase text-muted-foreground">Package</p>
              <p className="truncate font-medium text-foreground/85">{result.package?.name || 'Not found'}</p>
            </div>
          </div>
          {frameworks.length > 0 && (
            <div className="border-b border-border/30 px-2.5 py-2">
              <p className="mb-1 text-[10px] font-medium uppercase text-muted-foreground">Detected stack</p>
              <div className="flex flex-wrap gap-1">
                {frameworks.map((framework: string) => (
                  <span key={framework} className="rounded border border-border/35 bg-background/55 px-1.5 py-0.5 text-[11px] text-foreground/80">
                    {framework}
                  </span>
                ))}
              </div>
            </div>
          )}
          {scripts.length > 0 && (
            <div className="border-b border-border/30 px-2.5 py-2">
              <p className="mb-1 text-[10px] font-medium uppercase text-muted-foreground">Scripts</p>
              <div className="space-y-1">
                {scripts.map(([name, command]) => (
                  <p key={String(name)} className="grid grid-cols-[72px_minmax(0,1fr)] gap-2 text-[11px]">
                    <span className="font-medium text-foreground/80">{String(name)}</span>
                    <span className="min-w-0 break-all font-mono text-muted-foreground">{String(command)}</span>
                  </p>
                ))}
              </div>
            </div>
          )}
          {importantFiles.length > 0 && (
            <div className="border-b border-border/30 px-2.5 py-2">
              <p className="mb-1 text-[10px] font-medium uppercase text-muted-foreground">Important files</p>
              <div className="max-h-32 overflow-y-auto space-y-0.5">
                {importantFiles.slice(0, 12).map((path: string) => (
                  <p key={path} className="break-all font-mono text-[11px] text-foreground/80">{path}</p>
                ))}
              </div>
            </div>
          )}
          {directories.length > 0 && (
            <div className="px-2.5 py-2">
              <p className="mb-1 text-[10px] font-medium uppercase text-muted-foreground">Top directories</p>
              <div className="space-y-0.5">
                {directories.slice(0, 8).map((dir: any) => (
                  <p key={dir.path} className="flex items-center justify-between gap-3 text-[11px]">
                    <span className="min-w-0 truncate font-mono text-foreground/80">{dir.path}</span>
                    <span className="shrink-0 text-muted-foreground">{dir.files} files</span>
                  </p>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }
  if (isProjectHealthTool(tool)) {
    const result = tool.result || {};
    const pkg = result.package && typeof result.package === 'object' ? result.package : null;
    const frameworks = Array.isArray(result.frameworks) ? result.frameworks : [];
    const recommendations = Array.isArray(result.recommendations) ? result.recommendations : [];
    const missing = Array.isArray(result.missing) ? result.missing : [];
    const importantFiles = Array.isArray(result.importantFiles) ? result.importantFiles : [];
    const scripts = pkg?.scripts && typeof pkg.scripts === 'object'
      ? Object.entries(pkg.scripts).slice(0, 8)
      : [];
    return (
      <div className="ml-6 mt-1 mb-1.5 min-w-0 max-w-[calc(100%-1.5rem)] border-l border-border/40 pl-3 py-1.5 animate-in fade-in slide-in-from-top-1 duration-150">
        <div className="max-w-full overflow-hidden rounded-md border border-border/40 bg-muted/20">
          <div className="grid grid-cols-2 gap-2 border-b border-border/30 px-2.5 py-2 text-[12px]">
            <div>
              <p className="text-[10px] font-medium uppercase text-muted-foreground">Files</p>
              <p className="font-medium text-foreground/85">{Number(result.fileCount || 0).toLocaleString()}</p>
            </div>
            <div>
              <p className="text-[10px] font-medium uppercase text-muted-foreground">Verification</p>
              <p className="break-all font-mono text-[11px] font-medium text-foreground/85">
                {result.verificationCommand || 'No script inferred'}
              </p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2 border-b border-border/30 px-2.5 py-2 text-[12px]">
            <div>
              <p className="text-[10px] font-medium uppercase text-muted-foreground">Package</p>
              <p className="truncate font-medium text-foreground/85">{pkg?.name || 'Not found'}</p>
            </div>
            <div>
              <p className="text-[10px] font-medium uppercase text-muted-foreground">3D Ready</p>
              <p className={cn("font-medium", result.hasThreeStack ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground")}>
                {result.hasThreeStack ? 'Three stack installed' : 'Three stack missing'}
              </p>
            </div>
          </div>
          {frameworks.length > 0 && (
            <div className="border-b border-border/30 px-2.5 py-2">
              <p className="mb-1 text-[10px] font-medium uppercase text-muted-foreground">Detected stack</p>
              <div className="flex flex-wrap gap-1">
                {frameworks.map((framework: string) => (
                  <span key={framework} className="rounded border border-border/35 bg-background/55 px-1.5 py-0.5 text-[11px] text-foreground/80">
                    {framework}
                  </span>
                ))}
              </div>
            </div>
          )}
          {scripts.length > 0 && (
            <div className="border-b border-border/30 px-2.5 py-2">
              <p className="mb-1 text-[10px] font-medium uppercase text-muted-foreground">Scripts</p>
              <div className="space-y-1">
                {scripts.map(([name, command]) => (
                  <p key={String(name)} className="grid grid-cols-[72px_minmax(0,1fr)] gap-2 text-[11px]">
                    <span className="font-medium text-foreground/80">{String(name)}</span>
                    <span className="min-w-0 break-all font-mono text-muted-foreground">{String(command)}</span>
                  </p>
                ))}
              </div>
            </div>
          )}
          {missing.length > 0 && (
            <div className="border-b border-border/30 px-2.5 py-2">
              <p className="mb-1 text-[10px] font-medium uppercase text-muted-foreground">Missing baseline</p>
              <ul className="space-y-1 text-[11px] leading-relaxed text-foreground/80">
                {missing.slice(0, 8).map((item: string, index: number) => (
                  <li key={`${item}-${index}`} className="break-words">- {item}</li>
                ))}
              </ul>
            </div>
          )}
          {recommendations.length > 0 && (
            <div className="border-b border-border/30 px-2.5 py-2">
              <p className="mb-1 text-[10px] font-medium uppercase text-muted-foreground">Recommendations</p>
              <ul className="space-y-1 text-[11px] leading-relaxed text-foreground/80">
                {recommendations.slice(0, 8).map((item: string, index: number) => (
                  <li key={`${item}-${index}`} className="break-words">- {item}</li>
                ))}
              </ul>
            </div>
          )}
          {importantFiles.length > 0 && (
            <div className="px-2.5 py-2">
              <p className="mb-1 text-[10px] font-medium uppercase text-muted-foreground">Important files</p>
              <div className="max-h-32 overflow-y-auto space-y-0.5">
                {importantFiles.slice(0, 12).map((path: string) => (
                  <p key={path} className="break-all font-mono text-[11px] text-foreground/80">{path}</p>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }
  if (isReadFilesTool(tool)) {
    const files = Array.isArray(tool.result?.files) ? tool.result.files : [];
    return (
      <div className="ml-6 mt-1 mb-1.5 min-w-0 max-w-[calc(100%-1.5rem)] border-l border-border/40 pl-3 py-1.5 animate-in fade-in slide-in-from-top-1 duration-150">
        <div className="max-w-full overflow-hidden rounded-md border border-border/40 bg-muted/20">
          {files.length > 0 ? files.slice(0, 12).map((file: any) => (
            <div key={file.path} className="border-b border-border/30 px-2.5 py-2 last:border-b-0">
              <div className="flex items-start justify-between gap-2">
                <p className="min-w-0 break-all font-mono text-[12px] font-medium text-foreground/85">{file.path}</p>
                <span className="shrink-0 rounded border border-border/35 bg-background/50 px-1.5 py-0.5 text-[10px] text-muted-foreground">
                  {file.readable ? `${file.lineCount || 0} lines` : 'skipped'}
                </span>
              </div>
              {file.error && <p className="mt-1 text-[11px] text-destructive/80">{file.error}</p>}
              {typeof file.content === 'string' && (
                <pre className="mt-1.5 max-h-32 max-w-full overflow-y-auto overflow-x-hidden rounded border border-border/25 bg-background/50 px-2 py-1.5 text-[10px] leading-relaxed text-muted-foreground whitespace-pre-wrap break-all">
                  {file.content.slice(0, 900)}
                  {file.truncated || file.content.length > 900 ? '\n[truncated]' : ''}
                </pre>
              )}
            </div>
          )) : (
            <p className="px-2.5 py-2 text-[12px] text-muted-foreground">No files were returned.</p>
          )}
        </div>
      </div>
    );
  }
  if (isDependencyTool(tool)) {
    const result = tool.result || {};
    const requested = Array.isArray(result.requestedPackages) ? result.requestedPackages : [];
    const dependencies = Array.isArray(result.dependencies) ? result.dependencies : [];
    const scripts = result.scripts && typeof result.scripts === 'object'
      ? Object.entries(result.scripts).slice(0, 8)
      : [];
    return (
      <div className="ml-6 mt-1 mb-1.5 min-w-0 max-w-[calc(100%-1.5rem)] border-l border-border/40 pl-3 py-1.5 animate-in fade-in slide-in-from-top-1 duration-150">
        <div className="max-w-full overflow-hidden rounded-md border border-border/40 bg-muted/20">
          <div className="grid grid-cols-2 gap-2 border-b border-border/30 px-2.5 py-2 text-[12px]">
            <div>
              <p className="text-[10px] font-medium uppercase text-muted-foreground">Package manager</p>
              <p className="font-medium text-foreground/85">{result.packageManager || 'npm'}</p>
            </div>
            <div>
              <p className="text-[10px] font-medium uppercase text-muted-foreground">Dependencies</p>
              <p className="font-medium text-foreground/85">{Number((result.dependencyCount || 0) + (result.devDependencyCount || 0)).toLocaleString()}</p>
            </div>
          </div>
          {requested.length > 0 && (
            <div className="border-b border-border/30 px-2.5 py-2">
              <p className="mb-1 text-[10px] font-medium uppercase text-muted-foreground">Checked packages</p>
              <div className="space-y-1">
                {requested.map((dep: any) => (
                  <p key={dep.name} className="flex items-start justify-between gap-3 text-[11px]">
                    <span className="min-w-0 break-all font-mono text-foreground/85">{dep.name}</span>
                    <span className={cn("shrink-0", dep.found ? "text-emerald-500" : "text-muted-foreground")}>
                      {dep.found ? `${dep.version} ${dep.section ? `(${dep.section})` : ''}` : 'not found'}
                    </span>
                  </p>
                ))}
              </div>
            </div>
          )}
          {scripts.length > 0 && (
            <div className="border-b border-border/30 px-2.5 py-2">
              <p className="mb-1 text-[10px] font-medium uppercase text-muted-foreground">Scripts</p>
              <div className="space-y-1">
                {scripts.map(([name, command]) => (
                  <p key={String(name)} className="grid grid-cols-[72px_minmax(0,1fr)] gap-2 text-[11px]">
                    <span className="font-medium text-foreground/80">{String(name)}</span>
                    <span className="min-w-0 break-all font-mono text-muted-foreground">{String(command)}</span>
                  </p>
                ))}
              </div>
            </div>
          )}
          <div className="px-2.5 py-2">
            <p className="mb-1 text-[10px] font-medium uppercase text-muted-foreground">Installed packages</p>
            <div className="max-h-36 overflow-y-auto space-y-0.5">
              {dependencies.slice(0, 20).map((dep: any) => (
                <p key={`${dep.section}-${dep.name}`} className="flex items-start justify-between gap-3 text-[11px]">
                  <span className="min-w-0 break-all font-mono text-foreground/80">{dep.name}</span>
                  <span className="shrink-0 text-muted-foreground">{dep.version}</span>
                </p>
              ))}
              {dependencies.length === 0 && (
                <p className="text-[12px] text-muted-foreground">No dependencies were found.</p>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }
  if (isGameTool(tool)) {
    const result = tool.result || {};
    const title = typeof result.title === 'string' ? result.title : 'Game';
    const genre = typeof result.genre === 'string' ? result.genre : '';
    const engine = typeof result.engine === 'string' ? result.engine : '';
    const coreLoop = Array.isArray(result.coreLoop) ? result.coreLoop : [];
    const controls = Array.isArray(result.controls) ? result.controls : [];
    const systems = Array.isArray(result.systems) ? result.systems : [];
    const files = Array.isArray(result.files)
      ? result.files
      : Array.isArray(result.recommendedFiles)
        ? result.recommendedFiles
        : [];
    return (
      <div className="ml-6 mt-1 mb-1.5 min-w-0 max-w-[calc(100%-1.5rem)] border-l border-border/40 pl-3 py-1.5 animate-in fade-in slide-in-from-top-1 duration-150">
        <div className="max-w-full overflow-hidden rounded-md border border-border/40 bg-muted/20">
          <div className="border-b border-border/30 px-2.5 py-2">
            <p className="text-[12px] font-medium text-foreground/85 break-words">{title}</p>
            <p className="mt-0.5 text-[10px] uppercase text-muted-foreground">
              {[genre, engine].filter(Boolean).join(' • ') || tool.name}
            </p>
          </div>
          {coreLoop.length > 0 && (
            <div className="border-b border-border/30 px-2.5 py-2">
              <p className="mb-1 text-[10px] font-medium uppercase text-muted-foreground">Core Loop</p>
              <ul className="space-y-1 text-[11px] leading-relaxed text-foreground/80">
                {coreLoop.slice(0, 6).map((item: string, index: number) => (
                  <li key={`${item}-${index}`} className="break-words">- {item}</li>
                ))}
              </ul>
            </div>
          )}
          {controls.length > 0 && (
            <div className="border-b border-border/30 px-2.5 py-2">
              <p className="mb-1 text-[10px] font-medium uppercase text-muted-foreground">Controls</p>
              <p className="text-[11px] leading-relaxed text-foreground/80 break-words">
                {controls.slice(0, 6).join(' • ')}
              </p>
            </div>
          )}
          {systems.length > 0 && (
            <div className="border-b border-border/30 px-2.5 py-2">
              <p className="mb-1 text-[10px] font-medium uppercase text-muted-foreground">Systems</p>
              <ul className="space-y-1 text-[11px] leading-relaxed text-foreground/80">
                {systems.slice(0, 7).map((item: string, index: number) => (
                  <li key={`${item}-${index}`} className="break-words">- {item}</li>
                ))}
              </ul>
            </div>
          )}
          {files.length > 0 && (
            <div className="px-2.5 py-2">
              <p className="mb-1 text-[10px] font-medium uppercase text-muted-foreground">
                {tool.name === 'create_game_boilerplate' ? 'Created Files' : 'Recommended Files'}
              </p>
              <div className="max-h-32 overflow-y-auto rounded border border-border/25 bg-background/50 px-2 py-1.5">
                {files.slice(0, 20).map((file: string, index: number) => (
                  <p key={`${file}-${index}`} className="break-all font-mono text-[10px] leading-relaxed text-foreground/80">
                    {file}
                  </p>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }
  if (tool.name === 'run_shell' || tool.name === 'bash' || tool.name === 'run_code') {
    const command = typeof args.command === 'string' ? args.command : '';
    const result = tool.result;
    const stdout = typeof result?.stdout === 'string' ? result.stdout : '';
    const stderr = typeof result?.stderr === 'string' ? result.stderr : '';
    return (
      <div className="ml-6 mt-1 mb-1.5 border-l border-border/40 pl-3 py-1 space-y-1.5 animate-in fade-in slide-in-from-top-1 duration-150">
        <pre className="text-[12px] font-mono whitespace-pre-wrap break-all rounded-md bg-muted/40 border border-border/30 px-2 py-1.5 text-foreground/80 max-w-full overflow-hidden">
          $ {command}
        </pre>
        {(stdout || stderr) && (
          <pre className="text-[11px] font-mono whitespace-pre-wrap break-all rounded-md bg-muted/25 border border-border/20 px-2 py-1.5 text-muted-foreground/85 max-w-full overflow-hidden max-h-64 overflow-y-auto">
            {stdout}{stderr ? (stdout ? '\n' : '') + stderr : ''}
          </pre>
        )}
      </div>
    );
  }
  if (is3DModelTool(tool)) {
    return <ModelToolDetailsPanel tool={tool} />;
  }
  if (tool.name === 'write_file') {
    const content = typeof args.content === 'string' ? args.content : '';
    const path = typeof args.path === 'string' ? args.path : undefined;
    return (
      <div className="ml-6 mt-1 mb-1.5 border-l border-border/40 pl-3 py-1 animate-in fade-in slide-in-from-top-1 duration-150">
        <CodePreview code={content} path={path} label={path || 'Created file'} />
      </div>
    );
  }
  if (tool.name === 'write_files') {
    const files = Array.isArray(args.files) ? args.files : [];
    return (
      <div className="ml-6 mt-1 mb-1.5 border-l border-border/40 pl-3 py-1 space-y-2 animate-in fade-in slide-in-from-top-1 duration-150">
        {files.slice(0, 4).map((file: any, index: number) => (
          <CodePreview
            key={`${file?.path || 'file'}-${index}`}
            code={typeof file?.content === 'string' ? file.content : ''}
            path={typeof file?.path === 'string' ? file.path : undefined}
            label={typeof file?.path === 'string' ? file.path : `File ${index + 1}`}
            maxHeight="max-h-48"
          />
        ))}
        {files.length > 4 && (
          <p className="text-[11px] text-muted-foreground">+{files.length - 4} more file{files.length - 4 === 1 ? '' : 's'} saved in this batch.</p>
        )}
      </div>
    );
  }
  if (tool.name === 'edit_file') {
    const oldStr: string = typeof args.old_str === 'string' ? args.old_str : '';
    const newStr: string = typeof args.new_str === 'string' ? args.new_str : '';
    const path = typeof args.path === 'string' ? args.path : undefined;
    return (
      <div className="ml-6 mt-1 mb-1.5 border-l border-border/40 pl-3 py-1 space-y-1 animate-in fade-in slide-in-from-top-1 duration-150">
        {oldStr && (
          <CodePreview code={oldStr} path={path} tone="remove" label="Before" maxHeight="max-h-48" />
        )}
        {newStr && (
          <CodePreview code={newStr} path={path} tone="add" label="After" maxHeight="max-h-48" />
        )}
      </div>
    );
  }
  if (tool.name === 'edit_file_range') {
    const removedText: string = typeof tool.result?.removedText === 'string'
      ? tool.result.removedText
      : (typeof args.expected_old_str === 'string' ? args.expected_old_str : '');
    const newStr: string = typeof args.new_str === 'string' ? args.new_str : '';
    const path = typeof args.path === 'string' ? args.path : undefined;
    const lineLabel = `${args.start_line || '?'}-${args.end_line || '?'}`;
    return (
      <div className="ml-6 mt-1 mb-1.5 border-l border-border/40 pl-3 py-1 space-y-1 animate-in fade-in slide-in-from-top-1 duration-150">
        {removedText && (
          <CodePreview code={removedText} path={path} tone="remove" label={`Before lines ${lineLabel}`} maxHeight="max-h-48" />
        )}
        {newStr && (
          <CodePreview code={newStr} path={path} tone="add" label={`After lines ${lineLabel}`} maxHeight="max-h-48" />
        )}
      </div>
    );
  }
  if (tool.name === 'edit_files') {
    const edits = Array.isArray(args.edits) ? args.edits : [];
    return (
      <div className="ml-6 mt-1 mb-1.5 border-l border-border/40 pl-3 py-1 space-y-2 animate-in fade-in slide-in-from-top-1 duration-150">
        {edits.slice(0, 4).map((edit: any, index: number) => {
          const path = typeof edit?.path === 'string' ? edit.path : undefined;
          return (
            <div key={`${path || 'edit'}-${index}`} className="space-y-1">
              {typeof edit?.old_str === 'string' && edit.old_str && (
                <CodePreview code={edit.old_str} path={path} tone="remove" label={path ? `Before: ${path}` : 'Before'} maxHeight="max-h-40" />
              )}
              {typeof edit?.new_str === 'string' && edit.new_str && (
                <CodePreview code={edit.new_str} path={path} tone="add" label={path ? `After: ${path}` : 'After'} maxHeight="max-h-40" />
              )}
            </div>
          );
        })}
        {edits.length > 4 && (
          <p className="text-[11px] text-muted-foreground">+{edits.length - 4} more replacement{edits.length - 4 === 1 ? '' : 's'} applied in this batch.</p>
        )}
      </div>
    );
  }
  if (tool.name === 'edit_file_ranges') {
    const edits = Array.isArray(args.edits) ? args.edits : [];
    const editedResults = Array.isArray(tool.result?.edited) ? tool.result.edited : [];
    return (
      <div className="ml-6 mt-1 mb-1.5 border-l border-border/40 pl-3 py-1 space-y-2 animate-in fade-in slide-in-from-top-1 duration-150">
        {edits.slice(0, 4).map((edit: any, index: number) => {
          const path = typeof edit?.path === 'string' ? edit.path : undefined;
          const result = editedResults.find((item: any) => item?.path === path);
          const removedText = typeof result?.removedText === 'string'
            ? result.removedText
            : (typeof edit?.expected_old_str === 'string' ? edit.expected_old_str : '');
          const lineLabel = `${edit?.start_line || '?'}-${edit?.end_line || '?'}`;
          return (
            <div key={`${path || 'range-edit'}-${index}`} className="space-y-1">
              {removedText && (
                <CodePreview code={removedText} path={path} tone="remove" label={`Before lines ${lineLabel}`} maxHeight="max-h-40" />
              )}
              {typeof edit?.new_str === 'string' && edit.new_str && (
                <CodePreview code={edit.new_str} path={path} tone="add" label={`After lines ${lineLabel}`} maxHeight="max-h-40" />
              )}
            </div>
          );
        })}
        {edits.length > 4 && (
          <p className="text-[11px] text-muted-foreground">+{edits.length - 4} more line-range edit{edits.length - 4 === 1 ? '' : 's'} applied in this batch.</p>
        )}
      </div>
    );
  }
  return null;
}

function ModelToolDetailsPanel({ tool }: { tool: ToolCall }) {
  const args = tool.arguments || {};
  const result = tool.result || {};

  if (isModelSearchTool(tool)) {
    const query = typeof args.query === 'string' ? args.query : '';
    const rawResults = Array.isArray(result.results) ? result.results : [];
    const models = rawResults.map((item: any) => ({
      title: typeof item?.name === 'string' && item.name.trim() ? item.name.trim() : 'Untitled model',
      uid: typeof item?.uid === 'string' ? item.uid : '',
      thumbnail: typeof item?.thumbnailUrl === 'string'
        ? item.thumbnailUrl
        : (typeof item?.thumbnail === 'string' ? item.thumbnail : ''),
      downloadable: !!item?.isDownloadable,
      faceCount: typeof item?.faceCount === 'number' ? item.faceCount : null,
      vertexCount: typeof item?.vertexCount === 'number' ? item.vertexCount : null,
    }));
    return (
      <div className="mt-1 mb-1.5 min-w-0 max-w-full border-l border-border/40 pl-2 py-1.5 animate-in fade-in slide-in-from-top-1 duration-150 sm:ml-6 sm:pl-3">
        <div className="max-w-full overflow-hidden rounded-md border border-border/40 bg-muted/20 space-y-2 p-2">
          {query && (
            <div className="text-[11px] text-muted-foreground">
              <span className="text-muted-foreground/70">Query: </span>
              <span className="break-words text-foreground/80">{query}</span>
            </div>
          )}
          {models.length > 0 ? (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {models.slice(0, 9).map((model: any, index: number) => (
                <div key={`${model.uid || model.title}-${index}`} className="rounded-md border border-border/40 bg-background/70 overflow-hidden">
                  {model.thumbnail ? (
                    <img
                      src={model.thumbnail}
                      alt={model.title}
                      className="w-full aspect-square object-cover bg-muted"
                      loading="lazy"
                    />
                  ) : (
                    <div className="w-full aspect-square bg-muted flex items-center justify-center">
                      <Box className="h-6 w-6 text-muted-foreground/60" />
                    </div>
                  )}
                  <div className="p-1.5 space-y-0.5">
                    <p className="text-[11px] font-medium text-foreground/85 truncate" title={model.title}>{model.title}</p>
                    <div className="flex flex-wrap gap-1 text-[9px] text-muted-foreground">
                      {model.downloadable && <span className="rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 px-1 py-0.5">Downloadable</span>}
                      {model.faceCount !== null && <span className="rounded bg-background/70 px-1 py-0.5">{model.faceCount.toLocaleString()} faces</span>}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-[11px] text-muted-foreground">No 3D models were returned for this search.</p>
          )}
          {models.length > 9 && (
            <p className="text-[10px] text-muted-foreground">+{models.length - 9} more result{models.length - 9 === 1 ? '' : 's'}</p>
          )}
        </div>
      </div>
    );
  }

  if (isModelDownloadTool(tool)) {
    const publicUrl = typeof result.publicUrl === 'string' ? result.publicUrl : '';
    const primaryAsset = typeof result.primaryAssetPath === 'string' ? result.primaryAssetPath : '';
    const filesSaved = Array.isArray(result.filesSaved) ? result.filesSaved : [];
    const slug = typeof result.slug === 'string' ? result.slug : '';
    const modelName = typeof result.name === 'string' ? result.name : (typeof args.name === 'string' ? args.name : '');
    return (
      <div className="ml-6 mt-1 mb-1.5 min-w-0 max-w-[calc(100%-1.5rem)] border-l border-border/40 pl-3 py-1.5 animate-in fade-in slide-in-from-top-1 duration-150">
        <div className="max-w-full overflow-hidden rounded-md border border-border/40 bg-muted/20 p-2 space-y-1.5">
          {modelName && (
            <div className="text-[12px] font-medium text-foreground/85 break-words">{modelName}</div>
          )}
          {publicUrl && (
            <div>
              <p className="mb-0.5 text-[10px] font-medium uppercase text-muted-foreground">Public URL</p>
              <p className="text-[11px] font-mono text-foreground/80 break-all">{publicUrl}</p>
            </div>
          )}
          {primaryAsset && (
            <div>
              <p className="mb-0.5 text-[10px] font-medium uppercase text-muted-foreground">Primary Asset</p>
              <p className="text-[11px] font-mono text-foreground/80 break-all">{primaryAsset}</p>
            </div>
          )}
          {slug && !modelName && (
            <p className="text-[10px] text-muted-foreground break-all">Slug: {slug}</p>
          )}
          {filesSaved.length > 0 && (
            <div>
              <p className="mb-0.5 text-[10px] font-medium uppercase text-muted-foreground">Saved Files ({filesSaved.length})</p>
              <div className="max-h-40 overflow-y-auto rounded border border-border/25 bg-background/50 px-2 py-1.5 space-y-0.5">
                {filesSaved.slice(0, 30).map((file: any, index: number) => {
                  const path = typeof file === 'string' ? file : (typeof file?.path === 'string' ? file.path : '');
                  return path ? (
                    <p key={`${path}-${index}`} className="break-all font-mono text-[10px] leading-relaxed text-foreground/80">{path}</p>
                  ) : null;
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  const modelName = typeof result.name === 'string' ? result.name : '';
  const description = typeof result.description === 'string' ? result.description : '';
  const isDownloadable = !!result.isDownloadable;
  return (
    <div className="ml-6 mt-1 mb-1.5 min-w-0 max-w-[calc(100%-1.5rem)] border-l border-border/40 pl-3 py-1.5 animate-in fade-in slide-in-from-top-1 duration-150">
      <div className="max-w-full overflow-hidden rounded-md border border-border/40 bg-muted/20 p-2 space-y-1.5">
        {modelName && (
          <p className="text-[12px] font-medium text-foreground/85 break-words">{modelName}</p>
        )}
        {description && (
          <p className="text-[11px] text-muted-foreground/85 leading-relaxed break-words line-clamp-4">{description}</p>
        )}
        <div className="flex flex-wrap gap-1 text-[10px] text-muted-foreground">
          {isDownloadable && <span className="rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 px-1.5 py-0.5">Downloadable</span>}
        </div>
      </div>
    </div>
  );
}

function ToolCallRow({ tool, animated = false }: { tool: ToolCall; animated?: boolean }) {
  const [open, setOpen] = useState(false);
  const isLongRunning = tool.name === 'run_shell' &&
    (tool.summary?.includes('npm run dev') ||
      tool.summary?.includes('npm start') ||
      tool.summary?.includes('Started:'));
  const showLoading = tool.status === 'in_progress' && !isLongRunning;
  const isError = tool.status === 'error';
  const expandable = hasToolDetails(tool);
  const label = shortenPaths(
    isSerperTool(tool)
      ? getSerperLabel(tool)
      : isCheckpointTool(tool)
        ? getCheckpointLabel(tool)
      : isWebFetchTool(tool)
        ? getWebFetchLabel(tool)
      : is3DModelTool(tool)
        ? get3DModelLabel(tool)
      : expandable ? getToolHeadlineText(tool) : getToolDisplayText(tool)
  );

  return (
    <div
      className={cn(
        "w-full",
        animated && "animate-in fade-in slide-in-from-left-1 duration-200"
      )}
    >
      <button
        type="button"
        onClick={() => expandable && setOpen(v => !v)}
        disabled={!expandable}
        aria-expanded={expandable ? open : undefined}
        className={cn(
          "flex w-full min-w-0 items-center gap-2 py-[3px] text-[13px] leading-snug text-left transition-colors",
          isError ? "text-destructive/70" : "text-muted-foreground/80",
          expandable && "hover:text-foreground"
        )}
        data-testid={`tool-row-${tool.name}`}
      >
        <span className="flex items-center justify-center w-4 h-4 shrink-0">
          {showLoading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground/60" />
          ) : (
            getToolIcon(tool.name)
          )}
        </span>
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {expandable && (
          open ? (
            <ChevronUp className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60" />
          )
        )}
      </button>
      {expandable && open && <ToolDetailsPanel tool={tool} />}
    </div>
  );
}

function isDisplayableToolCall(tool?: ToolCall | null): tool is ToolCall {
  return !!tool?.name && !tool.name.startsWith('_');
}

function toFiniteNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function countTextLines(content: string): number {
  if (!content) return 0;
  return content.split(/\r\n|\r|\n/).length;
}

function getReadLineCount(tool: ToolCall): number {
  if (tool.name === 'read_files') {
    const files = Array.isArray(tool.result?.files) ? tool.result.files : [];
    return files.reduce((total: number, file: any) => total + Math.max(0, Math.round(toFiniteNumber(file?.lineCount) ?? 0)), 0);
  }
  if (tool.name === 'read_file_range') {
    const ranges = Array.isArray(tool.result?.ranges) ? tool.result.ranges : [];
    return ranges.reduce((total: number, range: any) => {
      const start = toFiniteNumber(range?.startLine) ?? 0;
      const end = toFiniteNumber(range?.endLine) ?? 0;
      return total + Math.max(0, Math.round(end - start + 1));
    }, 0);
  }
  if (tool.name === 'project_map') {
    return Array.isArray(tool.result?.files) ? tool.result.files.length : 0;
  }
  if (tool.name !== 'read_file') return 0;
  const result = tool.result || {};
  const explicitLines = toFiniteNumber(result.itemsReadLines ?? result.linesRead ?? result.lineCount);
  if (explicitLines !== undefined) return Math.max(0, Math.round(explicitLines));
  return typeof result.content === 'string' ? countTextLines(result.content) : 0;
}

function getToolCodeChange(tool: ToolCall): { added: number; removed: number } {
  const result = tool.result || {};
  const args = tool.arguments || {};
  const explicitAdded = toFiniteNumber(result.codeAddedLines ?? result.linesAdded);
  const explicitRemoved = toFiniteNumber(result.codeRemovedLines ?? result.linesRemoved);
  if (explicitAdded !== undefined || explicitRemoved !== undefined) {
    return {
      added: Math.max(0, Math.round(explicitAdded ?? 0)),
      removed: Math.max(0, Math.round(explicitRemoved ?? 0)),
    };
  }

  if (tool.name === 'write_file' && typeof args.content === 'string') {
    return { added: countTextLines(args.content), removed: 0 };
  }
  if (tool.name === 'write_files' && Array.isArray(args.files)) {
    return args.files.reduce(
      (total: { added: number; removed: number }, file: any) => {
        if (typeof file?.content === 'string') total.added += countTextLines(file.content);
        return total;
      },
      { added: 0, removed: 0 },
    );
  }
  if (tool.name === 'edit_file') {
    return {
      added: typeof args.new_str === 'string' ? countTextLines(args.new_str) : 0,
      removed: typeof args.old_str === 'string' ? countTextLines(args.old_str) : 0,
    };
  }
  if (tool.name === 'edit_files' && Array.isArray(args.edits)) {
    return args.edits.reduce(
      (total: { added: number; removed: number }, edit: any) => {
        if (typeof edit?.new_str === 'string') total.added += countTextLines(edit.new_str);
        if (typeof edit?.old_str === 'string') total.removed += countTextLines(edit.old_str);
        return total;
      },
      { added: 0, removed: 0 },
    );
  }
  if (tool.name === 'edit_file_range') {
    return {
      added: typeof args.new_str === 'string' ? countTextLines(args.new_str) : 0,
      removed: typeof result.removedText === 'string' ? countTextLines(result.removedText) : 0,
    };
  }
  if (tool.name === 'edit_file_ranges' && Array.isArray(args.edits)) {
    return {
      added: args.edits.reduce((total: number, edit: any) => total + (typeof edit?.new_str === 'string' ? countTextLines(edit.new_str) : 0), 0),
      removed: Array.isArray(result.edited)
        ? result.edited.reduce((total: number, edit: any) => total + (typeof edit?.removedText === 'string' ? countTextLines(edit.removedText) : 0), 0)
        : 0,
    };
  }
  return { added: 0, removed: 0 };
}

function getMessageWorkSummary(toolCalls?: ToolCall[] | null, actions?: Action[] | null): WorkSummaryStats | null {
  const calls = Array.isArray(toolCalls) ? toolCalls : [];
  const summaryTool = calls.find((tool) => tool?.name === '_work_summary');
  const summaryResult = summaryTool?.result && typeof summaryTool.result === 'object'
    ? summaryTool.result
    : null;

  if (summaryResult) {
    const durationMs = toFiniteNumber(summaryResult.durationMs);
    const actionCount = Math.max(0, Math.round(toFiniteNumber(summaryResult.actionCount) ?? 0));
    const itemsReadLines = Math.max(0, Math.round(toFiniteNumber(summaryResult.itemsReadLines) ?? 0));
    const codeAddedLines = Math.max(0, Math.round(toFiniteNumber(summaryResult.codeAddedLines) ?? 0));
    const codeRemovedLines = Math.max(0, Math.round(toFiniteNumber(summaryResult.codeRemovedLines) ?? 0));
    if (durationMs !== undefined || actionCount > 0 || itemsReadLines > 0 || codeAddedLines > 0 || codeRemovedLines > 0) {
      return { durationMs, actionCount, itemsReadLines, codeAddedLines, codeRemovedLines };
    }
  }

  const displayableTools = calls.filter(isDisplayableToolCall);
  const actionCount = displayableTools.length || (Array.isArray(actions) ? actions.length : 0);
  const itemsReadLines = displayableTools.reduce((total, tool) => total + getReadLineCount(tool), 0);
  const codeChanges = displayableTools.reduce(
    (total, tool) => {
      const change = getToolCodeChange(tool);
      total.added += change.added;
      total.removed += change.removed;
      return total;
    },
    { added: 0, removed: 0 },
  );

  if (actionCount === 0 && itemsReadLines === 0 && codeChanges.added === 0 && codeChanges.removed === 0) return null;
  return {
    actionCount,
    itemsReadLines,
    codeAddedLines: codeChanges.added,
    codeRemovedLines: codeChanges.removed,
  };
}

function formatWorkDuration(durationMs?: number): string {
  if (durationMs === undefined || durationMs < 60_000) return 'less than 1 minute';
  const totalMinutes = Math.max(1, Math.round(durationMs / 60_000));
  if (totalMinutes < 60) {
    return `${totalMinutes} ${totalMinutes === 1 ? 'minute' : 'minutes'}`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  const hourText = `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  if (minutes === 0) return hourText;
  return `${hourText} ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
}

function pluralize(value: number, singular: string, plural = `${singular}s`): string {
  return `${value.toLocaleString()} ${value === 1 ? singular : plural}`;
}

function WorkDoneSummary({ summary }: { summary: WorkSummaryStats }) {
  const [open, setOpen] = useState(true);
  const durationText = formatWorkDuration(summary.durationMs);

  return (
    <div
      className="mt-1 -ml-1 w-full max-w-lg overflow-hidden rounded-xl border border-border/50 bg-card/70 shadow-sm"
      data-testid="work-done-summary"
    >
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-2 rounded-xl bg-muted/45 px-2.5 py-1.5 text-left transition-colors hover:bg-muted/65"
        aria-expanded={open}
      >
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border/50 bg-background/30 text-muted-foreground shadow-inner">
          <Gauge className="h-3.5 w-3.5" />
        </span>
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground/75">
          Worked for {durationText}
        </span>
        {open ? (
          <ChevronUp className="h-4 w-4 shrink-0 text-muted-foreground" />
        ) : (
          <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
        )}
      </button>

      {open && (
        <div className="space-y-2 px-3 pb-2.5 pt-2 text-[13px] leading-snug">
          <div className="flex items-center justify-between gap-4">
            <span className="text-foreground/80">Time worked</span>
            <span className="text-right font-medium text-foreground/85">{durationText}</span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="text-foreground/80">Work done</span>
            <span className="text-right font-medium text-foreground/85">
              {pluralize(summary.actionCount, 'action')}
            </span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="text-foreground/80">Items read</span>
            <span className="text-right font-medium text-foreground/85">
              {pluralize(summary.itemsReadLines, 'line')}
            </span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="text-foreground/80">Code changed</span>
            <span className="text-right font-mono text-[12px] font-semibold">
              <span className="text-emerald-500">+{summary.codeAddedLines.toLocaleString()}</span>
              <span className="mx-1 text-muted-foreground/50">/</span>
              <span className="text-red-500">-{summary.codeRemovedLines.toLocaleString()}</span>
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

function getAgentTasksFromToolCalls(toolCalls?: ToolCall[] | null): AgentTask[] {
  if (!Array.isArray(toolCalls)) return [];
  return toolCalls
    .filter(t => t?.name === '_agent_task' && t.result && typeof t.result === 'object')
    .map(t => t.result as AgentTask);
}

function formatTaskDuration(ms?: number): string {
  if (!ms || ms < 1000) return '';
  if (ms < 60000) return `${Math.round(ms / 1000)}s`;
  const mins = Math.round(ms / 60000);
  return `${mins} minute${mins !== 1 ? 's' : ''}`;
}

function PhaseIcon({ phase }: { phase: string }) {
  if (phase === 'analyze') return <FileCode className="h-4 w-4" />;
  if (phase === 'launch') return <Play className="h-4 w-4" />;
  if (phase === 'requirements') return <ClipboardList className="h-4 w-4" />;
  if (phase === 'frontend-design') return <LayoutTemplate className="h-4 w-4" />;
  if (phase === 'architecture') return <LayoutTemplate className="h-4 w-4" />;
  if (phase === 'implementation') return <Code2 className="h-4 w-4" />;
  if (phase === 'review') return <ShieldCheck className="h-4 w-4" />;
  if (phase === 'patch') return <Wand2 className="h-4 w-4" />;
  if (phase === 'docs') return <BookText className="h-4 w-4" />;
  return <Wrench className="h-4 w-4" />;
}

function AgentDetailsDialog({ task, open, onOpenChange }: { task: AgentTask; open: boolean; onOpenChange: (v: boolean) => void }) {
  const durationText = formatTaskDuration(task.durationMs);
  const statusLabel = task.status === 'completed' ? 'Approved' : task.status === 'error' ? 'Failed' : 'Running';
  const StatusIcon = task.status === 'completed' ? CheckCircle2 : task.status === 'error' ? XCircle : Loader2;
  const statusTone = task.status === 'completed' ? 'text-emerald-500' : task.status === 'error' ? 'text-destructive' : 'text-amber-500';
  const startedDate = new Date(task.startedAt);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-w-[95vw] sm:max-w-3xl w-full p-0 gap-0 overflow-hidden border-border/60 backdrop-blur-xl bg-background/85"
        data-testid={`agent-details-dialog-${task.phase}`}
      >
        <DialogHeader className="px-5 sm:px-6 pt-5 pb-3 border-b border-border/40">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-border/50 bg-muted/40 text-foreground/80 shadow-inner">
              <PhaseIcon phase={task.phase} />
            </span>
            <div className="min-w-0 flex-1">
              <DialogTitle className="truncate text-left text-base font-semibold">{task.title}</DialogTitle>
              <DialogDescription className="truncate text-left text-[12px] text-muted-foreground/80 mt-0.5">
                {task.phase.charAt(0).toUpperCase() + task.phase.slice(1)} Agent
              </DialogDescription>
            </div>
            <span className={cn("flex items-center gap-1 rounded-full border border-border/40 bg-muted/40 px-2.5 py-1 text-[11px] font-medium", statusTone)}>
              <StatusIcon className={cn("h-3 w-3", task.status === 'in_progress' && "animate-spin")} />
              {statusLabel}
            </span>
          </div>
        </DialogHeader>

        <div className="max-h-[70vh] overflow-y-auto px-5 sm:px-6 py-4 space-y-5 text-[13px]">
          <section>
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/70 mb-1.5">Task</h3>
            <p className="text-foreground/85 leading-relaxed">{task.description || 'No description provided.'}</p>
          </section>

          {task.result && (
            <section>
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/70 mb-1.5">Outcome</h3>
              <p className="text-foreground/85 leading-relaxed">{task.result}</p>
            </section>
          )}

          <section className="grid grid-cols-2 gap-4">
            <div>
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/70 mb-1.5">Started</h3>
              <p className="text-foreground/80 leading-relaxed">{startedDate.toLocaleTimeString()}</p>
            </div>
            {durationText && (
              <div>
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/70 mb-1.5">Duration</h3>
                <p className="text-foreground/80 leading-relaxed flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5 text-muted-foreground/70" />
                  {durationText}
                </p>
              </div>
            )}
          </section>

          {typeof task.toolCount === 'number' && task.toolCount > 0 && (
            <section>
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/70 mb-1.5">Tool Activity</h3>
              <p className="text-foreground/80 leading-relaxed">
                {task.toolCount} tool invocation{task.toolCount !== 1 ? 's' : ''} during this phase.
              </p>
            </section>
          )}

          {task.output && task.output.length > 0 ? (
            <section>
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/70 mb-1.5">Agent Output</h3>
              <pre
                className="text-[12px] font-mono whitespace-pre-wrap break-all rounded-md bg-muted/40 border border-border/30 px-3 py-2 text-foreground/85 max-w-full overflow-hidden max-h-[40vh] overflow-y-auto"
                data-testid="agent-output"
              >
                {task.output}
              </pre>
              <p className="text-[11px] text-muted-foreground/60 mt-1.5">
                This is the raw response the agent produced. Single-shot agents (Requirements, Architecture, Review, Patch, Docs) do not call sandbox tools — the Implementation Agent's tool calls appear inline in the main chat.
              </p>
            </section>
          ) : (
            <section>
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/70 mb-1.5">Agent Output</h3>
              <p className="text-muted-foreground/75 leading-relaxed text-[12px]">
                No captured output for this agent yet. Workflow agents (Requirements, Architecture, Review, Patch, Docs) attach their raw response here once they finish. The Implementation Agent renders its work directly in the main chat thread.
              </p>
            </section>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function AgentTaskCard({ task, animated = false }: { task: AgentTask; animated?: boolean }) {
  const [open, setOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const isInProgress = task.status === 'in_progress';
  const isError = task.status === 'error';
  const durationText = formatTaskDuration(task.durationMs);
  const headline = isInProgress ? `${task.title}…` : task.title;

  return (
    <div
      className={cn(
        "w-full",
        animated && "animate-in fade-in slide-in-from-left-1 duration-200"
      )}
      data-testid={`agent-task-card-${task.phase}`}
    >
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => !isInProgress && setOpen(v => !v)}
          disabled={isInProgress}
          aria-expanded={open}
          className={cn(
            "flex min-w-0 flex-1 items-center gap-2 py-[3px] text-[13px] leading-snug text-left transition-colors",
            isError ? "text-destructive/70" : "text-muted-foreground/80",
            !isInProgress && "hover:text-foreground"
          )}
        >
          <span className="flex items-center justify-center w-4 h-4 shrink-0">
            {isInProgress ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground/60" />
            ) : (
              <span className="[&_svg]:h-3.5 [&_svg]:w-3.5">
                <PhaseIcon phase={task.phase} />
              </span>
            )}
          </span>
          <span className="min-w-0 flex-1 truncate">{headline}</span>
          {!isInProgress && (
            open ? (
              <ChevronUp className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60" />
            )
          )}
        </button>
        {!isInProgress && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); setDetailsOpen(true); }}
            className="shrink-0 inline-flex items-center justify-center h-5 w-5 rounded text-muted-foreground/50 hover:text-foreground hover:bg-muted/50 transition-colors"
            aria-label="Expand agent details"
            data-testid={`button-expand-agent-${task.phase}`}
          >
            <Maximize2 className="h-3 w-3" />
          </button>
        )}
      </div>

      {open && !isInProgress && (
        <div className="ml-6 mt-1 mb-1 space-y-1.5 text-[12px] text-muted-foreground/80 border-l border-border/40 pl-3 py-1 animate-in fade-in slide-in-from-top-1 duration-150">
          {task.description && <p className="leading-snug">{task.description}</p>}
          {task.result && (
            <p className="leading-snug text-foreground/75">{task.result}</p>
          )}
          {durationText && (
            <p className="text-[11px] text-muted-foreground/60">Took {durationText}</p>
          )}
        </div>
      )}

      <AgentDetailsDialog task={task} open={detailsOpen} onOpenChange={setDetailsOpen} />
    </div>
  );
}

function AgentTaskList({ tasks, animated = false }: { tasks: AgentTask[]; animated?: boolean }) {
  if (tasks.length === 0) return null;
  return (
    <div className="space-y-1.5 mt-1">
      {tasks.map(task => (
        <AgentTaskCard key={task.taskId} task={task} animated={animated} />
      ))}
    </div>
  );
}

function getToolAnchorTexts(tool: ToolCall): string[] {
  const args = tool.arguments || {};
  const command = typeof args.command === 'string' ? args.command : '';
  const filePath = typeof args.path === 'string' ? args.path : '';
  const type = typeof args.type === 'string' ? args.type : 'react-vite';
  const webQuery = typeof args.query === 'string' ? args.query : 'relevant information';

  switch (tool.name) {
    case 'create_boilerplate':
      return [
        'Done — the starter project files are in place.',
        `I’m setting up the ${type} starter project now.`,
        `I'm setting up the ${type} starter project now.`,
      ];
    case 'game_design_plan':
      return [
        'Done — I planned the game systems.',
        'I’m planning the game systems.',
        "I'm planning the game systems.",
      ];
    case 'create_game_boilerplate':
      return [
        'Done — the game starter is in place.',
        'I’m setting up the game starter now.',
        "I'm setting up the game starter now.",
      ];
    case 'write_file':
      return [
        `Done — ${tool.result?.path || filePath} has been saved.`,
        `I’m creating or updating ${filePath}.`,
        `I'm creating or updating ${filePath}.`,
      ];
    case 'write_files': {
      const count = Array.isArray(args.files) ? args.files.length : tool.result?.count || 0;
      return [
        `Done — ${tool.result?.count || count} file${(tool.result?.count || count) === 1 ? '' : 's'} saved.`,
        `I’m saving ${count} file${count === 1 ? '' : 's'} in one batch.`,
        `I'm saving ${count} file${count === 1 ? '' : 's'} in one batch.`,
      ];
    }
    case 'edit_file':
      return [
        `Done — ${tool.result?.path || filePath} has been updated.`,
        `I’m editing ${filePath}.`,
        `I'm editing ${filePath}.`,
      ];
    case 'edit_files': {
      const count = Array.isArray(args.edits) ? args.edits.length : tool.result?.count || 0;
      return [
        `Done — ${tool.result?.count || count} file${(tool.result?.count || count) === 1 ? '' : 's'} updated.`,
        `I’m applying ${count} exact replacement${count === 1 ? '' : 's'}.`,
        `I'm applying ${count} exact replacement${count === 1 ? '' : 's'}.`,
      ];
    }
    case 'edit_file_range':
      return [
        `Done — ${tool.result?.path || filePath} has been updated by line range.`,
        `I’m editing ${filePath} by line range.`,
        `I'm editing ${filePath} by line range.`,
      ];
    case 'edit_file_ranges': {
      const count = Array.isArray(args.edits) ? args.edits.length : tool.result?.count || 0;
      return [
        `Done — ${tool.result?.count || count} file${(tool.result?.count || count) === 1 ? '' : 's'} updated by line range.`,
        `I’m applying ${count} line-range edit${count === 1 ? '' : 's'}.`,
        `I'm applying ${count} line-range edit${count === 1 ? '' : 's'}.`,
      ];
    }
    case 'delete_file':
      return [
        `Done — ${tool.result?.deleted || filePath} has been deleted.`,
        `I’m deleting ${filePath}.`,
        `I'm deleting ${filePath}.`,
      ];
    case 'list_files':
      return [
        'I’m checking the project files so I know what already exists.',
        "I'm checking the project files so I know what already exists.",
      ];
    case 'project_map':
      return [
        `Done — I mapped ${tool.result?.fileCount || 0} project files.`,
        'I’m mapping the project structure so I can work from the right files.',
        "I'm mapping the project structure so I can work from the right files.",
      ];
    case 'read_files':
      return [
        'Done — I read',
        `I’m reading ${Array.isArray(args.paths) ? args.paths.length : 'the selected'} project files.`,
        `I'm reading ${Array.isArray(args.paths) ? args.paths.length : 'the selected'} project files.`,
      ];
    case 'read_file_range':
      return [
        'Done — I read the requested line ranges.',
        `I’m reading ${Array.isArray(args.ranges) ? args.ranges.length : 'the selected'} precise file ranges.`,
        `I'm reading ${Array.isArray(args.ranges) ? args.ranges.length : 'the selected'} precise file ranges.`,
      ];
    case 'grep_code':
      return [
        `Done — I found ${tool.result?.returned || 0} code match${tool.result?.returned === 1 ? '' : 'es'}.`,
        `I’m searching the code for ${args.query || 'matches'}.`,
        `I'm searching the code for ${args.query || 'matches'}.`,
      ];
    case 'search_filesystem':
      return [
        'Done — I searched the project filesystem.',
        'I’m searching the project filesystem for relevant code.',
        "I'm searching the project filesystem for relevant code.",
      ];
    case 'symbol_outline':
      return [
        `Done — I outlined ${tool.result?.symbolCount || 0} symbol${tool.result?.symbolCount === 1 ? '' : 's'}.`,
        'I’m outlining project symbols so I can understand the code shape.',
        "I'm outlining project symbols so I can understand the code shape.",
      ];
    case 'inspect_dependencies':
      return [
        'Done — I checked the package scripts and dependencies.',
        'Done — I checked dependencies, but this project has no package.json.',
        'I’m checking the project dependencies and scripts.',
        "I'm checking the project dependencies and scripts.",
      ];
    case 'packager_tool':
      return [
        'Done — the package operation finished.',
        'I’m updating project dependencies.',
        "I'm updating project dependencies.",
      ];
    case 'programming_language_install_tool':
      return [
        'Done — the runtime install finished.',
        'I’m installing the requested runtime.',
        "I'm installing the requested runtime.",
      ];
    case 'create_postgresql_database_tool':
      return [
        'Done — the project database is configured.',
        'I’m creating a project PostgreSQL database.',
        "I'm creating a project PostgreSQL database.",
      ];
    case 'check_database_status':
      return [
        'Done — I checked the database connection.',
        'I’m checking database connectivity.',
        "I'm checking database connectivity.",
      ];
    case 'execute_sql_tool':
      return [
        'Done — the SQL query finished.',
        'I’m running the SQL query.',
        "I'm running the SQL query.",
      ];
    case 'tinyfish_search':
    case 'serper_web_search': {
      const count = Array.isArray(tool.result?.results) ? tool.result.results.length : tool.result?.count;
      return [
        `Done — I found ${count || 0} web result${count === 1 ? '' : 's'}.`,
        `I’m searching TinyFish for ${webQuery}.`,
        `I'm searching TinyFish for ${webQuery}.`,
      ];
    }
    case 'tinyfish_fetch':
      return [
        'Done — I fetched the links.',
        'Done — I read the web sources.',
        'I’m fetching links with TinyFish.',
        "I'm fetching links with TinyFish.",
        'I’m reading web sources.',
        "I'm reading web sources.",
      ];
    case 'web_fetch':
    case 'fetch_tool':
      return [
        'Done — I fetched the link.',
        'Done — I read the web source.',
        'I’m fetching the link.',
        "I'm fetching the link.",
        'I’m reading a web source.',
        "I'm reading a web source.",
      ];
    case 'read_file':
      return [
        `Done — I read ${tool.result?.path || filePath}.`,
        `I’m reading ${filePath} before making changes.`,
        `I'm reading ${filePath} before making changes.`,
      ];
    case 'run_shell':
    case 'bash':
      return [
        'Done — the sandbox command finished.',
        `I’m running this sandbox command: ${command}`,
        `I'm running this sandbox command: ${command}`,
      ];
    case 'run_code':
      return [
        'Done — the code check finished.',
        `I’m running a ${args.language || 'code'} snippet to verify behavior.`,
        `I'm running a ${args.language || 'code'} snippet to verify behavior.`,
      ];
    case 'configure_workflow':
    case 'workflows_set_run_config_tool':
      return [
        'Done — the workflow command is saved.',
        `I’m saving the app start command: ${command}`,
        `I'm saving the app start command: ${command}`,
      ];
    case 'restart_application':
    case 'restart_workflow':
      return [
        'Done — the preview server is starting in the background.',
        'I’m restarting the preview server so the latest changes load.',
        "I'm restarting the preview server so the latest changes load.",
      ];
    case 'workflows_remove_run_config_tool':
      return [
        'Done — I removed the workflow config.',
        'I’m removing the workflow config.',
        "I'm removing the workflow config.",
      ];
    case 'verify_app':
    case 'web_application_feedback_tool':
      return [
        'Done — the preview is responding.',
        'I’m checking whether the preview server is responding.',
        "I'm checking whether the preview server is responding.",
      ];
    case 'take_screenshot':
      return [
        'Done — I captured a screenshot for visual inspection.',
        'I’m capturing a screenshot so I can inspect the app visually.',
        "I'm capturing a screenshot so I can inspect the app visually.",
      ];
    case 'self_review':
      return [
        'Done — I reviewed the changes against the request and verification result.',
        'I’m reviewing the changed files and verification result before finalizing.',
        "I'm reviewing the changed files and verification result before finalizing.",
      ];
    case 'code_review':
      return [
        'Done — the code review pass is complete.',
        'I’m running a focused code review pass.',
        "I'm running a focused code review pass.",
      ];
    case 'security_review':
      return [
        'Done — the security review pass is complete.',
        'I’m checking for security-sensitive issues.',
        "I'm checking for security-sensitive issues.",
      ];
    case 'request_secrets':
    case 'ask_secrets':
      return [
        'I need secret values from you before I can safely continue that part.',
      ];
    case 'check_secrets':
      return [
        'Done — I checked whether the secrets exist.',
        'I’m checking whether the required secrets are present.',
        "I'm checking whether the required secrets are present.",
      ];
    case 'str_replace_editor':
      return [
        'Done — the editor operation finished.',
        `I’m applying an editor operation to ${filePath || args.path || 'the file'}.`,
        `I'm applying an editor operation to ${filePath || args.path || 'the file'}.`,
      ];
    case 'shell_command_application_feedback_tool':
      return [
        'Done — the shell feedback command finished.',
        'I’m running the shell feedback command.',
        "I'm running the shell feedback command.",
      ];
    case 'vnc_window_application_feedback':
      return [
        'Done — the VNC command finished.',
        'I’m running the VNC application command.',
        "I'm running the VNC application command.",
      ];
    case 'suggest_deploy':
      return [
        'Done — I recorded that the project is ready to deploy.',
      ];
    case 'report_progress':
      return [
        'Done — I reported progress.',
      ];
    case 'create_checkpoint':
      return [
        'Done — checkpoint was created.',
        'I’m creating a project checkpoint before continuing.',
        "I'm creating a project checkpoint before continuing.",
      ];
    case 'copy_attachment_to_sandbox':
      return [
        `Done \u2014 your uploaded file has been saved to ${tool.result?.path || tool.arguments?.destination_path || 'the project'}.`,
        `I'm copying your uploaded attachment to ${tool.arguments?.destination_path || 'the project'}.`,
      ];
    default:
      return [];
  }
}

function findAnchorOffset(content: string, anchor: string, fromIndex: number): number {
  if (!anchor.trim()) return -1;

  const directIndex = content.indexOf(anchor, fromIndex);
  if (directIndex !== -1) return directIndex + anchor.length;

  // Curly apostrophes are used in the generated progress copy. Normalize them
  // so older saved messages still get their chips placed beside the matching line.
  const normalizedContent = content.replace(/[’]/g, "'");
  const normalizedAnchor = anchor.replace(/[’]/g, "'");
  const normalizedIndex = normalizedContent.indexOf(normalizedAnchor, fromIndex);
  if (normalizedIndex === -1) return -1;
  return normalizedIndex + anchor.length;
}

function resolveToolDisplayOffset(tool: ToolCall, content: string, fromIndex: number): number {
  const explicitOffset = tool.displayAfterContentLength;
  if (typeof explicitOffset === 'number' && Number.isFinite(explicitOffset)) {
    return Math.max(0, Math.min(content.length, explicitOffset));
  }

  for (const anchor of getToolAnchorTexts(tool)) {
    const anchorOffset = findAnchorOffset(content, anchor, fromIndex);
    if (anchorOffset !== -1) {
      let offset = Math.max(0, Math.min(content.length, anchorOffset));
      while (content[offset] === '\n') offset++;
      return offset;
    }
  }

  return content.length;
}

type TimelineItem =
  | { kind: 'tool'; tool: ToolCall; index: number }
  | { kind: 'task'; task: AgentTask; index: number };

function MessageTimeline({
  content,
  toolCalls,
  agentTasks,
  animated = false,
}: {
  content: string;
  toolCalls?: ToolCall[] | null;
  agentTasks?: AgentTask[] | null;
  animated?: boolean;
}) {
  const visibleTools = (toolCalls || []).filter(isDisplayableToolCall);
  const tasks = agentTasks || [];

  if (visibleTools.length === 0 && tasks.length === 0) {
    return <MessageContent content={content} />;
  }

  let inferredCursor = 0;
  const positionedTools = visibleTools.map((tool, index) => {
    const offset = resolveToolDisplayOffset(tool, content, inferredCursor);
    inferredCursor = Math.max(inferredCursor, offset);
    return { kind: 'tool' as const, tool, index, offset };
  });

  const positionedTasks = tasks.map((task, index) => {
    const explicit = task.displayAfterContentLength;
    const offset =
      typeof explicit === 'number' && Number.isFinite(explicit)
        ? Math.max(0, Math.min(content.length, explicit))
        : content.length;
    return { kind: 'task' as const, task, index, offset };
  });

  const positioned = [...positionedTools, ...positionedTasks].sort(
    (a, b) => a.offset - b.offset || (a.kind === 'task' ? -1 : 1) || a.index - b.index,
  );

  const groups: Array<{ offset: number; items: TimelineItem[] }> = [];
  for (const p of positioned) {
    const offset = Math.max(0, Math.min(content.length, p.offset));
    const last = groups[groups.length - 1];
    const item: TimelineItem =
      p.kind === 'tool'
        ? { kind: 'tool', tool: p.tool, index: p.index }
        : { kind: 'task', task: p.task, index: p.index };
    if (last && last.offset === offset) {
      last.items.push(item);
    } else {
      groups.push({ offset, items: [item] });
    }
  }

  const nodes: ReactNode[] = [];
  let cursor = 0;
  const pushText = (text: string, key: string) => {
    if (!text.trim()) return;
    nodes.push(<MessageContent key={key} content={text} />);
  };

  groups.forEach((group, groupIndex) => {
    const offset = Math.max(cursor, group.offset);
    pushText(content.slice(cursor, offset), `text-${groupIndex}`);
    nodes.push(
      <div key={`items-${groupIndex}`} className="my-1 w-full min-w-0 max-w-full overflow-hidden space-y-1">
        {group.items.map((item, itemIndex) => {
          if (item.kind === 'tool') {
            const t = item.tool;
            return (
              <ToolCallRow
                key={`tool-${t.id || t.summary || t.name}-${itemIndex}`}
                tool={t}
                animated={animated}
              />
            );
          }
          return (
            <AgentTaskCard
              key={`task-${item.task.taskId}`}
              task={item.task}
              animated={animated}
            />
          );
        })}
      </div>
    );
    cursor = offset;
  });

  pushText(content.slice(cursor), 'text-tail');

  return <div className="w-full min-w-0 max-w-full space-y-1 overflow-hidden">{nodes}</div>;
}

function MessageContent({ content }: { content: string }) {
  // Remove MCP tool call patterns with JSON: [tool:name]{...}
  let cleanedContent = content.replace(/\[tool:\w+\]\{[^]*?\}(?=\s*(?:\[tool:|\[action:|$))/g, '');

  // Older assistant messages may contain server-injected tool progress lines.
  // Tool rows now carry this information, so keep the prose clean.
  cleanedContent = cleanedContent
    .split(/\r?\n/)
    .filter((line) => {
      const trimmed = line.trim();
      return !(
        /^I['’]m (creating|editing|deleting|checking|reading|running|saving|restarting|capturing|loading|mapping|searching|asking|setting up|copying)\b/i.test(trimmed) ||
        /^Done (?:—|-)\s/i.test(trimmed) ||
        /^The (?:command|verification command|code check) finished with exit code\b/i.test(trimmed)
      );
    })
    .join('\n');

  // Remove standalone MCP tool call patterns without JSON: [tool:name] (including partial ones)
  cleanedContent = cleanedContent.replace(/\[tool:[^\]]*\]/g, '');

  // Extract inline [action:...] patterns (anywhere in text, not just on own lines)
  // and replace each occurrence with a unique placeholder. The placeholders
  // become standalone lines so the line-based parser below converts them to
  // action chips.
  const inlineActions: string[] = [];
  cleanedContent = cleanedContent.replace(/\[action:([^\]]+)\]/g, (_m, desc) => {
    inlineActions.push(desc.trim());
    return `\n[action:${desc.trim()}]\n`;
  });

  // Remove JSON objects with proper brace matching (handles nested structures)
  let depth = 0;
  let inString = false;
  let escape = false;
  let result = '';
  let jsonStart = -1;

  for (let i = 0; i < cleanedContent.length; i++) {
    const char = cleanedContent[i];
    const prevChar = i > 0 ? cleanedContent[i - 1] : '';

    // Handle string escaping
    if (char === '"' && !escape) {
      inString = !inString;
    }
    escape = char === '\\' && !escape;

    if (!inString) {
      if (char === '{') {
        if (depth === 0) jsonStart = i;
        depth++;
      } else if (char === '}') {
        depth--;
        if (depth === 0 && jsonStart !== -1) {
          // Check if this looks like a JSON object with common MCP tool properties
          const jsonCandidate = cleanedContent.substring(jsonStart, i + 1);
          if (/(?:content|path|code|command|name|language|query|arguments)/.test(jsonCandidate)) {
            // Skip this JSON block
            jsonStart = -1;
            continue;
          }
          jsonStart = -1;
        }
      }
    }

    // Only add character if we're not inside a JSON block
    if (depth === 0 && jsonStart === -1) {
      result += char;
    }
  }

  cleanedContent = result;

  // Remove any remaining partial JSON patterns
  cleanedContent = cleanedContent.replace(/\{[\s\S]*?(?:content|path|code|command|name|language|query)[\s\S]*?\}/g, '');

  // Remove standalone curly braces and brackets
  cleanedContent = cleanedContent.replace(/^\s*[\{\}\[\]]+\s*$/gm, '');

  // Clean up extra whitespace and newlines
  cleanedContent = cleanedContent.replace(/\n{3,}/g, '\n\n').trim();

  // If the content is just JSON/code artifacts, return nothing
  if (!cleanedContent || /^\s*[\{\}\[\]",:]*\s*$/.test(cleanedContent)) {
    return null;
  }

  // Parse content into parts: text, code blocks, and actions
  const parts: Array<{ type: 'text' | 'code' | 'action' | 'actions'; content: string; language?: string; actions?: Action[] }> = [];

  // Split by lines to detect action lists
  const lines = cleanedContent.split('\n');
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Check for code block start
    if (line.trim().startsWith('```')) {
      const language = line.trim().slice(3) || 'code';
      let codeContent = '';
      i++;

      // Collect code until closing ```
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeContent += lines[i] + '\n';
        i++;
      }

      if (codeContent.trim()) {
        parts.push({
          type: 'code',
          content: codeContent.trim(),
          language
        });
      }
      i++; // Skip closing ```
      continue;
    }

    // Check for single action pattern [action:...]
    const actionMatch = line.match(/^\[action:([^\]]+)\]$/);
    if (actionMatch) {
      parts.push({
        type: 'action',
        content: actionMatch[1].trim()
      });
      i++;
      continue;
    }

    // Check for action list patterns (Created/Ran/Started/Creating/Installing/etc.)
    const actionListMatch = line.match(/^(Creating|Installing|Starting|Created|Ran shell:|Started:|Edited|Installed|Configured)\s+(.+)$/);
    if (actionListMatch) {
      const actionsList: Action[] = [];

      // Collect consecutive action lines
      while (i < lines.length) {
        const currentLine = lines[i];
        const match = currentLine.match(/^(Creating|Installing|Starting|Created|Ran shell:|Started:|Edited|Installed|Configured)\s+(.+)$/);

        if (match) {
          const prefix = match[1];
          const detail = match[2].trim();

          let description = '';
          let status: 'completed' | 'in_progress' = 'completed';

          // "Creating", "Installing", "Starting" are in-progress actions
          if (prefix === 'Creating' || prefix === 'Installing' || prefix === 'Starting') {
            status = 'in_progress';
            description = `${prefix} ${detail}`;
          } else if (prefix === 'Ran shell:') {
            description = `Ran shell command ${detail}`;
          } else if (prefix === 'Started:') {
            description = `Started ${detail}`;
          } else {
            description = `${prefix} ${detail}`;
          }

          actionsList.push({
            description,
            status
          });
          i++;
        } else {
          break;
        }
      }

      if (actionsList.length > 0) {
        parts.push({
          type: 'actions',
          content: '',
          actions: actionsList
        });
      }
      continue;
    }

    // Regular text line - collect consecutive text lines
    let textContent = line;
    i++;

    while (i < lines.length) {
      const nextLine = lines[i];

      // Stop if we hit a code block, action, or action list
      if (nextLine.trim().startsWith('```') ||
        nextLine.match(/^\[action:([^\]]+)\]$/) ||
        nextLine.match(/^(Created|Ran shell:|Started:|Edited|Installed|Configured)\s+(.+)$/)) {
        break;
      }

      textContent += '\n' + nextLine;
      i++;
    }

    const trimmedText = textContent.trim();
    if (trimmedText) {
      parts.push({
        type: 'text',
        content: trimmedText
      });
    }
  }

  // If no parts found, return the cleaned content
  if (parts.length === 0) {
    if (!cleanedContent) return null;
    return <p className="whitespace-pre-wrap break-words overflow-wrap-anywhere leading-[1.7] text-[14px]">{cleanedContent}</p>;
  }

  return (
    <div className="space-y-2 max-w-full overflow-hidden">
      {parts.map((part, idx) => {
        if (part.type === 'code') {
          return <CodeBlock key={idx} code={part.content} language={part.language} />;
        } else if (part.type === 'action') {
          return (
            <div key={idx} className="my-1">
              <ActionSteps actions={[{ description: part.content, status: 'completed' }]} />
            </div>
          );
        } else if (part.type === 'actions' && part.actions) {
          return (
            <div key={idx} className="my-1">
              <ActionSteps actions={part.actions} />
            </div>
          );
        } else {
          return <p key={idx} className="whitespace-pre-wrap break-words overflow-wrap-anywhere leading-[1.7] text-[14px]">{part.content}</p>;
        }
      })}
    </div>
  );
}

export default function ChatPage() {
  const { id: projectId } = useParams();
  const [, navigate] = useLocation();
  const { user } = useAuth();
  const { toast } = useToast();
  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingMessage, setStreamingMessage] = useState("");
  const [streamingThinking, setStreamingThinking] = useState("");
  const [streamingTools, setStreamingTools] = useState<ToolCall[]>([]);
  const [streamingActions, setStreamingActions] = useState<Action[]>([]);
  const [streamingTasks, setStreamingTasks] = useState<AgentTask[]>([]);
  const [secretsRequests, setSecretsRequests] = useState<SecretsRequest[]>([]);
  const [selectedImages, setSelectedImages] = useState<File[]>([]);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [effortLevel, setEffortLevel] = useState<"low" | "medium" | "high" | "max">("medium");
  const [mode, setModeState] = useState<"economy" | "power" | "lite">(() => {
    if (typeof window === "undefined") return "lite";
    const chose = localStorage.getItem("agent-mode-chosen") === "1";
    const saved = localStorage.getItem("agent-mode");
    if (chose && (saved === "power" || saved === "economy" || saved === "lite")) return saved;
    return "lite";
  });
  // Wrap setMode so explicit user choices mark the preference as chosen.
  const setMode = (m: "economy" | "power" | "lite") => {
    setModeState(m);
    if (typeof window !== "undefined") {
      localStorage.setItem("agent-mode", m);
      localStorage.setItem("agent-mode-chosen", "1");
    }
  };
  const [modeOpen, setModeOpen] = useState(false);
  const [planMode, setPlanMode] = useState(false);
  const { isFree, isLoading: planLoading } = usePlan();

  // Free tier: force lite mode.
  // Paid tier: default to Power on first visit (no explicit user choice).
  useEffect(() => {
    if (planLoading) return;
    if (isFree) {
      if (mode !== "lite") setModeState("lite");
      return;
    }
    if (typeof window !== "undefined") {
      const chose = localStorage.getItem("agent-mode-chosen") === "1";
      if (!chose) setModeState("economy");
    }
  }, [isFree, planLoading, mode]);
  const [isUploadingImages, setIsUploadingImages] = useState(false);
  const [isStopping, setIsStopping] = useState(false);
  const [messageLimitReached, setMessageLimitReached] = useState(false);
  const [keyboardInset, setKeyboardInset] = useState(0);
  const [composerHeight, setComposerHeight] = useState(0);
  const messagesScrollRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const chatRootRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const generalFileInputRef = useRef<HTMLInputElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const stopRequestedRef = useRef(false);
  const autoScrollEnabledRef = useRef(true);
  const programmaticScrollRef = useRef(false);
  const userScrollIntentRef = useRef(false);
  const scrollFrameRef = useRef<number | null>(null);
  const releaseScrollFrameRef = useRef<number | null>(null);
  const userScrollIntentTimerRef = useRef<number | null>(null);

  // Object URLs are only needed while composing. Memoizing and revoking them
  // avoids creating a new URL on every render (which can leak memory during
  // long mobile sessions with several image retries).
  const imagePreviewUrls = useMemo(
    () => selectedImages.map((image) => URL.createObjectURL(image)),
    [selectedImages],
  );

  useEffect(() => {
    return () => imagePreviewUrls.forEach((url) => URL.revokeObjectURL(url));
  }, [imagePreviewUrls]);

  const handleStop = () => {
    stopRequestedRef.current = true;
    // Immediate visual feedback — the button shows a spinner until the
    // backend confirms the agent has halted (isStreaming flips off in the DB).
    setIsStopping(true);
    // Tell the backend to halt the agent loop. Aborting the fetch below only
    // disconnects the SSE stream — the server deliberately keeps generating
    // for reconnect support, so without this call the response keeps growing.
    (async () => {
      try {
        const idToken = await getAuthToken();
        await fetch("/api/messages/stop", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${idToken}`,
          },
          body: JSON.stringify({ projectId }),
        });
      } catch {
        // Best effort — the abort below still stops the local stream.
      }
      queryClient.invalidateQueries({ queryKey: ["/api/messages", projectId] });
    })();
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setIsStreaming(false);
    if (projectId) setLocalAgentBusy(projectId, false);
  };

  // Clear the "stopping" spinner once the backend confirms the run ended.
  // Safety timeout: if confirmation never arrives (e.g. network drop), re-arm
  // the stop button after 20s so the user can retry.
  useEffect(() => {
    if (!isStopping) return;
    const timeout = window.setTimeout(() => setIsStopping(false), 20000);
    return () => window.clearTimeout(timeout);
  }, [isStopping]);

  const { data: messages, isLoading } = useQuery<Message[]>({
    queryKey: ["/api/messages", projectId],
    enabled: !!projectId,
    // Poll while the most recent assistant message is still streaming so
    // users see live progress even if the SSE stream was interrupted (tab
    // switch, app close, network blip).
    refetchInterval: (query) => {
      const data = query.state.data as Message[] | undefined;
      const last = data?.[data.length - 1];
      return last && (last as any).isStreaming ? 1500 : false;
    },
    refetchOnWindowFocus: true,
    refetchOnMount: "always",
  });

  // Derived: is the agent still working in the backend? True whenever the
  // most recent message is an assistant message that has not finished
  // streaming yet. This lets us restore the "Working..." indicator and
  // disable input after a tab switch / page reload — even before the
  // local SSE stream state catches up.
  const lastBackendMessage = messages?.[messages.length - 1];
  const backendStreaming =
    !!lastBackendMessage &&
    lastBackendMessage.role === "assistant" &&
    (lastBackendMessage as any).isStreaming === true;
  const effectiveStreaming = isStreaming || backendStreaming;
  // While the local SSE overlay is rendering live output, hide the persisted
  // streaming assistant row — otherwise a mid-stream refetch (e.g. window
  // focus) would render the partial response twice.
  const visibleMessages = isStreaming
    ? messages?.filter((m) => !(m.role === "assistant" && (m as any).isStreaming === true))
    : messages;
  // Backend confirmed the run ended (or nothing is running) — stop spinner.
  useEffect(() => {
    if (isStopping && !effectiveStreaming) setIsStopping(false);
  }, [isStopping, effectiveStreaming]);
  const mobileNavOffset = 76;

  const { data: pendingSecretsData } = useQuery<{ requests: SecretsRequest[] }>({
    queryKey: ["/api/projects", projectId, "secrets-requests"],
    enabled: !!projectId,
    refetchInterval: effectiveStreaming ? 4000 : false,
    refetchOnWindowFocus: true,
    refetchOnMount: "always",
  });

  useEffect(() => {
    if (!pendingSecretsData) return;
    const requests = pendingSecretsData.requests || [];
    const pendingIds = new Set(requests.map((request) => request.requestId));
    setSecretsRequests((prev) => {
      const locallyResolved = prev.filter((request) => request.resolved && !pendingIds.has(request.requestId));
      return mergeSecretsRequests(locallyResolved, requests);
    });
  }, [pendingSecretsData]);

  // Refresh messages when returning to the page/tab
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (!document.hidden && projectId) {
        // Refresh messages and files when tab becomes visible again
        queryClient.invalidateQueries({ queryKey: ["/api/messages", projectId] });
        queryClient.invalidateQueries({ queryKey: ["/api/files", projectId] });
        queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "secrets-requests"] });
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [projectId]);

  const scrollToBottom = useCallback(() => {
    if (scrollFrameRef.current !== null) {
      cancelAnimationFrame(scrollFrameRef.current);
    }

    scrollFrameRef.current = requestAnimationFrame(() => {
      const container = messagesScrollRef.current;
      if (!container) return;

      programmaticScrollRef.current = true;
      container.scrollTop = Math.max(0, container.scrollHeight - container.clientHeight);

      if (releaseScrollFrameRef.current !== null) {
        cancelAnimationFrame(releaseScrollFrameRef.current);
      }
      releaseScrollFrameRef.current = requestAnimationFrame(() => {
        releaseScrollFrameRef.current = requestAnimationFrame(() => {
          programmaticScrollRef.current = false;
          releaseScrollFrameRef.current = null;
        });
      });
    });
  }, []);

  const forceScrollToBottom = useCallback(() => {
    autoScrollEnabledRef.current = true;
    scrollToBottom();
  }, [scrollToBottom]);

  const markUserScrollIntent = useCallback(() => {
    userScrollIntentRef.current = true;
    programmaticScrollRef.current = false;
    if (scrollFrameRef.current !== null) {
      cancelAnimationFrame(scrollFrameRef.current);
      scrollFrameRef.current = null;
    }
    if (releaseScrollFrameRef.current !== null) {
      cancelAnimationFrame(releaseScrollFrameRef.current);
      releaseScrollFrameRef.current = null;
    }
    if (userScrollIntentTimerRef.current !== null) {
      window.clearTimeout(userScrollIntentTimerRef.current);
    }
    userScrollIntentTimerRef.current = window.setTimeout(() => {
      userScrollIntentRef.current = false;
      userScrollIntentTimerRef.current = null;
    }, 700);
  }, []);

  const handleMessagesScroll = () => {
    const container = messagesScrollRef.current;
    if (!container) return;
    if (programmaticScrollRef.current && !userScrollIntentRef.current) return;

    const distanceFromBottom = Math.max(
      0,
      container.scrollHeight - container.scrollTop - container.clientHeight,
    );

    if (distanceFromBottom > 160) {
      autoScrollEnabledRef.current = false;
    } else if (distanceFromBottom < 48) {
      autoScrollEnabledRef.current = true;
    }
  };

  useEffect(() => {
    if (!autoScrollEnabledRef.current) return;
    scrollToBottom();
  }, [
    messages,
    streamingMessage,
    streamingThinking,
    streamingTools,
    streamingTasks,
    secretsRequests,
    keyboardInset,
    composerHeight,
    scrollToBottom,
  ]);

  useEffect(() => {
    return () => {
      if (scrollFrameRef.current !== null) cancelAnimationFrame(scrollFrameRef.current);
      if (releaseScrollFrameRef.current !== null) cancelAnimationFrame(releaseScrollFrameRef.current);
      if (userScrollIntentTimerRef.current !== null) window.clearTimeout(userScrollIntentTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const updateKeyboardInset = () => {
      const root = chatRootRef.current;
      const viewport = window.visualViewport;
      const visibleBottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
      const rootBottom = root?.getBoundingClientRect().bottom ?? window.innerHeight;
      const nextInset = Math.max(0, Math.ceil(rootBottom - visibleBottom));

      document.body.classList.toggle("mobile-keyboard-open", nextInset > 80);
      setKeyboardInset((current) => (Math.abs(current - nextInset) > 1 ? nextInset : current));
      if (autoScrollEnabledRef.current) scrollToBottom();
    };

    updateKeyboardInset();
    window.addEventListener("resize", updateKeyboardInset);
    window.addEventListener("orientationchange", updateKeyboardInset);
    window.visualViewport?.addEventListener("resize", updateKeyboardInset);
    window.visualViewport?.addEventListener("scroll", updateKeyboardInset);

    return () => {
      window.removeEventListener("resize", updateKeyboardInset);
      window.removeEventListener("orientationchange", updateKeyboardInset);
      window.visualViewport?.removeEventListener("resize", updateKeyboardInset);
      window.visualViewport?.removeEventListener("scroll", updateKeyboardInset);
      document.body.classList.remove("mobile-keyboard-open");
    };
  }, [scrollToBottom]);

  useEffect(() => {
    const composer = composerRef.current;
    if (!composer) return;

    const updateComposerHeight = () => {
      const nextHeight = Math.ceil(composer.getBoundingClientRect().height);
      setComposerHeight((current) => (Math.abs(current - nextHeight) > 1 ? nextHeight : current));
      if (autoScrollEnabledRef.current) scrollToBottom();
    };

    updateComposerHeight();
    const observer = new ResizeObserver(updateComposerHeight);
    observer.observe(composer);
    return () => observer.disconnect();
  }, [scrollToBottom]);

  const handleComposerFocus = useCallback(() => {
    if (!autoScrollEnabledRef.current) return;
    window.setTimeout(scrollToBottom, 80);
    window.setTimeout(scrollToBottom, 260);
  }, [scrollToBottom]);

  // Prefill (not auto-send) a prompt handed over from another tool page, e.g.
  // "Fix with AI" on a runtime error. The user reviews it before sending.
  useEffect(() => {
    if (!projectId) return;
    const prefillKey = `prefill-prompt-${projectId}`;
    const prefill = sessionStorage.getItem(prefillKey);
    if (!prefill) return;
    sessionStorage.removeItem(prefillKey);
    setInput((current) => current || prefill);
    setTimeout(() => textareaRef.current?.focus(), 100);
  }, [projectId]);

  // Auto-send initial prompt from sessionStorage / URL (passed in from Create page)
  const initialSentRef = useRef(false);
  useEffect(() => {
    if (initialSentRef.current) return;
    if (!projectId || isLoading) return;
    if (messages && messages.length > 0) {
      initialSentRef.current = true;
      return;
    }

    // Prefer sessionStorage payload (supports attachments + mode + reasoning)
    const stashKey = `initial-prompt-${projectId}`;
    const stashed = sessionStorage.getItem(stashKey);
    if (stashed) {
      try {
        const data = JSON.parse(stashed) as {
          content?: string;
          planMode?: boolean;
          mode?: "economy" | "power" | "lite";
          effortLevel?: "low" | "medium" | "high" | "max";
          attachments?: string[];
        };
        sessionStorage.removeItem(stashKey);
        if (data.content && data.content.trim()) {
          initialSentRef.current = true;
          if (data.planMode) setPlanMode(true);
          if (data.mode) setMode(data.mode);
          if (data.effortLevel) setEffortLevel(data.effortLevel);
          setTimeout(() => {
            handleSend({
              content: data.content,
              planModeOverride: !!data.planMode,
              attachmentsOverride: data.attachments,
            });
          }, 100);
          return;
        }
      } catch { }
    }

    // Fallback: legacy URL param flow
    const params = new URLSearchParams(window.location.search);
    const initial = params.get("initial");
    const planParam = params.get("plan") === "1";
    if (initial && initial.trim()) {
      initialSentRef.current = true;
      if (planParam) setPlanMode(true);
      window.history.replaceState({}, "", window.location.pathname);
      setTimeout(() => {
        handleSend({ content: initial, planModeOverride: planParam });
      }, 100);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, isLoading, messages]);

  // Auto-resize textarea
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = Math.min(textareaRef.current.scrollHeight, 128) + 'px';
    }
  }, [input]);

  const handleApprovePlan = () => {
    if (effectiveStreaming || isUploadingImages) return;
    setPlanMode(false);
    handleSend({
      content:
        "Approved. Please proceed and execute the plan above exactly as outlined, step by step.",
      planModeOverride: false,
    });
  };

  const handleSend = async (overrides?: { content?: string; planModeOverride?: boolean; attachmentsOverride?: string[] }) => {
    const overrideContent = overrides?.content;
    const effectivePlanMode = overrides?.planModeOverride !== undefined ? overrides.planModeOverride : planMode;
    const preUploadedAttachments = overrides?.attachmentsOverride;
    if (overrideContent === undefined && (!input.trim() && selectedImages.length === 0 && selectedFiles.length === 0)) return;
    if (effectiveStreaming || isUploadingImages) return;
    let doneEventReceived = false;
    stopRequestedRef.current = false;

    const userMessage = overrideContent !== undefined ? overrideContent : input;
    const imagesToUpload = overrideContent !== undefined ? [] : selectedImages;
    const filesToUpload = overrideContent !== undefined ? [] : selectedFiles;
    const optimisticMessageId = `optimistic-${Date.now()}`;
    let messageAccepted = false;
    const removeOptimisticMessage = () => {
      queryClient.setQueryData<Message[]>(["/api/messages", projectId], (current) =>
        (current ?? []).filter((message) => message.id !== optimisticMessageId),
      );
    };
    setIsStreaming(true);
    if (projectId) setLocalAgentBusy(projectId, true);
    setIsUploadingImages(false);
    setStreamingMessage("");
    setStreamingThinking("");
    setStreamingTools([]);
    setStreamingActions([]);
    setStreamingTasks([]);
    // Optimistically show the user's message right away — the server persists
    // it at stream start, but the messages query only refetches on 'done', so
    // without this the bubble wouldn't appear until the AI finished.
    queryClient.setQueryData(
      ["/api/messages", projectId],
      (old: Message[] | undefined) => [
        ...(old ?? []),
        {
          id: optimisticMessageId,
          projectId,
          role: "user",
          content: userMessage || "(Attachment uploaded)",
          attachments: null,
          createdAt: new Date().toISOString(),
        } as unknown as Message,
      ],
    );
    forceScrollToBottom();

    // Track if page becomes hidden
    let wasHidden = false;
    const handleVisibilityChange = () => {
      if (document.hidden && isStreaming) {
        wasHidden = true;
        console.log('Tab hidden - AI will continue processing in background');
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    try {
      // Get Firebase ID token for authentication
      const idToken = await getAuthToken();

      // Upload images if any
      let attachments: string[] = preUploadedAttachments ? [...preUploadedAttachments] : [];
      let fileInfoTexts: string[] = [];
      if (imagesToUpload.length > 0 || filesToUpload.length > 0) {
        setIsUploadingImages(true);
        try {
          // Upload images
          for (const image of imagesToUpload) {
            const formData = new FormData();
            formData.append('file', image);
            formData.append('projectId', projectId!);

            const uploadResponse = await fetch("/api/upload/image", {
              method: "POST",
              headers: {
                "Authorization": `Bearer ${idToken}`,
              },
              body: formData,
            });

            if (!uploadResponse.ok) {
              const error = await uploadResponse.json().catch(() => null);
              throw new Error(error?.message || error?.error || `Could not upload ${image.name}.`);
            }
            const { url } = await uploadResponse.json();
            attachments.push(url);
          }
          // Upload general files
          for (const file of filesToUpload) {
            const formData = new FormData();
            formData.append('file', file);
            formData.append('projectId', projectId!);

            const uploadResponse = await fetch("/api/upload/file", {
              method: "POST",
              headers: {
                "Authorization": `Bearer ${idToken}`,
              },
              body: formData,
            });

            if (!uploadResponse.ok) {
              const error = await uploadResponse.json().catch(() => null);
              throw new Error(error?.message || error?.error || `Could not upload ${file.name}.`);
            }
            const result = await uploadResponse.json();
            attachments.push(result.url);
            // For text files, add content info so AI can read it
            if (result.textContent) {
              fileInfoTexts.push(`[Uploaded file: ${result.filename}]\n\`\`\`\n${result.textContent.substring(0, 5000)}\n\`\`\``);
            } else {
              fileInfoTexts.push(`[Uploaded file: ${result.filename} (${result.mimetype}, ${result.size} bytes)]`);
            }
          }
        } finally {
          setIsUploadingImages(false);
        }
      }

      // User tapped Stop while attachments were uploading — don't send.
      // The finally block resets streaming state and refetches messages
      // (which also drops the optimistic bubble since nothing was persisted).
      if (stopRequestedRef.current) {
        removeOptimisticMessage();
        return;
      }

      // Only clear the draft after every attachment has reached the server.
      // If an upload fails, the composer remains intact so the user can retry.
      setInput("");
      setSelectedImages([]);
      setSelectedFiles([]);

      const abortController = new AbortController();
      abortControllerRef.current = abortController;

      const response = await fetch("/api/messages/stream", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          projectId,
          content: (userMessage || (attachments.length > 0 ? "(Attachment uploaded)" : "")) + (fileInfoTexts.length > 0 ? "\n\n" + fileInfoTexts.join("\n\n") : ""),
          attachments: attachments.length > 0 ? attachments : undefined,
          effortLevel,
          mode,
          planMode: effectivePlanMode,
        }),
        signal: abortController.signal,
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => null);
        if (errorData?.error === "MESSAGE_LIMIT_REACHED") {
          removeOptimisticMessage();
          setMessageLimitReached(true);
          setIsStreaming(false); if (projectId) setLocalAgentBusy(projectId, false);
          document.removeEventListener('visibilitychange', handleVisibilityChange);
          toast({
            title: "Out of credits",
            description: "You've run out of credits this cycle. Buy more credits or upgrade your plan to continue.",
            variant: "destructive",
          });
          return;
        }
        if (errorData?.error === "FEATURE_RESTRICTED") {
          removeOptimisticMessage();
          setIsStreaming(false); if (projectId) setLocalAgentBusy(projectId, false);
          document.removeEventListener('visibilitychange', handleVisibilityChange);
          toast({
            title: "Feature not available",
            description: errorData.message,
            variant: "destructive",
          });
          return;
        }
        throw new Error(errorData?.message || "Failed to send message");
      }

      messageAccepted = true;
      // Replace the optimistic bubble with the persisted user message before
      // a background refetch can otherwise render both of them.
      removeOptimisticMessage();
      queryClient.invalidateQueries({ queryKey: ["/api/messages", projectId] });

      const reader = response.body?.getReader();
      const decoder = new TextDecoder();

      if (!reader) {
        throw new Error("No response body");
      }

      let fullMessage = "";
      let fullThinking = "";
      const tools: ToolCall[] = [];
      const actions: Action[] = [];
      const agentTasks: AgentTask[] = [];
      let sseBuffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        // ReadableStream chunks are arbitrary byte slices. A JSON SSE event
        // can be split across chunks (or contain a multi-byte character), so
        // buffer until a complete blank-line-delimited event is available.
        sseBuffer += decoder.decode(value, { stream: true });
        const events = sseBuffer.split(/\r?\n\r?\n/);
        sseBuffer = events.pop() ?? "";

        for (const event of events) {
          const lines = event.split(/\r?\n/).filter(line => line.trim() !== '');
          for (const line of lines) {
            if (line.startsWith('data: ')) {
              let data: any;
              try {
                data = JSON.parse(line.slice(6));
              } catch {
                // Ignore a malformed intermediary event instead of taking the
                // whole live agent session down. The persisted message remains
                // available through the reconnect/polling path.
                continue;
              }

            if (data.type === 'chunk') {
              fullMessage += data.content;
              setStreamingMessage(fullMessage);
            } else if (data.type === 'thinking') {
              fullThinking += data.content;
              setStreamingThinking(fullThinking);
            } else if (data.type === 'action') {
              const action: Action = data.action;
              actions.push(action);
              setStreamingActions([...actions]);
            } else if (data.type === 'actions_completed') {
              // Sync the local array with completed versions so that any new
              // actions from the next iteration append correctly (no duplicates)
              const completedActions: Action[] = data.actions;
              actions.length = 0;
              actions.push(...completedActions);
              setStreamingActions([...actions]);
            } else if (data.type === 'tool_start') {
              const toolCall: ToolCall = {
                id: data.id,
                name: data.name,
                summary: data.summary,
                arguments: data.arguments,
                result: data.result,
                status: 'in_progress',
                displayAfterContentLength: data.displayAfterContentLength,
                displayOrder: data.displayOrder,
              };
              tools.push(toolCall);
              setStreamingTools([...tools]);
            } else if (data.type === 'tool_complete') {
              // Find the existing tool chip and update it in place. The server
              // may send an early completion event followed by one with the
              // exact text offset, so avoid rendering duplicates.
              let toolIndex = tools.findIndex(t =>
                (data.id && t.id === data.id) ||
                (t.name === data.name && t.status === 'in_progress')
              );
              if (toolIndex === -1) {
                for (let i = tools.length - 1; i >= 0; i--) {
                  if (tools[i].name === data.name) {
                    toolIndex = i;
                    break;
                  }
                }
              }
              if (toolIndex !== -1) {
                tools[toolIndex].id = data.id || tools[toolIndex].id;
                tools[toolIndex].status = 'completed';
                tools[toolIndex].summary = data.summary || tools[toolIndex].summary;
                tools[toolIndex].result = data.result;
                tools[toolIndex].arguments = data.arguments || tools[toolIndex].arguments;
                tools[toolIndex].displayAfterContentLength = data.displayAfterContentLength ?? tools[toolIndex].displayAfterContentLength;
              } else {
                // If not found, add it as completed (fallback)
                tools.push({
                  id: data.id,
                  name: data.name,
                  summary: data.summary,
                  arguments: data.arguments,
                  result: data.result,
                  status: 'completed',
                  displayAfterContentLength: data.displayAfterContentLength,
                  displayOrder: data.displayOrder,
                });
              }
              setStreamingTools([...tools]);
            } else if (data.type === 'secrets_request') {
              setSecretsRequests((prev) => mergeSecretsRequests(prev, [{
                requestId: data.requestId,
                projectId: data.projectId,
                reason: data.reason,
                keys: data.keys || [],
                createdAt: data.createdAt,
                expiresAt: data.expiresAt,
              }]));
            } else if (data.type === 'agent_task') {
              if (data.status === 'start') {
                const task: AgentTask = {
                  taskId: data.taskId,
                  phase: data.phase,
                  title: data.title,
                  description: data.description,
                  status: 'in_progress',
                  startedAt: data.startedAt || Date.now(),
                  displayAfterContentLength: data.displayAfterContentLength,
                };
                agentTasks.push(task);
                setStreamingTasks([...agentTasks]);
              } else if (data.status === 'completed' || data.status === 'error') {
                const idx = agentTasks.findIndex(t => t.taskId === data.taskId);
                if (idx !== -1) {
                  agentTasks[idx] = {
                    ...agentTasks[idx],
                    status: data.status as 'completed' | 'error',
                    title: data.title || agentTasks[idx].title,
                    result: data.result,
                    durationMs: data.durationMs,
                    toolCount: data.toolCount,
                    output: data.output ?? agentTasks[idx].output,
                    // Keep the original spin-up anchor — never let the
                    // completion event move the box to the end of the message.
                    displayAfterContentLength:
                      agentTasks[idx].displayAfterContentLength ?? data.displayAfterContentLength,
                  };
                  setStreamingTasks([...agentTasks]);
                }
              }
            } else if (data.type === 'iteration_start') {
              const iterLabel: ToolCall = {
                name: `_iteration_${data.iteration}`,
                summary: `AI analyzing results and planning next step (step ${data.iteration})...`,
                status: 'completed',
              };
              tools.push(iterLabel);
              setStreamingTools([...tools]);
            } else if (data.type === 'tool_error') {
              let errIndex = tools.findIndex(t =>
                (data.id && t.id === data.id) ||
                (t.name === data.name && t.status === 'in_progress')
              );
              if (errIndex === -1) {
                for (let i = tools.length - 1; i >= 0; i--) {
                  if (tools[i].name === data.name) {
                    errIndex = i;
                    break;
                  }
                }
              }
              if (errIndex !== -1) {
                tools[errIndex].id = data.id || tools[errIndex].id;
                tools[errIndex].status = 'error';
                tools[errIndex].summary = `Error: ${data.error}`;
                tools[errIndex].arguments = data.arguments || tools[errIndex].arguments;
                tools[errIndex].displayAfterContentLength = data.displayAfterContentLength ?? tools[errIndex].displayAfterContentLength;
              } else {
                tools.push({
                  id: data.id,
                  name: data.name,
                  summary: `Error: ${data.error}`,
                  arguments: data.arguments,
                  status: 'error',
                  displayAfterContentLength: data.displayAfterContentLength,
                  displayOrder: data.displayOrder,
                });
              }
              setStreamingTools([...tools]);
            } else if (data.type === 'error') {
              toast({
                title: "Error",
                description: data.message,
                variant: "destructive",
              });
            } else if (data.type === 'done') {
              doneEventReceived = true;
              queryClient.invalidateQueries({ queryKey: ["/api/messages", projectId] });
              queryClient.invalidateQueries({ queryKey: ["/api/files", projectId] });

              // Show notification if tab was hidden
              if (wasHidden) {
                toast({
                  title: "AI Processing Complete",
                  description: "Your request was processed in the background",
                });
              }
            }
            }
          }
        }
      }
    } catch (error: any) {
      // Always refresh to show any work that was completed
      queryClient.invalidateQueries({ queryKey: ["/api/messages", projectId] });
      queryClient.invalidateQueries({ queryKey: ["/api/files", projectId] });

      if (error?.name === "AbortError" || stopRequestedRef.current) {
        // User tapped Stop — handleStop already told the backend to halt and
        // finalize the message. Nothing else to do here.
        doneEventReceived = true;
      } else if (!messageAccepted) {
        removeOptimisticMessage();
        if (overrideContent === undefined) {
          setInput((current) => current || userMessage);
          setSelectedImages((current) => current.length ? current : imagesToUpload);
          setSelectedFiles((current) => current.length ? current : filesToUpload);
        }
        toast({
          title: "Message not sent",
          description: error?.message || "Check your connection and try again.",
          variant: "destructive",
        });
      } else if (wasHidden) {
        toast({
          title: "Processing Complete",
          description: "Your request was processed in the background",
        });
      }
      // Otherwise the connection dropped mid-stream (proxy timeout). The
      // finally block resets local streaming state and hands off to
      // `backendStreaming`: the messages query keeps polling while the last
      // assistant message has isStreaming=true, so the working indicator and
      // stop button stay active until the agent actually finishes.
    } finally {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (!doneEventReceived) {
        // Stream ended without a server 'done' event (dropped or silently
        // closed connection) — refetch so the persisted streaming message row
        // drives the UI from the backend instead of the dead SSE stream.
        queryClient.invalidateQueries({ queryKey: ["/api/messages", projectId] });
        queryClient.invalidateQueries({ queryKey: ["/api/files", projectId] });
      }
      setIsStreaming(false); if (projectId) setLocalAgentBusy(projectId, false);
      setStreamingMessage("");
      setStreamingThinking("");
      setStreamingTools([]);
      setStreamingActions([]);
      setStreamingTasks([]);
    }
  };

  const handleKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleImageSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    const imageFiles = files.filter(file => file.type.startsWith('image/'));
    const availableSlots = Math.max(0, MAX_ATTACHMENTS - selectedImages.length - selectedFiles.length);
    const accepted = imageFiles.slice(0, availableSlots);
    if (accepted.length < imageFiles.length) {
      toast({
        title: `Up to ${MAX_ATTACHMENTS} attachments`,
        description: "Remove an attachment before adding another one.",
      });
    }
    if (accepted.length > 0) setSelectedImages(prev => [...prev, ...accepted]);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    const availableSlots = Math.max(0, MAX_ATTACHMENTS - selectedImages.length - selectedFiles.length);
    const accepted = files.slice(0, availableSlots);
    if (accepted.length < files.length) {
      toast({
        title: `Up to ${MAX_ATTACHMENTS} attachments`,
        description: "Remove an attachment before adding another one.",
      });
    }
    if (accepted.length > 0) setSelectedFiles(prev => [...prev, ...accepted]);
    if (generalFileInputRef.current) {
      generalFileInputRef.current.value = '';
    }
  };

  const removeImage = (index: number) => {
    setSelectedImages(prev => prev.filter((_, i) => i !== index));
  };

  const removeFile = (index: number) => {
    setSelectedFiles(prev => prev.filter((_, i) => i !== index));
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-full">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div
      ref={chatRootRef}
      className="flex h-full min-h-0 flex-col overflow-hidden bg-background bg-hero-glow"
    >
      {/* Messages Area */}
      <div
        ref={messagesScrollRef}
        onScroll={handleMessagesScroll}
        onWheel={markUserScrollIntent}
        onTouchStart={markUserScrollIntent}
        onTouchMove={markUserScrollIntent}
        className="flex-1 min-h-0 overscroll-contain overflow-y-auto overflow-x-hidden p-3 sm:p-4 md:p-6 space-y-4 sm:space-y-6"
        style={{
          paddingBottom: Math.max(144, composerHeight + mobileNavOffset + 16),
          touchAction: "pan-y",
        }}
      >
        {messages && messages.length === 0 && !streamingMessage ? (
          <div className="flex flex-col items-center justify-center h-full text-center max-w-2xl mx-auto px-4">
            <div className="relative mb-7 animate-in fade-in zoom-in duration-500">
              <div className="absolute inset-0 -m-8 rounded-full bg-primary/20 blur-2xl opacity-70" />
              <Logo className="relative h-16 w-16 sm:h-20 sm:w-20 drop-shadow-[0_6px_18px_rgba(0,0,0,0.5)]" />
            </div>
            <h1 className="text-3xl sm:text-4xl font-display font-semibold mb-3 tracking-tight bg-gradient-to-b from-foreground to-foreground/70 bg-clip-text text-transparent">
              What are we building today?
            </h1>
            <p className="text-sm sm:text-[15px] text-muted-foreground max-w-md leading-relaxed">
              Describe an app, ship a feature, or fix a bug. InfonexAgent will plan, build,
              review its own work, and iterate until it's right.
            </p>
            <div className="mt-6 flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground/60 uppercase tracking-[0.14em]">
              <span className="h-1 w-1 rounded-full bg-status-online animate-pulse" />
              Agent ready
            </div>
          </div>
        ) : (
          <div className="mx-auto w-full max-w-4xl min-w-0 space-y-4 overflow-hidden sm:space-y-6">
            {visibleMessages?.map((message, msgIdx) => {
              const isUser = message.role === "user";
              const toolCalls = message.toolCalls as ToolCall[] | null;
              const actions = message.actions as Action[] | null;
              const attachments = message.attachments as string[] | null;
              const isPlan = !isUser && /<plan>[\s\S]*?<\/plan>/i.test(message.content);
              const isLastMessage = msgIdx === (visibleMessages?.length ?? 0) - 1;
              const showApprove = isPlan && isLastMessage && !effectiveStreaming;
              const messageIsStreaming =
                !isUser && isLastMessage && (message as any).isStreaming === true;
              const workSummary = !isUser && !messageIsStreaming
                ? getMessageWorkSummary(toolCalls, actions)
                : null;
              const displayContent = isPlan
                ? message.content.replace(/<\/?plan>/gi, '').trim()
                : message.content;

              return (
                <div
                  key={message.id}
                  className={cn(
                    "w-full min-w-0 max-w-full animate-in fade-in slide-in-from-bottom-2 duration-300",
                    isUser ? "flex gap-2 sm:gap-3 justify-end" : "flex gap-3"
                  )}
                  data-testid={`message-${message.role}`}
                >
                  {isUser ? (
                    /* ── User message: compact right-aligned bubble ── */
                    <>
                      <div className="flex flex-col items-end space-y-1 min-w-0 max-w-[85%] sm:max-w-[75%]">
                        {attachments && attachments.length > 0 && (
                          <div className="flex flex-wrap gap-2 justify-end">
                            {attachments.map((item, idx) => {
                              const url = typeof item === 'string' ? item : (item as any)?.url ?? '';
                              const filename = typeof item === 'object' && item !== null ? (item as any).filename : undefined;
                              const isImage = typeof url === 'string' && url.startsWith('data:image/');
                              return isImage ? (
                                <img key={idx} src={url} alt={`Attachment ${idx + 1}`} className="max-w-[60vw] sm:max-w-[200px] rounded-lg border border-border" />
                              ) : (
                                <div key={idx} className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-muted/50 border border-border text-xs text-muted-foreground">
                                  <FileIcon className="h-3 w-3" />
                                  <span>{filename ?? 'Attached file'}</span>
                                </div>
                              );
                            })}
                          </div>
                        )}
                        <div className="max-w-full rounded-2xl rounded-br-md bg-gradient-to-b from-primary to-primary/90 text-primary-foreground px-4 py-2.5 text-sm sm:text-[15px] leading-relaxed whitespace-pre-wrap break-words overflow-wrap-anywhere shadow-md shadow-primary/20 ring-1 ring-white/10">
                          {message.content.replace(/\n\n\[Uploaded file:[\s\S]*$/g, '').trim() || '(Attachment)'}
                        </div>
                        <p className="text-[10px] text-muted-foreground/50 px-1">
                          {formatDistanceToNow(new Date(message.createdAt), { addSuffix: true })}
                        </p>
                      </div>
                    </>
                  ) : (
                    /* ── AI message: clean flowing text, no card ── */
                    <>
                      <div className="flex items-start shrink-0 mt-0.5">
                        <div className="relative flex items-center justify-center w-7 h-7 rounded-lg overflow-hidden ring-1 ring-white/10 shadow-sm">
                          <AgentGridIcon className="h-full w-full" />
                          <span className="absolute inset-0 bg-gradient-to-br from-white/10 via-transparent to-black/20 pointer-events-none" />
                        </div>
                      </div>
                      <div className="w-full min-w-0 max-w-full flex-1 overflow-hidden space-y-1.5">
                        {attachments && attachments.length > 0 && (
                          <div className="flex flex-wrap gap-2">
                            {attachments.map((url, idx) =>
                              url.startsWith('data:image/') ? (
                                <img key={idx} src={url} alt={`Attachment ${idx + 1}`} className="max-w-xs rounded-lg border border-border" />
                              ) : null
                            )}
                          </div>
                        )}
                        {isPlan && (
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-primary mb-1" data-testid={`badge-plan-${message.id}`}>
                            <Sparkles className="h-3.5 w-3.5" />
                            Proposed Plan
                          </div>
                        )}
                        <div className="w-full min-w-0 max-w-full overflow-hidden text-[14px] leading-[1.7] text-foreground">
                          <MessageTimeline
                            content={displayContent}
                            toolCalls={toolCalls}
                            agentTasks={getAgentTasksFromToolCalls(toolCalls)}
                          />
                        </div>
                        {workSummary && <WorkDoneSummary summary={workSummary} />}
                        {showApprove && (
                          <div className="flex flex-wrap gap-2 pt-2 mt-1">
                            <Button
                              size="sm"
                              onClick={handleApprovePlan}
                              disabled={effectiveStreaming}
                              className="gap-1.5"
                              data-testid={`button-approve-plan-${message.id}`}
                            >
                              <Check className="h-4 w-4" />
                              Approve & Build
                            </Button>
                            <span className="text-xs text-muted-foreground self-center">
                              Or send another message to refine the plan.
                            </span>
                          </div>
                        )}
                        {messageIsStreaming && !isStreaming && (
                          <div data-testid={`indicator-resumed-${message.id}`}>
                            <WorkingIndicator />
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </div>
              );
            })}

            {/* Streaming Message */}
            {isStreaming && (
              <div className="flex gap-3 max-w-full animate-in fade-in slide-in-from-bottom-2 duration-300">
                <div className="flex items-start shrink-0 mt-0.5">
                  <div className="relative flex items-center justify-center w-7 h-7 rounded-lg overflow-hidden ring-1 ring-white/10 shadow-sm">
                    <AgentGridIcon className="h-full w-full" />
                    <span className="absolute inset-0 bg-gradient-to-br from-white/10 via-transparent to-black/20 pointer-events-none" />
                  </div>
                </div>
                <div className="w-full min-w-0 max-w-full overflow-hidden space-y-1.5">
                  {streamingThinking && (
                    <div className="rounded-lg border border-border/60 surface-elevated p-3 sm:p-4 overflow-hidden max-w-full mb-2">
                      <div className="flex items-start gap-2 mb-2">
                        <Brain className="h-3.5 w-3.5 text-primary mt-0.5 shrink-0" />
                        <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-[0.12em]">Thinking</span>
                      </div>
                      <div className="max-w-full overflow-hidden text-sm text-muted-foreground/80 whitespace-pre-wrap leading-relaxed">
                        {streamingThinking}
                      </div>
                    </div>
                  )}
                  <div className="w-full min-w-0 max-w-full overflow-hidden text-[14px] leading-[1.7] text-foreground">
                    {(streamingMessage || streamingTasks.length > 0) && (
                      <MessageTimeline
                        content={streamingMessage.replace(/<\/?plan>/gi, '').trim()}
                        toolCalls={streamingTools}
                        agentTasks={streamingTasks}
                        animated
                      />
                    )}
                  </div>
                  <WorkingIndicator />
                </div>
              </div>
            )}

            {secretsRequests.length > 0 && (
              <div className="space-y-2">
                {secretsRequests.map((req) => (
                  <SecretsRequestCard
                    key={req.requestId}
                    request={req}
                    onResolved={() => {
                      setSecretsRequests((prev) =>
                        prev.map((r) =>
                          r.requestId === req.requestId ? { ...r, resolved: true } : r,
                        ),
                      );
                      queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "secrets-requests"] });
                    }}
                  />
                ))}
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>
        )}
      </div>

      {/* Input Area */}
      <div
        ref={composerRef}
        className="sticky bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-40 shrink-0 border-t border-border/60 surface-glass p-3 pb-3 sm:p-4 md:bottom-0 md:p-5 md:pb-5"
        style={{
          bottom: keyboardInset > 0 ? keyboardInset : undefined,
        }}
      >
        <div className="max-w-4xl mx-auto">
          <div className="surface-elevated rounded-2xl border border-border/70 shadow-xl overflow-hidden transition-shadow focus-within:border-primary/40 focus-within:shadow-[0_0_0_1px_hsl(var(--primary)/0.25),0_20px_40px_-8px_rgba(0,0,0,0.55)]">
            {/* Selected attachments preview */}
            {(selectedImages.length > 0 || selectedFiles.length > 0) && (
              <div className="p-3 border-b border-border bg-muted/30">
                <div className="flex items-center gap-2 mb-2">
                  <Paperclip className="h-4 w-4 text-muted-foreground" />
                  <span className="text-xs font-medium text-muted-foreground">
                    {selectedImages.length + selectedFiles.length} {selectedImages.length + selectedFiles.length === 1 ? 'attachment' : 'attachments'}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {selectedImages.map((image, index) => (
                    <div key={`img-${index}`} className="relative group">
                      <div className="h-20 w-20 rounded-lg overflow-hidden border-2 border-border bg-muted">
                        <img src={imagePreviewUrls[index]} alt={`Upload ${index + 1}`} className="h-full w-full object-cover" />
                      </div>
                      <Button variant="destructive" size="icon" className="absolute -top-2 -right-2 h-6 w-6 rounded-full shadow-md opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity" onClick={() => removeImage(index)} title="Remove image">
                        <X className="h-3 w-3" />
                      </Button>
                    </div>
                  ))}
                  {selectedFiles.map((file, index) => (
                    <div key={`file-${index}`} className="relative group">
                      <div className="h-20 min-w-[5rem] max-w-[10rem] rounded-lg border-2 border-border bg-muted flex flex-col items-center justify-center p-2 gap-1">
                        <FileIcon className="h-5 w-5 text-muted-foreground shrink-0" />
                        <span className="text-[10px] text-muted-foreground text-center truncate w-full leading-tight">{file.name}</span>
                        <span className="text-[9px] text-muted-foreground/60">{(file.size / 1024).toFixed(1)}KB</span>
                      </div>
                      <Button variant="destructive" size="icon" className="absolute -top-2 -right-2 h-6 w-6 rounded-full shadow-md opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity" onClick={() => removeFile(index)} title="Remove file">
                        <X className="h-3 w-3" />
                      </Button>
                    </div>
                  ))}
                  {selectedImages.length + selectedFiles.length < MAX_ATTACHMENTS && (
                    <Popover>
                      <PopoverTrigger asChild>
                        <button disabled={effectiveStreaming} className="h-20 w-20 rounded-lg border-2 border-dashed border-muted-foreground/30 hover:border-muted-foreground/50 bg-muted/50 hover:bg-muted transition-colors flex items-center justify-center group disabled:opacity-50 disabled:cursor-not-allowed" title="Add more">
                          <Paperclip className="h-5 w-5 text-muted-foreground group-hover:text-foreground transition-colors" />
                        </button>
                      </PopoverTrigger>
                      <PopoverContent align="start" side="top" className="w-48 p-1">
                        <button className="flex items-center gap-2 w-full px-3 py-2 text-sm rounded-md hover:bg-accent transition-colors text-left" onClick={() => fileInputRef.current?.click()}>
                          <ImageIcon className="h-4 w-4" /> Upload Image
                        </button>
                        <button className="flex items-center gap-2 w-full px-3 py-2 text-sm rounded-md hover:bg-accent transition-colors text-left" onClick={() => generalFileInputRef.current?.click()}>
                          <FileIcon className="h-4 w-4" /> Upload File
                        </button>
                      </PopoverContent>
                    </Popover>
                  )}
                </div>
              </div>
            )}

            {messageLimitReached && (
              <div className="p-3 sm:p-4 bg-destructive/10 border-b border-destructive/20" data-testid="banner-upgrade">
                <div className="flex items-center gap-2 sm:gap-3">
                  <AlertCircle className="h-5 w-5 text-destructive shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium">You're out of credits</p>
                    <p className="text-xs text-muted-foreground">Buy more credits or upgrade your plan to continue building with AI</p>
                  </div>
                  <Button size="sm" className="shrink-0" onClick={() => navigate("/billing")} data-testid="button-upgrade-plan">
                    <Crown className="h-4 w-4 sm:mr-1" />
                    <span className="hidden sm:inline">Upgrade</span>
                  </Button>
                </div>
              </div>
            )}
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/gif,image/webp"
              multiple
              className="hidden"
              onChange={handleImageSelect}
              data-testid="input-image-upload"
            />
            <input
              ref={generalFileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={handleFileSelect}
              data-testid="input-file-upload"
            />
            <div className="flex flex-col gap-2 p-2 sm:p-3">
              <Textarea
                ref={textareaRef}
                placeholder="Describe what you want to build, fix, or ship..."
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyPress}
                onFocus={handleComposerFocus}
                rows={1}
                className="min-h-[44px] max-h-32 resize-none text-[14px] sm:text-[15px] leading-relaxed border-0 focus-visible:ring-0 focus-visible:ring-offset-0 shadow-none bg-transparent px-1.5 placeholder:text-muted-foreground/50"
                data-testid="input-chat-message"
              />
              <div className="flex items-center gap-1.5 sm:gap-2">
                <Popover open={attachMenuOpen} onOpenChange={setAttachMenuOpen}>
                  <PopoverTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 shrink-0 rounded-md text-muted-foreground hover:text-foreground border border-transparent hover:border-border/60"
                      disabled={effectiveStreaming || (selectedImages.length + selectedFiles.length >= MAX_ATTACHMENTS)}
                      title="Attach files"
                      data-testid="button-attach"
                    >
                      <Paperclip className="h-4 w-4" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align="start" side="top" className="w-52 p-1" data-testid="popover-attach-menu">
                    <button
                      className="flex items-center gap-2.5 w-full px-3 py-2.5 text-sm rounded-md hover:bg-accent transition-colors text-left"
                      onClick={() => { setAttachMenuOpen(false); fileInputRef.current?.click(); }}
                      data-testid="button-upload-image"
                    >
                      <ImageIcon className="h-4 w-4 text-muted-foreground" />
                      <div>
                        <div className="font-medium">Upload Image</div>
                        <div className="text-xs text-muted-foreground">PNG, JPG, GIF, WebP</div>
                      </div>
                    </button>
                    <button
                      className="flex items-center gap-2.5 w-full px-3 py-2.5 text-sm rounded-md hover:bg-accent transition-colors text-left"
                      onClick={() => { setAttachMenuOpen(false); generalFileInputRef.current?.click(); }}
                      data-testid="button-upload-file"
                    >
                      <FileIcon className="h-4 w-4 text-muted-foreground" />
                      <div>
                        <div className="font-medium">Upload File</div>
                        <div className="text-xs text-muted-foreground">Any file type, up to 10MB</div>
                      </div>
                    </button>
                  </PopoverContent>
                </Popover>

                <label
                  className={cn(
                    "flex items-center gap-1.5 h-8 px-2.5 rounded-md border cursor-pointer transition-all text-[12.5px] font-medium",
                    planMode
                      ? "border-primary/40 bg-primary/10 text-primary"
                      : "border-border/60 bg-background/40 text-muted-foreground hover:text-foreground hover:border-border",
                  )}
                  data-testid="label-plan-mode"
                >
                  <Checkbox
                    checked={planMode}
                    onCheckedChange={(v) => setPlanMode(v === true)}
                    className="h-3.5 w-3.5"
                    data-testid="checkbox-plan-mode"
                  />
                  <span>Plan</span>
                </label>

                <Popover open={modeOpen} onOpenChange={setModeOpen}>
                  <PopoverTrigger asChild>
                    <Button
                      variant="ghost"
                      disabled={effectiveStreaming}
                      className="h-8 px-2.5 shrink-0 rounded-md gap-1 border border-border/60 bg-background/40 hover:bg-accent/40 hover:border-border font-medium text-[12.5px]"
                      data-testid="button-agent-mode"
                      title="Agent mode"
                    >
                      <span className="capitalize">{mode}</span>
                      <ChevronDown className="h-3.5 w-3.5 text-muted-foreground/70" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent
                    align="start"
                    side="top"
                    className="w-[calc(100vw-2rem)] max-w-[520px] p-4"
                    data-testid="popover-agent-mode"
                  >
                    <AgentModeSelector
                      mode={mode}
                      onModeChange={setMode}
                      isFree={isFree}
                      effortLevel={effortLevel}
                      onEffortChange={setEffortLevel}
                    />
                  </PopoverContent>
                </Popover>

                <div className="flex-1" />

                <Button
                  onClick={() => effectiveStreaming ? handleStop() : handleSend()}
                  disabled={
                    effectiveStreaming
                      ? isStopping
                      : (isUploadingImages || (!input.trim() && selectedImages.length === 0 && selectedFiles.length === 0))
                  }
                  size="icon"
                  variant={effectiveStreaming ? "destructive" : "default"}
                  className={cn(
                    "h-9 w-9 shrink-0 rounded-lg transition-all",
                    !effectiveStreaming &&
                      "bg-primary hover:bg-primary/90 shadow-md shadow-primary/25 ring-1 ring-white/10 disabled:bg-muted disabled:shadow-none disabled:ring-0",
                  )}
                  data-testid="button-send-message"
                  title={effectiveStreaming ? (isStopping ? "Stopping..." : "Stop generation") : isUploadingImages ? "Uploading..." : "Send message"}
                >
                  {effectiveStreaming ? (
                    isStopping ? <Loader2 className="h-4 w-4 animate-spin" /> : <Square className="h-4 w-4 fill-current" />
                  ) : isUploadingImages ? (
                    <Loader2 className="h-5 w-5 animate-spin" />
                  ) : (
                    <ArrowUp className="h-5 w-5" />
                  )}
                </Button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
