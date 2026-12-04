import { useState } from "react";

/**
 * A one-field form that keeps its own draft.
 *
 * Used for the task comment box and the join-by-code box. Both sit in pages
 * that render long lists, so holding the draft in the page meant every
 * keystroke re-rendered the list. Keeping it here confines that to the input.
 *
 * `transform` lets a caller normalise as the person types (lower-casing a
 * meeting code, for instance) without lifting the value back up.
 */
export default function InlineTextForm({
  value: controlled,
  placeholder,
  submitLabel,
  busyLabel,
  buttonClassName = "ac-btn ac-btn-primary ac-btn-sm",
  style,
  transform,
  onSubmit
}: {
  value?: string;
  placeholder?: string;
  submitLabel: string;
  busyLabel?: string;
  buttonClassName?: string;
  style?: React.CSSProperties;
  transform?: (raw: string) => string;
  onSubmit: (text: string) => Promise<void> | void;
}) {
  const [text, setText] = useState(controlled ?? "");
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || busy) return;

    setBusy(true);
    // Clear optimistically; restore the draft if the call fails so nothing the
    // person typed is lost.
    setText("");
    try {
      await onSubmit(trimmed);
    } catch {
      setText(trimmed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="ac-row" style={style} onSubmit={submit}>
      <input
        className="ac-input"
        value={text}
        onChange={(event) => setText(transform ? transform(event.target.value) : event.target.value)}
        placeholder={placeholder}
      />
      <button type="submit" className={buttonClassName} disabled={busy || !text.trim()}>
        {busy && busyLabel ? busyLabel : submitLabel}
      </button>
    </form>
  );
}
