import { z } from "zod";
import { WORKSPACE_ROLES } from "../types/roles.js";
import { email, objectId, requiredText, shortText } from "./common.validator.js";

export const createWorkspaceSchema = z.object({
  name: requiredText(80, "A workspace name"),
  description: shortText(500).optional(),
  iconUrl: shortText(2048).optional()
});

export const updateWorkspaceSchema = z
  .object({
    name: requiredText(80, "A workspace name").optional(),
    description: shortText(500).optional(),
    iconUrl: shortText(2048).optional(),
    settings: z
      .object({
        allowGuestInvites: z.boolean().optional(),
        requireAdminApprovalToJoin: z.boolean().optional(),
        defaultMeetingWaitingRoom: z.boolean().optional(),
        allowAiTranscription: z.boolean().optional()
      })
      .optional()
  })
  .refine((value) => Object.keys(value).length > 0, { message: "Nothing to update." });

export const inviteMemberSchema = z.object({
  email,
  // Only an owner may grant ownership; the controller enforces that.
  role: z.enum(["admin", "member", "guest"]).default("member")
});

export const acceptInviteSchema = z.object({
  token: z.string().min(10, "An invitation token is required.")
});

export const updateMemberRoleSchema = z.object({
  role: z.enum(WORKSPACE_ROLES)
});

export const transferOwnershipSchema = z.object({
  newOwnerId: objectId
});

export const deleteWorkspaceSchema = z.object({
  // Typing the name is the safeguard against an accidental irreversible delete.
  confirmName: requiredText(80, "The workspace name")
});
