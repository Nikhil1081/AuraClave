import { useCallback, useEffect, useMemo, useState } from "react";
import { Building2, ShieldCheck, Users } from "lucide-react";
import {
  platformApi,
  type PlatformActivityRow,
  type PlatformOrgRow,
  type PlatformOverview,
  type PlatformUserRow
} from "../../api/index.js";
import { Alert, LoadingBlock, RelativeTime, Stat } from "../../components/ui/index.js";
import { useAuth } from "../../contexts/AuthContext.js";

type Tab = "overview" | "users" | "organisations" | "activity";

const TABS: { key: Tab; label: string }[] = [
  { key: "overview", label: "Overview" },
  { key: "users", label: "Users" },
  { key: "organisations", label: "Organisations" },
  { key: "activity", label: "Sign-in activity" }
];

const ACTION_LABELS: Record<string, string> = {
  "auth.login": "Signed in",
  "auth.register": "Registered",
  "auth.logout_all": "Signed out everywhere",
  "auth.password_changed": "Changed password",
  "auth.password_reset_requested": "Requested password reset",
  "auth.password_reset_completed": "Completed password reset"
};

/**
 * Operator console. Reporting across every organisation on the instance, for
 * whoever is named in PLATFORM_ADMIN_EMAILS on the server.
 *
 * It shows counts and sign-in records, never customer content: no messages,
 * transcripts, recordings or files. The server enforces that; this page could
 * not show them if it tried.
 */
export default function PlatformPage() {
  const { isPlatformAdmin } = useAuth();
  const [tab, setTab] = useState<Tab>("overview");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);

  const [overview, setOverview] = useState<PlatformOverview | null>(null);
  const [signups, setSignups] = useState<{ date: string; count: number }[]>([]);
  const [users, setUsers] = useState<PlatformUserRow[]>([]);
  const [orgs, setOrgs] = useState<PlatformOrgRow[]>([]);
  const [activity, setActivity] = useState<PlatformActivityRow[]>([]);
  const [search, setSearch] = useState("");
  /** Shown once, for the operator to pass on. Never persisted anywhere. */
  const [resetLink, setResetLink] = useState<{ email: string; link: string } | null>(null);

  async function issueReset(row: PlatformUserRow) {
    setError(null);
    try {
      const result = await platformApi.issueResetLink(row.id);
      setResetLink({ email: result.email, link: result.link });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create a reset link.");
    }
  }

  const load = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      if (tab === "overview") {
        const [summary, daily] = await Promise.all([platformApi.overview(), platformApi.signups()]);
        setOverview(summary);
        setSignups(daily.signupsPerDay);
      } else if (tab === "users") {
        setUsers(await platformApi.users(search));
      } else if (tab === "organisations") {
        setOrgs(await platformApi.organisations());
      } else {
        setActivity(await platformApi.activity());
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load that.");
    } finally {
      setBusy(false);
    }
  }, [tab, search]);

  useEffect(() => {
    void load();
  }, [load]);

  const peakSignups = useMemo(() => Math.max(1, ...signups.map((row) => row.count)), [signups]);

  if (!isPlatformAdmin) {
    return (
      <div className="ac-page">
        <Alert tone="warning">This area is for platform administrators.</Alert>
      </div>
    );
  }

  return (
    <div className="ac-page">
      <h1 className="ac-h1">
        <ShieldCheck size={20} style={{ verticalAlign: "-3px", marginRight: 8 }} />
        Platform console
      </h1>
      <p className="ac-muted" style={{ marginTop: 4 }}>
        Every organisation on this instance. Counts and sign-in records only — no messages, transcripts, recordings
        or files. Each view you open is written to the audit log.
      </p>

      <div className="ac-row" style={{ gap: 8, margin: "20px 0", flexWrap: "wrap" }}>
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

      {error && <Alert tone="danger">{error}</Alert>}

      {resetLink && (
        <Alert tone="warning">
          <strong>Reset link for {resetLink.email}</strong>
          <p className="ac-small" style={{ margin: "6px 0" }}>
            Single use, expires in an hour. Completing it signs that account out everywhere. Send it only to the
            person who asked, and only by a channel you trust.
          </p>
          <code className="platform-reset-link">{resetLink.link}</code>
          <div className="ac-row" style={{ marginTop: 10 }}>
            <button
              type="button"
              className="ac-btn ac-btn-outline ac-btn-sm"
              onClick={() => void navigator.clipboard?.writeText(resetLink.link)}
            >
              Copy
            </button>
            <button type="button" className="ac-btn ac-btn-outline ac-btn-sm" onClick={() => setResetLink(null)}>
              Done
            </button>
          </div>
        </Alert>
      )}
      {busy && <LoadingBlock rows={4} />}

      {!busy && tab === "overview" && overview && (
        <>
          <div className="ac-stat-grid">
            <Stat value={overview.users.total} label="Users" />
            <Stat value={`+${overview.users.newThisWeek}`} label="New users this week" />
            <Stat value={overview.workspaces.total} label="Organisations" />
            <Stat value={`+${overview.workspaces.newThisWeek}`} label="New orgs this week" />
            <Stat value={overview.loginsThisWeek} label="Sign-ins this week" />
            <Stat value={overview.meetingsLast30Days} label="Meetings (30 days)" />
            <Stat value={overview.messagesLast30Days} label="Messages (30 days)" />
          </div>

          <section className="ac-panel" style={{ marginTop: 20 }}>
            <div className="ac-panel-head">
              <h2 className="ac-h3">Signups, last 30 days</h2>
            </div>
            <div className="ac-panel-body">
              {signups.length === 0 ? (
                <p className="ac-muted">No signups in the last 30 days.</p>
              ) : (
                <div className="platform-spark">
                  {signups.map((row) => (
                    <div key={row.date} className="platform-spark-col" title={`${row.date}: ${row.count}`}>
                      <div
                        className="platform-spark-bar"
                        style={{ height: `${Math.round((row.count / peakSignups) * 100)}%` }}
                      />
                      <span className="platform-spark-label">{row.date.slice(5)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </>
      )}

      {!busy && tab === "users" && (
        <section className="ac-panel">
          <div className="ac-panel-head">
            <h2 className="ac-h3">
              <Users size={15} style={{ verticalAlign: "-2px", marginRight: 6 }} />
              Users
            </h2>
            <input
              className="ac-input ac-input-sm"
              placeholder="Search name or email…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              style={{ maxWidth: 260 }}
            />
          </div>
          <div className="ac-panel-body">
            {users.length === 0 ? (
              <p className="ac-muted">No users match that.</p>
            ) : (
              <div className="ac-table-wrap">
                <table className="ac-table">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Email</th>
                      <th>Verified</th>
                      <th>Joined</th>
                      <th>Last sign-in</th>
                      <th>Orgs</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {users.map((row) => (
                      <tr key={row.id}>
                        <td>{row.fullName}</td>
                        <td className="ac-dim">{row.email}</td>
                        <td>{row.emailVerified ? "Yes" : "No"}</td>
                        <td><RelativeTime value={row.createdAt} /></td>
                        <td>{row.lastLoginAt ? <RelativeTime value={row.lastLoginAt} /> : <span className="ac-dim">Never</span>}</td>
                        <td>{row.workspaces}</td>
                        <td>
                          <button
                            type="button"
                            className="ac-btn ac-btn-outline ac-btn-sm"
                            onClick={() => void issueReset(row)}
                          >
                            Reset link
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      )}

      {!busy && tab === "organisations" && (
        <section className="ac-panel">
          <div className="ac-panel-head">
            <h2 className="ac-h3">
              <Building2 size={15} style={{ verticalAlign: "-2px", marginRight: 6 }} />
              Organisations
            </h2>
          </div>
          <div className="ac-panel-body">
            {orgs.length === 0 ? (
              <p className="ac-muted">No organisations yet.</p>
            ) : (
              <div className="ac-table-wrap">
                <table className="ac-table">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Owner</th>
                      <th>Members</th>
                      <th>Meetings</th>
                      <th>Created</th>
                    </tr>
                  </thead>
                  <tbody>
                    {orgs.map((row) => (
                      <tr key={row.id}>
                        <td>{row.name}</td>
                        <td className="ac-dim">{row.owner ? `${row.owner.fullName} · ${row.owner.email}` : "—"}</td>
                        <td>{row.members}</td>
                        <td>{row.meetings}</td>
                        <td><RelativeTime value={row.createdAt} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      )}

      {!busy && tab === "activity" && (
        <section className="ac-panel">
          <div className="ac-panel-head">
            <h2 className="ac-h3">Sign-in activity</h2>
          </div>
          <div className="ac-panel-body">
            {activity.length === 0 ? (
              <p className="ac-muted">Nothing recorded yet.</p>
            ) : (
              <div className="ac-table-wrap">
                <table className="ac-table">
                  <thead>
                    <tr>
                      <th>When</th>
                      <th>Who</th>
                      <th>Event</th>
                      <th>IP</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activity.map((row) => (
                      <tr key={row.id}>
                        <td><RelativeTime value={row.at} /></td>
                        <td>{row.actor ? `${row.actor.fullName} · ${row.actor.email}` : <span className="ac-dim">Deleted user</span>}</td>
                        <td>{ACTION_LABELS[row.action] ?? row.action}</td>
                        <td className="ac-dim">{row.ip ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
