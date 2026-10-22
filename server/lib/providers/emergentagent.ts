// EmergentAgent provider: Anthropic Messages API proxy at integrations.emergentagent.com.
// Streaming lives in bedrock.ts (anthropicChatStream); this module supplies
// endpoint config, model routing, and the API key.

const _rawBaseUrl = (
  process.env.EMERGENTAGENT_BASE_URL || "https://integrations.emergentagent.com/llm"
).replace(/\/+$/, "");

export const EMERGENTAGENT_MESSAGES_URL = _rawBaseUrl.endsWith("/messages")
  ? _rawBaseUrl
  : `${_rawBaseUrl}/v1/messages`;

const EMERGENTAGENT_API_KEY = (
  process.env.EMERGENTAGENT_API_KEY ||
  process.env.ANTHROPIC_API_KEY ||
  process.env.AI_MODEL_API_KEY ||
  ""
).trim();

export const currentEmergentAgentKey = () => EMERGENTAGENT_API_KEY;

const EMERGENTAGENT_MODELS: Record<string, string> = {
  lite: "gpt-4o-mini",
  economy: "claude-sonnet-4-20250514",
  power: "gpt-4o",
};

export function resolveEmergentAgentModel(mode: string, _effortLevel?: string): string {
  return EMERGENTAGENT_MODELS[mode] || EMERGENTAGENT_MODELS.economy;
}

// Same adaptive thinking format as freemodel (verified compatible with Anthropic Messages API).
export function emergentAgentThinkingParams(mode: string, _effortLevel?: string): Record<string, any> {
  if (mode === "lite") return {};
  const effort = mode === "power" ? "max" : "medium";
  return {
    thinking: { type: "adaptive" },
    output_config: { effort },
  };
}
