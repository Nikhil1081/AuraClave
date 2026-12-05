import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  ApiError,
  authApi,
  mfaApi,
  notificationApi,
  onForcedSignOut,
  tokens,
  type PublicUser,
  type UserSettings
} from "../api/index.js";
import { connectSocket, disconnectSocket } from "../lib/socket.js";

interface AuthValue {
  user: PublicUser | null;
  /** Operator access, granted by deploy config rather than any workspace role. */
  isPlatformAdmin: boolean;
  settings: UserSettings | null;
  /** True only while the first session check is in flight. */
  loading: boolean;
  /** Resolves with mfaRequired when the account has a second factor. */
  signIn: (
    email: string,
    password: string
  ) => Promise<{ mfaRequired: true; challenge: string } | { mfaRequired: false }>;
  completeMfa: (challenge: string, code: string) => Promise<{ backupCodesRemaining?: number }>;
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
  // Never cached alongside the user: operator access is re-checked by the
  // server on every session load, and the menu entry is cosmetic anyway —
  // the routes refuse anyone the server does not recognise.
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false);
  const [loading, setLoading] = useState(true);

  const loadSession = useCallback(async () => {
    if (!tokens.access()) {
      setUser(null);
      setSettings(null);
      setIsPlatformAdmin(false);
      setLoading(false);
      return;
    }

    try {
      const result = await authApi.me();
      setUser(result.user);
      setSettings(result.settings);
      setIsPlatformAdmin(Boolean(result.isPlatformAdmin));
      tokens.cacheUser(result.user);
      connectSocket();
    } catch (error) {
      // A network blip must not sign anyone out; only a rejected session does.
      if (error instanceof ApiError && error.isUnauthorized) {
        tokens.clear();
        setUser(null);
        setSettings(null);
        setIsPlatformAdmin(false);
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
      setIsPlatformAdmin(false);
      disconnectSocket();
    });
  }, []);

  useEffect(() => {
    // Keep tabs in step: signing out in one signs out the others.
    function onStorage(event: StorageEvent) {
      if (event.key === "auraclave.accessToken" && !event.newValue) {
        setUser(null);
        setSettings(null);
        setIsPlatformAdmin(false);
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
      isPlatformAdmin,
      loading,

      async signIn(email, password) {
        const outcome = await authApi.login({ email, password });
        // A second factor means no session yet. Hand the challenge back and
        // let the sign-in screen ask for the code.
        if ("mfaRequired" in outcome) return { mfaRequired: true as const, challenge: outcome.challenge };
        setUser(outcome.user);
        connectSocket();
        const result = await authApi.me();
        setSettings(result.settings);
        setIsPlatformAdmin(Boolean(result.isPlatformAdmin));
        return { mfaRequired: false as const };
      },

      async completeMfa(challenge, code) {
        const session = await mfaApi.complete(challenge, code);
        setUser(session.user);
        connectSocket();
        const result = await authApi.me();
        setSettings(result.settings);
        setIsPlatformAdmin(Boolean(result.isPlatformAdmin));
        return { backupCodesRemaining: session.backupCodesRemaining };
      },

      async signUp(input) {
        const result = await authApi.register(input);
        setUser(result.data.user);
        connectSocket();
        const me = await authApi.me();
        setSettings(me.settings);
        setIsPlatformAdmin(Boolean(me.isPlatformAdmin));
      },

      async signOut() {
        disconnectSocket();
        await authApi.logout();
        setUser(null);
        setSettings(null);
        setIsPlatformAdmin(false);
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
    [user, settings, isPlatformAdmin, loading, loadSession]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}
