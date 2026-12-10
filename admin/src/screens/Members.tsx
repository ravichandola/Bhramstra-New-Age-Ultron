import { useState, type FormEvent } from 'react';
import type { ScreenProps } from '../App';
import {
  invite, pendingInvites, people, removeMember, revokeInvite, ROLE_LABEL, setRole, transferOwnership, until, when,
  type Person, type WorkspaceRole,
} from '../api';
import { initials, message, useLoad } from '../useLoad';

const METHOD: Record<string, string> = { google: 'Google', microsoft: 'Microsoft', github: 'GitHub', email: 'Email' };

export function Members({ workspace, me, reloadWorkspaces }: ScreenProps) {
  const isOwner = workspace.role === 'owner';
  const team = useLoad(() => people(workspace.id), [workspace.id]);
  const invites = useLoad(() => pendingInvites(workspace.id), [workspace.id]);
  const [emails, setEmails] = useState('');
  const [role, setRoleChoice] = useState<WorkspaceRole>('tester');
  const [note, setNote] = useState<{ text: string; error?: boolean }>({ text: 'People you invite see the invite in the extension after they sign in with that email. Invites expire after 7 days.' });
  const [busy, setBusy] = useState(false);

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

  const send = (e: FormEvent) => {
    e.preventDefault();
    const list = emails.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);
    if (!list.length) return setNote({ text: 'Enter at least one email address.', error: true });
    void act(async () => {
      const n = await invite(workspace.id, list, role);
      setEmails('');
      return n;
    }, `Invite sent to ${list.join(', ')}. Skipped anyone who is already a member.`);
  };

  const canManage = (p: Person) => p.role !== 'owner' && p.userId !== me.id && (isOwner || p.role !== 'admin');

  return (
    <>
      <div>
        <h1>Members and invites</h1>
        <p className="lead">Invite people by email. They sign in to the extension with that email and choose Join.</p>
      </div>

      <form className="card" onSubmit={send} aria-label="Invite people">
        <div className="row">
          <div className="field" style={{ flex: '3 1 260px' }}>
            <label htmlFor="inv-email">Email addresses</label>
            <input id="inv-email" className="input" value={emails} onChange={(e) => setEmails(e.target.value)} placeholder="neha@company.com, arjun@company.com" />
          </div>
          <div className="field" style={{ flex: '1 1 160px' }}>
            <label htmlFor="inv-role">Role</label>
            <select id="inv-role" className="select" value={role} onChange={(e) => setRoleChoice(e.target.value as WorkspaceRole)}>
              <option value="tester">Tester</option>
              <option value="reviewer">Reviewer</option>
              {isOwner && <option value="admin">Admin</option>}
            </select>
          </div>
          <button type="submit" className="btn primary" disabled={busy}>Send invite</button>
        </div>
        <p className={`note ${note.error ? 'error' : ''}`} role="status" data-testid="members-note">{note.text}</p>
      </form>

      <section aria-labelledby="h-pending" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <h2 id="h-pending">Pending invites</h2>
        <div className="table-wrap">
          <table className="t" style={{ minWidth: 560 }}>
            <thead>
              <tr>
                <th scope="col" style={{ width: '44%' }}>Email</th>
                <th scope="col" style={{ width: '18%' }}>Role</th>
                <th scope="col" style={{ width: '20%' }}>Expires</th>
                <th scope="col" style={{ width: '18%' }} className="right"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {invites.data?.map((inv) => {
                const exp = until(inv.expiresAt);
                return (
                  <tr key={inv.id}>
                    <td>{inv.email}</td>
                    <td><span className="pill">{ROLE_LABEL[inv.role]}</span></td>
                    <td style={{ color: exp.soon ? 'var(--amber)' : 'var(--muted)' }}>{exp.text}</td>
                    <td className="right">
                      <button type="button" className="btn sm" disabled={busy} onClick={() => void act(() => revokeInvite(inv.id), `Invite to ${inv.email} revoked.`)}>Revoke</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {invites.data?.length === 0 && <p className="empty">No pending invites.</p>}
          {invites.error && <p className="empty note error">{invites.error}</p>}
        </div>
      </section>

      <section aria-labelledby="h-members" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div className="head">
          <h2 id="h-members">Members</h2>
          <span className="small muted">{isOwner ? 'You can change any role except your own.' : 'Only the owner can add or remove admins.'}</span>
        </div>
        <div className="table-wrap">
          <table className="t" style={{ minWidth: 760 }}>
            <thead>
              <tr>
                <th scope="col" style={{ width: '36%' }}>Person</th>
                <th scope="col" style={{ width: '16%' }}>Role</th>
                <th scope="col" style={{ width: '16%' }}>Signs in with</th>
                <th scope="col" style={{ width: '14%' }}>Last sign-in</th>
                <th scope="col" style={{ width: '18%' }} className="right"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {team.data?.map((p) => (
                <tr key={p.userId} data-testid="member-row">
                  <th scope="row">
                    <div className="person">
                      <span className="avatar">{p.avatarUrl ? <img src={p.avatarUrl} alt="" referrerPolicy="no-referrer" /> : initials(p.name)}</span>
                      <span><b>{p.name}</b><small>{p.email}</small></span>
                    </div>
                  </th>
                  <td>
                    {canManage(p) ? (
                      <select
                        aria-label={`Role for ${p.name}`}
                        className="select sm"
                        value={p.role}
                        disabled={busy}
                        onChange={(e) => {
                          const next = e.target.value as WorkspaceRole;
                          void act(() => setRole(workspace.id, p.userId, next), `${p.name} is now ${ROLE_LABEL[next]}.`);
                        }}
                      >
                        <option value="tester">Tester</option>
                        <option value="reviewer">Reviewer</option>
                        {isOwner && <option value="admin">Admin</option>}
                      </select>
                    ) : (
                      <b>{ROLE_LABEL[p.role]}</b>
                    )}
                  </td>
                  <td className="muted">{p.methods.map((m) => METHOD[m] ?? m).join(', ') || '–'}</td>
                  <td className="muted">{when(p.lastSignInAt)}</td>
                  <td className="right">
                    {p.userId === me.id ? (
                      <span className="muted">You</span>
                    ) : (
                      <span style={{ display: 'inline-flex', gap: 12 }}>
                        {isOwner && (
                          <button type="button" className="link" disabled={busy} onClick={() => {
                            if (window.confirm(`Make ${p.name} the owner of ${workspace.name}? You become an admin.`)) {
                              void act(() => transferOwnership(workspace.id, p.userId), `${p.name} is now the owner. You are an admin.`);
                            }
                          }}>Make owner</button>
                        )}
                        {canManage(p) && (
                          <button type="button" className="link danger" disabled={busy} onClick={() => {
                            if (window.confirm(`Remove ${p.name} from ${workspace.name}?`)) {
                              void act(() => removeMember(workspace.id, p.userId), `${p.name} was removed.`);
                            }
                          }}>Remove</button>
                        )}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {team.error && <p className="empty note error">{team.error}</p>}
        </div>
      </section>

      <section className="card dashed" aria-labelledby="h-roles">
        <h2 id="h-roles" style={{ fontSize: 15 }}>What each role can do</h2>
        <p className="note" style={{ lineHeight: 1.6 }}>
          <b style={{ color: 'var(--text)' }}>Tester</b> records and submits test cases. <b style={{ color: 'var(--text)' }}>Reviewer</b> also approves or sends back other people's test cases. <b style={{ color: 'var(--text)' }}>Admin</b> also invites people and changes rules. <b style={{ color: 'var(--text)' }}>Owner</b> also adds admins and deletes the workspace; there is always exactly one.
        </p>
      </section>
    </>
  );
}
