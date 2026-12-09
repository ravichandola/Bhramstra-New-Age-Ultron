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
  dismissToast: (id) => set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) })),
}));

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
  useFeedbackStore.setState((state) => ({ toasts: [...state.toasts.slice(-2), { id, message, tone, ...(action ? { action } : {}) }] }));
  setTimeout(() => useFeedbackStore.getState().dismissToast(id), toastDuration(tone, Boolean(action)));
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
