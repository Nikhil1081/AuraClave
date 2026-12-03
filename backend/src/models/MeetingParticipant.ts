import { Schema, model, type Document, type Types } from "mongoose";
import { ADMISSION_STATUSES, type AdmissionStatus } from "../types/roles.js";

/**
 * One row per person per meeting. Replaces the in-memory room map, so host
 * identity, waiting-room decisions and attendance survive a restart and work
 * across more than one server instance.
 */
export interface IMeetingParticipant extends Document {
  meeting: Types.ObjectId;
  user: Types.ObjectId;
  role: "host" | "cohost" | "presenter" | "attendee";
  admissionStatus: AdmissionStatus;
  admissionDecidedBy?: Types.ObjectId;
  admissionDecidedAt?: Date;
  requestedAt: Date;
  /** Attendance: a participant may join and leave more than once. */
  sessions: { joinedAt: Date; leftAt?: Date }[];
  totalSecondsInMeeting: number;
  firstJoinedAt?: Date;
  lastLeftAt?: Date;
  invited: boolean;
  rsvp: "accepted" | "declined" | "tentative" | "none";
  createdAt: Date;
  updatedAt: Date;
}

const meetingParticipantSchema = new Schema<IMeetingParticipant>(
  {
    meeting: { type: Schema.Types.ObjectId, ref: "Meeting", required: true },
    user: { type: Schema.Types.ObjectId, ref: "User", required: true },
    role: { type: String, enum: ["host", "cohost", "presenter", "attendee"], default: "attendee" },
    admissionStatus: { type: String, enum: ADMISSION_STATUSES, default: "admitted" },
    admissionDecidedBy: { type: Schema.Types.ObjectId, ref: "User" },
    admissionDecidedAt: { type: Date },
    requestedAt: { type: Date, default: () => new Date() },
    sessions: [
      {
        joinedAt: { type: Date, required: true },
        leftAt: { type: Date }
      }
    ],
    totalSecondsInMeeting: { type: Number, default: 0, min: 0 },
    firstJoinedAt: { type: Date },
    lastLeftAt: { type: Date },
    invited: { type: Boolean, default: false },
    rsvp: { type: String, enum: ["accepted", "declined", "tentative", "none"], default: "none" }
  },
  { timestamps: true }
);

meetingParticipantSchema.index({ meeting: 1, user: 1 }, { unique: true });
meetingParticipantSchema.index({ meeting: 1, admissionStatus: 1 });
meetingParticipantSchema.index({ user: 1, createdAt: -1 });

export const MeetingParticipant = model<IMeetingParticipant>("MeetingParticipant", meetingParticipantSchema);
