import crypto from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, statSync, writeFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { PROFILE_RE } from '../../../src/regression/auth.ts';

export { PROFILE_RE, profileForOrigin } from '../../../src/regression/auth.ts';
export const defaultAuthDir = () => join(homedir(), '.bhramastra', 'auth');

/**
 * Where saved logins live: `~/.bhramastra/auth/<profile>.json`, folder mode 0700, files 0600. Never inside the
 * extension's storage, a run folder, a report or a bundle.
 */
export class AuthStore {
  constructor(readonly dir: string = defaultAuthDir()) {}

  pathFor(profile: string): string {
    if (!PROFILE_RE.test(profile)) throw new Error('Invalid auth profile name.');
    return join(this.dir, `${profile}.json`);
  }

  ensureDir(): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    try {
      chmodSync(this.dir, 0o700);
    } catch {
      // Best effort on file systems without modes.
    }
  }

  exists(profile: string): boolean {
    return existsSync(this.pathFor(profile));
  }

  info(profile: string): { exists: boolean; savedAt?: number } {
    const file = this.pathFor(profile);
    if (!existsSync(file)) return { exists: false };
    return { exists: true, savedAt: statSync(file).mtimeMs };
  }

  /** Write a login state with mode 0600 (also when the file already existed with looser rights). */
  save(profile: string, state: unknown): void {
    this.ensureDir();
    const file = this.pathFor(profile);
    writeFileSync(file, JSON.stringify(state), { mode: 0o600 });
    chmodSync(file, 0o600);
  }

  remove(profile: string): void {
    rmSync(this.pathFor(profile), { force: true });
  }
}

/** Replace every secret value in a text, so an error message can never carry a typed password out. */
export function redactSecrets(text: string, secrets: readonly (string | undefined)[]): string {
  let out = text;
  for (const secret of secrets) {
    if (secret && secret.length >= 3) out = out.split(secret).join('***');
  }
  return out;
}

// ---- Log in once -----------------------------------------------------------------------------------------

export interface LoginContextLike {
  storageState(): Promise<unknown>;
  newPage(): Promise<{ goto(url: string): Promise<unknown> }>;
  close(): Promise<void>;
  on(event: 'close', handler: () => void): void;
}
export interface LoginBrowserLike {
  newContext(): Promise<LoginContextLike>;
  close(): Promise<void>;
}
export type LoginLauncher = (opts: { headless: boolean; /** Auth profile name; names the kept browser profile. */ profile?: string }) => Promise<LoginBrowserLike>;

interface LoginSession {
  id: string;
  profile: string;
  context: LoginContextLike;
  browser: LoginBrowserLike;
  /** Latest state seen while the window was open, saved if the person closes the window instead of pressing Done. */
  lastState?: unknown;
  timer: NodeJS.Timeout;
  saved: boolean;
}

const LOGIN_TIMEOUT_MS = 10 * 60_000;

/** Opens a headed window so a person can sign in (codes and two-step verification included), then saves the state. */
export class LoginOnceManager {
  private readonly sessions = new Map<string, LoginSession>();

  constructor(
    private readonly store: AuthStore,
    private readonly launch: LoginLauncher,
    private readonly headless = false
  ) {}

  get active(): boolean {
    return this.sessions.size > 0;
  }

  async start(profile: string, url: string): Promise<string> {
    if (this.sessions.size > 0) throw new Error('A login window is already open.');
    const browser = await this.launch({ headless: this.headless, profile });
    const context = await browser.newContext();
    const id = crypto.randomUUID();
    const session: LoginSession = {
      id,
      profile,
      context,
      browser,
      saved: false,
      timer: setInterval(() => {
        void context.storageState().then((state) => { session.lastState = state; }).catch(() => {});
      }, 1500),
    };
    session.timer.unref?.();
    this.sessions.set(id, session);
    const page = await context.newPage();
    context.on('close', () => void this.finish(id).catch(() => {}));
    setTimeout(() => void this.cancel(id), LOGIN_TIMEOUT_MS).unref?.();
    await page.goto(url).catch(() => {});
    return id;
  }

  /** Save the state of the open window and close it. Resolves false when there is no such window. */
  async finish(id: string): Promise<boolean> {
    const session = this.sessions.get(id);
    if (!session) return false;
    this.sessions.delete(id);
    clearInterval(session.timer);
    try {
      const state = await session.context.storageState().catch(() => session.lastState);
      if (state) {
        this.store.save(session.profile, state);
        session.saved = true;
      }
    } finally {
      await session.browser.close().catch(() => {});
    }
    return session.saved;
  }

  async cancel(id: string): Promise<void> {
    const session = this.sessions.get(id);
    if (!session) return;
    this.sessions.delete(id);
    clearInterval(session.timer);
    await session.browser.close().catch(() => {});
  }

  async closeAll(): Promise<void> {
    for (const id of [...this.sessions.keys()]) await this.cancel(id);
  }
}
