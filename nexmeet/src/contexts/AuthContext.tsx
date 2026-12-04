import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  ApiError,
  authApi,
  notificationApi,
  onForcedSignOut,
  tokens,
  type PublicUser,
  type UserSettings
} from "../api/index.js";
import { connectSocket, disconnectSocket } from "../lib/socket.js";

interface AuthValue {
  user: PublicUser | null;
  settings: UserSettings | null;
  /** True only while the first session check is in flight. */
  loading: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (input: { email: string; password: string; fullName: string }) => Promise<void>;
  signOut: () => Promise<void>;
  updateProfile: (input: { fullName?: string; avatarUrl?: string; title?: string }) => Promise<void>;
  updateSettings: (input: Partial<UserSettings>) => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  // Seeded from the cached user so a reload renders the shell immediately
  // instead of flashing the sign-in screen while /auth/me is in flight.
  const [user, setUser] = useState<PublicUser | null>(() => tokens.cachedUser<PublicUser>());
  const [settings, setSettings] = useState<UserSettings | null>(null);
  const [loading, setLoading] = useState(true);

  const loadSession = useCallback(async () => {
    if (!tokens.access()) {
      setUser(null);
      setSettings(null);
      setLoading(false);
      return;
    }

    try {
      const result = await authApi.me();
      setUser(result.user);
      setSettings(result.settings);
      tokens.cacheUser(result.user);
      connectSocket();
    } catch (error) {
      // A network blip must not sign anyone out; only a rejected session does.
      if (error instanceof ApiError && error.isUnauthorized) {
        tokens.clear();
        setUser(null);
        setSettings(null);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSession();
  }, [loadSession]);

  useEffect(() => {
    // Fired by the API client when a refresh fails and the session is over.
    return onForcedSignOut(() => {
      setUser(null);
      setSettings(null);
      disconnectSocket();
    });
  }, []);

  useEffect(() => {
    // Keep tabs in step: signing out in one signs out the others.
    function onStorage(event: StorageEvent) {
      if (event.key === "auraclave.accessToken" && !event.newValue) {
        setUser(null);
        setSettings(null);
        disconnectSocket();
      }
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const value = useMemo<AuthValue>(
    () => ({
      user,
      settings,
      loading,

      async signIn(email, password) {
        const session = await authApi.login({ email, password });
        setUser(session.user);
        connectSocket();
        const result = await authApi.me();
        setSettings(result.settings);
      },

      async signUp(input) {
        const result = await authApi.register(input);
        setUser(result.data.user);
        connectSocket();
        const me = await authApi.me();
        setSettings(me.settings);
      },

      async signOut() {
        disconnectSocket();
        await authApi.logout();
        setUser(null);
        setSettings(null);
      },

      async updateProfile(input) {
        const result = await authApi.updateProfile(input);
        setUser(result.user);
        tokens.cacheUser(result.user);
      },

      async updateSettings(input) {
        const updated = await notificationApi.updatePreferences(input);
        setSettings(updated);
      },

      refresh: loadSession
    }),
    [user, settings, loading, loadSession]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}
