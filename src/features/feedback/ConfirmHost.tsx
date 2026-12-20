import { AlertTriangle, CheckCircle2, Info, Trash2, X, XCircle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Toast } from '../../shared/confirm';
import { pauseToast, resumeToast, toastDuration, useFeedbackStore } from '../../shared/confirm';

const EXIT_MS = 170;

/** Mount once. Renders the animated confirm dialog and the result toasts. */
export function ConfirmHost() {
  const request = useFeedbackStore((state) => state.request);
  const toasts = useFeedbackStore((state) => state.toasts);
  const dismissToast = useFeedbackStore((state) => state.dismissToast);
  const [closing, setClosing] = useState(false);
  const [typed, setTyped] = useState('');
  const cardRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<Element | null>(null);

  useEffect(() => {
    if (!request) return;
    setClosing(false);
    setTyped('');
    returnFocus.current = document.activeElement;
    // Safe default: focus lands on Cancel, never on the destructive button.
    cancelRef.current?.focus();
    return () => {
      if (returnFocus.current instanceof HTMLElement) returnFocus.current.focus();
    };
  }, [request?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const finish = (confirmed: boolean) => {
    if (!request || closing) return;
    setClosing(true);
    window.setTimeout(() => {
      request.resolve(confirmed);
      useFeedbackStore.setState((state) => (state.request?.id === request.id ? { request: null } : state));
    }, EXIT_MS);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      finish(false);
      return;
    }
    if (event.key !== 'Tab' || !cardRef.current) return;
    const focusable = Array.from(
      cardRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled])')
    );
    if (focusable.length === 0) return;
    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const danger = (request?.tone ?? 'danger') === 'danger';
  const note =
    request?.note === undefined
      ? danger
        ? 'This cannot be undone. Export anything you want to keep first.'
        : ''
      : request.note;
  const locked = Boolean(request?.requireText) && typed.trim().toLowerCase() !== request?.requireText?.toLowerCase();

  return (
    <>
      {request && (
        <div
          data-testid="confirm-backdrop"
          data-closing={closing}
          className="dialog-backdrop fixed inset-0 z-[100] flex items-end justify-center bg-scrim p-4 sm:items-center"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) finish(false);
          }}
          onKeyDown={onKeyDown}
        >
          <div
            ref={cardRef}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirm-title"
            aria-describedby="confirm-description"
            data-testid="confirm-dialog"
            data-closing={closing}
            className="dialog-card surface relative w-full max-w-[360px] overflow-hidden p-5 shadow-2xl"
          >
            <span
              aria-hidden="true"
              className={`absolute inset-x-0 top-0 h-1 ${danger ? 'bg-danger' : 'bg-warning'}`}
            />
            <button
              type="button"
              aria-label="Close"
              onClick={() => finish(false)}
              className="btn-ghost absolute right-2.5 top-3 inline-flex h-8 w-8 items-center justify-center rounded-full text-muted hover:bg-bg hover:text-text"
            >
              <X size={16} aria-hidden="true" />
            </button>

            <div
              className={`dialog-icon mb-3 flex h-11 w-11 items-center justify-center rounded-full ${
                danger ? 'bg-danger/15 text-danger' : 'bg-warning/15 text-warning'
              }`}
            >
              {danger ? <Trash2 size={20} aria-hidden="true" /> : <AlertTriangle size={20} aria-hidden="true" />}
            </div>

            <h2 id="confirm-title" className="m-0 text-[17px] font-bold tracking-tight text-text">
              {request.title}
            </h2>
            <p id="confirm-description" className="m-0 mt-1.5 text-[13px] leading-relaxed text-muted">
              {request.description}
            </p>

            {request.details && request.details.length > 0 && (
              <ul className="m-0 mt-3 flex list-none flex-col gap-1 rounded-[var(--radius-btn)] border border-line bg-bg p-3 text-[12.5px] text-text">
                {request.details.map((line) => (
                  <li key={line} className="flex gap-2">
                    <span aria-hidden="true" className={danger ? 'text-danger' : 'text-warning'}>•</span>
                    <span>{line}</span>
                  </li>
                ))}
              </ul>
            )}

            {note && <p className="m-0 mt-3 text-[11.5px] text-muted">{note}</p>}

            {request.requireText && (
              <label className="mt-3 flex flex-col gap-1.5 text-[12.5px] text-muted">
                <span>
                  Type <strong className="font-mono text-text">{request.requireText}</strong> to confirm
                </span>
                <input
                  data-testid="confirm-input"
                  value={typed}
                  onChange={(event) => setTyped(event.target.value)}
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  className="min-h-[44px] rounded-[var(--radius-btn)] border border-line bg-bg px-3 font-mono text-[13px] text-text focus:border-danger"
                />
              </label>
            )}

            <div className="mt-4 grid grid-cols-2 gap-2.5">
              <button
                ref={cancelRef}
                type="button"
                data-testid="confirm-cancel"
                onClick={() => finish(false)}
                className="btn-ghost min-h-[46px] rounded-[var(--radius-btn)] border border-line bg-bg px-3 text-[13px] font-semibold text-text hover:border-accent"
              >
                {request.cancelLabel ?? 'Keep it'}
              </button>
              <button
                type="button"
                data-testid="confirm-accept"
                disabled={locked}
                onClick={() => finish(true)}
                className={`btn-ghost min-h-[46px] rounded-[var(--radius-btn)] px-3 text-[13px] font-bold transition-opacity disabled:cursor-not-allowed disabled:opacity-40 ${
                  danger ? 'bg-danger text-bg hover:brightness-110' : 'bg-warning text-bg hover:brightness-110'
                }`}
              >
                {request.confirmLabel ?? 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Always mounted, so screen readers already watch it when the first message arrives. */}
      <div
        aria-live="polite"
        aria-relevant="additions"
        data-testid="toast-region"
        className="pointer-events-none fixed inset-x-0 bottom-[76px] z-[110] flex flex-col items-center gap-2 px-4"
      >
        {toasts.map((toast) => (
          <ToastItem key={toast.id} toast={toast} dismiss={dismissToast} />
        ))}
      </div>
    </>
  );
}

function ToastItem({ toast, dismiss }: { toast: Toast; dismiss: (id: number) => void }) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const paused = hovered || focused;
  // Pause while either is true; resume only when both have ended.
  useEffect(() => {
    if (paused) pauseToast(toast.id);
    else resumeToast(toast.id);
  }, [paused, toast.id]);
  const Icon = toast.tone === 'error' ? XCircle : toast.tone === 'warning' ? AlertTriangle : toast.tone === 'info' ? Info : CheckCircle2;
  const color = toast.tone === 'error' ? 'text-danger' : toast.tone === 'warning' ? 'text-warning' : toast.tone === 'info' ? 'text-accent-text' : 'text-success';
  const bar = toast.tone === 'error' ? 'bg-danger/70' : toast.tone === 'warning' ? 'bg-warning/70' : toast.tone === 'info' ? 'bg-accent/70' : 'bg-success/70';
  return (
    <div
      role={toast.tone === 'error' ? 'alert' : 'status'}
      data-testid="toast"
      data-tone={toast.tone}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false);
      }}
      className="toast surface pointer-events-auto relative flex max-w-full items-center gap-2 overflow-hidden px-3.5 py-2.5 text-[13px] font-medium text-text"
    >
      <Icon size={16} className={`shrink-0 ${color}`} aria-hidden="true" />
      <span className="min-w-0">{toast.message}</span>
      {toast.action && (
        <button
          type="button"
          data-testid="toast-action"
          onClick={() => {
            toast.action?.onClick();
            dismiss(toast.id);
          }}
          className="shrink-0 rounded-md px-1.5 py-0.5 text-[12.5px] font-bold text-accent-text underline underline-offset-2 hover:text-text"
        >
          {toast.action.label}
        </button>
      )}
      <button
        type="button"
        aria-label="Dismiss"
        onClick={() => dismiss(toast.id)}
        className="-my-1.5 -mr-2 ml-0.5 grid size-8 shrink-0 place-items-center rounded-md text-muted hover:text-text"
      >
        <X size={13} aria-hidden="true" />
      </button>
      <span
        aria-hidden="true"
        className={`toast-bar absolute inset-x-0 bottom-0 h-0.5 ${bar}`}
        style={{ animationDuration: `${toastDuration(toast.tone, Boolean(toast.action))}ms`, animationPlayState: paused ? 'paused' : 'running' }}
      />
    </div>
  );
}
