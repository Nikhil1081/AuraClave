/**
 * Captions for browsers without the Web Speech API.
 *
 * Firefox has never shipped it, Brave disables it, and in Chrome it depends
 * on a Google service that fails quietly on a poor connection. A product
 * whose pitch is multilingual captions cannot be built on that alone, so when
 * the browser cannot transcribe, the server does.
 *
 * Two things shape the design, and both are about money rather than taste.
 *
 * Groq bills a minimum of ten seconds per request, so short chunks cost
 * several times what they should: a stream of two-second windows would be
 * billed as ten seconds each. Windows are therefore about ten seconds long.
 *
 * And silence costs the same as speech. Recording only while voice activity
 * is detected is the difference between paying for the talking in a lesson
 * and paying for the whole lesson.
 *
 * The cost of both choices is latency: a caption appears up to ten seconds
 * after the words. That is worse than Web Speech, which is exactly why this
 * is the fallback and not the default.
 */

const WINDOW_MS = 10_000;
/** Below this there is no speech worth paying ten seconds for. */
const MIN_BYTES = 2_000;
/**
 * How long to stop uploading after the server reports a rate limit.
 *
 * The free Whisper tier is capped per minute as well as per day, so a pause
 * of about a minute is usually enough for the per-minute window to clear,
 * and it stops a quota that has already run out from being spent on calls
 * that can only fail.
 */
export const RATE_LIMIT_PAUSE_MS = 60_000;

export function preferredAudioMimeType(): string | null {
  if (typeof MediaRecorder === "undefined") return null;
  // Opus in WebM everywhere but Safari, which gives mp4. Whisper takes both.
  const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type)) ?? null;
}

export function canRecordAudio(): boolean {
  return preferredAudioMimeType() !== null;
}

export interface ServerCaptionOptions {
  stream: MediaStream;
  /** Called with each finished window's audio. */
  onWindow: (audio: Blob, mimeType: string) => void;
  /** Consulted at the end of each window: was anyone talking during it? */
  wasSpeaking: () => boolean;
}

export interface ServerCaptionSession {
  stop(): void;
}

export function startServerCaptions(options: ServerCaptionOptions): ServerCaptionSession | null {
  const mimeType = preferredAudioMimeType();
  const [track] = options.stream.getAudioTracks();
  if (!mimeType || !track) return null;

  // A stream of its own, so pausing or stopping this never disturbs the track
  // being published to the meeting.
  const captureStream = new MediaStream([track]);
  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(captureStream, { mimeType, audioBitsPerSecond: 32_000 });
  } catch {
    return null;
  }

  let chunks: Blob[] = [];
  let stopped = false;
  let timer = 0;

  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) chunks.push(event.data);
  };

  recorder.onstop = () => {
    const audio = new Blob(chunks, { type: mimeType });
    chunks = [];

    // Whole windows are dropped rather than uploaded when nobody spoke
    // through them. This is the check that keeps a quiet meeting free.
    if (!stopped && audio.size >= MIN_BYTES && options.wasSpeaking()) {
      options.onWindow(audio, mimeType);
    }

    if (!stopped) {
      try {
        recorder.start();
      } catch {
        stopped = true;
      }
    }
  };

  try {
    recorder.start();
  } catch {
    return null;
  }

  // Stopping and restarting, rather than using a timeslice, because each
  // window has to be a complete, independently decodable file. Timeslice
  // fragments share one header and only the first is playable on its own.
  timer = window.setInterval(() => {
    if (stopped) return;
    if (recorder.state === "recording") {
      try {
        recorder.stop();
      } catch {
        /* restarted by onstop */
      }
    }
  }, WINDOW_MS);

  return {
    stop() {
      stopped = true;
      window.clearInterval(timer);
      try {
        if (recorder.state !== "inactive") recorder.stop();
      } catch {
        /* already gone */
      }
      recorder.ondataavailable = null;
      recorder.onstop = null;
    }
  };
}
