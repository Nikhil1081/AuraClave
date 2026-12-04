import { useCallback, useEffect, useRef, useState } from "react";
import { Download, FileText, Image as ImageIcon, Music, Trash2, Upload, Users, Video } from "lucide-react";
import { useAuth } from "../../contexts/AuthContext";
import { useWorkspace } from "../../contexts/WorkspaceContext";
import { fileApi, type FileAsset } from "../../api/index.js";
import { Alert, Avatar, EmptyState, LoadingBlock, RelativeTime, formatBytes } from "../../components/ui/index.js";
import SearchField from "../../components/forms/SearchField.js";

const KIND_ICON: Record<string, typeof FileText> = {
  image: ImageIcon,
  video: Video,
  audio: Music,
  document: FileText,
  other: FileText
};

const KINDS = ["all", "image", "video", "audio", "document", "other"] as const;

export default function FilesPage() {
  const { user } = useAuth();
  const { current } = useWorkspace();
  const [files, setFiles] = useState<FileAsset[]>([]);
  const [kind, setKind] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [storage, setStorage] = useState<{ configured: boolean; maxUploadBytes: number; message: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    if (!current) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [list, status] = await Promise.all([
        fileApi.list(current.id, { kind: kind === "all" ? undefined : kind, q: query.trim() || undefined }),
        fileApi.status()
      ]);
      setFiles(list);
      setStorage(status);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load files.");
    } finally {
      setLoading(false);
    }
  }, [current, kind, query]);

  // The filter field debounces before it reports upward, so `query` already
  // settles before this fires and no second timer is needed here.
  useEffect(() => {
    void load();
  }, [load]);

  async function upload(file: File) {
    if (!current) return;
    setUploading(true);
    setError("");
    try {
      await fileApi.upload(current.id, file);
      await load();
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : "Could not upload that file.");
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  async function remove(fileId: string) {
    if (!current) return;
    try {
      await fileApi.remove(current.id, fileId);
      setFiles((existing) => existing.filter((file) => file.id !== fileId));
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : "Could not delete that file.");
    }
  }

  if (!current) {
    return (
      <div className="ac-page">
        <EmptyState icon={<Users size={20} />} title="Pick a workspace first" />
      </div>
    );
  }

  return (
    <div className="ac-page">
      <div className="ac-page-head">
        <div>
          <h1 className="ac-h1">Files</h1>
          <p>Everything shared in channels and conversations you have access to.</p>
        </div>
        <div className="ac-row">
          <input
            ref={inputRef}
            type="file"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void upload(file);
            }}
          />
          <button
            type="button"
            className="ac-btn ac-btn-primary"
            onClick={() => inputRef.current?.click()}
            disabled={uploading || !storage?.configured}
            title={storage?.configured ? undefined : storage?.message}
          >
            <Upload size={15} />
            {uploading ? "Uploading…" : "Upload"}
          </button>
        </div>
      </div>

      {storage && !storage.configured && (
        <div style={{ marginBottom: 16 }}>
          <Alert tone="warning">{storage.message}</Alert>
        </div>
      )}

      {error && (
        <div style={{ marginBottom: 16 }}>
          <Alert tone="danger" onDismiss={() => setError("")}>
            {error}
          </Alert>
        </div>
      )}

      <div className="ac-card" style={{ marginBottom: 16 }}>
        <SearchField
          placeholder="Search file names"
          label="Search files"
          showIcon={false}
          autoFocus={false}
          onChange={setQuery}
        />
        <div className="ac-row" style={{ marginTop: 12, flexWrap: "wrap", gap: 6 }}>
          {KINDS.map((entry) => (
            <button
              key={entry}
              type="button"
              className={`ac-btn ac-btn-sm${kind === entry ? " ac-btn-primary" : " ac-btn-outline"}`}
              onClick={() => setKind(entry)}
            >
              {entry === "all" ? "All" : entry}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <LoadingBlock rows={4} />
      ) : files.length === 0 ? (
        <EmptyState
          icon={<FileText size={20} />}
          title={query ? "Nothing matched" : "No files yet"}
          description={
            storage?.configured
              ? `Share a file in a chat, or upload one here. Up to ${formatBytes(storage.maxUploadBytes)} per file.`
              : "File storage is not configured on this server yet."
          }
        />
      ) : (
        <div className="ac-list">
          {files.map((file) => {
            const Icon = KIND_ICON[file.kind] ?? FileText;
            const mine = file.uploadedBy?.id === user?.id;
            return (
              <div key={file.id} className="ac-list-row">
                {file.thumbnailUrl ? (
                  <img
                    src={file.thumbnailUrl}
                    alt=""
                    style={{ width: 36, height: 36, borderRadius: 8, objectFit: "cover", flexShrink: 0 }}
                  />
                ) : (
                  <Icon size={17} className="ac-dim" />
                )}
                <div className="ac-grow">
                  <b className="ac-truncate">{file.name}</b>
                  <div className="ac-small ac-dim">
                    {formatBytes(file.size)} · <RelativeTime value={file.createdAt} />
                    {file.uploadedBy && ` · ${file.uploadedBy.fullName}`}
                  </div>
                </div>
                {file.uploadedBy && <Avatar name={file.uploadedBy.fullName} src={file.uploadedBy.avatarUrl} size="sm" />}
                <a className="ac-icon-btn" href={file.url} target="_blank" rel="noreferrer" aria-label={`Download ${file.name}`}>
                  <Download size={16} />
                </a>
                {mine && (
                  <button
                    type="button"
                    className="ac-icon-btn"
                    onClick={() => void remove(file.id)}
                    aria-label={`Delete ${file.name}`}
                  >
                    <Trash2 size={16} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
