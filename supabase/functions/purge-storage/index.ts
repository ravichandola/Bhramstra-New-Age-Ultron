// Supabase Edge Function (Deno): applies the workspace retention rules and removes files that are no longer needed
// from the private `workspace` bucket. SQL cannot delete Storage files, so the database lists them in
// private.storage_trash and this function removes them through the Storage API.
//
// Deploy:   supabase functions deploy purge-storage --no-verify-jwt
// Secret:   supabase secrets set PURGE_SECRET=<a long random string>
// Call it daily (Supabase Dashboard → Integrations → Cron, or any scheduler):
//   POST https://<project-ref>.supabase.co/functions/v1/purge-storage   with header  x-purge-secret: <PURGE_SECRET>
//
// The service-role key is read from the function's own environment and never leaves Supabase.
import { createClient } from 'npm:@supabase/supabase-js@2';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

Deno.serve(async (req) => {
  const secret = Deno.env.get('PURGE_SECRET');
  if (!secret) return json({ error: 'Set PURGE_SECRET for this function first.' }, 500);
  if (req.method !== 'POST' || req.headers.get('x-purge-secret') !== secret) {
    return json({ error: 'Not allowed.' }, 401);
  }

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });

  const retention = await admin.rpc('run_retention');
  if (retention.error) return json({ error: retention.error.message }, 500);

  let removed = 0;
  for (let round = 0; round < 20; round += 1) {
    const { data: paths, error } = await admin.rpc('take_storage_trash', { p_limit: 500 });
    if (error) return json({ error: error.message, removed }, 500);
    const list = (paths ?? []) as string[];
    if (list.length === 0) break;
    const { error: removeError } = await admin.storage.from('workspace').remove(list);
    if (removeError) return json({ error: removeError.message, removed }, 500);
    removed += list.length;
  }

  return json({ retention: retention.data, removed });
});
