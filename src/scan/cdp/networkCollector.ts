import { trySend, type CdpTransport } from './transport';

/** Only these response headers are retained; values are never shown in reports. */
const KEPT_HEADERS = [
  'content-encoding',
  'cache-control',
  'expires',
  'etag',
  'strict-transport-security',
  'content-security-policy',
  'x-content-type-options',
  'x-frame-options',
] as const;

export interface ObservedResponse {
  url: string;
  status: number;
  /** CDP resource type, e.g. Document, Script, Stylesheet, Image, XHR. */
  type: string;
  mimeType: string;
  /** Bytes over the wire including headers; undefined if the response never finished. */
  encodedBytes?: number;
  durationMs?: number;
  fromCache: boolean;
  /** Lower-cased names of KEPT_HEADERS mapped to their (truncated) values. */
  headers: Record<string, string>;
}

export interface NetworkObservations {
  responses: ObservedResponse[];
  /** The final main-frame document response, when one was seen. */
  mainDocument?: ObservedResponse;
  /** True if more than MAX_RESPONSES responses arrived and extras were dropped. */
  truncated: boolean;
}

export interface NetworkCollector {
  readonly supported: boolean;
  collect: () => NetworkObservations;
  /** Forgets responses seen so far; call before navigating a reused tab to the next page. */
  reset: () => void;
  /** Stops listening; call when the transport outlives the collector. */
  stop: () => void;
}

const MAX_RESPONSES = 500;

interface ResponseParams {
  requestId?: string;
  type?: string;
  frameId?: string;
  response?: {
    url?: string;
    status?: number;
    mimeType?: string;
    headers?: Record<string, string>;
    fromDiskCache?: boolean;
    fromServiceWorker?: boolean;
  };
}

function pickHeaders(raw: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw) return out;
  for (const [name, value] of Object.entries(raw)) {
    const lower = name.toLowerCase();
    if ((KEPT_HEADERS as readonly string[]).includes(lower)) {
      out[lower] = String(value).slice(0, 512);
    }
  }
  return out;
}

/** Passively records responses (sizes, timing, a few headers). Never intercepts or alters traffic. */
export async function startNetworkCollector(transport: CdpTransport): Promise<NetworkCollector> {
  const byRequest = new Map<string, ObservedResponse & { frameId?: string; startedAt?: number }>();
  const startTimes = new Map<string, number>();
  let mainFrameId: string | undefined;
  let truncated = false;

  const onFrameNavigated = (params: unknown) => {
    const frame = (params as { frame?: { id?: string; parentId?: string } } | null)?.frame;
    if (frame?.id && !frame.parentId) mainFrameId = frame.id;
  };
  const onRequestWillBeSent = (params: unknown) => {
    const p = params as { requestId?: string; timestamp?: number } | null;
    if (p?.requestId && typeof p.timestamp === 'number' && !startTimes.has(p.requestId)) {
      startTimes.set(p.requestId, p.timestamp);
    }
  };
  const onResponseReceived = (params: unknown) => {
    const p = params as ResponseParams | null;
    const r = p?.response;
    if (!p?.requestId || !r?.url) return;
    if (!byRequest.has(p.requestId) && byRequest.size >= MAX_RESPONSES) {
      truncated = true;
      return;
    }
    byRequest.set(p.requestId, {
      url: r.url,
      status: r.status ?? 0,
      type: p.type ?? 'Other',
      mimeType: r.mimeType ?? '',
      fromCache: r.fromDiskCache === true || r.fromServiceWorker === true,
      headers: pickHeaders(r.headers),
      frameId: p.frameId,
    });
  };
  const onLoadingFinished = (params: unknown) => {
    const p = params as { requestId?: string; timestamp?: number; encodedDataLength?: number } | null;
    const entry = p?.requestId ? byRequest.get(p.requestId) : undefined;
    if (!p || !entry) return;
    if (typeof p.encodedDataLength === 'number') entry.encodedBytes = p.encodedDataLength;
    const start = p.requestId ? startTimes.get(p.requestId) : undefined;
    if (start !== undefined && typeof p.timestamp === 'number') {
      entry.durationMs = Math.max(0, Math.round((p.timestamp - start) * 1000));
    }
  };
  const handlers: Array<[string, (params: unknown) => void]> = [
    ['Page.frameNavigated', onFrameNavigated],
    ['Network.requestWillBeSent', onRequestWillBeSent],
    ['Network.responseReceived', onResponseReceived],
    ['Network.loadingFinished', onLoadingFinished],
  ];
  for (const [event, handler] of handlers) transport.on(event, handler);

  const supported = await trySend(transport, 'Network.enable');
  await trySend(transport, 'Page.enable');

  return {
    supported,
    reset: () => {
      byRequest.clear();
      startTimes.clear();
      truncated = false;
    },
    stop: () => {
      for (const [event, handler] of handlers) transport.off(event, handler);
    },
    collect: () => {
      const all = [...byRequest.values()];
      const docs = all.filter((r) => r.type === 'Document' && (!mainFrameId || r.frameId === mainFrameId));
      const strip = ({ frameId: _f, startedAt: _s, ...rest }: (typeof all)[number]): ObservedResponse => rest;
      const responses = all.map(strip);
      const main = docs[docs.length - 1];
      return { responses, mainDocument: main ? strip(main) : undefined, truncated };
    },
  };
}
