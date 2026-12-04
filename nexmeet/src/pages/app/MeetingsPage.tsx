import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { CalendarPlus, Radio, Video } from "lucide-react";
import { useWorkspace } from "../../contexts/WorkspaceContext";
import { ApiError, meetingApi, workspaceApi, type Meeting, type WorkspaceMemberSummary } from "../../api/index.js";
import { useSocketEvent } from "../../hooks/useSocketEvent.js";
import { SOCKET_EVENTS } from "../../lib/socket.js";
import {
  Alert,
  EmptyState,
  LoadingBlock,
  StatusBadge,
  formatDateTime
} from "../../components/ui/index.js";
import JoinByCodeForm from "../../components/forms/JoinByCodeForm.js";
import ScheduleMeetingModal, { type ScheduleMeetingValues } from "../../components/forms/ScheduleMeetingModal.js";

export default function MeetingsPage() {
  const navigate = useNavigate();
  const { current } = useWorkspace();

  const [upcoming, setUpcoming] = useState<Meeting[]>([]);
  const [members, setMembers] = useState<WorkspaceMemberSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [unavailable, setUnavailable] = useState("");
  const [scheduleOpen, setScheduleOpen] = useState(false);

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

  // Rethrows so the modal shows the failure beside the form it came from.
  async function schedule(values: ScheduleMeetingValues) {
    await meetingApi.schedule({ ...values, workspaceId: current?.id });
    await load();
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
        <JoinByCodeForm onJoin={(code) => navigate(`/meeting/${encodeURIComponent(code)}`)} />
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

      <ScheduleMeetingModal
        open={scheduleOpen}
        members={members}
        showInvitees={Boolean(current)}
        onClose={() => setScheduleOpen(false)}
        onSchedule={schedule}
      />
    </div>
  );
}
