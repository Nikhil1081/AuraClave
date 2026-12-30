import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { CheckCircle2, LoaderCircle } from "lucide-react";
import Brand from "../components/Brand";
import { authApi } from "../api/index.js";

export default function VerifyEmailPage() {
  const [searchParams] = useSearchParams();
  const [state, setState] = useState<"working" | "done" | "error">("working");
  const [message, setMessage] = useState("");

  useEffect(() => {
    const token = searchParams.get("token");
    if (!token) {
      setState("error");
      setMessage("That confirmation link is missing its token.");
      return;
    }

    let active = true;
    authApi
      .verifyEmail(token)
      .then(() => active && setState("done"))
      .catch((error: unknown) => {
        if (!active) return;
        setState("error");
        setMessage(error instanceof Error ? error.message : "That link could not be used.");
      });

    return () => {
      active = false;
    };
  }, [searchParams]);

  return (
    <div className="center-page">
      <div className="setup-card">
        <Brand />
        {state === "working" && (
          <h2>
            <LoaderCircle size={18} className="spin" style={{ verticalAlign: "-3px", marginRight: 8 }} />
            Confirming your email
          </h2>
        )}
        {state === "done" && (
          <>
            <h2>
              <CheckCircle2 size={20} style={{ verticalAlign: "-3px", marginRight: 8, color: "rgb(var(--rgb-leaf-400))" }} />
              Email confirmed
            </h2>
            <p className="muted">Thanks — that is all set.</p>
          </>
        )}
        {state === "error" && (
          <>
            <h2>That link did not work</h2>
            <p className="muted">{message}</p>
            <p className="muted" style={{ fontSize: 12 }}>
              You can request a new confirmation email from Settings.
            </p>
          </>
        )}
        <Link className="button primary full" to="/app">
          Go to AuraClave
        </Link>
      </div>
    </div>
  );
}
