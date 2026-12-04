import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Hash, Lock, Plus, Users } from "lucide-react";
import { useWorkspace } from "../../contexts/WorkspaceContext";
import { channelApi, type Channel } from "../../api/index.js";
import { Alert, EmptyState, Field, LoadingBlock, Modal, RelativeTime } from "../../components/ui/index.js";

export default function ChannelsPage() {
  const navigate = useNavigate();
  const { current } = useWorkspace();
  const [channels, setChannels] = useState<Channel[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [topic, setTopic] = useState("");
  const [visibility, setVisibility] = useState<"public" | "private">("public");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!current) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      setChannels(await channelApi.list(current.id));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load channels.");
    } finally {
      setLoading(false);
    }
  }, [current]);

  useEffect(() => {
    void load();
  }, [load]);

  async function create(event: React.FormEvent) {
    event.preventDefault();
    if (!current) return;
    setSaving(true);
    setError("");
    try {
      const channel = await channelApi.create(current.id, { name: name.trim().toLowerCase(), topic: topic.trim(), visibility });
      setCreateOpen(false);
      setName("");
      setTopic("");
      navigate(`/app/chat?channel=${channel.id}`);
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : "Could not create that channel.");
    } finally {
      setSaving(false);
    }
  }

  async function join(channelId: string) {
    try {
      await channelApi.join(channelId);
      navigate(`/app/chat?channel=${channelId}`);
    } catch (joinError) {
      setError(joinError instanceof Error ? joinError.message : "Could not join that channel.");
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
          <h1 className="ac-h1">Channels</h1>
          <p>Topic-based conversations for the whole workspace or a single team.</p>
        </div>
        <button type="button" className="ac-btn ac-btn-primary" onClick={() => setCreateOpen(true)}>
          <Plus size={15} />
          New channel
        </button>
      </div>

      {error && (
        <div style={{ marginBottom: 16 }}>
          <Alert tone="danger" onDismiss={() => setError("")}>
            {error}
          </Alert>
        </div>
      )}

      {loading ? (
        <LoadingBlock rows={4} />
      ) : channels.length === 0 ? (
        <EmptyState
          icon={<Hash size={20} />}
          title="No channels yet"
          description="Create one for a project, a topic or a team."
          action={
            <button type="button" className="ac-btn ac-btn-primary ac-btn-sm" onClick={() => setCreateOpen(true)}>
              Create the first channel
            </button>
          }
        />
      ) : (
        <div className="ac-list">
          {channels.map((channel) => (
            <div key={channel.id} className="ac-list-row">
              {channel.visibility === "private" ? <Lock size={15} className="ac-dim" /> : <Hash size={15} className="ac-dim" />}
              <div className="ac-grow">
                <b>{channel.name}</b>
                <div className="ac-small ac-dim">
                  {channel.topic || "No topic set"} · {channel.messageCount} messages
                  {channel.lastMessageAt && (
                    <>
                      {" · last activity "}
                      <RelativeTime value={channel.lastMessageAt} />
                    </>
                  )}
                </div>
              </div>
              {(channel.unreadCount ?? 0) > 0 && <span className="ac-nav-count">{channel.unreadCount}</span>}
              {channel.isMember ? (
                <button
                  type="button"
                  className="ac-btn ac-btn-sm"
                  onClick={() => navigate(`/app/chat?channel=${channel.id}`)}
                >
                  Open
                </button>
              ) : (
                <button type="button" className="ac-btn ac-btn-outline ac-btn-sm" onClick={() => void join(channel.id)}>
                  Join
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      <Modal
        open={createOpen}
        title="New channel"
        onClose={() => setCreateOpen(false)}
        footer={
          <>
            <button type="button" className="ac-btn ac-btn-ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </button>
            <button type="submit" form="new-channel" className="ac-btn ac-btn-primary" disabled={saving || !name.trim()}>
              {saving ? "Creating…" : "Create channel"}
            </button>
          </>
        }
      >
        <form id="new-channel" onSubmit={create} className="ac-col">
          <Field label="Name" hint="Lowercase letters, numbers, hyphens and underscores.">
            <input
              className="ac-input"
              value={name}
              onChange={(event) => setName(event.target.value.toLowerCase().replace(/[^a-z0-9-_]/g, "-"))}
              placeholder="product-launch"
              autoFocus
              maxLength={60}
            />
          </Field>
          <Field label="Topic" hint="Optional. A short line describing what the channel is for.">
            <input className="ac-input" value={topic} onChange={(event) => setTopic(event.target.value)} maxLength={250} />
          </Field>
          <Field label="Visibility" hint="A private channel is visible only to the people in it.">
            <select
              className="ac-select"
              value={visibility}
              onChange={(event) => setVisibility(event.target.value as "public" | "private")}
            >
              <option value="public">Public — anyone in the workspace can join</option>
              <option value="private">Private — invitation only</option>
            </select>
          </Field>
        </form>
      </Modal>
    </div>
  );
}
