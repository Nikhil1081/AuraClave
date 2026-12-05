import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Bot, FileText, Hash, Search, UserPlus, Users, Video } from "lucide-react";
import { useWorkspace } from "../../contexts/WorkspaceContext";
import { searchApi, type SearchResults } from "../../api/index.js";
import { Alert, Avatar, EmptyState, LoadingBlock, RelativeTime, formatBytes } from "../../components/ui/index.js";
import SearchField from "../../components/forms/SearchField.js";

const FILTERS = [
  { key: "all", label: "Everything" },
  { key: "people", label: "People" },
  { key: "messages", label: "Messages" },
  { key: "channels", label: "Channels" },
  { key: "teams", label: "Teams" },
  { key: "meetings", label: "Meetings" },
  { key: "transcripts", label: "Transcripts" },
  { key: "summaries", label: "Summaries" },
  { key: "tasks", label: "Tasks" },
  { key: "files", label: "Files" }
] as const;

/**
 * Global search. Results are scoped server-side to what the caller can read,
 * so a private channel or someone else's direct message never appears here.
 */
export default function SearchPage() {
  const { current } = useWorkspace();
  const [searchParams, setSearchParams] = useSearchParams();
  // Read once: after this the input owns the draft and reports it debounced,
  // so the page re-renders per search rather than per keystroke.
  const [initialQuery] = useState(() => searchParams.get("q") ?? "");
  const [query, setQuery] = useState(initialQuery);
  const [filter, setFilter] = useState<string>("all");
  const [results, setResults] = useState<SearchResults | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [searched, setSearched] = useState(false);

  const run = useCallback(
    async (text: string, kinds: string) => {
      const trimmed = text.trim();
      if (trimmed.length < 2) {
        setResults(null);
        setSearched(false);
        return;
      }
      setLoading(true);
      setError("");
      try {
        const response = await searchApi.global(trimmed, {
          types: kinds === "all" ? undefined : [kinds],
          workspaceId: current?.id
        });
        setResults(response.results);
        setSearched(true);
      } catch (searchError) {
        setError(searchError instanceof Error ? searchError.message : "Search failed.");
      } finally {
        setLoading(false);
      }
    },
    [current]
  );

  useEffect(() => {
    void run(query, filter);
  }, [query, filter, run]);

  const onQueryChange = useCallback(
    (next: string) => {
      setQuery(next);
      // replace, not push. Pushing on every change filled the history with one
      // entry per keystroke, so leaving the page took as many Back presses as
      // the query had characters.
      setSearchParams(next ? { q: next } : {}, { replace: true });
    },
    [setSearchParams]
  );

  const totals = results
    ? Object.values(results).reduce((sum, list) => sum + (Array.isArray(list) ? list.length : 0), 0)
    : 0;

  return (
    <div className="ac-page">
      <div className="ac-page-head">
        <div>
          <h1 className="ac-h1">Search</h1>
          <p>People, messages, channels, teams, meetings, transcripts, summaries, tasks and files.</p>
        </div>
      </div>

      <div className="ac-card" style={{ marginBottom: 16 }}>
        <SearchField initialValue={initialQuery} onChange={onQueryChange} />
        <div className="ac-row" style={{ marginTop: 12, flexWrap: "wrap", gap: 6 }}>
          {FILTERS.map((entry) => (
            <button
              key={entry.key}
              type="button"
              className={`ac-btn ac-btn-sm${filter === entry.key ? " ac-btn-primary" : " ac-btn-outline"}`}
              onClick={() => setFilter(entry.key)}
            >
              {entry.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div style={{ marginBottom: 16 }}>
          <Alert tone="danger" onDismiss={() => setError("")}>
            {error}
          </Alert>
        </div>
      )}

      {loading && <LoadingBlock rows={4} />}

      {!loading && query.trim().length < 2 && (
        <EmptyState icon={<Search size={20} />} title="Type at least two characters" />
      )}

      {!loading && searched && totals === 0 && (
        <EmptyState
          icon={<Search size={20} />}
          title={`Nothing matched "${query.trim()}"`}
          description="Search covers only the workspaces, channels and meetings you have access to. Someone who has an AuraClave account but is not in a workspace with you will not appear here."
          action={
            // Looking for a person who is not a colleague yet is the most
            // common reason to land on this screen, and the empty state used
            // to be a dead end: correct, but with nowhere to go next.
            <Link className="ac-btn ac-btn-outline ac-btn-sm" to="/app/settings?tab=workspace">
              <UserPlus size={14} />
              Invite someone to this workspace
            </Link>
          }
        />
      )}

      {!loading && results && totals > 0 && (
        <div className="ac-col" style={{ gap: 20 }}>
          {results.people.length > 0 && (
            <Section title="People" icon={<Users size={15} />}>
              {results.people.map((person) => (
                <div key={person.id} className="ac-list-row">
                  <Avatar name={person.fullName} src={person.avatarUrl} size="sm" presence={person.isOnline ? "online" : "offline"} />
                  <div className="ac-grow">
                    <b>
                      {person.fullName} {person.isSelf && <span className="ac-badge">you</span>}
                    </b>
                    <div className="ac-small ac-dim">
                      {person.title ? `${person.title} · ` : ""}
                      {person.email}
                    </div>
                  </div>
                </div>
              ))}
            </Section>
          )}

          {results.messages.length > 0 && (
            <Section title="Messages" icon={<Hash size={15} />}>
              {results.messages.map((message) => (
                <Link
                  key={message.id}
                  className="ac-list-row ac-list-row-interactive"
                  to={message.channelId ? `/app/chat?channel=${message.channelId}` : `/app/chat?conversation=${message.conversationId}`}
                >
                  <Avatar name={message.sender?.fullName ?? "?"} src={message.sender?.avatarUrl} size="sm" />
                  <div className="ac-grow">
                    <b>{message.sender?.fullName ?? "Unknown"}</b>
                    <div className="ac-small ac-muted">{message.body}</div>
                    <div className="ac-small ac-dim">
                      {message.location} · <RelativeTime value={message.createdAt} />
                    </div>
                  </div>
                </Link>
              ))}
            </Section>
          )}

          {results.channels.length > 0 && (
            <Section title="Channels" icon={<Hash size={15} />}>
              {results.channels.map((channel) => (
                <Link key={channel.id} className="ac-list-row ac-list-row-interactive" to={`/app/chat?channel=${channel.id}`}>
                  <Hash size={15} className="ac-dim" />
                  <div className="ac-grow">
                    <b>{channel.name}</b>
                    {channel.topic && <div className="ac-small ac-dim">{channel.topic}</div>}
                  </div>
                  {!channel.isMember && <span className="ac-badge">not a member</span>}
                </Link>
              ))}
            </Section>
          )}

          {results.teams.length > 0 && (
            <Section title="Teams" icon={<Users size={15} />}>
              {results.teams.map((team) => (
                <Link key={team.id} className="ac-list-row ac-list-row-interactive" to="/app/teams">
                  <Users size={15} className="ac-dim" />
                  <div className="ac-grow">
                    <b>{team.name}</b>
                    <div className="ac-small ac-dim">
                      {team.description || "No description"} · {team.memberCount} members
                    </div>
                  </div>
                </Link>
              ))}
            </Section>
          )}

          {results.meetings.length > 0 && (
            <Section title="Meetings" icon={<Video size={15} />}>
              {results.meetings.map((meeting) => (
                <Link key={meeting.id} className="ac-list-row ac-list-row-interactive" to={`/app/history?meeting=${meeting.id}`}>
                  <Video size={15} className="ac-dim" />
                  <div className="ac-grow">
                    <b>{meeting.title}</b>
                    <div className="ac-small ac-dim">
                      {meeting.status} · <RelativeTime value={meeting.actualStart ?? meeting.scheduledStart} />
                    </div>
                  </div>
                </Link>
              ))}
            </Section>
          )}

          {results.transcripts.length > 0 && (
            <Section title="Transcripts" icon={<Bot size={15} />}>
              {results.transcripts.map((transcript) => (
                <Link
                  key={transcript.meetingId}
                  className="ac-list-row ac-list-row-interactive"
                  to={`/app/history?meeting=${transcript.meetingId}`}
                >
                  <div className="ac-grow">
                    <b>{transcript.meetingTitle}</b>
                    <div className="ac-small ac-muted">{transcript.excerpt}</div>
                    <div className="ac-small ac-dim">{transcript.wordCount} words</div>
                  </div>
                </Link>
              ))}
            </Section>
          )}

          {results.summaries.length > 0 && (
            <Section title="Summaries" icon={<Bot size={15} />}>
              {results.summaries.map((summary) => (
                <Link
                  key={`${summary.meetingId}-${summary.language}`}
                  className="ac-list-row ac-list-row-interactive"
                  to={`/app/history?meeting=${summary.meetingId}`}
                >
                  <div className="ac-grow">
                    <b>{summary.meetingTitle}</b>
                    <div className="ac-small ac-muted">{summary.excerpt}</div>
                  </div>
                </Link>
              ))}
            </Section>
          )}

          {results.tasks.length > 0 && (
            <Section title="Tasks" icon={<FileText size={15} />}>
              {results.tasks.map((task) => (
                <Link key={task.id} className="ac-list-row ac-list-row-interactive" to="/app/tasks">
                  <div className="ac-grow">
                    <b>{task.title}</b>
                    <div className="ac-small ac-dim">
                      {task.status.replace("_", " ")} · {task.priority}
                    </div>
                  </div>
                </Link>
              ))}
            </Section>
          )}

          {results.files.length > 0 && (
            <Section title="Files" icon={<FileText size={15} />}>
              {results.files.map((file) => (
                <a key={file.id} className="ac-list-row ac-list-row-interactive" href={file.url} target="_blank" rel="noreferrer">
                  <FileText size={15} className="ac-dim" />
                  <div className="ac-grow">
                    <b>{file.name}</b>
                    <div className="ac-small ac-dim">
                      {file.kind} · {formatBytes(file.size)}
                    </div>
                  </div>
                </a>
              ))}
            </Section>
          )}
        </div>
      )}
    </div>
  );
}

function Section({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="ac-panel">
      <div className="ac-panel-head">
        <h2 className="ac-h3">
          <span style={{ verticalAlign: "-2px", marginRight: 6, color: "var(--ac-text-muted)" }}>{icon}</span>
          {title}
        </h2>
      </div>
      <div className="ac-panel-body">
        <div className="ac-list">{children}</div>
      </div>
    </section>
  );
}
