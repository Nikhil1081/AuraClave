import { useCallback, useEffect, useRef, useState } from "react";
import {
  Room,
  RoomEvent,
  Track,
  VideoQuality,
  RemoteTrackPublication,
  ConnectionQuality,
  type Participant,
  type RemoteTrack,
  type AudioCaptureOptions,
  type ScreenShareCaptureOptions
} from "livekit-client";
import { meetingApi } from "../api/index.js";

export type AuraRole = "host" | "presenter" | "audience";

export interface AuraWeavePeer {
  peerId: string;
  userId: string;
  name: string;
  avatarUrl: string;
  role: AuraRole;
  stream?: MediaStream;
  isAudioMuted: boolean;
  isVideoMuted: boolean;
  isScreenSharing: boolean;
  isSpeaking: boolean;
  audioTrackSid?: string;
  networkLevel: 'good' | 'fair' | 'poor';
}


export interface HandRaisedUser {
  peerId: string;
  userId: string;
  name: string;
  avatarUrl: string;
}

export interface ChatMessage {
  id: string;
  peerId: string;
  senderName: string;
  senderAvatar: string;
  text: string;
  time: string;
  isSelf: boolean;
}

/**
 * Offers sound along with the picture. Voice clean-up is off because it
 * mangles music and film, and the meeting's own voices are left out so that
 * nobody hears themselves come back.
 */
const SCREEN_SHARE_OPTIONS: ScreenShareCaptureOptions = {
  audio: {
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    restrictOwnAudio: true
  } as AudioCaptureOptions,
  systemAudio: "include"
};

function deviceMessage(device: "microphone" | "camera", err: unknown): string {
  const name = err instanceof Error ? err.name : "";
  if (name === "NotAllowedError") return `Your ${device} is blocked. Allow it in your browser's site settings.`;
  if (name === "NotFoundError") return `No ${device} was found.`;
  return `Your ${device} could not start. Another app may be using it.`;
}

function participantPeerId(participant: Participant): string {
  return participant.identity;
}

function participantStream(participant: Participant, stream = new MediaStream()): MediaStream {
  const tracks: MediaStreamTrack[] = [];
  // A <video> plays only the first video track it is given. The camera was
  // usually published first, so viewers saw it instead of the shared screen.
  const sharing = Boolean(participant.getTrackPublication(Track.Source.ScreenShare)?.track);
  participant.trackPublications.forEach((publication) => {
    if (sharing && publication.source === Track.Source.Camera) return;
    if (publication.track?.mediaStreamTrack) {
      tracks.push(publication.track.mediaStreamTrack);
    }
  });
  // The microphone goes ahead of shared sound: captions listen to the first
  // audio track, and should hear the person rather than their video.
  const microphone = participant.getTrackPublication(Track.Source.Microphone)?.track?.mediaStreamTrack;
  tracks.sort((a, b) => Number(b === microphone) - Number(a === microphone));
  const micIsLate = microphone !== undefined && stream.getAudioTracks()[0] !== microphone;
  const desiredTracks = new Set(tracks);
  stream.getTracks().forEach((track) => {
    if (!desiredTracks.has(track) || (micIsLate && track.kind === "audio")) stream.removeTrack(track);
  });
  tracks.forEach((track) => {
    if (!stream.getTracks().includes(track)) stream.addTrack(track);
  });
  return stream;
}

function mapConnectionQuality(quality: ConnectionQuality | undefined): 'good' | 'fair' | 'poor' {
  if (quality === ConnectionQuality.Poor) return 'fair';
  if (quality === ConnectionQuality.Lost) return 'poor';
  // Default to 'good' (green) for Excellent, Good, or initial Unknown when connected
  return 'good';
}

function peerFromParticipant(participant: Participant, stream?: MediaStream): AuraWeavePeer {
  const participantMediaStream = participantStream(participant, stream);
  const microphonePublication = participant.getTrackPublication(Track.Source.Microphone);
  const cameraPublication = participant.getTrackPublication(Track.Source.Camera);
  return {
    peerId: participantPeerId(participant),
    userId: participant.identity,
    name: participant.name || participant.identity,
    avatarUrl: "",
    role: "presenter",
    stream: participantMediaStream,
    isAudioMuted: microphonePublication
      ? microphonePublication.isMuted
      : !participant.isMicrophoneEnabled,
    isVideoMuted: cameraPublication
      ? cameraPublication.isMuted
      : !participant.isCameraEnabled,
    isScreenSharing: participant.isScreenShareEnabled,
    isSpeaking: participant.isSpeaking,
    audioTrackSid: microphonePublication?.trackSid,
    networkLevel: mapConnectionQuality(participant.connectionQuality)
  };
}

function prioritizeScreenShare(participant: Participant) {
  const publication = participant.getTrackPublication(Track.Source.ScreenShare);
  if (!(publication instanceof RemoteTrackPublication)) return;
  publication.setVideoQuality(VideoQuality.HIGH);
  publication.setVideoDimensions({ width: 1920, height: 1080 });
}

export function useAuraWeave({
  roomName,
  user,
  isHost
}: {
  roomName: string;
  user: { id: string; name: string; avatarUrl?: string } | null;
  isHost: boolean;
}) {
  const [room] = useState(() => new Room({ adaptiveStream: true, dynacast: true }));
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [peers, setPeers] = useState<Map<string, AuraWeavePeer>>(new Map());
  const [isAudioMuted, setIsAudioMuted] = useState(true);
  /** LiveKit's own voice-activity detection on the published track. */
  const [isLocalSpeaking, setIsLocalSpeaking] = useState(false);
  /**
   * Peers who have captions switched on.
   *
   * Transcription happens on each speaker's own machine, so a participant
   * only ever captions themselves. That meant captions appeared to be broken
   * unless every single person in the room had turned them on: you enabled
   * them, saw your own words, and concluded the other person's were lost.
   *
   * Announcing who wants captions lets a client transcribe its own speech
   * because somebody else is reading, which is what people expect from Meet.
   */
  const [peersWantingCaptions, setPeersWantingCaptions] = useState<Set<string>>(new Set());
  const [isVideoMuted, setIsVideoMuted] = useState(true);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [totalParticipants, setTotalParticipants] = useState(1);
  const [connected, setConnected] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState<
    'connecting' | 'connected' | 'reconnecting' | 'disconnected'
  >('disconnected');
  const [error, setError] = useState<string | null>(null);
  const [handsRaised, setHandsRaised] = useState<HandRaisedUser[]>([]);
  const [myHandRaised, setMyHandRaised] = useState(false);
  // peerId lets a reaction float from the tile of whoever sent it instead of
  // from one shared corner of the screen.
  const [reactions, setReactions] = useState<
    { id: string; emoji: string; name: string; peerId: string }[]
  >([]);
  const [networkLevel, setNetworkLevel] = useState<'good' | 'fair' | 'poor'>('good');
  const onCaptionReceivedRef = useRef<
    ((speaker: string, text: string, lang: string) => void) | null
  >(null);
  const localStreamRef = useRef<MediaStream>(new MediaStream());
  const incomingChunksRef = useRef(new Map<string, {chunks: string[]; total: number}>());
  const peerStreamsRef = useRef<Map<string, MediaStream>>(new Map());
  const refreshingTokenRef = useRef(false);

  const syncLocal = useCallback(() => {
    const stream = participantStream(room.localParticipant, localStreamRef.current);
    setLocalStream(stream);
    setIsAudioMuted(!room.localParticipant.isMicrophoneEnabled);
    setIsLocalSpeaking(room.localParticipant.isSpeaking);
    setIsVideoMuted(!room.localParticipant.isCameraEnabled);
    setIsScreenSharing(room.localParticipant.isScreenShareEnabled);
  }, [room]);

  const syncPeers = useCallback(() => {
    const next = new Map<string, AuraWeavePeer>();
    room.remoteParticipants.forEach((participant) => {
      prioritizeScreenShare(participant);
      const stream = peerStreamsRef.current.get(participant.identity) || new MediaStream();
      peerStreamsRef.current.set(participant.identity, stream);
      next.set(participant.identity, peerFromParticipant(participant, stream));
    });
    peerStreamsRef.current.forEach((_stream, peerId) => {
      if (!room.remoteParticipants.get(peerId)) peerStreamsRef.current.delete(peerId);
    });
    setPeers(next);
    setTotalParticipants(room.numParticipants || 1);
  }, [room]);

  const refreshParticipant = useCallback(
    (participant: Participant) => {
      if (participant === room.localParticipant) {
        syncLocal();
      } else {
        syncPeers();
      }
    },
    [room, syncLocal, syncPeers]
  );

  useEffect(() => {
    if (!roomName || !user?.id) return;
    let active = true;

    const onTrackChanged = (_track?: RemoteTrack, _publication?: RemoteTrackPublication, participant?: Participant) => {
      if (participant) refreshParticipant(participant);
    };
    const onParticipantChanged = (_publication: unknown, participant: Participant) =>
      refreshParticipant(participant);
    // ---- Chat data handling with chunk reassembly ----
  const onData = (payload: Uint8Array, participant?: Participant) => {
    try {
      if (payload.byteLength > 64_000) return;
      const message = JSON.parse(new TextDecoder().decode(payload));
      if (!message || typeof message !== "object") return;
      // Chunked chat messages
      if (
        message.type === "chat" &&
        typeof message.chunkData === "string" &&
        typeof message.id === "string" &&
        Number.isInteger(message.totalChunks) &&
        Number.isInteger(message.chunkIndex) &&
        message.totalChunks > 0 &&
        message.totalChunks <= 32 &&
        message.chunkIndex >= 0 &&
        message.chunkIndex < message.totalChunks
      ) {
        const id = message.id;
        let entry = incomingChunksRef.current.get(id);
        if (!entry) {
          entry = { chunks: new Array(message.totalChunks), total: message.totalChunks };
          incomingChunksRef.current.set(id, entry);
        }
        entry.chunks[message.chunkIndex] = message.chunkData;
        // If all chunks received, reassemble
        if (entry.chunks.filter(Boolean).length === entry.total) {
          const fullStr = entry.chunks.join("");
          try {
            const fullMsg = JSON.parse(fullStr);
            if (typeof fullMsg?.text === "string" && fullMsg.text.length <= 4000) {
              setChatMessages((prev) => [
                ...prev,
                {
                  id: String(fullMsg.id || id),
                  peerId: participant?.identity || "",
                  senderName: participant?.name || "Participant",
                  senderAvatar: "",
                  text: fullMsg.text,
                  time: String(fullMsg.time || ""),
                  isSelf: false
                }
              ]);
            }
          } catch {}
          incomingChunksRef.current.delete(id);
        }
        return; // done handling chunked message
      }
      // Non‑chunked or other message types
      if (message.type === "chat" && typeof message.text === "string" && message.text.length <= 4000) {
        setChatMessages((previous) => [
          ...previous,
          {
            id: String(message.id || `${Date.now()}`),
            peerId: participant?.identity || "",
            senderName: participant?.name || "Participant",
            senderAvatar: "",
            text: message.text,
            time: String(message.time || ""),
            isSelf: false
          }
        ]);
      } else if (
        message.type === "caption" &&
        typeof message.speaker === "string" &&
        typeof message.text === "string" &&
        message.text.length <= 2000
      ) {
        // The name comes from LiveKit's view of who sent the packet, never
        // from the packet itself. A participant must not be able to put words
        // in someone else's mouth by typing their name into the payload.
        const senderName = participant?.name || participant?.identity || "Participant";
        onCaptionReceivedRef.current?.(
          senderName.slice(0, 120),
          message.text,
          typeof message.lang === "string" ? message.lang.slice(0, 8) : "en"
        );
      } else if (message.type === "hand") {
        const handUser: HandRaisedUser = {
          peerId: participant?.identity || "",
          userId: participant?.identity || "",
          name: participant?.name || "Participant",
          avatarUrl: ""
        };
        setHandsRaised((previous) =>
          Boolean(message.raised)
            ? [...previous.filter((item) => item.peerId !== handUser.peerId), handUser]
            : previous.filter((item) => item.peerId !== handUser.peerId)
        );
      } else if (message.type === "captions" && typeof message.wants === "boolean") {
        const id = participant?.identity;
        if (id) {
          setPeersWantingCaptions((previous) => {
            const has = previous.has(id);
            if (has === message.wants) return previous;
            const next = new Set(previous);
            if (message.wants) next.add(id);
            else next.delete(id);
            return next;
          });
        }
      } else if (message.type === "reaction" && typeof message.emoji === "string" && message.emoji.length <= 16) {
        const reaction = {
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          emoji: message.emoji,
          name: participant?.name || "Participant",
          peerId: participant?.identity ?? ""
        };
        setReactions((previous) => [...previous.slice(-24), reaction]);
        window.setTimeout(() => {
          setReactions((previous) => previous.filter((item) => item.id !== reaction.id));
        }, 3000);
      }
    } catch {
      setError("Received invalid meeting data from LiveKit.");
    }
  };

    async function connect() {
      try {
        // /meetings/join decides admission and grants server-side, so the
        // response may legitimately carry no token (waiting room).
        const data = await meetingApi.join(roomName);
        if (data.admission !== "admitted" || !data.token || !data.url) {
          throw new Error("You have not been admitted to this meeting yet.");
        }

        room
          .on(RoomEvent.TrackSubscribed, onTrackChanged)
          .on(RoomEvent.TrackUnsubscribed, onTrackChanged)
          // Unsubscribed fires while the track is still listed, so a screen that
          // has just stopped is only gone, and the camera back, after this one.
          .on(RoomEvent.TrackUnpublished, onParticipantChanged)
          .on(RoomEvent.LocalTrackPublished, () => syncLocal())
          .on(RoomEvent.LocalTrackUnpublished, () => syncLocal())
          .on(RoomEvent.TrackMuted, onParticipantChanged)
          .on(RoomEvent.TrackUnmuted, onParticipantChanged)
          .on(RoomEvent.ParticipantConnected, (participant) => refreshParticipant(participant))
          .on(RoomEvent.ParticipantDisconnected, (participant) => {
            // Drop their caption interest with them, or the room keeps
            // transcribing for someone who left.
            setPeersWantingCaptions((previous) => {
              if (!previous.has(participant.identity)) return previous;
              const next = new Set(previous);
              next.delete(participant.identity);
              return next;
            });
            syncPeers();
          })
          .on(RoomEvent.ActiveSpeakersChanged, () => {
            // Local too: the caption pipeline needs to know whether *we* are
            // the one talking, not just who else is.
            syncLocal();
            syncPeers();
          })
          .on(RoomEvent.Reconnecting, () => setConnectionStatus('reconnecting'))
          .on(RoomEvent.Reconnected, () => {
            setConnectionStatus('connected');
            syncLocal();
            syncPeers();
          })
          .on(RoomEvent.Disconnected, () => {
            if (refreshingTokenRef.current) return;
            setConnected(false);
            setConnectionStatus('disconnected');
          })
          .on(RoomEvent.ConnectionQualityChanged, (quality: ConnectionQuality, participant: Participant) => {
            if (participant === room.localParticipant) {
              setNetworkLevel(mapConnectionQuality(quality));
            }
            // Also refresh remote peers so their tiles update
            syncPeers();
          })
          .on(RoomEvent.DataReceived, onData);

        setConnectionStatus('connecting');
        await room.connect(data.url, data.token);
        if (!active) {
          await room.disconnect();
          return;
        }
        // A blocked or missing microphone must not keep anyone out: they can
        // still watch, chat and share their screen.
        try {
          await room.localParticipant.setMicrophoneEnabled(true);
        } catch (micError) {
          setError(deviceMessage("microphone", micError));
        }
        if (!active) return;
        syncLocal();
        syncPeers();
        setConnected(true);
        setConnectionStatus('connected');

        const refreshToken = async () => {
          try {
            const refreshed = await meetingApi.join(roomName);
            if (refreshed.admission !== "admitted" || !refreshed.token || !refreshed.url) {
              throw new Error("Unable to refresh the meeting token.");
            }

            const microphoneEnabled = room.localParticipant.isMicrophoneEnabled;
            const cameraEnabled = room.localParticipant.isCameraEnabled;
            const screenShareEnabled = room.localParticipant.isScreenShareEnabled;

            // Reconnect before the two-hour token expires. Keeping tracks alive
            // avoids ending the meeting when LiveKit rotates the credentials.
            refreshingTokenRef.current = true;
            await room.disconnect(false);
            await room.connect(refreshed.url, refreshed.token);
            await room.localParticipant.setMicrophoneEnabled(microphoneEnabled);
            await room.localParticipant.setCameraEnabled(cameraEnabled);
            if (screenShareEnabled) {
              await room.localParticipant.setScreenShareEnabled(true, SCREEN_SHARE_OPTIONS);
            }
            syncLocal();
            syncPeers();
          } catch (refreshError) {
            setConnected(false);
            setConnectionStatus('reconnecting');
            setError(
              refreshError instanceof Error
                ? `Meeting token refresh failed: ${refreshError.message}`
                : "Meeting token refresh failed."
            );
          } finally {
            refreshingTokenRef.current = false;
          }
        };

        const refreshTimer = window.setInterval(refreshToken, 90 * 60 * 1000);
        return () => window.clearInterval(refreshTimer);
      } catch (err) {
        if (active) {
          setConnectionStatus('disconnected');
          setError(err instanceof Error ? err.message : "Unable to connect to the meeting SFU.");
        }
      }
    }

    let cleanupRefresh: (() => void) | undefined;
    connect().then((cleanup) => {
      cleanupRefresh = cleanup;
    });
    return () => {
      active = false;
      cleanupRefresh?.();
      room.removeAllListeners();
      room.disconnect();
      setConnected(false);
      setConnectionStatus('disconnected');
    };
  }, [room, roomName, user?.id, isHost, refreshParticipant, syncLocal, syncPeers]);

  const toggleAudio = useCallback(async () => {
    try {
      await room.localParticipant.setMicrophoneEnabled(!room.localParticipant.isMicrophoneEnabled);
      setError("");
    } catch (err) {
      setError(deviceMessage("microphone", err));
    }
    syncLocal();
  }, [room, syncLocal]);

  const toggleVideo = useCallback(async () => {
    try {
      await room.localParticipant.setCameraEnabled(!room.localParticipant.isCameraEnabled);
      setError("");
    } catch (err) {
      setError(deviceMessage("camera", err));
    }
    syncLocal();
  }, [room, syncLocal]);

  /** Resolves to "silent" when a share has just started without any sound. */
  const toggleScreenShare = useCallback(async (): Promise<"silent" | undefined> => {
    try {
      const willEnable = !room.localParticipant.isScreenShareEnabled;
      await room.localParticipant.setScreenShareEnabled(willEnable, SCREEN_SHARE_OPTIONS);
      if (willEnable) {
        const publication = room.localParticipant.getTrackPublication(Track.Source.ScreenShare);
        const mediaTrack = publication?.track?.mediaStreamTrack;
        if (mediaTrack) mediaTrack.contentHint = "detail";
        if (mediaTrack && !room.localParticipant.getTrackPublication(Track.Source.ScreenShareAudio)) return "silent";
      }
    } catch (err) {
      console.error("Screen share error:", err);
    } finally {
      syncLocal();
    }
  }, [room, syncLocal]);

  // ------------------- Chat message chunking -------------------
  const MAX_DATA_BYTES = 15000; // LiveKit reliable data safe limit
  const chunkString = (str: string): string[] => {
    const encoder = new TextEncoder();
    const bytes = encoder.encode(str);
    const chunks: string[] = [];
    for (let i = 0; i < bytes.length; i += MAX_DATA_BYTES) {
      const slice = bytes.slice(i, i + MAX_DATA_BYTES);
      chunks.push(new TextDecoder().decode(slice));
    }
    return chunks;
  };

  const sendChatMessage = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      const baseMessage = {
        type: "chat",
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        text: trimmed,
        time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
      };
      // Optimistically add to UI
      setChatMessages((prev) => [
        ...prev,
        { ...baseMessage, peerId: user?.id || "", senderName: user?.name || "You", senderAvatar: user?.avatarUrl || "", isSelf: true }
      ]);
      // Chunk payload and send sequentially
      const payload = JSON.stringify(baseMessage);
      const chunks = chunkString(payload);
      for (let i = 0; i < chunks.length; i++) {
        const chunkMsg = {
          ...baseMessage,
          chunkIndex: i,
          totalChunks: chunks.length,
          chunkData: chunks[i]
        };
        await room.localParticipant.publishData(
          new TextEncoder().encode(JSON.stringify(chunkMsg)),
          { reliable: true }
        );
        await new Promise((r) => setTimeout(r, 10)); // small pause
      }
    },
    [room, user]
  );

  const announceCaptionInterest = useCallback(
    async (wants: boolean) => {
      await room.localParticipant.publishData(
        new TextEncoder().encode(JSON.stringify({ type: "captions", wants })),
        { reliable: true }
      );
    },
    [room]
  );

  const broadcastCaption = useCallback(
    // The language the line was spoken in travels with it. Without it a
    // receiver cannot tell whether it needs translating, and translating a
    // line that is already in your language is both a wasted model call and
    // a way to make good text worse.
    async (speaker: string, text: string, lang: string) => {
      await room.localParticipant.publishData(
        new TextEncoder().encode(JSON.stringify({ type: "caption", speaker, text, lang })),
        { reliable: true }
      );
    },
    [room]
  );

  const toggleRaiseHand = useCallback(async () => {
    const raised = !myHandRaised;
    setMyHandRaised(raised);
    await room.localParticipant.publishData(
      new TextEncoder().encode(JSON.stringify({ type: "hand", raised })),
      { reliable: true }
    );
    setHandsRaised((previous) =>
      raised
        ? [...previous.filter((item) => item.peerId !== user?.id), {
            peerId: user?.id || "",
            userId: user?.id || "",
            name: user?.name || "You",
            avatarUrl: user?.avatarUrl || ""
          }]
        : previous.filter((item) => item.peerId !== user?.id)
    );
  }, [myHandRaised, room, user]);

  const sendReaction = useCallback(async (emoji: string) => {
    await room.localParticipant.publishData(
      new TextEncoder().encode(JSON.stringify({ type: "reaction", emoji })),
      { reliable: true }
    );
    const reaction = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      emoji,
      name: user?.name || "You",
      peerId: room.localParticipant.identity
    };
    setReactions((previous) => [...previous.slice(-24), reaction]);
    window.setTimeout(() => {
      setReactions((previous) => previous.filter((item) => item.id !== reaction.id));
    }, 3000);
  }, [room, user]);

  return {
    myPeerId: user?.id || "",
    role: isHost ? "host" as AuraRole : "presenter" as AuraRole,
    isStageMember: true,
    localStream,
    peers: Array.from(peers.values()),
    audienceCount: 0,
    totalParticipants,
    handsRaised,
    myHandRaised,
    reactions,
    isAudioMuted,
    isLocalSpeaking,
    isVideoMuted,
    isScreenSharing,
    chatMessages,
    sendChatMessage,
    connected,
    connectionStatus,
    error,
    toggleAudio,
    toggleVideo,
    toggleScreenShare,
    toggleRaiseHand,
    sendReaction,
    promoteToStage: () => {},
    demoteToAudience: () => {},
    broadcastCaption,
    announceCaptionInterest,
    someoneWantsCaptions: peersWantingCaptions.size > 0,
    networkLevel,
    setOnCaptionReceived: (fn: (speaker: string, text: string, lang: string) => void) => {
      onCaptionReceivedRef.current = fn;
    }
  };
}
