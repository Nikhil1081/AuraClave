import nodemailer, { type Transporter } from "nodemailer";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";

let transporter: Transporter | null = null;

function getTransporter(): Transporter | null {
  if (!env.smtp.configured) return null;
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: env.smtp.host,
      port: env.smtp.port,
      secure: env.smtp.port === 465,
      auth: { user: env.smtp.user as string, pass: env.smtp.pass as string }
    });
  }
  return transporter;
}

export function isEmailConfigured(): boolean {
  return env.smtp.configured;
}

export interface SendResult {
  delivered: boolean;
  /** Dev only: the link is surfaced so flows are testable without SMTP. */
  previewUrl?: string;
}

async function send(options: { to: string; subject: string; text: string; html?: string }): Promise<SendResult> {
  const client = getTransporter();
  if (!client) {
    // No SMTP: log the message rather than silently dropping it, and never
    // pretend to the caller that mail went out.
    logger.warn("SMTP is not configured; email not sent", { to: options.to, subject: options.subject });
    if (!env.isProduction) logger.info("Email body (dev)", { text: options.text });
    return { delivered: false };
  }
  try {
    await client.sendMail({ from: env.smtp.from, ...options });
    return { delivered: true };
  } catch (error) {
    // A rejected credential, a blocked port or a provider outage must not
    // take the request down with it. Registration still has to succeed when
    // the welcome mail fails; the caller decides what to tell the person.
    logger.error("SMTP send failed", {
      to: options.to,
      subject: options.subject,
      error: error instanceof Error ? error.message : String(error)
    });
    return { delivered: false };
  }
}

function frontendOrigin(): string {
  return env.frontendUrls[0] ?? "http://localhost:5173";
}

export async function sendVerificationEmail(to: string, name: string, token: string): Promise<SendResult> {
  const link = `${frontendOrigin()}/verify-email?token=${encodeURIComponent(token)}`;
  const result = await send({
    to,
    subject: "Confirm your AuraClave email",
    text: `Hi ${name},\n\nConfirm your email address to finish setting up AuraClave:\n${link}\n\nThis link expires in 24 hours.`,
    html: `<p>Hi ${escapeHtml(name)},</p><p>Confirm your email address to finish setting up AuraClave:</p><p><a href="${link}">Confirm my email</a></p><p>This link expires in 24 hours.</p>`
  });
  return env.isProduction ? result : { ...result, previewUrl: link };
}

export async function sendPasswordResetEmail(to: string, name: string, token: string): Promise<SendResult> {
  const link = `${frontendOrigin()}/reset-password?token=${encodeURIComponent(token)}`;
  const result = await send({
    to,
    subject: "Reset your AuraClave password",
    text: `Hi ${name},\n\nUse this link to choose a new password:\n${link}\n\nThis link expires in 1 hour. If you did not ask for it, you can ignore this email.`,
    html: `<p>Hi ${escapeHtml(name)},</p><p>Use this link to choose a new password:</p><p><a href="${link}">Reset my password</a></p><p>This link expires in 1 hour. If you did not ask for it, you can ignore this email.</p>`
  });
  return env.isProduction ? result : { ...result, previewUrl: link };
}

export async function sendWorkspaceInvitation(options: {
  to: string;
  workspaceName: string;
  inviterName: string;
  token: string;
}): Promise<SendResult> {
  const link = `${frontendOrigin()}/invite?token=${encodeURIComponent(options.token)}`;
  const result = await send({
    to: options.to,
    subject: `${options.inviterName} invited you to ${options.workspaceName} on AuraClave`,
    text: `${options.inviterName} invited you to join the "${options.workspaceName}" workspace on AuraClave.\n\nAccept the invitation:\n${link}\n\nThis invitation expires in 7 days.`,
    html: `<p><strong>${escapeHtml(options.inviterName)}</strong> invited you to join the <strong>${escapeHtml(options.workspaceName)}</strong> workspace on AuraClave.</p><p><a href="${link}">Accept the invitation</a></p><p>This invitation expires in 7 days.</p>`
  });
  return env.isProduction ? result : { ...result, previewUrl: link };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
