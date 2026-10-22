import { useParams } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, useCallback } from "react";
import {
    Clipboard,
    ClipboardPaste,
    Loader2,
    RefreshCw,
    Search,
    Terminal as TerminalIcon,
    Trash2,
    Wifi,
    WifiOff,
    X,
    ZoomIn,
    ZoomOut,
} from "lucide-react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { CanvasAddon } from "@xterm/addon-canvas";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { SearchAddon } from "@xterm/addon-search";
import "@xterm/xterm/css/xterm.css";
import type { Project } from "@shared/schema";
import { getAuthToken } from "@/lib/authToken";

type TerminalStatus = "connecting" | "connected" | "disconnected" | "error";

const decoder = new TextDecoder();

/** Maximum number of auto-reconnect attempts before giving up */
const MAX_RECONNECT_ATTEMPTS = 5;
const RECONNECT_BASE_DELAY_MS = 1000;

export default function TerminalPage() {
    const { id: projectId } = useParams();
    const terminalRef = useRef<HTMLDivElement>(null);
    const xtermRef = useRef<Terminal | null>(null);
    const fitAddonRef = useRef<FitAddon | null>(null);
    const searchAddonRef = useRef<SearchAddon | null>(null);
    const wsRef = useRef<WebSocket | null>(null);
    const resizeTimerRef = useRef<number | null>(null);
    const reconnectTimerRef = useRef<number | null>(null);
    const reconnectAttemptsRef = useRef(0);
    const disposedRef = useRef(false);
    const [status, setStatus] = useState<TerminalStatus>("connecting");
    const [statusMessage, setStatusMessage] = useState("Preparing terminal...");
    const [fontSize, setFontSize] = useState(() => (window.innerWidth < 768 ? 12 : 14));
    const [sessionVersion, setSessionVersion] = useState(0);
    const [showSearch, setShowSearch] = useState(false);
    const [searchQuery, setSearchQuery] = useState("");
    const searchInputRef = useRef<HTMLInputElement>(null);

    const { data: project, isLoading: projectLoading } = useQuery<Project>({
        queryKey: ["/api/projects", projectId],
        enabled: projectId !== undefined && projectId !== null && projectId !== "",
    });

    const sendTerminalInput = useCallback((data: string) => {
        const socket = wsRef.current;
        if (!socket || socket.readyState !== WebSocket.OPEN) return;
        socket.send(JSON.stringify({ type: "input", data }));
    }, []);

    const fitAndResizeRemotePty = useCallback(() => {
        const fitAddon = fitAddonRef.current;
        const term = xtermRef.current;
        const socket = wsRef.current;
        if (!fitAddon || !term) return;

        try {
            fitAddon.fit();
            if (socket?.readyState === WebSocket.OPEN && term.cols && term.rows) {
                socket.send(JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows }));
            }
        } catch (error) {
            console.warn("Terminal resize failed:", error);
        }
    }, []);

    const scheduleFit = useCallback(() => {
        if (resizeTimerRef.current) {
            window.clearTimeout(resizeTimerRef.current);
        }
        resizeTimerRef.current = window.setTimeout(fitAndResizeRemotePty, 50);
    }, [fitAndResizeRemotePty]);

    const copySelection = async () => {
        const selectedText = xtermRef.current?.getSelection();
        if (!selectedText) return;
        await navigator.clipboard.writeText(selectedText);
        xtermRef.current?.focus();
    };

    const pasteFromClipboard = async () => {
        try {
            const text = await navigator.clipboard.readText();
            if (text) sendTerminalInput(text);
        } catch (error) {
            xtermRef.current?.writeln(`\r\n\x1b[31mClipboard paste failed: ${error instanceof Error ? error.message : "Permission denied"}\x1b[0m`);
        } finally {
            xtermRef.current?.focus();
        }
    };

    const clearTerminal = () => {
        xtermRef.current?.clear();
        xtermRef.current?.focus();
    };

    const restartSession = () => {
        reconnectAttemptsRef.current = 0;
        if (reconnectTimerRef.current) {
            window.clearTimeout(reconnectTimerRef.current);
            reconnectTimerRef.current = null;
        }
        setSessionVersion((version) => version + 1);
    };

    const changeFontSize = (delta: number) => {
        setFontSize((size) => Math.max(10, Math.min(22, size + delta)));
    };

    const toggleSearch = useCallback(() => {
        setShowSearch((prev) => {
            if (!prev) {
                setTimeout(() => searchInputRef.current?.focus(), 50);
            } else {
                searchAddonRef.current?.clearDecorations();
                xtermRef.current?.focus();
            }
            return !prev;
        });
    }, []);

    const handleSearchInput = useCallback((query: string) => {
        setSearchQuery(query);
        if (query) {
            searchAddonRef.current?.findNext(query, { incremental: true });
        } else {
            searchAddonRef.current?.clearDecorations();
        }
    }, []);

    const searchNext = useCallback(() => {
        if (searchQuery) searchAddonRef.current?.findNext(searchQuery);
    }, [searchQuery]);

    const searchPrev = useCallback(() => {
        if (searchQuery) searchAddonRef.current?.findPrevious(searchQuery);
    }, [searchQuery]);

    useEffect(() => {
        if (!xtermRef.current) return;
        xtermRef.current.options.fontSize = fontSize;
        scheduleFit();
    }, [fontSize, scheduleFit]);

    useEffect(() => {
        if (!terminalRef.current || !projectId || !project?.sandboxId) return;

        disposedRef.current = false;
        reconnectAttemptsRef.current = 0;
        const container = terminalRef.current;
        const term = new Terminal({
            cursorBlink: true,
            convertEol: false,
            fontSize,
            fontFamily: 'JetBrains Mono, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
            macOptionIsMeta: true,
            rightClickSelectsWord: true,
            scrollback: 10_000,
            tabStopWidth: 4,
            allowProposedApi: true,
            windowsMode: false,
            theme: {
                background: "#050505",
                foreground: "#e5e7eb",
                cursor: "#60a5fa",
                cursorAccent: "#050505",
                selectionBackground: "#2563eb66",
                selectionForeground: "#ffffff",
                selectionInactiveBackground: "#2563eb33",
                black: "#000000",
                red: "#ef4444",
                green: "#22c55e",
                yellow: "#eab308",
                blue: "#3b82f6",
                magenta: "#a855f7",
                cyan: "#06b6d4",
                white: "#e5e7eb",
                brightBlack: "#525252",
                brightRed: "#f87171",
                brightGreen: "#4ade80",
                brightYellow: "#fbbf24",
                brightBlue: "#60a5fa",
                brightMagenta: "#c084fc",
                brightCyan: "#22d3ee",
                brightWhite: "#fafafa",
            },
        });

        // Load addons
        const fitAddon = new FitAddon();
        term.loadAddon(fitAddon);

        const webLinksAddon = new WebLinksAddon();
        term.loadAddon(webLinksAddon);

        const unicode11Addon = new Unicode11Addon();
        term.loadAddon(unicode11Addon);
        term.unicode.activeVersion = "11";

        const searchAddon = new SearchAddon();
        term.loadAddon(searchAddon);
        searchAddonRef.current = searchAddon;

        term.open(container);

        // Load canvas renderer for better performance (after open)
        try {
            const canvasAddon = new CanvasAddon();
            term.loadAddon(canvasAddon);
        } catch (e) {
            console.warn("Canvas addon failed to load, using default renderer:", e);
        }

        term.focus();

        xtermRef.current = term;
        fitAddonRef.current = fitAddon;

        term.writeln("\x1b[1;34m━━━ Infonex Interactive Terminal ━━━\x1b[0m");
        term.writeln(`\x1b[2mProject: ${project.name} • Sandbox: ${project.sandboxId.substring(0, 8)}...\x1b[0m`);
        term.writeln("\x1b[2mFull PTY: cd, nano, vim, top, htop, tmux, and all interactive programs are supported.\x1b[0m");
        term.writeln("\x1b[2mShortcuts: Ctrl+Shift+C (copy) • Ctrl+Shift+V (paste) • Ctrl+Shift+F (search)\x1b[0m");
        term.writeln("");
        term.writeln("\x1b[33mConnecting to shell...\x1b[0m");

        // Forward keyboard input to PTY
        const inputDisposable = term.onData((data) => {
            sendTerminalInput(data);
        });

        // Forward binary data (mouse events, etc.) to PTY
        const binaryDisposable = term.onBinary((data) => {
            const socket = wsRef.current;
            if (!socket || socket.readyState !== WebSocket.OPEN) return;
            socket.send(JSON.stringify({ type: "input", data }));
        });

        // Custom key handler for copy/paste/search shortcuts
        term.attachCustomKeyEventHandler((event) => {
            const key = event.key.toLowerCase();
            if (event.type === "keydown" && event.ctrlKey && event.shiftKey) {
                if (key === "c") {
                    void copySelection();
                    return false;
                }
                if (key === "v") {
                    void pasteFromClipboard();
                    return false;
                }
                if (key === "f") {
                    toggleSearch();
                    return false;
                }
            }
            return true;
        });

        const openSocket = async () => {
            if (disposedRef.current) return;

            try {
                setStatus("connecting");
                setStatusMessage("Authenticating terminal session...");
                fitAddon.fit();

                const token = await getAuthToken();
                if (!token) throw new Error("Not authenticated");
                if (disposedRef.current) return;

                const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
                const wsUrl = new URL(`${protocol}//${window.location.host}/api/sandbox/${projectId}/terminal`);
                wsUrl.searchParams.set("token", token);
                wsUrl.searchParams.set("cols", String(term.cols || 80));
                wsUrl.searchParams.set("rows", String(term.rows || 24));

                const socket = new WebSocket(wsUrl.toString());
                socket.binaryType = "arraybuffer";
                wsRef.current = socket;

                socket.onopen = () => {
                    setStatus("connecting");
                    setStatusMessage("Starting shell...");
                    reconnectAttemptsRef.current = 0;
                    scheduleFit();
                };

                socket.onmessage = async (event) => {
                    if (disposedRef.current) return;

                    if (typeof event.data === "string") {
                        try {
                            const message = JSON.parse(event.data);
                            if (message.type === "ready") {
                                setStatus("connected");
                                setStatusMessage("Interactive shell connected");
                                scheduleFit();
                            } else if (message.type === "status") {
                                setStatusMessage(message.message || "Starting shell...");
                            } else if (message.type === "error") {
                                setStatus("error");
                                setStatusMessage(message.message || "Terminal error");
                                term.writeln(`\r\n\x1b[31m${message.message || "Terminal error"}\x1b[0m`);
                            } else if (message.type === "exit") {
                                setStatus("disconnected");
                                setStatusMessage(message.message || "Terminal session ended");
                                term.writeln(`\r\n\x1b[33m${message.message || "Terminal session ended"}\x1b[0m`);
                            }
                        } catch {
                            term.write(event.data);
                        }
                        return;
                    }

                    if (event.data instanceof ArrayBuffer) {
                        term.write(new Uint8Array(event.data));
                    } else if (event.data instanceof Blob) {
                        term.write(new Uint8Array(await event.data.arrayBuffer()));
                    }
                };

                socket.onerror = () => {
                    if (disposedRef.current) return;
                    setStatus("error");
                    setStatusMessage("Terminal connection error");
                };

                socket.onclose = (event) => {
                    if (disposedRef.current) return;

                    if (event.wasClean) {
                        setStatus("disconnected");
                        setStatusMessage(event.reason || "Terminal disconnected");
                        return;
                    }

                    // Auto-reconnect on unexpected disconnects
                    setStatus("error");
                    if (reconnectAttemptsRef.current < MAX_RECONNECT_ATTEMPTS) {
                        reconnectAttemptsRef.current++;
                        const delay = RECONNECT_BASE_DELAY_MS * Math.pow(2, reconnectAttemptsRef.current - 1);
                        const attempt = reconnectAttemptsRef.current;
                        setStatusMessage(`Reconnecting (${attempt}/${MAX_RECONNECT_ATTEMPTS})...`);
                        term.writeln(`\r\n\x1b[33mConnection lost. Reconnecting in ${Math.round(delay / 1000)}s (attempt ${attempt}/${MAX_RECONNECT_ATTEMPTS})...\x1b[0m`);
                        reconnectTimerRef.current = window.setTimeout(() => {
                            if (!disposedRef.current) void openSocket();
                        }, delay);
                    } else {
                        setStatusMessage("Terminal disconnected — click Restart");
                        term.writeln("\r\n\x1b[31mTerminal disconnected. Click 'Restart session' to reconnect.\x1b[0m");
                    }
                };
            } catch (error) {
                if (disposedRef.current) return;
                setStatus("error");
                const message = error instanceof Error ? error.message : "Unable to connect terminal";
                setStatusMessage(message);
                term.writeln(`\x1b[31m${message}\x1b[0m`);
            }
        };

        const resizeObserver = new ResizeObserver(scheduleFit);
        resizeObserver.observe(container);
        window.addEventListener("resize", scheduleFit);
        window.setTimeout(scheduleFit, 100);
        void openSocket();

        return () => {
            disposedRef.current = true;
            inputDisposable.dispose();
            binaryDisposable.dispose();
            resizeObserver.disconnect();
            window.removeEventListener("resize", scheduleFit);
            if (resizeTimerRef.current) {
                window.clearTimeout(resizeTimerRef.current);
                resizeTimerRef.current = null;
            }
            if (reconnectTimerRef.current) {
                window.clearTimeout(reconnectTimerRef.current);
                reconnectTimerRef.current = null;
            }
            const socket = wsRef.current;
            if (socket) {
                try {
                    if (socket.readyState === WebSocket.OPEN) {
                        socket.send(JSON.stringify({ type: "kill" }));
                    }
                    socket.close(1000, "Terminal page closed");
                } catch {
                    // Ignore close errors.
                }
            }
            wsRef.current = null;
            xtermRef.current = null;
            fitAddonRef.current = null;
            searchAddonRef.current = null;
            term.dispose();
        };
    }, [projectId, project?.sandboxId, project?.name, sessionVersion, sendTerminalInput, scheduleFit, toggleSearch]);

    if (!projectId || projectLoading) {
        return (
            <div className="flex items-center justify-center h-full">
                <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            </div>
        );
    }

    if (!project?.sandboxId) {
        return (
            <div className="flex flex-col items-center justify-center h-full p-4">
                <div className="flex items-center justify-center w-16 h-16 rounded-full bg-muted/50 mb-4">
                    <TerminalIcon className="h-8 w-8 text-muted-foreground" />
                </div>
                <h2 className="text-xl font-display font-semibold mb-2">No Sandbox Available</h2>
                <p className="text-sm text-muted-foreground text-center max-w-md">
                    Start chatting with the AI to create files and initialize the sandbox.
                </p>
            </div>
        );
    }

    const statusColor = status === "connected"
        ? "text-emerald-500"
        : status === "connecting"
            ? "text-amber-500"
            : "text-red-500";

    return (
        <div className="flex flex-col h-full bg-background dark:bg-background">
            <div className="border-b border-border dark:border-border p-3 md:p-4">
                <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                    <div className="flex items-center gap-2 min-w-0">
                        <TerminalIcon className="h-4 w-4 md:h-5 md:w-5 text-muted-foreground shrink-0" />
                        <h1 className="text-base md:text-lg font-semibold">Terminal</h1>
                        <span className="text-xs text-muted-foreground truncate">
                            {project.sandboxId.substring(0, 8)}...
                        </span>
                        <span className={`inline-flex items-center gap-1 text-xs ${statusColor}`}>
                            {status === "connected" ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
                            {statusMessage}
                        </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                        <button
                            type="button"
                            onClick={copySelection}
                            className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs hover:bg-muted"
                            title="Copy selected text (Ctrl+Shift+C)"
                        >
                            <Clipboard className="h-3.5 w-3.5" /> Copy
                        </button>
                        <button
                            type="button"
                            onClick={pasteFromClipboard}
                            className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs hover:bg-muted"
                            title="Paste from clipboard (Ctrl+Shift+V)"
                        >
                            <ClipboardPaste className="h-3.5 w-3.5" /> Paste
                        </button>
                        <button
                            type="button"
                            onClick={toggleSearch}
                            className={`inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs hover:bg-muted ${showSearch ? "bg-muted" : ""}`}
                            title="Search terminal (Ctrl+Shift+F)"
                        >
                            <Search className="h-3.5 w-3.5" /> Search
                        </button>
                        <button
                            type="button"
                            onClick={clearTerminal}
                            className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs hover:bg-muted"
                            title="Clear terminal screen"
                        >
                            <Trash2 className="h-3.5 w-3.5" /> Clear
                        </button>
                        <button
                            type="button"
                            onClick={() => changeFontSize(-1)}
                            className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs hover:bg-muted"
                            title="Decrease font size"
                        >
                            <ZoomOut className="h-3.5 w-3.5" />
                        </button>
                        <button
                            type="button"
                            onClick={() => changeFontSize(1)}
                            className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs hover:bg-muted"
                            title="Increase font size"
                        >
                            <ZoomIn className="h-3.5 w-3.5" />
                        </button>
                        <button
                            type="button"
                            onClick={restartSession}
                            className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs hover:bg-muted"
                            title="Restart interactive shell session"
                        >
                            <RefreshCw className="h-3.5 w-3.5" /> Restart session
                        </button>
                    </div>
                </div>
            </div>

            {/* Search bar */}
            {showSearch && (
                <div className="border-b border-border px-3 py-2 flex items-center gap-2 bg-muted/30">
                    <Search className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                    <input
                        ref={searchInputRef}
                        type="text"
                        value={searchQuery}
                        onChange={(e) => handleSearchInput(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === "Enter") {
                                e.shiftKey ? searchPrev() : searchNext();
                            }
                            if (e.key === "Escape") {
                                toggleSearch();
                            }
                        }}
                        placeholder="Search terminal output..."
                        className="flex-1 text-xs bg-transparent outline-none placeholder:text-muted-foreground/60"
                    />
                    <span className="text-[10px] text-muted-foreground shrink-0">
                        Enter/Shift+Enter
                    </span>
                    <button
                        type="button"
                        onClick={toggleSearch}
                        className="rounded p-0.5 hover:bg-muted"
                        title="Close search (Esc)"
                    >
                        <X className="h-3.5 w-3.5" />
                    </button>
                </div>
            )}

            <div className="flex-1 overflow-hidden p-2 pb-20 md:p-4 md:pb-4" style={{ maxWidth: "100vw" }}>
                <div
                    ref={terminalRef}
                    className="h-full w-full rounded-lg border border-border dark:border-border overflow-hidden"
                    style={{
                        backgroundColor: "#050505",
                        maxWidth: "100%",
                        width: "100%",
                    }}
                    onClick={() => xtermRef.current?.focus()}
                />
            </div>
        </div>
    );
}