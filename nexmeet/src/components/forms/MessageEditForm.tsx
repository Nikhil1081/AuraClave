import { useState } from "react";

/**
 * The inline "edit this message" box, holding its own draft.
 *
 * ChatPage renders the whole message list, so keeping the draft there meant
 * every keystroke in this one box re-rendered every message on screen.
 */
export default function MessageEditForm({
  initialBody,
  onSave,
  onCancel
}: {
  initialBody: string;
  onSave: (body: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(initialBody);
  const [saving, setSaving] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const body = draft.trim();
    if (!body || saving) return;

    setSaving(true);
    try {
      await onSave(body);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="ac-row" style={{ marginTop: 6 }} onSubmit={submit}>
      <input
        className="ac-input"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        autoFocus
        onKeyDown={(event) => {
          if (event.key === "Escape") onCancel();
        }}
      />
      <button type="submit" className="ac-btn ac-btn-primary ac-btn-sm" disabled={saving || !draft.trim()}>
        {saving ? "Saving…" : "Save"}
      </button>
      <button type="button" className="ac-btn ac-btn-ghost ac-btn-sm" onClick={onCancel}>
        Cancel
      </button>
    </form>
  );
}
