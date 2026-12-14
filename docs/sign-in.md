# Sign-in

People sign in to the side panel with Google, Microsoft, GitHub, or email and password. Sign-in runs on Supabase Auth: the providers' secrets are kept in Supabase, and the extension holds only the project URL and its public (anon / publishable) key. Recordings stay on the computer; see [Supabase backend](./supabase-backend.md) for what a team shares.

Signing in is optional for the person (**Continue without account**). A build without the Supabase values opens the panel as before, with no sign-in screen.

## Set it up

Run `pnpm setup:sign-in`. It prints every value to paste, opens each page, asks for the Supabase URL and key, writes `.env` and builds. Only the clicks inside Supabase and each provider's console are left to you, because they need your logins.

By hand:

1. Create a Supabase project. From Project Settings → API keys, put the Project URL and the anon / publishable key in `.env` as `WXT_SUPABASE_URL` and `WXT_SUPABASE_ANON_KEY`. Never use the service_role / secret key.
2. Authentication → URL Configuration → Redirect URLs: add `https://<extension-id>.chromiumapp.org/**`.
3. Email: Authentication → Sign In / Providers → Email on, with "Confirm email". In Authentication → Emails, put `{{ .Token }}` in "Confirm signup" and "Reset password" so the email carries the 6-digit code the panel asks for.
4. Each provider redirects to `https://<project-ref>.supabase.co/auth/v1/callback`:

| Provider | Where to register | Then in Supabase |
| --- | --- | --- |
| Google | Google Cloud console → Clients → Web application | Providers → Google: client ID and secret |
| Microsoft | Entra admin center → App registrations; platform **Web**; any tenant and personal accounts; create a client secret | Providers → Azure: client ID, secret, tenant URL `https://login.microsoftonline.com/common` |
| GitHub | Settings → Developer settings → OAuth Apps; generate a client secret | Providers → GitHub: client ID and secret |

Then run `pnpm build` and reload the extension on `chrome://extensions`.

The extension ID comes from the folder you load unpacked (`dist`), so it stays the same while that folder stays put. A Chrome Web Store install has its own ID: add its redirect URL in step 2 too ([Releasing](./releasing.md)).

## Preview the screen

Open `sidepanel.html?login` (for example from the built `dist` folder over a local server). It always plays the intro; the buttons explain that sign-in is not set up.

## Test against a local Supabase

`pnpm db:start` runs Supabase in Docker with the migrations, and `pnpm test:e2e:backend` builds the extension against it and tests sign-up with the emailed code, sign-in, workspaces and the Admin Console. Nothing touches `.env` or the hosted project. See [Testing](testing.md).

## What the person sees

1. First time only: a scan beam charges the emblem (an arrow through a bug), bugs fly in and break on a hexagon shield, the shield locks and **BHRAMASTRA** types in with a glitch. The shield then shrinks into the logo and the card rises. **Skip intro** or Esc jumps to the card. Later visits open on the card.
2. The card: email and password, **Sign in**, then Google, Microsoft and GitHub. The provider used last time is marked **Last used**, and the last email is filled in.
3. **Create account** asks for email and a password of 8 or more characters, then the 6-digit code from the email. **Forgot password?** sends a code and asks for a new password.
4. Wrong or empty fields glow red and shake, with the reason under the field. The button's spinner turns into a tick on success, and the panel opens.
5. **Sign out** (or **Sign in**, for a guest) is in the header's ⋮ menu.

Reduced motion skips every animation.

[Screen](../src/features/auth/LoginScreen.tsx) · [Intro](../src/features/auth/shieldIntro.ts) · [Supabase calls](../src/auth/providers.ts) · [Client](../src/backend/supabase.ts) · [State](../src/store/useAuthStore.ts)
