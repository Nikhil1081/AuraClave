import { useState } from "react";
import { Alert, Field, Modal } from "../ui/index.js";

export type InviteRole = "admin" | "member" | "guest";

export type InviteResult = {
  email: string;
  emailSent: boolean;
  inviteLink?: string;
};

/**
 * Its own component so the email field's state does not live in SettingsPage,
 * whose workspace tab renders the member list behind this modal.
 *
 * It also tracks its own in-flight flag, so the submit button disables while
 * the request is out and a second click cannot send a second invitation.
 */
export default function InviteMemberModal({
  open,
  canInviteAdmins,
  onClose,
  onInvite
}: {
  open: boolean;
  canInviteAdmins: boolean;
  onClose: () => void;
  onInvite: (email: string, role: InviteRole) => Promise<InviteResult>;
}) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<InviteRole>("member");
  const [link, setLink] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);

  function close() {
    setLink("");
    setError("");
    onClose();
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = email.trim();
    if (!trimmed || sending) return;

    setSending(true);
    setError("");
    try {
      const result = await onInvite(trimmed, role);
      setEmail("");
      // Without SMTP configured the server returns the link so the invite is
      // still usable. Keep the modal open and show it rather than losing it.
      if (!result.emailSent && result.inviteLink) setLink(result.inviteLink);
      else close();
    } catch (inviteError) {
      setError(inviteError instanceof Error ? inviteError.message : "Could not send that invitation.");
    } finally {
      setSending(false);
    }
  }

  return (
    <Modal
      open={open}
      title="Invite someone"
      onClose={close}
      footer={
        <>
          <button type="button" className="ac-btn ac-btn-ghost" onClick={close}>
            Close
          </button>
          <button
            type="submit"
            form="invite-member"
            className="ac-btn ac-btn-primary"
            disabled={sending || !email.trim()}
          >
            {sending ? "Sending…" : "Send invitation"}
          </button>
        </>
      }
    >
      <form id="invite-member" onSubmit={submit} className="ac-col">
        {error && <Alert tone="danger">{error}</Alert>}
        <Field label="Email address" hint="The invitation only works for this address.">
          <input className="ac-input" type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoFocus />
        </Field>
        <Field label="Role">
          <select className="ac-select" value={role} onChange={(event) => setRole(event.target.value as InviteRole)}>
            <option value="member">Member — full access to the workspace</option>
            <option value="guest">Guest — limited access</option>
            {canInviteAdmins && <option value="admin">Admin — can manage members and settings</option>}
          </select>
        </Field>

        {link && (
          <Field label="Invitation link" hint="Copy this and send it however you like.">
            <input className="ac-input" readOnly value={link} onFocus={(event) => event.target.select()} />
          </Field>
        )}
      </form>
    </Modal>
  );
}
