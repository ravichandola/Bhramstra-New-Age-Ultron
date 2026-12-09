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

export interface Toast {
  id: number;
  message: string;
  tone: 'success' | 'info';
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

/** Short confirmation toast shown after something was deleted or saved. */
export function notify(message: string, tone: Toast['tone'] = 'success'): void {
  const id = nextId++;
  useFeedbackStore.setState((state) => ({ toasts: [...state.toasts.slice(-2), { id, message, tone }] }));
  setTimeout(() => useFeedbackStore.getState().dismissToast(id), 3600);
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
