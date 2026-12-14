import { Avatar, Button } from '@bhramastra/ui';
import { useState } from 'react';
import { when } from '../../domain/time';
import { ROLE_LABEL, type Person, type WorkspaceRole } from '../../domain/workspace';
import { Drawer } from '../../shared/drawer';
import { H3, LinkButton } from '../../shared/layout';
import { AccessList } from './AccessList';
import { RolePicker } from './RolePicker';

const METHOD: Record<string, string> = { google: 'Google', microsoft: 'Microsoft', github: 'GitHub', email: 'Email' };
export const signsInWith = (p: Person) => p.methods.map((m) => METHOD[m] ?? m).join(', ') || '–';

/** One person's role and what it lets them do. Nothing changes until Save. */
export function MemberDrawer({ person, self, canManage, canMakeAdmin, canTransfer, busy, onClose, onSave, onTransfer, onRemove }: {
  person: Person;
  self: boolean;
  canManage: boolean;
  canMakeAdmin: boolean;
  canTransfer: boolean;
  busy: boolean;
  onClose: () => void;
  onSave: (role: WorkspaceRole) => void;
  onTransfer: () => void;
  onRemove: () => void;
}) {
  const [role, setRole] = useState(person.role);

  return (
    <Drawer
      title={person.name}
      lead={person.email}
      icon={<Avatar name={person.name} src={person.avatarUrl} size="large" />}
      onClose={onClose}
      footer={canManage || (canTransfer && !self) ? (
        <>
          {canManage && <Button variant="primary" disabled={busy || role === person.role} onClick={() => onSave(role)}>Save access</Button>}
          <span className="ml-auto flex gap-4">
            {canTransfer && !self && <LinkButton disabled={busy} onClick={onTransfer}>Make owner</LinkButton>}
            {canManage && <LinkButton tone="danger" disabled={busy} onClick={onRemove}>Remove</LinkButton>}
          </span>
        </>
      ) : undefined}
    >
      <p className="m-0 text-[12.5px] text-muted">Signs in with {signsInWith(person)} · last sign-in {when(person.lastSignInAt)}</p>
      {canManage ? (
        <RolePicker label={`Role for ${person.name}`} value={role} canMakeAdmin={canMakeAdmin} onChange={setRole} />
      ) : (
        <>
          <p className="m-0 text-[13.5px]">
            <b>{ROLE_LABEL[person.role]}</b>
            <span className="text-muted">
              {self ? ' · You cannot change your own role.' : person.role === 'owner' ? ' · The owner’s role changes only by transferring ownership.' : ' · Only the owner can change an admin.'}
            </span>
          </p>
          <section className="flex flex-col gap-2.5">
            <h3 className={H3}>Access with this role</h3>
            <AccessList role={person.role} />
          </section>
        </>
      )}
    </Drawer>
  );
}
