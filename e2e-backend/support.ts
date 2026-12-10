import { chromium, expect, type BrowserContext, type Page } from '@playwright/test';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Shared pieces of the backend E2E specs. They run against the local Supabase from `pnpm db:start` only:
 * the URL and anon key come from .env.e2e (written by scripts/e2e-env.mjs), never from .env.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const EXTENSION_PATH = path.join(root, '.output/chrome-mv3-e2e');
export const MAILPIT_URL = process.env.E2E_MAILPIT_URL ?? 'http://127.0.0.1:54324';
export const ADMIN_URL = process.env.E2E_ADMIN_URL ?? 'http://127.0.0.1:5175';
export const PASSWORD = 'correct-horse-42';

function readEnvE2e(): Record<string, string> {
  const text = readFileSync(path.join(root, '.env.e2e'), 'utf8');
  return Object.fromEntries(
    text
      .split('\n')
      .filter((line) => /^\s*[A-Z_]+=/.test(line))
      .map((line) => [line.slice(0, line.indexOf('=')).trim(), line.slice(line.indexOf('=') + 1).trim()]),
  );
}

const env = readEnvE2e();
export const SUPABASE_URL = env.WXT_SUPABASE_URL ?? '';
export const ANON_KEY = env.WXT_SUPABASE_ANON_KEY ?? '';

export function assertLocal(): void {
  const host = new URL(SUPABASE_URL).hostname;
  if (!['127.0.0.1', 'localhost'].includes(host) || !ANON_KEY) {
    throw new Error(`Backend E2E only runs against a local Supabase; .env.e2e points at "${SUPABASE_URL}".`);
  }
}
assertLocal();

/** A unique address per run, so the specs never collide with accounts left from earlier runs. */
export function uniqueEmail(label: string): string {
  const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  return `${label}-${run}@e2e.test`;
}

/** The local part of the address: what the profile trigger stores as the display name. */
export function nameOf(email: string): string {
  return email.split('@')[0] ?? email;
}

/** A Supabase client in Node, like the one in the extension: public anon key, no shared session storage. */
export function apiClient(): SupabaseClient {
  return createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
}

interface MailpitSummary {
  ID: string;
  Subject: string;
  Created: string;
}

/** The newest 6-digit code mailed to this address after `since`, read from the local Mailpit. */
export async function latestCode(email: string, since: number, timeoutMs = 20_000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await fetch(`${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`);
    if (res.ok) {
      const body = (await res.json()) as { messages: MailpitSummary[] };
      const fresh = body.messages
        .filter((m) => new Date(m.Created).getTime() >= since - 2_000)
        .sort((a, b) => new Date(b.Created).getTime() - new Date(a.Created).getTime());
      for (const message of fresh) {
        const full = (await (await fetch(`${MAILPIT_URL}/api/v1/message/${message.ID}`)).json()) as { Text: string };
        const code = /\b(\d{6})\b/.exec(full.Text)?.[1];
        if (code) return code;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(`No 6-digit code arrived for ${email} in Mailpit (${MAILPIT_URL}).`);
}

export interface Account {
  email: string;
  name: string;
  id: string;
  client: SupabaseClient;
}

/** Creates and confirms an account through the public Auth API (sign up, then the emailed code), signed in. */
export async function createAccount(label: string): Promise<Account> {
  const email = uniqueEmail(label);
  const client = apiClient();
  const since = Date.now();
  const signUp = await client.auth.signUp({ email, password: PASSWORD });
  if (signUp.error) throw signUp.error;
  const code = await latestCode(email, since);
  const verified = await client.auth.verifyOtp({ email, token: code, type: 'signup' });
  if (verified.error || !verified.data.user) throw verified.error ?? new Error('verifyOtp returned no user');
  return { email, name: nameOf(email), id: verified.data.user.id, client };
}

/** Calls a database function and fails the test with the server's message when it errors. */
export async function rpcOk<T>(client: SupabaseClient, fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await client.rpc(fn, args);
  if (error) throw new Error(`${fn} failed: ${error.message} (${error.code})`);
  return data as T;
}

/** Chromium with the e2e build of the extension, in a fresh profile. */
export async function launchExtension(): Promise<{ context: BrowserContext; extensionId: string }> {
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: !process.env.HEADED,
    reducedMotion: 'reduce',
    args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`],
  });
  const serviceWorker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  const extensionId = serviceWorker.url().split('/')[2] ?? '';
  return { context, extensionId };
}

export async function openPanel(context: BrowserContext, extensionId: string): Promise<Page> {
  const page = await context.newPage();
  await page.setViewportSize({ width: 420, height: 820 });
  await page.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  return page;
}

/** Skips the intro if it plays, so the sign-in card is ready. */
export async function readyLogin(panel: Page): Promise<void> {
  await expect(panel.getByTestId('login-screen')).toBeVisible();
  const skip = panel.getByTestId('login-skip');
  if (await skip.isVisible().catch(() => false)) await skip.click().catch(() => undefined);
  await expect(panel.getByTestId('login-email')).toBeVisible();
}

/** Email and password sign-in in the panel, ending in the app with the account avatar showing. */
export async function signInInPanel(panel: Page, email: string, password = PASSWORD): Promise<void> {
  await readyLogin(panel);
  await panel.getByTestId('login-email').fill(email);
  await panel.getByTestId('login-password').fill(password);
  await panel.getByTestId('login-submit').click();
  await expect(panel.getByTestId('header-avatar')).toBeVisible({ timeout: 20_000 });
}

/** Opens the account menu (which also fetches workspaces and invites again). */
export async function openAccountMenu(panel: Page): Promise<void> {
  await panel.getByTestId('header-menu-trigger').click();
  await expect(panel.getByTestId('workspace-section')).toBeVisible();
}

export async function closeMenu(panel: Page): Promise<void> {
  await panel.keyboard.press('Escape');
  await expect(panel.getByTestId('workspace-section')).toBeHidden();
}
