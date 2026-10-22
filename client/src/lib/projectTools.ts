import type { ComponentType } from "react";
import {
  Database,
  FileText,
  GitBranch,
  Globe2,
  KeyRound,
  MessageSquare,
  Monitor,
  ScrollText,
  Settings,
  Terminal,
  Wrench,
} from "lucide-react";
import { GlobeUploadIcon } from "@/components/GlobeUploadIcon";

export type ProjectToolId =
  | "preview"
  | "agent"
  | "files"
  | "terminal"
  | "git"
  | "deployments"
  | "database"
  | "secrets"
  | "logs"
  | "domains"
  | "settings";

export type ProjectTool = {
  id: ProjectToolId;
  title: string;
  mobileTitle?: string;
  route: string;
  icon: ComponentType<{ className?: string }>;
  description: string;
  primaryMobile?: boolean;
};

export const projectTools: ProjectTool[] = [
  {
    id: "preview",
    title: "Preview",
    route: "/preview",
    icon: Monitor,
    description: "Run and inspect the live sandbox preview.",
    primaryMobile: true,
  },
  {
    id: "agent",
    title: "Agent",
    route: "/chat",
    icon: MessageSquare,
    description: "Ask the AI to build, debug, review, and iterate.",
    primaryMobile: true,
  },
  {
    id: "files",
    title: "Files",
    route: "/files",
    icon: FileText,
    description: "Browse, edit, rename, download, and delete project files.",
    primaryMobile: true,
  },
  {
    id: "terminal",
    title: "Terminal",
    route: "/terminal",
    icon: Terminal,
    description: "Run commands in the project sandbox.",
  },
  {
    id: "git",
    title: "Git",
    route: "/git",
    icon: GitBranch,
    description: "Review checkpoints, deploy handoffs, and code-change history.",
  },
  {
    id: "deployments",
    title: "Deployments",
    mobileTitle: "Deploy",
    route: "/deployments",
    icon: GlobeUploadIcon,
    description: "Deploy, redeploy, delete production, and watch provider status.",
  },
  {
    id: "database",
    title: "Database",
    route: "/database",
    icon: Database,
    description: "Inspect project database configuration and database work history.",
  },
  {
    id: "secrets",
    title: "Secrets",
    route: "/secrets",
    icon: KeyRound,
    description: "Provide required secrets and review configured env keys.",
  },
  {
    id: "logs",
    title: "Logs",
    route: "/logs",
    icon: ScrollText,
    description: "View recent agent actions, deploy events, and workflow signals.",
  },
  {
    id: "domains",
    title: "Domains",
    route: "/domains",
    icon: Globe2,
    description: "Manage app subdomains, custom domains, DNS, and SSL state.",
  },
  {
    id: "settings",
    title: "Settings",
    route: "/settings",
    icon: Settings,
    description: "Edit project details and workflow command settings.",
  },
];

export const primaryMobileProjectTools = projectTools.filter((tool) => tool.primaryMobile);

export const toolsDrawerIcon = Wrench;

export function projectToolPath(projectId: string, tool: ProjectTool): string {
  return `/project/${projectId}${tool.route}`;
}

export function findProjectToolByPath(projectId: string, pathname: string): ProjectTool | undefined {
  return projectTools.find((tool) => pathname === projectToolPath(projectId, tool));
}
