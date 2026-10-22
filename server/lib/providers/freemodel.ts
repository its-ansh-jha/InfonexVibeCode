// FreeModel provider: Anthropic Messages API served from cc.freemodel.dev.
// The streaming implementation lives in bedrock.ts (anthropicChatStream) —
// this module only supplies endpoint config, model routing, and the key pool.

const _rawBaseUrl = (process.env.FREEMODEL_BASE_URL || "https://cc.freemodel.dev").replace(/\/+$/, "");
export const FREEMODEL_MESSAGES_URL = _rawBaseUrl.endsWith("/messages")
  ? _rawBaseUrl
  : `${_rawBaseUrl}/v1/messages`;

// Same key pool system as the OpenAI provider. freemodel.dev accepts the same
// keys on both api.freemodel.dev and cc.freemodel.dev, so FREEMODEL_API_KEY(S)
// falls back to OPENAI_API_KEYS / OPENAI_API_KEY. On any API error we rotate
// to the next key and retry; the index is module-level so subsequent requests
// keep starting on the most recently working key.
const FREEMODEL_API_KEYS = (
  process.env.FREEMODEL_API_KEYS ||
  process.env.FREEMODEL_API_KEY ||
  process.env.OPENAI_API_KEYS ||
  process.env.OPENAI_API_KEY ||
  ""
)
  .split(",")
  .map((k) => k.trim())
  .filter(Boolean);

let freeModelKeyIndex = 0;
export const currentFreeModelKey = () =>
  FREEMODEL_API_KEYS.length > 0 ? FREEMODEL_API_KEYS[freeModelKeyIndex % FREEMODEL_API_KEYS.length] : "";
export const rotateFreeModelKey = () => {
  if (FREEMODEL_API_KEYS.length > 1) {
    freeModelKeyIndex = (freeModelKeyIndex + 1) % FREEMODEL_API_KEYS.length;
  }
};
export const freeModelKeyPoolSize = () => FREEMODEL_API_KEYS.length;

const FREEMODEL_MODELS: Record<string, string> = {
  lite: "claude-haiku-4-5-20251001",
  economy: "claude-opus-4-8",
  power: "claude-opus-4-8",
};
// claude-fable-5 is reserved for Power mode + Ultra Reasoning only, and always
// runs with maximum thinking.
const FREEMODEL_ULTRA_MODEL = "claude-fable-5";

export function resolveFreeModelModel(mode: string, effortLevel?: string): string {
  if (mode === "power" && effortLevel === "max") return FREEMODEL_ULTRA_MODEL;
  return FREEMODEL_MODELS[mode] || FREEMODEL_MODELS.economy;
}

export type FreeModelThinking = "minimal" | "high" | "max";

export function resolveFreeModelThinking(mode: string, _effortLevel?: string): FreeModelThinking {
  if (mode === "lite") return "minimal";
  if (mode === "power") return "max";
  return "high";
}

// cc.freemodel.dev rejects thinking.type "enabled" for these models and
// requires adaptive thinking driven by output_config.effort instead
// (verified against the live endpoint). Lite mode omits both for default
// minimal thinking.
export function freeModelThinkingParams(mode: string, effortLevel?: string): Record<string, any> {
  const level = resolveFreeModelThinking(mode, effortLevel);
  if (level === "minimal") return {};
  return {
    thinking: { type: "adaptive" },
    output_config: { effort: level },
  };
}
