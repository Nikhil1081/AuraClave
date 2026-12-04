import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, ArrowRight, Eye, EyeOff, LockKeyhole, Mail, UserRound } from "lucide-react";
import Brand from "../components/Brand";
import { useAuth } from "../contexts/AuthContext";
import { googleApi } from "../api/index.js";
import GoogleButton from "../components/forms/GoogleButton";

export default function Auth() {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { signIn, signUp, refresh: refreshSession } = useAuth();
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
      if (mode === "signup") {
        await signUp({ email, password, fullName: name });
        navigate(destination, { replace: true });
      } else {
        await signIn(email, password);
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
          <h2>{mode === "login" ? "Welcome back" : "Create your account"}</h2>
          <p className="muted">
            {mode === "login" ? "Sign in to pick up where you left off." : "A better way to bring people together."}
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
            {message && <div className="notice">{message}</div>}
            <button className="button primary full" disabled={busy}>
              {busy ? "Please wait…" : mode === "login" ? "Sign in" : "Create account"}{" "}
              <ArrowRight size={17} />
            </button>
          </form>

          <GoogleButton
            label={mode === "login" ? "Sign in with Google" : "Sign up with Google"}
            disabled={busy}
            onClick={startGoogle}
          />
          <p className="switch-auth">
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
          </p>
        </div>
        <div className="auth-legal">By continuing, you agree to use AuraClave responsibly.</div>
      </div>
    </main>
  );
}
