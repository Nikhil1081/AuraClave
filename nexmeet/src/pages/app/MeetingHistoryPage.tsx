import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Bot, Check, FileText, FolderOpen, History, Sparkles, TriangleAlert, Users, Video, X } from "lucide-react";
import { useWorkspace } from "../../contexts/WorkspaceContext";
import {
  aiApi,
  ApiError,
  googleApi,
  meetingApi,
  recordingApi,
  type MeetingRecording,
  type Meeting,
  type MeetingSummary,
  type TaskProposal
} from "../../api/index.js";
import {
  Alert,
  EmptyState,
  LoadingBlock,
  RelativeTime,
  Spinner,
  StatusBadge,
  formatBytes,
  formatDateTime,
  formatDuration
} from "../../components/ui/index.js";

/**
 * Past meetings, with their transcript, AI summary and extracted action items.
 *
 * Action items are shown as proposals that need approval. Nothing a model
 * inferred becomes a task until a person approves it here.
 */
export default function MeetingHistoryPage() {
  const { current } = useWorkspace();
  const [searchParams, setSearchParams] = useSearchParams();
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [selected, setSelected] = useState<Meeting | null>(null);
  const [summaries, setSummaries] = useState<MeetingSummary[]>([]);
  const [proposals, setProposals] = useState<TaskProposal[]>([]);
  const [transcript, setTranscript] = useState<{ available: boolean; wordCount: number; segments: { speakerLabel: string; text: string }[] } | null>(null);
  const [attendance, setAttendance] = useState<Awaited<ReturnType<typeof meetingApi.attendance>> | null>(null);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [busy, setBusy] = useState<"summary" | "actions" | "drive" | null>(null);
  const [driveLink, setDriveLink] = useState("");
  const [googleReady, setGoogleReady] = useState(false);
  const [recordings, setRecordings] = useState<MeetingRecording[]>([]);

  // Whether to offer "Save to Drive" at all. Showing a button that always
  // errors because the scope was never granted is worse than not showing it.
  useEffect(() => {
    void (async () => {
      try {
        const status = await googleApi.status();
        setGoogleReady(status.connected && status.canUseDrive);
      } catch {
        setGoogleReady(false);
      }
    })();
  }, []);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setMeetings(await meetingApi.list({ scope: "past", workspaceId: current?.id, limit: 50 }));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load past meetings.");
    } finally {
      setLoading(false);
    }
  }, [current]);

  useEffect(() => {
    void load();
  }, [load]);

  const openMeeting = useCallback(async (meetingId: string) => {
    setDetailLoading(true);
    setError("");
    setNotice("");
    try {
      const [meeting, summaryList, proposalList, transcriptResult, attendanceResult, recordingList] = await Promise.all([
        meetingApi.get(meetingId),
        aiApi.summaries(meetingId).catch(() => []),
        aiApi.actionItems(meetingId).catch(() => []),
        aiApi.transcript(meetingId).catch(() => null),
        meetingApi.attendance(meetingId).catch(() => null),
        recordingApi.list(meetingId).catch(() => [])
      ]);
      setSelected(meeting);
      setSummaries(summaryList);
      setProposals(proposalList);
      setTranscript(transcriptResult);
      setAttendance(attendanceResult);
      setRecordings(recordingList);
    } catch (openError) {
      setError(openError instanceof Error ? openError.message : "Could not open that meeting.");
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    const meetingId = searchParams.get("meeting");
    if (meetingId) void openMeeting(meetingId);
  }, [searchParams, openMeeting]);

  async function removeRecording(recordingId: string) {
    if (!selected) return;
    setError("");
    try {
      await recordingApi.remove(selected.id, recordingId);
      setRecordings((existing) => existing.filter((item) => item.id !== recordingId));
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : "Could not delete that recording.");
    }
  }

  async function saveToDrive() {
    if (!selected) return;
    setBusy("drive");
    setError("");
    setNotice("");
    setDriveLink("");
    try {
      const result = await googleApi.exportMeeting(selected.id);
      setDriveLink(result.link);
      setNotice("Saved to your Google Drive.");
    } catch (driveError) {
      setError(driveError instanceof Error ? driveError.message : "Could not save this to Drive.");
    } finally {
      setBusy(null);
    }
  }

  async function generateSummary() {
    if (!selected) return;
    setBusy("summary");
    setError("");
    setNotice("");
    try {
      const summary = await aiApi.generateSummary(selected.id);
      setSummaries((existing) => [summary, ...existing.filter((item) => item.id !== summary.id)]);
      if (summary.transcriptTruncated) {
        setNotice("The transcript was long, so only its later part was summarised.");
      }
    } catch (summaryError) {
      setError(describe(summaryError, "Could not generate a summary."));
    } finally {
      setBusy(null);
    }
  }

  async function extractActions() {
    if (!selected) return;
    setBusy("actions");
    setError("");
    try {
      const result = await aiApi.extractActionItems(selected.id);
      setProposals(result.proposals);
      setNotice(
        result.extracted === 0
          ? "No action items were found in the transcript."
          : `${result.extracted} proposed action ${result.extracted === 1 ? "item" : "items"}. Approve the ones worth keeping — nothing becomes a task until you do.`
      );
    } catch (actionError) {
      setError(describe(actionError, "Could not extract action items."));
    } finally {
      setBusy(null);
    }
  }

  async function approve(proposal: TaskProposal) {
    if (!selected) return;
    try {
      await aiApi.approveActionItems(selected.id, [{ proposalId: proposal.id }]);
      setProposals((existing) =>
        existing.map((item) => (item.id === proposal.id ? { ...item, status: "approved" } : item))
      );
      setNotice("Task created. You will find it on the Tasks board.");
    } catch (approveError) {
      setError(describe(approveError, "Could not approve that item."));
    }
  }

  async function reject(proposal: TaskProposal) {
    if (!selected) return;
    try {
      await aiApi.rejectActionItems(selected.id, [proposal.id]);
      setProposals((existing) =>
        existing.map((item) => (item.id === proposal.id ? { ...item, status: "rejected" } : item))
      );
    } catch (rejectError) {
      setError(describe(rejectError, "Could not reject that item."));
    }
  }

  const pending = proposals.filter((proposal) => proposal.status === "pending");

  return (
    <div className="ac-page">
      <div className="ac-page-head">
        <div>
          <h1 className="ac-h1">Meeting history</h1>
          <p>Transcripts, AI summaries, action items and attendance for meetings that have ended.</p>
        </div>
      </div>

      {error && (
        <div style={{ marginBottom: 16 }}>
          <Alert tone="danger" onDismiss={() => setError("")}>
            {error}
          </Alert>
        </div>
      )}
      {notice && (
        <div style={{ marginBottom: 16 }}>
          <Alert tone="info" onDismiss={() => setNotice("")}>
            {notice}
          </Alert>
        </div>
      )}

      <div className="ac-grid" style={{ gridTemplateColumns: "minmax(260px, 340px) 1fr", alignItems: "start" }}>
        <section className="ac-panel">
          <div className="ac-panel-head">
            <h2 className="ac-h3">Past meetings</h2>
          </div>
          <div className="ac-panel-body">
            {loading ? (
              <LoadingBlock rows={4} />
            ) : meetings.length === 0 ? (
              <EmptyState
                icon={<History size={18} />}
                title="No past meetings"
                description="Once a meeting ends it appears here with whatever transcript was captured."
              />
            ) : (
              <div className="ac-list">
                {meetings.map((meeting) => (
                  <button
                    key={meeting.id}
                    type="button"
                    className="ac-list-row ac-list-row-interactive"
                    style={{ borderColor: selected?.id === meeting.id ? "var(--ac-accent)" : undefined }}
                    onClick={() => setSearchParams({ meeting: meeting.id })}
                  >
                    <div className="ac-grow">
                      <b>{meeting.title}</b>
                      <div className="ac-small ac-dim">
                        {formatDateTime(meeting.actualStart ?? meeting.scheduledStart, meeting.timezone)}
                        {meeting.durationSeconds ? ` · ${formatDuration(meeting.durationSeconds)}` : ""}
                      </div>
                    </div>
                    <StatusBadge status={meeting.status} />
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>

        <section className="ac-col">
          {detailLoading ? (
            <div className="ac-panel">
              <div className="ac-panel-body">
                <LoadingBlock rows={4} />
              </div>
            </div>
          ) : !selected ? (
            <div className="ac-panel">
              <div className="ac-panel-body">
                <EmptyState icon={<FileText size={18} />} title="Pick a meeting" description="Choose one on the left." />
              </div>
            </div>
          ) : (
            <>
              <div className="ac-panel">
                <div className="ac-panel-head">
                  <div>
                    <h2 className="ac-h3">{selected.title}</h2>
                    <div className="ac-small ac-dim" style={{ marginTop: 4 }}>
                      {formatDateTime(selected.actualStart ?? selected.scheduledStart, selected.timezone)}
                      {selected.durationSeconds ? ` · ${formatDuration(selected.durationSeconds)}` : ""}
                    </div>
                  </div>
                  <StatusBadge status={selected.status} />
                </div>
                <div className="ac-panel-body ac-col">
                  {selected.description && <p className="ac-muted" style={{ margin: 0, lineHeight: 1.65 }}>{selected.description}</p>}

                  <div className="ac-row" style={{ flexWrap: "wrap" }}>
                    {selected.transcription.enabled ? (
                      <span className="ac-badge ac-badge-info">Transcription was on</span>
                    ) : (
                      <span className="ac-badge">Transcription was off</span>
                    )}
                    {transcript?.available ? (
                      <span className="ac-badge ac-badge-success">{transcript.wordCount} words captured</span>
                    ) : (
                      <span className="ac-badge ac-badge-warning">No transcript</span>
                    )}
                  </div>

                  {!transcript?.available && (
                    <Alert tone="warning">
                      <TriangleAlert size={13} style={{ verticalAlign: "-2px", marginRight: 4 }} />
                      There is no transcript for this meeting, so no summary or action items can be produced from it.
                      Turn transcription on for the meeting, and have each participant consent in Settings, before it
                      starts.
                    </Alert>
                  )}

                  <div className="ac-row" style={{ flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className="ac-btn ac-btn-primary"
                      onClick={() => void generateSummary()}
                      disabled={busy !== null || !transcript?.available}
                    >
                      <Sparkles size={15} />
                      {busy === "summary" ? "Writing…" : "Generate summary"}
                    </button>
                    <button
                      type="button"
                      className="ac-btn ac-btn-outline"
                      onClick={() => void extractActions()}
                      disabled={busy !== null || !transcript?.available}
                    >
                      <Bot size={15} />
                      {busy === "actions" ? "Reading…" : "Extract action items"}
                    </button>
                    {googleReady && (
                      <button
                        type="button"
                        className="ac-btn ac-btn-outline"
                        onClick={() => void saveToDrive()}
                        disabled={busy !== null}
                        title="Save the notes and transcript to your Google Drive"
                      >
                        <FolderOpen size={15} />
                        {busy === "drive" ? "Saving…" : "Save to Drive"}
                      </button>
                    )}
                    {driveLink && (
                      <a className="ac-btn ac-btn-ghost ac-btn-sm" href={driveLink} target="_blank" rel="noreferrer">
                        Open in Drive
                      </a>
                    )}
                  </div>
                </div>
              </div>

              {pending.length > 0 && (
                <div className="ac-panel">
                  <div className="ac-panel-head">
                    <h2 className="ac-h3">Proposed action items</h2>
                    <span className="ac-badge ac-badge-warning">{pending.length} awaiting approval</span>
                  </div>
                  <div className="ac-panel-body ac-col">
                    <Alert tone="info">
                      These were extracted from the transcript. None of them is a task yet. An owner or a date is filled
                      in only where the transcript actually stated one.
                    </Alert>

                    {pending.map((proposal) => (
                      <div key={proposal.id} className="ac-card ac-card-tight">
                        <b>{proposal.description}</b>
                        <div className="ac-row" style={{ marginTop: 8, flexWrap: "wrap" }}>
                          {proposal.suggestedAssigneeLabel ? (
                            <span className="ac-badge">Owner: {proposal.suggestedAssigneeLabel}</span>
                          ) : (
                            <span className="ac-badge ac-dim">No owner stated</span>
                          )}
                          {proposal.suggestedDueDate ? (
                            <span className="ac-badge">Due {formatDateTime(proposal.suggestedDueDate)}</span>
                          ) : (
                            <span className="ac-badge ac-dim">No date stated</span>
                          )}
                          {proposal.suggestedPriority && <span className="ac-badge">{proposal.suggestedPriority}</span>}
                        </div>
                        {proposal.sourceExcerpt && (
                          <blockquote
                            className="ac-small ac-muted"
                            style={{
                              margin: "10px 0 0",
                              paddingLeft: 10,
                              borderLeft: "2px solid var(--ac-border-strong)",
                              fontStyle: "italic",
                              lineHeight: 1.6
                            }}
                          >
                            “{proposal.sourceExcerpt}”
                          </blockquote>
                        )}
                        <div className="ac-row" style={{ marginTop: 12 }}>
                          <button type="button" className="ac-btn ac-btn-primary ac-btn-sm" onClick={() => void approve(proposal)}>
                            <Check size={13} />
                            Approve as task
                          </button>
                          <button type="button" className="ac-btn ac-btn-ghost ac-btn-sm" onClick={() => void reject(proposal)}>
                            <X size={13} />
                            Discard
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {summaries.length > 0 && (
                <div className="ac-panel">
                  <div className="ac-panel-head">
                    <h2 className="ac-h3">AI summary</h2>
                    <span className="ac-badge">{summaries[0].model}</span>
                  </div>
                  <div className="ac-panel-body ac-col">
                    {summaries[0].executiveSummary && (
                      <p style={{ margin: 0, lineHeight: 1.7, whiteSpace: "pre-wrap" }}>{summaries[0].executiveSummary}</p>
                    )}
                    <SummaryList title="Key discussion points" items={summaries[0].discussionPoints} />
                    <SummaryList title="Decisions" items={summaries[0].decisions} />
                    <SummaryList title="Problems raised" items={summaries[0].problems} />
                    <SummaryList title="Suggestions" items={summaries[0].suggestions} />
                    <SummaryList title="Follow-ups" items={summaries[0].followUps} />
                    {summaries[0].edited && <span className="ac-small ac-dim">Edited by a person after generation.</span>}
                  </div>
                </div>
              )}

              {recordings.length > 0 && (
                <div className="ac-panel">
                  <div className="ac-panel-head">
                    <h2 className="ac-h3">
                      <Video size={15} style={{ verticalAlign: "-2px", marginRight: 6 }} />
                      Recordings
                    </h2>
                  </div>
                  <div className="ac-panel-body ac-col">
                    {recordings.map((recording) => (
                      <div key={recording.id} className="ac-col" style={{ gap: 8 }}>
                        {/* preload="metadata" so a page with several recordings
                            does not start pulling hundreds of megabytes the
                            moment it opens. */}
                        <video
                          controls
                          preload="metadata"
                          src={recording.url}
                          style={{ width: "100%", borderRadius: 10, background: "#0b0f17" }}
                        />
                        <div className="ac-row-between">
                          <span className="ac-small ac-dim">
                            <RelativeTime value={recording.createdAt} />
                            {recording.durationSeconds
                              ? ` · ${Math.round(recording.durationSeconds / 60)} min`
                              : ""}
                            {` · ${formatBytes(recording.bytes)}`}
                          </span>
                          <div className="ac-row">
                            <a
                              className="ac-btn ac-btn-ghost ac-btn-sm"
                              href={recording.url}
                              download
                              target="_blank"
                              rel="noreferrer"
                            >
                              Download
                            </a>
                            {recording.recordedByMe && (
                              <button
                                type="button"
                                className="ac-btn ac-btn-ghost ac-btn-sm"
                                onClick={() => void removeRecording(recording.id)}
                              >
                                Delete
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {attendance && attendance.attendees.length > 0 && (
                <div className="ac-panel">
                  <div className="ac-panel-head">
                    <h2 className="ac-h3">
                      <Users size={15} style={{ verticalAlign: "-2px", marginRight: 6 }} />
                      Attendance
                    </h2>
                  </div>
                  <div className="ac-panel-body">
                    <div className="ac-list">
                      {attendance.attendees.map((attendee) => (
                        <div key={attendee.id} className="ac-list-row">
                          <div className="ac-grow">
                            <b>{attendee.fullName}</b>
                            <div className="ac-small ac-dim">
                              {attendee.role} · joined {formatDateTime(attendee.joinedAt)}
                              {attendee.sessionCount > 1 ? ` · ${attendee.sessionCount} sessions` : ""}
                            </div>
                          </div>
                          <span className="ac-badge">{formatDuration(attendee.totalSecondsInMeeting)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {transcript?.available && transcript.segments.length > 0 && (
                <details className="ac-panel">
                  <summary className="ac-panel-head" style={{ cursor: "pointer" }}>
                    <h2 className="ac-h3">Transcript ({transcript.wordCount} words)</h2>
                  </summary>
                  <div className="ac-panel-body ac-scroll" style={{ maxHeight: 420 }}>
                    <div className="ac-col" style={{ gap: 10 }}>
                      {transcript.segments.map((segment, index) => (
                        <p key={index} style={{ margin: 0, lineHeight: 1.6 }}>
                          <b className="ac-small">{segment.speakerLabel}: </b>
                          <span className="ac-muted">{segment.text}</span>
                        </p>
                      ))}
                    </div>
                  </div>
                </details>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}

function SummaryList({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <div>
      <div className="ac-label" style={{ marginBottom: 6 }}>
        {title}
      </div>
      <ul className="ac-muted" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7, fontSize: "var(--ac-text-base)" }}>
        {items.map((item, index) => (
          <li key={index}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

function describe(error: unknown, fallback: string): string {
  if (error instanceof ApiError) return error.displayMessage;
  return error instanceof Error ? error.message : fallback;
}
