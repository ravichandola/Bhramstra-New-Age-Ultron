import { buildInviteEmail, MAX_INVITES_PER_CALL, oneLine, safeHttpsUrl, type InviteRole } from './inviteEmail.ts';

/**
 * The send-invites Edge Function, without Deno or Supabase imports so Vitest can run it.
 *
 * index.ts gives it a Gateway that reads the database with the caller's own token, so row-level security
 * decides what the caller can see; this code also checks the caller's role itself before anything is sent.
 */

export interface Caller {
  id: string;
  email: string | null;
  name: string;
}

export interface OpenInvite {
  id: string;
  email: string;
  role: InviteRole;
  expiresAt: string;
}

/** Database reads, all made as the caller. */
export interface Gateway {
  /** The signed-in person behind the request's token, or null if the token is missing, expired or forged. */
  caller(): Promise<Caller | null>;
  /** The caller's role in the workspace, or null if they are not a member. */
  roleIn(workspaceId: string, userId: string): Promise<InviteRole | null>;
  workspaceName(workspaceId: string): Promise<string | null>;
  /** Invites of this workspace with these ids that are not accepted or revoked. */
  openInvites(workspaceId: string, ids: string[]): Promise<OpenInvite[]>;
}

export interface Deps {
  env: (name: string) => string | undefined;
  /** Builds the gateway from the request's Authorization header. */
  gateway: (authorization: string) => Gateway;
  fetch: typeof fetch;
  now?: () => Date;
}

export type SendResult =
  | { status: 'sent'; sent: string[]; skipped: Array<{ id: string; reason: string }> }
  | { status: 'not_configured'; message: string }
  | { status: 'error'; message: string };

export const DEFAULT_FROM = 'Bhramastra <onboarding@resend.dev>';
const RESEND_BATCH_URL = 'https://api.resend.com/emails/batch';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function reply(status: number, body: SendResult): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

const fail = (status: number, message: string) => reply(status, { status: 'error', message });

export async function handleSendInvites(req: Request, deps: Deps): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (req.method !== 'POST') return fail(405, 'Use POST.');

  const authorization = req.headers.get('Authorization') ?? '';
  if (!/^Bearer\s+\S+/i.test(authorization)) return fail(401, 'Sign in first.');

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return fail(400, 'The request is not valid JSON.');
  }
  const { workspaceId, inviteIds } = (body ?? {}) as { workspaceId?: unknown; inviteIds?: unknown };
  if (typeof workspaceId !== 'string' || !UUID.test(workspaceId)) return fail(400, 'The workspace id is missing or not valid.');
  if (!Array.isArray(inviteIds) || inviteIds.length === 0) return fail(400, 'Choose at least one invite to email.');
  if (inviteIds.length > MAX_INVITES_PER_CALL) return fail(400, `Email up to ${MAX_INVITES_PER_CALL} invites at a time.`);
  if (!inviteIds.every((id) => typeof id === 'string' && UUID.test(id))) return fail(400, 'An invite id is not valid.');
  const ids = [...new Set(inviteIds as string[])];

  const db = deps.gateway(authorization);
  const caller = await db.caller();
  if (!caller) return fail(401, 'Your sign-in has expired. Sign in again.');

  const role = await db.roleIn(workspaceId, caller.id);
  if (role !== 'owner' && role !== 'admin') return fail(403, 'Only the owner and admins of this workspace can send invites.');

  const apiKey = deps.env('RESEND_API_KEY')?.trim();
  if (!apiKey) {
    return reply(200, {
      status: 'not_configured',
      message: 'Invite emails are not set up. The invite is saved; copy the invite message and send it yourself.',
    });
  }

  const [workspaceName, invites] = await Promise.all([db.workspaceName(workspaceId), db.openInvites(workspaceId, ids)]);
  if (!workspaceName) return fail(404, 'That workspace no longer exists.');

  const now = (deps.now ?? (() => new Date()))().getTime();
  const found = new Map(invites.map((inv) => [inv.id, inv]));
  const skipped: Array<{ id: string; reason: string }> = [];
  const ready: OpenInvite[] = [];
  for (const id of ids) {
    const inv = found.get(id);
    if (!inv) skipped.push({ id, reason: 'This invite was accepted, revoked or does not exist.' });
    else if (new Date(inv.expiresAt).getTime() <= now) skipped.push({ id, reason: `The invite to ${inv.email} has expired. Invite them again.` });
    else ready.push(inv);
  }
  if (!ready.length) return reply(200, { status: 'sent', sent: [], skipped });

  const from = deps.env('INVITE_FROM')?.trim() || DEFAULT_FROM;
  const installUrl = safeHttpsUrl(deps.env('INVITE_EXTENSION_URL'));
  const replyTo = caller.email && /^[^@\s]+@[^@\s]+$/.test(caller.email) ? caller.email : undefined;
  const messages = ready.map((inv) => {
    const mail = buildInviteEmail({
      to: inv.email,
      workspaceName,
      role: inv.role,
      inviterName: oneLine(caller.name) || caller.email || 'Your workspace admin',
      expiresAt: inv.expiresAt,
      installUrl,
    });
    return { from, to: [mail.to], subject: mail.subject, html: mail.html, text: mail.text, ...(replyTo ? { reply_to: replyTo } : {}) };
  });

  let res: Response;
  try {
    res = await deps.fetch(RESEND_BATCH_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(messages),
    });
  } catch {
    return fail(502, 'Could not reach the email service. The invite is saved; try Resend email later.');
  }
  if (!res.ok) {
    let detail = '';
    try {
      const err = (await res.json()) as { message?: unknown };
      if (typeof err.message === 'string') detail = ` It said: ${oneLine(err.message, 200)}`;
    } catch {
      // No JSON body.
    }
    return fail(502, `The email service refused to send the invites (status ${res.status}).${detail}`);
  }
  return reply(200, { status: 'sent', sent: ready.map((inv) => inv.email), skipped });
}
