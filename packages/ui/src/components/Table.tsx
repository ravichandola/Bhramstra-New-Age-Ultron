import type { HTMLAttributes, ReactNode, TableHTMLAttributes, TdHTMLAttributes, ThHTMLAttributes } from 'react';
import { cx } from './cx';

export interface TableWrapProps extends HTMLAttributes<HTMLDivElement> {
  /**
   * Name of the scroll area. When given, the wrapper is a focusable named region, so keyboard users can
   * scroll a table that is wider than the screen.
   */
  label?: string;
}

/** The card around a table. Scrolls sideways when the table is wider than the page. */
export function TableWrap({ label, className, ...rest }: TableWrapProps) {
  return (
    <div
      role={label ? 'region' : undefined}
      aria-label={label}
      tabIndex={label ? 0 : undefined}
      className={cx(
        'theme-surface overflow-x-auto rounded-[var(--radius-card)] border border-line bg-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
        className,
      )}
      {...rest}
    />
  );
}

export function Table({ className, ...rest }: TableHTMLAttributes<HTMLTableElement>) {
  return <table className={cx('w-full border-separate border-spacing-0 text-[13.5px] text-text', className)} {...rest} />;
}

export function THead({ className, ...rest }: HTMLAttributes<HTMLTableSectionElement>) {
  return <thead className={className} {...rest} />;
}

/** The last row has no bottom border, so it does not double up with the wrapper's. */
export function TBody({ className, ...rest }: HTMLAttributes<HTMLTableSectionElement>) {
  return <tbody className={cx('[&>tr:last-child>*]:border-b-0', className)} {...rest} />;
}

export function Tr({ className, ...rest }: HTMLAttributes<HTMLTableRowElement>) {
  return <tr className={className} {...rest} />;
}

type Align = 'left' | 'right' | 'center';
const ALIGN: Record<Align, string> = { left: 'text-left', right: 'text-right', center: 'text-center' };
const CELL = 'border-b border-line/70 px-4 py-3 align-middle';

export interface ThProps extends ThHTMLAttributes<HTMLTableCellElement> {
  align?: Align;
}

/**
 * A header cell. `scope="col"` (the default) is a column heading in small muted text;
 * `scope="row"` names its row and looks like a normal cell.
 */
export function Th({ align = 'left', scope = 'col', className, ...rest }: ThProps) {
  return (
    <th
      scope={scope}
      className={cx(CELL, ALIGN[align], scope === 'row' ? 'font-normal' : 'text-[12px] font-semibold text-muted', className)}
      {...rest}
    />
  );
}

export interface TdProps extends TdHTMLAttributes<HTMLTableCellElement> {
  align?: Align;
  /** Secondary information such as dates. */
  muted?: boolean;
}

export function Td({ align = 'left', muted = false, className, ...rest }: TdProps) {
  return <td className={cx(CELL, ALIGN[align], muted && 'text-muted', className)} {...rest} />;
}

/** The line shown under a table with no rows (or in place of it when loading failed). */
export function TableEmpty({ children, className, ...rest }: HTMLAttributes<HTMLParagraphElement> & { children: ReactNode }) {
  return (
    <p className={cx('m-0 px-4 py-7 text-center text-[13px] text-muted', className)} {...rest}>
      {children}
    </p>
  );
}
