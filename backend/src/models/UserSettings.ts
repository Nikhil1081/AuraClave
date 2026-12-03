import { Schema, model, type Document, type Types } from "mongoose";

export interface IUserSettings extends Document {
  user: Types.ObjectId;
  theme: "dark" | "light" | "system";
  language: string;
  timezone: string;
  notifications: {
    messages: boolean;
    mentions: boolean;
    meetingInvites: boolean;
    meetingReminders: boolean;
    taskAssignments: boolean;
    taskDeadlines: boolean;
    aiSummaries: boolean;
    emailDigest: boolean;
  };
  meetingDefaults: {
    joinMuted: boolean;
    joinWithVideoOff: boolean;
    captionsLanguage: string;
  };
  /** Explicit, revocable consent. Recording and transcription check this. */
  aiConsent: {
    allowTranscription: boolean;
    allowSummaries: boolean;
    updatedAt?: Date;
  };
  createdAt: Date;
  updatedAt: Date;
}

const userSettingsSchema = new Schema<IUserSettings>(
  {
    user: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true, index: true },
    theme: { type: String, enum: ["dark", "light", "system"], default: "dark" },
    language: { type: String, default: "en", maxlength: 12 },
    timezone: { type: String, default: "UTC", maxlength: 64 },
    notifications: {
      messages: { type: Boolean, default: true },
      mentions: { type: Boolean, default: true },
      meetingInvites: { type: Boolean, default: true },
      meetingReminders: { type: Boolean, default: true },
      taskAssignments: { type: Boolean, default: true },
      taskDeadlines: { type: Boolean, default: true },
      aiSummaries: { type: Boolean, default: true },
      emailDigest: { type: Boolean, default: false }
    },
    meetingDefaults: {
      joinMuted: { type: Boolean, default: false },
      joinWithVideoOff: { type: Boolean, default: false },
      captionsLanguage: { type: String, default: "en", maxlength: 12 }
    },
    aiConsent: {
      allowTranscription: { type: Boolean, default: false },
      allowSummaries: { type: Boolean, default: false },
      updatedAt: { type: Date }
    }
  },
  { timestamps: true }
);

export const UserSettings = model<IUserSettings>("UserSettings", userSettingsSchema);
