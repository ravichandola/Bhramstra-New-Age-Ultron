import { randomUUID } from 'node:crypto';
import { MAILPIT_URL, PASSWORD, apiClient, latestCode, nameOf, rpcOk, uniqueEmail, type Account } from '../../../e2e-backend/support';
import type { DisposalContext } from './disposal';

/**
 * Test data, created through the same database functions the apps call, as the signed-in accounts themselves (never
 * a service key), so the access rules under test are the real ones. Every item registers its own clean-up with the
 * test's DisposalContext.
 */

export { MAILPIT_URL, PASSWORD, rpcOk, uniqueEmail, type Account };

export type Role = 'owner' | 'admin' | 'reviewer' | 'tester';
export type MemberRole = Exclude<Role, 'owner'>;

export interface Workspace {
  id: string;
  name: string;
  owner: Account;
}

export interface Team extends Workspace {
  admin: Account;
  reviewer: Account;
  tester: Account;
}

export interface CaseInput {
  id?: string;
  title?: string;
  steps?: Array<{ action: string; expected: string }>;
  /** Where it was recorded. */
  origin?: string;
}

export interface SharedCase {
  id: string;
  title: string;
}

interface InviteRow {
  id: string;
}

const run = () => randomUUID().slice(0, 6);

export class TestData {
  /** Every account this test created, so a workspace can be deleted by whoever owns it when the test ends. */
  private readonly accounts: Account[] = [];

  constructor(private readonly disposal: DisposalContext) {}

  /** A new confirmed account, signed in. Removed (with any workspace it alone owns) and its emails deleted after the test. */
  async account(label: string): Promise<Account> {
    const email = uniqueEmail(`fr-${label}`);
    const client = apiClient();
    const since = Date.now();
    const signUp = await client.auth.signUp({ email, password: PASSWORD });
    if (signUp.error) throw signUp.error;
    // Registered before verifying, so a half-made account is still cleaned up.
    this.disposal.defer(`emails to ${email}`, () => deleteEmails(email));
    const code = await latestCode(email, since);
    const verified = await client.auth.verifyOtp({ email, token: code, type: 'signup' });
    if (verified.error || !verified.data.user) throw verified.error ?? new Error('verifyOtp returned no user');
    const account: Account = { email, name: nameOf(email), id: verified.data.user.id, client };
    this.accounts.push(account);
    this.disposal.defer(`account ${email}`, () => deleteAccount(account));
    return account;
  }

  /** A new workspace owned by `owner`. Deleted after the test by whoever owns it then. */
  async workspace(owner: Account, label: string): Promise<Workspace> {
    const name = `FR ${label} ${run()}`;
    const id = await rpcOk<string>(owner.client, 'create_workspace', { p_name: name });
    this.disposal.defer(`workspace ${name}`, () => this.deleteWorkspace(id));
    return { id, name, owner };
  }

  /** Invites an email address. The invite goes with its workspace; the emails are deleted after the test. */
  async invite(workspace: Workspace, email: string, role: MemberRole): Promise<string> {
    const [invite] = await rpcOk<InviteRow[]>(workspace.owner.client, 'invite_members', { p_workspace: workspace.id, p_emails: [email], p_role: role });
    this.disposal.defer(`emails to ${email}`, () => deleteEmails(email));
    return invite!.id;
  }

  /**
   * Takes over an account that a test created through the UI (the panel's Create account), so it is deleted after
   * the test like any other. Signs in with the suite's password to get its own session.
   */
  async adopt(email: string, password = PASSWORD): Promise<Account> {
    const client = apiClient();
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    if (error || !data.user) throw error ?? new Error(`Could not sign in as ${email} to clean it up.`);
    const account: Account = { email, name: nameOf(email), id: data.user.id, client };
    this.accounts.push(account);
    this.disposal.defer(`account ${email}`, () => deleteAccount(account));
    return account;
  }

  /** Deletes the emails sent to an address the test typed into the UI (an invite form, for example). */
  trackEmail(email: string): void {
    this.disposal.defer(`emails to ${email}`, () => deleteEmails(email));
  }

  /** A new account that joins the workspace with the role (invite, then accept). */
  async member(workspace: Workspace, label: string, role: MemberRole): Promise<Account> {
    const account = await this.account(label);
    const inviteId = await this.invite(workspace, account.email, role);
    await rpcOk(account.client, 'accept_invite', { p_invite: inviteId });
    return account;
  }

  /** A workspace with an owner and one account per role asked for. */
  async team(label: string, roles: readonly MemberRole[] = ['admin', 'reviewer', 'tester']): Promise<Team> {
    const owner = await this.account(`${label}-owner`);
    const workspace = await this.workspace(owner, label);
    const team: Partial<Team> = { ...workspace };
    for (const role of roles) team[role] = await this.member(workspace, `${label}-${role}`, role);
    return team as Team;
  }

  /** Submits a test case for review as `author`. It goes with its workspace. */
  async submitCase(author: Account, workspace: Workspace, input: CaseInput = {}): Promise<SharedCase> {
    const id = input.id ?? `fr-${randomUUID().slice(0, 8)}`;
    const title = input.title ?? `Checkout pays with a saved card ${id}`;
    const steps = (input.steps ?? [
      { action: 'Open the cart', expected: 'The cart lists one item' },
      { action: 'Click Pay', expected: 'The receipt shows' },
    ]).map((s, i) => ({ id: `s${i + 1}`, step: i + 1, ...s }));
    await rpcOk(author.client, 'submit_test_case', {
      p_workspace: workspace.id,
      p_case: { id, title, objective: 'Pay for an order', preconditions: '', steps, author_checked: true },
      // An origin makes it a case with a recording, which is what suites and runs accept.
      p_recording: { session: { id, origin: input.origin ?? 'http://127.0.0.1:4173' }, actions: [], checkpoints: [] },
      p_recording_path: null,
    });
    return { id, title };
  }

  async review(reviewer: Account, workspace: Workspace, id: string, decision: 'approve' | 'reject' | 'send_back', comment: string | null = null): Promise<void> {
    await rpcOk(reviewer.client, 'review_test_case', { p_workspace: workspace.id, p_id: id, p_decision: decision, p_comment: comment });
  }

  /** An approved test case. Uses `reviewer` to approve, so the workspace's default rule (one other approver) is met. */
  async approvedCase(author: Account, reviewer: Account, workspace: Workspace, input: CaseInput = {}): Promise<SharedCase> {
    const shared = await this.submitCase(author, workspace, input);
    await this.review(reviewer, workspace, shared.id, 'approve');
    return shared;
  }

  /** An automation suite with the given approved test cases, written as the Suites page writes it. */
  async suite(account: Account, workspace: Workspace, name: string, caseIds: readonly string[]): Promise<{ id: string; name: string }> {
    const id = `fr-suite-${randomUUID().slice(0, 8)}`;
    const items = caseIds.map((testCaseId, order) => ({ testCaseId, order, mode: 'isolated', enabled: true }));
    const { error } = await account.client.from('suites').insert({ workspace_id: workspace.id, id, name, base_url: '', items });
    if (error) throw new Error(`Could not create the suite: ${error.message}`);
    return { id, name };
  }

  /** Changes workspace rules as the owner, by writing the row the Rules page writes. */
  async rules(workspace: Workspace, rules: Record<string, unknown>): Promise<void> {
    const { error } = await workspace.owner.client.from('workspace_settings').update(rules).eq('workspace_id', workspace.id);
    if (error) throw new Error(`Could not change the rules: ${error.message}`);
  }

  /** A CI token. Revoked after the test (and gone with its workspace anyway). */
  async ciToken(workspace: Workspace, name: string): Promise<{ id: string; token: string }> {
    const [row] = await rpcOk<Array<{ id: string; token: string }>>(workspace.owner.client, 'create_ci_token', { p_workspace: workspace.id, p_name: name });
    this.disposal.defer(`CI token ${name}`, async () => {
      await workspace.owner.client.rpc('revoke_ci_token', { p_workspace: workspace.id, p_id: row!.id });
    });
    return row!;
  }

  /** Switches a feature off or on for a person, as an owner or admin. */
  async setFeature(by: Account, workspace: Workspace, user: Account, feature: string, enabled: boolean): Promise<void> {
    await rpcOk(by.client, 'set_feature', { p_workspace: workspace.id, p_user: user.id, p_feature: feature, p_enabled: enabled });
  }

  /** Deletes a workspace as whichever account owns it now (a test may have transferred ownership). */
  private async deleteWorkspace(id: string): Promise<void> {
    for (const account of [...this.accounts].reverse()) {
      await renewSession(account);
      const { data } = await account.client.from('workspaces').select('name, owner_id').eq('id', id).maybeSingle();
      if (!data) continue;
      if (data.owner_id !== account.id) continue;
      await rpcOk(account.client, 'delete_workspace', { p_workspace: id, p_confirm_name: data.name });
      return;
    }
    // Nobody we created can still see it: it was deleted by the test, or went with its owner's account.
  }
}

/**
 * Deletes the account through its own session. A test may have signed the account out everywhere (the console's
 * Sign out revokes every session), so the session is renewed with the password first. Only a refused sign-in
 * means the account is already gone.
 */
async function deleteAccount(account: Account): Promise<void> {
  const { error: sessionError } = await account.client.auth.getUser();
  if (sessionError) {
    const { error } = await account.client.auth.signInWithPassword({ email: account.email, password: PASSWORD });
    if (error) {
      if (/invalid login credentials/i.test(error.message)) return;
      throw new Error(`Could not sign in as ${account.email} to delete it: ${error.message}`);
    }
  }
  const { error } = await account.client.rpc('delete_my_account');
  if (error) throw new Error(error.message);
}

/** Signs in again when a test signed this account out everywhere. */
async function renewSession(account: Account): Promise<void> {
  const { error } = await account.client.auth.getUser();
  if (error) await account.client.auth.signInWithPassword({ email: account.email, password: PASSWORD });
}

/** Removes every email sent to the address from the local Mailpit. */
export async function deleteEmails(email: string): Promise<void> {
  const res = await fetch(`${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`, { method: 'DELETE' });
  if (!res.ok) throw new Error(`Mailpit refused to delete emails to ${email} (${res.status}).`);
}

/** A database call that must be refused. Returns the error message, and fails when the call succeeds. */
export async function rpcRefused(account: Account, fn: string, args?: Record<string, unknown>): Promise<string> {
  const { error } = await account.client.rpc(fn, args);
  if (!error) throw new Error(`${fn} was expected to be refused for ${account.email}, but it succeeded.`);
  return error.message;
}
