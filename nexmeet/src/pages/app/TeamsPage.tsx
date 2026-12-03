import { useCallback, useEffect, useState } from "react";
import { Hash, Lock, Plus, UserPlus, Users } from "lucide-react";
import { useWorkspace } from "../../contexts/WorkspaceContext";
import { teamApi, workspaceApi, type Team, type WorkspaceMemberSummary } from "../../api/index.js";
import { Alert, Avatar, EmptyState, Field, LoadingBlock, Modal } from "../../components/ui/index.js";

export default function TeamsPage() {
  const { current } = useWorkspace();
  const [teams, setTeams] = useState<Team[]>([]);
  const [members, setMembers] = useState<WorkspaceMemberSummary[]>([]);
  const [selected, setSelected] = useState<Team | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [visibility, setVisibility] = useState<"public" | "private">("public");
  const [chosen, setChosen] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!current) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [teamList, memberList] = await Promise.all([teamApi.list(current.id), workspaceApi.members(current.id)]);
      setTeams(teamList);
      setMembers(memberList);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load teams.");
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
      await teamApi.create(current.id, {
        name: name.trim(),
        description: description.trim(),
        visibility,
        memberIds: chosen
      });
      setCreateOpen(false);
      setName("");
      setDescription("");
      setChosen([]);
      await load();
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : "Could not create that team.");
    } finally {
      setSaving(false);
    }
  }

  async function openTeam(teamId: string) {
    if (!current) return;
    try {
      setSelected(await teamApi.get(current.id, teamId));
    } catch (openError) {
      setError(openError instanceof Error ? openError.message : "Could not open that team.");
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
          <h1 className="ac-h1">Teams</h1>
          <p>Groups of people who work together, each with their own channels.</p>
        </div>
        <button type="button" className="ac-btn ac-btn-primary" onClick={() => setCreateOpen(true)}>
          <Plus size={15} />
          New team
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
        <LoadingBlock rows={3} />
      ) : teams.length === 0 ? (
        <EmptyState
          icon={<Users size={20} />}
          title="No teams yet"
          description="A team groups people and the channels they work in. Members must already be in this workspace."
          action={
            <button type="button" className="ac-btn ac-btn-primary ac-btn-sm" onClick={() => setCreateOpen(true)}>
              Create the first team
            </button>
          }
        />
      ) : (
        <div className="ac-grid ac-grid-3">
          {teams.map((team) => (
            <button key={team.id} type="button" className="ac-card" style={{ textAlign: "left", cursor: "pointer" }} onClick={() => void openTeam(team.id)}>
              <div className="ac-row-between" style={{ marginBottom: 10 }}>
                <b className="ac-h3">{team.name}</b>
                {team.visibility === "private" && <Lock size={14} className="ac-dim" />}
              </div>
              <p className="ac-small ac-muted" style={{ margin: 0, minHeight: 34, lineHeight: 1.6 }}>
                {team.description || "No description"}
              </p>
              <div className="ac-row" style={{ marginTop: 12 }}>
                <span className="ac-badge">
                  <Users size={11} /> {team.memberCount}
                </span>
                {team.isMember && <span className="ac-badge ac-badge-accent">You are a member</span>}
              </div>
            </button>
          ))}
        </div>
      )}

      <Modal
        open={createOpen}
        title="New team"
        onClose={() => setCreateOpen(false)}
        footer={
          <>
            <button type="button" className="ac-btn ac-btn-ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </button>
            <button type="submit" form="new-team" className="ac-btn ac-btn-primary" disabled={saving || !name.trim()}>
              {saving ? "Creating…" : "Create team"}
            </button>
          </>
        }
      >
        <form id="new-team" onSubmit={create} className="ac-col">
          <Field label="Team name">
            <input className="ac-input" value={name} onChange={(event) => setName(event.target.value)} autoFocus maxLength={80} />
          </Field>
          <Field label="Description" hint="Optional.">
            <textarea className="ac-textarea" value={description} onChange={(event) => setDescription(event.target.value)} maxLength={500} />
          </Field>
          <Field label="Visibility">
            <select className="ac-select" value={visibility} onChange={(event) => setVisibility(event.target.value as "public" | "private")}>
              <option value="public">Public — listed to everyone in the workspace</option>
              <option value="private">Private — visible only to its members</option>
            </select>
          </Field>
          <Field label="Members" hint="You are added automatically. Only workspace members can be added.">
            <div className="ac-list ac-scroll" style={{ maxHeight: 200 }}>
              {members.map((member) => (
                <label key={member.id} className="ac-list-row" style={{ cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={chosen.includes(member.id)}
                    onChange={(event) =>
                      setChosen((existing) =>
                        event.target.checked ? [...existing, member.id] : existing.filter((id) => id !== member.id)
                      )
                    }
                  />
                  <Avatar name={member.fullName} src={member.avatarUrl} size="sm" />
                  <div className="ac-grow">
                    <b>{member.fullName}</b>
                    <div className="ac-small ac-dim">{member.email}</div>
                  </div>
                </label>
              ))}
            </div>
          </Field>
        </form>
      </Modal>

      <Modal open={Boolean(selected)} title={selected?.name ?? "Team"} onClose={() => setSelected(null)}>
        {selected && (
          <>
            <p className="ac-muted" style={{ margin: 0 }}>
              {selected.description || "No description"}
            </p>

            <div>
              <div className="ac-label" style={{ marginBottom: 8 }}>
                <UserPlus size={12} style={{ verticalAlign: "-2px", marginRight: 4 }} />
                Members ({selected.members?.length ?? 0})
              </div>
              <div className="ac-list">
                {selected.members?.map((member) => (
                  <div key={member.id} className="ac-list-row">
                    <Avatar name={member.fullName} src={member.avatarUrl} size="sm" presence={member.isOnline ? "online" : "offline"} />
                    <div className="ac-grow">
                      <b>{member.fullName}</b>
                      <div className="ac-small ac-dim">{member.email}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {selected.channels && selected.channels.length > 0 && (
              <div>
                <div className="ac-label" style={{ marginBottom: 8 }}>Channels</div>
                <div className="ac-list">
                  {selected.channels.map((channel) => (
                    <div key={channel.id} className="ac-list-row">
                      <Hash size={14} className="ac-dim" />
                      <div className="ac-grow">
                        <b>{channel.name}</b>
                        {channel.topic && <div className="ac-small ac-dim">{channel.topic}</div>}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </Modal>
    </div>
  );
}
