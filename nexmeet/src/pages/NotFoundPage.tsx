import { Link } from "react-router-dom";
import Brand from "../components/Brand";
import { useAuth } from "../contexts/AuthContext";

export default function NotFoundPage() {
  const { user } = useAuth();

  return (
    <div className="center-page">
      <div className="setup-card">
        <Brand />
        <h2>There is nothing here</h2>
        <p className="muted">That link does not point at a page in AuraClave.</p>
        <Link className="button primary full" to={user ? "/app" : "/"}>
          {user ? "Back to AuraClave" : "Back to the home page"}
        </Link>
      </div>
    </div>
  );
}
