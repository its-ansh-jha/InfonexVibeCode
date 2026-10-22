import { useEffect, useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Message } from "@shared/schema";

// ---------------------------------------------------------------
// Local "agent is sending" signal
//
// The polled `isStreaming` flag on the last message has up to
// 1.5s of latency before navigation can react. To block tabs the
// instant the user hits Send, ChatPage flips a per-project flag
// here synchronously, and we OR it with the polled state.
// ---------------------------------------------------------------
const localBusy = new Map<string, boolean>();
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

export function setLocalAgentBusy(projectId: string, busy: boolean) {
  if (busy) localBusy.set(projectId, true);
  else localBusy.delete(projectId);
  emit();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function getLocalBusy(projectId: string | null | undefined): boolean {
  if (!projectId) return false;
  return localBusy.get(projectId) === true;
}

/**
 * Returns true when the project's last assistant message is still
 * being streamed by the backend, OR the user just hit Send and the
 * stream is initializing locally. Other UI surfaces (mobile nav,
 * sidebar) use this to block tab navigation while the agent works.
 */
export function useAgentBusy(projectId: string | null | undefined): boolean {
  const local = useSyncExternalStore(
    subscribe,
    () => getLocalBusy(projectId),
    () => false,
  );

  const { data } = useQuery<Message[]>({
    queryKey: ["/api/messages", projectId],
    enabled: !!projectId,
    refetchInterval: (query) => {
      const msgs = query.state.data as Message[] | undefined;
      const last = msgs?.[msgs.length - 1];
      return last && (last as any).isStreaming ? 1500 : false;
    },
  });
  const last = data?.[data.length - 1];
  const backend =
    !!last && last.role === "assistant" && (last as any).isStreaming === true;

  return local || backend;
}
