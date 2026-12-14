import { inviteText } from '../shared-kernel/invites';
import type { WorkspaceRole } from './workspace';

export interface PendingInvite {
  id: string;
  email: string;
  role: WorkspaceRole;
  createdAt: string;
  expiresAt: string;
}

/** What the send-invites Edge Function did. `off` means emails are not set up (no secret, or the function is not deployed). */
export type EmailResult =
  | { status: 'sent'; sent: string[]; skipped: string[] }
  | { status: 'off'; message: string }
  | { status: 'failed'; message: string };

/** Ready-to-paste text for people the email could not reach. One invite gets its address; several get one shared message. */
export function copyMessage(invites: PendingInvite[], workspaceName: string, inviterName: string, installUrl: string | null): string {
  const first = invites[0];
  if (!first) return '';
  return inviteText({
    to: invites.length === 1 ? first.email : undefined,
    workspaceName,
    role: first.role,
    inviterName,
    expiresAt: first.expiresAt,
    installUrl,
  });
}

/** The sentence shown after trying to email invites. */
export function describeEmailResult(result: EmailResult, sentTo: PendingInvite[], skippedMembers: boolean): { text: string; error?: boolean } {
  const who = sentTo.map((i) => i.email).join(', ');
  const members = skippedMembers ? ' Anyone who is already a member was skipped.' : '';
  if (result.status === 'sent') {
    const lines = [result.sent.length ? `Invite emailed to ${result.sent.join(', ')}.${members}` : `No email was sent.${members}`, ...result.skipped];
    return { text: lines.join(' '), error: result.sent.length === 0 };
  }
  if (result.status === 'off') {
    return { text: `Invite saved for ${who}.${members} Invite emails are not set up, so copy the message below and send it to them yourself.` };
  }
  return { text: `Invite saved for ${who}, but the email was not sent. ${result.message} Copy the message below and send it to them yourself.`, error: true };
}
