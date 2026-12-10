import { expect, test } from '@playwright/test';
import { apiClient, createAccount, rpcOk, type Account } from './support';

/**
 * Row-level security and the workspace functions, through the real PostgREST API with real Auth sessions
 * (the PGlite tests in supabase/tests cover the same rules without Docker).
 */

interface InviteRow {
  id: string;
}

let owner: Account;
let tester: Account;
let outsider: Account;
let workspaceId: string;

test.beforeAll(async () => {
  [owner, tester, outsider] = await Promise.all([createAccount('acl-owner'), createAccount('acl-tester'), createAccount('acl-outsider')]);
  workspaceId = await rpcOk<string>(owner.client, 'create_workspace', { p_name: 'Access E2E' });
  const [inv] = await rpcOk<InviteRow[]>(owner.client, 'invite_members', { p_workspace: workspaceId, p_emails: [tester.email], p_role: 'tester' });
  await rpcOk(tester.client, 'accept_invite', { p_invite: inv!.id });
  // A pending invite and a rules change, so there is something to (not) read.
  await rpcOk(owner.client, 'invite_members', { p_workspace: workspaceId, p_emails: ['pending-acl@e2e.test'], p_role: 'reviewer' });
});

const TABLES = ['workspaces', 'workspace_members', 'workspace_settings', 'invites', 'activity_log'] as const;

test('a tester reads the workspace, its members and rules, but not the activity log', async () => {
  const { data: members } = await tester.client.from('workspace_members').select('user_id, role').eq('workspace_id', workspaceId);
  expect(members).toHaveLength(2);
  const { data: settings } = await tester.client.from('workspace_settings').select('workspace_id').eq('workspace_id', workspaceId);
  expect(settings).toHaveLength(1);
  const { data: testerLog } = await tester.client.from('activity_log').select('id').eq('workspace_id', workspaceId);
  expect(testerLog).toEqual([]);
  const { data: ownerLog } = await owner.client.from('activity_log').select('id').eq('workspace_id', workspaceId);
  expect(ownerLog?.length).toBeGreaterThan(0);
});

test('a signed-in non-member reads nothing of the workspace', async () => {
  for (const table of TABLES) {
    const column = table === 'workspaces' ? 'id' : 'workspace_id';
    const { data, error } = await outsider.client.from(table).select('*').eq(column, workspaceId);
    expect(error, `${table}: ${error?.message}`).toBeNull();
    expect(data, table).toEqual([]);
  }
  expect(await rpcOk(outsider.client, 'my_workspaces')).toEqual([]);

  // The owner's and tester's profiles are not visible to someone who shares no workspace with them.
  const { data: profiles } = await outsider.client.from('profiles').select('id').in('id', [owner.id, tester.id]);
  expect(profiles).toEqual([]);

  const people = await outsider.client.rpc('workspace_people', { p_workspace: workspaceId });
  expect(people.error?.code).toBe('42501');
  expect(people.data ?? []).toEqual([]);
});

test('a non-member cannot change the workspace or its rules', async () => {
  const rename = await outsider.client.from('workspaces').update({ name: 'Taken over' }).eq('id', workspaceId).select('id');
  expect(rename.data ?? []).toEqual([]);
  const rules = await outsider.client.from('workspace_settings').update({ allowed_domains: ['evil.test'] }).eq('workspace_id', workspaceId).select('workspace_id');
  expect(rules.data ?? []).toEqual([]);
  const invite = await outsider.client.rpc('invite_members', { p_workspace: workspaceId, p_emails: ['friend@e2e.test'], p_role: 'admin' });
  expect(invite.error?.code).toBe('42501');

  const { data: still } = await owner.client.from('workspaces').select('name').eq('id', workspaceId).single();
  expect(still?.name).toBe('Access E2E');
});

test('without signing in, the anon key reads nothing', async () => {
  const anon = apiClient();
  for (const table of TABLES) {
    const { data } = await anon.from(table).select('*').limit(1);
    expect(data ?? [], table).toEqual([]);
  }
  const { error } = await anon.rpc('create_workspace', { p_name: 'Anon' });
  expect(error).not.toBeNull();
});

test('a tester cannot change roles, invite, remove people or change rules', async () => {
  const promote = await tester.client.rpc('set_member_role', { p_workspace: workspaceId, p_user: tester.id, p_role: 'admin' });
  expect(promote.error?.code).toBe('42501');
  expect(promote.error?.message).toBe('Your role in this workspace cannot do that.');

  const demote = await tester.client.rpc('set_member_role', { p_workspace: workspaceId, p_user: owner.id, p_role: 'tester' });
  expect(demote.error?.code).toBe('42501');

  const invite = await tester.client.rpc('invite_members', { p_workspace: workspaceId, p_emails: ['friend@e2e.test'], p_role: 'tester' });
  expect(invite.error?.code).toBe('42501');

  const remove = await tester.client.rpc('remove_member', { p_workspace: workspaceId, p_user: owner.id });
  expect(remove.error?.code).toBe('42501');

  // Writing the members table directly is not allowed at all.
  const direct = await tester.client.from('workspace_members').update({ role: 'admin' }).eq('workspace_id', workspaceId).eq('user_id', tester.id).select('role');
  expect(direct.error).not.toBeNull();

  const rules = await tester.client.from('workspace_settings').update({ allow_self_approval: true }).eq('workspace_id', workspaceId).select('workspace_id');
  expect(rules.data ?? []).toEqual([]);

  // Nothing changed.
  const { data: roles } = await owner.client.from('workspace_members').select('user_id, role').eq('workspace_id', workspaceId);
  expect(Object.fromEntries((roles ?? []).map((r) => [r.user_id, r.role]))).toEqual({ [owner.id]: 'owner', [tester.id]: 'tester' });
  const { data: settings } = await owner.client.from('workspace_settings').select('allow_self_approval').eq('workspace_id', workspaceId).single();
  expect(settings?.allow_self_approval).toBe(false);
});

test('a tester cannot see pending invites; the owner can', async () => {
  const { data: asTester } = await tester.client.from('invites').select('email').eq('workspace_id', workspaceId).is('accepted_at', null);
  expect(asTester).toEqual([]);
  const { data: asOwner } = await owner.client.from('invites').select('email').eq('workspace_id', workspaceId).is('accepted_at', null).is('closed_at', null);
  expect(asOwner?.map((r) => r.email)).toEqual(['pending-acl@e2e.test']);
});
