import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { userApi, workspaceApi, type Workspace } from "../api/index.js";
import { useAuth } from "./AuthContext.js";

interface WorkspaceValue {
  workspaces: Workspace[];
  current: Workspace | null;
  loading: boolean;
  error: string | null;
  select: (workspaceId: string) => void;
  create: (name: string) => Promise<Workspace>;
  reload: () => Promise<void>;
}

const WorkspaceContext = createContext<WorkspaceValue | null>(null);
const LAST_KEY = "auraclave.lastWorkspace";

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(LAST_KEY);
    } catch {
      return null;
    }
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    if (!user) {
      setWorkspaces([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const list = await workspaceApi.list();
      setWorkspaces(list);

      // Keep the last choice if it is still valid, otherwise fall back.
      setCurrentId((existing) => {
        if (existing && list.some((workspace) => workspace.id === existing)) return existing;
        return list[0]?.id ?? null;
      });
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load your workspaces.");
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    if (!currentId) return;
    try {
      localStorage.setItem(LAST_KEY, currentId);
    } catch {
      // Not important enough to surface.
    }
  }, [currentId]);

  const select = useCallback((workspaceId: string) => {
    setCurrentId(workspaceId);
    // Remembered server-side too, so a different device opens the same place.
    void userApi.setDefaultWorkspace(workspaceId).catch(() => undefined);
  }, []);

  const value = useMemo<WorkspaceValue>(
    () => ({
      workspaces,
      current: workspaces.find((workspace) => workspace.id === currentId) ?? null,
      loading,
      error,
      select,
      async create(name: string) {
        const created = await workspaceApi.create({ name });
        setWorkspaces((existing) => [created, ...existing]);
        setCurrentId(created.id);
        return created;
      },
      reload
    }),
    [workspaces, currentId, loading, error, select, reload]
  );

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceValue {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error("useWorkspace must be used inside WorkspaceProvider");
  return value;
}
