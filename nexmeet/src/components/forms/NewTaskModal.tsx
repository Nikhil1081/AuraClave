import { useState } from "react";
import type { TaskPriority, WorkspaceMemberSummary } from "../../api/index.js";
import { Alert, Avatar, Field, Modal } from "../ui/index.js";

export type NewTaskValues = {
  title: string;
  description: string;
  priority: TaskPriority;
  assigneeIds: string[];
  dueDate?: string;
};

/**
 * Its own component so the form's state does not live in TasksPage, which
 * renders the whole board behind this modal. With the state here, typing a
 * title re-renders this form instead of every card in every column.
 */
export default function NewTaskModal({
  open,
  members,
  onClose,
  onCreate
}: {
  open: boolean;
  members: WorkspaceMemberSummary[];
  onClose: () => void;
  onCreate: (values: NewTaskValues) => Promise<void>;
}) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<TaskPriority>("medium");
  const [dueDate, setDueDate] = useState("");
  const [assignees, setAssignees] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  function close() {
    setError("");
    onClose();
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) return;

    setSaving(true);
    setError("");
    try {
      await onCreate({
        title: trimmed,
        description: description.trim(),
        priority,
        assigneeIds: assignees,
        dueDate: dueDate ? new Date(dueDate).toISOString() : undefined
      });
      setTitle("");
      setDescription("");
      setPriority("medium");
      setDueDate("");
      setAssignees([]);
      onClose();
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : "Could not create that task.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      title="New task"
      onClose={close}
      footer={
        <>
          <button type="button" className="ac-btn ac-btn-ghost" onClick={close}>
            Cancel
          </button>
          <button type="submit" form="new-task" className="ac-btn ac-btn-primary" disabled={saving || !title.trim()}>
            {saving ? "Creating…" : "Create task"}
          </button>
        </>
      }
    >
      <form id="new-task" onSubmit={submit} className="ac-col">
        {error && <Alert tone="danger">{error}</Alert>}
        <Field label="Title">
          <input className="ac-input" value={title} onChange={(event) => setTitle(event.target.value)} autoFocus maxLength={300} />
        </Field>
        <Field label="Description" hint="Optional.">
          <textarea className="ac-textarea" value={description} onChange={(event) => setDescription(event.target.value)} />
        </Field>
        <div className="ac-grid ac-grid-2">
          <Field label="Priority">
            <select className="ac-select" value={priority} onChange={(event) => setPriority(event.target.value as TaskPriority)}>
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
              <option value="urgent">Urgent</option>
            </select>
          </Field>
          <Field label="Due date" hint="Optional.">
            <input className="ac-input" type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} />
          </Field>
        </div>
        <Field label="Assign to" hint="Only members of this workspace.">
          <div className="ac-list ac-scroll" style={{ maxHeight: 180 }}>
            {members.map((member) => (
              <label key={member.id} className="ac-list-row" style={{ cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={assignees.includes(member.id)}
                  onChange={(event) =>
                    setAssignees((existing) =>
                      event.target.checked ? [...existing, member.id] : existing.filter((id) => id !== member.id)
                    )
                  }
                />
                <Avatar name={member.fullName} src={member.avatarUrl} size="sm" />
                <span className="ac-grow">{member.fullName}</span>
              </label>
            ))}
          </div>
        </Field>
      </form>
    </Modal>
  );
}
