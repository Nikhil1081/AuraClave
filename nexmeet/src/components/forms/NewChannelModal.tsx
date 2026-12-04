import { useState } from "react";
import { Alert, Field, Modal } from "../ui/index.js";

export type NewChannelValues = {
  name: string;
  topic: string;
  visibility: "public" | "private";
};

/**
 * Its own component so the form's state does not live in ChannelsPage.
 *
 * State that changes on every keystroke must not sit in a component that also
 * renders the channel list behind the modal, or typing one character
 * re-renders every row in that list.
 */
export default function NewChannelModal({
  open,
  onClose,
  onCreate
}: {
  open: boolean;
  onClose: () => void;
  onCreate: (values: NewChannelValues) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [topic, setTopic] = useState("");
  const [visibility, setVisibility] = useState<"public" | "private">("public");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  function close() {
    setError("");
    onClose();
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;

    setSaving(true);
    setError("");
    try {
      await onCreate({ name: trimmed, topic: topic.trim(), visibility });
      setName("");
      setTopic("");
      setVisibility("public");
      onClose();
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : "Could not create that channel.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      title="New channel"
      onClose={close}
      footer={
        <>
          <button type="button" className="ac-btn ac-btn-ghost" onClick={close}>
            Cancel
          </button>
          <button type="submit" form="new-channel" className="ac-btn ac-btn-primary" disabled={saving || !name.trim()}>
            {saving ? "Creating…" : "Create channel"}
          </button>
        </>
      }
    >
      <form id="new-channel" onSubmit={submit} className="ac-col">
        {error && <Alert tone="danger">{error}</Alert>}
        <Field label="Name" hint="Lowercase letters, numbers, hyphens and underscores.">
          <input
            className="ac-input"
            value={name}
            onChange={(event) => setName(event.target.value.toLowerCase().replace(/[^a-z0-9-_]/g, "-"))}
            placeholder="product-launch"
            autoFocus
            maxLength={60}
          />
        </Field>
        <Field label="Topic" hint="Optional. A short line describing what the channel is for.">
          <input className="ac-input" value={topic} onChange={(event) => setTopic(event.target.value)} maxLength={250} />
        </Field>
        <Field label="Visibility" hint="A private channel is visible only to the people in it.">
          <select
            className="ac-select"
            value={visibility}
            onChange={(event) => setVisibility(event.target.value as "public" | "private")}
          >
            <option value="public">Public — anyone in the workspace can join</option>
            <option value="private">Private — invitation only</option>
          </select>
        </Field>
      </form>
    </Modal>
  );
}
