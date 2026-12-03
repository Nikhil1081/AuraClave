import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import Brand from "../components/Brand";
import { authApi } from "../api/index.js";

export default function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const token = searchParams.get("token") ?? "";
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (password !== confirm) {
      setError("Those two passwords do not match.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await authApi.resetPassword({ token, password });
      navigate("/app");
    } catch (resetError) {
      setError(resetError instanceof Error ? resetError.message : "Could not reset your password.");
    } finally {
      setSaving(false);
    }
  }

  if (!token) {
    return (
      <div className="center-page">
        <div className="setup-card">
          <Brand />
          <h2>This link is incomplete</h2>
          <p className="muted">Request a new password reset email and use the link from it.</p>
          <Link className="button primary full" to="/auth">
            Back to sign in
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="center-page">
      <div className="setup-card">
        <Brand />
        <h2>Choose a new password</h2>
        <p className="muted">At least 8 characters, including a letter and a number.</p>

        <form onSubmit={submit} className="form-stack" style={{ marginTop: 20 }}>
          {error && <div className="notice">{error}</div>}
          <label>
            New password
            <div className="input-wrap">
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="new-password"
                autoFocus
              />
            </div>
          </label>
          <label>
            Confirm password
            <div className="input-wrap">
              <input
                type="password"
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
                autoComplete="new-password"
              />
            </div>
          </label>
          <button type="submit" className="button primary full" disabled={saving || !password}>
            {saving ? "Saving…" : "Set new password"}
          </button>
        </form>
      </div>
    </div>
  );
}
