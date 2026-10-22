import { useQuery, useMutation } from "@tanstack/react-query";
import { useParams } from "wouter";
import { FileText, Folder, FolderOpen, Loader2, Code2, File as FileIcon, Download, Search, Edit, Trash2, FileType, ArrowLeft, Save, ChevronRight, Home } from "lucide-react";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { useState } from "react";
import type { File } from "@shared/schema";
import { formatDistanceToNow } from "date-fns";
import { cn } from "@/lib/utils";
import { getAuthToken } from "@/lib/authToken";
import Editor from "@monaco-editor/react";
import JSZip from "jszip";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { queryClient, apiRequest } from "@/lib/queryClient";

const INTERNAL_FILE_PREFIX = ".infonex/";

function isInternalFile(path: string): boolean {
  return path.replace(/^\/+/, "").startsWith(INTERNAL_FILE_PREFIX);
}

export default function FilesPage() {
  const { id: projectId } = useParams();
  const [searchQuery, setSearchQuery] = useState("");
  const [currentPath, setCurrentPath] = useState<string>("");
  const [editingFile, setEditingFile] = useState<File | null>(null);
  const [fileContent, setFileContent] = useState("");
  const [deleteFile, setDeleteFile] = useState<File | null>(null);
  const [renameFile, setRenameFile] = useState<File | null>(null);
  const [newFileName, setNewFileName] = useState("");
  const [isLoadingContent, setIsLoadingContent] = useState(false);
  const { toast } = useToast();

  const { data: files, isLoading } = useQuery<File[]>({
    queryKey: ["/api/files", projectId],
    enabled: !!projectId,
    refetchInterval: 5000,
  });

  const deleteMutation = useMutation({
    mutationFn: async (fileId: string) => {
      await apiRequest("DELETE", `/api/files/${fileId}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/files", projectId] });
      toast({
        title: "File deleted",
        description: "File has been deleted successfully",
      });
    },
    onError: (error: any) => {
      toast({
        title: "Delete failed",
        description: error.message || "Failed to delete file",
        variant: "destructive",
      });
    },
  });

  const renameMutation = useMutation({
    mutationFn: async ({ fileId, newPath }: { fileId: string; newPath: string }) => {
      const response = await apiRequest("PATCH", `/api/files/${fileId}/rename`, { newPath });
      return response;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/files", projectId] });
      toast({
        title: "File renamed",
        description: "File has been renamed successfully",
      });
      setRenameFile(null);
      setNewFileName("");
    },
    onError: (error: any) => {
      toast({
        title: "Rename failed",
        description: error.message || "Failed to rename file",
        variant: "destructive",
      });
    },
  });

  const updateContentMutation = useMutation({
    mutationFn: async ({ fileId, content }: { fileId: string; content: string }) => {
      const idToken = await getAuthToken();
      const response = await fetch(`/api/files/${fileId}/content`, {
        method: "PATCH",
        headers: {
          "Authorization": `Bearer ${idToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ content }),
      });
      
      if (!response.ok) {
        const error = await response.json().catch(() => ({ error: "Failed to save file" }));
        throw new Error(error.error || "Failed to save file");
      }
      
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/files", projectId] });
      toast({
        title: "File saved",
        description: "File has been saved successfully",
      });
      setEditingFile(null);
      setFileContent("");
    },
    onError: (error: any) => {
      toast({
        title: "Save failed",
        description: error.message || "Failed to save file",
        variant: "destructive",
      });
    },
  });

  const handleEdit = async (file: File) => {
    setIsLoadingContent(true);
    try {
      const idToken = await getAuthToken();
      const response = await fetch(`/api/files/${projectId}/${file.id}`, {
        headers: {
          "Authorization": `Bearer ${idToken}`,
        },
      });

      if (!response.ok) {
        throw new Error("Failed to load file content");
      }

      const data = await response.json();
      setFileContent(data.content);
      setEditingFile(file);
    } catch (error: any) {
      toast({
        title: "Load failed",
        description: error.message || "Failed to load file content",
        variant: "destructive",
      });
    } finally {
      setIsLoadingContent(false);
    }
  };

  const handleSave = () => {
    if (editingFile) {
      updateContentMutation.mutate({ fileId: editingFile.id, content: fileContent });
    }
  };

  const handleDelete = (file: File) => {
    setDeleteFile(file);
  };

  const confirmDelete = () => {
    if (deleteFile) {
      deleteMutation.mutate(deleteFile.id);
      setDeleteFile(null);
    }
  };

  const handleRename = (file: File) => {
    setRenameFile(file);
    setNewFileName(file.path);
  };

  const confirmRename = () => {
    if (renameFile && newFileName && newFileName !== renameFile.path) {
      renameMutation.mutate({ fileId: renameFile.id, newPath: newFileName });
    }
  };

  const handleDownloadAll = async () => {
    try {
      toast({
        title: "Preparing download",
        description: "Creating ZIP file...",
      });

      const idToken = await getAuthToken();
      const response = await fetch(`/api/files/${projectId}/download`, {
        headers: {
          "Authorization": `Bearer ${idToken}`,
        },
      });

      if (!response.ok) {
        throw new Error("Failed to download files");
      }

      const data = await response.json();
      
      // Create a new ZIP file
      const zip = new JSZip();
      
      const visibleEntries = Object.entries(data.files).filter(
        ([filePath]) => !isInternalFile(filePath),
      );

      // Add each visible file to the ZIP
      for (const [filePath, fileContent] of visibleEntries) {
        zip.file(filePath, fileContent as string);
      }
      
      // Generate the ZIP file
      const zipBlob = await zip.generateAsync({ type: 'blob' });
      
      // Download the ZIP file
      const url = window.URL.createObjectURL(zipBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${data.projectName || 'project'}-source.zip`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);

      toast({
        title: "Download complete",
        description: `Downloaded ${visibleEntries.length} files as ZIP`,
      });
    } catch (error) {
      toast({
        title: "Download failed",
        description: "Failed to download files",
        variant: "destructive",
      });
    }
  };

  const getFileIcon = (path: string) => {
    const ext = path.split('.').pop()?.toLowerCase();
    
    if (['js', 'jsx', 'ts', 'tsx', 'py', 'java', 'cpp', 'c', 'go', 'rs'].includes(ext || '')) {
      return <Code2 className="h-4 w-4 text-blue-500" />;
    }
    if (['html', 'css'].includes(ext || '')) {
      return <FileText className="h-4 w-4 text-orange-500" />;
    }
    if (['json', 'yaml', 'yml', 'toml'].includes(ext || '')) {
      return <FileIcon className="h-4 w-4 text-yellow-500" />;
    }
    if (path.includes('/')) {
      return <Folder className="h-4 w-4 text-muted-foreground" />;
    }
    return <FileText className="h-4 w-4 text-muted-foreground" />;
  };

  const getLanguageFromPath = (path: string): string => {
    const ext = path.split('.').pop()?.toLowerCase();
    const languageMap: Record<string, string> = {
      'js': 'javascript',
      'jsx': 'javascript',
      'ts': 'typescript',
      'tsx': 'typescript',
      'py': 'python',
      'html': 'html',
      'css': 'css',
      'json': 'json',
      'md': 'markdown',
      'yaml': 'yaml',
      'yml': 'yaml',
      'xml': 'xml',
      'sh': 'shell',
      'bash': 'shell',
    };
    return languageMap[ext || ''] || 'plaintext';
  };

  const formatFileSize = (bytes: number | null) => {
    if (!bytes) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return Math.round(bytes / Math.pow(k, i) * 100) / 100 + ' ' + sizes[i];
  };

  const visibleFiles = files?.filter((file) => !isInternalFile(file.path)) || [];

  // Normalize a stored path to a POSIX-style relative path (strip leading slashes).
  const normalizePath = (p: string) => p.replace(/^\/+/, "");

  // Compute the tree entries for the current folder OR flat search results.
  type TreeEntry =
    | { kind: "folder"; name: string; path: string; childCount: number }
    | { kind: "file"; name: string; file: File };

  const isSearching = searchQuery.trim().length > 0;

  const entries: TreeEntry[] = (() => {
    if (isSearching) {
      // Flat matches across everything.
      return visibleFiles
        .filter((f) => f.path.toLowerCase().includes(searchQuery.toLowerCase()))
        .map<TreeEntry>((f) => ({
          kind: "file",
          name: normalizePath(f.path),
          file: f,
        }));
    }

    const prefix = currentPath ? currentPath + "/" : "";
    const folderMap = new Map<string, number>();
    const filesHere: TreeEntry[] = [];

    for (const f of visibleFiles) {
      const rel = normalizePath(f.path);
      if (!rel.startsWith(prefix)) continue;
      const remainder = rel.slice(prefix.length);
      if (!remainder) continue;
      const slashIdx = remainder.indexOf("/");
      if (slashIdx === -1) {
        filesHere.push({ kind: "file", name: remainder, file: f });
      } else {
        const folder = remainder.slice(0, slashIdx);
        folderMap.set(folder, (folderMap.get(folder) ?? 0) + 1);
      }
    }

    const folders: TreeEntry[] = Array.from(folderMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, childCount]) => ({
        kind: "folder",
        name,
        path: currentPath ? `${currentPath}/${name}` : name,
        childCount,
      }));

    filesHere.sort((a, b) => a.name.localeCompare(b.name));
    return [...folders, ...filesHere];
  })();

  const breadcrumbs = currentPath ? currentPath.split("/") : [];

  const enterFolder = (path: string) => {
    setCurrentPath(path);
    setSearchQuery("");
  };

  const goToBreadcrumb = (index: number) => {
    if (index < 0) {
      setCurrentPath("");
    } else {
      setCurrentPath(breadcrumbs.slice(0, index + 1).join("/"));
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-full">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (editingFile) {
    return (
      <div className="flex flex-col h-full">
        <div className="flex items-center justify-between gap-2 p-3 sm:p-4 border-b bg-background">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
            <Button
              variant="ghost"
              size="sm"
              className="shrink-0"
              onClick={() => {
                setEditingFile(null);
                setFileContent("");
              }}
              data-testid="button-back-editor"
            >
              <ArrowLeft className="h-4 w-4 sm:mr-2" />
              <span className="hidden sm:inline">Back</span>
            </Button>
            <div className="flex items-center gap-2 min-w-0">
              <span className="shrink-0">{getFileIcon(editingFile.path)}</span>
              <span className="font-mono text-xs sm:text-sm truncate">{editingFile.path}</span>
            </div>
          </div>
          <Button
            onClick={handleSave}
            disabled={updateContentMutation.isPending}
            className="shrink-0"
            data-testid="button-save-file"
          >
            {updateContentMutation.isPending ? (
              <>
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                Saving...
              </>
            ) : (
              <>
                <Save className="h-4 w-4 mr-2" />
                Save
              </>
            )}
          </Button>
        </div>
        <div className="flex-1 overflow-auto" style={{ touchAction: 'pan-y' }}>
          {isLoadingContent ? (
            <div className="flex items-center justify-center h-full">
              <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            </div>
          ) : (
            <Editor
              height="100%"
              language={getLanguageFromPath(editingFile.path)}
              value={fileContent}
              onChange={(value) => setFileContent(value || "")}
              theme="vs-dark"
              options={{
                minimap: { enabled: false },
                fontSize: 14,
                lineNumbers: "on",
                scrollBeyondLastLine: false,
                automaticLayout: true,
                scrollbar: {
                  vertical: 'auto',
                  horizontal: 'auto',
                  useShadows: false,
                  verticalScrollbarSize: 10,
                  horizontalScrollbarSize: 10,
                },
                mouseWheelScrollSensitivity: 1,
                fastScrollSensitivity: 5,
              }}
            />
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="p-3 sm:p-4 md:p-8 space-y-4 sm:space-y-6 pb-28 md:pb-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
        <div className="flex-1 min-w-0">
          <h1 className="text-2xl sm:text-3xl font-display font-semibold tracking-tight truncate">Files</h1>
          <p className="text-sm sm:text-base text-muted-foreground mt-1">
            Stored securely in the cloud
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="shrink-0">
            {visibleFiles.length} files
          </Badge>
          {visibleFiles.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={handleDownloadAll}
              className="shrink-0"
              title="Download all files"
              data-testid="button-download-all"
            >
              <Download className="h-4 w-4 mr-2" />
              Download
            </Button>
          )}
        </div>
      </div>

      {visibleFiles.length > 0 && (
        <div className="relative">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search all files..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-10"
            data-testid="input-search-files"
          />
        </div>
      )}

      <Card>
        <CardHeader className="pb-3 sm:pb-6">
          <CardTitle className="flex items-center gap-2 text-lg sm:text-xl">
            <Folder className="h-5 w-5" />
            Project Files
          </CardTitle>
          <CardDescription className="text-xs sm:text-sm">
            Tap a folder to open it. Files are saved automatically when the AI edits them; you can edit, rename, or delete them here too.
          </CardDescription>
          {!isSearching && (
            <nav
              className="mt-3 flex flex-wrap items-center gap-1 text-[12.5px]"
              data-testid="breadcrumbs"
              aria-label="Folder breadcrumbs"
            >
              <button
                type="button"
                onClick={() => goToBreadcrumb(-1)}
                className={cn(
                  "inline-flex items-center gap-1 rounded-md px-2 py-1 transition-colors",
                  breadcrumbs.length === 0
                    ? "bg-muted/60 text-foreground font-medium"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
                data-testid="breadcrumb-root"
              >
                <Home className="h-3.5 w-3.5" />
                <span>root</span>
              </button>
              {breadcrumbs.map((seg, i) => (
                <span key={i} className="inline-flex items-center gap-1">
                  <ChevronRight className="h-3 w-3 text-muted-foreground/50" />
                  <button
                    type="button"
                    onClick={() => goToBreadcrumb(i)}
                    className={cn(
                      "rounded-md px-2 py-1 font-mono text-[12px] transition-colors",
                      i === breadcrumbs.length - 1
                        ? "bg-muted/60 text-foreground font-medium"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                    data-testid={`breadcrumb-${i}`}
                  >
                    {seg}
                  </button>
                </span>
              ))}
            </nav>
          )}
        </CardHeader>
        <CardContent>
          {entries.length > 0 ? (
            <div className="space-y-1.5">
              {entries.map((entry) =>
                entry.kind === "folder" ? (
                  <button
                    key={`folder:${entry.path}`}
                    type="button"
                    onClick={() => enterFolder(entry.path)}
                    className="group flex w-full items-center justify-between gap-3 rounded-lg border border-border/70 bg-card p-2.5 sm:p-3 text-left transition-colors hover:border-primary/30 hover:bg-muted/40"
                    data-testid={`folder-item-${entry.path}`}
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2.5 sm:gap-3">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary group-hover:bg-primary/15 transition-colors">
                        <Folder className="h-4 w-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-mono text-[13px] sm:text-sm">{entry.name}</p>
                        <p className="mt-0.5 text-[10.5px] text-muted-foreground sm:text-[11px]">
                          {entry.childCount} {entry.childCount === 1 ? "item" : "items"}
                        </p>
                      </div>
                    </div>
                    <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/60 group-hover:text-primary group-hover:translate-x-0.5 transition-all" />
                  </button>
                ) : (
                  <div
                    key={`file:${entry.file.id}`}
                    className={cn(
                      "flex w-full max-w-full items-center justify-between gap-2 overflow-hidden rounded-lg border border-border/70 p-2 transition-colors hover:bg-muted/40 sm:gap-3 sm:p-3",
                    )}
                    data-testid={`file-item-${entry.file.id}`}
                  >
                    <button
                      type="button"
                      onClick={() => handleEdit(entry.file)}
                      className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3 text-left"
                      data-testid={`file-open-${entry.file.id}`}
                    >
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-muted/60">
                        {getFileIcon(entry.file.path)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-mono text-xs sm:text-sm">
                          {entry.name}
                        </p>
                        <p className="mt-0.5 truncate text-[10px] text-muted-foreground sm:text-xs">
                          {formatFileSize(entry.file.size)} · {formatDistanceToNow(new Date(entry.file.updatedAt), { addSuffix: true })}
                        </p>
                      </div>
                    </button>
                    <div className="flex shrink-0 items-center gap-0.5 sm:gap-2">
                      <Badge variant="secondary" className="hidden shrink-0 px-2 text-xs sm:inline-flex">
                        {entry.file.path.split('.').pop()?.toUpperCase() || 'FILE'}
                      </Badge>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-9 w-9 shrink-0 sm:h-9 sm:w-9"
                        onClick={() => handleEdit(entry.file)}
                        title="Edit file"
                        aria-label="Edit file"
                        data-testid={`button-edit-${entry.file.id}`}
                      >
                        <Edit className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-9 w-9 shrink-0 sm:h-9 sm:w-9"
                        onClick={() => handleRename(entry.file)}
                        title="Rename file"
                        aria-label="Rename file"
                        data-testid={`button-rename-${entry.file.id}`}
                      >
                        <FileType className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-9 w-9 shrink-0 sm:h-9 sm:w-9"
                        onClick={() => handleDelete(entry.file)}
                        title="Delete file"
                        aria-label="Delete file"
                        data-testid={`button-delete-${entry.file.id}`}
                      >
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    </div>
                  </div>
                ),
              )}
            </div>
          ) : isSearching ? (
            <div className="flex flex-col items-center justify-center p-8 sm:p-12 text-center">
              <div className="flex items-center justify-center w-12 h-12 sm:w-16 sm:h-16 rounded-full bg-muted mb-3 sm:mb-4">
                <Search className="h-6 w-6 sm:h-8 sm:w-8 text-muted-foreground" />
              </div>
              <h3 className="text-base sm:text-lg font-semibold mb-2">No files found</h3>
              <p className="text-xs sm:text-sm text-muted-foreground max-w-md">
                No files match your search "{searchQuery}"
              </p>
            </div>
          ) : currentPath ? (
            <div className="flex flex-col items-center justify-center p-8 sm:p-12 text-center">
              <div className="flex items-center justify-center w-12 h-12 sm:w-16 sm:h-16 rounded-full bg-muted mb-3 sm:mb-4">
                <FolderOpen className="h-6 w-6 sm:h-8 sm:w-8 text-muted-foreground" />
              </div>
              <h3 className="text-base sm:text-lg font-semibold mb-2">This folder is empty</h3>
              <p className="text-xs sm:text-sm text-muted-foreground max-w-md">
                Nothing inside <span className="font-mono">{currentPath}</span> yet.
              </p>
              <Button
                variant="outline"
                size="sm"
                className="mt-4"
                onClick={() => setCurrentPath("")}
                data-testid="button-back-to-root"
              >
                <Home className="h-3.5 w-3.5 mr-1.5" />
                Back to root
              </Button>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center p-8 sm:p-12 text-center">
              <div className="flex items-center justify-center w-12 h-12 sm:w-16 sm:h-16 rounded-full bg-muted mb-3 sm:mb-4">
                <FileText className="h-6 w-6 sm:h-8 sm:w-8 text-muted-foreground" />
              </div>
              <h3 className="text-base sm:text-lg font-semibold mb-2">No files yet</h3>
              <p className="text-xs sm:text-sm text-muted-foreground max-w-md">
                Start chatting with the AI to create files for your project. They'll appear here automatically.
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      <AlertDialog open={!!deleteFile} onOpenChange={(open) => !open && setDeleteFile(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete File</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete <span className="font-mono font-semibold">{deleteFile?.path}</span>? This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-cancel-delete">Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmDelete}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              data-testid="button-confirm-delete"
            >
              {deleteMutation.isPending ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Deleting...
                </>
              ) : (
                "Delete"
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={!!renameFile} onOpenChange={(open) => !open && setRenameFile(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rename File</DialogTitle>
            <DialogDescription>
              Enter a new name for the file.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="new-filename">File path</Label>
              <Input
                id="new-filename"
                value={newFileName}
                onChange={(e) => setNewFileName(e.target.value)}
                placeholder="src/App.tsx"
                data-testid="input-new-filename"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenameFile(null)} data-testid="button-cancel-rename">
              Cancel
            </Button>
            <Button
              onClick={confirmRename}
              disabled={!newFileName || newFileName === renameFile?.path || renameMutation.isPending}
              data-testid="button-confirm-rename"
            >
              {renameMutation.isPending ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Renaming...
                </>
              ) : (
                "Rename"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
