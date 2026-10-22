import { useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { KeyRound, ShieldCheck } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";

export interface SecretsRequest {
  requestId: string;
  projectId: string;
  reason?: string;
  keys: Array<{ name: string; description?: string; alreadySet?: boolean }>;
  createdAt?: number;
  expiresAt?: number;
  resolved?: boolean;
}

export function SecretsRequestCard({
  request,
  onResolved,
}: {
  request: SecretsRequest;
  onResolved: () => void;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const { toast } = useToast();

  if (request.resolved) {
    return (
      <Card className="p-3 border-green-500/40 bg-green-500/5" data-testid={`card-secrets-resolved-${request.requestId}`}>
        <div className="flex items-center gap-2 text-sm text-green-600 dark:text-green-400">
          <ShieldCheck className="h-4 w-4" />
          Secrets saved to .env
        </div>
      </Card>
    );
  }

  const submit = async (cancelled = false) => {
    setSubmitting(true);
    try {
      await apiRequest("POST", `/api/projects/${request.projectId}/secrets-response`, {
        requestId: request.requestId,
        cancelled,
        values: cancelled ? {} : values,
      });
      onResolved();
      if (!cancelled) {
        toast({ title: "Secrets saved", description: "Added to .env without removing existing keys." });
      }
    } catch (e: any) {
      const message = e.message || "";
      if (message.includes("already_resolved")) {
        onResolved();
        return;
      }
      toast({
        title: message.includes("expired") ? "Secret request expired" : "Could not save secrets",
        description: message.includes("expired")
          ? "Ask the agent to request the secret again."
          : message,
        variant: "destructive",
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card className="p-4 border-amber-500/40 bg-amber-500/5 space-y-3" data-testid={`card-secrets-request-${request.requestId}`}>
      <div className="flex items-start gap-2">
        <KeyRound className="h-4 w-4 mt-0.5 text-amber-600 dark:text-amber-400" />
        <div className="flex-1">
          <div className="font-medium text-sm">The agent needs some secrets</div>
          {request.reason && (
            <div className="text-xs text-muted-foreground mt-0.5">{request.reason}</div>
          )}
          <div className="text-xs text-muted-foreground mt-1">
            Existing values in <code>.env</code> will <b>not</b> be removed.
          </div>
        </div>
      </div>
      <div className="space-y-2">
        {request.keys.map((k) => (
          <div key={k.name} className="space-y-1">
            <Label htmlFor={`secret-${request.requestId}-${k.name}`} className="text-xs flex items-center gap-2">
              <span className="font-mono">{k.name}</span>
              {k.alreadySet && (
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                  already set — leave blank to keep
                </span>
              )}
            </Label>
            {k.description && (
              <div className="text-[11px] text-muted-foreground">{k.description}</div>
            )}
            <Input
              id={`secret-${request.requestId}-${k.name}`}
              type="password"
              placeholder={k.alreadySet ? "•••••••• (keep existing)" : "Paste value"}
              value={values[k.name] || ""}
              onChange={(e) => setValues((v) => ({ ...v, [k.name]: e.target.value }))}
              data-testid={`input-secret-${k.name}`}
              disabled={submitting}
            />
          </div>
        ))}
      </div>
      <div className="flex gap-2 justify-end">
        <Button
          size="sm"
          variant="ghost"
          onClick={() => submit(true)}
          disabled={submitting}
          data-testid={`button-skip-secrets-${request.requestId}`}
        >
          Skip
        </Button>
        <Button
          size="sm"
          onClick={() => submit(false)}
          disabled={submitting}
          data-testid={`button-save-secrets-${request.requestId}`}
        >
          {submitting ? "Saving…" : "Save to .env"}
        </Button>
      </div>
    </Card>
  );
}
