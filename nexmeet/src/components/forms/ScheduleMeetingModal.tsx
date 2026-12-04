import { useState } from "react";
import type { WorkspaceMemberSummary } from "../../api/index.js";
import { Alert, Avatar, Field, Modal } from "../ui/index.js";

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

export type ScheduleMeetingValues = {
  title: string;
  description: string;
  scheduledStart: string;
  durationMinutes: number;
  timezone: string;
  inviteeIds: string[];
  transcription: { enabled: boolean; language: string };
};

/**
 * Its own component so the form's state does not live in MeetingsPage, which
 * renders the list of upcoming meetings behind this modal.
 */
export default function ScheduleMeetingModal({
  open,
  members,
  showInvitees,
  onClose,
  onSchedule
}: {
  open: boolean;
  members: WorkspaceMemberSummary[];
  showInvitees: boolean;
  onClose: () => void;
  onSchedule: (values: ScheduleMeetingValues) => Promise<void>;
}) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [start, setStart] = useState(defaultStart);
  const [duration, setDuration] = useState(30);
  const [invitees, setInvitees] = useState<string[]>([]);
  const [transcribe, setTranscribe] = useState(false);
  const [language, setLanguage] = useState("en");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

  function close() {
    setError("");
    onClose();
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) return;

    const startsAt = new Date(start);
    if (Number.isNaN(startsAt.getTime())) {
      setError("That start time is not a valid date.");
      return;
    }

    setSaving(true);
    setError("");
    try {
      await onSchedule({
        title: trimmed,
        description: description.trim(),
        // datetime-local has no zone, so interpret it in the browser's zone
        // and send an absolute instant plus the zone it was chosen in.
        scheduledStart: startsAt.toISOString(),
        durationMinutes: duration,
        timezone,
        inviteeIds: invitees,
        transcription: { enabled: transcribe, language }
      });
      setTitle("");
      setDescription("");
      setStart(defaultStart());
      setInvitees([]);
      onClose();
    } catch (scheduleError) {
      setError(scheduleError instanceof Error ? scheduleError.message : "Could not schedule that meeting.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      title="Schedule a meeting"
      onClose={close}
      wide
      footer={
        <>
          <button type="button" className="ac-btn ac-btn-ghost" onClick={close}>
            Cancel
          </button>
          <button
            type="submit"
            form="schedule-meeting"
            className="ac-btn ac-btn-primary"
            disabled={saving || !title.trim()}
          >
            {saving ? "Scheduling…" : "Schedule meeting"}
          </button>
        </>
      }
    >
      <form id="schedule-meeting" onSubmit={submit} className="ac-col">
        {error && <Alert tone="danger">{error}</Alert>}
        <Field label="Title">
          <input className="ac-input" value={title} onChange={(event) => setTitle(event.target.value)} autoFocus maxLength={200} />
        </Field>
        <Field label="Agenda" hint="Optional. Shown to everyone invited.">
          <textarea
            className="ac-textarea"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            maxLength={2000}
          />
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

        {showInvitees && (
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
  );
}
