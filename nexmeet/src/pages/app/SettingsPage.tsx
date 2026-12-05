import { useCallback, useEffect, useState } from "react";
import { Bot, KeyRound, Mail, Server, ShieldCheck, UserPlus, Users } from "lucide-react";
import { useAuth } from "../../contexts/AuthContext";
import { useWorkspace } from "../../contexts/WorkspaceContext";
import { useTheme } from "../../contexts/ThemeContext";
import QRCode from "qrcode";
import {
  authApi,
  healthApi,
  mfaApi,
  workspaceApi,
  type WorkspaceMemberSummary
} from "../../api/index.js";
import { Alert, Avatar, Field, LoadingBlock, Modal } from "../../components/ui/index.js";
import InviteMemberModal, { type InviteResult, type InviteRole } from "../../components/forms/InviteMemberModal.js";
import GoogleConnectionPanel from "../../components/forms/GoogleConnectionPanel.js";

type Tab = "profile" | "connections" | "notifications" | "ai" | "workspace" | "server";

export default function SettingsPage() {
  const { user, settings, updateProfile, updateSettings, refresh } = useAuth();
  const { current } = useWorkspace();
  const { theme, setTheme } = useTheme();

  // Deep links decide which tab opens. Google's callback lands here with
  // ?google=..., and other pages link in with ?tab=... — without this they
  // would all dump the person on Profile, with the thing they came for on a
  // tab nobody told them to click.
  const [tab, setTab] = useState<Tab>(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.has("google")) return "connections";

    const requested = params.get("tab");
    const known: Tab[] = ["profile", "connections", "notifications", "ai", "workspace", "server"];
    return known.includes(requested as Tab) ? (requested as Tab) : "profile";
  });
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

  const [health, setHealth] = useState<Awaited<ReturnType<typeof healthApi.check>> | null>(null);
  const [loadingHealth, setLoadingHealth] = useState(false);

  // Two-step verification. The plain secret and the backup codes live in this
  // component only, and only until the person is done with them: the server
  // keeps the secret sealed and the codes hashed, so neither can be re-shown.
  const [enrolment, setEnrolment] = useState<{ secret: string; uri: string } | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [mfaCode, setMfaCode] = useState("");
  const [mfaPassword, setMfaPassword] = useState("");
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [mfaBusy, setMfaBusy] = useState(false);
  const [mfaError, setMfaError] = useState<string | null>(null);

  async function startMfa() {
    setMfaBusy(true);
    setMfaError(null);
    try {
      const result = await mfaApi.begin();
      setEnrolment(result);
      setQrDataUrl(await QRCode.toDataURL(result.uri, { margin: 1, width: 220 }));
    } catch (err) {
      setMfaError(err instanceof Error ? err.message : "Could not start setup.");
    } finally {
      setMfaBusy(false);
    }
  }

  async function confirmMfa() {
    setMfaBusy(true);
    setMfaError(null);
    try {
      const result = await mfaApi.confirm(mfaCode);
      setBackupCodes(result.backupCodes);
      setEnrolment(null);
      setQrDataUrl("");
      setMfaCode("");
      await refresh();
    } catch (err) {
      setMfaError(err instanceof Error ? err.message : "That code was not accepted.");
    } finally {
      setMfaBusy(false);
    }
  }

  async function disableMfa() {
    setMfaBusy(true);
    setMfaError(null);
    try {
      await mfaApi.disable(mfaPassword);
      setMfaPassword("");
      await refresh();
    } catch (err) {
      setMfaError(err instanceof Error ? err.message : "Could not turn it off.");
    } finally {
      setMfaBusy(false);
    }
  }

  async function regenerateCodes() {
    setMfaBusy(true);
    setMfaError(null);
    try {
      const result = await mfaApi.regenerateBackupCodes(mfaPassword);
      setBackupCodes(result.backupCodes);
      setMfaPassword("");
    } catch (err) {
      setMfaError(err instanceof Error ? err.message : "Could not make new codes.");
    } finally {
      setMfaBusy(false);
    }
  }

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

  // Rethrows so the modal shows the failure next to the form. The modal keeps
  // itself open when the server hands back a link instead of sending an email.
  async function invite(email: string, role: InviteRole): Promise<InviteResult> {
    if (!current) throw new Error("Pick a workspace first.");
    setError("");
    const result = await workspaceApi.invite(current.id, { email, role });
    setNotice(
      !result.emailSent && result.inviteLink
        ? "Email is not configured on this server, so copy this link and send it yourself."
        : `Invitation sent to ${result.email}.`
    );
    await loadMembers();
    return result;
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
    { key: "connections", label: "Connections" },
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

          <section className="ac-panel">
            <div className="ac-panel-head">
              <h2 className="ac-h3">
                <ShieldCheck size={15} style={{ verticalAlign: "-2px", marginRight: 6 }} />
                Two-step verification
              </h2>
              {user?.mfaEnabled && <span className="ac-badge">On</span>}
            </div>
            <div className="ac-panel-body">
              {mfaError && <Alert tone="danger">{mfaError}</Alert>}

              {backupCodes.length > 0 ? (
                <>
                  <Alert tone="warning">
                    Save these now. Each one signs you in once if you lose your phone, and they cannot be shown
                    again — only hashes are stored.
                  </Alert>
                  <div className="mfa-codes">
                    {backupCodes.map((code) => (
                      <code key={code}>{code}</code>
                    ))}
                  </div>
                  <div className="ac-row" style={{ marginTop: 12 }}>
                    <button
                      type="button"
                      className="ac-btn ac-btn-outline ac-btn-sm"
                      onClick={() => void navigator.clipboard?.writeText(backupCodes.join("\n"))}
                    >
                      Copy all
                    </button>
                    <button type="button" className="ac-btn ac-btn-primary ac-btn-sm" onClick={() => setBackupCodes([])}>
                      I have saved them
                    </button>
                  </div>
                </>
              ) : enrolment ? (
                <>
                  <p className="ac-muted">
                    Scan this with Google Authenticator, Authy or any TOTP app, then enter the six-digit code it
                    shows.
                  </p>
                  {qrDataUrl && <img className="mfa-qr" src={qrDataUrl} alt="Two-factor QR code" />}
                  <p className="ac-small ac-dim">
                    Cannot scan? Enter this key by hand: <code>{enrolment.secret}</code>
                  </p>
                  <form
                    className="ac-row"
                    style={{ marginTop: 10 }}
                    onSubmit={(event) => {
                      event.preventDefault();
                      void confirmMfa();
                    }}
                  >
                    <input
                      className="ac-input"
                      value={mfaCode}
                      onChange={(event) => setMfaCode(event.target.value)}
                      placeholder="123456"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      style={{ maxWidth: 140 }}
                    />
                    <button className="ac-btn ac-btn-primary ac-btn-sm" disabled={mfaBusy}>
                      {mfaBusy ? "Checking…" : "Turn on"}
                    </button>
                    <button
                      type="button"
                      className="ac-btn ac-btn-outline ac-btn-sm"
                      onClick={() => {
                        setEnrolment(null);
                        setQrDataUrl("");
                        setMfaCode("");
                        setMfaError(null);
                      }}
                    >
                      Cancel
                    </button>
                  </form>
                </>
              ) : user?.mfaEnabled ? (
                <>
                  <p className="ac-muted">
                    Your account asks for a code from your authenticator app at sign-in. Turning this off needs your
                    password.
                  </p>
                  <form
                    className="ac-row"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void disableMfa();
                    }}
                  >
                    <input
                      className="ac-input"
                      type="password"
                      value={mfaPassword}
                      onChange={(event) => setMfaPassword(event.target.value)}
                      placeholder="Your password"
                      autoComplete="current-password"
                      style={{ maxWidth: 220 }}
                    />
                    <button className="ac-btn ac-btn-outline ac-btn-sm" disabled={mfaBusy}>
                      Turn off
                    </button>
                    <button
                      type="button"
                      className="ac-btn ac-btn-outline ac-btn-sm"
                      disabled={mfaBusy}
                      onClick={() => void regenerateCodes()}
                    >
                      New backup codes
                    </button>
                  </form>
                </>
              ) : (
                <>
                  <p className="ac-muted">
                    A password alone can be guessed, reused or phished. With this on, signing in also needs a code
                    from your phone.
                  </p>
                  <button
                    type="button"
                    className="ac-btn ac-btn-primary ac-btn-sm"
                    disabled={mfaBusy}
                    onClick={() => void startMfa()}
                  >
                    {mfaBusy ? "Preparing…" : "Set up two-step verification"}
                  </button>
                </>
              )}
            </div>
          </section>
        </div>
      )}

      {tab === "connections" && (
        <section className="ac-panel">
          <div className="ac-panel-head">
            <h2 className="ac-h3">Connected accounts</h2>
          </div>
          <div className="ac-panel-body">
            <GoogleConnectionPanel />
          </div>
        </section>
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

      <InviteMemberModal
        open={inviteOpen}
        canInviteAdmins={current?.role === "owner"}
        onClose={() => setInviteOpen(false)}
        onInvite={invite}
      />
    </div>
  );
}
