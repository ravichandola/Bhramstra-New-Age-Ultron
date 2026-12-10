/**
 * The invite email and the "copy invite message" text, in one place.
 *
 * Plain TypeScript with no imports, so the Deno Edge Function (send-invites), the Admin Console and
 * Vitest all use the same code. Every value that a person typed (workspace name, inviter name, email
 * address) is escaped before it goes into HTML.
 */

export type InviteRole = 'owner' | 'admin' | 'reviewer' | 'tester';

/** Same cap as public.invite_members. */
export const MAX_INVITES_PER_CALL = 50;

export interface InviteDetails {
  /** The invited address. Leave it out for one message meant for several people. */
  to?: string;
  workspaceName: string;
  role: InviteRole;
  inviterName: string;
  /** ISO time the invite stops working. */
  expiresAt: string;
  /** Where to get the extension, such as its Chrome Web Store page. Only https links are used. */
  installUrl?: string | null;
}

export interface InviteEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

const ROLE_LABEL: Record<InviteRole, string> = { owner: 'Owner', admin: 'Admin', reviewer: 'Reviewer', tester: 'Tester' };

const ROLE_WHAT: Record<InviteRole, string> = {
  owner: 'You will own the workspace.',
  admin: 'You can record and review test cases, invite people and change the workspace rules.',
  reviewer: 'You can record test cases and approve or send back other people\'s test cases.',
  tester: 'You can record test cases and submit them for review.',
};

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** One line, no control characters, at most `max` characters. Used for names that end up in a subject line. */
export function oneLine(value: string, max = 80): string {
  // eslint-disable-next-line no-control-regex
  const flat = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** The link if it is a valid https address, otherwise null. Stops javascript: and other schemes reaching the email. */
export function safeHttpsUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

/** "17 December 2026". */
export function expiryDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'in 7 days';
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

function parts(details: InviteDetails) {
  const inviter = oneLine(details.inviterName) || 'Your workspace admin';
  const workspace = oneLine(details.workspaceName) || 'a Bhramastra workspace';
  const role = ROLE_LABEL[details.role] ?? 'Tester';
  const what = ROLE_WHAT[details.role] ?? ROLE_WHAT.tester;
  const address = details.to ? oneLine(details.to, 254) : null;
  const install = safeHttpsUrl(details.installUrl);
  return { inviter, workspace, role, what, address, install, expires: expiryDate(details.expiresAt) };
}

export function inviteSubject(details: InviteDetails): string {
  const { inviter, workspace } = parts(details);
  return `${inviter} invited you to ${workspace} on Bhramastra`;
}

/** Plain text: the text part of the email, and what the Admin Console copies when emails are not set up. */
export function inviteText(details: InviteDetails): string {
  const p = parts(details);
  const signInWith = p.address ? `this email address (${p.address})` : 'the email address this invite was sent to';
  return [
    `${p.inviter} invited you to join ${p.workspace} on Bhramastra as ${p.role}. ${p.what}`,
    '',
    'To join:',
    p.install
      ? `1. Install the Bhramastra Chrome extension: ${p.install}`
      : `1. Install the Bhramastra Chrome extension. If you do not have it yet, ask ${p.inviter} for the install link.`,
    `2. Open the Bhramastra side panel and sign in with ${signInWith}. An invite only works for the address it was sent to.`,
    `3. Open the account menu (your picture at the top right of the panel) and choose Join ${p.workspace}.`,
    '',
    `The invite expires on ${p.expires}. If it has expired, ask ${p.inviter} to send a new one.`,
    'If you did not expect this invite, you can ignore it.',
  ].join('\n');
}

export function inviteHtml(details: InviteDetails): string {
  const p = parts(details);
  const e = escapeHtml;
  const signInWith = p.address
    ? `this email address (<b>${e(p.address)}</b>)`
    : 'the email address this invite was sent to';
  const install = p.install
    ? `Install the <a href="${e(p.install)}" style="color:#0b6bcb">Bhramastra Chrome extension</a>.`
    : `Install the Bhramastra Chrome extension. If you do not have it yet, ask ${e(p.inviter)} for the install link.`;
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${e(inviteSubject(details))}</title></head>
<body style="margin:0;padding:24px;background:#f4f5f7;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1d2330">
<div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;padding:28px">
<p style="margin:0 0 4px;font-size:12px;letter-spacing:.08em;font-weight:700;color:#6b7280">BHRAMASTRA</p>
<h1 style="margin:0 0 16px;font-size:20px;line-height:1.3">${e(p.inviter)} invited you to join ${e(p.workspace)}</h1>
<p style="margin:0 0 16px;font-size:15px;line-height:1.5">Your role is <b>${e(p.role)}</b>. ${e(p.what)}</p>
<p style="margin:0 0 8px;font-size:15px;font-weight:600">To join:</p>
<ol style="margin:0 0 16px;padding-left:20px;font-size:15px;line-height:1.6">
<li>${install}</li>
<li>Open the Bhramastra side panel and sign in with ${signInWith}. An invite only works for the address it was sent to.</li>
<li>Open the account menu (your picture at the top right of the panel) and choose <b>Join ${e(p.workspace)}</b>.</li>
</ol>
<p style="margin:0 0 8px;font-size:13px;color:#6b7280">The invite expires on ${e(p.expires)}. If it has expired, ask ${e(p.inviter)} to send a new one.</p>
<p style="margin:0;font-size:13px;color:#6b7280">If you did not expect this invite, you can ignore this email.</p>
</div>
</body>
</html>`;
}

export function buildInviteEmail(details: InviteDetails & { to: string }): InviteEmail {
  return { to: details.to, subject: inviteSubject(details), text: inviteText(details), html: inviteHtml(details) };
}
