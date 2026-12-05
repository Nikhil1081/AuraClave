import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Bell, CheckCheck } from "lucide-react";
import { notificationApi, type Notification } from "../../api/index.js";
import { useSocketEvent } from "../../hooks/useSocketEvent.js";
import { SOCKET_EVENTS } from "../../lib/socket.js";
import { Alert, EmptyState, LoadingBlock, RelativeTime } from "../../components/ui/index.js";
import { resolveNotificationLink } from "../../lib/notificationLink.js";

const TYPE_LABEL: Record<string, string> = {
  message: "Message",
  mention: "Mention",
  meeting_invite: "Meeting invitation",
  meeting_reminder: "Meeting reminder",
  workspace_invite: "Workspace invitation",
  task_assigned: "Task",
  task_due: "Task due",
  meeting_summary: "AI summary",
  channel_announcement: "Announcement"
};

export default function ActivityPage() {
  const navigate = useNavigate();
  const [items, setItems] = useState<Notification[]>([]);
  const [unread, setUnread] = useState(0);
  const [onlyUnread, setOnlyUnread] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await notificationApi.list(onlyUnread);
      setItems(result.items);
      setUnread(result.unreadCount);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load your activity.");
    } finally {
      setLoading(false);
    }
  }, [onlyUnread]);

  useEffect(() => {
    void load();
  }, [load]);

  useSocketEvent(SOCKET_EVENTS.NOTIFICATION_NEW, () => void load());

  async function open(notification: Notification) {
    if (!notification.read) {
      try {
        const result = await notificationApi.markRead(notification.id);
        setUnread(result.unreadCount);
        setItems((existing) => existing.map((item) => (item.id === notification.id ? { ...item, read: true } : item)));
      } catch {
        // Navigation still happens.
      }
    }
    if (notification.link) navigate(resolveNotificationLink(notification.link));
  }

  return (
    <div className="ac-page">
      <div className="ac-page-head">
        <div>
          <h1 className="ac-h1">Activity</h1>
          <p>Mentions, invitations, reminders, task assignments and AI summaries.</p>
        </div>
        <div className="ac-row">
          <button
            type="button"
            className={`ac-btn ac-btn-sm${onlyUnread ? " ac-btn-primary" : " ac-btn-outline"}`}
            onClick={() => setOnlyUnread((value) => !value)}
          >
            {onlyUnread ? "Showing unread" : "Show unread only"}
          </button>
          {unread > 0 && (
            <button
              type="button"
              className="ac-btn ac-btn-outline"
              onClick={async () => {
                await notificationApi.markAllRead();
                setUnread(0);
                await load();
              }}
            >
              <CheckCheck size={15} />
              Mark all read
            </button>
          )}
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
        <LoadingBlock rows={5} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Bell size={20} />}
          title={onlyUnread ? "Nothing unread" : "No activity yet"}
          description="Once people message you, invite you to meetings or assign you work, it shows up here."
        />
      ) : (
        <div className="ac-list">
          {items.map((notification) => (
            <button
              key={notification.id}
              type="button"
              className="ac-list-row ac-list-row-interactive"
              style={{
                borderColor: notification.read ? "var(--ac-border)" : "var(--ac-accent)",
                alignItems: "flex-start"
              }}
              onClick={() => void open(notification)}
            >
              <div className="ac-grow">
                <div className="ac-row" style={{ gap: 8 }}>
                  <span className="ac-badge">{TYPE_LABEL[notification.type] ?? notification.type}</span>
                  {!notification.read && <span className="ac-badge ac-badge-accent">New</span>}
                </div>
                <b style={{ display: "block", marginTop: 6 }}>{notification.title}</b>
                {notification.body && <div className="ac-small ac-muted">{notification.body}</div>}
                <div className="ac-small ac-dim" style={{ marginTop: 4 }}>
                  <RelativeTime value={notification.createdAt} />
                </div>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
