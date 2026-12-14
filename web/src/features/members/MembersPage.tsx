import {
  Avatar, Button, Card, Field, Input, Note, Pill, Select, Table, TableEmpty, TableWrap, TBody, Td, Textarea, Th, THead, Tr,
} from '@bhramastra/ui';
import { useState, type FormEvent } from 'react';
import type { ScreenProps } from '../../application/screen';
import { useServices } from '../../application/services';
import { copyMessage, describeEmailResult, type EmailResult, type PendingInvite } from '../../domain/invites';
import { until, when } from '../../domain/time';
import { canManageMember, parseEmails, ROLE_LABEL, type Person, type WorkspaceRole } from '../../domain/workspace';
import { H2, H3, HEAD, LinkButton, PageHead, PROSE, ROW } from '../../shared/layout';
import { message, useLoad } from '../../shared/useLoad';

const METHOD: Record<string, string> = { google: 'Google', microsoft: 'Microsoft', github: 'GitHub', email: 'Email' };

export function MembersPage({ workspace, me, reloadWorkspaces }: ScreenProps) {
  const { members, config } = useServices();
  const isOwner = workspace.role === 'owner';
  const team = useLoad(() => members.list(workspace.id), [workspace.id]);
  const invites = useLoad(() => members.pendingInvites(workspace.id), [workspace.id]);
  const [emails, setEmails] = useState('');
  const [role, setRoleChoice] = useState<WorkspaceRole>('tester');
  const [note, setNote] = useState<{ text: string; error?: boolean }>({ text: 'Each person gets an email with the invite, and sees it in the extension after they sign in with that address. Invites expire after 7 days.' });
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
    setBusy(true);
    void members.emailInvites(workspace.id, [inv.id])
      .then((result) => report(result, [inv], false))
      .finally(() => setBusy(false));
  };

  const offerCopy = (inv: PendingInvite) => {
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

  const act = async (work: () => Promise<unknown>, done: string) => {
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

  return (
    <>
      <PageHead
        title="Members and invites"
        lead="Invite people by email. They get an email with the steps, sign in to the extension with that address and choose Join."
      />

      <Card as="form" onSubmit={(e) => void send(e)} aria-label="Invite people">
        <div className={ROW}>
          <Field label="Email addresses" id="inv-email" className="flex-[3_1_260px]">
            <Input value={emails} onChange={(e) => setEmails(e.target.value)} placeholder="neha@company.com, arjun@company.com" />
          </Field>
          <Field label="Role" id="inv-role" className="flex-[1_1_160px]">
            <Select value={role} onChange={(e) => setRoleChoice(e.target.value as WorkspaceRole)}>
              <option value="tester">Tester</option>
              <option value="reviewer">Reviewer</option>
              {isOwner && <option value="admin">Admin</option>}
            </Select>
          </Field>
          <Button type="submit" variant="primary" disabled={busy}>Send invite</Button>
        </div>
        <Note tone={note.error ? 'error' : 'info'} live="polite" data-testid="members-note">{note.text}</Note>
        {copy && (
          <div className="flex flex-col gap-2.5">
            <Textarea readOnly rows={10} aria-label="Invite message" value={copy.text} onFocus={(e) => e.currentTarget.select()} className="whitespace-pre-wrap" />
            <div className={ROW}>
              <Button size="small" onClick={() => void copyNow()}>{copy.copied ? 'Copied' : 'Copy invite message'}</Button>
              <LinkButton onClick={() => setCopy(null)}>Hide message</LinkButton>
            </div>
          </div>
        )}
      </Card>

      <section aria-labelledby="h-pending" className="flex flex-col gap-2.5">
        <h2 id="h-pending" className={H2}>Pending invites</h2>
        <TableWrap label="Pending invites">
          <Table className="min-w-[560px]">
            <THead>
              <Tr>
                <Th className="w-[38%]">Email</Th>
                <Th className="w-[16%]">Role</Th>
                <Th className="w-[16%]">Expires</Th>
                <Th className="w-[30%]" align="right"><span className="sr-only">Actions</span></Th>
              </Tr>
            </THead>
            <TBody>
              {invites.data?.map((inv) => {
                const exp = until(inv.expiresAt);
                return (
                  <Tr key={inv.id}>
                    <Td>{inv.email}</Td>
                    <Td><Pill tone="accent">{ROLE_LABEL[inv.role]}</Pill></Td>
                    <Td className={exp.soon ? 'text-warning' : 'text-muted'}>{exp.text}</Td>
                    <Td align="right">
                      <span className="inline-flex items-center gap-2">
                        {exp.text !== 'Expired' && (mail === 'off' ? (
                          <LinkButton onClick={() => offerCopy(inv)}>Copy message</LinkButton>
                        ) : (
                          <LinkButton disabled={busy} onClick={() => resend(inv)} aria-label={`Resend email to ${inv.email}`}>Resend email</LinkButton>
                        ))}
                        <Button size="small" disabled={busy} onClick={() => void act(() => members.revokeInvite(inv.id), `Invite to ${inv.email} revoked.`)}>Revoke</Button>
                      </span>
                    </Td>
                  </Tr>
                );
              })}
            </TBody>
          </Table>
          {invites.data?.length === 0 && <TableEmpty>No pending invites.</TableEmpty>}
          {invites.error && <TableEmpty className="text-danger">{invites.error}</TableEmpty>}
        </TableWrap>
      </section>

      <section aria-labelledby="h-members" className="flex flex-col gap-2.5">
        <div className={HEAD}>
          <h2 id="h-members" className={H2}>Members</h2>
          <span className="text-[13px] text-muted">{isOwner ? 'You can change any role except your own.' : 'Only the owner can add or remove admins.'}</span>
        </div>
        <TableWrap label="Members">
          <Table className="min-w-[760px]">
            <THead>
              <Tr>
                <Th className="w-[36%]">Person</Th>
                <Th className="w-[16%]">Role</Th>
                <Th className="w-[16%]">Signs in with</Th>
                <Th className="w-[14%]">Last sign-in</Th>
                <Th className="w-[18%]" align="right"><span className="sr-only">Actions</span></Th>
              </Tr>
            </THead>
            <TBody>
              {team.data?.map((p) => (
                <Tr key={p.userId} data-testid="member-row">
                  <Th scope="row">
                    <div className="flex items-center gap-2.5">
                      <Avatar name={p.name} src={p.avatarUrl} />
                      <span>
                        <b className="block font-semibold">{p.name}</b>
                        <small className="text-[12.5px] text-muted">{p.email}</small>
                      </span>
                    </div>
                  </Th>
                  <Td>
                    {canManage(p) ? (
                      <Select
                        size="small"
                        aria-label={`Role for ${p.name}`}
                        value={p.role}
                        disabled={busy}
                        onChange={(e) => {
                          const next = e.target.value as WorkspaceRole;
                          void act(() => members.setRole(workspace.id, p.userId, next), `${p.name} is now ${ROLE_LABEL[next]}.`);
                        }}
                      >
                        <option value="tester">Tester</option>
                        <option value="reviewer">Reviewer</option>
                        {isOwner && <option value="admin">Admin</option>}
                      </Select>
                    ) : (
                      <b className="font-semibold">{ROLE_LABEL[p.role]}</b>
                    )}
                  </Td>
                  <Td muted>{p.methods.map((m) => METHOD[m] ?? m).join(', ') || '–'}</Td>
                  <Td muted>{when(p.lastSignInAt)}</Td>
                  <Td align="right">
                    {p.userId === me.id ? (
                      <span className="text-muted">You</span>
                    ) : (
                      <span className="inline-flex gap-3">
                        {isOwner && (
                          <LinkButton disabled={busy} onClick={() => {
                            if (window.confirm(`Make ${p.name} the owner of ${workspace.name}? You become an admin.`)) {
                              void act(() => members.transferOwnership(workspace.id, p.userId), `${p.name} is now the owner. You are an admin.`);
                            }
                          }}>Make owner</LinkButton>
                        )}
                        {canManage(p) && (
                          <LinkButton tone="danger" disabled={busy} onClick={() => {
                            if (window.confirm(`Remove ${p.name} from ${workspace.name}?`)) {
                              void act(() => members.remove(workspace.id, p.userId), `${p.name} was removed.`);
                            }
                          }}>Remove</LinkButton>
                        )}
                      </span>
                    )}
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
          {team.error && <TableEmpty className="text-danger">{team.error}</TableEmpty>}
        </TableWrap>
      </section>

      <Card as="section" variant="dashed" aria-labelledby="h-roles">
        <h2 id="h-roles" className={H3}>What each role can do</h2>
        <Note className={PROSE}>
          <b className="text-text">Tester</b> records and submits test cases. <b className="text-text">Reviewer</b> also approves or sends back other people's test cases. <b className="text-text">Admin</b> also invites people and changes rules. <b className="text-text">Owner</b> also adds admins and deletes the workspace; there is always exactly one.
        </Note>
      </Card>
    </>
  );
}
