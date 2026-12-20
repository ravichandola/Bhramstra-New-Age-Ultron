import { create } from 'zustand';

export type ConfirmTone = 'danger' | 'warning';

export interface ConfirmOptions {
  title: string;
  description: string;
  /** Bulleted "what will be removed" lines. */
  details?: string[];
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: ConfirmTone;
  /** User must type this exact word before the confirm button unlocks (used for "delete everything"). */
  requireText?: string;
  /**
   * The small line under the details. By default only a 'danger' confirm says "This cannot be undone"; a 'warning'
   * confirm shows no line. Pass your own text to replace it, or `false` to hide it.
   */
  note?: string | false;
}

interface ConfirmRequest extends ConfirmOptions {
  id: number;
  resolve: (confirmed: boolean) => void;
}

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface Toast {
  id: number;
  message: string;
  tone: 'success' | 'info' | 'warning' | 'error';
  /** One follow-up the person can take right from the toast, e.g. "Review". */
  action?: ToastAction;
}

interface FeedbackState {
  request: ConfirmRequest | null;
  toasts: Toast[];
  dismissToast: (id: number) => void;
}

let nextId = 1;

export const useFeedbackStore = create<FeedbackState>((set) => ({
  request: null,
  toasts: [],
  dismissToast: (id) => {
    clearToastTimer(id);
    set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) }));
  },
}));

/** The most toasts shown at once; errors are never pushed out by a newer message. */
const MAX_TOASTS = 3;

interface ToastTimer {
  remaining: number;
  startedAt: number | null;
  handle: ReturnType<typeof setTimeout> | null;
}
const timers = new Map<number, ToastTimer>();

function clearToastTimer(id: number): void {
  const timer = timers.get(id);
  if (timer?.handle) clearTimeout(timer.handle);
  timers.delete(id);
}

function startToastTimer(id: number, timer: ToastTimer): void {
  timer.startedAt = Date.now();
  timer.handle = setTimeout(() => useFeedbackStore.getState().dismissToast(id), timer.remaining);
  timers.set(id, timer);
}

/** Stop a toast's countdown while it is hovered or focused (WCAG 2.2.1), keeping the time it has left. */
export function pauseToast(id: number): void {
  const timer = timers.get(id);
  if (!timer || timer.startedAt === null) return;
  if (timer.handle) clearTimeout(timer.handle);
  timer.remaining = Math.max(0, timer.remaining - (Date.now() - timer.startedAt));
  timer.startedAt = null;
  timer.handle = null;
}

/** Continue the countdown from where it stopped. */
export function resumeToast(id: number): void {
  const timer = timers.get(id);
  if (!timer || timer.startedAt !== null) return;
  startToastTimer(id, timer);
}

/**
 * Which toasts to keep when `incoming` arrives, or null when it must not be shown. The oldest non-error goes first;
 * an error only makes room for an error; when three errors are unread, a non-error message is dropped.
 */
function makeRoom(current: Toast[], incoming: Toast['tone']): Toast[] | null {
  let kept = current;
  while (kept.length >= MAX_TOASTS) {
    let drop = kept.findIndex((t) => t.tone !== 'error');
    if (drop === -1) {
      if (incoming !== 'error') return null;
      drop = 0;
    }
    kept = kept.filter((_, index) => index !== drop);
  }
  return kept;
}

/**
 * Ask before anything destructive. Resolves true only when the user explicitly
 * confirms in the animated dialog, never from a stray click or Escape.
 */
export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    useFeedbackStore.getState().request?.resolve(false);
    useFeedbackStore.setState({ request: { ...options, id: nextId++, resolve } });
  });
}

/** How long a toast stays: problems and toasts with a button need more time to be read and used. */
export const toastDuration = (tone: Toast['tone'], hasAction: boolean): number =>
  tone === 'error' ? 10000 : tone === 'warning' || hasAction ? 7000 : 3600;

/**
 * One place for every message that is not a dialog: saved, deleted, failed, or "what to do next". It sits above the
 * bottom bar whatever the scroll position, so it is never hidden at the top of a long page.
 */
export function notify(message: string, tone: Toast['tone'] = 'success', action?: ToastAction): void {
  const id = nextId++;
  const kept = makeRoom(useFeedbackStore.getState().toasts, tone);
  if (!kept) return;
  for (const old of useFeedbackStore.getState().toasts) if (!kept.includes(old)) clearToastTimer(old.id);
  useFeedbackStore.setState({ toasts: [...kept, { id, message, tone, ...(action ? { action } : {}) }] });
  startToastTimer(id, { remaining: toastDuration(tone, Boolean(action)), startedAt: null, handle: null });
}

/** Convenience wrapper: confirm, run the deletion, then toast the result. */
export async function confirmAndDelete(
  options: ConfirmOptions,
  action: () => Promise<void> | void,
  successMessage: string
): Promise<boolean> {
  if (!(await confirmAction({ tone: 'danger', confirmLabel: 'Delete', ...options }))) return false;
  await action();
  notify(successMessage);
  return true;
}
