import { Schema, model, type Document, type Types } from "mongoose";

/**
 * A recording of a meeting, stored in Cloudinary.
 *
 * The file itself never passes through this server: the browser uploads it
 * straight to Cloudinary with a signed request, then registers the result
 * here. A row is the record of that, and who may watch it is decided by
 * access to the meeting — which is what makes a class recording reachable by
 * everyone who was meant to be in the class, rather than sitting in the
 * downloads folder of whoever pressed Record.
 */
export interface IMeetingRecording extends Document {
  _id: Types.ObjectId;
  meeting: Types.ObjectId;
  workspace?: Types.ObjectId;
  recordedBy: Types.ObjectId;
  /** Cloudinary's id, needed to delete the asset as well as the row. */
  publicId: string;
  url: string;
  bytes: number;
  durationSeconds?: number;
  format?: string;
  createdAt: Date;
  updatedAt: Date;
}

const meetingRecordingSchema = new Schema<IMeetingRecording>(
  {
    meeting: { type: Schema.Types.ObjectId, ref: "Meeting", required: true, index: true },
    workspace: { type: Schema.Types.ObjectId, ref: "Workspace" },
    recordedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    publicId: { type: String, required: true, unique: true },
    url: { type: String, required: true },
    bytes: { type: Number, required: true, min: 0 },
    durationSeconds: { type: Number, min: 0 },
    format: { type: String }
  },
  { timestamps: true }
);

meetingRecordingSchema.index({ meeting: 1, createdAt: -1 });

export const MeetingRecording = model<IMeetingRecording>("MeetingRecording", meetingRecordingSchema);
