import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Hash, Lock, Plus, Users } from "lucide-react";
import { useWorkspace } from "../../contexts/WorkspaceContext";
import { channelApi, type Channel } from "../../api/index.js";
import { Alert, EmptyState, LoadingBlock, RelativeTime } from "../../components/ui/index.js";
import NewChannelModal, { type NewChannelValues } from "../../components/forms/NewChannelModal.js";

export default function ChannelsPage() {
  const navigate = useNavigate();
  const { current } = useWorkspace();
  const [channels, setChannels] = useState<Channel[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [createOpen, setCreateOpen] = useState(false);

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

  // Errors surface inside the modal, so this rethrows rather than catching:
  // the modal keeps the form open with the message instead of closing over it.
  async function create(values: NewChannelValues) {
    if (!current) return;
    const channel = await channelApi.create(current.id, values);
    navigate(`/app/chat?channel=${channel.id}`);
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

      <NewChannelModal open={createOpen} onClose={() => setCreateOpen(false)} onCreate={create} />
    </div>
  );
}
