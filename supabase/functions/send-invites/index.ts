// Emails workspace invites. Called by the Admin Console after public.invite_members, and by "Resend email".
//
// Secrets (Supabase → Edge Functions → Secrets, or `supabase secrets set`):
//   RESEND_API_KEY        required to send. Without it the function answers { status: "not_configured" }.
//   INVITE_FROM           optional sender, e.g. "Bhramastra <invites@yourcompany.com>" (a domain verified in Resend).
//   INVITE_EXTENSION_URL  optional https link to install the extension, e.g. its Chrome Web Store page.
// SUPABASE_URL and SUPABASE_ANON_KEY are provided by Supabase.
//
// Every database read uses the caller's own token, so row-level security applies. The service-role key is not used.
// Deploy: supabase functions deploy send-invites

import { createClient } from 'npm:@supabase/supabase-js@2';
import { handleSendInvites, type Gateway, type OpenInvite } from '../_shared/sendInvites.ts';
import type { InviteRole } from '../_shared/inviteEmail.ts';

function gateway(authorization: string): Gateway {
  const db = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_ANON_KEY') ?? '', {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const token = authorization.replace(/^Bearer\s+/i, '');

  return {
    async caller() {
      const { data, error } = await db.auth.getUser(token);
      if (error || !data.user) return null;
      const meta = (data.user.user_metadata ?? {}) as Record<string, unknown>;
      const { data: profile } = await db.from('profiles').select('display_name').eq('id', data.user.id).maybeSingle();
      const name = [profile?.display_name, meta.full_name, meta.name].find((v): v is string => typeof v === 'string' && v.trim() !== '');
      return { id: data.user.id, email: data.user.email ?? null, name: name ?? data.user.email ?? '' };
    },
    async roleIn(workspaceId, userId) {
      const { data } = await db.from('workspace_members').select('role')
        .eq('workspace_id', workspaceId).eq('user_id', userId).maybeSingle();
      return (data?.role as InviteRole | undefined) ?? null;
    },
    async workspaceName(workspaceId) {
      const { data } = await db.from('workspaces').select('name').eq('id', workspaceId).maybeSingle();
      return (data?.name as string | undefined) ?? null;
    },
    async openInvites(workspaceId, ids) {
      const { data, error } = await db.from('invites').select('id, email, role, expires_at')
        .eq('workspace_id', workspaceId).in('id', ids).is('accepted_at', null).is('closed_at', null);
      if (error) throw new Error(error.message);
      return (data ?? []).map((r): OpenInvite => ({ id: r.id, email: r.email, role: r.role, expiresAt: r.expires_at }));
    },
  };
}

Deno.serve(async (req) => {
  try {
    return await handleSendInvites(req, { env: (name) => Deno.env.get(name), gateway, fetch });
  } catch (err) {
    console.error('send-invites failed', err);
    return new Response(JSON.stringify({ status: 'error', message: 'Something went wrong while sending the invites. Try again in a moment.' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
    });
  }
});
