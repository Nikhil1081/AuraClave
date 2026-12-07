import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, ArrowRight, Eye, EyeOff, LockKeyhole, Mail, UserRound } from "lucide-react";
import Brand from "../components/Brand";
import { useAuth } from "../contexts/AuthContext";
import { authApi, googleApi } from "../api/index.js";
import GoogleButton from "../components/forms/GoogleButton";

export default function Auth() {
  const [mode, setMode] = useState<"login" | "signup" | "forgot" | "mfa">("login");
  /** Opaque, server-issued. Held only until the code is accepted. */
  const [challenge, setChallenge] = useState("");
  const [mfaCode, setMfaCode] = useState("");
  /** Only ever set when the server has no SMTP and hands the link back. */
  const [resetLink, setResetLink] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { signIn, signUp, completeMfa, refresh: refreshSession } = useAuth();
  /** Guards against the handoff code being redeemed twice in StrictMode. */
  const redeeming = useRef(false);
  // Protected stashes where the user was headed, so sign-in returns them there.
  const destination = (location.state as { from?: string } | null)?.from ?? "/app";

  // Google sends the browser back to /auth carrying a one-time code. Trade it
  // for a session straight away, then strip it from the URL so it is not left
  // sitting in history even though it is already spent.
  useEffect(() => {
    const code = searchParams.get("code");
    const outcome = searchParams.get("google");

    if (outcome === "denied") {
      setMessage("Google sign-in was cancelled.");
      setSearchParams({}, { replace: true });
      return;
    }
    if (outcome === "error") {
      setMessage(searchParams.get("reason") || "Google sign-in did not complete.");
      setSearchParams({}, { replace: true });
      return;
    }
    if (outcome !== "signin" || !code || redeeming.current) return;

    redeeming.current = true;
    setBusy(true);
    void (async () => {
      try {
        await googleApi.completeSignIn(code);
        await refreshSession();
        setSearchParams({}, { replace: true });
        navigate(destination, { replace: true });
      } catch (error) {
        setMessage(error instanceof Error ? error.message : "Google sign-in did not complete.");
        setSearchParams({}, { replace: true });
        redeeming.current = false;
      } finally {
        setBusy(false);
      }
    })();
  }, [searchParams, setSearchParams, navigate, destination, refreshSession]);

  async function startGoogle() {
    setMessage("");
    try {
      const { url } = await googleApi.signInUrl();
      window.location.assign(url);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Google sign-in is not available right now.");
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setMessage("");
    setBusy(true);

    try {
      if (mode === "forgot") {
        const result = await authApi.forgotPassword(email);
        // The server answers the same way whether or not the address exists,
        // so this message must not imply that it does.
        setMessage(result.message || "If that address has an account, a reset link is on its way.");
        // Without SMTP the API returns the link so the flow is still usable.
        setResetLink(result.resetLink ?? "");
      } else if (mode === "signup") {
        await signUp({ email, password, fullName: name });
        navigate(destination, { replace: true });
      } else if (mode === "mfa") {
        const result = await completeMfa(challenge, mfaCode);
        if (typeof result.backupCodesRemaining === "number" && result.backupCodesRemaining <= 3) {
          // They used a recovery code and are running low. Say so now; after
          // the redirect there is nowhere natural to mention it.
          window.sessionStorage.setItem("auraclave.backupCodesLow", String(result.backupCodesRemaining));
        }
        navigate(destination, { replace: true });
      } else {
        const outcome = await signIn(email, password);
        if (outcome.mfaRequired) {
          setChallenge(outcome.challenge);
          setMfaCode("");
          setMode("mfa");
          setMessage("");
          return;
        }
        navigate(destination, { replace: true });
      }
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-layout">
      <div className="auth-visual">
        <div className="visual-orb orb-one" />
        <div className="visual-orb orb-two" />
        <Brand />
        <div className="visual-copy">
          <div className="eyebrow">MEET WITHOUT LIMITS</div>
          <h1>
            Good ideas
            <br />
            <span>sound better</span>
            <br />
            together.
          </h1>
          <p>Clear conversations. Focused collaboration. One space for your team.</p>
          <div className="visual-foot">
            <span className="status-dot" /> Your next great conversation starts here.
          </div>
        </div>
      </div>
      <div className="auth-panel">
        <Link to="/" className="back-link">
          <ArrowLeft size={16} /> Back to home
        </Link>
        <div className="auth-form-wrap">
          <div className="eyebrow">WELCOME TO AURACLAVE</div>
          <h2>
            {mode === "login"
              ? "Welcome back"
              : mode === "signup"
                ? "Create your account"
                : mode === "mfa"
                  ? "Two-step verification"
                  : "Reset your password"}
          </h2>
          <p className="muted">
            {mode === "login"
              ? "Sign in to pick up where you left off."
              : mode === "signup"
                ? "A better way to bring people together."
                : mode === "mfa"
                  ? "Enter the six-digit code from your authenticator app, or one of your backup codes."
                  : "Enter your email address and we will send you a link to set a new password. If you signed up with Google, sign in with Google instead \u2014 you do not need a password at all."}
          </p>
          <form onSubmit={submit} className="form-stack">
            {mode === "signup" && (
              <label>
                Full name
                <div className="input-wrap">
                  <UserRound size={17} />
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Your name"
                    required
                  />
                </div>
              </label>
            )}
            {mode !== "mfa" && (
            <label>
              Email address
              <div className="input-wrap">
                <Mail size={17} />
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@company.com"
                  required
                />
              </div>
            </label>
            )}

            {mode === "mfa" && (
              <label>
                Verification code
                <div className="input-wrap">
                  <LockKeyhole size={17} />
                  <input
                    type="text"
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value)}
                    placeholder="123456"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    autoFocus
                    required
                  />
                </div>
              </label>
            )}

            {mode !== "forgot" && mode !== "mfa" && (
            <label>
              Password
              <div className="input-wrap">
                <LockKeyhole size={17} />
                <input
                  type={show ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 6 characters"
                  minLength={6}
                  required
                />
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => setShow(!show)}
                  aria-label="Toggle password visibility"
                >
                  {show ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
            </label>
            )}

            {mode === "login" && (
              <button
                type="button"
                className="auth-link-button"
                onClick={() => {
                  setMode("forgot");
                  setMessage("");
                  setResetLink("");
                }}
              >
                Forgot your password?
              </button>
            )}
            {message && <div className="notice">{message}</div>}
            {resetLink && (
              <div className="notice">
                Email is not configured on this server yet, so here is the link directly.{" "}
                <a href={resetLink}>Set a new password</a>
              </div>
            )}
            <button className="button primary full" disabled={busy}>
              {busy
                ? "Please wait…"
                : mode === "login"
                  ? "Sign in"
                  : mode === "signup"
                    ? "Create account"
                    : mode === "mfa"
                      ? "Verify and sign in"
                      : "Send reset link"}{" "}
              <ArrowRight size={17} />
            </button>
          </form>

          {mode !== "forgot" && mode !== "mfa" && (
            <GoogleButton
              label={mode === "login" ? "Sign in with Google" : "Sign up with Google"}
              disabled={busy}
              onClick={startGoogle}
            />
          )}
          <p className="switch-auth">
            {mode === "mfa" ? (
              <>
                Lost your device?{" "}
                <button
                  type="button"
                  onClick={() => {
                    setMode("login");
                    setChallenge("");
                    setMfaCode("");
                    setMessage("");
                  }}
                >
                  Start again
                </button>
              </>
            ) : mode === "forgot" ? (
              <>
                Remembered it?{" "}
                <button
                  type="button"
                  onClick={() => {
                    setMode("login");
                    setMessage("");
                    setResetLink("");
                  }}
                >
                  Back to sign in
                </button>
              </>
            ) : (
              <>
                {mode === "login" ? "New to AuraClave?" : "Already have an account?"}{" "}
                <button
                  type="button"
                  onClick={() => {
                    setMode(mode === "login" ? "signup" : "login");
                    setMessage("");
                  }}
                >
                  {mode === "login" ? "Create an account" : "Sign in"}
                </button>
              </>
            )}
          </p>
        </div>
        <div className="auth-legal">By continuing, you agree to use AuraClave responsibly.</div>
      </div>
    </main>
  );
}
