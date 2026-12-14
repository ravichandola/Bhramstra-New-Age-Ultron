// Supabase Edge Function (Deno): lets a CI job pull a workspace's suites with their approved test cases.
//
// An owner or admin creates a CI token in the Admin Console (CI tokens page). The CI job sends it:
//   curl -H "Authorization: Bearer $BHRAMASTRA_CI_TOKEN" https://<project-ref>.supabase.co/functions/v1/ci-suites
//
// Deploy:   supabase functions deploy ci-suites --no-verify-jwt
// (--no-verify-jwt because the CI token is not a Supabase sign-in token; this function checks it itself.)
//
// Only the token's SHA-256 hash is sent to the database. The service-role key is read from the function's own
// environment and never leaves Supabase. Recordings kept as files come back as links that work for 10 minutes.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { handleCiSuites } from '../_shared/ciSuites.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

Deno.serve((req) => handleCiSuites(req, {
  rpc: async (token_hash) => {
    const { data, error } = await admin.rpc('ci_suites', { p_token_hash: token_hash });
    if (error) throw new Error(error.message);
    return data;
  },
  signedUrl: async (path) => {
    const { data, error } = await admin.storage.from('workspace').createSignedUrl(path, 600);
    return error || !data ? null : data.signedUrl;
  },
  blocks: async (workspaceId, ids) => {
    const { data, error } = await admin
      .from('reusable_blocks')
      .select('id, name, steps, recording, recording_path')
      .eq('workspace_id', workspaceId)
      .in('id', ids)
      .is('deleted_at', null);
    if (error) throw new Error(error.message);
    return data ?? [];
  },
  file: async (path) => {
    const { data, error } = await admin.storage.from('workspace').download(path);
    return error || !data ? null : JSON.parse(await data.text());
  },
}));
