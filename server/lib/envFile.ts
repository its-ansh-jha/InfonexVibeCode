// Minimal .env parser/serializer that preserves comments, blank lines,
// and quoting style for keys it does NOT touch. When merging, existing
// keys are updated in place; new keys are appended to the end.

type EnvLine =
  | { kind: "kv"; key: string; raw: string }
  | { kind: "other"; raw: string };

function escapeValue(v: string): string {
  if (/[\s"#'$`\\]/.test(v) || v === "") {
    return `"${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  }
  return v;
}

function parseLines(content: string): EnvLine[] {
  const out: EnvLine[] = [];
  for (const raw of content.split(/\r?\n/)) {
    const m = raw.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/);
    if (m) out.push({ kind: "kv", key: m[1], raw });
    else out.push({ kind: "other", raw });
  }
  return out;
}

export function parseEnv(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const raw of content.split(/\r?\n/)) {
    const m = raw.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let v = m[2];
    if (
      (v.startsWith('"') && v.endsWith('"')) ||
      (v.startsWith("'") && v.endsWith("'"))
    ) {
      v = v.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    }
    result[m[1]] = v;
  }
  return result;
}

/**
 * Merge `updates` into existing .env content. Existing keys are replaced
 * in-place (preserving line position and surrounding comments). New keys
 * are appended at the end. Other lines are left untouched. Never deletes
 * any existing key.
 */
export function mergeEnv(
  existing: string,
  updates: Record<string, string>,
): string {
  const lines = parseLines(existing || "");
  const seen = new Set<string>();
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.kind === "kv" && Object.prototype.hasOwnProperty.call(updates, l.key)) {
      lines[i] = {
        kind: "kv",
        key: l.key,
        raw: `${l.key}=${escapeValue(updates[l.key])}`,
      };
      seen.add(l.key);
    }
  }
  const appended: string[] = [];
  for (const k of Object.keys(updates)) {
    if (!seen.has(k)) appended.push(`${k}=${escapeValue(updates[k])}`);
  }
  let body = lines.map((l) => l.raw).join("\n");
  if (appended.length) {
    if (body.length && !body.endsWith("\n")) body += "\n";
    body += appended.join("\n") + "\n";
  }
  return body;
}

/**
 * Remove a single key from .env content, preserving all other lines,
 * comments, and blank lines. Returns { content, removed } where `removed`
 * indicates whether the key was present.
 */
export function removeEnvKey(
  existing: string,
  key: string,
): { content: string; removed: boolean } {
  const lines = parseLines(existing || "");
  let removed = false;
  const kept = lines.filter((l) => {
    if (l.kind === "kv" && l.key === key) {
      removed = true;
      return false;
    }
    return true;
  });
  return { content: kept.map((l) => l.raw).join("\n"), removed };
}
