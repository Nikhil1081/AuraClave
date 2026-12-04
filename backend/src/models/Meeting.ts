import { Schema, model, type Document, type Types } from "mongoose";
import { MEETING_STATUSES, type MeetingStatus } from "../types/roles.js";

export interface IMeeting extends Document {
  _id: Types.ObjectId;
  workspace?: Types.ObjectId;
  /** LiveKit room name. Also the join code in the URL. */
  roomName: string;
  title: string;
  description?: string;
  host: Types.ObjectId;
  coHosts: Types.ObjectId[];
  team?: Types.ObjectId;
  channel?: Types.ObjectId;
  status: MeetingStatus;
  scheduledStart?: Date;
  scheduledEnd?: Date;
  /** IANA zone the organiser scheduled in, kept so reminders render correctly. */
  timezone: string;
  actualStart?: Date;
  actualEnd?: Date;
  durationSeconds?: number;
  invitees: Types.ObjectId[];
  /** Google Calendar event this meeting is mirrored to, if the host linked one. */
  googleEventId?: string;
  access: {
    openToAll: boolean;
    waitingRoomEnabled: boolean;
    locked: boolean;
    allowScreenShare: boolean;
    allowParticipantUnmute: boolean;
    requireWorkspaceMembership: boolean;
  };
  recording: {
    enabled: boolean;
    consentAcknowledgedBy: Types.ObjectId[];
    egressId?: string;
    url?: string;
    startedAt?: Date;
    endedAt?: Date;
  };
  transcription: {
    enabled: boolean;
    language: string;
  };
  /**
   * View-only streaming. Not an RTMP egress — viewers join the same LiveKit
   * room on a token that cannot publish, which costs nothing extra.
   */
  streaming: {
    enabled: boolean;
    /** Unguessable, and reminted whenever streaming is turned back on. */
    watchKey?: string;
    startedAt?: Date;
  };
  notes?: string;
  isPersonalRoom: boolean;
  /** Set once a start reminder has gone out, so it is not sent twice. */
  reminderSentAt?: Date;
  cancelledAt?: Date;
  cancelledBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const meetingSchema = new Schema<IMeeting>(
  {
    workspace: { type: Schema.Types.ObjectId, ref: "Workspace", index: true },
    roomName: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
      maxlength: 128,
      match: [/^[a-z0-9][a-z0-9-_]*$/, "Meeting room codes use lowercase letters, numbers, hyphens and underscores."]
    },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String, default: "", maxlength: 2000 },
    host: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    coHosts: [{ type: Schema.Types.ObjectId, ref: "User" }],
    team: { type: Schema.Types.ObjectId, ref: "Team" },
    channel: { type: Schema.Types.ObjectId, ref: "Channel" },
    status: { type: String, enum: MEETING_STATUSES, default: "scheduled", index: true },
    scheduledStart: { type: Date },
    scheduledEnd: { type: Date },
    timezone: { type: String, default: "UTC", maxlength: 64 },
    actualStart: { type: Date },
    actualEnd: { type: Date },
    durationSeconds: { type: Number, min: 0 },
    invitees: [{ type: Schema.Types.ObjectId, ref: "User" }],
    googleEventId: { type: String },
    access: {
      openToAll: { type: Boolean, default: true },
      waitingRoomEnabled: { type: Boolean, default: false },
      locked: { type: Boolean, default: false },
      allowScreenShare: { type: Boolean, default: true },
      allowParticipantUnmute: { type: Boolean, default: true },
      requireWorkspaceMembership: { type: Boolean, default: false }
    },
    recording: {
      enabled: { type: Boolean, default: false },
      consentAcknowledgedBy: [{ type: Schema.Types.ObjectId, ref: "User" }],
      egressId: { type: String },
      url: { type: String, maxlength: 2048 },
      startedAt: { type: Date },
      endedAt: { type: Date }
    },
    streaming: {
      enabled: { type: Boolean, default: false },
      // select:false so a stray find() cannot hand the key to someone who
      // should not be able to let strangers watch.
      watchKey: { type: String, select: false },
      startedAt: { type: Date }
    },
    transcription: {
      enabled: { type: Boolean, default: false },
      language: { type: String, default: "en", maxlength: 12 }
    },
    notes: { type: String, default: "", maxlength: 20000 },
    isPersonalRoom: { type: Boolean, default: false },
    reminderSentAt: { type: Date },
    cancelledAt: { type: Date },
    cancelledBy: { type: Schema.Types.ObjectId, ref: "User" }
  },
  { timestamps: true }
);

meetingSchema.index({ host: 1, scheduledStart: -1 });
meetingSchema.index({ invitees: 1, scheduledStart: -1 });
meetingSchema.index({ workspace: 1, status: 1, scheduledStart: -1 });
meetingSchema.index({ title: "text", description: "text" });

meetingSchema.pre("validate", function () {
  if (this.scheduledStart && this.scheduledEnd && this.scheduledEnd <= this.scheduledStart) {
    throw new Error("A meeting must end after it starts.");
  }
});

export const Meeting = model<IMeeting>("Meeting", meetingSchema);
