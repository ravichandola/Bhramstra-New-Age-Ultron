import { RadioCard, RadioCardGroup } from '@bhramastra/ui';
import { ROLE_SUMMARY } from '../../domain/roles';
import { ROLE_LABEL, type WorkspaceRole } from '../../domain/workspace';
import { H3 } from '../../shared/layout';
import { AccessList } from './AccessList';

/** The roles that can be given, as cards, and under them what the chosen one lets a person do. */
export function RolePicker({ label, value, canMakeAdmin, onChange }: {
  /** Name of the group of role cards. */
  label: string;
  value: WorkspaceRole;
  /** Only the owner gives the admin role. */
  canMakeAdmin: boolean;
  onChange: (role: WorkspaceRole) => void;
}) {
  const choices: WorkspaceRole[] = canMakeAdmin ? ['tester', 'reviewer', 'admin'] : ['tester', 'reviewer'];
  return (
    <>
      <section className="flex flex-col gap-2">
        <h3 className={H3}>Role</h3>
        <RadioCardGroup aria-label={label} value={value} onValueChange={(v) => onChange(v as WorkspaceRole)}>
          {choices.map((r) => <RadioCard key={r} value={r} label={ROLE_LABEL[r]} description={ROLE_SUMMARY[r]} />)}
        </RadioCardGroup>
      </section>
      <section className="flex flex-col gap-2.5">
        <h3 className={H3}>Access with this role</h3>
        <AccessList role={value} />
      </section>
    </>
  );
}
