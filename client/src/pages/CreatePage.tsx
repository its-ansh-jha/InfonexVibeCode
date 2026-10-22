import { useState, useRef, useEffect, useMemo } from "react";
import { useLocation } from "wouter";
import { useMutation } from "@tanstack/react-query";
import {
  ArrowUp,
  Globe,
  Smartphone,
  MousePointerClick,
  Presentation,
  Film,
  Loader2,
  ChevronDown,
  Brain,
  X,
  Image as ImageIcon,
  Paperclip,
  File as FileIcon,
} from "lucide-react";
import { usePlan } from "@/hooks/usePlan";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { AgentModeSelector } from "@/components/AgentModeSelector";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { getAuthToken } from "@/lib/authToken";
import type { Project } from "@shared/schema";
import { cn } from "@/lib/utils";

const CATEGORIES = [
  { id: "website", label: "Website", icon: Globe },
  { id: "mobile", label: "Mobile", icon: Smartphone },
  { id: "design", label: "Design", icon: MousePointerClick },
  { id: "slides", label: "Slides", icon: Presentation },
  { id: "animation", label: "Animation", icon: Film },
];

const MAX_ATTACHMENTS = 5;

export default function CreatePage() {
  const [, navigate] = useLocation();
  const { user } = useAuth();
  const { toast } = useToast();
  const [input, setInput] = useState("");
  const [planMode, setPlanMode] = useState(false);
  const [activeCategory, setActiveCategory] = useState<string | null>(null);
  const [selectedImages, setSelectedImages] = useState<File[]>([]);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [creating, setCreating] = useState(false);

  const [mode, setModeState] = useState<"economy" | "power" | "lite">(() => {
    if (typeof window === "undefined") return "lite";
    const chose = localStorage.getItem("agent-mode-chosen") === "1";
    const saved = localStorage.getItem("agent-mode");
    if (chose && (saved === "power" || saved === "economy" || saved === "lite")) return saved;
    return "lite";
  });
  const setMode = (m: "economy" | "power" | "lite") => {
    setModeState(m);
    if (typeof window !== "undefined") {
      localStorage.setItem("agent-mode", m);
      localStorage.setItem("agent-mode-chosen", "1");
    }
  };
  const [effortLevel, setEffortLevel] = useState<"low" | "medium" | "high" | "max">("medium");
  const [modeOpen, setModeOpen] = useState(false);
  const { isFree, isLoading: planLoading } = usePlan();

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

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const generalFileInputRef = useRef<HTMLInputElement>(null);

  const imagePreviewUrls = useMemo(
    () => selectedImages.map((image) => URL.createObjectURL(image)),
    [selectedImages],
  );

  useEffect(() => {
    return () => imagePreviewUrls.forEach((url) => URL.revokeObjectURL(url));
  }, [imagePreviewUrls]);

  useEffect(() => {
    localStorage.setItem("agent-mode", mode);
  }, [mode]);

  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.height =
        Math.min(textareaRef.current.scrollHeight, 200) + "px";
    }
  }, [input]);

  const firstName = (user?.displayName || user?.email?.split("@")[0] || "there")
    .toString()
    .split(/[\s@]/)[0];

  const totalAttachments = selectedImages.length + selectedFiles.length;

  const handleImagePick = (files: FileList | null) => {
    if (!files) return;
    const imgs = Array.from(files).filter((f) => f.type.startsWith("image/"));
    if (imgs.length === 0) return;
    const availableSlots = Math.max(0, MAX_ATTACHMENTS - selectedImages.length - selectedFiles.length);
    const accepted = imgs.slice(0, availableSlots);
    if (accepted.length < imgs.length) {
      toast({
        title: `Up to ${MAX_ATTACHMENTS} attachments`,
        description: "Remove an attachment before adding another one.",
      });
    }
    if (accepted.length > 0) setSelectedImages((prev) => [...prev, ...accepted]);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleFilePick = (files: FileList | null) => {
    if (!files) return;
    const picked = Array.from(files);
    if (picked.length === 0) return;
    const availableSlots = Math.max(0, MAX_ATTACHMENTS - selectedImages.length - selectedFiles.length);
    const accepted = picked.slice(0, availableSlots);
    if (accepted.length < picked.length) {
      toast({
        title: `Up to ${MAX_ATTACHMENTS} attachments`,
        description: "Remove an attachment before adding another one.",
      });
    }
    if (accepted.length > 0) setSelectedFiles((prev) => [...prev, ...accepted]);
    if (generalFileInputRef.current) generalFileInputRef.current.value = "";
  };

  const removeImage = (idx: number) => {
    setSelectedImages((prev) => prev.filter((_, i) => i !== idx));
  };

  const removeFile = (idx: number) => {
    setSelectedFiles((prev) => prev.filter((_, i) => i !== idx));
  };

  const uploadAllAttachments = async (projectId: string): Promise<{ attachments: any[]; fileInfoTexts: string[] }> => {
    const idToken = await getAuthToken();
    const attachments: any[] = [];
    const fileInfoTexts: string[] = [];

    for (const image of selectedImages) {
      const formData = new FormData();
      formData.append("file", image);
      formData.append("projectId", projectId);
      const res = await fetch("/api/upload/image", {
        method: "POST",
        headers: { Authorization: `Bearer ${idToken}` },
        body: formData,
      });
      if (res.ok) {
        const { url } = await res.json();
        attachments.push(url);
      }
    }

    for (const file of selectedFiles) {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("projectId", projectId);
      const res = await fetch("/api/upload/file", {
        method: "POST",
        headers: { Authorization: `Bearer ${idToken}` },
        body: formData,
      });
      if (res.ok) {
        const result = await res.json();
        attachments.push({
          url: result.url,
          filename: result.filename,
          textContent: result.textContent,
          mimetype: result.mimetype,
          size: result.size,
        });
        if (result.textContent) {
          fileInfoTexts.push(
            `[Uploaded file: ${result.filename}]\n\`\`\`\n${result.textContent.substring(0, 5000)}\n\`\`\``
          );
        } else {
          fileInfoTexts.push(`[Uploaded file: ${result.filename} (${result.mimetype}, ${result.size} bytes)]`);
        }
      }
    }

    return { attachments, fileInfoTexts };
  };

  const createMutation = useMutation({
    mutationFn: async (idea: string) => {
      const nameRes: { name: string } = await apiRequest("POST", "/api/generate-name", {
        prompt: idea,
      });
      const project: Project = await apiRequest("POST", "/api/projects", {
        name: nameRes.name,
        description: idea.slice(0, 200),
        // "Mobile" category builds a native Android (Expo) app with
        // phone-frame preview; everything else stays a web project.
        projectType: activeCategory === "mobile" ? "mobile" : "web",
      });
      const { attachments, fileInfoTexts } = await uploadAllAttachments(project.id);
      const contentWithFiles = idea + (fileInfoTexts.length > 0 ? "\n\n" + fileInfoTexts.join("\n\n") : "");
      return { project, attachments, contentWithFiles };
    },
    onSuccess: ({ project, attachments, contentWithFiles }) => {
      queryClient.invalidateQueries({ queryKey: ["/api/projects"] });
      sessionStorage.setItem(
        `initial-prompt-${project.id}`,
        JSON.stringify({
          content: contentWithFiles,
          planMode,
          mode,
          effortLevel,
          attachments,
        })
      );
      navigate(`/project/${project.id}/chat`);
    },
    onError: (e: Error) => {
      setCreating(false);
      toast({
        title: "Could not start project",
        description: e.message,
        variant: "destructive",
      });
    },
  });

  const handleSubmit = () => {
    const idea = input.trim();
    if ((!idea && totalAttachments === 0) || creating || createMutation.isPending) return;
    setCreating(true);
    const prefix = activeCategory
      ? activeCategory === "mobile"
        ? "Build a native Android mobile app: "
        : `Build a ${activeCategory === "website" ? "website" : activeCategory} app: `
      : "";
    createMutation.mutate(prefix + (idea || "Build something based on the attached files/images"));
  };

  return (
    <div className="relative flex flex-col items-center justify-center min-h-full px-4 pb-32 md:pb-8">
      {/* Ambient brand glow behind the composer */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
        <div className="absolute left-1/2 top-16 h-[18rem] w-[30rem] -translate-x-1/2 rounded-full bg-primary/10 blur-[100px]" />
      </div>

      <div className="relative w-full max-w-2xl flex flex-col items-center gap-8 mt-12 md:mt-24">
        <h1 className="animate-fade-up text-2xl md:text-3xl text-center font-display font-medium leading-snug">
          Hi {firstName},
          <br />
          <span className="text-gradient-brand animate-gradient-pan">
            what do you want to make?
          </span>
        </h1>

        <div className="flex flex-wrap items-center justify-center gap-2 w-full animate-fade-up anim-delay-150">
          {CATEGORIES.map((c) => {
            const Icon = c.icon;
            const active = activeCategory === c.id;
            return (
              <button
                key={c.id}
                onClick={() => setActiveCategory(active ? null : c.id)}
                className={cn(
                  "flex cursor-pointer items-center gap-2 px-4 py-2 rounded-full border text-sm transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                  active
                    ? "bg-primary text-primary-foreground border-primary shadow-md shadow-primary/25"
                    : "bg-card border-border text-foreground/80 hover:border-primary/40 hover:text-foreground"
                )}
                data-testid={`button-category-${c.id}`}
              >
                <Icon className="h-4 w-4" />
                <span>{c.label}</span>
              </button>
            );
          })}
        </div>

        <div className="w-full animate-fade-up rounded-2xl border border-border bg-card/60 p-3 shadow-lg shadow-black/5 backdrop-blur-sm transition-all duration-200 anim-delay-300 focus-within:border-primary/40 focus-within:shadow-xl focus-within:shadow-primary/10 dark:shadow-black/20">
          {totalAttachments > 0 && (
            <div className="flex flex-wrap gap-2 mb-2">
              {selectedImages.map((img, i) => (
                <div
                  key={`img-${i}`}
                  className="relative h-16 w-16 rounded-lg overflow-hidden border border-border bg-muted group"
                  data-testid={`image-preview-${i}`}
                >
                  <img
                    src={imagePreviewUrls[i]}
                    alt="upload"
                    className="h-full w-full object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => removeImage(i)}
                    className="absolute top-0.5 right-0.5 h-5 w-5 flex items-center justify-center rounded-full bg-black/70 text-white hover:bg-black"
                    data-testid={`button-remove-image-${i}`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
              {selectedFiles.map((file, i) => (
                <div
                  key={`file-${i}`}
                  className="relative h-16 min-w-[4rem] max-w-[8rem] rounded-lg border border-border bg-muted flex flex-col items-center justify-center p-2 gap-1 group"
                  data-testid={`file-preview-${i}`}
                >
                  <FileIcon className="h-4 w-4 text-muted-foreground shrink-0" />
                  <span className="text-[10px] text-muted-foreground text-center truncate w-full leading-tight">{file.name}</span>
                  <span className="text-[9px] text-muted-foreground/60">{(file.size / 1024).toFixed(1)}KB</span>
                  <button
                    type="button"
                    onClick={() => removeFile(i)}
                    className="absolute top-0.5 right-0.5 h-5 w-5 flex items-center justify-center rounded-full bg-black/70 text-white hover:bg-black"
                    data-testid={`button-remove-file-${i}`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSubmit();
              }
            }}
            placeholder="Describe your idea, InfonexAgent will bring it to life..."
            rows={1}
            className="w-full resize-none bg-transparent outline-none text-sm md:text-base placeholder:text-muted-foreground/70 px-2 py-2 max-h-48"
            data-testid="input-create-idea"
          />

          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp"
            multiple
            className="hidden"
            onChange={(e) => handleImagePick(e.target.files)}
            data-testid="input-image-file"
          />
          <input
            ref={generalFileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => handleFilePick(e.target.files)}
            data-testid="input-general-file"
          />

          <div className="flex items-center justify-between gap-2 mt-2">
            <div className="flex items-center gap-1.5 flex-wrap">
              <Popover open={attachMenuOpen} onOpenChange={setAttachMenuOpen}>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    disabled={totalAttachments >= MAX_ATTACHMENTS}
                    className="h-8 w-8 flex items-center justify-center rounded-md hover:bg-muted text-muted-foreground disabled:opacity-40 disabled:cursor-not-allowed"
                    aria-label="Attach file or image"
                    data-testid="button-attach"
                  >
                    <Paperclip className="h-5 w-5" />
                  </button>
                </PopoverTrigger>
                <PopoverContent align="start" side="top" className="w-52 p-1">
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

              <label className="flex items-center gap-2 text-sm text-muted-foreground cursor-pointer select-none px-2 py-1 rounded-md hover:bg-muted">
                <Checkbox
                  checked={planMode}
                  onCheckedChange={(v) => setPlanMode(v === true)}
                  data-testid="checkbox-plan"
                />
                <span>Plan</span>
              </label>

              <Popover open={modeOpen} onOpenChange={setModeOpen}>
                <PopoverTrigger asChild>
                  <Button
                    variant="ghost"
                    className="h-8 px-2.5 shrink-0 rounded-lg gap-1 border border-border bg-background/40 hover:bg-accent/40 font-normal"
                    data-testid="button-agent-mode"
                    title="Agent mode"
                  >
                    <span className="text-sm capitalize">{mode}</span>
                    <ChevronDown className="h-4 w-4 text-muted-foreground" />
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
            </div>

            <button
              type="button"
              onClick={handleSubmit}
              disabled={(!input.trim() && totalAttachments === 0) || creating || createMutation.isPending}
              className={cn(
                "h-8 w-8 flex cursor-pointer items-center justify-center rounded-lg transition-all duration-200 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed",
                (input.trim() || totalAttachments > 0) && !creating && !createMutation.isPending
                  ? "bg-primary text-primary-foreground shadow-md shadow-primary/30 hover:bg-primary/90"
                  : "bg-muted text-muted-foreground"
              )}
              aria-label="Send"
              data-testid="button-send-create"
            >
              {creating || createMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ArrowUp className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
