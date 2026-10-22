import { Agent as UndiciAgent } from "undici";

interface Message {
  role: "user" | "assistant" | "system";
  content: string | any[];
  attachments?: any;
}

interface ProviderTool {
  name: string;
  description: string;
  input_schema: Record<string, any>;
}

export type ChatStreamEvent = {
  type: "text" | "thinking" | "action" | "tool_call";
  content?: string;
  data?: any;
};

export interface OpenAIResponsesParams {
  messages: Message[];
  systemPrompt?: string;
  reasoningEffort: string;
  model?: string;
  maxTokens: number;
  tools?: ProviderTool[];
  parseActions: (buffer: string, isFinal?: boolean) => { actions: any[]; remaining: string };
}

const _rawBaseUrl = (process.env.OPENAI_BASE_URL || "https://api.freemodel.dev").replace(/\/+$/, "");
const OPENAI_RESPONSES_URL = _rawBaseUrl.endsWith("/responses")
  ? _rawBaseUrl
  : `${_rawBaseUrl}/v1/responses`;
// API key pool: OPENAI_API_KEYS (comma-separated) with OPENAI_API_KEY as
// single-key fallback. On any API error we silently rotate to the next key
// and retry — the rotation index is module-level so subsequent requests keep
// starting on the most recently working key.
const OPENAI_API_KEYS = (process.env.OPENAI_API_KEYS || process.env.OPENAI_API_KEY || "")
  .split(",")
  .map((k) => k.trim())
  .filter(Boolean);
const OPENAI_MODEL = process.env.OPENAI_MODEL || "gpt-5.6-terra";

// Each agent mode maps to a GPT-5.6 variant. Env-overridable so models can be
// swapped without a redeploy; OPENAI_MODEL is the ultimate fallback.
const MODE_MODELS: Record<string, string> = {
  lite: process.env.OPENAI_MODEL_LITE || "gpt-5.6-luna",
  economy: process.env.OPENAI_MODEL_ECONOMY || "gpt-5.6-terra",
  power: process.env.OPENAI_MODEL_POWER || "gpt-5.6-sol",
};

export function resolveOpenAIModel(mode?: string): string {
  return (mode && MODE_MODELS[mode]) || OPENAI_MODEL;
}

let openaiKeyIndex = 0;
const currentOpenAIKey = () =>
  OPENAI_API_KEYS.length > 0 ? OPENAI_API_KEYS[openaiKeyIndex % OPENAI_API_KEYS.length] : "";
const rotateOpenAIKey = () => {
  if (OPENAI_API_KEYS.length > 1) {
    openaiKeyIndex = (openaiKeyIndex + 1) % OPENAI_API_KEYS.length;
  }
};

const FETCH_DISPATCHER = new UndiciAgent({
  bodyTimeout: 0,
  headersTimeout: 2 * 60 * 1000,
});

// Give every key in the pool at least one shot per request.
const MAX_STREAM_ATTEMPTS = Math.max(5, OPENAI_API_KEYS.length + 1);
const RETRY_BASE_DELAY_MS = 750;
const RETRY_MAX_DELAY_MS = 8000;

function isRetryableStreamError(error: any): boolean {
  const status = error?.status;
  if (typeof status === "number") {
    if (status >= 500) return true;
    if (status === 408 || status === 425 || status === 429) return true;
    return false;
  }
  const code = error?.code || error?.cause?.code;
  const message = String(error?.message || "");
  if (
    code === "UND_ERR_SOCKET" ||
    code === "UND_ERR_CONNECT_TIMEOUT" ||
    code === "UND_ERR_HEADERS_TIMEOUT" ||
    code === "UND_ERR_BODY_TIMEOUT" ||
    code === "ECONNRESET" ||
    code === "ECONNREFUSED" ||
    code === "ETIMEDOUT" ||
    code === "EPIPE" ||
    code === "EAI_AGAIN"
  ) return true;
  if (/terminated|socket hang up|other side closed|network|fetch failed/i.test(message)) return true;
  return false;
}

function parseToolArguments(rawArguments: string): Record<string, any> {
  if (!rawArguments.trim()) return {};
  try {
    return JSON.parse(rawArguments);
  } catch (error) {
    console.error("Failed to parse OpenAI tool arguments:", error);
    console.error(`Raw arguments (first 300): ${rawArguments.substring(0, 300)}`);
    return {};
  }
}

function attachmentPartsFor(msg: Message): any[] {
  const parts: any[] = [];
  if (!msg.attachments || !Array.isArray(msg.attachments) || msg.attachments.length === 0) {
    return parts;
  }

  for (const attachment of msg.attachments) {
    const value = typeof attachment === "string" ? attachment : attachment?.url;
    if (!value || typeof value !== "string") continue;

    if (value.startsWith("data:image/")) {
      parts.push({ type: "input_image", image_url: value });
      continue;
    }

    if (value.startsWith("data:")) {
      const filename = typeof attachment === "object" && attachment?.filename ? attachment.filename : "file";
      parts.push({ type: "input_text", text: `[Attached file: ${filename}]` });
      continue;
    }

    if (value.startsWith("http://") || value.startsWith("https://")) {
      parts.push({ type: "input_image", image_url: value });
    }
  }

  return parts;
}

function imageBlockToOpenAI(block: any): any | null {
  const source = block?.source;
  if (!source || typeof source !== "object") return null;
  if (source.type === "base64" && source.media_type && source.data) {
    return { type: "input_image", image_url: `data:${source.media_type};base64,${source.data}` };
  }
  if (source.type === "url" && source.url) {
    return { type: "input_image", image_url: source.url };
  }
  return null;
}

function convertMessagesForOpenAI(messages: Message[]): any[] {
  const input: any[] = [];

  for (const msg of messages.filter((m) => m.role !== "system")) {
    const role = msg.role === "assistant" ? "assistant" : "user";
    const textPartType = role === "assistant" ? "output_text" : "input_text";

    if (Array.isArray(msg.content)) {
      let pending: any[] = [];
      const flush = () => {
        if (pending.length > 0) {
          input.push({ role, content: pending });
          pending = [];
        }
      };

      for (const block of msg.content) {
        if (!block || typeof block !== "object") continue;
        if (block.type === "text" && typeof block.text === "string") {
          if (block.text) pending.push({ type: textPartType, text: block.text });
        } else if (block.type === "tool_use") {
          flush();
          input.push({
            type: "function_call",
            call_id: block.id,
            name: block.name,
            arguments: JSON.stringify(block.input || {}),
          });
        } else if (block.type === "tool_result") {
          flush();
          input.push({
            type: "function_call_output",
            call_id: block.tool_use_id,
            output: typeof block.content === "string" ? block.content : JSON.stringify(block.content ?? ""),
          });
        } else if (block.type === "image" && role === "user") {
          const imagePart = imageBlockToOpenAI(block);
          if (imagePart) pending.push(imagePart);
        }
      }

      flush();
      continue;
    }

    const text = typeof msg.content === "string" ? msg.content : "";
    const parts: any[] = role === "user" ? attachmentPartsFor(msg) : [];
    if (text) parts.push({ type: textPartType, text });
    if (parts.length > 0) {
      input.push({ role, content: parts });
    }
  }

  return input;
}

function convertToolsForOpenAI(tools: ProviderTool[]): any[] {
  return tools.map((tool) => ({
    type: "function",
    name: tool.name,
    description: tool.description,
    parameters: tool.input_schema,
  }));
}

export async function* openaiResponsesStream(
  params: OpenAIResponsesParams
): AsyncGenerator<ChatStreamEvent, void, unknown> {
  const requestBody: Record<string, any> = {
    model: params.model || OPENAI_MODEL,
    input: convertMessagesForOpenAI(params.messages),
    max_output_tokens: Number.isFinite(params.maxTokens) && params.maxTokens > 0 ? params.maxTokens : 2000,
    reasoning: { effort: params.reasoningEffort },
    store: false,
    stream: true,
    ...(params.systemPrompt ? { instructions: params.systemPrompt } : {}),
    ...(params.tools && params.tools.length > 0
      ? { tools: convertToolsForOpenAI(params.tools), tool_choice: "auto" }
      : {}),
  };

  let attempt = 0;
  let lastError: any = null;

  while (attempt < MAX_STREAM_ATTEMPTS) {
    attempt++;
    let hasEmitted = false;

    try {
      const response = await fetch(OPENAI_RESPONSES_URL, {
        method: "POST",
        headers: {
          "authorization": `Bearer ${currentOpenAIKey()}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(requestBody),
        dispatcher: FETCH_DISPATCHER,
      } as RequestInit & { dispatcher: UndiciAgent });

      if (!response.ok) {
        const errorBody = await response.text().catch(() => "");
        const err: any = new Error(`OpenAI request failed (${response.status}): ${errorBody || response.statusText}`);
        err.status = response.status;
        throw err;
      }

      let buffer = "";

      const emitGeneratedText = function* (textContent: string) {
        buffer += textContent;

        const actionMatches = params.parseActions(buffer);
        for (const action of actionMatches.actions) {
          hasEmitted = true;
          yield { type: "action" as const, data: action };
        }
        buffer = actionMatches.remaining;

        hasEmitted = true;
        yield { type: "text" as const, content: textContent };
      };

      const emitFunctionCall = function* (item: any, fallbackArgs: string) {
        if (!item?.name) return;
        hasEmitted = true;
        yield {
          type: "tool_call" as const,
          data: {
            name: item.name,
            arguments: parseToolArguments(
              typeof item.arguments === "string" && item.arguments ? item.arguments : fallbackArgs
            ),
            id: item.call_id || item.id,
          },
        };
      };

      const contentType = response.headers.get("content-type") || "";
      if (!contentType.includes("text/event-stream")) {
        const json = await response.json();
        if (json?.error) {
          throw new Error(`OpenAI response error: ${json.error.message || JSON.stringify(json.error)}`);
        }
        const outputItems: any[] = Array.isArray(json?.output) ? json.output : [];
        for (const item of outputItems) {
          if (!item || typeof item !== "object") continue;
          if (item.type === "message" && Array.isArray(item.content)) {
            for (const part of item.content) {
              if (part?.type === "output_text" && typeof part.text === "string" && part.text) {
                yield* emitGeneratedText(part.text);
              }
            }
          } else if (item.type === "reasoning" && Array.isArray(item.summary)) {
            for (const part of item.summary) {
              if (typeof part?.text === "string" && part.text) {
                hasEmitted = true;
                yield { type: "thinking" as const, content: part.text };
              }
            }
          } else if (item.type === "function_call") {
            yield* emitFunctionCall(item, "");
          }
        }
      } else {
        const reader = response.body?.getReader();
        if (!reader) throw new Error("OpenAI stream response body is empty.");

        const decoder = new TextDecoder();
        let sseBuffer = "";
        const argsByIndex = new Map<number, string>();

        const processPayload = function* (payload: string) {
          if (!payload) return;
          let parsed: any;
          try {
            parsed = JSON.parse(payload);
          } catch (error) {
            console.warn("Skipping malformed OpenAI stream payload:", payload.substring(0, 200));
            return;
          }

          const eventType = parsed?.type;

          if (eventType === "response.output_text.delta") {
            if (typeof parsed.delta === "string" && parsed.delta) {
              yield* emitGeneratedText(parsed.delta);
            }
          } else if (
            eventType === "response.reasoning_summary_text.delta" ||
            eventType === "response.reasoning_text.delta"
          ) {
            if (typeof parsed.delta === "string" && parsed.delta) {
              hasEmitted = true;
              yield { type: "thinking" as const, content: parsed.delta };
            }
          } else if (eventType === "response.function_call_arguments.delta") {
            const index = parsed.output_index ?? -1;
            if (typeof parsed.delta === "string") {
              argsByIndex.set(index, (argsByIndex.get(index) || "") + parsed.delta);
            }
          } else if (eventType === "response.output_item.done") {
            const item = parsed.item;
            if (item?.type === "function_call") {
              const index = parsed.output_index ?? -1;
              yield* emitFunctionCall(item, argsByIndex.get(index) || "");
            }
          } else if (eventType === "response.failed" || eventType === "response.incomplete") {
            const err = parsed.response?.error || parsed.response?.incomplete_details || {};
            const reason = err.message || err.reason || JSON.stringify(err);
            if (eventType === "response.failed") {
              throw new Error(`OpenAI stream failed: ${reason}`);
            }
            console.warn(`OpenAI response incomplete: ${reason}`);
          } else if (eventType === "error") {
            throw new Error(`OpenAI stream error: ${parsed.message || JSON.stringify(parsed)}`);
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          sseBuffer += decoder.decode(value, { stream: true });

          const events = sseBuffer.split("\n\n");
          sseBuffer = events.pop() || "";

          for (const rawEvent of events) {
            const payloadLines = rawEvent
              .split("\n")
              .filter((line) => line.startsWith("data:"))
              .map((line) => line.slice(5).trim());
            for (const payload of payloadLines) {
              if (!payload || payload === "[DONE]") continue;
              yield* processPayload(payload);
            }
          }
        }

        if (sseBuffer.trim()) {
          const payloadLines = sseBuffer
            .split("\n")
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trim());
          for (const payload of payloadLines) {
            if (!payload || payload === "[DONE]") continue;
            yield* processPayload(payload);
          }
        }
      }

      if (buffer.trim()) {
        const finalActions = params.parseActions(buffer, true);
        for (const action of finalActions.actions) {
          yield { type: "action", data: action };
        }
      }

      return;
    } catch (error: any) {
      lastError = error;
      // Any API error: silently switch to the next key in the pool so the
      // retry (and all future requests) go out on a different key.
      const hasKeyPool = OPENAI_API_KEYS.length > 1;
      rotateOpenAIKey();
      const retryable =
        !hasEmitted && attempt < MAX_STREAM_ATTEMPTS && (hasKeyPool || isRetryableStreamError(error));
      console.error(
        `OpenAI streaming error (attempt ${attempt}/${MAX_STREAM_ATTEMPTS}${retryable ? `, retrying${hasKeyPool ? " with next API key" : ""}` : ", giving up"}):`,
        error?.message || error,
      );

      if (!retryable) throw error;

      const delay = Math.min(RETRY_BASE_DELAY_MS * Math.pow(2, attempt - 1), RETRY_MAX_DELAY_MS);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }

  throw lastError || new Error("OpenAI request failed after retries.");
}
