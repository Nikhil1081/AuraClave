import { env } from "../config/env.js";
import { ApiError } from "../utils/apiError.js";
import { logger } from "../config/logger.js";

const UNAVAILABLE = "AI features are not configured on this server. Set GROQ_API_KEY to enable them.";
const ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";
const TRANSCRIPTION_ENDPOINT = "https://api.groq.com/openai/v1/audio/transcriptions";
const MODELS_ENDPOINT = "https://api.groq.com/openai/v1/models";

export function isGroqConfigured(): boolean {
  return env.groq.configured;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

interface CompletionOptions {
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  model?: string;
  /** Ask Groq for a JSON object instead of prose. */
  json?: boolean;
}

export interface CompletionResult {
  content: string;
  model: string;
  usage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number };
}

/** Cached model list, so a hardcoded name is never the reason AI breaks. */
let availableModels: { ids: string[]; fetchedAt: number } | null = null;
const MODEL_CACHE_MS = 30 * 60_000;

export async function listAvailableModels(): Promise<string[]> {
  if (!env.groq.apiKey) return [];
  if (availableModels && Date.now() - availableModels.fetchedAt < MODEL_CACHE_MS) {
    return availableModels.ids;
  }
  try {
    const response = await fetch(MODELS_ENDPOINT, {
      headers: { Authorization: `Bearer ${env.groq.apiKey}` }
    });
    if (!response.ok) return availableModels?.ids ?? [];
    const payload = (await response.json()) as { data?: { id: string }[] };
    const ids = (payload.data ?? []).map((item) => item.id);
    availableModels = { ids, fetchedAt: Date.now() };
    return ids;
  } catch {
    return availableModels?.ids ?? [];
  }
}

/**
 * Picks the configured model if the key can actually use it, otherwise the
 * first model from a preference list that is available.
 */
async function resolveModel(requested?: string): Promise<string> {
  const preferred = requested ?? env.groq.model;
  const ids = await listAvailableModels();
  if (!ids.length) return preferred;
  if (ids.includes(preferred)) return preferred;

  const fallbacks = [
    "llama-3.3-70b-versatile",
    "llama-3.1-8b-instant",
    "openai/gpt-oss-120b",
    "openai/gpt-oss-20b"
  ];
  const chosen = fallbacks.find((candidate) => ids.includes(candidate)) ?? ids[0];
  logger.warn("Configured Groq model unavailable; using a fallback", { requested: preferred, chosen });
  return chosen;
}

export async function complete(options: CompletionOptions): Promise<CompletionResult> {
  if (!env.groq.apiKey) throw ApiError.unavailable(UNAVAILABLE);

  const model = await resolveModel(options.model);
  const response = await fetch(ENDPOINT, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.groq.apiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      model,
      temperature: options.temperature ?? 0.3,
      ...(options.maxTokens ? { max_tokens: options.maxTokens } : {}),
      ...(options.json ? { response_format: { type: "json_object" } } : {}),
      messages: options.messages
    })
  });

  const payload = (await response.json().catch(() => ({}))) as {
    choices?: { message?: { content?: string } }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
    error?: { message?: string };
  };

  if (!response.ok) {
    const message = payload.error?.message ?? "The AI provider rejected this request.";
    logger.warn("Groq request failed", { status: response.status, model, message });
    if (response.status === 429) throw ApiError.tooMany("The AI provider is rate limiting us. Try again shortly.");
    if (response.status === 401) throw ApiError.unavailable("The configured GROQ_API_KEY was rejected.");
    throw new ApiError(502, message, { code: "ai_provider_error" });
  }

  const content = payload.choices?.[0]?.message?.content?.trim();
  if (!content) throw new ApiError(502, "The AI provider returned an empty response.", { code: "ai_empty_response" });

  return {
    content,
    model,
    usage: {
      promptTokens: payload.usage?.prompt_tokens,
      completionTokens: payload.usage?.completion_tokens,
      totalTokens: payload.usage?.total_tokens
    }
  };
}

/** Parses a JSON completion without letting a malformed reply crash a request. */
export function parseJsonContent<T>(content: string): T | null {
  const trimmed = content.replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    const first = trimmed.indexOf("{");
    const last = trimmed.lastIndexOf("}");
    if (first >= 0 && last > first) {
      try {
        return JSON.parse(trimmed.slice(first, last + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

export interface TranscriptionResult {
  text: string;
  language?: string;
  segments?: { start: number; end: number; text: string }[];
  model: string;
}

/**
 * Whisper-compatible transcription through Groq. This is file-based
 * (post-meeting or chunked), not a live stream — live captions stay in the
 * browser's speech recognition.
 */
export async function transcribeAudio(options: {
  audio: Buffer;
  filename: string;
  mimeType: string;
  language?: string;
  prompt?: string;
}): Promise<TranscriptionResult> {
  if (!env.groq.apiKey) throw ApiError.unavailable(UNAVAILABLE);

  const model = env.groq.transcriptionModel;
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(options.audio)], { type: options.mimeType }), options.filename);
  form.append("model", model);
  form.append("response_format", "verbose_json");
  if (options.language) form.append("language", options.language);
  if (options.prompt) form.append("prompt", options.prompt);

  const response = await fetch(TRANSCRIPTION_ENDPOINT, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.groq.apiKey}` },
    body: form
  });

  const payload = (await response.json().catch(() => ({}))) as {
    text?: string;
    language?: string;
    segments?: { start: number; end: number; text: string }[];
    error?: { message?: string };
  };

  if (!response.ok) {
    const message = payload.error?.message ?? "Transcription failed.";
    logger.warn("Groq transcription failed", { status: response.status, model, message });
    if (response.status === 429) throw ApiError.tooMany("The transcription provider is rate limiting us.");
    throw new ApiError(502, message, { code: "ai_provider_error" });
  }

  return {
    text: (payload.text ?? "").trim(),
    language: payload.language,
    segments: payload.segments,
    model
  };
}
