/**
 * Records a meeting from the browser.
 *
 * The previous recording captured one video track — the host's camera, or
 * failing that whichever peer happened to be first — so a five-person meeting
 * produced a recording of one person. Audio sources were collected once at
 * the start, so anyone who joined later was never heard at all.
 *
 * This draws every participant into a canvas grid and records that, and keeps
 * the audio graph in step with who is actually in the room. It costs nothing
 * to run: no server, no egress, no transcoding. The honest limits are below.
 */

export type RecorderParticipant = {
  id: string;
  name: string;
  stream?: MediaStream | null;
  isVideoMuted?: boolean;
};

/** Canvas cannot read CSS variables, so these repeat values from tokens.css. */
const BRAND = {
  stage: "#070d0d", // ink-950
  tile: "#162422", // ink-800
  avatar: "#45d0b8", // verdigris-400
  onAvatar: "#041e1b", // on-brand
  label: "rgba(7, 13, 13, 0.72)", // ink-950
  labelText: "#f1f7f4" // ink-50
};

const FPS = 24;
const WIDTH = 1280;
const HEIGHT = 720;
const GAP = 8;
const TILE_RADIUS = 10;

/** Columns that keep tiles closest to 16:9 for a given number of people. */
function gridFor(count: number): { cols: number; rows: number } {
  if (count <= 1) return { cols: 1, rows: 1 };
  if (count <= 2) return { cols: 2, rows: 1 };
  if (count <= 4) return { cols: 2, rows: 2 };
  if (count <= 6) return { cols: 3, rows: 2 };
  if (count <= 9) return { cols: 3, rows: 3 };
  if (count <= 12) return { cols: 4, rows: 3 };
  return { cols: 4, rows: 4 };
}

function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export class MeetingRecorder {
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private canvas: HTMLCanvasElement | null = null;
  private drawTimer: number | null = null;
  private audioContext: AudioContext | null = null;
  private mixDestination: MediaStreamAudioDestinationNode | null = null;
  /** One entry per participant currently wired into the mix. */
  private audioSources = new Map<string, { node: MediaStreamAudioSourceNode; stream: MediaStream }>();
  /** Video elements kept alive so the canvas has something to draw from. */
  private videos = new Map<string, HTMLVideoElement>();
  private mimeType = "video/webm";

  get active(): boolean {
    return this.recorder !== null && this.recorder.state !== "inactive";
  }

  /**
   * @param getParticipants read on every frame, so people joining and leaving
   *   mid-recording are picked up rather than frozen at the starting line-up.
   */
  start(getParticipants: () => RecorderParticipant[]): void {
    if (this.active) return;

    const canvas = document.createElement("canvas");
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("This browser cannot record: no canvas context available.");
    this.canvas = canvas;

    const AudioCtor: typeof AudioContext =
      window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) throw new Error("This browser cannot record: no audio support available.");

    this.audioContext = new AudioCtor();
    this.mixDestination = this.audioContext.createMediaStreamDestination();

    this.drawTimer = window.setInterval(() => {
      try {
        const people = getParticipants();
        this.syncAudio(people);
        this.draw(ctx, people);
      } catch {
        // A single bad frame must not end the recording.
      }
    }, Math.round(1000 / FPS));

    const videoStream = canvas.captureStream(FPS);
    const mixed = new MediaStream([...videoStream.getVideoTracks(), ...this.mixDestination.stream.getAudioTracks()]);

    this.mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp9,opus")
      ? "video/webm;codecs=vp9,opus"
      : MediaRecorder.isTypeSupported("video/webm;codecs=vp8,opus")
        ? "video/webm;codecs=vp8,opus"
        : "video/webm";

    const recorder = new MediaRecorder(mixed, { mimeType: this.mimeType, videoBitsPerSecond: 2_500_000 });
    this.chunks = [];
    recorder.ondataavailable = (event) => {
      if (event.data?.size) this.chunks.push(event.data);
    };
    // A chunk a second, so a crashed tab still leaves most of the recording.
    recorder.start(1000);
    this.recorder = recorder;
  }

  /** Stops and hands back the finished file. */
  stop(): Promise<Blob | null> {
    const recorder = this.recorder;
    if (!recorder || recorder.state === "inactive") {
      this.teardown();
      return Promise.resolve(null);
    }

    return new Promise((resolve) => {
      recorder.onstop = () => {
        const blob = this.chunks.length ? new Blob(this.chunks, { type: this.mimeType }) : null;
        this.teardown();
        resolve(blob);
      };
      recorder.stop();
    });
  }

  /** Releases everything. Safe to call twice. */
  teardown(): void {
    if (this.drawTimer !== null) {
      window.clearInterval(this.drawTimer);
      this.drawTimer = null;
    }
    for (const { node } of this.audioSources.values()) node.disconnect();
    this.audioSources.clear();
    for (const video of this.videos.values()) video.srcObject = null;
    this.videos.clear();
    // Closing matters: an AudioContext left open holds the audio hardware and
    // browsers cap how many a page may have, so repeated recordings in one
    // session would eventually fail to start.
    void this.audioContext?.close().catch(() => {});
    this.audioContext = null;
    this.mixDestination = null;
    this.recorder = null;
    this.chunks = [];
    this.canvas = null;
  }

  /** Adds newcomers to the mix and drops anyone who left. */
  private syncAudio(people: RecorderParticipant[]): void {
    const context = this.audioContext;
    const destination = this.mixDestination;
    if (!context || !destination) return;

    const present = new Set<string>();

    for (const person of people) {
      const stream = person.stream;
      if (!stream || stream.getAudioTracks().length === 0) continue;
      present.add(person.id);

      const existing = this.audioSources.get(person.id);
      // The stream object itself can be replaced on a republish, so compare it
      // rather than assuming an id that is present is still the same source.
      if (existing && existing.stream === stream) continue;
      if (existing) existing.node.disconnect();

      try {
        const node = context.createMediaStreamSource(stream);
        node.connect(destination);
        this.audioSources.set(person.id, { node, stream });
      } catch {
        // Some streams cannot be wired up twice; skip rather than fail.
      }
    }

    for (const [id, { node }] of this.audioSources) {
      if (present.has(id)) continue;
      node.disconnect();
      this.audioSources.delete(id);
    }
  }

  /** One video element per participant, reused frame to frame. */
  private videoFor(person: RecorderParticipant): HTMLVideoElement | null {
    const stream = person.stream;
    if (!stream || stream.getVideoTracks().length === 0) return null;

    let video = this.videos.get(person.id);
    if (!video) {
      video = document.createElement("video");
      video.muted = true;
      video.playsInline = true;
      this.videos.set(person.id, video);
    }
    if (video.srcObject !== stream) {
      video.srcObject = stream;
      void video.play().catch(() => {});
    }
    return video.readyState >= 2 ? video : null;
  }

  private draw(ctx: CanvasRenderingContext2D, people: RecorderParticipant[]): void {
    ctx.fillStyle = BRAND.stage;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    const visible = people.slice(0, 16);
    if (visible.length === 0) return;

    const { cols, rows } = gridFor(visible.length);
    const tileW = (WIDTH - GAP * (cols + 1)) / cols;
    const tileH = (HEIGHT - GAP * (rows + 1)) / rows;

    visible.forEach((person, index) => {
      const x = GAP + (index % cols) * (tileW + GAP);
      const y = GAP + Math.floor(index / cols) * (tileH + GAP);

      ctx.save();
      roundedRect(ctx, x, y, tileW, tileH, TILE_RADIUS);
      ctx.clip();

      ctx.fillStyle = BRAND.tile;
      ctx.fillRect(x, y, tileW, tileH);

      const video = person.isVideoMuted ? null : this.videoFor(person);
      if (video && video.videoWidth > 0) {
        // Cover, not stretch: fill the tile and crop the overflow, so nobody
        // comes out distorted when their aspect ratio differs from the cell.
        const scale = Math.max(tileW / video.videoWidth, tileH / video.videoHeight);
        const drawW = video.videoWidth * scale;
        const drawH = video.videoHeight * scale;
        ctx.drawImage(video, x + (tileW - drawW) / 2, y + (tileH - drawH) / 2, drawW, drawH);
      } else {
        const initial = (person.name.trim()[0] ?? "?").toUpperCase();
        const radius = Math.min(tileW, tileH) * 0.18;
        ctx.fillStyle = BRAND.avatar;
        ctx.beginPath();
        ctx.arc(x + tileW / 2, y + tileH / 2, radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = BRAND.onAvatar;
        ctx.font = `600 ${Math.round(radius)}px system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(initial, x + tileW / 2, y + tileH / 2);
      }

      const label = person.name || "Someone";
      ctx.font = "500 15px system-ui, sans-serif";
      const labelWidth = ctx.measureText(label).width + 16;
      ctx.fillStyle = BRAND.label;
      roundedRect(ctx, x + 10, y + tileH - 36, labelWidth, 26, 6);
      ctx.fill();
      ctx.fillStyle = BRAND.labelText;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(label, x + 18, y + tileH - 23);

      ctx.restore();
    });
  }
}
