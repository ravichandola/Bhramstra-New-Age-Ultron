import { Button } from '@bhramastra/ui';
import { CircleAlert, CircleCheck, LogOut, Trash2, type LucideIcon } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export interface ConfirmOptions {
  title: string;
  text?: string;
  /** The button that does it. Name the action, not "OK". */
  confirm: string;
  /** `danger` for what removes or stops something; `signout` for leaving. */
  kind?: 'danger' | 'signout' | 'default';
}

export type ToastTone = 'success' | 'error';

interface Feedback {
  /** Asks first. Resolves true only when the person presses the action button. */
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  /** A short message in the corner that leaves on its own. */
  toast: (text: string, tone?: ToastTone) => void;
}

const FeedbackContext = createContext<Feedback | null>(null);

export function useFeedback(): Feedback {
  const value = useContext(FeedbackContext);
  if (!value) throw new Error('FeedbackProvider is missing.');
  return value;
}

const KIND: Record<NonNullable<ConfirmOptions['kind']>, LucideIcon> = { danger: Trash2, signout: LogOut, default: CircleAlert };
const TOAST_MS = 4000;

interface Question extends ConfirmOptions {
  resolve: (yes: boolean) => void;
}

function ConfirmDialog({ question, onAnswer }: { question: Question; onAnswer: (yes: boolean) => void }) {
  const panel = useRef<HTMLDivElement>(null);
  const Icon = KIND[question.kind ?? 'default'];

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    // Cancel gets the focus, so a stray Enter never deletes anything.
    panel.current?.querySelector('button')?.focus();
    return () => before?.focus();
  }, []);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') return onAnswer(false);
    if (e.key !== 'Tab') return;
    const buttons = [...(panel.current?.querySelectorAll('button') ?? [])];
    const next = (buttons.indexOf(document.activeElement as HTMLButtonElement) + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length;
    e.preventDefault();
    buttons[next]?.focus();
  };

  return (
    <div className="dialog-backdrop" onKeyDown={onKeyDown} onMouseDown={(e) => e.target === e.currentTarget && onAnswer(false)}>
      <div
        ref={panel}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby={question.text ? 'confirm-text' : undefined}
        className="dialog-panel"
      >
        <span className="dialog-icon" data-kind={question.kind ?? 'default'}><Icon size={20} aria-hidden="true" /></span>
        <h2 id="confirm-title" className="m-0 text-[18px] font-bold text-text">{question.title}</h2>
        {question.text && <p id="confirm-text" className="m-0 text-[13.5px] leading-relaxed text-muted">{question.text}</p>}
        <div className="mt-2 flex w-full justify-end gap-2">
          <Button onClick={() => onAnswer(false)}>Cancel</Button>
          <Button variant={question.kind === 'danger' ? 'danger' : 'primary'} onClick={() => onAnswer(true)}>{question.confirm}</Button>
        </div>
      </div>
    </div>
  );
}

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [question, setQuestion] = useState<Question | null>(null);
  const [toasts, setToasts] = useState<{ id: number; text: string; tone: ToastTone }[]>([]);
  const next = useRef(0);

  const confirm = useCallback(
    (options: ConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        setQuestion((open) => {
          open?.resolve(false);
          return { ...options, resolve };
        });
      }),
    [],
  );
  const toast = useCallback((text: string, tone: ToastTone = 'success') => {
    const id = ++next.current;
    setToasts((all) => [...all, { id, text, tone }]);
    setTimeout(() => setToasts((all) => all.filter((t) => t.id !== id)), TOAST_MS);
  }, []);
  const [value] = useState(() => ({ confirm, toast }));

  return (
    <FeedbackContext.Provider value={value}>
      {children}
      {createPortal(
        <>
          {question && (
            <ConfirmDialog
              question={question}
              onAnswer={(yes) => {
                setQuestion(null);
                question.resolve(yes);
              }}
            />
          )}
          <div className="toast-stack" aria-live="polite">
            {toasts.map((t) => {
              const Icon = t.tone === 'error' ? CircleAlert : CircleCheck;
              return (
                <div key={t.id} className="toast" data-tone={t.tone}>
                  <Icon size={17} aria-hidden="true" />
                  <span>{t.text}</span>
                </div>
              );
            })}
          </div>
        </>,
        document.body,
      )}
    </FeedbackContext.Provider>
  );
}
