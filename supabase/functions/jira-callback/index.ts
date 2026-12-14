import { callbackRedirect } from '../_shared/jira/oauth.ts';

// Atlassian redirects here. The Admin Console finishes the connection with the admin's own session.
Deno.serve((req) => {
  const adminConsoleUrl = Deno.env.get('ADMIN_CONSOLE_URL') ?? '';
  if (!adminConsoleUrl) return new Response('Jira is not set up on this server.', { status: 503 });
  const params = new URL(req.url).searchParams;
  return Response.redirect(callbackRedirect(adminConsoleUrl, params.get('code'), params.get('state')), 302);
});
