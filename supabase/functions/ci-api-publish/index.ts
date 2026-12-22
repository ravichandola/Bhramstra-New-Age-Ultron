// Supabase Edge Function (Deno): lets a CI job post the redacted summary of an API suite run (Workbench plan 13).
//
//   curl -X POST -H "Authorization: Bearer $BHRAMASTRA_CI_TOKEN" -d @summary.json https://<project-ref>.supabase.co/functions/v1/ci-api-publish
//
// Deploy:   supabase functions deploy ci-api-publish --no-verify-jwt
// (--no-verify-jwt because the CI token is not a Supabase sign-in token; the database function checks it.)
import { createClient } from 'npm:@supabase/supabase-js@2';
import { handleCiApiPublish } from '../_shared/ciApiPublish.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

Deno.serve((req) => handleCiApiPublish(req, {
  rpc: async (token_hash, summary) => {
    const { data, error } = await admin.rpc('ci_publish_api_run', { p_token_hash: token_hash, p_summary: summary });
    if (error) throw new Error(error.message);
    return data;
  },
}));
