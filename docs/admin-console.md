# Admin Console

The Admin Console is a small web app for a workspace. Every member sees the team's work (test cases, regression runs, scans, metrics); owners and admins also manage the workspace. It lives in `web/` and uses the same Supabase project and accounts as the extension. In it you:

- edit and review shared test cases (Test cases),
- invite people and change their roles (Access and permissions),
- choose sign-in methods, allowed email domains and review rules (Sign-in and review rules),
- see what is waiting for review (Overview),
- run a shared suite, or one of its tests, and open shared runs and failure screenshots (Test runs; see [Running tests from the console](./web-runs-design.md)),
- make automation suites and choose their test cases (Test suites),
- read and download the report of each run (Reports),
- open scan reports (Scans),
- compare Web Vitals per page (Team metrics),
- create and revoke tokens for CI (CI tokens),
- connect Jira and allow AI tools to read the workspace (Connectors; every member creates their own AI tool token there),
- see where data is stored, rename or delete the workspace (Data and region),
- read the activity log.

Every rule is enforced by the database (`supabase/migrations`). The console only holds the public anon key, like the extension, so hosting it publicly is safe. Who sees what:

| Page | Owner, admin | Reviewer, tester |
| --- | --- | --- |
| Test cases, Test suites, Test runs, Reports, Scans, Team metrics, Connectors | yes | yes |
| Overview, Access and permissions, CI tokens, Sign-in and review rules, Data and region, Activity log | yes | no |


## How the code is laid out

The app in `web/src/` is layered. Each layer imports only from the ones below it, and `web/src/__tests__/architecture.test.ts` fails when that is broken.

| Folder | What is in it |
| --- | --- |
| `app/` | The shell: session, routing, sidebar and the list of pages. A new page is one entry in `app/pages.ts`. |
| `features/<name>/` | One folder per area of the console, with its screens, components and hooks. |
| `infrastructure/` | The only code that knows Supabase. It implements the interfaces in `application/ports.ts`. |
| `application/` | Those interfaces, and how screens get them (`useServices`). |
| `domain/` | Types and rules with no React and no network. |
| `shared/` | Layout pieces and hooks used by several features. |
| `shared-kernel/` | The only imports from outside `web/` (the extension's test case model, sign-in icons, invite wording). |

`main.tsx` is the one place that picks the Supabase implementations.

## Messages and loading

- Toasts (`useFeedback().toast(text, tone)`): a success stays 3.6 s and an error 10 s. Each has a Dismiss button, and its timer pauses while the pointer or focus is on it. Errors are announced as alerts, successes as status.
- `useLoad` lets only the latest request set state. It also returns `stale`, true when a reload failed and `data` is the last good answer; a page can show "Could not refresh" next to that data.
- A page with a form that can lose edits calls `useLeaveGuard(dirty)` (`shared/leaveGuard.ts`). While it is dirty, sidebar links, the back button, a workspace switch and closing the tab all ask first; Cancel keeps the edits. Review rules uses it.
- Under 860 px the sidebar page list folds into a Menu button, so no page is hidden behind a sideways scroll.
- A page that loads data shows `Loading` (a `role=status` region) while `useLoad` has no data and no error. A failed load shows `LoadError` (from `shared/layout`): a plain sentence, the raw message in small print and a Retry button wired to `reload`. Pass `stale` when old data is still shown. The page header stays in both cases. Every page that loads data does this, including Overview, Activity, Data and region, Connectors and Features.
- Password fields use `PasswordInput` from `@bhramastra/ui`, which adds a Show/Hide password button.

## Run it on your computer

`pnpm start` runs the console with a local database and needs no `.env`. To use your hosted project:

1. Make sure the root `.env` has `WXT_SUPABASE_URL` and `WXT_SUPABASE_ANON_KEY` (see [sign-in.md](sign-in.md)).
2. Run `pnpm admin:dev` and open http://localhost:5174.
3. Sign in with the same account you use in the extension.

To try the production build, run `pnpm admin:build` and then `pnpm admin:preview`. The build goes to `dist-admin/`.

## Functional tests (dev only)

Under `pnpm admin:dev`, the sidebar has **Functional tests** (Testing group, `#/functional`). It runs the
[functional regression suite](../tests/functional-regression/README.md) on your computer:

1. Tick spec files, a whole area, or **Select all**. Optionally pick `@positive` or `@negative`, **Watch the browsers**
   or **Rebuild the extension**.
2. Press **Run**. The runner starts Docker Desktop (macOS) and the local Supabase if they are not running, builds the
   extension only when the selection needs it and the build is stale, then runs the tests.
3. Each test shows as it finishes. When the run ends you get the failures and **Open report**.

The page has three tabs: **Select tests**, **Results** (the run you opened) and **History** (the newest runs, with
filters by result and a report link each). Runs are kept in
`.functional-runs/<run id>/` (git-ignored); only the newest 30 are kept. Closing the tab does not stop a run.

It never reaches the hosted console. The runner is a Vite plugin in `web/dev-runner/` that is on only for `vite` in
mode `development`, and off in a build, in `vite preview`, in CI, under `--host`, and in the suite's own console.
`pnpm admin:build` fails if any runner code reaches `dist-admin/`. Every API request needs a token that is made fresh
at each dev server start, a local `Host` header and a same-origin request. The design is in
[the plan](plans/2026-12-16-functional-tests-console.md).

### Check it by hand

There is no E2E test for this page (it would need Docker inside Docker). After changing `web/dev-runner/` or the page:

1. `pnpm admin:dev`, sign in, open **Functional tests**. The specs are listed by area.
2. Run one admin spec. The rows turn green or red as tests finish, and **Open report** opens the Playwright report.
3. Start a run, close the tab, open the page again: the run is still shown and still going.
4. Start a run and press **Cancel**: it ends as Cancelled within a few seconds, and no Playwright process is left
   (`pgrep -f playwright`).
5. Restart the dev server during a run: the page says "The dev server restarted. Reload this page.", and after a
   reload the run is shown as Interrupted.
6. Open the History tab: the newest runs are listed, with filters and their report links. Reports no longer shows them.
7. `pnpm admin:build`, then `grep -r __functional dist-admin` finds nothing.
8. `curl -i http://localhost:5174/__functional/api/specs` (no token) gets 403.

## Set up the database and functions

Run the files in `supabase/migrations` in the Supabase SQL Editor, in name order, each once. To have old data removed daily, turn on **pg_cron** (Database → Extensions) first. Afterwards check that Storage has a private bucket named `workspace`.

Deploy the Edge Functions after `supabase login` (add `--project-ref <ref>` if the folder is not linked):

```sh
supabase functions deploy send-invites
supabase functions deploy ci-suites --no-verify-jwt
supabase functions deploy purge-storage --no-verify-jwt
supabase secrets set PURGE_SECRET=<a long random string>
```

`purge-storage` deletes the files of removed runs, recordings and scans. Nothing calls it by itself: schedule a daily `POST https://<project-ref>.supabase.co/functions/v1/purge-storage` with the header `x-purge-secret`.

A CI job downloads the authorized suites with a token from **CI tokens**:

```sh
curl -H "Authorization: Bearer $BHRAMASTRA_CI_TOKEN" https://<project-ref>.supabase.co/functions/v1/ci-suites
```

### Connectors (optional)

Done once by the person who runs the server; customers set up nothing. See [the design](./connectors-design.md#13-setup-and-deployment).

```sh
supabase secrets set CONNECTOR_TOKEN_KEY=<a long random string> ADMIN_CONSOLE_URL=https://<your console>
supabase functions deploy jira
supabase functions deploy jira-callback --no-verify-jwt
supabase functions deploy mcp --no-verify-jwt
```

An owner or admin then enters their Atlassian app's Client ID and Secret on the Connectors page, which lists the steps and the callback URL. To offer one shared app instead, so customers enter nothing, also set `ATLASSIAN_CLIENT_ID` and `ATLASSIAN_CLIENT_SECRET`. MCP needs none of this.

## Put it online

`dist-admin/` is a plain static site. The repository has ready configuration for two hosts; both build with `pnpm admin:build`, serve every path from `index.html` and add the security headers listed below.

**Vercel** (`vercel.json`): import the repository as a new project. Leave the framework preset as Other; the build command and output folder come from `vercel.json`.

**Netlify** (`netlify.toml`): add a new site from the repository. The build command and publish folder come from `netlify.toml`.

Any other static host works too: run `pnpm admin:build` with the variables below set, upload `dist-admin/`, send unknown paths to `index.html`, and add the headers yourself.

### Environment variables on the host

Set these in the host's project settings (Vercel: Settings → Environment Variables; Netlify: Site configuration → Environment variables). They are read at build time, so redeploy after changing them.

| Name | Required | Value |
|---|---|---|
| `WXT_SUPABASE_URL` | Yes | Your project URL, for example `https://abcd.supabase.co` |
| `WXT_SUPABASE_ANON_KEY` | Yes | The anon (publishable) key. Never the service_role or secret key. |
| `WXT_SUPABASE_REGION` | No | Shown on the Data page, for example `ap-northeast-1` |
| `WXT_EXTENSION_URL` | No | An https link to install the extension (for example its Chrome Web Store page). Used in the invite message you can copy. |

### Let Supabase send people back to the hosted address

In Supabase, open **Authentication → URL Configuration → Redirect URLs** and add your hosted address with `/**` at the end, for example `https://admin.yourcompany.com/**`. Without it, Google, Microsoft and GitHub sign-in on the hosted console fails. Keep the existing entries for the extension and for `http://localhost:5174/**`.

### Show "Open Admin Console" in the extension

Add `WXT_ADMIN_URL=https://admin.yourcompany.com` to the root `.env` and rebuild the extension (`pnpm build`). Owners and admins then see **Open Admin Console** in the account menu; it opens the console in a new tab. Leave it empty to hide the item. Only https addresses (or `http://localhost`) are used.

### Security headers

- The build writes a strict Content-Security-Policy into `index.html`: scripts, styles and fonts only from the site itself, network calls only to the site and your Supabase project (the exact `WXT_SUPABASE_URL` the build was made with), pictures from any https address (profile pictures live on Google, Microsoft and GitHub domains). `pnpm admin:dev` does not use it, because hot reload needs inline scripts.
- The host adds `Content-Security-Policy: frame-ancestors 'none'; base-uri 'none'; object-src 'none'`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, `Permissions-Policy`, `Strict-Transport-Security` and `Cross-Origin-Opener-Policy`. These rules only work as headers, which is why they are in `vercel.json` and `netlify.toml`.

## Invite emails

When you send invites, the console asks the `send-invites` Edge Function to email each person. The email says who invited them, to which workspace and role, how to get the extension, and to sign in with the address the invite was sent to. Invited people also see the invite in the extension's account menu after they sign in, so the email is a convenience, not a requirement.

Pending invites have **Resend email**. If emails are not set up, the console says so and shows the invite message with a **Copy invite message** button, so you can paste it into chat or your own email.

### Set it up (about five minutes)

1. Create an account at [resend.com](https://resend.com) and create an API key with permission to send.
2. Store it as a secret in your Supabase project, either in **Edge Functions → Secrets** in the dashboard, or with the CLI:

   ```sh
   supabase secrets set RESEND_API_KEY=re_your_key
   ```

3. Deploy the function from the repository root:

   ```sh
   supabase functions deploy send-invites
   ```

4. To email people outside your own Resend account, verify your domain in Resend (**Domains → Add domain**, then add the DNS records it shows) and set the sender:

   ```sh
   supabase secrets set INVITE_FROM="Bhramastra <invites@yourcompany.com>"
   ```

   Until then the function sends from `onboarding@resend.dev`, which Resend only delivers to the address of your own Resend account. That is enough to try it.

Optional: `supabase secrets set INVITE_EXTENSION_URL=https://chromewebstore.google.com/detail/...` puts an install link in the email. Without it the email tells people to ask the person who invited them for the install link.

### How it works and why Resend

The function (`supabase/functions/send-invites/index.ts`) checks the caller's sign-in token, reads the workspace and invites with that same token so row-level security applies, and refuses anyone who is not the owner or an admin of that workspace. It never uses the service-role key. It emails only open invites of that workspace, skips expired ones, takes at most 50 invites per call (the same limit as inviting), and escapes every name and address before putting it in the email. The email text is built in `supabase/functions/_shared/inviteEmail.ts`, which the console also uses for the copy-and-paste message.

Supabase Auth's own invite email (`auth.admin.inviteUserByEmail`) was considered and not used:

- It only works for addresses that have no account yet. Many invited people already use Bhramastra, so they would get nothing.
- Its link signs the person in to a web page (the Site URL), not to the extension, which signs in through Chrome's own sign-in window. People would land on a page that cannot accept the invite.
- It needs the service-role key, and the template is one per project, edited by hand in the dashboard.
- Supabase's built-in mail server only sends to your own team's addresses and a few emails an hour. Real use needs your own SMTP server anyway, which is more setup than one API key.

## Troubleshooting

| What you see | What to do |
|---|---|
| "The Admin Console is not set up" | Set `WXT_SUPABASE_URL` and `WXT_SUPABASE_ANON_KEY` (in `.env` locally, or on the host) and rebuild. |
| Google, Microsoft or GitHub sign-in fails on the hosted console | Add `https://your-address/**` to Supabase Redirect URLs (see above). |
| The page loads but nothing works, and the browser console mentions Content Security Policy | The site was built with a different `WXT_SUPABASE_URL`. Set the right one on the host and redeploy. |
| "Invite emails are not set up" after sending | Set `RESEND_API_KEY` and deploy `send-invites` (see above). Until then, use **Copy invite message**. |
| "The email service refused to send the invites (status 403)" | The sender's domain is not verified in Resend, or you are sending from `onboarding@resend.dev` to someone other than yourself. Verify your domain and set `INVITE_FROM`. |
| Every email attempt fails with "Invalid JWT" or status 401 | Your project uses the new JWT signing keys. Deploy with `supabase functions deploy send-invites --no-verify-jwt`; the function still checks the token itself. |
| The invited person does not see the invite in the extension | They must sign in with exactly the address you invited. Check the address under Pending invites; revoke and invite the right one if needed. |
| "The dev server restarted. Reload this page." on Functional tests | The token changes at each dev server start. Reload the page. |
| Functional tests is missing from the sidebar | It exists only under `pnpm admin:dev`, not with `--host`, `CI` set, or a build. |
| "Open Admin Console" is missing in the extension | Set `WXT_ADMIN_URL` in `.env`, rebuild the extension, and check you are the owner or an admin of a workspace. |
