import { Avatar, Button, cx, Field, Input, Note, Pill, Textarea } from '@bhramastra/ui';
import { UserPlus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { ScreenProps } from '../../application/screen';
import { useServices } from '../../application/services';
import { copyMessage, describeEmailResult, type EmailResult, type PendingInvite } from '../../domain/invites';
import { until, when } from '../../domain/time';
import { canManageMember, parseEmails, ROLE_LABEL, type Person, type WorkspaceRole } from '../../domain/workspace';
import { Drawer } from '../../shared/drawer';
import { useFeedback, type ConfirmOptions } from '../../shared/feedback';
import { CARD, CARDS, H2, LinkButton, LoadError, Loading, PageHead, ROW, Tabs } from '../../shared/layout';
import { message, useLoad } from '../../shared/useLoad';
import { MemberDrawer, signsInWith } from './MemberDrawer';
import { RolePicker } from './RolePicker';
import { RolesView } from './RolesView';

const TABS = [{ id: 'people', label: 'People' }, { id: 'roles', label: 'Roles and access' }] as const;
type Tab = (typeof TABS)[number]['id'];
/** What the drawer is open on. */
type Open = { kind: 'invite' } | { kind: 'member'; userId: string } | { kind: 'pending'; inviteId: string } | null;

export function MembersPage({ workspace, me, reloadWorkspaces }: ScreenProps) {
  const { members, config } = useServices();
  const isOwner = workspace.role === 'owner';
  const team = useLoad(() => members.list(workspace.id), [workspace.id]);
  const invites = useLoad(() => members.pendingInvites(workspace.id), [workspace.id]);
  const [emails, setEmails] = useState('');
  const [role, setRoleChoice] = useState<WorkspaceRole>('tester');
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);
  const [tab, setTab] = useState<Tab>('people');
  const [open, setOpen] = useState<Open>(null);
  const [busy, setBusy] = useState(false);
  /** Whether invite emails work, learned from the last call to the send-invites function. */
  const [mail, setMail] = useState<'unknown' | 'on' | 'off'>('unknown');
  const [copy, setCopy] = useState<{ text: string; copied: boolean } | null>(null);

  const messageFor = (list: PendingInvite[]) => copyMessage(list, workspace.name, me.name, config.extensionUrl);

  /** Turns the email result into the note under the form, and offers the message to copy when no email went out. */
  const report = (result: EmailResult, sentTo: PendingInvite[], skippedMembers: boolean) => {
    if (result.status === 'sent') setMail('on');
    if (result.status === 'off') setMail('off');
    setCopy(result.status === 'sent' ? null : { text: messageFor(sentTo), copied: false });
    setNote(describeEmailResult(result, sentTo, skippedMembers));
  };

  const resend = (inv: PendingInvite) => {
    setOpen(null);
    setBusy(true);
    void members.emailInvites(workspace.id, [inv.id])
      .then((result) => report(result, [inv], false))
      .finally(() => setBusy(false));
  };

  const offerCopy = (inv: PendingInvite) => {
    setOpen(null);
    setCopy({ text: messageFor([inv]), copied: false });
    setNote({ text: `Copy the message below and send it to ${inv.email}.` });
  };

  const copyNow = async () => {
    if (!copy) return;
    try {
      await navigator.clipboard.writeText(copy.text);
      setCopy({ ...copy, copied: true });
    } catch {
      setNote({ text: 'Your browser blocked copying. Select the message and copy it by hand.', error: true });
    }
  };

  const { confirm } = useFeedback();
  const ask = async (question: ConfirmOptions, then: () => Promise<unknown>) => {
    if (await confirm(question)) await then();
  };

  const act = async (work: () => Promise<unknown>, done: string) => {
    setOpen(null);
    setBusy(true);
    try {
      await work();
      setNote({ text: done });
      await Promise.all([team.reload(), invites.reload(), reloadWorkspaces()]);
    } catch (err) {
      setNote({ text: message(err), error: true });
    } finally {
      setBusy(false);
    }
  };

  const send = async (e: FormEvent) => {
    e.preventDefault();
    const list = parseEmails(emails);
    if (!list.length) return setNote({ text: 'Enter at least one email address.', error: true });
    setBusy(true);
    try {
      const made = await members.invite(workspace.id, list, role);
      setEmails('');
      setOpen(null);
      const unique = new Set(list.map((x) => x.toLowerCase())).size;
      if (!made.length) {
        setCopy(null);
        setNote({ text: 'Everyone you entered is already a member. No invite was sent.' });
      } else {
        report(await members.emailInvites(workspace.id, made.map((i) => i.id)), made, made.length < unique);
      }
      await Promise.all([team.reload(), invites.reload(), reloadWorkspaces()]);
    } catch (err) {
      setNote({ text: message(err), error: true });
    } finally {
      setBusy(false);
    }
  };

  const canManage = (p: Person) => canManageMember({ id: me.id, role: workspace.role }, p);
  const member = open?.kind === 'member' ? team.data?.find((p) => p.userId === open.userId) : undefined;
  const pending = open?.kind === 'pending' ? invites.data?.find((i) => i.id === open.inviteId) : undefined;
  const banner = note && <Note tone={note.error ? 'error' : 'info'} live="polite" data-testid="members-note">{note.text}</Note>;

  return (
    <>
      <PageHead title="Access and permissions" lead="Choose a person to change their role and see what it lets them do.">
        <Button variant="primary" onClick={() => { setNote(null); setOpen({ kind: 'invite' }); }}>
          <UserPlus size={15} aria-hidden="true" />
          Invite people
        </Button>
      </PageHead>
      <Tabs name="access" label="Access and permissions" tabs={TABS} current={tab} onPick={setTab} />

      {open?.kind !== 'invite' && (banner || copy) && (
        <div className="flex flex-col gap-2.5">
          {banner}
          {copy && (
            <>
              <Textarea readOnly rows={8} aria-label="Invite message" value={copy.text} onFocus={(e) => e.currentTarget.select()} className="whitespace-pre-wrap" />
              <div className={ROW}>
                <Button size="small" onClick={() => void copyNow()}>{copy.copied ? 'Copied' : 'Copy invite message'}</Button>
                <LinkButton onClick={() => setCopy(null)}>Hide message</LinkButton>
              </div>
            </>
          )}
        </div>
      )}

      {tab === 'people' ? (
        <div role="tabpanel" id="access-panel-people" aria-labelledby="access-tab-people" className="stagger flex flex-col gap-6">
          <section aria-labelledby="h-members" className="flex flex-col gap-3">
            <h2 id="h-members" className={H2}>Members</h2>
            {team.error && <LoadError what="the members" error={team.error} stale={team.stale} onRetry={() => void team.reload()} />}
            {!team.data && !team.error && <Loading>Loading members…</Loading>}
            <div className={CARDS}>
              {team.data?.map((p) => (
                <button key={p.userId} type="button" data-testid="member-row" aria-label={`Manage ${p.name}`} className={CARD} onClick={() => setOpen({ kind: 'member', userId: p.userId })}>
                  <span className="flex w-full items-center justify-between gap-2">
                    <Avatar name={p.name} src={p.avatarUrl} size="large" />
                    <Pill tone={p.role === 'owner' || p.role === 'admin' ? 'accent' : 'neutral'}>{ROLE_LABEL[p.role]}</Pill>
                  </span>
                  <b className="mt-2 max-w-full truncate text-[14px]">{p.name}{p.userId === me.id && <span className="font-normal text-muted"> (you)</span>}</b>
                  <span className="max-w-full truncate text-[12.5px] text-muted">{p.email}</span>
                  <span className="max-w-full truncate text-[12px] text-muted">{signsInWith(p)} · {when(p.lastSignInAt)}</span>
                </button>
              ))}
            </div>
          </section>

          <section aria-labelledby="h-pending" className="flex flex-col gap-3">
            <h2 id="h-pending" className={H2}>Pending invites</h2>
            {invites.error && <LoadError what="the invites" error={invites.error} stale={invites.stale} onRetry={() => void invites.reload()} />}
            {!invites.data && !invites.error && <Loading>Loading invites…</Loading>}
            {invites.data?.length === 0 && <Note>No pending invites.</Note>}
            <div className={CARDS}>
              {invites.data?.map((inv) => {
                const exp = until(inv.expiresAt);
                return (
                  <button key={inv.id} type="button" data-testid="invite-card" aria-label={`Manage invite to ${inv.email}`} className={cx(CARD, 'border-dashed')} onClick={() => setOpen({ kind: 'pending', inviteId: inv.id })}>
                    <Pill tone="neutral">{ROLE_LABEL[inv.role]}</Pill>
                    <b className="mt-2 max-w-full truncate text-[13.5px]">{inv.email}</b>
                    <span className={exp.soon ? 'text-[12px] text-warning' : 'text-[12px] text-muted'}>Expires {exp.text.toLowerCase()}</span>
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      ) : (
        <div role="tabpanel" id="access-panel-roles" aria-labelledby="access-tab-roles">
          <RolesView people={team.data ?? []} />
        </div>
      )}

      {open?.kind === 'invite' && (
        <Drawer title="Invite people" lead={`To ${workspace.name}`} onClose={() => setOpen(null)}>
          <form className="flex flex-col gap-4" onSubmit={(e) => void send(e)} aria-label="Invite people">
            <Field label="Email addresses" id="inv-email">
              <Input value={emails} onChange={(e) => setEmails(e.target.value)} placeholder="neha@company.com, arjun@company.com" />
            </Field>
            <RolePicker label="Role for the invite" value={role} canMakeAdmin={isOwner} onChange={setRoleChoice} />
            <Note>Each person gets an email with the invite, and sees it in the extension after they sign in with that address. Invites expire after 7 days.</Note>
            <div className="sticky -bottom-4 flex flex-col gap-2 border-t border-line bg-card py-3">
              {banner}
              <Button type="submit" variant="primary" disabled={busy}>Send invite</Button>
            </div>
          </form>
        </Drawer>
      )}

      {member && (
        <MemberDrawer
          key={member.userId}
          person={member}
          self={member.userId === me.id}
          canManage={canManage(member)}
          canMakeAdmin={isOwner}
          canTransfer={isOwner}
          busy={busy}
          onClose={() => setOpen(null)}
          onSave={(next) => void act(() => members.setRole(workspace.id, member.userId, next), `${member.name} is now ${ROLE_LABEL[next]}.`)}
          onTransfer={() => void ask(
            { title: `Make ${member.name} the owner?`, text: `${member.name} becomes the owner of ${workspace.name}. You become an admin.`, confirm: 'Transfer ownership' },
            () => act(() => members.transferOwnership(workspace.id, member.userId), `${member.name} is now the owner. You are an admin.`),
          )}
          onRemove={() => void ask(
            { title: `Remove ${member.name}?`, text: `They lose access to ${workspace.name} at once.`, confirm: 'Remove member', kind: 'danger' },
            () => act(() => members.remove(workspace.id, member.userId), `${member.name} was removed.`),
          )}
        />
      )}

      {pending && (
        <Drawer
          title={pending.email}
          lead={`Invited as ${ROLE_LABEL[pending.role]} · expires ${until(pending.expiresAt).text.toLowerCase()}`}
          onClose={() => setOpen(null)}
          footer={
            <>
              {until(pending.expiresAt).text !== 'Expired' && (mail === 'off' ? (
                <Button onClick={() => offerCopy(pending)}>Copy message</Button>
              ) : (
                <Button disabled={busy} onClick={() => resend(pending)} aria-label={`Resend email to ${pending.email}`}>Resend email</Button>
              ))}
              <Button variant="danger" className="ml-auto" disabled={busy} onClick={() => void ask(
                { title: 'Revoke this invite?', text: `${pending.email} will not be able to join with it.`, confirm: 'Revoke invite', kind: 'danger' },
                () => act(() => members.revokeInvite(pending.id), `Invite to ${pending.email} revoked.`),
              )}>Revoke</Button>
            </>
          }
        >
          <p className="m-0 text-[13px] text-muted">They join when they sign in to the extension with this address and accept.</p>
        </Drawer>
      )}
    </>
  );
}
