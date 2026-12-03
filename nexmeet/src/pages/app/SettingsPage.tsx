import { useCallback, useEffect, useState } from "react";
import { Bot, KeyRound, Mail, Server, ShieldCheck, UserPlus, Users } from "lucide-react";
import { useAuth } from "../../contexts/AuthContext";
import { useWorkspace } from "../../contexts/WorkspaceContext";
import { useTheme } from "../../contexts/ThemeContext";
import {
  authApi,
  healthApi,
  workspaceApi,
  type WorkspaceMemberSummary
} from "../../api/index.js";
import { Alert, Avatar, Field, LoadingBlock, Modal } from "../../components/ui/index.js";

type Tab = "profile" | "notifications" | "ai" | "workspace" | "server";

export default function SettingsPage() {
  const { user, settings, updateProfile, updateSettings } = useAuth();
  const { current } = useWorkspace();
  const { theme, setTheme } = useTheme();

  const [tab, setTab] = useState<Tab>("profile");
  const [fullName, setFullName] = useState(user?.fullName ?? "");
  const [title, setTitle] = useState(user?.title ?? "");
  const [avatarUrl, setAvatarUrl] = useState(user?.avatarUrl ?? "");
  const [savingProfile, setSavingProfile] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const [passwordOpen, setPasswordOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");

  const [members, setMembers] = useState<WorkspaceMemberSummary[]>([]);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"admin" | "member" | "guest">("member");
  const [inviteLink, setInviteLink] = useState("");

  const [health, setHealth] = useState<Awaited<ReturnType<typeof healthApi.check>> | null>(null);
  const [loadingHealth, setLoadingHealth] = useState(false);

  useEffect(() => {
    setFullName(user?.fullName ?? "");
    setTitle(user?.title ?? "");
    setAvatarUrl(user?.avatarUrl ?? "");
  }, [user]);

  const loadMembers = useCallback(async () => {
    if (!current) return;
    try {
      setMembers(await workspaceApi.members(current.id));
    } catch {
      // The section shows nothing rather than an error.
    }
  }, [current]);

  useEffect(() => {
    if (tab === "workspace") void loadMembers();
  }, [tab, loadMembers]);

  useEffect(() => {
    if (tab !== "server") return;
    setLoadingHealth(true);
    healthApi
      .check()
      .then(setHealth)
      .catch(() => setHealth(null))
      .finally(() => setLoadingHealth(false));
  }, [tab]);

  async function saveProfile(event: React.FormEvent) {
    event.preventDefault();
    setSavingProfile(true);
    setError("");
    setNotice("");
    try {
      await updateProfile({ fullName: fullName.trim(), title: title.trim(), avatarUrl: avatarUrl.trim() });
      setNotice("Profile saved.");
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not save your profile.");
    } finally {
      setSavingProfile(false);
    }
  }

  async function changePassword(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    try {
      await authApi.changePassword({ currentPassword, newPassword });
      setPasswordOpen(false);
      setCurrentPassword("");
      setNewPassword("");
      setNotice("Password changed. Your other sessions have been signed out.");
    } catch (passwordError) {
      setError(passwordError instanceof Error ? passwordError.message : "Could not change your password.");
    }
  }

  async function invite(event: React.FormEvent) {
    event.preventDefault();
    if (!current) return;
    setError("");
    try {
      const result = await workspaceApi.invite(current.id, { email: inviteEmail.trim(), role: inviteRole });
      setInviteEmail("");
      // Without SMTP configured the server returns the link so the invite is
      // still usable; pass it on rather than silently losing it.
      if (!result.emailSent && result.inviteLink) {
        setInviteLink(result.inviteLink);
        setNotice("Email is not configured on this server, so copy this link and send it yourself.");
      } else {
        setInviteOpen(false);
        setNotice(`Invitation sent to ${result.email}.`);
      }
      await loadMembers();
    } catch (inviteError) {
      setError(inviteError instanceof Error ? inviteError.message : "Could not send that invitation.");
    }
  }

  async function toggleNotification(key: string, value: boolean) {
    try {
      await updateSettings({ notifications: { ...(settings?.notifications ?? {}), [key]: value } });
    } catch (toggleError) {
      setError(toggleError instanceof Error ? toggleError.message : "Could not save that preference.");
    }
  }

  async function toggleConsent(key: "allowTranscription" | "allowSummaries", value: boolean) {
    try {
      await updateSettings({
        aiConsent: {
          allowTranscription: settings?.aiConsent.allowTranscription ?? false,
          allowSummaries: settings?.aiConsent.allowSummaries ?? false,
          [key]: value
        }
      });
    } catch (consentError) {
      setError(consentError instanceof Error ? consentError.message : "Could not save your consent setting.");
    }
  }

  const TABS: { key: Tab; label: string }[] = [
    { key: "profile", label: "Profile" },
    { key: "notifications", label: "Notifications" },
    { key: "ai", label: "AI and privacy" },
    { key: "workspace", label: "Workspace" },
    { key: "server", label: "Server status" }
  ];

  return (
    <div className="ac-page">
      <div className="ac-page-head">
        <div>
          <h1 className="ac-h1">Settings</h1>
          <p>Your profile, what you get notified about, and what AI is allowed to do with your voice.</p>
        </div>
      </div>

      {notice && (
        <div style={{ marginBottom: 16 }}>
          <Alert tone="success" onDismiss={() => setNotice("")}>
            {notice}
          </Alert>
        </div>
      )}
      {error && (
        <div style={{ marginBottom: 16 }}>
          <Alert tone="danger" onDismiss={() => setError("")}>
            {error}
          </Alert>
        </div>
      )}

      <div className="ac-row" style={{ flexWrap: "wrap", gap: 6, marginBottom: 20 }}>
        {TABS.map((entry) => (
          <button
            key={entry.key}
            type="button"
            className={`ac-btn ac-btn-sm${tab === entry.key ? " ac-btn-primary" : " ac-btn-outline"}`}
            onClick={() => setTab(entry.key)}
          >
            {entry.label}
          </button>
        ))}
      </div>

      {tab === "profile" && (
        <div className="ac-grid ac-grid-2">
          <section className="ac-panel">
            <div className="ac-panel-head">
              <h2 className="ac-h3">Your profile</h2>
            </div>
            <div className="ac-panel-body">
              <form onSubmit={saveProfile} className="ac-col">
                <div className="ac-row">
                  <Avatar name={fullName || "You"} src={avatarUrl} size="lg" />
                  <div className="ac-grow">
                    <b>{user?.email}</b>
                    <div className="ac-small ac-dim">
                      {user?.emailVerified ? "Email confirmed" : "Email not confirmed yet"}
                    </div>
                  </div>
                </div>

                <Field label="Full name">
                  <input className="ac-input" value={fullName} onChange={(event) => setFullName(event.target.value)} maxLength={120} />
                </Field>
                <Field label="Job title" hint="Optional. Shown next to your name in the directory.">
                  <input className="ac-input" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={120} />
                </Field>
                <Field label="Profile picture URL" hint="Paste a link to an image.">
                  <input className="ac-input" value={avatarUrl} onChange={(event) => setAvatarUrl(event.target.value)} maxLength={2048} />
                </Field>

                <div className="ac-row">
                  <button type="submit" className="ac-btn ac-btn-primary" disabled={savingProfile}>
                    {savingProfile ? "Saving…" : "Save profile"}
                  </button>
                  <button type="button" className="ac-btn ac-btn-outline" onClick={() => setPasswordOpen(true)}>
                    <KeyRound size={15} />
                    Change password
                  </button>
                </div>

                {!user?.emailVerified && (
                  <button
                    type="button"
                    className="ac-btn ac-btn-ghost ac-btn-sm"
                    onClick={async () => {
                      const result = await authApi.requestEmailVerification();
                      setNotice(result.verificationLink ? `${result.message} Link: ${result.verificationLink}` : result.message);
                    }}
                  >
                    <Mail size={14} />
                    Resend confirmation email
                  </button>
                )}
              </form>
            </div>
          </section>

          <section className="ac-panel">
            <div className="ac-panel-head">
              <h2 className="ac-h3">Appearance</h2>
            </div>
            <div className="ac-panel-body">
              <Field label="Theme" hint="Dark is the default. System follows your operating system.">
                <select className="ac-select" value={theme} onChange={(event) => setTheme(event.target.value as typeof theme)}>
                  <option value="dark">Dark</option>
                  <option value="light">Light</option>
                  <option value="system">Match system</option>
                </select>
              </Field>
            </div>
          </section>
        </div>
      )}

      {tab === "notifications" && (
        <section className="ac-panel">
          <div className="ac-panel-head">
            <h2 className="ac-h3">What you get notified about</h2>
          </div>
          <div className="ac-panel-body">
            {!settings ? (
              <LoadingBlock rows={4} />
            ) : (
              <div className="ac-list">
                {[
                  ["messages", "Direct messages"],
                  ["mentions", "Mentions in channels"],
                  ["meetingInvites", "Meeting invitations"],
                  ["meetingReminders", "Meeting reminders"],
                  ["taskAssignments", "Tasks assigned to you"],
                  ["taskDeadlines", "Task deadlines"],
                  ["aiSummaries", "AI meeting summaries"]
                ].map(([key, label]) => (
                  <label key={key} className="ac-list-row" style={{ cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={settings.notifications[key] ?? true}
                      onChange={(event) => void toggleNotification(key, event.target.checked)}
                    />
                    <span className="ac-grow">{label}</span>
                  </label>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {tab === "ai" && (
        <section className="ac-panel">
          <div className="ac-panel-head">
            <h2 className="ac-h3">
              <Bot size={15} style={{ verticalAlign: "-2px", marginRight: 6 }} />
              AI and privacy
            </h2>
          </div>
          <div className="ac-panel-body ac-col">
            <Alert tone="info">
              <ShieldCheck size={13} style={{ verticalAlign: "-2px", marginRight: 4 }} />
              Your speech is only stored when both are true: the meeting has transcription turned on, and you have
              consented below. Turning consent off stops anything further being stored from your microphone.
            </Alert>

            {!settings ? (
              <LoadingBlock rows={2} />
            ) : (
              <div className="ac-list">
                <label className="ac-list-row" style={{ cursor: "pointer", alignItems: "flex-start" }}>
                  <input
                    type="checkbox"
                    checked={settings.aiConsent.allowTranscription}
                    onChange={(event) => void toggleConsent("allowTranscription", event.target.checked)}
                    style={{ marginTop: 3 }}
                  />
                  <span className="ac-grow">
                    <b>Store my speech as transcript text</b>
                    <span className="ac-small ac-dim" style={{ display: "block", marginTop: 3, lineHeight: 1.6 }}>
                      Needed for summaries and action items to include anything you said. Live captions still work
                      without this; they simply are not saved.
                    </span>
                  </span>
                </label>

                <label className="ac-list-row" style={{ cursor: "pointer", alignItems: "flex-start" }}>
                  <input
                    type="checkbox"
                    checked={settings.aiConsent.allowSummaries}
                    onChange={(event) => void toggleConsent("allowSummaries", event.target.checked)}
                    style={{ marginTop: 3 }}
                  />
                  <span className="ac-grow">
                    <b>Include my contributions in AI summaries</b>
                    <span className="ac-small ac-dim" style={{ display: "block", marginTop: 3, lineHeight: 1.6 }}>
                      Summaries are written only from what was actually said. Nothing is inferred about you.
                    </span>
                  </span>
                </label>
              </div>
            )}

            {settings?.aiConsent.updatedAt && (
              <span className="ac-small ac-dim">
                Last changed {new Date(settings.aiConsent.updatedAt).toLocaleString()}.
              </span>
            )}
          </div>
        </section>
      )}

      {tab === "workspace" && (
        <section className="ac-panel">
          <div className="ac-panel-head">
            <h2 className="ac-h3">
              <Users size={15} style={{ verticalAlign: "-2px", marginRight: 6 }} />
              {current?.name ?? "Workspace"} members
            </h2>
            {(current?.role === "owner" || current?.role === "admin") && (
              <button type="button" className="ac-btn ac-btn-primary ac-btn-sm" onClick={() => setInviteOpen(true)}>
                <UserPlus size={14} />
                Invite
              </button>
            )}
          </div>
          <div className="ac-panel-body">
            {!current ? (
              <p className="ac-muted">Pick a workspace first.</p>
            ) : (
              <div className="ac-list">
                {members.map((member) => (
                  <div key={member.id} className="ac-list-row">
                    <Avatar
                      name={member.fullName}
                      src={member.avatarUrl}
                      size="sm"
                      presence={member.isOnline ? "online" : "offline"}
                    />
                    <div className="ac-grow">
                      <b>{member.fullName}</b>
                      <div className="ac-small ac-dim">{member.email}</div>
                    </div>
                    <span className="ac-badge">{member.role}</span>
                  </div>
                ))}
                {members.length === 0 && <p className="ac-muted">Just you so far. Invite someone to get started.</p>}
              </div>
            )}
          </div>
        </section>
      )}

      {tab === "server" && (
        <section className="ac-panel">
          <div className="ac-panel-head">
            <h2 className="ac-h3">
              <Server size={15} style={{ verticalAlign: "-2px", marginRight: 6 }} />
              Server status
            </h2>
          </div>
          <div className="ac-panel-body ac-col">
            <p className="ac-muted" style={{ margin: 0 }}>
              Which integrations are configured on the server right now. An unconfigured one makes its feature report
              itself unavailable rather than failing unexpectedly.
            </p>

            {loadingHealth ? (
              <LoadingBlock rows={2} />
            ) : !health ? (
              <Alert tone="danger">Could not reach the server health endpoint.</Alert>
            ) : (
              <>
                <div className="ac-row">
                  <span className={`ac-badge ${health.status === "healthy" ? "ac-badge-success" : health.status === "degraded" ? "ac-badge-warning" : "ac-badge-danger"}`}>
                    {health.status}
                  </span>
                  <span className="ac-badge">database: {health.database}</span>
                </div>

                <div className="ac-list">
                  {Object.entries(health.integrations).map(([name, configured]) => (
                    <div key={name} className="ac-list-row">
                      <span className="ac-grow" style={{ textTransform: "capitalize" }}>
                        {name}
                      </span>
                      <span className={`ac-badge ${configured ? "ac-badge-success" : "ac-badge-warning"}`}>
                        {configured ? "configured" : "not configured"}
                      </span>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </section>
      )}

      <Modal
        open={passwordOpen}
        title="Change password"
        onClose={() => setPasswordOpen(false)}
        footer={
          <>
            <button type="button" className="ac-btn ac-btn-ghost" onClick={() => setPasswordOpen(false)}>
              Cancel
            </button>
            <button type="submit" form="change-password" className="ac-btn ac-btn-primary">
              Change password
            </button>
          </>
        }
      >
        <form id="change-password" onSubmit={changePassword} className="ac-col">
          <Field label="Current password">
            <input
              className="ac-input"
              type="password"
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
              autoComplete="current-password"
            />
          </Field>
          <Field label="New password" hint="At least 8 characters, with a letter and a number.">
            <input
              className="ac-input"
              type="password"
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              autoComplete="new-password"
            />
          </Field>
          <Alert tone="info">Changing your password signs out every other device.</Alert>
        </form>
      </Modal>

      <Modal
        open={inviteOpen}
        title="Invite someone"
        onClose={() => {
          setInviteOpen(false);
          setInviteLink("");
        }}
        footer={
          <>
            <button
              type="button"
              className="ac-btn ac-btn-ghost"
              onClick={() => {
                setInviteOpen(false);
                setInviteLink("");
              }}
            >
              Close
            </button>
            <button type="submit" form="invite-member" className="ac-btn ac-btn-primary" disabled={!inviteEmail.trim()}>
              Send invitation
            </button>
          </>
        }
      >
        <form id="invite-member" onSubmit={invite} className="ac-col">
          <Field label="Email address" hint="The invitation only works for this address.">
            <input
              className="ac-input"
              type="email"
              value={inviteEmail}
              onChange={(event) => setInviteEmail(event.target.value)}
              autoFocus
            />
          </Field>
          <Field label="Role">
            <select className="ac-select" value={inviteRole} onChange={(event) => setInviteRole(event.target.value as typeof inviteRole)}>
              <option value="member">Member — full access to the workspace</option>
              <option value="guest">Guest — limited access</option>
              {current?.role === "owner" && <option value="admin">Admin — can manage members and settings</option>}
            </select>
          </Field>

          {inviteLink && (
            <Field label="Invitation link" hint="Copy this and send it however you like.">
              <input className="ac-input" readOnly value={inviteLink} onFocus={(event) => event.target.select()} />
            </Field>
          )}
        </form>
      </Modal>
    </div>
  );
}
