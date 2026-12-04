import { useEffect, useRef, useState } from "react";
import { Paperclip, Send } from "lucide-react";

/**
 * The message box owns its own draft text.
 *
 * Keeping it in ChatPage meant every keystroke re-rendered the whole page,
 * including every message in the open conversation — which gets slower the
 * longer the conversation is, exactly when it is most in use.
 */
export default function MessageComposer({
  placeholder,
  sending,
  uploading,
  onSend,
  onTyping,
  onAttach
}: {
  placeholder: string;
  sending: boolean;
  uploading: boolean;
  onSend: (body: string) => Promise<void>;
  onTyping: (typing: boolean) => void;
  onAttach: (file: File, body: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const typingTimer = useRef<number | null>(null);

  // Tell the room we stopped typing if this unmounts mid-draft, so the
  // indicator does not stick for everyone else.
  useEffect(() => {
    return () => {
      if (typingTimer.current) window.clearTimeout(typingTimer.current);
      onTyping(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function change(value: string) {
    setDraft(value);
    onTyping(true);
    if (typingTimer.current) window.clearTimeout(typingTimer.current);
    typingTimer.current = window.setTimeout(() => onTyping(false), 2000);
  }

  async function submit(event?: React.FormEvent) {
    event?.preventDefault();
    const body = draft.trim();
    if (!body || sending) return;

    // Cleared first so the box feels instant; restored if the send fails.
    setDraft("");
    onTyping(false);
    try {
      await onSend(body);
    } catch {
      setDraft(body);
    }
  }

  return (
    <form className="ac-composer-row" onSubmit={submit}>
      <input
        ref={fileInputRef}
        type="file"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) {
            void onAttach(file, draft.trim());
            setDraft("");
          }
          if (fileInputRef.current) fileInputRef.current.value = "";
        }}
      />
      <button
        type="button"
        className="ac-icon-btn"
        onClick={() => fileInputRef.current?.click()}
        disabled={uploading}
        aria-label="Attach a file"
        title="Attach a file"
      >
        <Paperclip size={17} />
      </button>
      <textarea
        className="ac-textarea"
        style={{ minHeight: 44, maxHeight: 160 }}
        rows={1}
        value={draft}
        onChange={(event) => change(event.target.value)}
        onKeyDown={(event) => {
          // Enter sends; Shift+Enter makes a new line.
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            void submit();
          }
        }}
        placeholder={placeholder}
        aria-label="Message"
      />
      <button type="submit" className="ac-btn ac-btn-primary" disabled={!draft.trim() || sending}>
        <Send size={15} />
      </button>
    </form>
  );
}
