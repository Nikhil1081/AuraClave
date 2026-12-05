import { z } from "zod";
import { email, password, requiredText, shortText } from "./common.validator.js";

export const registerSchema = z.object({
  email,
  password,
  fullName: requiredText(120, "Your name")
});

export const loginSchema = z.object({
  email,
  password: z.string().min(1, "Please enter your password.").max(200)
});

export const refreshSchema = z.object({
  refreshToken: z.string().min(10, "A refresh token is required.")
});

export const forgotPasswordSchema = z.object({ email });

export const resetPasswordSchema = z.object({
  token: z.string().min(10, "A reset token is required."),
  password
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "Enter your current password.").max(200),
  newPassword: password
});

export const verifyEmailSchema = z.object({
  token: z.string().min(10, "A verification token is required.")
});

export const updateProfileSchema = z
  .object({
    fullName: requiredText(120, "Your name").optional(),
    avatarUrl: shortText(2048).optional(),
    title: shortText(120).optional()
  })
  .refine((value) => Object.keys(value).length > 0, { message: "Nothing to update." });

export const mfaConfirmSchema = z.object({
  code: z.string().trim().min(6).max(10)
});

export const mfaPasswordSchema = z.object({
  password: z.string().min(1)
});

export const mfaCompleteSchema = z.object({
  challenge: z.string().min(10).max(200),
  // Long enough for a backup code with its separator, short enough that a
  // bcrypt comparison is never handed something unreasonable.
  code: z.string().trim().min(6).max(20)
});
