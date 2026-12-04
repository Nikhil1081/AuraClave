import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { CalendarPlus, Radio, Video } from "lucide-react";
import { useWorkspace } from "../../contexts/WorkspaceContext";
import { ApiError, meetingApi, workspaceApi, type Meeting, type WorkspaceMemberSummary } from "../../api/index.js";
import { useSocketEvent } from "../../hooks/useSocketEvent.js";
import { SOCKET_EVENTS } from "../../lib/socket.js";
import {
  Alert,
  Avatar,
  EmptyState,
  Field,
  LoadingBlock,
  Modal,
  StatusBadge,
  formatDateTime
} from "../../components/ui/index.js";

const LANGUAGES: Record<string, string> = {
  en: "English",
  hi: "Hindi",
  te: "Telugu",
  kn: "Kannada",
  ta: "Tamil",
  ml: "Malayalam",
  mr: "Marathi",
  bn: "Bengali",
  gu: "Gujarati",
  pa: "Punjabi",
  or: "Odia"
};

/** Local datetime value for an <input type="datetime-local">, 30 minutes out. */
function defaultStart(): string {
  const date = new Date(Date.now() + 30 * 60_000);
  date.setSeconds(0, 0);
  const offset = date.getTimezoneOffset();
  return new Date(date.getTime() - offset * 60_000).toISOString().slice(0, 16);
}

export default function MeetingsPage() {
  const navigate = useNavigate();
  const { current } = useWorkspace();

  const [upcoming, setUpcoming] = useState<Meeting[]>([]);
  const [members, setMembers] = useState<WorkspaceMemberSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [unavailable, setUnavailable] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [start, setStart] = useState(defaultStart);
  const [duration, setDuration] = useState(30);
  const [invitees, setInvitees] = useState<string[]>([]);
  const [transcribe, setTranscribe] = useState(false);
  const [language, setLanguage] = useState("en");

  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [meetings, memberList] = await Promise.all([
        meetingApi.list({ scope: "upcoming", workspaceId: current?.id }),
        current ? workspaceApi.members(current.id) : Promise.resolve([])
      ]);
      setUpcoming(meetings);
      setMembers(memberList);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load meetings.");
    } finally {
      setLoading(false);
    }
  }, [current]);

  useEffect(() => {
    void load();
  }, [load]);

  useSocketEvent(SOCKET_EVENTS.MEETING_UPDATED, () => void load());

  async function startInstant() {
    setError("");
    setUnavailable("");
    try {
      const meeting = await meetingApi.startInstant({ workspaceId: current?.id, title: "Instant meeting" });
      navigate(`/meeting/${meeting.roomName}`);
    } catch (startError) {
      if (startError instanceof ApiError && startError.isUnavailable) setUnavailable(startError.message);
      else setError(startError instanceof Error ? startError.message : "Could not start a meeting.");
    }
  }

  async function schedule(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await meetingApi.schedule({
        title: title.trim(),
        description: description.trim(),
        workspaceId: current?.id,
        // datetime-local has no zone, so interpret it in the browser's zone
        // and send an absolute instant plus the zone it was chosen in.
        scheduledStart: new Date(start).toISOString(),
        durationMinutes: duration,
        timezone,
        inviteeIds: invitees,
        transcription: { enabled: transcribe, language }
      });
      setScheduleOpen(false);
      setTitle("");
      setDescription("");
      setInvitees([]);
      await load();
    } catch (scheduleError) {
      setError(scheduleError instanceof Error ? scheduleError.message : "Could not schedule that meeting.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="ac-page">
      <div className="ac-page-head">
        <div>
          <h1 className="ac-h1">Meetings</h1>
          <p>Start something now, schedule for later, or join with a code.</p>
        </div>
        <div className="ac-row">
          <button type="button" className="ac-btn ac-btn-outline" onClick={() => setScheduleOpen(true)}>
            <CalendarPlus size={15} />
            Schedule
          </button>
          <button type="button" className="ac-btn ac-btn-primary" onClick={() => void startInstant()}>
            <Video size={15} />
            Start now
          </button>
        </div>
      </div>

      {unavailable && (
        <div style={{ marginBottom: 16 }}>
          <Alert tone="warning" onDismiss={() => setUnavailable("")}>
            {unavailable} Everything else keeps working in the meantime.
          </Alert>
        </div>
      )}
      {error && (
        <div style={{ marginBottom: 16 }}>
          <Alert tone="danger" onDismiss={() => setError("")}>
            {error}
          </Alert>
        </div>
      )}

      <div className="ac-card" style={{ marginBottom: 20 }}>
        <form
          className="ac-row"
          onSubmit={(event) => {
            event.preventDefault();
            const code = joinCode.trim().toLowerCase();
            if (code) navigate(`/meeting/${encodeURIComponent(code)}`);
          }}
        >
          <div className="ac-grow">
            <Field label="Join with a meeting code" hint="Paste a code or the last part of a meeting link.">
              <input
                className="ac-input"
                value={joinCode}
                onChange={(event) => setJoinCode(event.target.value)}
                placeholder="aura-3f91cd-7b2e"
              />
            </Field>
          </div>
          <button type="submit" className="ac-btn ac-btn-outline" disabled={!joinCode.trim()} style={{ marginTop: 22 }}>
            Join
          </button>
        </form>
      </div>

      <section className="ac-panel">
        <div className="ac-panel-head">
          <h2 className="ac-h3">Upcoming and live</h2>
          <Link className="ac-btn ac-btn-ghost ac-btn-sm" to="/app/history">
            Past meetings
          </Link>
        </div>
        <div className="ac-panel-body">
          {loading ? (
            <LoadingBlock rows={3} />
          ) : upcoming.length === 0 ? (
            <EmptyState
              icon={<Video size={18} />}
              title="Nothing scheduled"
              description="Start an instant meeting, or schedule one and invite people from this workspace."
            />
          ) : (
            <div className="ac-list">
              {upcoming.map((meeting) => (
                <div key={meeting.id} className="ac-list-row">
                  {meeting.status === "live" ? (
                    <Radio size={15} style={{ color: "var(--ac-success)" }} />
                  ) : (
                    <Video size={15} className="ac-dim" />
                  )}
                  <div className="ac-grow">
                    <div className="ac-row" style={{ gap: 8 }}>
                      <b>{meeting.title}</b>
                      <StatusBadge status={meeting.status} />
                      {meeting.transcription.enabled && <span className="ac-badge ac-badge-info">Transcribed</span>}
                    </div>
                    <div className="ac-small ac-dim">
                      {meeting.status === "live"
                        ? `Started ${formatDateTime(meeting.actualStart)}`
                        : formatDateTime(meeting.scheduledStart, meeting.timezone)}
                      {meeting.inviteeIds.length > 0 && ` · ${meeting.inviteeIds.length + 1} invited`}
                    </div>
                  </div>
                  <Link className="ac-btn ac-btn-sm" to={`/app/history?meeting=${meeting.id}`}>
                    Details
                  </Link>
                  <Link className="ac-btn ac-btn-primary ac-btn-sm" to={`/meeting/${meeting.roomName}`}>
                    Join
                  </Link>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <Modal
        open={scheduleOpen}
        title="Schedule a meeting"
        onClose={() => setScheduleOpen(false)}
        wide
        footer={
          <>
            <button type="button" className="ac-btn ac-btn-ghost" onClick={() => setScheduleOpen(false)}>
              Cancel
            </button>
            <button type="submit" form="schedule-meeting" className="ac-btn ac-btn-primary" disabled={saving || !title.trim()}>
              {saving ? "Scheduling…" : "Schedule meeting"}
            </button>
          </>
        }
      >
        <form id="schedule-meeting" onSubmit={schedule} className="ac-col">
          <Field label="Title">
            <input className="ac-input" value={title} onChange={(event) => setTitle(event.target.value)} autoFocus maxLength={200} />
          </Field>
          <Field label="Agenda" hint="Optional. Shown to everyone invited.">
            <textarea className="ac-textarea" value={description} onChange={(event) => setDescription(event.target.value)} maxLength={2000} />
          </Field>

          <div className="ac-grid ac-grid-2">
            <Field label="Starts" hint={`Interpreted in ${timezone}.`}>
              <input className="ac-input" type="datetime-local" value={start} onChange={(event) => setStart(event.target.value)} />
            </Field>
            <Field label="Duration">
              <select className="ac-select" value={duration} onChange={(event) => setDuration(Number(event.target.value))}>
                {[15, 30, 45, 60, 90, 120].map((minutes) => (
                  <option key={minutes} value={minutes}>
                    {minutes} minutes
                  </option>
                ))}
              </select>
            </Field>
          </div>

          <Field
            label="Transcription"
            hint="Each participant also has to consent in their own settings before their speech is stored."
          >
            <label className="ac-row" style={{ cursor: "pointer" }}>
              <input type="checkbox" checked={transcribe} onChange={(event) => setTranscribe(event.target.checked)} />
              <span>Record a transcript so AI summaries can be generated afterwards</span>
            </label>
          </Field>

          {transcribe && (
            <Field label="Transcript language">
              <select className="ac-select" value={language} onChange={(event) => setLanguage(event.target.value)}>
                {Object.entries(LANGUAGES).map(([code, name]) => (
                  <option key={code} value={code}>
                    {name}
                  </option>
                ))}
              </select>
            </Field>
          )}

          {current && (
            <Field label="Invite" hint="Only members of this workspace can be invited.">
              <div className="ac-list ac-scroll" style={{ maxHeight: 190 }}>
                {members.length === 0 && <p className="ac-small ac-dim">Nobody else is in this workspace yet.</p>}
                {members.map((member) => (
                  <label key={member.id} className="ac-list-row" style={{ cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={invitees.includes(member.id)}
                      onChange={(event) =>
                        setInvitees((existing) =>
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
          )}
        </form>
      </Modal>
    </div>
  );
}
