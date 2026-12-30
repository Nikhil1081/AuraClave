import { useState, useRef, useEffect, useMemo, useCallback } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  Monitor,
  PhoneOff,
  Share2,
  Sparkles,
  Subtitles,
  CircleDot,
  Square,
  Copy,
  Check,
  LoaderCircle,
  X,
  Users,
  Radio,
  UserCheck,
  MessageSquare,
  Send,
  Hand,
  Smile,
  Maximize2,
  Minimize2,
  PanelRight,
  Wifi,
  WifiOff,
  ChevronDown,
  ChevronUp,
  Edit2,
  PowerOff,
  Grid2x2,
  SquareUser,
  PictureInPicture2,
  Radio as RadioIcon,
  BarChart3
} from "lucide-react";
import Brand from "./Brand";
import ShareMeetingModal from "./ShareMeetingModal";
import HostAdmissionBanner from "./HostAdmissionBanner";
import LanguageSelector from "./LanguageSelector";
import { useAuraWeave, type AuraWeavePeer } from "../lib/auraweave";
import { useAuth } from "../contexts/AuthContext";
import { EmojiPicker } from "./meeting/EmojiPicker";
import { captionApi } from "../api/index";
import { canRecordAudio, startServerCaptions, RATE_LIMIT_PAUSE_MS } from "../lib/serverCaptions";
import { closeAnyPip, openDocumentPip, openVideoPip, pipSupport } from "../lib/pictureInPicture";
import { useLanguage } from "../contexts/LanguageContext";
import { aiApi, meetingApi } from "../api/index.js";
import { Field, Modal } from "./ui/index.js";
import MeetingEngagementPanel from "./MeetingEngagementPanel.js";
import TrackAudio from "./TrackAudio";
import { MeetingRecorder, type RecorderParticipant } from "../lib/meetingRecorder.js";
import { recordingApi } from "../api/index.js";
import { useSocketEvent } from "../hooks/useSocketEvent.js";
import { SOCKET_EVENTS } from "../lib/socket.js";

/**
 * The toolbar showed the raw state value, so the button read "gallery" and
 * "pip" in lower case beside Mute, Record and Chat. It also showed the same
 * two icons for four modes, so the icon said nothing about which one you were
 * in. Names and icons live here instead.
 */
/** Languages a viewer can read captions in, whatever is being spoken. */
const CAPTION_LANGUAGES = [
  { code: "en", label: "English" },
  { code: "hi", label: "हिन्दी" },
  { code: "te", label: "తెలుగు" },
  { code: "ta", label: "தமிழ்" },
  { code: "kn", label: "ಕನ್ನಡ" },
  { code: "ml", label: "മലയാളം" },
  { code: "mr", label: "मराठी" },
  { code: "bn", label: "বাংলা" },
  { code: "gu", label: "ગુજરાતી" },
  { code: "pa", label: "ਪੰਜਾਬੀ" },
  { code: "or", label: "ଓଡ଼ିଆ" }
];

const LAYOUTS = {
  gallery: { label: "Gallery", icon: (size: number) => <Grid2x2 size={size} /> },
  focus: { label: "Focus", icon: (size: number) => <PanelRight size={size} /> },
  speaker: { label: "Speaker", icon: (size: number) => <SquareUser size={size} /> },
  pip: { label: "PiP", icon: (size: number) => <PictureInPicture2 size={size} /> }
} as const;

export default function AuraWeaveConference({
  roomName,
  meetingId,
  isHost
}: {
  roomName: string;
  /** Needed for host moderation, which is scoped by meeting rather than room. */
  meetingId: string;
  isHost: boolean;
}) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { language, t, currentSpeechCode } = useLanguage();

  const [showShareModal, setShowShareModal] = useState(false);
  const [quickCopied, setQuickCopied] = useState(false);
  const [layoutMode, setLayoutMode] = useState<"gallery" | "focus" | "speaker" | "pip">("gallery");
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [moderationError, setModerationError] = useState("");
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [ending, setEnding] = useState(false);
  const [endError, setEndError] = useState("");
  /** Set when the host ends the meeting, so everyone sees why the room closed. */
  const [endedByHost, setEndedByHost] = useState(false);
  const [streamOpen, setStreamOpen] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [watchUrl, setWatchUrl] = useState("");
  const [streamBusy, setStreamBusy] = useState(false);
  const [streamError, setStreamError] = useState("");
  const [watchCopied, setWatchCopied] = useState(false);
  const [engagementOpen, setEngagementOpen] = useState(false);
  const meetingPageRef = useRef<HTMLDivElement>(null);

  // Custom Meeting Name State
  const [meetingTitle, setMeetingTitle] = useState(() => {
    try {
      return localStorage.getItem(`auraclave_title_${roomName}`) || "AuraWeave Meeting";
    } catch {
      return "AuraWeave Meeting";
    }
  });
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [titleInput, setTitleInput] = useState(meetingTitle);

  // Responsive & Collapsible Toolbar State
  const [isToolbarCollapsed, setIsToolbarCollapsed] = useState(false);
  const [isCompactToolbar, setIsCompactToolbar] = useState(false);
  const toolbarContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleResize = () => {
      // Switch between large (icon + text) and compact (icon only) based on window width
      setIsCompactToolbar(window.innerWidth < 880);
    };
    handleResize();
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  // In-Meeting Real-Time Chat State
  const [showChat, setShowChat] = useState(false);
  const [showReactions, setShowReactions] = useState(false);
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const [chatInput, setChatInput] = useState("");
  const chatBottomRef = useRef<HTMLDivElement>(null);

  // AuraWeave 1,000-Participant Engine Hook
  const {
    myPeerId,
    isStageMember,
    localStream,
    peers,
    totalParticipants,
    isAudioMuted,
    isLocalSpeaking,
    isVideoMuted,
    isScreenSharing,
    chatMessages,
    sendChatMessage,
    connected,
    connectionStatus,
    error: rtcError,
    toggleAudio,
    toggleVideo,
    toggleScreenShare,
    toggleRaiseHand,
    myHandRaised,
    handsRaised,
    sendReaction,
    reactions,
    broadcastCaption,
    setOnCaptionReceived,
    announceCaptionInterest,
    someoneWantsCaptions,
    networkLevel
  } = useAuraWeave({
    roomName,
    user: user
      ? {
          id: user.id,
          name: user.fullName || user.email || "You",
          avatarUrl: user.avatarUrl || ""
        }
      : null,
    isHost
  });

  useEffect(() => {
    const handleFullscreenChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", handleFullscreenChange);
  }, []);

  const toggleFullscreen = async () => {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      return;
    }
    await meetingPageRef.current?.requestFullscreen();
  };

  // Global Audio Autoplay Policy Unblocker
  useEffect(() => {
    const unlockAudio = () => {
      document.querySelectorAll("audio").forEach((el) => {
        el.play().catch(() => {});
      });
    };
    window.addEventListener("click", unlockAudio);
    window.addEventListener("touchstart", unlockAudio);
    return () => {
      window.removeEventListener("click", unlockAudio);
      window.removeEventListener("touchstart", unlockAudio);
    };
  }, []);

  // Track chat messages & auto-scroll
  useEffect(() => {
    if (chatMessages.length > 0) {
      const last = chatMessages[chatMessages.length - 1];
      if (!showChat && !last.isSelf) {
        setUnreadChatCount((prev) => prev + 1);
      }
      chatBottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [chatMessages, showChat]);

  const handleSendChat = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!chatInput.trim()) return;
    sendChatMessage(chatInput.trim());
    setChatInput("");
  };

  // Local Video Ref
  const localVideoRef = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (localVideoRef.current && localStream) {
      localVideoRef.current.srcObject = localStream;
    }
  }, [localStream]);

  // Captions state
  const [captionsEnabled, setCaptionsEnabled] = useState(false);
  const [currentCaption, setCurrentCaption] = useState<{ speaker: string; text: string } | null>(null);
  const [transcript, setTranscript] = useState<{ speaker: string; text: string; time: string }[]>([]);
  const recognitionRef = useRef<any>(null);
  const captionTimeoutRef = useRef<any>(null);
  /**
   * Read inside the recogniser callback. A ref rather than a dependency so
   * muting does not tear down and rebuild the recogniser mid-sentence.
   */
  const captionGateRef = useRef({ muted: false, speaking: false, lastSpokeAt: 0 });
  /**
   * When the server said it was rate limited, the time to start trying again.
   *
   * Without this the recorder kept uploading a window every ten seconds into
   * a quota that had already run out, which spent the day's remaining
   * requests on calls that could only fail. Consulted by the same gate that
   * drops silent windows, so a window refused here is never uploaded at all.
   */
  const captionBackoffUntilRef = useRef(0);
  /**
   * Lets someone refuse to be transcribed even while others are reading
   * captions. Transcription runs on their own machine and only their own
   * finished sentences leave it, but it is still their voice being turned
   * into text, so there has to be a way to say no.
   */
  const [captionsOptOut, setCaptionsOptOut] = useState(false);
  /**
   * What the local recogniser is actually doing.
   *
   * It used to fail in silence: onerror handled permission and dropped
   * everything else on the floor, so a network or audio-capture failure
   * stopped captions dead while the interface carried on claiming to listen.
   * Nobody in the room could tell the difference between "nobody is talking"
   * and "this has been broken for ten minutes".
   */
  const [captionStatus, setCaptionStatus] = useState<
    { state: "idle" | "listening" | "unsupported" | "error"; detail?: string }
  >({ state: "idle" });
  /** Keeps speaker view steady through the pauses between sentences. */
  const lastSpeakerRef = useRef<string | null>(null);
  /**
   * True once the viewer picks a layout while a share is running. Reset when
   * the share ends, so the next share starts on presenter again rather than
   * silently inheriting a choice made ten minutes ago.
   */
  const layoutChosenDuringShareRef = useRef(false);
  /** The node moved into the PiP window, and where to put it back. */
  const pipContentRef = useRef<HTMLDivElement>(null);
  const pipHomeRef = useRef<HTMLDivElement>(null);
  const pipHandleRef = useRef<{ close(): void } | null>(null);
  const [pipActive, setPipActive] = useState(false);

  /**
   * Captions as a rolling stack rather than one line that is replaced.
   *
   * A single pill meant a fast speaker's first sentence vanished before it
   * could be read, and a late glance showed nothing at all. Three lines, the
   * newest at the bottom, is what Meet and Teams settled on and it is the
   * right shape: enough to catch up, not enough to cover the video.
   *
   * Interim text from the local recogniser is kept in its own slot and
   * replaced in place as it firms up, so words settle instead of the line
   * flickering between guesses.
   */
  const [captionLines, setCaptionLines] = useState<
    { id: string; speaker: string; text: string; translated: boolean }[]
  >([]);
  const [interimCaption, setInterimCaption] = useState("");
  /** The language this viewer reads, independent of what anyone speaks. */
  const [captionLanguage, setCaptionLanguage] = useState<string>(language);
  const captionLanguageRef = useRef(captionLanguage);
  captionLanguageRef.current = captionLanguage;

  const pushCaptionLine = useCallback(
    (speaker: string, text: string, translated: boolean) => {
      setCaptionLines((previous) => {
        const next = [
          ...previous,
          { id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, speaker, text, translated }
        ];
        // Three on screen. Older lines live on in the transcript.
        return next.slice(-3);
      });
    },
    []
  );

  useEffect(() => {
    setOnCaptionReceived((speaker, text, lang) => {
      const target = captionLanguageRef.current;

      setTranscript((prev) => [
        ...prev,
        {
          speaker,
          text,
          time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
        }
      ]);

      // Same language: show it immediately. Translating here would add a
      // round trip and a model call to produce the words we already have.
      if (!lang || lang === target) {
        pushCaptionLine(speaker, text, false);
        return;
      }

      // Show the original at once so subtitles never stall waiting on a
      // network call, then replace it in place when the translation lands.
      const placeholderId = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      setCaptionLines((previous) =>
        [...previous, { id: placeholderId, speaker, text, translated: false }].slice(-3)
      );

      void captionApi
        .translate(meetingId, text, lang, target)
        .then((result) => {
          if (!result.translated) return;
          setCaptionLines((previous) =>
            previous.map((line) =>
              line.id === placeholderId ? { ...line, text: result.text, translated: true } : line
            )
          );
        })
        .catch(() => {
          // Rate limited, offline, or Groq down. The original is already on
          // screen, which is the right outcome: a caption you can half read
          // beats no caption.
        });
    });
  }, [meetingId, pushCaptionLine, setOnCaptionReceived]);

  useEffect(() => {
    // Lines age out together; a stale caption under a silent speaker is worse
    // than an empty strip.
    if (captionLines.length === 0) return;
    const timer = window.setTimeout(() => setCaptionLines([]), 7000);
    return () => window.clearTimeout(timer);
  }, [captionLines]);

  // Web Speech Recognition for meeting participants
  useEffect(() => {
    // Transcribe when anyone in the room is reading captions, not only when
    // I am. Each person can only caption their own microphone, so requiring
    // everybody to switch it on individually is why captions looked broken:
    // you turned them on, saw your own words, and the other person's never
    // arrived because their recogniser was never started.
    const shouldTranscribe = (captionsEnabled || someoneWantsCaptions) && !captionsOptOut;

    if (!shouldTranscribe || !isStageMember) {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {}
        recognitionRef.current = null;
      }
      setCaptionStatus({ state: "idle" });
      return;
    }

    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    // No Web Speech API: fall back to sending audio windows to the server.
    // This is what makes captions work in Firefox, in Brave, and anywhere
    // else the browser will not do it.
    if (!SpeechRecognition) {
      if (!canRecordAudio() || !localStream) {
        setCaptionStatus({
          state: "unsupported",
          detail: "This browser cannot caption speech."
        });
        return;
      }

      setCaptionStatus({ state: "listening", detail: "Captioning on the server" });
      const speakerName = user?.fullName || user?.email || "Speaker";
      const sourceLang = currentSpeechCode.split("-")[0];

      const session = startServerCaptions({
        stream: localStream,
        // Only windows we actually spoke through are uploaded. Silence costs
        // the same as speech, and a lesson is mostly one person talking.
        wasSpeaking: () => {
          if (Date.now() < captionBackoffUntilRef.current) return false;
          const gate = captionGateRef.current;
          if (gate.muted) return false;
          return gate.speaking || Date.now() - gate.lastSpokeAt < 11_000;
        },
        onWindow: (audio, mimeType) => {
          void captionApi
            .transcribe(meetingId, audio, mimeType, sourceLang)
            .then((result) => {
              // A window that worked clears a fault left over from an earlier
              // one, so the notice does not outlive the problem.
              captionBackoffUntilRef.current = 0;
              setCaptionStatus((current) =>
                current.state === "error"
                  ? { state: "listening", detail: "Captioning on the server" }
                  : current
              );
              const text = result.text.trim();
              if (!text) return;
              pushCaptionLine(speakerName, text, false);
              void broadcastCaption(speakerName, text, sourceLang);
            })
            .catch((error: unknown) => {
              const rateLimited = error instanceof Error && /429/.test(error.message);
              if (rateLimited) {
                captionBackoffUntilRef.current = Date.now() + RATE_LIMIT_PAUSE_MS;
              }
              setCaptionStatus({
                state: "error",
                detail: rateLimited
                  ? "Captions are rate limited. Retrying in a minute."
                  : "Server captions failed."
              });
            });
        }
      });

      if (!session) {
        setCaptionStatus({ state: "unsupported", detail: "This browser cannot caption speech." });
        return;
      }

      return () => {
        session.stop();
        setCaptionStatus({ state: "idle" });
      };
    }

    let isCancelled = false;
    const recognition = new SpeechRecognition();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = currentSpeechCode;

    recognition.onresult = (event: any) => {
      if (isCancelled) return;

      // The Web Speech API listens to the raw microphone, which is not the
      // same thing as "this person is talking". Two ways that goes wrong:
      //
      // Muted. Muting stops LiveKit publishing the track; it does not stop
      // the browser's recogniser, which has its own capture. Captions kept
      // appearing under your name while you sat there muted.
      //
      // Speaker bleed. On laptop speakers the other person's voice comes out
      // of yours, back in through your mic, and gets transcribed as you.
      // Echo cancellation reduces this; it does not remove it.
      //
      // So defer to LiveKit's voice-activity detection on the published
      // track: if it does not think we are speaking, this audio is not ours.
      if (captionGateRef.current.muted) return;

      // Trailing window, not an instantaneous check.
      //
      // The first version demanded that LiveKit think we were speaking at the
      // moment the result arrived, and that silently broke captions for
      // everyone. A final transcript is emitted *after* you stop talking —
      // that is what makes it final — by which point voice-activity detection
      // has already gone quiet. Finals are the only thing broadcast, so every
      // remote participant saw nothing at all. Interim results survived,
      // which is why your own captions still looked fine locally.
      //
      // Two and a half seconds keeps what the check was for: it still rejects
      // audio while muted, and still rejects the other person's voice coming
      // back through your microphone when you have not spoken at all.
      const gate = captionGateRef.current;
      // lastSpokeAt still zero means voice-activity detection has never once
      // reported us, which happens where the server or the browser does not
      // provide it. Falling back to "unmuted is enough" there restores the
      // older, cruder behaviour. That is worse than the gate, but silence is
      // worse than both, and a feature must not depend on a signal that may
      // never arrive.
      const vadSeen = gate.lastSpokeAt > 0;
      if (vadSeen && !gate.speaking && Date.now() - gate.lastSpokeAt > 2500) return;
      let interim = "";
      let final = "";

      for (let i = event.resultIndex; i < event.results.length; ++i) {
        if (event.results[i].isFinal) {
          final += event.results[i][0].transcript;
        } else {
          interim += event.results[i][0].transcript;
        }
      }

      const text = (final || interim).trim();
      if (!text) return;

      const speakerName = user?.fullName || user?.email || "Speaker";

      // Interim text sits in its own slot and is overwritten as the recogniser
      // changes its mind, so the line settles instead of flickering between
      // guesses. It is never broadcast: half-formed words are noise to
      // everyone else, and sending them would multiply the data traffic.
      if (!final.trim()) {
        setInterimCaption(interim.trim());
        return;
      }

      setInterimCaption("");

      if (final.trim()) {
        pushCaptionLine(speakerName, final.trim(), false);
        broadcastCaption(speakerName, final.trim(), currentSpeechCode.split("-")[0]);
        setTranscript((prev) => [
          ...prev,
          {
            speaker: speakerName,
            text: final.trim(),
            time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
          }
        ]);
      }
    };

    // Chrome's recogniser sends audio to a Google service, so "network" is a
    // normal failure on a poor connection and must not be fatal — but it must
    // not be invisible either.
    const REASONS: Record<string, string> = {
      "not-allowed": "Microphone permission is needed for captions.",
      "service-not-allowed": "This browser blocked the speech service.",
      network: "Captions lost their connection to the speech service.",
      "audio-capture": "No microphone available for captions.",
      "language-not-supported": "Captions are not available in this language."
    };

    let retryDelay = 400;

    recognition.onerror = (event: any) => {
      if (isCancelled) return;
      const code = String(event?.error ?? "unknown");

      // Routine and self-correcting: the recogniser simply heard nothing, or
      // we stopped it ourselves. Reporting these as faults would cry wolf.
      if (code === "no-speech" || code === "aborted") return;

      if (code === "not-allowed" || code === "service-not-allowed") {
        setCaptionStatus({ state: "error", detail: REASONS[code] });
        setCaptionsEnabled(false);
        return;
      }

      setCaptionStatus({ state: "error", detail: REASONS[code] ?? `Captions stopped (${code}).` });
      // Back off rather than hammering a service that is already failing.
      retryDelay = Math.min(retryDelay * 2, 10_000);
    };

    recognition.onend = () => {
      if (isCancelled || !shouldTranscribe || !isStageMember) return;
      window.setTimeout(() => {
        if (isCancelled) return;
        try {
          recognition.start();
          setCaptionStatus({ state: "listening" });
          retryDelay = 400;
        } catch {
          // Already running, or refused. The next onend will try again.
        }
      }, retryDelay);
    };

    try {
      recognition.start();
      recognitionRef.current = recognition;
      setCaptionStatus({ state: "listening" });
    } catch (error) {
      setCaptionStatus({
        state: "error",
        detail: error instanceof Error ? error.message : "Captions could not start."
      });
    }

    return () => {
      isCancelled = true;
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      try {
        recognition.stop();
      } catch {}
      if (recognitionRef.current === recognition) {
        recognitionRef.current = null;
      }
    };
  }, [
    captionsEnabled,
    someoneWantsCaptions,
    captionsOptOut,
    currentSpeechCode,
    isStageMember,
    user,
    broadcastCaption,
    pushCaptionLine,
    // The fallback records from this stream, so it has to restart if the
    // microphone track is replaced.
    localStream,
    meetingId
  ]);

  // Zero-Prompt Recording
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [recordingError, setRecordingError] = useState("");
  const [recordingNotice, setRecordingNotice] = useState("");
  const [shareNotice, setShareNotice] = useState("");
  /** 0..1 while a finished recording uploads, null when idle. */
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const recorderRef = useRef<MeetingRecorder | null>(null);
  const recordIntervalRef = useRef<number | null>(null);

  /**
   * Everyone currently in the room, read fresh on every frame by the recorder.
   *
   * A ref rather than a captured value: the recorder's draw loop is started
   * once, and a captured array would freeze the line-up at the moment
   * recording began — which is exactly why the old recording never showed
   * anyone who joined partway through.
   */
  const participantsRef = useRef<RecorderParticipant[]>([]);
  participantsRef.current = [
    { id: "self", name: `${user?.fullName || user?.email || "You"} (you)`, stream: localStream, isVideoMuted },
    ...peers.map((peer) => ({
      id: peer.peerId,
      name: peer.name,
      stream: peer.stream,
      isVideoMuted: peer.isVideoMuted
    }))
  ];

  const stopRecordingTimer = () => {
    if (recordIntervalRef.current !== null) {
      window.clearInterval(recordIntervalRef.current);
      recordIntervalRef.current = null;
    }
  };

  const toggleRecording = async () => {
    setRecordingError("");

    if (isRecording) {
      stopRecordingTimer();
      setIsRecording(false);
      setRecordingSeconds(0);

      const blob = await recorderRef.current?.stop();
      recorderRef.current = null;
      if (!blob) return;

      // Always hand over the file. The upload may fail, the server may have no
      // storage configured, and either way the person must not lose the
      // recording they just made.
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.style.display = "none";
      anchor.href = url;
      anchor.download = `AuraClave-${roomName}-${new Date().toISOString().slice(0, 10)}.webm`;
      document.body.appendChild(anchor);
      anchor.click();
      window.setTimeout(() => {
        document.body.removeChild(anchor);
        URL.revokeObjectURL(url);
      }, 200);

      // Then put it where everyone who was meant to be in the meeting can
      // reach it — which is the point for anyone who missed the session.
      if (!meetingId) return;
      setUploadProgress(0);
      try {
        await recordingApi.upload(meetingId, blob, setUploadProgress);
        setUploadProgress(null);
        setRecordingNotice("Recording saved. Everyone in this meeting can watch it from Meeting history.");
      } catch (error) {
        setUploadProgress(null);
        setRecordingError(
          error instanceof Error
            ? `${error.message} The file has been downloaded to this device.`
            : "The recording could not be saved to the meeting, but it has been downloaded to this device."
        );
      }
      return;
    }

    try {
      const recorder = new MeetingRecorder();
      recorder.start(() => participantsRef.current);
      recorderRef.current = recorder;
      setIsRecording(true);
      setRecordingSeconds(0);
      recordIntervalRef.current = window.setInterval(() => {
        setRecordingSeconds((previous) => previous + 1);
      }, 1000);
    } catch (error) {
      // Not an alert: a modal dialog blocks the page and, in a meeting, the
      // media along with it.
      setRecordingError(error instanceof Error ? error.message : "Recording could not start.");
      recorderRef.current = null;
    }
  };

  // Leaving mid-recording must not leave the canvas loop and audio graph
  // running on a page nobody is looking at.
  useEffect(() => {
    return () => {
      stopRecordingTimer();
      recorderRef.current?.teardown();
      recorderRef.current = null;
    };
  }, []);

  // AI Notes Generation
  const [showAiModal, setShowAiModal] = useState(false);
  const [aiSummary, setAiSummary] = useState("");
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState("");
  const [aiCopied, setAiCopied] = useState(false);

  const handleGenerateAiNotes = async () => {
    setShowAiModal(true);
    setAiLoading(true);
    setAiError("");

    const transcriptText = transcript
      .map((entry) => `[Transcript] ${entry.speaker} [${entry.time}]: ${entry.text}`)
      .join("\n");
    const chatText = chatMessages
      .map((message) => `[Chat] ${message.senderName} [${message.time}]: ${message.text}`)
      .join("\n");
    const notesText = [transcriptText, chatText].filter(Boolean).join("\n") ||
      `Meeting in room ${roomName} with ${totalParticipants} participants.`;

    try {
      const result = await aiApi.assist({
        text: notesText.slice(-20000),
        task: "summarize",
        language
      });
      setAiSummary(result.result || "No notes generated.");
    } catch (err) {
      // A 503 here means GROQ_API_KEY is not set; the message says so.
      setAiError(err instanceof Error ? err.message : "Could not generate AI notes.");
    } finally {
      setAiLoading(false);
    }
  };

  const downloadMeetingTranscript = () => {
    const transcriptText = transcript
      .map((entry) => `[Transcript] ${entry.speaker} [${entry.time}]: ${entry.text}`)
      .join("\n");
    const chatText = chatMessages
      .map((message) => `[Chat] ${message.senderName} [${message.time}]: ${message.text}`)
      .join("\n");
    const content = [
      `AuraClave meeting: ${roomName}`,
      `Exported: ${new Date().toLocaleString()}`,
      "",
      transcriptText || "No live transcript was captured.",
      chatText ? `\n${chatText}` : "\nNo chat messages were captured."
    ].join("\n");
    const url = URL.createObjectURL(new Blob([content], { type: "text/plain;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `AuraClave-${roomName}-transcript.txt`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  /**
   * Leaving: this person goes, the meeting carries on for everyone else.
   *
   * The server call closes their attendance session — it computes `leftAt` and
   * their time in the meeting — so it has to happen even though we navigate
   * away immediately. It is not awaited, because a slow or failed request must
   * not trap someone in a room they asked to leave; `keepalive` is not
   * available here, so the request is simply left in flight.
   */
  const handleScreenShare = async () => {
    const outcome = await toggleScreenShare();
    setShareNotice(
      outcome === "silent"
        ? "Sharing without sound. To include it, stop, share again, and turn on the sound option when you pick what to share."
        : ""
    );
  };

  const handleLeave = () => {
    if (meetingId) void meetingApi.leave(meetingId).catch(() => {});
    navigate("/app/meetings");
  };

  /**
   * Ending: the host closes the room for everyone.
   *
   * The server checks host identity again, marks the meeting ended, closes out
   * every open attendance session and deletes the LiveKit room, which
   * disconnects the other participants. Confirmed first, since it cannot be
   * undone and it affects other people.
   */
  const endForEveryone = async () => {
    if (!meetingId || ending) return;
    setEnding(true);
    setEndError("");
    try {
      await meetingApi.end(meetingId);
      navigate("/app/history");
    } catch (error) {
      setEndError(error instanceof Error ? error.message : "Could not end the meeting.");
      setEnding(false);
    }
  };

  // The server broadcasts this to the meeting room when it ends, so someone who
  // is not the host learns the room closed deliberately rather than watching the
  // video freeze and wondering whether their connection dropped.
  useSocketEvent<{ meetingId: string; status?: string }>(SOCKET_EVENTS.MEETING_UPDATED, (payload) => {
    if (payload.meetingId !== meetingId || payload.status !== "ended") return;
    // The host is already being navigated to the history page by their own
    // action; this notice is for the people on the receiving end of it.
    if (isHost) return;
    setEndedByHost(true);
  });

  // Pick up a stream already running, so reloading the page does not lose the
  // link that viewers are already using.
  useEffect(() => {
    if (!isHost || !meetingId) return;
    let active = true;
    void (async () => {
      try {
        const result = await meetingApi.getStreaming(meetingId);
        if (!active) return;
        setStreaming(result.streaming);
        setWatchUrl(result.watchUrl ?? "");
      } catch {
        // Not knowing is harmless: the button simply shows the idle state.
      }
    })();
    return () => {
      active = false;
    };
  }, [isHost, meetingId]);

  /**
   * Turns view-only streaming on or off.
   *
   * Viewers join the same room on a token that cannot publish, so this costs
   * nothing beyond the extra subscribers. Switching it off remints the key,
   * which is what actually invalidates any link already shared.
   */
  const toggleStreaming = async (next: boolean) => {
    if (!meetingId || streamBusy) return;
    setStreamBusy(true);
    setStreamError("");
    try {
      const result = await meetingApi.setStreaming(meetingId, next);
      setStreaming(result.streaming);
      setWatchUrl(result.watchUrl ?? "");
      setWatchCopied(false);
    } catch (error) {
      setStreamError(error instanceof Error ? error.message : "Could not change the stream.");
    } finally {
      setStreamBusy(false);
    }
  };

  const copyWatchUrl = async () => {
    if (!watchUrl) return;
    try {
      await navigator.clipboard.writeText(watchUrl);
      setWatchCopied(true);
      setTimeout(() => setWatchCopied(false), 2000);
    } catch {
      setStreamError("Could not copy. Select the link and copy it manually.");
    }
  };

  const moderateParticipant = async (
    action: "mute" | "remove",
    peer: AuraWeavePeer
  ) => {
    if (!isHost || !meetingId) return;
    try {
      // peer.peerId is the LiveKit identity, which is the user's id. The server
      // re-checks that the caller is really the host before acting.
      if (action === "mute") await meetingApi.mute(meetingId, peer.peerId);
      else await meetingApi.remove(meetingId, peer.peerId);
      setModerationError("");
    } catch (error) {
      setModerationError(error instanceof Error ? error.message : `Unable to ${action} participant.`);
    }
  };

  const formatTime = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m}:${s < 10 ? "0" : ""}${s}`;
  };

  const myName = user?.fullName || user?.email || "You";
  const myAvatar = user?.avatarUrl || "";
  const myInitial = (myName.trim() || "U")[0].toUpperCase();

  useEffect(() => {
    // Tell the room whether I am reading captions, so others know to
    // transcribe themselves. Announced on change and once on join, because a
    // participant who arrives later has missed every earlier announcement.
    void announceCaptionInterest(captionsEnabled).catch(() => {
      // Data channel not ready yet; the next toggle or join will carry it.
    });
  }, [captionsEnabled, announceCaptionInterest, totalParticipants]);

  useEffect(() => {
    captionGateRef.current.muted = isAudioMuted;
    if (isLocalSpeaking) {
      captionGateRef.current.speaking = true;
      captionGateRef.current.lastSpokeAt = Date.now();
    } else {
      captionGateRef.current.speaking = false;
    }
  }, [isAudioMuted, isLocalSpeaking]);

  /**
   * Identity is peer id and user id. It used to also drop anyone whose display
   * name matched ours, which silently removed a real participant from the call
   * whenever two people shared a name — "Nikhil" and "Nikhil", or two students
   * who never set one. Names are not identifiers.
   */
  const remotePeers = peers.filter(
    (peer) => peer.peerId !== myPeerId && (!user?.id || peer.userId !== user.id)
  );

  const hasScreenShare = isScreenSharing || remotePeers.some(p => p.isScreenSharing);
  useEffect(() => {
    // Remember the speaker, so a pause between sentences does not throw the
    // spotlight back to whoever happens to be first in the list.
    const speaking = remotePeers.find((peer) => peer.isSpeaking);
    if (speaking) lastSpeakerRef.current = speaking.peerId;
  }, [remotePeers]);

  useEffect(() => {
    // A finished share clears the override, so the next one opens on presenter.
    if (!hasScreenShare) layoutChosenDuringShareRef.current = false;
  }, [hasScreenShare]);

  // Built once per render. Scanning the hand and reaction lists inside every
  // tile would be O(tiles x events) for no reason.
  const raisedHandPeerIds = useMemo(
    () => new Set(handsRaised.map((entry) => entry.peerId)),
    [handsRaised]
  );
  const reactionsByPeer = useMemo(() => {
    const map = new Map<string, { id: string; emoji: string }[]>();
    for (const reaction of reactions) {
      const list = map.get(reaction.peerId) ?? [];
      list.push({ id: reaction.id, emoji: reaction.emoji });
      map.set(reaction.peerId, list);
    }
    return map;
  }, [reactions]);

  const pipMode = useMemo(() => pipSupport(), []);

  function restorePipContent() {
    const content = pipContentRef.current;
    const home = pipHomeRef.current;
    // The node was moved, not copied — a cloned video has no srcObject and
    // renders black — so it has to come home or the tile stays empty.
    if (content && home && content.parentElement !== home) home.appendChild(content);
    pipHandleRef.current = null;
    setPipActive(false);
  }

  async function togglePip() {
    if (pipActive) {
      pipHandleRef.current?.close();
      await closeAnyPip();
      restorePipContent();
      return;
    }

    if (pipMode === "document" && pipContentRef.current) {
      const handle = await openDocumentPip(pipContentRef.current, {
        onClose: restorePipContent
      });
      if (handle) {
        pipHandleRef.current = handle;
        setPipActive(true);
      }
      return;
    }

    if (pipMode === "video") {
      // One video only on this path, so it shows whoever is being spoken by.
      const video = meetingPageRef.current?.querySelector<HTMLVideoElement>(".remote-tile video");
      if (video && (await openVideoPip(video))) {
        setPipActive(true);
        video.addEventListener("leavepictureinpicture", () => setPipActive(false), { once: true });
      }
    }
  }

  const screenSharePeer = remotePeers.find((peer) => peer.isScreenSharing);

  /**
   * Speaker view showed every tile in a single grid cell, so they stacked on
   * top of each other. It needs an actual subject: whoever is talking, else
   * whoever was last talking, else the first other person in the room. A shared
   * screen comes before all of them, or it vanished when anyone else spoke.
   */
  const spotlitPeer =
    screenSharePeer ??
    remotePeers.find((peer) => peer.isSpeaking) ??
    remotePeers.find((peer) => peer.peerId === lastSpeakerRef.current) ??
    remotePeers[0];

  /**
   * A share used to force the presenter layout outright, which is why the
   * layout button appeared dead while anyone was presenting — it changed the
   * state and the state was then ignored.
   *
   * Presenter remains the right default the moment a share starts, because it
   * is what people want nine times in ten. It is now a default rather than a
   * cage: choose a layout and that choice is kept, share or no share.
   */
  const gridClass =
    hasScreenShare && !layoutChosenDuringShareRef.current
      ? "layout-screen-share"
      : layoutMode === "focus"
        ? "layout-focus"
        : layoutMode === "speaker"
          ? "layout-speaker-view"
          : layoutMode === "pip"
            ? "layout-pip"
      : (() => {
          const count = 1 + remotePeers.length;
          if (count <= 1) return "grid-1";
          if (count === 2) return "grid-2";
          if (count <= 4) return "grid-4";
          return "grid-multi";
        })();

  return (
    <div className="meeting-page" ref={meetingPageRef}>
      {/* Header */}
      <header className="meeting-header">
        <Link to="/dashboard" className="meeting-brand">
          <Brand small />
          <span className="meeting-divider" />
          <span className="meeting-room-label">Meeting room</span>
        </Link>

        <div className="meeting-header-actions">
          {/* Meeting status with editable title */}
          <div
            className="auraweave-badge"
            title={isHost ? "Click to edit meeting name" : "Meeting Name"}
            style={{ cursor: isHost ? "pointer" : "default", display: "inline-flex", alignItems: "center", gap: "6px" }}
            onClick={() => {
              if (isHost && !isEditingTitle) {
                setTitleInput(meetingTitle);
                setIsEditingTitle(true);
              }
            }}
          >
            <Radio size={13} className="text-live animate-pulse" />
            {isEditingTitle ? (
              <input
                type="text"
                value={titleInput}
                autoFocus
                onChange={(e) => setTitleInput(e.target.value)}
                onBlur={() => {
                  const cleaned = titleInput.trim() || "AuraWeave Meeting";
                  setMeetingTitle(cleaned);
                  try {
                    localStorage.setItem(`auraclave_title_${roomName}`, cleaned);
                  } catch {}
                  setIsEditingTitle(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    const cleaned = titleInput.trim() || "AuraWeave Meeting";
                    setMeetingTitle(cleaned);
                    try {
                      localStorage.setItem(`auraclave_title_${roomName}`, cleaned);
                    } catch {}
                    setIsEditingTitle(false);
                  } else if (e.key === "Escape") {
                    setIsEditingTitle(false);
                  }
                }}
                onClick={(e) => e.stopPropagation()}
                style={{
                  background: "rgb(var(--rgb-shade) / 0.5)",
                  border: "1px solid rgb(var(--rgb-verdigris-400) / 0.7)",
                  borderRadius: "4px",
                  color: "rgb(var(--rgb-white))",
                  fontSize: "12px",
                  padding: "2px 6px",
                  outline: "none"
                }}
              />
            ) : (
              <>
                <span>{meetingTitle}</span>
                {isHost && <Edit2 size={11} className="opacity-60 ml-1 hover:opacity-100" />}
              </>
            )}
          </div>

          <div className="audience-pill" title={`${totalParticipants} total participants in this call`}>
            <Users size={13} />
            <span>{totalParticipants} Participants</span>
          </div>

          <div className="meeting-room-id">
            <span className="status-dot" /> {roomName}
          </div>

          <div className={`meeting-connection-status ${connectionStatus}`}>
            {connectionStatus === "connected" ? <Wifi size={13} /> : <WifiOff size={13} />}
            <span>{connectionStatus === "reconnecting" ? "Reconnecting…" : connectionStatus}</span>
          </div>
          {rtcError && <span className="meeting-connection-error" title={rtcError}>{rtcError}</span>}

          {isHost && <HostAdmissionBanner meetingId={meetingId} />}

          <button
            className={`meeting-share-pill ${quickCopied ? "copied" : ""}`}
            onClick={() => setShowShareModal(true)}
            type="button"
          >
            <Share2 size={14} />
            <span>{quickCopied ? "Link Copied!" : "Share Link"}</span>
          </button>

          <button
            type="button"
            className="control-btn header-icon-btn"
            onClick={toggleFullscreen}
            title={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
            aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
          >
            {isFullscreen ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
          </button>

          <button
            type="button"
            className={`control-btn ${myHandRaised ? "accent" : ""}`}
            onClick={toggleRaiseHand}
            title={myHandRaised ? "Lower hand" : "Raise hand"}
          >
            <Hand size={18} />
            <span>{myHandRaised ? "Lower hand" : "Raise hand"}</span>
          </button>

          <div className="reaction-picker-wrap">
            <button
              type="button"
              className={`control-btn ${showReactions ? "accent" : ""}`}
              onClick={() => setShowReactions((visible) => !visible)}
              title="Send reaction"
              aria-label="Send reaction"
            >
              <Smile size={18} />
              <span>Reactions</span>
            </button>
            {showReactions && (
              <EmojiPicker
                onPick={(emoji) => {
                  void sendReaction(emoji);
                  setShowReactions(false);
                }}
                onClose={() => setShowReactions(false)}
              />
            )}
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <div className={`meeting-content ${showChat || engagementOpen ? "with-chat" : ""}`}>
        <div className="meeting-stage-area">
          {reactions.length > 0 && (
            <div className="meeting-reactions" aria-live="polite">
              {reactions.map((reaction) => (
                <span key={reaction.id} className="meeting-reaction" title={reaction.name}>
                  {reaction.emoji}
                </span>
              ))}
            </div>
          )}
          {moderationError && (
            <div className="meeting-inline-error" role="alert">
              {moderationError}
              <button type="button" onClick={() => setModerationError("")} aria-label="Dismiss error">
                <X size={14} />
              </button>
            </div>
          )}
          {recordingError && (
            <div className="meeting-inline-error" role="alert">
              {recordingError}
              <button type="button" onClick={() => setRecordingError("")} aria-label="Dismiss error">
                <X size={14} />
              </button>
            </div>
          )}
          {uploadProgress !== null && (
            <div className="meeting-inline-notice" role="status">
              Saving the recording for everyone… {Math.round(uploadProgress * 100)}%
            </div>
          )}
          {shareNotice && isScreenSharing && (
            <div className="meeting-inline-notice" role="status">
              {shareNotice}
              <button type="button" onClick={() => setShareNotice("")} aria-label="Dismiss">
                <X size={14} />
              </button>
            </div>
          )}
          {recordingNotice && (
            <div className="meeting-inline-notice" role="status">
              {recordingNotice}
              <button type="button" onClick={() => setRecordingNotice("")} aria-label="Dismiss">
                <X size={14} />
              </button>
            </div>
          )}
          {/* Participant video grid */}
          {/* Home for the node that moves into the PiP window and back. */}
          {pipActive && (
            <div className="pip-placeholder">
              <p>Playing in the floating window.</p>
              <button type="button" className="ac-btn ac-btn-primary ac-btn-sm" onClick={() => void togglePip()}>
                Bring it back
              </button>
            </div>
          )}
          <div ref={pipHomeRef} className="pip-home">
            <div ref={pipContentRef} className="pip-content">
              {pipActive && (
                <button type="button" className="pip-return" onClick={() => void togglePip()}>
                  Return to meeting
                </button>
              )}
              <div className={`auraweave-grid ${gridClass}`}>
            {(() => {
              if (gridClass === "layout-screen-share" && hasScreenShare) {
                return (
                  <>
                    <div className="screen-share-main">
                      {screenSharePeer ? (
                        <RemotePeerTile
                          peer={screenSharePeer}
                          isHost={isHost}
                          onMute={(peer) => moderateParticipant("mute", peer)}
                          onRemove={(peer) => moderateParticipant("remove", peer)}
                        />
                      ) : (
                      <div className="auraweave-tile local-tile">
                        {isScreenSharing ? (
                          <video
                            ref={(el) => {
                              if (el) {
                                if (el.srcObject !== localStream) {
                                  el.srcObject = localStream;
                                }
                                if (localStream) {
                                  el.play().catch(() => {});
                                }
                              }
                            }}
                            autoPlay
                            playsInline
                            muted
                            className="tile-video screen"
                          />
                        ) : (
                          <video
                            ref={(el) => {
                              if (el) {
                                if (el.srcObject !== localStream) {
                                  el.srcObject = localStream;
                                }
                                if (localStream && (!isVideoMuted || isScreenSharing)) {
                                  el.play().catch(() => {});
                                }
                              }
                            }}
                            autoPlay
                            playsInline
                            muted
                            style={{ display: isVideoMuted && !isScreenSharing ? "none" : "block" }}
                            className={`tile-video ${isScreenSharing ? "screen" : "mirrored"}`}
                          />
                        )}
                        {isVideoMuted && !isScreenSharing && (
                          <div className="tile-placeholder">
                            {myAvatar ? (
                              <img src={myAvatar} alt={myName} className="tile-avatar-img" />
                            ) : (
                              <div className="tile-avatar-fallback">{myInitial}</div>
                            )}
                          </div>
                        )}
                        <div className="tile-meta">
                          <span className="tile-name">{myName} (You)</span>
                          <span className={`tile-network-dot ${networkLevel}`} title={`Network: ${networkLevel}`} />
                          {isAudioMuted ? (
                            <MicOff size={14} className="tile-muted-icon" />
                          ) : (
                            <Mic size={14} className="tile-mic-icon" />
                          )}
                        </div>
                        {isScreenSharing && <div className="tile-screen-badge">Presenting Screen</div>}
                      </div>
                      )}
                    </div>
                    <div className="screen-share-sidebar">
                      {!isScreenSharing && (
                        <div className="auraweave-tile local-tile">
                          <video
                            ref={(el) => {
                              if (el) {
                                el.srcObject = localStream;
                                if (localStream && !isVideoMuted) el.play().catch(() => {});
                              }
                            }}
                            autoPlay
                            playsInline
                            muted
                            style={{ display: !isVideoMuted ? "block" : "none" }}
                            className="tile-video mirrored"
                          />
                          {isVideoMuted && (
                            <div className="tile-placeholder">
                              {myAvatar ? (
                                <img src={myAvatar} alt={myName} className="tile-avatar-img" />
                              ) : (
                                <div className="tile-avatar-fallback">{myInitial}</div>
                              )}
                            </div>
                          )}
                          <div className="tile-meta">
                            <span className="tile-name">{myName} (You)</span>
                            <span className={`tile-network-dot ${networkLevel}`} title={`Network: ${networkLevel}`} />
                            {isAudioMuted ? <MicOff size={14} className="tile-muted-icon" /> : <Mic size={14} className="tile-mic-icon" />}
                          </div>
                        </div>
                      )}
                      {remotePeers.filter((peer) => peer.peerId !== screenSharePeer?.peerId).map((peer) => (
                        <RemotePeerTile
                          key={peer.peerId}
                          peer={peer}
                          isHost={isHost}
                          handRaised={raisedHandPeerIds.has(peer.peerId)}
                          reactions={reactionsByPeer.get(peer.peerId)}
                          onMute={(item) => moderateParticipant("mute", item)}
                          onRemove={(item) => moderateParticipant("remove", item)}
                        />
                      ))}
                    </div>
                  </>
                );
              }
              return (
                <>
                  {/* Local participant */}
                  <div className="auraweave-tile local-tile">
                    <video
                      ref={(el) => {
                        if (el) {
                          if (el.srcObject !== localStream) {
                            el.srcObject = localStream;
                          }
                          if (localStream && (!isVideoMuted || isScreenSharing)) {
                            el.play().catch(() => {});
                          }
                        }
                      }}
                      autoPlay
                      playsInline
                      muted
                      style={{ display: isVideoMuted && !isScreenSharing ? "none" : "block" }}
                      className={`tile-video ${isScreenSharing ? "screen" : "mirrored"}`}
                    />

                    {isVideoMuted && !isScreenSharing && (
                      <div className="tile-placeholder">
                        {myAvatar ? (
                          <img src={myAvatar} alt={myName} className="tile-avatar-img" />
                        ) : (
                          <div className="tile-avatar-fallback">{myInitial}</div>
                        )}
                      </div>
                    )}

                    <div className="tile-meta">
                      <span className="tile-name">{myName} (You)</span>
                      <span className={`tile-network-dot ${networkLevel}`} title={`Network: ${networkLevel}`} />
                      {isAudioMuted ? (
                        <MicOff size={14} className="tile-muted-icon" />
                      ) : (
                        <Mic size={14} className="tile-mic-icon" />
                      )}
                    </div>

                    {isScreenSharing && <div className="tile-screen-badge">Presenting Screen</div>}
                  </div>

                  {/* Remote participants. Speaker view shows only the one
                      being spoken by; every other mode shows everyone. */}
                  {(layoutMode === "speaker" && spotlitPeer ? [spotlitPeer] : remotePeers).map((peer) => (
                    <RemotePeerTile
                      key={peer.peerId}
                      peer={peer}
                      isHost={isHost}
                      handRaised={raisedHandPeerIds.has(peer.peerId)}
                      reactions={reactionsByPeer.get(peer.peerId)}
                      onMute={(item) => moderateParticipant("mute", item)}
                      onRemove={(item) => moderateParticipant("remove", item)}
                    />
                  ))}
                </>
              );
            })()}

            {/* Empty meeting placeholder when nobody else has joined */}
            {remotePeers.length === 0 && !hasScreenShare && (
              <div className="empty-stage-box">
                <Radio size={36} className="text-brand mb-2" />
                <h3>Waiting for participants</h3>
                <p className="text-quiet text-sm">Other participants will appear here when they join.</p>
              </div>
            )}
              </div>
            </div>
          </div>

          {/* Live captions: a rolling stack, newest at the bottom. */}
          {(captionsEnabled || (someoneWantsCaptions && !captionsOptOut)) && (
            <div className="caption-stack" aria-live="polite" aria-atomic="false">
              <div className="caption-stack-head">
                <span className="caption-stack-label">Captions</span>
                <select
                  className="caption-lang"
                  value={captionLanguage}
                  onChange={(event) => setCaptionLanguage(event.target.value)}
                  aria-label="Caption language"
                  title="Read captions in this language, whatever is spoken"
                >
                  {CAPTION_LANGUAGES.map((entry) => (
                    <option key={entry.code} value={entry.code}>
                      {entry.label}
                    </option>
                  ))}
                </select>
              </div>

              {!captionsEnabled && someoneWantsCaptions && !captionsOptOut && (
                <p className="caption-consent">
                  Someone in this meeting is reading captions, so your speech is being captioned too.
                  <button type="button" onClick={() => setCaptionsOptOut(true)}>
                    Don’t caption me
                  </button>
                </p>
              )}

              {(captionStatus.state === "error" || captionStatus.state === "unsupported") && (
                <p className="caption-fault">{captionStatus.detail}</p>
              )}

              {captionLines.length === 0 && !interimCaption ? (
                <p className="caption-idle">
                  {captionStatus.state === "listening"
                    ? isAudioMuted
                      ? "Unmute to caption your speech"
                      : "Listening…"
                    : captionStatus.state === "idle"
                      ? "Waiting for someone to speak"
                      : "Captions are not running"}
                </p>
              ) : (
                <div className="caption-lines">
                  {captionLines.map((line) => (
                    <p key={line.id} className="caption-line">
                      <span className="caption-speaker">{line.speaker}</span>
                      <span className="caption-text">{line.text}</span>
                      {line.translated && (
                        <span className="caption-translated" title="Translated for you">
                          translated
                        </span>
                      )}
                    </p>
                  ))}
                  {interimCaption && (
                    <p className="caption-line is-interim">
                      <span className="caption-speaker">You</span>
                      <span className="caption-text">{interimCaption}</span>
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {engagementOpen && meetingId && (
          <MeetingEngagementPanel
            meetingId={meetingId}
            isHost={isHost}
            onClose={() => setEngagementOpen(false)}
          />
        )}

        {/* In-Meeting Real-Time Chat Drawer */}
        {showChat && (
          <aside className="meeting-chat-drawer">
            <div className="chat-drawer-header">
              <div className="flex items-center gap-2">
                <MessageSquare size={16} className="text-brand" />
                <h3>Meeting Chat</h3>
              </div>
              <button
                type="button"
                className="icon-close"
                onClick={() => setShowChat(false)}
                title="Close chat panel"
              >
                <X size={16} />
              </button>
            </div>

            <div className="chat-drawer-notice">
              Messages are visible to everyone currently in this meeting.
            </div>

            <div className="chat-messages-scroll">
              {chatMessages.length === 0 ? (
                <div className="chat-empty-state">
                  <MessageSquare size={30} className="text-quiet mb-2" />
                  <p>No messages yet</p>
                  <span>Say hello to everyone in the room!</span>
                </div>
              ) : (
                chatMessages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`chat-bubble-wrap ${msg.isSelf ? "self" : "remote"}`}
                  >
                    {!msg.isSelf && (
                      <div className="chat-sender-meta">
                        <span className="chat-sender-name">{msg.senderName}</span>
                        <span className="chat-sender-time">{msg.time}</span>
                      </div>
                    )}
                    <div className="chat-bubble">
                      <span className="chat-text">{msg.text}</span>
                      {msg.isSelf && <span className="chat-self-time">{msg.time}</span>}
                    </div>
                  </div>
                ))
              )}
              <div ref={chatBottomRef} />
            </div>

            <form className="chat-drawer-input-form" onSubmit={handleSendChat}>
              <input
                type="text"
                placeholder="Send a message to everyone…"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                maxLength={500}
                className="chat-text-input"
              />
              <button
                type="submit"
                disabled={!chatInput.trim()}
                className="chat-send-btn"
                title="Send message"
              >
                <Send size={15} />
              </button>
            </form>
          </aside>
        )}
      </div>

      {/* Floating Bottom Controls with Responsive Compact/Large & Collapse Handle */}
      <footer className="meeting-footer">
        {/* Manual Collapse / Expand Handle at top-center edge */}
        <div className="toolbar-collapse-handle-wrap">
          <button
            type="button"
            className="toolbar-toggle-btn"
            onClick={() => setIsToolbarCollapsed((prev) => !prev)}
            title={isToolbarCollapsed ? "Expand meeting toolbar" : "Collapse meeting toolbar"}
            aria-label={isToolbarCollapsed ? "Expand meeting toolbar" : "Collapse meeting toolbar"}
          >
            {isToolbarCollapsed ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
          </button>
        </div>

        {!isToolbarCollapsed && (
          <div
            ref={toolbarContainerRef}
            className={`meeting-controls-wrap ${isCompactToolbar ? "compact-mode" : "large-mode"}`}
          >
            {/* Group 1: Media controls */}
            <div className="controls-group">
              <button
                type="button"
                className={`control-btn tint-mic ${isAudioMuted ? "danger" : ""}`}
                onClick={toggleAudio}
                title={isAudioMuted ? "Unmute microphone" : "Mute microphone"}
                aria-label={isAudioMuted ? "Unmute microphone" : "Mute microphone"}
              >
                {isAudioMuted ? <MicOff size={isCompactToolbar ? 19 : 20} /> : <Mic size={isCompactToolbar ? 19 : 20} />}
                <span className="btn-label">{isAudioMuted ? "Unmute" : "Mute"}</span>
              </button>

              <button
                type="button"
                className={`control-btn tint-cam ${isVideoMuted ? "danger" : ""}`}
                onClick={toggleVideo}
                title={isVideoMuted ? "Start camera" : "Stop camera"}
                aria-label={isVideoMuted ? "Start camera" : "Stop camera"}
              >
                {isVideoMuted ? <VideoOff size={isCompactToolbar ? 19 : 20} /> : <Video size={isCompactToolbar ? 19 : 20} />}
                <span className="btn-label">{isVideoMuted ? "Start Cam" : "Stop Cam"}</span>
              </button>

              <button
                type="button"
                className={`control-btn tint-share ${isScreenSharing ? "accent" : ""}`}
                onClick={() => void handleScreenShare()}
                title="Share Screen to all attendees"
                aria-label={isScreenSharing ? "Stop sharing screen" : "Share screen"}
              >
                <Monitor size={isCompactToolbar ? 19 : 20} />
                <span className="btn-label">{isScreenSharing ? "Stop Sharing" : "Share"}</span>
              </button>
            </div>

            <div className="controls-divider" />

            {/* Group 2: Collaboration, Captions & AI */}
            <div className="controls-group">
              <button
                type="button"
                className="control-btn tint-layout"
                onClick={() => {
                  layoutChosenDuringShareRef.current = true;
                  setLayoutMode((current) =>
                    current === "gallery"
                      ? "focus"
                      : current === "focus"
                        ? "speaker"
                        : current === "speaker"
                          ? "pip"
                          : "gallery"
                  );
                }}
                title={`Change layout (current: ${LAYOUTS[layoutMode].label})`}
                aria-label={`Change layout, currently ${LAYOUTS[layoutMode].label}`}
              >
                {LAYOUTS[layoutMode].icon(isCompactToolbar ? 19 : 20)}
                <span className="btn-label">{LAYOUTS[layoutMode].label}</span>
              </button>

              {pipMode !== "unsupported" && (
                <button
                  type="button"
                  className={`control-btn tint-layout${pipActive ? " accent" : ""}`}
                  onClick={() => void togglePip()}
                  title={
                    pipActive
                      ? "Close the floating window"
                      : "Keep the meeting visible while you work in another tab"
                  }
                  aria-label={pipActive ? "Close picture in picture" : "Open picture in picture"}
                >
                  <PictureInPicture2 size={isCompactToolbar ? 19 : 20} />
                  <span className="btn-label">{pipActive ? "In PiP" : "Pop out"}</span>
                </button>
              )}

              <LanguageSelector compact dropUp />

              <button
                type="button"
                className={`control-btn tint-captions ${captionsEnabled ? "accent" : ""}`}
                onClick={() => setCaptionsEnabled(!captionsEnabled)}
                title="Capture live transcript"
                aria-label="Toggle live transcript captions"
              >
                <Subtitles size={isCompactToolbar ? 19 : 20} />
                <span className="btn-label">Captions</span>
              </button>

              <button
                type="button"
                className={`control-btn tint-record ${isRecording ? "danger recording-pulse" : ""}`}
                onClick={toggleRecording}
                title="Meeting Recorder"
                aria-label={isRecording ? "Stop recording" : "Start recording"}
              >
                {isRecording ? <Square size={isCompactToolbar ? 16 : 18} /> : <CircleDot size={isCompactToolbar ? 19 : 20} />}
                <span className="btn-label">{isRecording ? `Rec ${formatTime(recordingSeconds)}` : "Record"}</span>
              </button>

              <button
                type="button"
                className={`control-btn tint-chat ${showChat ? "accent" : ""}`}
                onClick={() => {
                  setShowChat(!showChat);
                  setUnreadChatCount(0);
                }}
                title="Meeting Chat"
                aria-label="Toggle meeting chat"
              >
                <MessageSquare size={isCompactToolbar ? 19 : 20} />
                <span className="btn-label">Chat</span>
                {unreadChatCount > 0 && (
                  <span className="chat-unread-badge">{unreadChatCount}</span>
                )}
              </button>

              <button
                type="button"
                className={`control-btn tint-polls${engagementOpen ? " accent" : ""}`}
                onClick={() => setEngagementOpen((open) => !open)}
                title="Polls and Q&A"
                aria-label="Polls and questions"
              >
                <BarChart3 size={isCompactToolbar ? 19 : 20} />
                <span className="btn-label">Polls</span>
              </button>

              <button
                type="button"
                className="control-btn ai-btn"
                onClick={handleGenerateAiNotes}
                title="Generate AI Meeting Minutes"
                aria-label="Generate AI meeting notes"
              >
                <Sparkles size={isCompactToolbar ? 19 : 20} />
                <span className="btn-label">AI Notes</span>
              </button>
            </div>

            <div className="controls-divider" />

            {/* Group 3: Leave, and for the host, end for everyone */}
            <div className="controls-group">
              <button
                type="button"
                className="control-btn leave-btn"
                onClick={handleLeave}
                title="Leave the meeting — it carries on without you"
                aria-label="Leave meeting"
              >
                <PhoneOff size={isCompactToolbar ? 19 : 20} />
                <span className="btn-label">Leave</span>
              </button>

              {isHost && (
                <button
                  type="button"
                  className={`control-btn tint-stream${streaming ? " streaming-on" : ""}`}
                  onClick={() => setStreamOpen(true)}
                  title="Share a view-only link so people can watch without joining"
                  aria-label="Live stream"
                >
                  <RadioIcon size={isCompactToolbar ? 19 : 20} />
                  <span className="btn-label">{streaming ? "Live" : "Stream"}</span>
                </button>
              )}

              {isHost && (
                <button
                  type="button"
                  className="control-btn end-btn"
                  onClick={() => setConfirmEnd(true)}
                  title="End the meeting for everyone"
                  aria-label="End meeting for everyone"
                >
                  <PowerOff size={isCompactToolbar ? 19 : 20} />
                  <span className="btn-label">End</span>
                </button>
              )}
            </div>
          </div>
        )}
      </footer>

      {/* Share Modal */}
      <Modal
        open={streamOpen}
        title="Stream to view-only viewers"
        onClose={() => setStreamOpen(false)}
        footer={
          <button type="button" className="ac-btn ac-btn-ghost" onClick={() => setStreamOpen(false)}>
            Close
          </button>
        }
      >
        <p className="ac-muted" style={{ margin: 0, lineHeight: 1.65 }}>
          Anyone with the link can watch and listen. They cannot speak, turn on a camera, share a screen or send chat —
          the server issues them a token that is not allowed to publish, so it is not a matter of hidden buttons.
        </p>
        <p className="ac-small ac-dim" style={{ margin: 0 }}>
          Viewers do not need an AuraClave account. Turning the stream off invalidates the link, so sharing it again
          later means sharing a new one.
        </p>

        {streamError && (
          <p className="ac-small" style={{ color: "var(--ac-danger)", margin: 0 }}>
            {streamError}
          </p>
        )}

        {streaming && watchUrl ? (
          <>
            <Field label="Watch link" hint="Send this to whoever should watch.">
              <input className="ac-input" readOnly value={watchUrl} onFocus={(event) => event.target.select()} />
            </Field>
            <div className="ac-row">
              <button type="button" className="ac-btn ac-btn-primary" onClick={() => void copyWatchUrl()}>
                {watchCopied ? "Copied" : "Copy link"}
              </button>
              <button
                type="button"
                className="ac-btn ac-btn-danger"
                onClick={() => void toggleStreaming(false)}
                disabled={streamBusy}
              >
                {streamBusy ? "Stopping…" : "Stop streaming"}
              </button>
            </div>
          </>
        ) : (
          <div>
            <button
              type="button"
              className="ac-btn ac-btn-primary"
              onClick={() => void toggleStreaming(true)}
              disabled={streamBusy}
            >
              <RadioIcon size={15} />
              {streamBusy ? "Starting…" : "Start streaming"}
            </button>
          </div>
        )}
      </Modal>

      <Modal
        open={confirmEnd}
        title="End this meeting for everyone?"
        onClose={() => setConfirmEnd(false)}
        footer={
          <>
            <button type="button" className="ac-btn ac-btn-ghost" onClick={() => setConfirmEnd(false)} disabled={ending}>
              Cancel
            </button>
            <button type="button" className="ac-btn ac-btn-danger" onClick={() => void endForEveryone()} disabled={ending}>
              {ending ? "Ending…" : "End for everyone"}
            </button>
          </>
        }
      >
        <p className="ac-muted" style={{ margin: 0, lineHeight: 1.65 }}>
          Everyone still in the room will be disconnected and the meeting will be marked as ended. Any transcript and
          AI notes already captured are kept, and the meeting stays in your history.
        </p>
        <p className="ac-small ac-dim" style={{ margin: 0 }}>
          To step out without closing the room for everyone else, use Leave instead.
        </p>
        {endError && (
          <p className="ac-small" style={{ color: "var(--ac-danger)", margin: 0 }}>
            {endError}
          </p>
        )}
      </Modal>

      <Modal
        open={endedByHost}
        title="This meeting has ended"
        onClose={() => navigate("/app/meetings")}
        footer={
          <button type="button" className="ac-btn ac-btn-primary" onClick={() => navigate("/app/meetings")}>
            Back to meetings
          </button>
        }
      >
        <p className="ac-muted" style={{ margin: 0, lineHeight: 1.65 }}>
          The host ended the meeting, so the room is closed. Anything captured during it is in your meeting history.
        </p>
      </Modal>

      <ShareMeetingModal
        isOpen={showShareModal}
        onClose={() => setShowShareModal(false)}
        roomName={roomName}
      />

      {/* AI Summary Modal */}
      {showAiModal && (
        <div className="ai-modal-backdrop" onClick={() => setShowAiModal(false)}>
          <div className="ai-modal" onClick={(e) => e.stopPropagation()}>
            <div className="ai-modal-header">
              <div className="flex items-center gap-2">
                <Sparkles size={18} className="text-ai" />
                <h3>AuraClave AI Meeting Summary</h3>
              </div>
              <button className="icon-close" onClick={() => setShowAiModal(false)}>
                <X size={18} />
              </button>
            </div>

            <div className="ai-modal-body">
              <div className="ai-source-summary">
                Using {transcript.length} live transcript entries and {chatMessages.length} chat messages.
                Turn on <strong>Live Transcript</strong> during the meeting to capture spoken content.
              </div>
              {aiLoading ? (
                <div className="ai-loading-state">
                  <LoaderCircle className="spin" size={28} />
                  <p>Synthesizing humanized meeting minutes with Groq AI…</p>
                </div>
              ) : aiError ? (
                <div className="notice error">{aiError}</div>
              ) : (
                <div className="ai-summary-text">
                  <FormattedAiNotes text={aiSummary} />
                </div>
              )}
            </div>

            <div className="ai-modal-footer">
              <button
                type="button"
                className="button secondary"
                onClick={() => setShowAiModal(false)}
              >
                Close
              </button>
              {aiSummary && (
                <>
                  <button
                    type="button"
                    className="button secondary"
                    onClick={downloadMeetingTranscript}
                  >
                    <Copy size={16} />
                    <span>Export Transcript & Chat</span>
                  </button>
                  <button
                    type="button"
                    className="button primary"
                    onClick={() => {
                      navigator.clipboard.writeText(aiSummary);
                      setAiCopied(true);
                      setTimeout(() => setAiCopied(false), 2000);
                    }}
                  >
                    {aiCopied ? <Check size={16} /> : <Copy size={16} />}
                    <span>{aiCopied ? "Copied" : "Copy Notes"}</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// Remote participant tile
function RemotePeerTile({
  peer,
  isHost,
  handRaised,
  reactions,
  onMute,
  onRemove
}: {
  peer: AuraWeavePeer;
  isHost?: boolean;
  handRaised?: boolean;
  /** Reactions this person sent, so they rise from their own tile. */
  reactions?: { id: string; emoji: string }[];
  onMute?: (peer: AuraWeavePeer) => void;
  onRemove?: (peer: AuraWeavePeer) => void;
}) {
  const initial = (peer.name.trim() || "P")[0].toUpperCase();
  // Always show video if stream exists - mute status doesn't hide video, only audio
  const showVideo = Boolean(peer.stream) && (!peer.isVideoMuted || peer.isScreenSharing);
  const videoRef = useRef<HTMLVideoElement>(null);

  // Video playback
  useEffect(() => {
    if (videoRef.current && peer.stream) {
      if (videoRef.current.srcObject !== peer.stream) {
        videoRef.current.srcObject = peer.stream;
      }
      if (showVideo) {
        videoRef.current.play().catch(() => {});
      }
    }
  }, [peer.stream]);

  return (
    <div
      className={`auraweave-tile remote-tile ${peer.isSpeaking ? "is-speaking" : ""}${
        handRaised ? " has-hand" : ""
      }`}
    >
      {handRaised && (
        <div className="tile-hand" title={`${peer.name} raised their hand`}>
          <span className="tile-hand-emoji" aria-hidden="true">✋</span>
          <span className="sr-only">{peer.name} raised their hand</span>
        </div>
      )}

      {reactions && reactions.length > 0 && (
        <div className="tile-reactions" aria-hidden="true">
          {reactions.map((reaction) => (
            <span key={reaction.id} className="tile-reaction">
              {reaction.emoji}
            </span>
          ))}
        </div>
      )}
      {/* Background audio pipeline: guarantees 100% audio transmission regardless of video visibility */}
      {peer.stream?.getAudioTracks().map((track) => <TrackAudio key={track.id} track={track} />)}

      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        style={{ display: showVideo ? "block" : "none" }}
        className={`tile-video ${peer.isScreenSharing ? "screen" : ""}`}
      />

      {!showVideo && (
        <div className="tile-placeholder">
          {peer.avatarUrl ? (
            <img src={peer.avatarUrl} alt={peer.name} className="tile-avatar-img" />
          ) : (
            <div className="tile-avatar-fallback">{initial}</div>
          )}
        </div>
      )}

      <div className="tile-meta">
        <span className="tile-name">{peer.name}</span>
        <span className={`tile-network-dot ${peer.networkLevel}`} title={`Network: ${peer.networkLevel}`} />
        {peer.isAudioMuted ? (
          <MicOff size={14} className="tile-muted-icon" />
        ) : (
          <Mic size={14} className="tile-mic-icon" />
        )}
      </div>

      {peer.isScreenSharing && <div className="tile-screen-badge">Presenting Screen</div>}
      {peer.isSpeaking && <span className="tile-speaking-badge">Speaking</span>}
      {isHost && (
        <div className="tile-host-actions">
          <button type="button" onClick={() => onMute?.(peer)} title={`Mute ${peer.name}`}>
            <MicOff size={13} />
          </button>
          <button type="button" onClick={() => onRemove?.(peer)} title={`Remove ${peer.name}`}>
            <X size={13} />
          </button>
        </div>
      )}

    </div>
  );
}

// Executive Humanized AI Markdown Formatter
function FormattedAiNotes({ text }: { text: string }) {
  if (!text) return null;

  const lines = text.split("\n");
  const elements: React.ReactNode[] = [];
  let inTable = false;
  let tableHeader: string[] = [];
  let tableRows: string[][] = [];

  const parseInline = (str: string): React.ReactNode => {
    const parts = str.split(/(\*\*.*?\*\*|\*.*?\*)/g);
    return parts.map((part, i) => {
      if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
        return <strong key={i}>{part.slice(2, -2)}</strong>;
      }
      if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
        return <em key={i}>{part.slice(1, -1)}</em>;
      }
      return part;
    });
  };

  const flushTable = (key: string) => {
    if (inTable && tableHeader.length > 0) {
      elements.push(
        <div key={key} className="overflow-x-auto my-3">
          <table>
            <thead>
              <tr>
                {tableHeader.map((th, i) => (
                  <th key={i}>{parseInline(th)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {tableRows.map((row, rIdx) => (
                <tr key={rIdx}>
                  {row.map((cell, cIdx) => (
                    <td key={cIdx}>{parseInline(cell)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      inTable = false;
      tableHeader = [];
      tableRows = [];
    }
  };

  lines.forEach((line, index) => {
    const trimmed = line.trim();

    if (trimmed.startsWith("|") && trimmed.endsWith("|")) {
      const cells = trimmed
        .slice(1, -1)
        .split("|")
        .map((c) => c.trim());
      if (cells.every((c) => /^[:-]+$/.test(c))) {
        return;
      }
      if (!inTable) {
        inTable = true;
        tableHeader = cells;
      } else {
        tableRows.push(cells);
      }
      return;
    } else if (inTable) {
      flushTable(`table-${index}`);
    }

    if (!trimmed) return;

    if (trimmed.startsWith("### ")) {
      elements.push(<h3 key={index}>{parseInline(trimmed.slice(4))}</h3>);
    } else if (trimmed.startsWith("## ")) {
      elements.push(<h2 key={index}>{parseInline(trimmed.slice(3))}</h2>);
    } else if (trimmed.startsWith("# ")) {
      elements.push(<h1 key={index}>{parseInline(trimmed.slice(2))}</h1>);
    } else if (trimmed === "---" || trimmed === "***") {
      elements.push(<hr key={index} />);
    } else if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
      elements.push(
        <ul key={index}>
          <li>{parseInline(trimmed.slice(2))}</li>
        </ul>
      );
    } else {
      elements.push(<p key={index}>{parseInline(trimmed)}</p>);
    }
  });

  if (inTable) {
    flushTable("table-end");
  }

  return <div className="ai-notes-content">{elements}</div>;
}
