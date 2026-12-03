import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { CheckCircle2, LoaderCircle } from "lucide-react";
import Brand from "../components/Brand";
import { useAuth } from "../contexts/AuthContext";
import { useWorkspace } from "../contexts/WorkspaceContext";
import { workspaceApi } from "../api/index.js";

/**
 * Accepts a workspace invitation.
 *
 * The invitation is bound to the email it was sent to, so this reports the
 * mismatch clearly rather than failing silently when the wrong account is
 * signed in.
 */
export default function InvitePage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { reload } = useWorkspace();
  const [state, setState] = useState<"working" | "done" | "error">("working");
  const [message, setMessage] = useState("");
  const [workspaceName, setWorkspaceName] = useState("");

  useEffect(() => {
    const token = searchParams.get("token");
    if (!token) {
      setState("error");
      setMessage("That invitation link is missing its token.");
      return;
    }

    let active = true;
    workspaceApi
      .acceptInvitation(token)
      .then(async (workspace) => {
        if (!active) return;
        setWorkspaceName(workspace.name);
        setState("done");
        await reload();
        window.setTimeout(() => navigate("/app"), 1500);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setState("error");
        setMessage(error instanceof Error ? error.message : "That invitation could not be accepted.");
      });

    return () => {
      active = false;
    };
  }, [searchParams, navigate, reload]);

  return (
    <div className="center-page">
      <div className="setup-card">
        <Brand />
        {state === "working" && (
          <>
            <h2>Accepting your invitation</h2>
            <p className="muted">
              <LoaderCircle size={15} className="spin" style={{ verticalAlign: "-2px", marginRight: 6 }} />
              One moment…
            </p>
          </>
        )}
        {state === "done" && (
          <>
            <h2>
              <CheckCircle2 size={20} style={{ verticalAlign: "-3px", marginRight: 8, color: "#45c48c" }} />
              You are in
            </h2>
            <p className="muted">Welcome to {workspaceName}. Taking you there now…</p>
          </>
        )}
        {state === "error" && (
          <>
            <h2>That did not work</h2>
            <p className="muted">{message}</p>
            {user && <p className="muted" style={{ fontSize: 12 }}>You are signed in as {user.email}.</p>}
            <Link className="button primary full" to="/app">
              Go to AuraClave
            </Link>
          </>
        )}
      </div>
    </div>
  );
}
