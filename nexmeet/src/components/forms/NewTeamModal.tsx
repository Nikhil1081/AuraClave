import { useState } from "react";
import type { WorkspaceMemberSummary } from "../../api/index.js";
import { Alert, Avatar, Field, Modal } from "../ui/index.js";

export type NewTeamValues = {
  name: string;
  description: string;
  visibility: "public" | "private";
  memberIds: string[];
};

/**
 * Its own component so the form's state does not live in TeamsPage, which
 * renders the grid of team cards behind this modal.
 */
export default function NewTeamModal({
  open,
  members,
  onClose,
  onCreate
}: {
  open: boolean;
  members: WorkspaceMemberSummary[];
  onClose: () => void;
  onCreate: (values: NewTeamValues) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [visibility, setVisibility] = useState<"public" | "private">("public");
  const [chosen, setChosen] = useState<string[]>([]);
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
      await onCreate({ name: trimmed, description: description.trim(), visibility, memberIds: chosen });
      setName("");
      setDescription("");
      setVisibility("public");
      setChosen([]);
      onClose();
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : "Could not create that team.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      title="New team"
      onClose={close}
      footer={
        <>
          <button type="button" className="ac-btn ac-btn-ghost" onClick={close}>
            Cancel
          </button>
          <button type="submit" form="new-team" className="ac-btn ac-btn-primary" disabled={saving || !name.trim()}>
            {saving ? "Creating…" : "Create team"}
          </button>
        </>
      }
    >
      <form id="new-team" onSubmit={submit} className="ac-col">
        {error && <Alert tone="danger">{error}</Alert>}
        <Field label="Team name">
          <input className="ac-input" value={name} onChange={(event) => setName(event.target.value)} autoFocus maxLength={80} />
        </Field>
        <Field label="Description" hint="Optional.">
          <textarea
            className="ac-textarea"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            maxLength={500}
          />
        </Field>
        <Field label="Visibility">
          <select
            className="ac-select"
            value={visibility}
            onChange={(event) => setVisibility(event.target.value as "public" | "private")}
          >
            <option value="public">Public — listed to everyone in the workspace</option>
            <option value="private">Private — visible only to its members</option>
          </select>
        </Field>
        <Field label="Members" hint="You are added automatically. Only workspace members can be added.">
          <div className="ac-list ac-scroll" style={{ maxHeight: 200 }}>
            {members.map((member) => (
              <label key={member.id} className="ac-list-row" style={{ cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={chosen.includes(member.id)}
                  onChange={(event) =>
                    setChosen((existing) =>
                      event.target.checked ? [...existing, member.id] : existing.filter((id) => id !== member.id)
                    )
                  }
                />
                <Avatar name={member.fullName} src={member.avatarUrl} size="sm" />
                <div className="ac-grow">
                  <b>{member.fullName}</b>
                  <div className="ac-small ac-dim">{member.email}</div>
                </div>
              </label>
            ))}
          </div>
        </Field>
      </form>
    </Modal>
  );
}
