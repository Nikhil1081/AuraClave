import { complete } from "./groq.service.js";
import { SUPPORTED_LANGUAGES, languageName } from "./ai.service.js";
import { logger } from "../config/logger.js";

/**
 * Caption translation.
 *
 * Captions arrive a line at a time while someone is talking, from every
 * participant at once. Sending each line straight to an LLM would exhaust the
 * rate limit in a single class and add a visible delay to every subtitle, so
 * three things stand in front of the model:
 *
 *   same language   — returned untouched, no call at all
 *   cache           — the same sentence in a lesson repeats far more than you
 *                     would guess ("yes sir", "next slide", "can you hear me")
 *   length cap      — a caption line is a sentence; anything longer is not a
 *                     caption and is rejected rather than paid for
 *
 * The cache is per-process and bounded. It does not need to be shared or to
 * survive a restart: a miss costs one short completion, and captions are
 * disposable by nature.
 */

const MAX_CHARS = 400;
const CACHE_LIMIT = 500;

/** Insertion-ordered, so the oldest key is the first one Map gives back. */
const cache = new Map<string, string>();

function cacheGet(key: string): string | undefined {
  const hit = cache.get(key);
  if (hit === undefined) return undefined;
  // Re-insert so frequently used lines stay in: Map keeps insertion order.
  cache.delete(key);
  cache.set(key, hit);
  return hit;
}

function cacheSet(key: string, value: string): void {
  if (cache.size >= CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, value);
}

export function isSupportedLanguage(code: string): boolean {
  return code in SUPPORTED_LANGUAGES;
}

export interface TranslationResult {
  text: string;
  /** False when the original was returned as-is. */
  translated: boolean;
  cached: boolean;
}

export async function translateCaption(
  text: string,
  from: string,
  to: string
): Promise<TranslationResult> {
  const trimmed = text.trim();
  if (!trimmed) return { text: "", translated: false, cached: false };
  if (trimmed.length > MAX_CHARS) {
    return { text: trimmed.slice(0, MAX_CHARS), translated: false, cached: false };
  }
  if (from === to || !isSupportedLanguage(to)) {
    return { text: trimmed, translated: false, cached: false };
  }

  const key = `${from}|${to}|${trimmed.toLowerCase()}`;
  const hit = cacheGet(key);
  if (hit !== undefined) return { text: hit, translated: true, cached: true };

  try {
    const result = await complete({
      temperature: 0,
      maxTokens: 300,
      messages: [
        {
          role: "system",
          content: [
            `Translate the user's text from ${languageName(from)} into ${languageName(to)}.`,
            "Reply with the translation and nothing else: no quotes, no notes, no alternatives.",
            "It is a line of live speech from a meeting, so keep it short and spoken, not formal.",
            "Keep names, numbers, product names and technical terms exactly as they are.",
            "If it is already in the target language, repeat it unchanged."
          ].join(" ")
        },
        { role: "user", content: trimmed }
      ]
    });

    const out = result.content.trim();
    // An empty or runaway reply means the model misbehaved; the original is
    // more use to a reader than nothing or a wall of text.
    if (!out || out.length > MAX_CHARS * 2) {
      return { text: trimmed, translated: false, cached: false };
    }

    cacheSet(key, out);
    return { text: out, translated: true, cached: false };
  } catch (error) {
    // A caption is live and disposable. Falling back to the original keeps
    // subtitles flowing when Groq is rate limited or down.
    logger.warn("Caption translation failed", {
      from,
      to,
      error: error instanceof Error ? error.message : String(error)
    });
    return { text: trimmed, translated: false, cached: false };
  }
}
