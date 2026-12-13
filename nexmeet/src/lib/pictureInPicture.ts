/**
 * Picture-in-picture for the meeting.
 *
 * Two mechanisms, in order of preference:
 *
 * 1. Document PiP (Chromium 116+). A real always-on-top window we can put
 *    arbitrary DOM in, so several tiles and a "return to meeting" button fit.
 * 2. Video PiP (Safari, Firefox). One <video> element only, so it shows the
 *    current speaker and nothing else.
 *
 * Neither is simulated with a floating div: a page element cannot survive the
 * tab being hidden, which is the entire point.
 *
 * Audio is untouched either way. It comes from the audio elements on the
 * original page, which keep playing while the tab is in the background, so
 * nothing needs moving and nothing drops when PiP opens or closes.
 */

interface DocumentPiPWindow extends Window {
  documentPictureInPicture?: {
    requestWindow(options?: { width?: number; height?: number }): Promise<Window>;
    window: Window | null;
  };
}

export type PipMode = "document" | "video" | "unsupported";

export function pipSupport(): PipMode {
  if (typeof window === "undefined") return "unsupported";
  if ("documentPictureInPicture" in window) return "document";
  if (typeof document !== "undefined" && document.pictureInPictureEnabled) return "video";
  return "unsupported";
}

export function isPipOpen(): boolean {
  const owner = window as DocumentPiPWindow;
  if (owner.documentPictureInPicture?.window) return true;
  return Boolean(document.pictureInPictureElement);
}

/**
 * Copies the page's stylesheets into the PiP window. Without this it renders
 * unstyled: a separate window gets none of the opener's CSS.
 *
 * Cross-origin sheets throw on cssRules, so those are re-linked by href
 * instead of copied.
 */
function adoptStyles(target: Window) {
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      const text = Array.from(sheet.cssRules)
        .map((rule) => rule.cssText)
        .join("\n");
      const style = target.document.createElement("style");
      style.textContent = text;
      target.document.head.appendChild(style);
    } catch {
      const href = (sheet as CSSStyleSheet).href;
      if (!href) continue;
      const link = target.document.createElement("link");
      link.rel = "stylesheet";
      link.href = href;
      target.document.head.appendChild(link);
    }
  }
}

export interface DocumentPipHandle {
  window: Window;
  close(): void;
}

/**
 * Opens a Document PiP window and moves `content` into it.
 *
 * The node is moved, not cloned: a cloned <video> has no srcObject and shows
 * a black rectangle. `onClose` must put it back where it came from.
 */
export async function openDocumentPip(
  content: HTMLElement,
  options: { width?: number; height?: number; onClose: () => void }
): Promise<DocumentPipHandle | null> {
  const owner = window as DocumentPiPWindow;
  if (!owner.documentPictureInPicture) return null;

  const pip = await owner.documentPictureInPicture.requestWindow({
    width: options.width ?? 420,
    height: options.height ?? 280
  });

  adoptStyles(pip);
  pip.document.body.classList.add("pip-body");
  pip.document.body.appendChild(content);

  // Fires when the user closes the window themselves, as well as on close().
  pip.addEventListener("pagehide", options.onClose, { once: true });

  return {
    window: pip,
    close() {
      try {
        pip.close();
      } catch {
        // Already gone. pagehide has run or is about to.
      }
    }
  };
}

/** Fallback for browsers with only the video API. */
export async function openVideoPip(video: HTMLVideoElement): Promise<boolean> {
  if (!document.pictureInPictureEnabled || video.disablePictureInPicture) return false;
  try {
    await video.requestPictureInPicture();
    return true;
  } catch {
    // Refused: no user gesture, no video track yet, or the user declined.
    return false;
  }
}

export async function closeAnyPip(): Promise<void> {
  const owner = window as DocumentPiPWindow;
  owner.documentPictureInPicture?.window?.close();
  if (document.pictureInPictureElement) {
    try {
      await document.exitPictureInPicture();
    } catch {
      // Nothing to exit.
    }
  }
}
