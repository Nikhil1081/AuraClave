import { useCallback, useEffect, useState } from "react";
import { Check, LoaderCircle, UserCheck, X } from "lucide-react";
import { meetingApi } from "../api/index.js";
import { useSocketEvent } from "../hooks/useSocketEvent.js";
import { SOCKET_EVENTS } from "../lib/socket.js";

interface WaitingPerson {
  id: string;
  fullName: string;
  email: string;
  avatarUrl: string;
  requestedAt: string;
}

/**
 * Host-side admission control.
 *
 * Arrivals come over Socket.IO rather than by polling, so a waiting
 * participant is shown the moment they knock. One reconciling fetch runs on
 * mount to cover anyone who arrived before this component did.
 */
export default function HostAdmissionBanner({ meetingId }: { meetingId: string }) {
  const [waiting, setWaiting] = useState<WaitingPerson[]>([]);
  const [isHost, setIsHost] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!meetingId) return;
    try {
      const result = await meetingApi.waiting(meetingId);
      setIsHost(result.isHost);
      setWaiting(result.waiting);
    } catch {
      // A non-host gets an empty list rather than an error.
    }
  }, [meetingId]);

  useEffect(() => {
    void load();
  }, [load]);

  useSocketEvent<{ meetingId: string; participant: WaitingPerson }>(
    SOCKET_EVENTS.MEETING_WAITING_LIST,
    (payload) => {
      if (payload.meetingId !== meetingId) return;
      setWaiting((existing) =>
        existing.some((person) => person.id === payload.participant.id)
          ? existing
          : [...existing, { ...payload.participant, requestedAt: new Date().toISOString() }]
      );
    }
  );

  async function decide(participantId: string, decision: "admit" | "reject") {
    setBusyId(participantId);
    setError("");
    try {
      await meetingApi.decide(meetingId, participantId, decision);
      setWaiting((existing) => existing.filter((person) => person.id !== participantId));
    } catch (decideError) {
      setError(decideError instanceof Error ? decideError.message : "Could not update that request.");
    } finally {
      setBusyId(null);
    }
  }

  if (!isHost || (waiting.length === 0 && !error)) return null;

  return (
    <div className="admission-banner">
      <div className="admission-banner-head">
        <UserCheck size={16} />
        <b>
          {waiting.length} {waiting.length === 1 ? "person is" : "people are"} waiting to join
        </b>
      </div>

      {error && <div className="admission-error">{error}</div>}

      <ul className="admission-list">
        {waiting.map((person) => (
          <li key={person.id}>
            {person.avatarUrl ? (
              <img src={person.avatarUrl} alt={person.fullName} className="admission-avatar" />
            ) : (
              <span className="admission-avatar admission-avatar-initial">
                {person.fullName.charAt(0).toUpperCase()}
              </span>
            )}
            <div className="admission-person">
              <b>{person.fullName}</b>
              <small>{person.email}</small>
            </div>
            <div className="admission-actions">
              <button
                type="button"
                className="admission-admit"
                disabled={busyId === person.id}
                onClick={() => void decide(person.id, "admit")}
                aria-label={`Admit ${person.fullName}`}
              >
                {busyId === person.id ? <LoaderCircle size={14} className="spin" /> : <Check size={14} />}
                Admit
              </button>
              <button
                type="button"
                className="admission-reject"
                disabled={busyId === person.id}
                onClick={() => void decide(person.id, "reject")}
                aria-label={`Decline ${person.fullName}`}
              >
                <X size={14} />
                Decline
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
