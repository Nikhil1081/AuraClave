import { useCallback, useEffect, useState } from "react";
import { CheckSquare, Plus, Sparkles, Users } from "lucide-react";
import { useWorkspace } from "../../contexts/WorkspaceContext";
import {
  taskApi,
  workspaceApi,
  type Task,
  type TaskPriority,
  type TaskStatus,
  type WorkspaceMemberSummary
} from "../../api/index.js";
import { useSocketEvent } from "../../hooks/useSocketEvent.js";
import { SOCKET_EVENTS } from "../../lib/socket.js";
import {
  Alert,
  Avatar,
  EmptyState,
  Field,
  LoadingBlock,
  Modal,
  PriorityBadge,
  RelativeTime,
  formatDateTime
} from "../../components/ui/index.js";

const COLUMNS: { status: TaskStatus; label: string }[] = [
  { status: "todo", label: "To do" },
  { status: "in_progress", label: "In progress" },
  { status: "in_review", label: "In review" },
  { status: "completed", label: "Completed" }
];

const NEXT_STATUS: Record<TaskStatus, TaskStatus> = {
  todo: "in_progress",
  in_progress: "in_review",
  in_review: "completed",
  completed: "todo"
};

export default function TasksPage() {
  const { current } = useWorkspace();
  const [board, setBoard] = useState<Record<TaskStatus, Task[]> | null>(null);
  const [members, setMembers] = useState<WorkspaceMemberSummary[]>([]);
  const [scope, setScope] = useState<"all" | "mine">("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [detail, setDetail] = useState<Task | null>(null);
  const [comment, setComment] = useState("");
  const [saving, setSaving] = useState(false);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<TaskPriority>("medium");
  const [dueDate, setDueDate] = useState("");
  const [assignees, setAssignees] = useState<string[]>([]);

  const load = useCallback(async () => {
    if (!current) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [columns, memberList] = await Promise.all([
        taskApi.board(current.id, scope),
        workspaceApi.members(current.id)
      ]);
      setBoard(columns);
      setMembers(memberList);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load tasks.");
    } finally {
      setLoading(false);
    }
  }, [current, scope]);

  useEffect(() => {
    void load();
  }, [load]);

  useSocketEvent(SOCKET_EVENTS.TASK_CREATED, () => void load());
  useSocketEvent(SOCKET_EVENTS.TASK_UPDATED, () => void load());

  async function create(event: React.FormEvent) {
    event.preventDefault();
    if (!current) return;
    setSaving(true);
    setError("");
    try {
      await taskApi.create(current.id, {
        title: title.trim(),
        description: description.trim(),
        priority,
        assigneeIds: assignees,
        dueDate: dueDate ? new Date(dueDate).toISOString() : undefined
      });
      setCreateOpen(false);
      setTitle("");
      setDescription("");
      setDueDate("");
      setAssignees([]);
      await load();
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : "Could not create that task.");
    } finally {
      setSaving(false);
    }
  }

  async function advance(task: Task) {
    if (!current) return;
    try {
      await taskApi.update(current.id, task.id, { status: NEXT_STATUS[task.status] });
      await load();
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : "Could not move that task.");
    }
  }

  async function openTask(taskId: string) {
    if (!current) return;
    try {
      setDetail(await taskApi.get(current.id, taskId));
    } catch (openError) {
      setError(openError instanceof Error ? openError.message : "Could not open that task.");
    }
  }

  async function addComment(event: React.FormEvent) {
    event.preventDefault();
    if (!current || !detail || !comment.trim()) return;
    try {
      await taskApi.comment(current.id, detail.id, comment.trim());
      setComment("");
      setDetail(await taskApi.get(current.id, detail.id));
    } catch (commentError) {
      setError(commentError instanceof Error ? commentError.message : "Could not add that comment.");
    }
  }

  function memberName(id: string): string {
    return members.find((member) => member.id === id)?.fullName ?? "Someone";
  }

  if (!current) {
    return (
      <div className="ac-page">
        <EmptyState icon={<Users size={20} />} title="Pick a workspace first" />
      </div>
    );
  }

  const total = board ? Object.values(board).reduce((sum, column) => sum + column.length, 0) : 0;

  return (
    <div className="ac-page">
      <div className="ac-page-head">
        <div>
          <h1 className="ac-h1">Tasks</h1>
          <p>Work from this workspace, including action items approved from meetings.</p>
        </div>
        <div className="ac-row">
          <select
            className="ac-select"
            style={{ width: "auto" }}
            value={scope}
            onChange={(event) => setScope(event.target.value as "all" | "mine")}
            aria-label="Filter tasks"
          >
            <option value="all">All tasks</option>
            <option value="mine">My tasks</option>
          </select>
          <button type="button" className="ac-btn ac-btn-primary" onClick={() => setCreateOpen(true)}>
            <Plus size={15} />
            New task
          </button>
        </div>
      </div>

      {error && (
        <div style={{ marginBottom: 16 }}>
          <Alert tone="danger" onDismiss={() => setError("")}>
            {error}
          </Alert>
        </div>
      )}

      {loading ? (
        <LoadingBlock rows={4} />
      ) : total === 0 ? (
        <EmptyState
          icon={<CheckSquare size={20} />}
          title={scope === "mine" ? "Nothing assigned to you" : "No tasks yet"}
          description="Create a task, or generate action items from a meeting transcript and approve the ones worth keeping."
          action={
            <button type="button" className="ac-btn ac-btn-primary ac-btn-sm" onClick={() => setCreateOpen(true)}>
              Create a task
            </button>
          }
        />
      ) : (
        <div className="ac-board">
          {COLUMNS.map((column) => (
            <div key={column.status} className="ac-board-column">
              <div className="ac-board-column-head">
                <span>{column.label}</span>
                <span className="ac-badge">{board?.[column.status].length ?? 0}</span>
              </div>

              {(board?.[column.status] ?? []).map((task) => (
                <div key={task.id} className="ac-task-card" onClick={() => void openTask(task.id)} role="button" tabIndex={0}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") void openTask(task.id);
                  }}
                >
                  <b>{task.title}</b>
                  <div className="ac-task-card-foot">
                    <PriorityBadge priority={task.priority} />
                    {task.source === "ai_meeting" && (
                      <span className="ac-badge ac-badge-accent" title="Approved from a meeting action item">
                        <Sparkles size={10} /> from meeting
                      </span>
                    )}
                    {task.dueDate && (
                      <span className="ac-small" style={{ color: task.overdue ? "var(--ac-danger)" : "var(--ac-text-muted)" }}>
                        {task.overdue ? "overdue" : "due"} <RelativeTime value={task.dueDate} />
                      </span>
                    )}
                  </div>
                  <div className="ac-row-between">
                    <div className="ac-row" style={{ gap: 4 }}>
                      {task.assigneeIds.slice(0, 3).map((id) => (
                        <Avatar key={id} name={memberName(id)} size="sm" />
                      ))}
                    </div>
                    <button
                      type="button"
                      className="ac-btn ac-btn-ghost ac-btn-sm"
                      onClick={(event) => {
                        event.stopPropagation();
                        void advance(task);
                      }}
                    >
                      {task.status === "completed" ? "Reopen" : "Move on"}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      <Modal
        open={createOpen}
        title="New task"
        onClose={() => setCreateOpen(false)}
        footer={
          <>
            <button type="button" className="ac-btn ac-btn-ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </button>
            <button type="submit" form="new-task" className="ac-btn ac-btn-primary" disabled={saving || !title.trim()}>
              {saving ? "Creating…" : "Create task"}
            </button>
          </>
        }
      >
        <form id="new-task" onSubmit={create} className="ac-col">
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

      <Modal open={Boolean(detail)} title={detail?.title ?? "Task"} onClose={() => setDetail(null)}>
        {detail && (
          <>
            <div className="ac-row" style={{ flexWrap: "wrap" }}>
              <PriorityBadge priority={detail.priority} />
              <span className="ac-badge">{detail.status.replace("_", " ")}</span>
              {detail.dueDate && <span className="ac-badge">Due {formatDateTime(detail.dueDate)}</span>}
              {detail.source !== "manual" && <span className="ac-badge ac-badge-accent">From a meeting</span>}
            </div>

            {detail.description && (
              <p className="ac-muted" style={{ whiteSpace: "pre-wrap", lineHeight: 1.65, margin: 0 }}>
                {detail.description}
              </p>
            )}

            {detail.assigneeIds.length > 0 && (
              <div>
                <div className="ac-label" style={{ marginBottom: 6 }}>Assigned to</div>
                <div className="ac-row" style={{ flexWrap: "wrap" }}>
                  {detail.assigneeIds.map((id) => (
                    <span key={id} className="ac-row" style={{ gap: 6 }}>
                      <Avatar name={memberName(id)} size="sm" />
                      <span className="ac-small">{memberName(id)}</span>
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div>
              <div className="ac-label" style={{ marginBottom: 8 }}>Comments ({detail.comments?.length ?? 0})</div>
              <div className="ac-col">
                {detail.comments?.map((entry) => (
                  <div key={entry.id} className="ac-message">
                    <Avatar name={entry.author?.fullName ?? "?"} src={entry.author?.avatarUrl} size="sm" />
                    <div className="ac-message-body">
                      <div className="ac-message-head">
                        <b>{entry.author?.fullName ?? "Unknown"}</b>
                        <RelativeTime value={entry.createdAt} />
                      </div>
                      <p className="ac-message-text">{entry.body}</p>
                    </div>
                  </div>
                ))}
                {!detail.comments?.length && <p className="ac-small ac-dim">No comments yet.</p>}
              </div>

              <form className="ac-row" style={{ marginTop: 12 }} onSubmit={addComment}>
                <input
                  className="ac-input"
                  value={comment}
                  onChange={(event) => setComment(event.target.value)}
                  placeholder="Add a comment"
                />
                <button type="submit" className="ac-btn ac-btn-primary ac-btn-sm" disabled={!comment.trim()}>
                  Post
                </button>
              </form>
            </div>
          </>
        )}
      </Modal>
    </div>
  );
}
