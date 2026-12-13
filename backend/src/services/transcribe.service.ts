import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { ApiError } from "../utils/apiError.js";
import { SUPPORTED_LANGUAGES } from "./ai.service.js";

/**
 * Server-side speech to text, via Groq's Whisper.
 *
 * The browser's own Web Speech API is the cheaper path and stays the default
 * where it exists, but it does not exist in Firefox, is switched off in some
 * Chromium builds, and dies on a bad connection without saying so. A product
 * that sells multilingual captions cannot rest on it. This is the fallback
 * that makes captions work in any browser.
 *
 * Groq bills a minimum of ten seconds per request, so a stream of two-second
 * chunks would cost five times what it should. The client therefore sends
 * roughly ten-second windows, and only while someone is actually speaking.
 * That is also why this is a fallback rather than the default: Web Speech is
 * free and immediate, and worth preferring wherever it works.
 */

const ENDPOINT = "https://api.groq.com/openai/v1/audio/transcriptions";
/** whisper-large-v3-turbo: the fast one. Captions need speed over nuance. */
const MODEL = "whisper-large-v3-turbo";
/** Groq's free tier caps uploads at 25MB; ten seconds of opus is tens of KB. */
const MAX_BYTES = 8 * 1024 * 1024;

export interface Transcription {
  text: string;
  language: string;
}

export async function transcribeChunk(
  audio: Buffer,
  mimeType: string,
  languageHint?: string
): Promise<Transcription> {
  if (!env.groq.apiKey) throw ApiError.unavailable("Speech to text is not configured.");
  if (audio.byteLength === 0) return { text: "", language: languageHint ?? "en" };
  if (audio.byteLength > MAX_BYTES) throw ApiError.badRequest("That audio chunk is too large.");

  const form = new FormData();
  // Whisper picks the container from the filename as well as the type, so the
  // extension has to match what MediaRecorder actually produced.
  const extension = mimeType.includes("mp4") ? "mp4" : mimeType.includes("ogg") ? "ogg" : "webm";
  form.append("file", new Blob([new Uint8Array(audio)], { type: mimeType }), `chunk.${extension}`);
  form.append("model", MODEL);
  form.append("response_format", "json");
  // Telling Whisper the language is markedly more accurate than letting it
  // guess from ten seconds of audio, and stops it drifting between languages
  // from one chunk to the next in the middle of a sentence.
  if (languageHint && languageHint in SUPPORTED_LANGUAGES) {
    form.append("language", languageHint);
  }

  const response = await fetch(ENDPOINT, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.groq.apiKey}` },
    body: form
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    logger.warn("Groq transcription failed", {
      status: response.status,
      detail: detail.slice(0, 300)
    });
    // 429 is the one worth distinguishing: the caller should back off rather
    // than retry straight into the same wall.
    if (response.status === 429) throw ApiError.tooMany("Speech to text is rate limited.");
    throw ApiError.unavailable("Speech to text is unavailable right now.");
  }

  const body = (await response.json()) as { text?: string };
  return { text: (body.text ?? "").trim(), language: languageHint ?? "en" };
}
