import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { CalendarDays, FolderOpen, Link2, Unlink } from "lucide-react";
import { googleApi, type GoogleStatus } from "../../api/index.js";
import { Alert, LoadingBlock } from "../ui/index.js";

/**
 * Connect, inspect and disconnect the Google link.
 *
 * Also reads the result of the OAuth round trip: the callback redirects back
 * here with ?google=connected or ?google=error, which is the only channel a
 * browser redirect has for telling the page how it went.
 */
export default function GoogleConnectionPanel() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [status, setStatus] = useState<GoogleStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setStatus(await googleApi.status());
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not read the Google connection.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const outcome = searchParams.get("google");
    if (!outcome) return;

    if (outcome === "connected") setNotice("Google account connected.");
    else if (outcome === "denied") setError("The Google consent screen was cancelled.");
    else if (outcome === "error") setError(searchParams.get("reason") || "Connecting to Google did not complete.");

    setSearchParams({}, { replace: true });
    void load();
  }, [searchParams, setSearchParams, load]);

  async function connect() {
    setBusy(true);
    setError("");
    try {
      const { url } = await googleApi.authorizeUrl();
      // A full navigation, not a popup: popups get blocked, and the consent
      // screen refuses to render in an iframe.
      window.location.assign(url);
    } catch (connectError) {
      setError(connectError instanceof Error ? connectError.message : "Could not start the Google connection.");
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    setError("");
    try {
      await googleApi.disconnect();
      setNotice("Google account disconnected.");
      await load();
    } catch (disconnectError) {
      setError(disconnectError instanceof Error ? disconnectError.message : "Could not disconnect.");
    } finally {
      setBusy(false);
    }
  }

  async function toggleSync(next: boolean) {
    setError("");
    try {
      await googleApi.setCalendarSync(next);
      setStatus((existing) => (existing ? { ...existing, calendarSyncEnabled: next } : existing));
    } catch (toggleError) {
      setError(toggleError instanceof Error ? toggleError.message : "Could not change that setting.");
    }
  }

  if (loading) return <LoadingBlock rows={2} />;

  return (
    <div className="ac-col">
      {notice && <Alert tone="success" onDismiss={() => setNotice("")}>{notice}</Alert>}
      {error && <Alert tone="danger" onDismiss={() => setError("")}>{error}</Alert>}

      {!status?.configured ? (
        <Alert tone="warning">
          Google is not configured on this server. Set <code>GOOGLE_CLIENT_ID</code> and{" "}
          <code>GOOGLE_CLIENT_SECRET</code> to enable Calendar, Drive and Google sign-in.
        </Alert>
      ) : !status.connected ? (
        <>
          <p className="ac-muted" style={{ margin: 0, lineHeight: 1.65 }}>
            Connect Google to mirror your scheduled meetings into Google Calendar, see your Google events on the
            Calendar page, and save meeting notes to Drive. AuraClave only ever sees files it creates itself.
          </p>
          <div>
            <button type="button" className="ac-btn ac-btn-primary" onClick={() => void connect()} disabled={busy}>
              <Link2 size={15} />
              {busy ? "Opening Google…" : "Connect Google"}
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="ac-list-row">
            <div className="ac-grow">
              <b>{status.email}</b>
              <div className="ac-small ac-dim">
                Connected
                {status.lastCalendarSyncAt
                  ? ` · last calendar sync ${new Date(status.lastCalendarSyncAt).toLocaleString()}`
                  : ""}
              </div>
            </div>
            <button type="button" className="ac-btn ac-btn-danger ac-btn-sm" onClick={() => void disconnect()} disabled={busy}>
              <Unlink size={14} />
              Disconnect
            </button>
          </div>

          <div className="ac-list">
            <div className="ac-list-row">
              <CalendarDays size={15} className="ac-dim" />
              <div className="ac-grow">
                <b>Calendar</b>
                <div className="ac-small ac-dim">
                  {status.canUseCalendar
                    ? "Scheduled meetings are mirrored to your Google Calendar."
                    : "Not granted. Reconnect to allow it."}
                </div>
              </div>
              {status.canUseCalendar && (
                <label className="ac-row" style={{ cursor: "pointer", gap: 8 }}>
                  <input
                    type="checkbox"
                    checked={status.calendarSyncEnabled}
                    onChange={(event) => void toggleSync(event.target.checked)}
                  />
                  <span className="ac-small">Sync on</span>
                </label>
              )}
            </div>

            <div className="ac-list-row">
              <FolderOpen size={15} className="ac-dim" />
              <div className="ac-grow">
                <b>Drive</b>
                <div className="ac-small ac-dim">
                  {status.canUseDrive
                    ? "Save meeting notes and transcripts to Drive from Meeting history."
                    : "Not granted. Reconnect to allow it."}
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
