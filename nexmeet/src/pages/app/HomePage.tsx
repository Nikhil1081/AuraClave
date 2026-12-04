import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ArrowRight,
  Bot,
  CalendarDays,
  CheckSquare,
  Hash,
  MessageSquare,
  Plus,
  Radio,
  Sparkles,
  Users,
  Video
} from "lucide-react";
import { useAuth } from "../../contexts/AuthContext";
import { useWorkspace } from "../../contexts/WorkspaceContext";
import { workspaceApi, type DashboardPayload } from "../../api/index.js";
import { useSocketEvent } from "../../hooks/useSocketEvent.js";
import { SOCKET_EVENTS } from "../../lib/socket.js";
import { Alert, EmptyState, LoadingBlock, PriorityBadge, RelativeTime, Stat, formatDateTime } from "../../components/ui/index.js";

/**
 * The Home dashboard. Every number and row comes from
 * GET /workspaces/:id/dashboard — a single aggregate so one page load is one
 * request. Empty sections render genuine empty states, never sample data.
 */
export default function HomePage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { current, loading: workspaceLoading } = useWorkspace();
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!current) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      setData(await workspaceApi.dashboard(current.id));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load your dashboard.");
    } finally {
      setLoading(false);
    }
  }, [current]);

  useEffect(() => {
    void load();
  }, [load]);

  // Keep the live-meeting strip and unread counts current without a refresh.
  useSocketEvent(SOCKET_EVENTS.MEETING_UPDATED, () => void load());
  useSocketEvent(SOCKET_EVENTS.UNREAD_CHANGED, () => void load());
  useSocketEvent(SOCKET_EVENTS.TASK_UPDATED, () => void load());

  if (workspaceLoading || (loading && !data)) {
    return (
      <div className="ac-page">
        <LoadingBlock rows={5} />
      </div>
    );
  }

  if (!current) {
    return (
      <div className="ac-page">
        <EmptyState
          icon={<Users size={20} />}
          title="Create your first workspace"
          description="A workspace holds your teams, channels, meetings and tasks. Use the switcher at the top of the sidebar to create one."
        />
      </div>
    );
  }

  const greeting = greetingFor(new Date());
  const firstName = data?.user.firstName ?? user?.fullName?.split(" ")[0] ?? "there";

  return (
    <div className="ac-page">
      {error && (
        <div style={{ marginBottom: 16 }}>
          <Alert tone="danger" onDismiss={() => setError("")}>
            {error}
          </Alert>
        </div>
      )}

      <div className="ac-page-head">
        <div>
          <h1 className="ac-h1">
            {greeting}, {firstName}.
          </h1>
          <p>
            {current.name} · {new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}
          </p>
        </div>
        <div className="ac-row">
          <button type="button" className="ac-btn ac-btn-outline" onClick={() => navigate("/app/meetings")}>
            <CalendarDays size={15} />
            Schedule
          </button>
          <button type="button" className="ac-btn ac-btn-outline" onClick={() => navigate("/app/tasks")}>
            <Plus size={15} />
            New task
          </button>
        </div>
      </div>

      {data && data.liveMeetings.length > 0 && (
        <div style={{ marginBottom: 20 }}>
          {data.liveMeetings.map((meeting) => (
            <div key={meeting.id} className="ac-list-row" style={{ borderColor: "var(--ac-success)" }}>
              <Radio size={16} style={{ color: "var(--ac-success)" }} />
              <div className="ac-grow">
                <b>{meeting.title}</b>
                <div className="ac-small ac-dim">
                  In progress · started <RelativeTime value={meeting.startedAt} />
                </div>
              </div>
              <Link className="ac-btn ac-btn-primary ac-btn-sm" to={`/meeting/${meeting.roomName}`}>
                Join now
              </Link>
            </div>
          ))}
        </div>
      )}

      <div className="ac-grid ac-grid-4" style={{ marginBottom: 24 }}>
        <Stat value={data?.unread.total ?? 0} label="Unread messages" />
        <Stat value={data?.tasks.counts.todo ?? 0} label="Tasks to do" />
        <Stat value={data?.upcomingMeetings.length ?? 0} label="Upcoming meetings" />
        <Stat value={data?.aiInsights.pendingActionItemReviews ?? 0} label="Action items to review" />
      </div>

      <div className="ac-grid ac-grid-2">
        <section className="ac-panel">
          <div className="ac-panel-head">
            <h2 className="ac-h3">Upcoming meetings</h2>
            <Link className="ac-btn ac-btn-ghost ac-btn-sm" to="/app/meetings">
              All meetings <ArrowRight size={13} />
            </Link>
          </div>
          <div className="ac-panel-body">
            {!data?.upcomingMeetings.length ? (
              <EmptyState
                icon={<Video size={18} />}
                title="No meetings in the next seven days"
                description="Schedule one and invitees get a notification and a calendar entry."
                action={
                  <button type="button" className="ac-btn ac-btn-outline ac-btn-sm" onClick={() => navigate("/app/meetings")}>
                    Schedule a meeting
                  </button>
                }
              />
            ) : (
              <div className="ac-list">
                {data.upcomingMeetings.map((meeting) => (
                  <div key={meeting.id} className="ac-list-row">
                    <div className="ac-grow">
                      <b>{meeting.title}</b>
                      <div className="ac-small ac-dim">
                        {formatDateTime(meeting.scheduledStart, meeting.timezone)} · {meeting.participantCount}{" "}
                        {meeting.participantCount === 1 ? "person" : "people"}
                      </div>
                    </div>
                    <Link className="ac-btn ac-btn-sm" to={`/meeting/${meeting.roomName}`}>
                      Join
                    </Link>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        <section className="ac-panel">
          <div className="ac-panel-head">
            <h2 className="ac-h3">Your tasks</h2>
            <Link className="ac-btn ac-btn-ghost ac-btn-sm" to="/app/tasks">
              Task board <ArrowRight size={13} />
            </Link>
          </div>
          <div className="ac-panel-body">
            {!data?.tasks.assigned.length ? (
              <EmptyState
                icon={<CheckSquare size={18} />}
                title="Nothing assigned to you"
                description="Tasks you are assigned, including ones approved from meeting action items, appear here."
              />
            ) : (
              <div className="ac-list">
                {data.tasks.assigned.map((task) => (
                  <Link key={task.id} className="ac-list-row ac-list-row-interactive" to="/app/tasks">
                    <div className="ac-grow">
                      <b>{task.title}</b>
                      {task.dueDate && (
                        <div className="ac-small" style={{ color: task.overdue ? "var(--ac-danger)" : "var(--ac-text-muted)" }}>
                          {task.overdue ? "Overdue · " : "Due "}
                          {formatDateTime(task.dueDate)}
                        </div>
                      )}
                    </div>
                    <PriorityBadge priority={task.priority} />
                  </Link>
                ))}
              </div>
            )}
          </div>
        </section>

        <section className="ac-panel">
          <div className="ac-panel-head">
            <h2 className="ac-h3">
              <Sparkles size={15} style={{ verticalAlign: "-2px", marginRight: 6, color: "var(--ac-accent)" }} />
              AI insights
            </h2>
            <Link className="ac-btn ac-btn-ghost ac-btn-sm" to="/app/assistant">
              Assistant <ArrowRight size={13} />
            </Link>
          </div>
          <div className="ac-panel-body">
            {data && data.aiInsights.pendingActionItemReviews > 0 && (
              <div style={{ marginBottom: 12 }}>
                <Alert tone="info">
                  {data.aiInsights.pendingActionItemReviews} extracted action{" "}
                  {data.aiInsights.pendingActionItemReviews === 1 ? "item is" : "items are"} waiting for your review.
                  Nothing becomes a task until you approve it.
                </Alert>
              </div>
            )}

            {!data?.aiInsights.recentSummaries.length ? (
              <EmptyState
                icon={<Bot size={18} />}
                title="No meeting summaries yet"
                description="Turn on transcription for a meeting, then generate a summary from its page. Summaries are built only from what was actually said."
              />
            ) : (
              <div className="ac-list">
                {data.aiInsights.recentSummaries.map((summary) => (
                  <div key={`${summary.meetingId}`} className="ac-list-row" style={{ alignItems: "flex-start" }}>
                    <div className="ac-grow">
                      <b>{summary.meetingTitle}</b>
                      <p className="ac-small ac-muted" style={{ margin: "4px 0 0", lineHeight: 1.6 }}>
                        {summary.excerpt}
                        {summary.excerpt.length >= 220 ? "…" : ""}
                      </p>
                      {summary.decisions.length > 0 && (
                        <div className="ac-small ac-dim" style={{ marginTop: 6 }}>
                          Decisions: {summary.decisions.join("; ")}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        <section className="ac-panel">
          <div className="ac-panel-head">
            <h2 className="ac-h3">Unread</h2>
            <Link className="ac-btn ac-btn-ghost ac-btn-sm" to="/app/chat">
              Open chat <ArrowRight size={13} />
            </Link>
          </div>
          <div className="ac-panel-body">
            {!data || data.unread.total === 0 ? (
              <EmptyState icon={<MessageSquare size={18} />} title="You are all caught up" />
            ) : (
              <div className="ac-list">
                {data.unread.conversations.map((conversation) => (
                  <Link
                    key={conversation.id}
                    className="ac-list-row ac-list-row-interactive"
                    to={`/app/chat?conversation=${conversation.id}`}
                  >
                    <MessageSquare size={15} className="ac-dim" />
                    <div className="ac-grow">
                      <b>{conversation.name}</b>
                      {conversation.preview && <div className="ac-small ac-dim ac-truncate">{conversation.preview}</div>}
                    </div>
                    <span className="ac-nav-count">{conversation.count}</span>
                  </Link>
                ))}
                {data.unread.channels.map((channel) => (
                  <Link
                    key={channel.id}
                    className="ac-list-row ac-list-row-interactive"
                    to={`/app/chat?channel=${channel.id}`}
                  >
                    <Hash size={15} className="ac-dim" />
                    <div className="ac-grow">
                      <b>{channel.name}</b>
                    </div>
                    <span className="ac-nav-count">{channel.count}</span>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

function greetingFor(date: Date): string {
  const hour = date.getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}
