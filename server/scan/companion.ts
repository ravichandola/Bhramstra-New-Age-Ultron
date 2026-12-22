import { pdfChecksAvailable } from './pdfCapability.ts';
import crypto from 'node:crypto';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import {
  clampScanBudgets,
  isTerminalScanStatus,
  SCAN_SCHEMA_VERSION,
  type ScanRequest,
  type ScanRun,
} from '../../src/scan/contracts.ts';
import {
  BUILTIN_TARGET_PROFILES,
  createReadonlySeedTargetProfile,
  getDomainProfile,
  getTargetProfile,
  isApprovedOrigin,
  matchApprovedRoute,
  matchTargetProfileForUrl,
} from '../../src/scan/profiles/index.ts';
import {
  isSupportedHttpUrl,
  sanitizeCoverageEvent,
  sanitizeScanDisplayUrl,
  sanitizeScanPath,
  sanitizeScanRun,
} from '../../src/scan/redact.ts';
import { validateScanRequest } from '../../src/scan/validate.ts';
import { runDeepCrawl } from './crawler.ts';
import { PayloadTooLargeError, readJsonBody as readJson, sendJson } from './http.ts';
import { isLocalDevOrigin, MAX_REPLAY_ITEMS, replayOrigin, runReplay, validateReplayRequest, type ReplayResult } from './replay.ts';
import { tooManyItemsMessage } from '../../src/regression/limits.ts';
import { LONG_RECORDINGS_CAPABILITY } from '../../src/regression/longRecordings.ts';
import { AuthStore, LoginOnceManager, profileForOrigin, type LoginLauncher } from './suite/auth.ts';
import { humanLoginLauncher } from './suite/humanBrowser.ts';
import { SuiteRunManager, type SuiteRunner } from './suite/runManager.ts';
import { handleSuiteRoute } from './suite/routes.ts';
import { AllowedOriginStore } from './allowedOrigins.ts';
import { fileBuildId } from './buildId.ts';
import { handleAllowedOriginsRoute } from './allowedOriginsRoutes.ts';
import { createApiRoutes, type ApiRoutesOptions } from './apiRoutes.ts';

export interface CompanionServerOptions {
  host?: string;
  port?: number;
  pairingToken?: string;
  allowedExtensionOrigin?: string;
  extraAllowedOrigins?: string[];
  /** Fingerprint reported in /v1/health. Default: the fingerprint of this companion's own file (tests set it). */
  buildId?: string;
  /** Where addresses allowed from the panel are kept. Default `~/.bhramastra/allowed-origins.json`. */
  allowedOriginsFile?: string;
  allowPublicReadonly?: boolean;
  storageStatePath?: string;
  headless?: boolean;
  deadlineMs?: number;
  /** Where regression runs keep their evidence. Default `~/.bhramastra/runs`. */
  runsDir?: string;
  /** Where saved logins live. Default `~/.bhramastra/auth` (mode 0700, files 0600). */
  authDir?: string;
  /** Replaces the Playwright runner (tests only). */
  suiteRunner?: SuiteRunner;
  /** Replaces the replay runner (tests only). */
  replayRunner?: typeof runReplay;
  /** Replaces the browser launcher for Log in once (tests only). */
  loginLauncher?: LoginLauncher;
  /** Open the Log in once window without a display (tests only). */
  loginHeadless?: boolean;
  /** The Computer runner for the API Workbench (`/v1/api/*`): cookie folder, keyring, DNS. */
  api?: ApiRoutesOptions;
}

export interface CompanionServerHandle {
  port: number;
  baseUrl: string;
  pairingToken: string;
  close: () => Promise<void>;
}

/** A replay long enough to run in the background: the panel polls it instead of holding one request open. */
interface ReplayJob {
  status: 'running' | 'done' | 'failed';
  result?: ReplayResult;
  error?: string;
  abort: AbortController;
  /** When the panel last asked. A job nobody asks about for a while is stopped. */
  lastPolled: number;
}

interface CompanionJob {
  runId: string;
  callerKey: string;
  requestId: string;
  snapshot: ScanRun;
  abortController: AbortController;
  completionPromise: Promise<void>;
}

const MAX_RETAINED_JOBS = 25;
/** A long replay that nobody has asked about for this long is stopped, so a closed panel does not leave the companion busy. */
const REPLAY_ABANDONED_MS = 60_000;
/** How many ids of replays cancelled before they started are remembered, so their late request does not run. */
const MAX_CANCELLED_REPLAY_IDS = 100;
const REPLAY_ID = /^[A-Za-z0-9-]{1,64}$/;
const MAX_BODY_BYTES = 32 * 1024;
const MAX_REPLAY_BODY_BYTES = 24 * 1024 * 1024;
const EXTENSION_ORIGIN = /^chrome-extension:\/\/[a-p]{32}$/;

function isLoopbackHostHeader(hostHeader: string | undefined): boolean {
  if (!hostHeader) return false;
  const hostname = hostHeader.replace(/:\d+$/, '').toLowerCase();
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]';
}

function isPrivateOrMetadataHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower === '0.0.0.0' ||
    lower === '[::1]' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  const m = lower.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

function timingSafeTokenMatches(actual: string, expected: string): boolean {
  const bufA = Buffer.from(actual, 'utf8');
  const bufB = Buffer.from(expected, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export async function startScanCompanionServer(
  options: CompanionServerOptions = {}
): Promise<CompanionServerHandle> {
  const host = options.host ?? '127.0.0.1';
  const requestedPort = options.port ?? 4179;
  const pairingToken =
    options.pairingToken?.trim() ||
    process.env.BHRAMASTRA_COMPANION_TOKEN?.trim() ||
    crypto.randomBytes(32).toString('base64url');
  let pairedExtensionOrigin = options.allowedExtensionOrigin;
  if (pairedExtensionOrigin && !EXTENSION_ORIGIN.test(pairedExtensionOrigin)) {
    throw new Error('The configured extension origin must be chrome-extension://<extension-id>.');
  }
  const startupOrigins = [...(options.extraAllowedOrigins ?? [])];
  const allowedOriginStore = new AllowedOriginStore(options.allowedOriginsFile);
  /** Startup origins plus the ones allowed from the panel. Changed in place, so every check sees the new list. */
  const extraAllowedOrigins = Array.from(new Set([...startupOrigins, ...allowedOriginStore.list()]));
  const allowPublicReadonly = Boolean(options.allowPublicReadonly);
  const configuredAllowedOrigins = (): string[] =>
    Array.from(new Set([...BUILTIN_TARGET_PROFILES.flatMap((t) => t.allowedOrigins), ...extraAllowedOrigins]));

  const buildId = options.buildId ?? fileBuildId(fileURLToPath(import.meta.url));
  let replayActive = false;
  const replayRunner = options.replayRunner ?? runReplay;
  const replayJobs = new Map<string, ReplayJob>();
  // Ids the panel cancelled before its replay request arrived (Cancel pressed while the request was on its way).
  const cancelledReplayIds = new Set<string>();
  // Replays answered in the request itself, so close() can stop them too.
  const inlineReplays = new Set<AbortController>();
  const authStore = new AuthStore(options.authDir);
  const suiteManager = new SuiteRunManager({ runsDir: options.runsDir, runner: options.suiteRunner, authStore });
  // A person signs in here, so the window is real Chrome without the automation switches (see humanBrowser.ts).
  const defaultLauncher: LoginLauncher = humanLoginLauncher();
  const loginOnce = new LoginOnceManager(authStore, options.loginLauncher ?? defaultLauncher, options.loginHeadless ?? false);
  /** One policy for every test run: local development addresses, or an origin listed with BHRAMASTRA_ALLOWED_ORIGIN. */
  const originError = (origin: string): string | null =>
    isLocalDevOrigin(origin) || configuredAllowedOrigins().includes(origin)
      ? null
      : `Origin ${origin} is not a local development address, so it must be allowed explicitly. Launch companion with BHRAMASTRA_ALLOWED_ORIGIN=${origin}.`;
  const apiRoutes = createApiRoutes(options.api);
  const jobs = new Map<string, CompanionJob>();
  /** Something is running that a restart would cut short: a suite, a replay, a scan or an open login window. */
  const isBusy = (): boolean =>
    replayActive || apiRoutes.active || suiteManager.active !== null || loginOnce.active || [...jobs.values()].some((job) => !isTerminalScanStatus(job.snapshot.status));
  const requestDedupeIndex = new Map<string, string>();

  const pruneOldTerminalJobs = () => {
    if (jobs.size <= MAX_RETAINED_JOBS) return;
    for (const [id, job] of jobs.entries()) {
      if (jobs.size <= MAX_RETAINED_JOBS) break;
      if (isTerminalScanStatus(job.snapshot.status)) {
        jobs.delete(id);
        requestDedupeIndex.delete(`${job.callerKey}|${job.requestId}`);
      }
    }
  };

  const server = http.createServer(async (req, res) => {
    if (!isLoopbackHostHeader(req.headers.host)) {
      sendJson(res, 403, { error: 'Forbidden host header' });
      return;
    }

    const originHeader = req.headers.origin;
    const declaredOrigin = req.headers['x-bhramastra-extension-origin'];
    if (declaredOrigin !== undefined &&
        (typeof declaredOrigin !== 'string' ||
          !EXTENSION_ORIGIN.test(declaredOrigin) ||
          (originHeader !== undefined && declaredOrigin !== originHeader) ||
          (originHeader === undefined && declaredOrigin !== pairedExtensionOrigin))) {
      sendJson(res, 403, { error: 'Extension origin is not paired' });
      return;
    }
    if (originHeader !== undefined) {
      const allowed = EXTENSION_ORIGIN.test(originHeader) &&
        (!pairedExtensionOrigin || originHeader === pairedExtensionOrigin);
      if (!allowed) {
        sendJson(res, 403, { error: 'Origin not allowed' });
        return;
      }
      res.setHeader('Access-Control-Allow-Origin', originHeader);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Bhramastra-Extension-Origin, X-Bhramastra-Replay-Async');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const authHeader = req.headers.authorization ?? '';
    const bearerPrefix = 'Bearer ';
    const suppliedToken = authHeader.startsWith(bearerPrefix)
      ? authHeader.slice(bearerPrefix.length).trim()
      : '';
    if (!suppliedToken || !timingSafeTokenMatches(suppliedToken, pairingToken)) {
      sendJson(res, 401, { error: 'Unauthorized companion request' });
      return;
    }
    if (originHeader) pairedExtensionOrigin ??= originHeader;

    const url = new URL(req.url ?? '/', `http://${host}`);
    const pathname = url.pathname;
    const method = (req.method ?? 'GET').toUpperCase();
    const callerKey = originHeader ?? declaredOrigin ?? 'trusted-loopback-caller';

    const isPairing = method === 'POST' && pathname === '/v1/pair';
    if (isPairing && !originHeader) {
      sendJson(res, 403, { error: 'Pairing requires a Chrome extension origin' });
      return;
    }
    if (isPairing || (method === 'GET' && pathname === '/v1/health')) {
      sendJson(res, 200, {
        ok: true,
        protocolVersion: 1,
        status: 'ready',
        // What this companion can run beyond the basics; the panel refuses a replay that needs one it lacks.
        capabilities: ['table-checks', 'closed-shadow', ...((await pdfChecksAvailable()) ? ['pdf-checks'] : []), LONG_RECORDINGS_CAPABILITY, 'pointer-gestures', 'api-workbench'],
        allowedOrigins: configuredAllowedOrigins(),
        allowPublicReadonly,
        // Lets the native host recognise a companion that is older than the file on disk, and not stop one that is working.
        buildId,
        pid: process.pid,
        busy: isBusy(),
      });
      return;
    }

    const replayJobMatch = pathname.match(/^\/v1\/replays\/([A-Za-z0-9-]{1,64})$/);
    if (replayJobMatch && (method === 'GET' || method === 'DELETE')) {
      const job = replayJobs.get(replayJobMatch[1]!);
      if (!job && method === 'DELETE') {
        // Cancel can arrive before the replay it names: remember the id so that replay never starts.
        cancelledReplayIds.add(replayJobMatch[1]!);
        if (cancelledReplayIds.size > MAX_CANCELLED_REPLAY_IDS) cancelledReplayIds.delete(cancelledReplayIds.values().next().value!);
        sendJson(res, 200, { ok: true });
        return;
      }
      if (!job) {
        sendJson(res, 404, { error: 'Replay was interrupted' });
        return;
      }
      if (method === 'DELETE') {
        job.abort.abort();
        sendJson(res, 200, { ok: true });
        return;
      }
      job.lastPolled = Date.now();
      sendJson(res, 200, { status: job.status, ...(job.result ? { result: job.result } : {}), ...(job.error ? { error: job.error } : {}) });
      return;
    }

    if (method === 'POST' && pathname === '/v1/replays') {
      let body: unknown;
      try {
        body = await readJson(req, MAX_REPLAY_BODY_BYTES);
      } catch (error) {
        if (error instanceof PayloadTooLargeError) {
          sendJson(res, 413, { error: `The recording is larger than ${MAX_REPLAY_BODY_BYTES / (1024 * 1024)} MB, which is the most one replay accepts.` });
          return;
        }
        sendJson(res, 400, { error: 'Invalid JSON request body' });
        return;
      }
      const replay = validateReplayRequest(body);
      if (!replay) {
        const b = body as { actions?: unknown; checkpoints?: unknown } | null;
        const count = (Array.isArray(b?.actions) ? b.actions.length : 0) + (Array.isArray(b?.checkpoints) ? b.checkpoints.length : 0);
        sendJson(res, 400, { error: count > MAX_REPLAY_ITEMS ? tooManyItemsMessage('This recording', count) : 'Invalid replay request payload' });
        return;
      }
      const origin = replayOrigin(replay.session);
      if (!origin || !/^https?:/.test(origin)) {
        sendJson(res, 400, { error: 'Replay target must use http or https' });
        return;
      }
      const blocked = originError(origin);
      if (blocked) {
        sendJson(res, 403, { error: blocked });
        return;
      }
      const askedId = req.headers['x-bhramastra-replay-id'];
      const panelId = typeof askedId === 'string' && REPLAY_ID.test(askedId) ? askedId : undefined;
      if (panelId && cancelledReplayIds.has(panelId)) {
        cancelledReplayIds.delete(panelId);
        sendJson(res, 409, { error: 'This replay was cancelled before it started.' });
        return;
      }
      if (replayActive || suiteManager.active) {
        sendJson(res, 409, { error: 'Another replay is already running in companion.' });
        return;
      }
      replayActive = true;
      const runOptions = { headless: options.headless ?? true, storageStatePath: options.storageStatePath };
      // Only a panel that sends the header knows how to poll; any other caller gets the answer in this request.
      // The panel's replays always run as a job, however short: Cancel stops a job by its id. A request the browser
      // abandons is not a reliable signal, because Chrome may keep the connection open after the fetch is aborted.
      // The job takes the panel's own request id when it sends one, so Cancel can name it before the answer arrives.
      if (req.headers['x-bhramastra-replay-async'] === '1') {
        // Answer now with a job id, run in the background, and let the panel poll.
        const jobId = panelId && !replayJobs.has(panelId) ? panelId : crypto.randomUUID();
        const job: ReplayJob = { status: 'running', abort: new AbortController(), lastPolled: Date.now() };
        const watchdog = setInterval(() => { if (job.status === 'running' && Date.now() - job.lastPolled > REPLAY_ABANDONED_MS) job.abort.abort(); }, 10_000);
        watchdog.unref();
        replayJobs.set(jobId, job);
        while (replayJobs.size > MAX_RETAINED_JOBS) {
          const oldest = [...replayJobs.entries()].find(([, j]) => j.status !== 'running');
          if (!oldest) break;
          replayJobs.delete(oldest[0]);
        }
        void replayRunner(replay, { ...runOptions, signal: job.abort.signal })
          .then((result) => { job.status = 'done'; job.result = result; })
          .catch(() => { job.status = 'failed'; job.error = 'Replay runner failed unexpectedly.'; })
          .finally(() => { clearInterval(watchdog); replayActive = false; });
        sendJson(res, 202, { jobId });
        return;
      }
      const abort = new AbortController();
      inlineReplays.add(abort);
      res.on('close', () => { if (!res.writableEnded) abort.abort(); });
      try {
        const result = await replayRunner(replay, { ...runOptions, signal: abort.signal });
        sendJson(res, 200, result);
      } catch {
        sendJson(res, 500, { error: 'Replay runner failed unexpectedly.' });
      } finally {
        inlineReplays.delete(abort);
        replayActive = false;
      }
      return;
    }

    if (pathname.startsWith('/v1/api/')) {
      if (await apiRoutes.handle({ req, res, method, pathname, fromExtension: originHeader !== undefined || declaredOrigin !== undefined })) return;
    }

    if (pathname.startsWith('/v1/allowed-origins')) {
      const handled = await handleAllowedOriginsRoute({
        req,
        res,
        method,
        pathname,
        store: allowedOriginStore,
        startupOrigins,
        fromExtension: originHeader !== undefined || declaredOrigin !== undefined,
        liveOrigins: extraAllowedOrigins,
      });
      if (handled) return;
    }

    if (pathname === '/v1/suites' || pathname.startsWith('/v1/runs/') || pathname.startsWith('/v1/auth/')) {
      if (await handleSuiteRoute({ req, res, method, pathname, manager: suiteManager, originError, replayBusy: () => replayActive, authStore, loginOnce })) return;
    }

    if (method === 'POST' && pathname === '/v1/scans') {
      let body: unknown;
      try {
        body = await readJson(req, MAX_BODY_BYTES);
      } catch {
        sendJson(res, 400, { error: 'Invalid JSON request body' });
        return;
      }

      const validated = validateScanRequest(body);
      if (!validated || validated.mode !== 'deep') {
        sendJson(res, 400, { error: 'Invalid Deep scan request payload' });
        return;
      }

      if (!isSupportedHttpUrl(validated.targetUrl)) {
        sendJson(res, 400, { error: 'Target URL must use http or https' });
        return;
      }

      const dedupeKey = `${callerKey}|${validated.requestId}`;
      const existingRunId = requestDedupeIndex.get(dedupeKey);
      if (existingRunId) {
        const existingJob = jobs.get(existingRunId);
        if (existingJob) {
          sendJson(res, 202, {
            runId: existingJob.runId,
            snapshot: existingJob.snapshot,
          });
          return;
        }
      }

      // If a prior active job is mid-cancellation, wait briefly for its browser shutdown before checking conflict
      for (const activeJob of jobs.values()) {
        if (
          !isTerminalScanStatus(activeJob.snapshot.status) &&
          activeJob.abortController.signal.aborted
        ) {
          await Promise.race([
            activeJob.completionPromise,
            new Promise<void>((r) => setTimeout(r, 2000)),
          ]);
        }
      }

      // Enforce single concurrent active job in companion for initial release
      for (const activeJob of jobs.values()) {
        if (!isTerminalScanStatus(activeJob.snapshot.status)) {
          sendJson(res, 409, {
            error: 'Another Deep scan is already running in companion.',
            activeRunId: activeJob.runId,
          });
          return;
        }
      }

      const parsedUrl = new URL(validated.targetUrl);
      const explicitTarget = getTargetProfile(
        validated.targetProfileId,
        extraAllowedOrigins
      );
      if (validated.targetProfileId && !explicitTarget) {
        sendJson(res, 400, {
          error: `Unknown target profile "${validated.targetProfileId}".`,
        });
        return;
      }

      const matchedProfile =
        explicitTarget ??
        // Only a profile's own addresses pick it. Allowing a site must not put the demo app's route list on it.
        matchTargetProfileForUrl(validated.targetUrl, validated.domainProfileId);

      const canUseReadonlySeed = Boolean(
        !explicitTarget &&
          !matchedProfile &&
          (extraAllowedOrigins.includes(parsedUrl.origin) ||
            (allowPublicReadonly && !isPrivateOrMetadataHostname(parsedUrl.hostname)))
      );

      const targetProfile = canUseReadonlySeed
        ? createReadonlySeedTargetProfile(validated.targetUrl, validated.domainProfileId)
        : matchedProfile;

      if (!targetProfile || !isApprovedOrigin(parsedUrl.origin, targetProfile)) {
        sendJson(res, 403, {
          error:
            explicitTarget
              ? `Origin ${parsedUrl.origin} is not permitted by "${explicitTarget.label}".`
              : `Target origin ${parsedUrl.origin} is not permitted by server policy. Launch companion with BHRAMASTRA_ALLOWED_ORIGIN=${parsedUrl.origin} or BHRAMASTRA_ALLOW_PUBLIC_READONLY=1.`,
        });
        return;
      }

      const seedPath = sanitizeScanPath(parsedUrl.pathname);
      if (!matchApprovedRoute(seedPath, targetProfile)) {
        sendJson(res, 403, {
          error: `Target route ${seedPath} is not in approved route policy.`,
        });
        return;
      }

      const refusedApi = (validated.apiOrigins ?? []).find(
        (origin) => !extraAllowedOrigins.includes(origin) && !(allowPublicReadonly && !isPrivateOrMetadataHostname(new URL(origin).hostname))
      );
      if (refusedApi) {
        sendJson(res, 403, { error: `API address ${refusedApi} is not permitted by server policy. Allow it first.` });
        return;
      }
      // The same login "Log in once" saves for the regression suite.
      const profileName = validated.useSavedLogin ? profileForOrigin(parsedUrl.origin) : null;
      const savedLogin = profileName && authStore.exists(profileName) ? authStore.pathFor(profileName) : undefined;

      const budgets = clampScanBudgets({ ...validated, maxPages: Math.max(validated.maxPages ?? 1, 1 + (validated.extraPaths?.length ?? 0)) });
      const clampedRequest: ScanRequest = {
        ...validated,
        targetProfileId: canUseReadonlySeed ? undefined : targetProfile.id,
        maxPages: budgets.maxPages,
        maxDepth: budgets.maxDepth,
        checkInteractions: canUseReadonlySeed ? false : validated.checkInteractions,
      };
      const domainProfile = getDomainProfile(clampedRequest.domainProfileId);
      const runId = crypto.randomUUID();
      const now = Date.now();
      const abortController = new AbortController();

      const initialSnapshot: ScanRun = sanitizeScanRun({
        schemaVersion: SCAN_SCHEMA_VERSION,
        runId,
        requestId: clampedRequest.requestId,
        windowId: clampedRequest.windowId,
        mode: 'deep',
        sanitizedTarget: sanitizeScanDisplayUrl(clampedRequest.targetUrl),
        origin: parsedUrl.origin,
        domainProfileId: domainProfile.id,
        domainProfileVersion: domainProfile.version,
        targetProfileId: targetProfile.id,
        targetProfileVersion: targetProfile.version,
        status: 'queued',
        sequence: 1,
        startedAt: now,
        updatedAt: now,
        deadlineAt: now + (options.deadlineMs ?? budgets.deadlineMs),
        finishedAt: null,
        progress: {
          attemptedPages: 0,
          maxPages: budgets.maxPages,
          probedLinks: 0,
          maxLinkProbes: 0,
          currentCheck: 'Queued in Playwright companion',
        },
        pages: [],
        coverageEvents: [],
      });

      const completionPromise = runDeepCrawl(clampedRequest, {
        runId,
        extraAllowedOrigins,
        allowReadonlySeedTarget: canUseReadonlySeed,
        storageStatePath: savedLogin ?? options.storageStatePath,
        headless: options.headless ?? true,
        deadlineMs: options.deadlineMs,
        signal: abortController.signal,
        onProgress: (snap) => {
          const current = jobs.get(runId);
          if (!current) return;
          if (isTerminalScanStatus(current.snapshot.status)) return;
          if (snap.sequence <= current.snapshot.sequence) return;
          current.snapshot = snap;
        },
      })
        .then((finalSnap) => {
          const current = jobs.get(runId);
          if (!current) return;
          if (isTerminalScanStatus(current.snapshot.status)) return;
          current.snapshot = sanitizeScanRun({
            ...finalSnap,
            sequence: Math.max(current.snapshot.sequence + 1, finalSnap.sequence),
          });
        })
        .catch(() => {
          const current = jobs.get(runId);
          if (!current || isTerminalScanStatus(current.snapshot.status)) return;
          const failTs = Date.now();
          current.snapshot = sanitizeScanRun({
            ...current.snapshot,
            status: 'failed',
            sequence: current.snapshot.sequence + 1,
            updatedAt: failTs,
            finishedAt: failTs,
            terminalReason: 'execution_error',
            errorMessage: 'Playwright runner failed unexpectedly.',
          });
        });

      const job: CompanionJob = {
        runId,
        callerKey,
        requestId: clampedRequest.requestId,
        snapshot: initialSnapshot,
        abortController,
        completionPromise,
      };
      jobs.set(runId, job);
      requestDedupeIndex.set(dedupeKey, runId);
      pruneOldTerminalJobs();

      sendJson(res, 202, { runId, snapshot: initialSnapshot });
      return;
    }

    const getMatch = pathname.match(/^\/v1\/scans\/([^/]+)$/);
    if (method === 'GET' && getMatch?.[1]) {
      const id = decodeURIComponent(getMatch[1]);
      const job = jobs.get(id);
      if (!job) {
        sendJson(res, 404, { error: 'Scan job not found' });
        return;
      }
      sendJson(res, 200, { snapshot: job.snapshot });
      return;
    }

    const cancelMatch = pathname.match(/^\/v1\/scans\/([^/]+)\/cancel$/);
    if (method === 'POST' && cancelMatch?.[1]) {
      const id = decodeURIComponent(cancelMatch[1]);
      const job = jobs.get(id);
      if (!job) {
        sendJson(res, 404, { error: 'Scan job not found' });
        return;
      }
      if (!isTerminalScanStatus(job.snapshot.status)) {
        job.abortController.abort();
        await Promise.race([
          job.completionPromise,
          new Promise<void>((r) => setTimeout(r, 2500)),
        ]);
        if (!isTerminalScanStatus(job.snapshot.status)) {
          const now = Date.now();
          job.snapshot = sanitizeScanRun({
            ...job.snapshot,
            status: 'cancelled',
            sequence: job.snapshot.sequence + 1,
            updatedAt: now,
            finishedAt: now,
            terminalReason: 'user_cancelled',
            coverageEvents: [
              ...job.snapshot.coverageEvents,
              sanitizeCoverageEvent({
                code: 'user_cancelled',
                message: 'Scan cancelled by user',
                count: 1,
              }),
            ],
          });
        }
      }
      sendJson(res, 200, { snapshot: job.snapshot });
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  });

  async function listenWithFallback(portToTry: number): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      const onError = (err: NodeJS.ErrnoException) => {
        server.removeListener('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        server.removeListener('error', onError);
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(portToTry, host);
    });
  }

  try {
    await listenWithFallback(requestedPort);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'EADDRINUSE' && requestedPort !== 0) {
      await listenWithFallback(0);
    } else {
      throw err;
    }
  }

  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : requestedPort;

  return {
    port,
    baseUrl: `http://${host}:${port}`,
    pairingToken,
    close: async () => {
      // A replay runs in its own process group, so it would outlive the companion if not stopped here.
      for (const job of replayJobs.values()) if (job.status === 'running') job.abort.abort();
      for (const abort of inlineReplays) abort.abort();
      await apiRoutes.close();
      await suiteManager.closeAll();
      await loginOnce.closeAll();
      for (const job of jobs.values()) {
        if (!isTerminalScanStatus(job.snapshot.status)) {
          job.abortController.abort();
        }
      }
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    },
  };
}

const isMainModule =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  fileURLToPath(import.meta.url) === process.argv[1];

if (isMainModule) {
  const argv = process.argv.slice(2);
  let port = Number(process.env.BHRAMASTRA_COMPANION_PORT ?? 4179);
  const envOrigins = (process.env.BHRAMASTRA_ALLOWED_ORIGIN ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const flagOrigins: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--allowed-origin' && argv[i + 1]) {
      flagOrigins.push(argv[i + 1]!.trim());
      i += 1;
    } else if (argv[i] === '--port' && argv[i + 1]) {
      const parsedPort = Number(argv[i + 1]);
      if (Number.isInteger(parsedPort) && parsedPort >= 0 && parsedPort <= 65535) {
        port = parsedPort;
      }
      i += 1;
    }
  }
  const allowPublicReadonly =
    process.env.BHRAMASTRA_ALLOW_PUBLIC_READONLY === '1' ||
    argv.includes('--allow-public-readonly');
  const jsonReady = argv.includes('--json-ready');
  const extOrigin = process.env.BHRAMASTRA_EXTENSION_ORIGIN || undefined;
  const handle = await startScanCompanionServer({
    port,
    extraAllowedOrigins: Array.from(new Set([...envOrigins, ...flagOrigins])),
    allowPublicReadonly,
    allowedExtensionOrigin: extOrigin,
  });
  // A replay's browser runs in its own process group, which Ctrl-C does not reach: stop it before leaving.
  const shutDown = () => {
    setTimeout(() => process.exit(0), 2000).unref();
    void handle.close().finally(() => process.exit(0));
  };
  process.once('SIGINT', shutDown);
  process.once('SIGTERM', shutDown);
  if (jsonReady) {
    console.log(
      JSON.stringify({
        ready: true,
        pid: process.pid,
        port: handle.port,
        baseUrl: handle.baseUrl,
        pairingToken: handle.pairingToken,
      })
    );
  } else {
    console.log(`Bhramastra scan companion listening on ${handle.baseUrl}`);
    if (!process.env.BHRAMASTRA_COMPANION_TOKEN?.trim()) {
      console.log(`Pairing token for this session: ${handle.pairingToken}`);
    }
  }
}
