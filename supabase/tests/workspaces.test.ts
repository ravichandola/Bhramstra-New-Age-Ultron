// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { freshDb, type TestUser } from './db';

type Db = Awaited<ReturnType<typeof freshDb>>;

let db: Db;
let ravi: TestUser;
let kiran: TestUser;
let asha: TestUser;
let stranger: TestUser;
let ws: string;

async function createWorkspace(user: TestUser, name: string): Promise<string> {
  const [row] = await db.as<{ id: string }>(user, 'select public.create_workspace($1) as id', [name]);
  return row!.id;
}

async function invite(user: TestUser, emails: string[], role: string) {
  return db.as<{ id: string; email: string }>(user, 'select * from public.invite_members($1, $2, $3)', [ws, emails, role]);
}

async function join(user: TestUser, role = 'tester') {
  const [inv] = await invite(ravi, [user.email], role);
  await db.as(user, 'select public.accept_invite($1)', [inv!.id]);
}

beforeEach(async () => {
  // Historical ownership behavior before critical mutations require action-bound MFA.
  db = await freshDb({ throughMigration: '20270109090000_api_artifacts_created_at.sql' });
  ravi = await db.addUser('Ravi Chandola', 'ravi@acme.in');
  kiran = await db.addUser('Kiran Shah', 'kiran@acme.in', ['azure']);
  asha = await db.addUser('Asha Rao', 'asha@acme.in', ['email']);
  stranger = await db.addUser('Sam Other', 'sam@else.com');
  ws = await createWorkspace(ravi, 'Acme QA');
}, 30_000);

describe('profiles', () => {
  it('are made from the sign-in details', async () => {
    const rows = await db.as(ravi, 'select display_name, email from public.profiles where id = $1', [ravi.id]);
    expect(rows).toEqual([{ display_name: 'Ravi Chandola', email: 'ravi@acme.in' }]);
  });

  it('show only you and people you share a workspace with', async () => {
    expect(await db.as(kiran, 'select id from public.profiles')).toEqual([{ id: kiran.id }]);
    await join(kiran);
    const names = await db.as<{ display_name: string }>(kiran, 'select display_name from public.profiles order by 1');
    expect(names.map((r) => r.display_name)).toEqual(['Kiran Shah', 'Ravi Chandola']);
  });
});

describe('workspaces', () => {
  it('the creator becomes owner and nobody else can see it', async () => {
    expect(await db.as(ravi, 'select name, role, member_count, sign_in_allowed from public.my_workspaces()')).toEqual([
      { name: 'Acme QA', role: 'owner', member_count: 1, sign_in_allowed: true },
    ]);
    expect(await db.as(stranger, 'select * from public.workspaces')).toEqual([]);
    expect(await db.as(stranger, 'select * from public.workspace_members')).toEqual([]);
    expect(await db.as(stranger, 'select * from public.workspace_settings')).toEqual([]);
  });

  it('cannot be read or changed without signing in', async () => {
    await expect(db.as(null, 'select * from public.workspaces')).rejects.toThrow(/permission denied/);
    await expect(db.as(null, "select public.create_workspace('x')")).rejects.toThrow(/permission denied/);
  });

  it('cannot be written to directly, only through the functions', async () => {
    await expect(
      db.as(ravi, 'insert into public.workspace_members (workspace_id, user_id, role) values ($1, $2, $3)', [ws, stranger.id, 'admin']),
    ).rejects.toThrow(/permission denied/);
    await expect(db.as(ravi, 'delete from public.activity_log')).rejects.toThrow(/permission denied/);
  });

  it('a tester cannot create a second workspace when only admins may', async () => {
    await join(kiran);
    await expect(createWorkspace(kiran, 'Side project')).rejects.toThrow(/only lets its owner or admins/);
    await db.as(ravi, "update public.workspace_settings set workspace_creators = 'anyone' where workspace_id = $1", [ws]);
    await expect(createWorkspace(kiran, 'Side project')).resolves.toBeTruthy();
  });

  it('only the owner decides who creates workspaces', async () => {
    await join(kiran, 'admin');
    await expect(
      db.as(kiran, "update public.workspace_settings set workspace_creators = 'anyone' where workspace_id = $1", [ws]),
    ).rejects.toThrow(/Only the owner/);
  });

  it('is deleted only by the owner typing its name', async () => {
    await join(kiran, 'admin');
    await expect(db.as(kiran, 'select public.delete_workspace($1, $2)', [ws, 'Acme QA'])).rejects.toThrow(/cannot do that/);
    await expect(db.as(ravi, 'select public.delete_workspace($1, $2)', [ws, 'acme'])).rejects.toThrow(/Type the workspace name/);
    await db.as(ravi, 'select public.delete_workspace($1, $2)', [ws, 'Acme QA']);
    expect(await db.as(ravi, 'select * from public.my_workspaces()')).toEqual([]);
  });
});

describe('invites', () => {
  it('two accounts share one workspace', async () => {
    const [inv] = await invite(ravi, ['Kiran@Acme.in '], 'reviewer');
    expect(inv!.email).toBe('kiran@acme.in');
    const mine = await db.as(kiran, 'select workspace_name, role, invited_by_name from public.my_invites()');
    expect(mine).toEqual([{ workspace_name: 'Acme QA', role: 'reviewer', invited_by_name: 'Ravi Chandola' }]);
    await db.as(kiran, 'select public.accept_invite($1)', [inv!.id]);
    const people = await db.as<{ display_name: string; role: string; sign_in_methods: string[] }>(
      kiran,
      'select display_name, role, sign_in_methods from public.workspace_people($1)',
      [ws],
    );
    expect(people).toEqual([
      { display_name: 'Ravi Chandola', role: 'owner', sign_in_methods: ['google'] },
      { display_name: 'Kiran Shah', role: 'reviewer', sign_in_methods: ['microsoft'] },
    ]);
  });

  it('cannot be used by someone else', async () => {
    const [inv] = await invite(ravi, ['kiran@acme.in'], 'tester');
    expect(await db.as(asha, 'select * from public.my_invites()')).toEqual([]);
    expect(await db.as(asha, 'select * from public.invites')).toEqual([]);
    await expect(db.as(asha, 'select public.accept_invite($1)', [inv!.id])).rejects.toThrow(/different email address/);
  });

  it('respects the allowed domains', async () => {
    await db.as(ravi, "update public.workspace_settings set allowed_domains = '{@ACME.in}' where workspace_id = $1", [ws]);
    const [settings] = await db.as<{ allowed_domains: string[] }>(ravi, 'select allowed_domains from public.workspace_settings');
    expect(settings!.allowed_domains).toEqual(['acme.in']);
    await expect(invite(ravi, ['sam@else.com'], 'tester')).rejects.toThrow(/outside the allowed domains: sam@else.com/);
    await expect(invite(ravi, ['not an email'], 'tester')).rejects.toThrow(/not email addresses/);
  });

  it('respects the sign-in methods', async () => {
    await db.as(ravi, "update public.workspace_settings set sign_in_methods = '{google,github}' where workspace_id = $1", [ws]);
    const [inv] = await invite(ravi, ['kiran@acme.in'], 'tester');
    await expect(db.as(kiran, 'select public.accept_invite($1)', [inv!.id])).rejects.toThrow(/does not allow the way you signed in/);
  });

  it('a member loses access when their only sign-in method is switched off', async () => {
    await join(kiran);
    expect(await db.as(kiran, 'select name from public.workspaces')).toEqual([{ name: 'Acme QA' }]);
    await db.as(ravi, "update public.workspace_settings set sign_in_methods = '{google}' where workspace_id = $1", [ws]);
    expect(await db.as(kiran, 'select name from public.workspaces')).toEqual([]);
    expect(await db.as(kiran, 'select sign_in_allowed from public.my_workspaces()')).toEqual([{ sign_in_allowed: false }]);
    await db.as(ravi, "update public.workspace_settings set sign_in_methods = '{email}' where workspace_id = $1", [ws]);
    expect(await db.as(ravi, 'select name from public.workspaces')).toEqual([{ name: 'Acme QA' }]);
  });

  it('only admins and owners invite, and only the owner invites admins', async () => {
    await join(kiran, 'reviewer');
    await join(asha, 'admin');
    await expect(
      db.as(kiran, 'select * from public.invite_members($1, $2, $3)', [ws, ['x@acme.in'], 'tester']),
    ).rejects.toThrow(/cannot do that/);
    await expect(
      db.as(asha, 'select * from public.invite_members($1, $2, $3)', [ws, ['x@acme.in'], 'admin']),
    ).rejects.toThrow(/Only the owner can invite admins/);
    expect(await db.as(asha, 'select * from public.invite_members($1, $2, $3)', [ws, ['x@acme.in'], 'tester'])).toHaveLength(1);
  });

  it('can be revoked, and inviting again renews instead of duplicating', async () => {
    const [first] = await invite(ravi, ['kiran@acme.in'], 'tester');
    const [again] = await invite(ravi, ['kiran@acme.in'], 'reviewer');
    expect(again!.id).toBe(first!.id);
    await db.as(ravi, 'select public.revoke_invite($1)', [first!.id]);
    expect(await db.as(kiran, 'select * from public.my_invites()')).toEqual([]);
    await expect(db.as(kiran, 'select public.accept_invite($1)', [first!.id])).rejects.toThrow(/revoked/);
  });

  it('expires after seven days', async () => {
    const [inv] = await invite(ravi, ['kiran@acme.in'], 'tester');
    await db.pg.query("update public.invites set expires_at = now() - interval '1 minute' where id = $1", [inv!.id]);
    await expect(db.as(kiran, 'select public.accept_invite($1)', [inv!.id])).rejects.toThrow(/expired/);
  });
});

describe('roles', () => {
  it('admins change roles, but only the owner touches admins or the owner', async () => {
    await join(kiran, 'tester');
    await join(asha, 'admin');
    await db.as(asha, 'select public.set_member_role($1, $2, $3)', [ws, kiran.id, 'reviewer']);
    await expect(db.as(asha, 'select public.set_member_role($1, $2, $3)', [ws, kiran.id, 'admin'])).rejects.toThrow(/Only the owner/);
    await expect(db.as(asha, 'select public.set_member_role($1, $2, $3)', [ws, ravi.id, 'tester'])).rejects.toThrow(/Transfer ownership/);
    await expect(db.as(kiran, 'select public.set_member_role($1, $2, $3)', [ws, asha.id, 'tester'])).rejects.toThrow(/cannot do that/);
  });

  it('anyone can leave, except the owner', async () => {
    await join(kiran);
    await db.as(kiran, 'select public.remove_member($1, $2)', [ws, kiran.id]);
    expect(await db.as(kiran, 'select * from public.my_workspaces()')).toEqual([]);
    await expect(db.as(ravi, 'select public.remove_member($1, $2)', [ws, ravi.id])).rejects.toThrow(/owner cannot leave/);
  });

  it('ownership moves to one person and the old owner becomes admin', async () => {
    await join(kiran);
    await db.as(ravi, 'select public.transfer_ownership($1, $2)', [ws, kiran.id]);
    const roles = await db.as(kiran, 'select display_name, role from public.workspace_people($1)', [ws]);
    expect(roles).toEqual([
      { display_name: 'Kiran Shah', role: 'owner' },
      { display_name: 'Ravi Chandola', role: 'admin' },
    ]);
  });
});

describe('activity log', () => {
  it('records each change and only admins can read it', async () => {
    await join(kiran, 'tester');
    await db.as(ravi, 'update public.workspace_settings set approvals_required = 2 where workspace_id = $1', [ws]);
    const log = await db.as<{ kind: string; message: string }>(ravi, 'select kind, message from public.activity_log order by id');
    expect(log).toEqual([
      { kind: 'workspace', message: 'Created workspace Acme QA' },
      { kind: 'members', message: 'Invited kiran@acme.in as Tester' },
      { kind: 'members', message: 'Kiran Shah joined as Tester' },
      { kind: 'rules', message: 'Changed approvals needed' },
    ]);
    expect(await db.as(kiran, 'select * from public.activity_log')).toEqual([]);
  });
});

describe('deleting an account', () => {
  it('is refused while you own a workspace others are in', async () => {
    await join(kiran);
    await expect(db.as(ravi, 'select public.delete_my_account()')).rejects.toThrow(/You own Acme QA with other people/);
  });

  it('removes you and the workspaces only you were in', async () => {
    await db.as(ravi, 'select public.delete_my_account()');
    const left = await db.pg.query('select (select count(*) from auth.users where id = $1) as users, (select count(*) from public.workspaces) as ws', [ravi.id]);
    expect(left.rows).toEqual([{ users: 0, ws: 0 }]);
  });
});
