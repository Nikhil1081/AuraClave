import { Navigate, useLocation } from "react-router-dom";
import { LoaderCircle } from "lucide-react";
import { useAuth } from "../contexts/AuthContext";

export default function Protected({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="loading-screen">
        <LoaderCircle className="spin" /> Loading AuraClave…
      </div>
    );
  }

  // Remember where they were headed so sign-in can send them back there.
  if (!user) return <Navigate to="/auth" replace state={{ from: location.pathname }} />;

  return <>{children}</>;
}
