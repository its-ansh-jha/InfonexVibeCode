import { useState } from "react";
import { shortenPaths } from "@/lib/utils";
import { 
  Check, 
  Loader2, 
  Package, 
  FileCode, 
  Terminal, 
  Globe,
  Play,
  Settings,
  Sparkles,
  ChevronUp,
  ChevronDown,
  RefreshCw,
  Eye,
  Camera,
  KeyRound,
  Paperclip,
  Trash2,
  FolderOpen
} from "lucide-react";

interface Action {
  description: string;
  status?: 'pending' | 'in_progress' | 'completed' | 'error';
}

interface ActionStepsProps {
  actions: Action[];
  className?: string;
  collapsible?: boolean;
  defaultCollapsed?: boolean;
}

const ICON_CLASS = "h-3.5 w-3.5 shrink-0";

function getActionIcon(description: string, status?: string) {
  const desc = description.toLowerCase();

  // In-progress always gets a spinner
  if (status === 'in_progress') {
    return <Loader2 className={`${ICON_CLASS} text-muted-foreground/70 animate-spin`} />;
  }

  // Context-aware icons based on the description
  if (desc.includes('install') || desc.includes('dependenc') || desc.includes('package')) {
    return <Package className={ICON_CLASS} />;
  }
  if (desc.includes('open') || desc.includes('read')) {
    return <FolderOpen className={ICON_CLASS} />;
  }
  if (desc.includes('creat') || desc.includes('writ') || desc.includes('sav')) {
    return <FileCode className={ICON_CLASS} />;
  }
  if (desc.includes('edit') || desc.includes('updat') || desc.includes('modif')) {
    return <FileCode className={ICON_CLASS} />;
  }
  if (desc.includes('delet') || desc.includes('remov')) {
    return <Trash2 className={ICON_CLASS} />;
  }
  if (desc.includes('execut') || desc.includes('ran') || desc.includes('shell') || desc.includes('command')) {
    return <Terminal className={ICON_CLASS} />;
  }
  if (desc.includes('configur') || desc.includes('setup') || desc.includes('setting') || desc.includes('workflow')) {
    return <Settings className={ICON_CLASS} />;
  }
  if (desc.includes('restart') || desc.includes('reload')) {
    return <RefreshCw className={ICON_CLASS} />;
  }
  if (desc.includes('verif') || desc.includes('check') || desc.includes('health')) {
    return <Eye className={ICON_CLASS} />;
  }
  if (desc.includes('screenshot') || desc.includes('captur')) {
    return <Camera className={ICON_CLASS} />;
  }
  if (desc.includes('secret') || desc.includes('key') || desc.includes('token') || desc.includes('env')) {
    return <KeyRound className={ICON_CLASS} />;
  }
  if (desc.includes('cop') && desc.includes('attach')) {
    return <Paperclip className={ICON_CLASS} />;
  }
  if (desc.includes('server') || desc.includes('start') || desc.includes('launch')) {
    return <Play className={ICON_CLASS} />;
  }
  if (desc.includes('integrat') || desc.includes('deploy') || desc.includes('preview')) {
    return <Globe className={ICON_CLASS} />;
  }
  if (desc.includes('boilerplate') || desc.includes('scaffold') || desc.includes('generat')) {
    return <Sparkles className={ICON_CLASS} />;
  }

  // Completed fallback
  if (status === 'completed') {
    return <Check className={`${ICON_CLASS} text-muted-foreground/50`} />;
  }

  return <Sparkles className={ICON_CLASS} />;
}

export function ActionSteps({ actions, className = "", collapsible = false, defaultCollapsed = true }: ActionStepsProps) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);

  if (!actions || actions.length === 0) return null;

  const showCollapse = collapsible && actions.length > 3;
  const displayedActions = showCollapse && collapsed ? actions.slice(-2) : actions;
  const hiddenCount = actions.length - displayedActions.length;

  return (
    <div className={`${className}`} data-testid="action-steps-container">
      {/* Show more / collapsed indicator */}
      {showCollapse && collapsed && hiddenCount > 0 && (
        <button
          onClick={() => setCollapsed(false)}
          className="flex items-center gap-1.5 text-xs text-muted-foreground/60 hover:text-muted-foreground transition-colors mb-1 py-0.5"
          data-testid="button-show-more-actions"
        >
          <ChevronDown className="h-3 w-3" />
          <span>Show {hiddenCount} more</span>
        </button>
      )}

      {/* Action rows */}
      <div className="relative space-y-0.5 pl-3 border-l border-border/50">
        {displayedActions.map((action, index) => (
          <div
            key={index}
            className="relative flex items-center gap-2 py-[3px] text-[12.5px] text-muted-foreground/85 leading-snug"
            data-testid={`action-step-${index}`}
          >
            <span
              className={`absolute -left-[7px] top-1/2 -translate-y-1/2 h-1.5 w-1.5 rounded-full ${
                action.status === "in_progress"
                  ? "bg-primary shadow-[0_0_8px_hsl(var(--primary)/0.6)] animate-pulse"
                  : action.status === "error"
                  ? "bg-destructive"
                  : "bg-muted-foreground/40"
              }`}
            />
            <span className="flex items-center justify-center w-4 h-4 shrink-0 text-muted-foreground/70">
              {getActionIcon(action.description, action.status)}
            </span>
            <span className="truncate" title={action.description}>{shortenPaths(action.description)}</span>
          </div>
        ))}
      </div>

      {/* Show less button */}
      {showCollapse && !collapsed && (
        <button
          onClick={() => setCollapsed(true)}
          className="flex items-center gap-1.5 text-xs text-muted-foreground/60 hover:text-muted-foreground transition-colors mt-1 py-0.5"
          data-testid="button-show-less-actions"
        >
          <ChevronUp className="h-3 w-3" />
          <span>Show less</span>
        </button>
      )}
    </div>
  );
}
