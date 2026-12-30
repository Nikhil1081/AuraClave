import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { CheckCircle2, LoaderCircle, Users } from "lucide-react";
import Brand from "../components/Brand";
import { useAuth } from "../contexts/AuthContext";
import { useWorkspace } from "../contexts/WorkspaceContext";
import { workspaceApi } from "../api/index.js";

type Invitation = Awaited<ReturnType<typeof workspaceApi.previewInvitation>>;

/**
 * Decide on a workspace invitation.
 *
 * This page used to accept the moment it loaded. That made opening the
 * notification the same act as joining: no view of what the workspace was,
 * no way to decline, and no way back. An invitation is a question, so it is
 * now asked and answered here.
 *
 * The invitation is bound to the address it was sent to, so a mismatch is
 * reported before the person presses anything rather than after.
 */
export default function InvitePage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { reload } = useWorkspace();

  const token = searchParams.get("token") ?? "";
  const [invitation, setInvitation] = useState<Invitation | null>(null);
  const [phase, setPhase] = useState<"loading" | "deciding" | "accepted" | "declined" | "error">("loading");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!token) {
      setPhase("error");
      setMessage("That invitation link is missing its token.");
      return;
    }

    let active = true;
    void (async () => {
      try {
        const result = await workspaceApi.previewInvitation(token);
        if (!active) return;
        setInvitation(result);
        setPhase(result.status === "pending" ? "deciding" : "error");
        if (result.status !== "pending") {
          setMessage(
            result.status === "accepted"
              ? "You have already joined that workspace."
              : result.status === "declined"
                ? "You already turned this invitation down."
                : result.status === "revoked"
                  ? "That invitation was withdrawn."
                  : "That invitation has expired. Ask for a new one."
          );
        }
      } catch (error) {
        if (!active) return;
        setPhase("error");
        setMessage(error instanceof Error ? error.message : "That invitation link is not valid.");
      }
    })();

    return () => {
      active = false;
    };
  }, [token]);

  const accept = useCallback(async () => {
    setBusy(true);
    setMessage("");
    try {
      const workspace = await workspaceApi.acceptInvitation(token);
      setPhase("accepted");
      setInvitation((existing) => (existing ? { ...existing, workspaceName: workspace.name } : existing));
      await reload();
      window.setTimeout(() => navigate("/app"), 1400);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "That invitation could not be accepted.");
      setBusy(false);
    }
  }, [token, reload, navigate]);

  const decline = useCallback(async () => {
    setBusy(true);
    setMessage("");
    try {
      await workspaceApi.declineInvitation(token);
      setPhase("declined");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "That invitation could not be declined.");
      setBusy(false);
    }
  }, [token]);

  return (
    <div className="center-page">
      <div className="setup-card">
        <Brand />

        {phase === "loading" && (
          <>
            <h2>Checking your invitation</h2>
            <p className="muted">
              <LoaderCircle size={15} className="spin" style={{ verticalAlign: "-2px", marginRight: 6 }} />
              One moment…
            </p>
          </>
        )}

        {phase === "deciding" && invitation && (
          <>
            <h2>
              <Users size={19} style={{ verticalAlign: "-3px", marginRight: 8 }} />
              Join {invitation.workspaceName}?
            </h2>
            <p className="muted">
              {invitation.invitedBy} invited you to join as a {invitation.role}.
            </p>

            {!invitation.matchesSignedInAccount ? (
              <>
                <p className="notice">
                  This invitation was sent to {invitation.email}, but you are signed in as {user?.email}. Sign in with
                  that address to accept it.
                </p>
                <Link className="button primary full" to="/app">
                  Go to AuraClave
                </Link>
              </>
            ) : (
              <>
                {message && <p className="notice">{message}</p>}
                <button className="button primary full" onClick={() => void accept()} disabled={busy}>
                  {busy ? "Working…" : "Accept and join"}
                </button>
                <button className="button full" onClick={() => void decline()} disabled={busy}>
                  Decline
                </button>
              </>
            )}
          </>
        )}

        {phase === "accepted" && (
          <>
            <h2>
              <CheckCircle2 size={20} style={{ verticalAlign: "-3px", marginRight: 8, color: "rgb(var(--rgb-leaf-400))" }} />
              You are in
            </h2>
            <p className="muted">Welcome to {invitation?.workspaceName}. Taking you there now…</p>
          </>
        )}

        {phase === "declined" && (
          <>
            <h2>Invitation declined</h2>
            <p className="muted">
              {invitation?.invitedBy} has been told. You can be invited again later if you change your mind.
            </p>
            <Link className="button primary full" to="/app">
              Go to AuraClave
            </Link>
          </>
        )}

        {phase === "error" && (
          <>
            <h2>That did not work</h2>
            <p className="muted">{message}</p>
            {user && (
              <p className="muted" style={{ fontSize: 12 }}>
                You are signed in as {user.email}.
              </p>
            )}
            <Link className="button primary full" to="/app">
              Go to AuraClave
            </Link>
          </>
        )}
      </div>
    </div>
  );
}
