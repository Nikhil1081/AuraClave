import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  Activity,
  Bell,
  Bot,
  Calendar,
  CheckSquare,
  ChevronDown,
  Files,
  Hash,
  History,
  Home,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  Plus,
  Search,
  Settings,
  Sun,
  Users,
  Video,
  X
} from "lucide-react";
import { useAuth } from "../../contexts/AuthContext";
import { useWorkspace } from "../../contexts/WorkspaceContext";
import { useTheme } from "../../contexts/ThemeContext";
import { meetingApi, notificationApi, type Notification } from "../../api/index.js";
import { useSocketEvent } from "../../hooks/useSocketEvent.js";
import { SOCKET_EVENTS, connectSocket } from "../../lib/socket.js";
import { Alert, Avatar, EmptyState, Field, Modal, RelativeTime } from "../ui/index.js";

interface NavEntry {
  to: string;
  label: string;
  icon: typeof Home;
  badge?: number;
}

/**
 * The persistent application frame: workspace switcher, the thirteen primary
 * destinations, global search, notifications, availability and theme.
 *
 * Every nav entry routes to a real page; none is a placeholder link.
 */
export default function AppShell() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, signOut } = useAuth();
  const { workspaces, current, loading: workspacesLoading, select, create } = useWorkspace();
  const { resolved, toggle } = useTheme();

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [createOpen, setCreateOpen] = useState(false);
  const [newWorkspaceName, setNewWorkspaceName] = useState("");
  const [createError, setCreateError] = useState("");
  const [creating, setCreating] = useState(false);
  const [startingMeeting, setStartingMeeting] = useState(false);
  const [meetingError, setMeetingError] = useState("");

  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    connectSocket();
  }, []);

  // Close the mobile drawer whenever the route changes.
  useEffect(() => {
    setSidebarOpen(false);
    setWorkspaceMenuOpen(false);
    setNotificationsOpen(false);
  }, [location.pathname]);

  const loadNotifications = useCallback(async () => {
    try {
      const result = await notificationApi.list();
      setNotifications(result.items);
      setUnreadCount(result.unreadCount);
    } catch {
      // The bell stays quiet rather than showing an error in the frame.
    }
  }, []);

  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications]);

  useSocketEvent<{ notification: Notification; unreadCount: number }>(
    SOCKET_EVENTS.NOTIFICATION_NEW,
    (payload) => {
      setNotifications((existing) => [payload.notification, ...existing].slice(0, 30));
      setUnreadCount(payload.unreadCount);
    }
  );

  // Cmd/Ctrl-K opens global search from anywhere.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        navigate("/app/search");
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigate]);

  useEffect(() => {
    if (!notificationsOpen) return;
    function onClickOutside(event: MouseEvent) {
      if (popoverRef.current && !popoverRef.current.contains(event.target as Node)) {
        setNotificationsOpen(false);
      }
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, [notificationsOpen]);

  const primaryNav = useMemo<NavEntry[]>(
    () => [
      { to: "/app", label: "Home", icon: Home },
      { to: "/app/activity", label: "Activity", icon: Activity, badge: unreadCount },
      { to: "/app/chat", label: "Chat", icon: MessageSquare },
      { to: "/app/teams", label: "Teams", icon: Users },
      { to: "/app/channels", label: "Channels", icon: Hash }
    ],
    [unreadCount]
  );

  const meetingNav = useMemo<NavEntry[]>(
    () => [
      { to: "/app/meetings", label: "Meetings", icon: Video },
      { to: "/app/calendar", label: "Calendar", icon: Calendar },
      { to: "/app/history", label: "Meeting history", icon: History }
    ],
    []
  );

  const workNav = useMemo<NavEntry[]>(
    () => [
      { to: "/app/tasks", label: "Tasks", icon: CheckSquare },
      { to: "/app/files", label: "Files", icon: Files },
      { to: "/app/assistant", label: "AI assistant", icon: Bot },
      { to: "/app/search", label: "Search", icon: Search },
      { to: "/app/settings", label: "Settings", icon: Settings }
    ],
    []
  );

  async function startInstantMeeting() {
    setStartingMeeting(true);
    setMeetingError("");
    try {
      const meeting = await meetingApi.startInstant({
        workspaceId: current?.id,
        title: `${user?.fullName?.split(" ")[0] ?? "Quick"} meeting`
      });
      navigate(`/meeting/${meeting.roomName}`);
    } catch (error) {
      setMeetingError(error instanceof Error ? error.message : "Could not start a meeting.");
    } finally {
      setStartingMeeting(false);
    }
  }

  async function submitWorkspace(event: React.FormEvent) {
    event.preventDefault();
    const name = newWorkspaceName.trim();
    if (name.length < 2) {
      setCreateError("Give the workspace a name of at least two characters.");
      return;
    }
    setCreating(true);
    setCreateError("");
    try {
      await create(name);
      setCreateOpen(false);
      setNewWorkspaceName("");
      navigate("/app");
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : "Could not create that workspace.");
    } finally {
      setCreating(false);
    }
  }

  async function openNotification(notification: Notification) {
    if (!notification.read) {
      try {
        const result = await notificationApi.markRead(notification.id);
        setUnreadCount(result.unreadCount);
        setNotifications((existing) =>
          existing.map((item) => (item.id === notification.id ? { ...item, read: true } : item))
        );
      } catch {
        // Navigation still happens.
      }
    }
    setNotificationsOpen(false);
    if (notification.link) navigate(notification.link.startsWith("/app") ? notification.link : `/app${notification.link}`);
  }

  function renderNavGroup(label: string, entries: NavEntry[]) {
    return (
      <>
        <div className="ac-nav-group-label">{label}</div>
        {entries.map((entry) => (
          <NavLink
            key={entry.to}
            to={entry.to}
            end={entry.to === "/app"}
            className={({ isActive }) => `ac-nav-item${isActive ? " is-active" : ""}`}
          >
            <entry.icon size={16} />
            <span className="ac-nav-label">{entry.label}</span>
            {entry.badge ? <span className="ac-nav-count">{entry.badge > 99 ? "99+" : entry.badge}</span> : null}
          </NavLink>
        ))}
      </>
    );
  }

  return (
    <div className="ac-app ac-shell">
      {sidebarOpen && <div className="ac-sidebar-scrim" onClick={() => setSidebarOpen(false)} />}

      <aside className={`ac-sidebar${sidebarOpen ? " is-open" : ""}`} aria-label="Primary navigation">
        <div style={{ position: "relative" }}>
          <button
            type="button"
            className="ac-workspace-switch"
            onClick={() => setWorkspaceMenuOpen((open) => !open)}
            aria-expanded={workspaceMenuOpen}
            aria-haspopup="menu"
          >
            <span className="ac-workspace-mark">
              {(current?.name ?? "A").charAt(0).toUpperCase()}
            </span>
            <span className="ac-workspace-meta">
              <b className="ac-truncate">{current?.name ?? (workspacesLoading ? "Loading…" : "No workspace")}</b>
              <span>{current?.role ?? "AuraClave"}</span>
            </span>
            <ChevronDown size={14} />
          </button>

          {workspaceMenuOpen && (
            <div className="ac-workspace-menu" role="menu">
              {workspaces.map((workspace) => (
                <button
                  key={workspace.id}
                  type="button"
                  role="menuitem"
                  className="ac-workspace-option"
                  aria-current={workspace.id === current?.id}
                  onClick={() => {
                    select(workspace.id);
                    setWorkspaceMenuOpen(false);
                  }}
                >
                  <span className="ac-workspace-mark" style={{ width: 22, height: 22, fontSize: 10 }}>
                    {workspace.name.charAt(0).toUpperCase()}
                  </span>
                  <span className="ac-truncate ac-grow">{workspace.name}</span>
                </button>
              ))}
              <button
                type="button"
                role="menuitem"
                className="ac-workspace-option"
                onClick={() => {
                  setWorkspaceMenuOpen(false);
                  setCreateOpen(true);
                }}
              >
                <Plus size={14} />
                Create workspace
              </button>
            </div>
          )}
        </div>

        <div className="ac-quick-meeting">
          <button
            type="button"
            className="ac-btn ac-btn-primary ac-btn-full"
            onClick={() => void startInstantMeeting()}
            disabled={startingMeeting}
          >
            <Video size={15} />
            {startingMeeting ? "Starting…" : "New meeting"}
          </button>
        </div>

        {meetingError && (
          <div style={{ marginBottom: 8 }}>
            <Alert tone="warning" onDismiss={() => setMeetingError("")}>
              {meetingError}
            </Alert>
          </div>
        )}

        <nav className="ac-nav ac-scroll">
          {renderNavGroup("Workspace", primaryNav)}
          {renderNavGroup("Meetings", meetingNav)}
          {renderNavGroup("Work", workNav)}
        </nav>

        <div className="ac-sidebar-foot">
          <button type="button" className="ac-profile-chip" onClick={() => navigate("/app/settings")}>
            <Avatar
              name={user?.fullName ?? "You"}
              src={user?.avatarUrl}
              presence={user?.isOnline ? "online" : "offline"}
            />
            <span className="ac-profile-chip-meta">
              <b className="ac-truncate">{user?.fullName ?? "You"}</b>
              <span>{user?.email}</span>
            </span>
          </button>
          <button
            type="button"
            className="ac-nav-item"
            onClick={() => void signOut()}
            style={{ width: "100%", marginTop: 2 }}
          >
            <LogOut size={16} />
            <span className="ac-nav-label">Sign out</span>
          </button>
        </div>
      </aside>

      <div className="ac-main">
        <header className="ac-topbar">
          <button
            type="button"
            className="ac-icon-btn ac-mobile-only"
            onClick={() => setSidebarOpen((open) => !open)}
            aria-label={sidebarOpen ? "Close navigation" : "Open navigation"}
          >
            {sidebarOpen ? <X size={18} /> : <Menu size={18} />}
          </button>

          <button type="button" className="ac-search-trigger" onClick={() => navigate("/app/search")}>
            <Search size={15} />
            Search people, messages, meetings…
            <kbd>⌘K</kbd>
          </button>

          <div className="ac-topbar-actions">
            <button
              type="button"
              className="ac-icon-btn"
              onClick={toggle}
              aria-label={resolved === "dark" ? "Switch to light theme" : "Switch to dark theme"}
              title={resolved === "dark" ? "Light theme" : "Dark theme"}
            >
              {resolved === "dark" ? <Sun size={17} /> : <Moon size={17} />}
            </button>

            <button
              type="button"
              className="ac-icon-btn"
              onClick={() => setNotificationsOpen((open) => !open)}
              aria-label={`Notifications${unreadCount ? `, ${unreadCount} unread` : ""}`}
              aria-expanded={notificationsOpen}
            >
              <Bell size={17} />
              {unreadCount > 0 && <span className="ac-dot">{unreadCount > 9 ? "9+" : unreadCount}</span>}
            </button>
          </div>

          {notificationsOpen && (
            <div className="ac-popover" ref={popoverRef} role="dialog" aria-label="Notifications">
              <div className="ac-popover-head">
                <span>Notifications</span>
                {unreadCount > 0 && (
                  <button
                    type="button"
                    className="ac-btn ac-btn-ghost ac-btn-sm"
                    onClick={async () => {
                      await notificationApi.markAllRead();
                      setUnreadCount(0);
                      setNotifications((existing) => existing.map((item) => ({ ...item, read: true })));
                    }}
                  >
                    Mark all read
                  </button>
                )}
              </div>
              <div className="ac-popover-body">
                {notifications.length === 0 ? (
                  <EmptyState
                    icon={<Bell size={18} />}
                    title="Nothing yet"
                    description="Mentions, meeting invitations and task assignments will show up here."
                  />
                ) : (
                  notifications.map((notification) => (
                    <button
                      key={notification.id}
                      type="button"
                      className={`ac-notification${notification.read ? "" : " is-unread"}`}
                      onClick={() => void openNotification(notification)}
                    >
                      <div className="ac-grow">
                        <b>{notification.title}</b>
                        {notification.body && <span>{notification.body}</span>}
                        <RelativeTime value={notification.createdAt} />
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
        </header>

        <Outlet />
      </div>

      <Modal
        open={createOpen}
        title="Create a workspace"
        onClose={() => setCreateOpen(false)}
        footer={
          <>
            <button type="button" className="ac-btn ac-btn-ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </button>
            <button type="submit" form="create-workspace" className="ac-btn ac-btn-primary" disabled={creating}>
              {creating ? "Creating…" : "Create workspace"}
            </button>
          </>
        }
      >
        <form id="create-workspace" onSubmit={submitWorkspace} className="ac-col">
          {createError && <Alert tone="danger">{createError}</Alert>}
          <Field label="Workspace name" hint="You can rename it later. A #general channel is created for you.">
            <input
              className="ac-input"
              value={newWorkspaceName}
              onChange={(event) => setNewWorkspaceName(event.target.value)}
              placeholder="Acme Engineering"
              autoFocus
              maxLength={80}
            />
          </Field>
        </form>
      </Modal>
    </div>
  );
}
