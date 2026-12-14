import { useState } from 'react';
import { allowedCount, PERMISSIONS, ROLE_SUMMARY, ROLES } from '../../domain/roles';
import { ROLE_LABEL, type Person, type WorkspaceRole } from '../../domain/workspace';
import { Drawer } from '../../shared/drawer';
import { CARD, CARDS } from '../../shared/layout';
import { AccessList } from './AccessList';

/** The four roles as cards; a card opens what that role can do. */
export function RolesView({ people }: { people: Person[] }) {
  const [open, setOpen] = useState<WorkspaceRole | null>(null);
  const holders = (role: WorkspaceRole) => people.filter((p) => p.role === role);
  const count = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;

  return (
    <>
      <div className={CARDS}>
        {ROLES.map((role) => (
          <button key={role} type="button" className={CARD} onClick={() => setOpen(role)}>
            <b className="text-[15px]">{ROLE_LABEL[role]}</b>
            <span className="text-[13px] text-muted">{ROLE_SUMMARY[role]}</span>
            <span className="mt-auto pt-2 text-[12.5px] font-medium text-accent-text">
              {allowedCount(role)} of {PERMISSIONS.length} permissions · {count(holders(role).length)}
            </span>
          </button>
        ))}
      </div>
      {open && (
        <Drawer title={ROLE_LABEL[open]} lead={ROLE_SUMMARY[open]} onClose={() => setOpen(null)}>
          <AccessList role={open} />
          <p className="m-0 text-[13px] text-muted">
            {holders(open).length ? `Has this role: ${holders(open).map((p) => p.name).join(', ')}.` : 'Nobody has this role yet.'}
          </p>
        </Drawer>
      )}
    </>
  );
}
