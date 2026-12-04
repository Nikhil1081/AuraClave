import { useState } from "react";
import { Alert, Field, Modal } from "../ui/index.js";

/**
 * Its own component so the name field's state does not live in AppShell.
 *
 * AppShell renders the sidebar and <Outlet />, which is the whole current
 * page. State that changes on every keystroke must not sit there, or typing
 * one character re-renders the entire application tree.
 */
export default function CreateWorkspaceModal({
  open,
  onClose,
  onCreate
}: {
  open: boolean;
  onClose: () => void;
  onCreate: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  function close() {
    setName("");
    setError("");
    onClose();
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length < 2) {
      setError("Give the workspace a name of at least two characters.");
      return;
    }

    setSaving(true);
    setError("");
    try {
      await onCreate(trimmed);
      setName("");
      onClose();
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : "Could not create that workspace.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      title="Create a workspace"
      onClose={close}
      footer={
        <>
          <button type="button" className="ac-btn ac-btn-ghost" onClick={close}>
            Cancel
          </button>
          <button type="submit" form="create-workspace" className="ac-btn ac-btn-primary" disabled={saving}>
            {saving ? "Creating…" : "Create workspace"}
          </button>
        </>
      }
    >
      <form id="create-workspace" onSubmit={submit} className="ac-col">
        {error && <Alert tone="danger">{error}</Alert>}
        <Field label="Workspace name" hint="You can rename it later. A #general channel is created for you.">
          <input
            className="ac-input"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Acme Engineering"
            autoFocus
            maxLength={80}
          />
        </Field>
      </form>
    </Modal>
  );
}
