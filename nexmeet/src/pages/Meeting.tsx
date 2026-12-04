import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { LoaderCircle, VideoOff } from "lucide-react";
import Brand from "../components/Brand";
import WaitingRoom from "../components/WaitingRoom";
import AuraWeaveConference from "../components/AuraWeaveConference";
import { ApiError, meetingApi, type Meeting as MeetingRecord } from "../api/index.js";
import { useSocketEvent } from "../hooks/useSocketEvent.js";
import { SOCKET_EVENTS, connectSocket, joinRoom, leaveRoom } from "../lib/socket.js";

type Phase = "checking" | "waiting" | "rejected" | "admitted" | "unavailable" | "error";

/**
 * Resolves a room code into a meeting and an admission decision before the
 * conference mounts.
 *
 * Admission is decided by the server when the token is requested, and the
 * outcome arrives over Socket.IO rather than by polling, so a waiting
 * participant enters the moment the host admits them.
 */
export default function MeetingPage() {
  const { roomName = "" } = useParams();
  const [phase, setPhase] = useState<Phase>("checking");
  const [meeting, setMeeting] = useState<MeetingRecord | null>(null);
  const [canModerate, setCanModerate] = useState(false);
  const [message, setMessage] = useState("");

  const attemptJoin = useCallback(async () => {
    if (!roomName) {
      setPhase("error");
      setMessage("No meeting code was given.");
      return;
    }

    try {
      const result = await meetingApi.join(roomName);
      setMeeting(result.meeting);
      setCanModerate(Boolean(result.canModerate));
      setPhase(result.admission === "admitted" ? "admitted" : "waiting");
    } catch (error) {
      if (error instanceof ApiError && error.isUnavailable) {
        // LiveKit is not configured on the server. Say so rather than showing
        // a meeting UI that cannot connect.
        setPhase("unavailable");
        setMessage(error.message);
        return;
      }
      if (error instanceof ApiError && error.status === 403) {
        setPhase("rejected");
        setMessage(error.message);
        return;
      }
      setPhase("error");
      setMessage(error instanceof Error ? error.message : "Could not join this meeting.");
    }
  }, [roomName]);

  useEffect(() => {
    connectSocket();
    void attemptJoin();
  }, [attemptJoin]);

  useEffect(() => {
    if (!meeting) return;
    joinRoom("meeting", meeting.id);
    return () => leaveRoom("meeting", meeting.id);
  }, [meeting]);

  useSocketEvent<{ meetingId: string; admission: string }>(SOCKET_EVENTS.MEETING_ADMISSION, (payload) => {
    if (!meeting || payload.meetingId !== meeting.id) return;
    if (payload.admission === "admitted") void attemptJoin();
    if (payload.admission === "rejected") {
      setPhase("rejected");
      setMessage("The host declined your request to join.");
    }
  });

  if (phase === "checking") {
    return (
      <div className="loading-screen">
        <LoaderCircle className="spin" /> Preparing your meeting…
      </div>
    );
  }

  if (phase === "waiting" || phase === "rejected") {
    return <WaitingRoom roomName={roomName} status={phase} />;
  }

  if (phase === "unavailable") {
    return (
      <div className="center-page">
        <div className="setup-card">
          <Brand />
          <h2>Video meetings are not set up yet</h2>
          <p className="muted">{message}</p>
          <p className="muted" style={{ fontSize: 12 }}>
            Everything else in AuraClave keeps working. Once the LiveKit keys are added to the server
            environment, this meeting link will work without any other change.
          </p>
          <Link className="button primary full" to="/">
            Back to AuraClave
          </Link>
        </div>
      </div>
    );
  }

  if (phase === "error" || !meeting) {
    return (
      <div className="center-page">
        <div className="setup-card">
          <Brand />
          <h2>
            <VideoOff size={22} style={{ verticalAlign: "-3px", marginRight: 8 }} />
            Unable to join
          </h2>
          <p className="muted">{message}</p>
          <Link className="button primary full" to="/">
            Back to AuraClave
          </Link>
        </div>
      </div>
    );
  }

  return <AuraWeaveConference roomName={meeting.roomName} meetingId={meeting.id} isHost={canModerate} />;
}
