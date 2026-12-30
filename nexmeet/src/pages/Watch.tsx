import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { Room, RoomEvent, Track, type RemoteTrack, type RemoteTrackPublication } from "livekit-client";
import { Eye, LoaderCircle, Radio, TriangleAlert } from "lucide-react";
import Brand from "../components/Brand";
import { meetingApi } from "../api/index.js";
import { ApiError } from "../api/client.js";
import TrackAudio from "../components/TrackAudio";

type Tile = { id: string; name: string; video?: MediaStreamTrack; audio: MediaStreamTrack[] };

/**
 * View-only stream of a live meeting.
 *
 * Reachable without an AuraClave account: the key in the URL is the only
 * credential. The token the server hands back cannot publish, so there is no
 * microphone or camera to ask for and nothing this page could broadcast even
 * if it tried — the restriction is enforced by LiveKit, not by hiding buttons.
 */
export default function Watch() {
  const { roomName = "" } = useParams();
  const [searchParams] = useSearchParams();
  const key = searchParams.get("key") ?? "";

  const [phase, setPhase] = useState<"connecting" | "watching" | "error" | "ended">("connecting");
  const [message, setMessage] = useState("");
  const [title, setTitle] = useState("");
  const [tiles, setTiles] = useState<Tile[]>([]);
  const roomRef = useRef<Room | null>(null);

  const sync = useCallback((room: Room) => {
    const next: Tile[] = [];
    for (const participant of room.remoteParticipants.values()) {
      const tile: Tile = { id: participant.identity, name: participant.name || "Someone", audio: [] };
      const sharing = Boolean(participant.getTrackPublication(Track.Source.ScreenShare)?.track);
      for (const publication of participant.trackPublications.values()) {
        if (!publication.track) continue;
        if (sharing && publication.source === Track.Source.Camera) continue;
        if (publication.kind === Track.Kind.Video) tile.video = publication.track.mediaStreamTrack;
        if (publication.kind === Track.Kind.Audio) tile.audio.push(publication.track.mediaStreamTrack);
      }
      next.push(tile);
    }
    setTiles(next);
  }, []);

  useEffect(() => {
    if (!roomName || !key) {
      setPhase("error");
      setMessage("This watch link is incomplete.");
      return;
    }

    let active = true;
    const room = new Room({ adaptiveStream: true, dynacast: true });
    roomRef.current = room;

    const onChange = () => sync(room);
    room
      .on(RoomEvent.TrackSubscribed, (_t: RemoteTrack, _p: RemoteTrackPublication) => onChange())
      .on(RoomEvent.TrackUnsubscribed, onChange)
      .on(RoomEvent.TrackUnpublished, onChange)
      .on(RoomEvent.ParticipantConnected, onChange)
      .on(RoomEvent.ParticipantDisconnected, onChange)
      .on(RoomEvent.Disconnected, () => {
        if (active) setPhase("ended");
      });

    void (async () => {
      try {
        const result = await meetingApi.watch({ roomName, key });
        if (!active) return;
        setTitle(result.meeting.title);
        await room.connect(result.url, result.token);
        if (!active) {
          await room.disconnect();
          return;
        }
        setPhase("watching");
        sync(room);
      } catch (error) {
        if (!active) return;
        setPhase("error");
        setMessage(
          error instanceof ApiError || error instanceof Error
            ? error.message
            : "This stream could not be opened."
        );
      }
    })();

    return () => {
      active = false;
      room.removeAllListeners();
      void room.disconnect();
    };
  }, [roomName, key, sync]);

  return (
    <div className="meeting-page">
      <header className="meeting-header">
        <div className="meeting-brand">
          <Brand />
          <span className="meeting-divider" />
          <span className="meeting-room-label">{title || "Live stream"}</span>
        </div>
        <span className="ac-badge">
          <Eye size={12} /> View only
        </span>
      </header>

      <div className="meeting-content" style={{ display: "grid", placeItems: "center" }}>
        {phase === "connecting" && (
          <div className="ac-col" style={{ alignItems: "center", gap: 10 }}>
            <LoaderCircle size={22} className="spin" />
            <p className="ac-muted">Connecting to the stream…</p>
          </div>
        )}

        {phase === "error" && (
          <div className="ac-col" style={{ alignItems: "center", gap: 10, maxWidth: 420, textAlign: "center" }}>
            <TriangleAlert size={22} style={{ color: "var(--ac-danger)" }} />
            <p className="ac-muted">{message}</p>
          </div>
        )}

        {phase === "ended" && (
          <div className="ac-col" style={{ alignItems: "center", gap: 10 }}>
            <p className="ac-muted">The stream has ended.</p>
          </div>
        )}

        {phase === "watching" && (
          <div style={{ width: "100%", height: "100%" }}>
            {tiles.length === 0 ? (
              <div className="ac-col" style={{ alignItems: "center", gap: 10, paddingTop: 80 }}>
                <Radio size={22} className="ac-dim" />
                <p className="ac-muted">Connected. Waiting for someone to turn on a camera or microphone.</p>
              </div>
            ) : (
              <div className="watch-grid">
                {tiles.map((tile) => (
                  <WatchTile key={tile.id} tile={tile} />
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function WatchTile({ tile }: { tile: Tile }) {
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (videoRef.current && tile.video) videoRef.current.srcObject = new MediaStream([tile.video]);
  }, [tile.video]);

  return (
    <div className="watch-tile">
      {tile.video ? (
        <video ref={videoRef} autoPlay playsInline muted={false} />
      ) : (
        <div className="watch-tile-placeholder">{tile.name.charAt(0).toUpperCase()}</div>
      )}
      {/* Audio is a separate element so a camera-off participant is still heard. */}
      {tile.audio.map((track) => <TrackAudio key={track.id} track={track} />)}
      <span className="watch-tile-name">{tile.name}</span>
    </div>
  );
}
