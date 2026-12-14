import { cx } from '@bhramastra/ui';
import { Check, Minus } from 'lucide-react';
import { PERMISSIONS } from '../../domain/roles';
import { ROLE_LABEL, type WorkspaceRole } from '../../domain/workspace';

/** What one role can and cannot do. */
export function AccessList({ role }: { role: WorkspaceRole }) {
  return (
    <ul aria-label={`Access of ${ROLE_LABEL[role]}`} className="m-0 flex list-none flex-col gap-1.5 p-0">
      {PERMISSIONS.map(([what, roles]) => {
        const yes = roles.includes(role);
        return (
          <li key={what} className={cx('flex items-start gap-2.5 text-[13px] leading-snug', !yes && 'text-muted')}>
            <span className={cx('mt-px flex size-[18px] flex-none items-center justify-center rounded-full', yes ? 'bg-success/15 text-success' : 'bg-text/6 text-muted')}>
              {yes ? <Check size={12} aria-hidden="true" /> : <Minus size={12} aria-hidden="true" />}
            </span>
            <span>
              <span className="sr-only">{yes ? 'Allowed: ' : 'Not allowed: '}</span>
              {what}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
