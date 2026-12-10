import { CircleAlert, CircleCheck, Info, type LucideIcon } from 'lucide-react';
import type { HTMLAttributes } from 'react';
import { cx } from './cx';

export type NoteTone = 'info' | 'error' | 'success';

const TONE: Record<NoteTone, { className: string; icon: LucideIcon }> = {
  info: { className: 'text-muted', icon: Info },
  error: { className: 'text-danger', icon: CircleAlert },
  success: { className: 'text-success', icon: CircleCheck },
};

export interface NoteProps extends HTMLAttributes<HTMLParagraphElement> {
  tone?: NoteTone;
  /** Show the tone's icon before the text. */
  icon?: boolean;
  /**
   * Read changes out to screen readers: `polite` sets role="status", `assertive` sets role="alert".
   * Use it for a note whose text changes after an action (saved, failed).
   */
  live?: 'polite' | 'assertive';
}

/** One line of help, an error or a confirmation, under a form or at the top of a card. */
export function Note({ tone = 'info', icon = false, live, className, children, ...rest }: NoteProps) {
  const Icon = TONE[tone].icon;
  const role = live === 'assertive' ? 'alert' : live === 'polite' ? 'status' : undefined;
  return (
    <p role={role} data-tone={tone} className={cx('m-0 text-[13px] leading-normal', icon && 'flex items-start gap-1.5', TONE[tone].className, className)} {...rest}>
      {icon && <Icon size={15} aria-hidden="true" className="mt-0.5 shrink-0" />}
      {icon ? <span className="min-w-0">{children}</span> : children}
    </p>
  );
}
