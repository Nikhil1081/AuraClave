import { Schema, model, type Document, type Types } from "mongoose";

export interface ITranscriptSegment {
  speaker?: Types.ObjectId;
  speakerLabel: string;
  text: string;
  startMs?: number;
  endMs?: number;
  language?: string;
  /** "live" = browser speech recognition, "whisper" = server transcription. */
  source: "live" | "whisper" | "manual";
  createdAt: Date;
}

export interface IMeetingTranscript extends Document {
  _id: Types.ObjectId;
  meeting: Types.ObjectId;
  workspace?: Types.ObjectId;
  language: string;
  segments: ITranscriptSegment[];
  /** Flattened text, maintained on write so text search has one field to hit. */
  fullText: string;
  wordCount: number;
  finalizedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const meetingTranscriptSchema = new Schema<IMeetingTranscript>(
  {
    meeting: { type: Schema.Types.ObjectId, ref: "Meeting", required: true, unique: true },
    workspace: { type: Schema.Types.ObjectId, ref: "Workspace", index: true },
    language: { type: String, default: "en", maxlength: 12 },
    segments: [
      {
        speaker: { type: Schema.Types.ObjectId, ref: "User" },
        speakerLabel: { type: String, default: "Speaker", maxlength: 120 },
        text: { type: String, required: true, maxlength: 8000 },
        startMs: { type: Number, min: 0 },
        endMs: { type: Number, min: 0 },
        language: { type: String, maxlength: 12 },
        source: { type: String, enum: ["live", "whisper", "manual"], default: "live" },
        createdAt: { type: Date, default: () => new Date() }
      }
    ],
    fullText: { type: String, default: "" },
    wordCount: { type: Number, default: 0, min: 0 },
    finalizedAt: { type: Date }
  },
  { timestamps: true }
);

meetingTranscriptSchema.index({ fullText: "text" });

export const MeetingTranscript = model<IMeetingTranscript>("MeetingTranscript", meetingTranscriptSchema);
