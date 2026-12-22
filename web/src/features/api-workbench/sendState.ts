import type { ExecutionEvent, ExecutionResult } from '@bhramastra/api-contracts';
import type { WorkbenchRefusal, WorkbenchSendUpdate } from '../../application/ports';

export type ResponseTiming = Extract<ExecutionEvent, { type: 'timing' }>['data'];
export type ResponseTimings = Partial<Record<ResponseTiming['phase'], ResponseTiming>>;
export type RedirectHop = Extract<ExecutionEvent, { type: 'redirect' }>['data'];

export interface SendState {
  phase: 'idle' | 'connecting' | 'approval' | 'sending' | 'done' | 'refused' | 'interrupted' | 'unavailable' | 'incompatible' | 'invalid';
  /** The destination origin the person is asked to approve. */
  origin?: string;
  reason?: WorkbenchRefusal;
  warnings: string[];
  /** The server rejected the OAuth 2.0 token, so the extension got a new one and sent the request again. */
  tokenRenewed?: boolean;
  status?: number;
  headers: [string, string][];
  redirects: RedirectHop[];
  body: string;
  timings: ResponseTimings;
  result?: ExecutionResult;
}

export const IDLE: SendState = { phase: 'idle', warnings: [], headers: [], redirects: [], body: '', timings: {} };
export const CONNECTING: SendState = { ...IDLE, phase: 'connecting' };

/** Folds one update from the extension into what the screen shows. */
export function nextSendState(state: SendState, update: WorkbenchSendUpdate): SendState {
  switch (update.kind) {
    case 'approval_required': return { ...state, phase: 'approval', origin: update.origin };
    case 'approved': return { ...state, phase: 'sending' };
    case 'refused': return { ...state, phase: 'refused', reason: update.reason };
    case 'interrupted':
    case 'unavailable':
    case 'incompatible':
      return { ...state, phase: update.kind };
    case 'invalid_request': return { ...state, phase: 'invalid' };
    case 'event': {
      const { event } = update;
      switch (event.type) {
        case 'accepted': return { ...state, phase: 'sending' };
        case 'warning':
          return event.data.code === 'missing_variable'
            ? { ...state, warnings: [...state.warnings, event.data.name] }
            : { ...state, tokenRenewed: true };
        case 'redirect': return { ...state, redirects: [...state.redirects, event.data] };
        case 'headers': return { ...state, status: event.data.status, headers: event.data.headers };
        case 'preview_chunk': return { ...state, body: state.body + event.data.text };
        case 'timing': return { ...state, timings: { ...state.timings, [event.data.phase]: event.data } };
        case 'completed':
        case 'error':
          return { ...state, phase: 'done', result: event.data };
        default: return state;
      }
    }
  }
}

export const isBusy = (state: SendState) =>
  state.phase === 'connecting' || state.phase === 'approval' || state.phase === 'sending';
