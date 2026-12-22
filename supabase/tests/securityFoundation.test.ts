// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { teamDb } from './team';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TestUser } from './db';

let t: Awaited<ReturnType<typeof teamDb>>;
beforeEach(async () => { t = await teamDb(); }, 30_000);
afterEach(async () => { await t?.db.pg.close(); });
const authorize = async (user: TestUser | null, action: string, workspace = t.ws) =>
  (await t.db.as<{ out: { decision: string; reasonCode: string; requestId: string } }>(user,
    'select public.security_authorize($1,$2) as out', [workspace, action]))[0]!.out;

describe('security foundation: current complete migration chain', () => {
  it('T01/T15 denies hosted execution and unknown actions, reads membership from storage', async () => {
    expect(await authorize(t.asha,'collection.edit')).toMatchObject({ decision:'ALLOW' });
    const [unscoped] = await t.db.as<{ out: unknown }>(t.asha,'select public.security_authorize($1,$2,$3) as out',[t.ws,'collection.edit',t.ws]);
    expect(unscoped!.out).toMatchObject({ decision:'DENY',reasonCode:'not_found' });
    expect(await authorize(t.asha,'run.execute')).toMatchObject({ decision:'DENY',reasonCode:'shared_execution_disabled' });
    expect(await authorize(t.ravi,'run.execute_production')).toMatchObject({ decision:'DENY',reasonCode:'production_disabled' });
    expect(await authorize(t.ravi,'secret.read')).toMatchObject({ decision:'DENY',reasonCode:'action_unknown' });
    expect(await authorize(t.sam,'audit.read')).toMatchObject({ decision:'DENY',reasonCode:'not_found' });
    expect(await authorize(t.asha,'membership.manage')).toMatchObject({ decision:'DENY',reasonCode:'role_denied' });
    await expect(authorize(null,'collection.edit')).rejects.toThrow(/permission denied/);
  });

  it('T05 requires verified assurance and does not equate aal2 with fresh action proof', async () => {
    expect(await authorize(t.ravi,'secret.rotate')).toMatchObject({ decision:'STEP_UP_REQUIRED',reasonCode:'mfa_required' });
    await t.db.pg.query(`select set_config('request.jwt.claims',$1,false)`, [JSON.stringify({ sub:t.ravi.id,aal:'aal2',app_metadata:{ providers:['google'] } })]);
    await t.db.pg.query('set role authenticated');
    try {
      const [row] = (await t.db.pg.query<{ out: unknown }>('select public.security_authorize($1,$2) as out',[t.ws,'secret.rotate'])).rows;
      expect(row!.out).toMatchObject({ decision:'DENY',reasonCode:'fresh_challenge_unavailable' });
    } finally { await t.db.pg.query('reset role'); }
  });

  it('T11/T12 stores safe correlated denials, scopes reads and forbids mutation', async () => {
    const denied = await authorize(t.asha,'run.execute');
    const unknown = await authorize(t.ravi,'synthetic-canary-secret');
    const events = await t.db.as(t.ravi,'select * from public.security_audit_events order by occurred_at');
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ actor_id:t.asha.id,request_id:denied.requestId,outcome:'DENY' });
    expect(events[1]).toMatchObject({ request_id:unknown.requestId,action:'unknown' });
    expect(JSON.stringify(events)).not.toContain('synthetic-canary-secret');
    expect(await t.db.as(t.sam,'select * from public.security_audit_events')).toEqual([]);
    expect(await t.db.as(t.asha,'select * from public.security_audit_events')).toEqual([]);
    for (const sql of ['delete from public.security_audit_events', "update public.security_audit_events set outcome='ALLOW'", 'insert into public.security_audit_events default values']) {
      await expect(t.db.as(t.ravi,sql)).rejects.toThrow(/permission denied/);
    }
    const [beta] = await t.db.as<{ id: string }>(t.sam,"select public.create_workspace('Beta') as id");
    await authorize(t.sam,'collection.edit',beta!.id);
    expect(await t.db.as(t.ravi,'select * from public.security_audit_events')).toHaveLength(2);
    expect(await t.db.as(t.sam,'select * from public.security_audit_events')).toHaveLength(1);
    // Simulate an external administrative deprovisioning event, without minting a fresh proof.
    await t.db.pg.query('delete from public.workspace_members where workspace_id=$1 and user_id=$2',[t.ws,t.asha.id]);
    expect(await authorize(t.asha,'collection.edit')).toMatchObject({ reasonCode:'not_found' });
  });

  it('T12 audit failure prevents an allow decision; failures are never fake success', async () => {
    await t.db.pg.exec(`create function private.test_audit_outage() returns trigger language plpgsql as $$ begin raise exception 'audit_unavailable'; end $$;
      create trigger test_audit_outage before insert on public.security_audit_events for each row execute function private.test_audit_outage()`);
    await expect(authorize(t.asha,'collection.edit')).rejects.toThrow(/audit_unavailable/);
  });

  it('T08 closes the unbound resolver even to the service role', async () => {
    await t.db.pg.query('set role service_role');
    try {
      await expect(t.db.pg.query('select public.api_secret_resolve($1,$2,$3,$4)',[t.ws,t.ws,t.ws,['PAYMENT_STAGING']])).rejects.toThrow(/shared_execution_disabled/);
      await expect(t.db.pg.query('select public.api_retention_cleanup()')).rejects.toThrow(/retention_cleanup_unavailable/);
    } finally { await t.db.pg.query('reset role'); }
  });

  it('T01 prevents cloud jobs before enqueue even through internal writes', async () => {
    // Trigger invokes the gate before unrelated required-column constraints. Never enqueue a denied job.
    await expect(t.db.pg.query("insert into private.api_runs(workspace_id,runner) values ($1,'cloud')",[t.ws])).rejects.toThrow(/shared_execution_disabled/);
    expect((await t.db.pg.query('select * from private.api_runs')).rows).toEqual([]);
    expect((await t.db.pg.query('select * from private.api_jobs')).rows).toEqual([]);
    await expect(t.db.pg.query("insert into private.api_jobs(workspace_id,kind,state) values ($1,'cloud','running')",[t.ws])).rejects.toThrow(/shared_execution_disabled/);
  });

  it('does not expose a configurable fake success for unavailable release gates', async () => {
    const [row] = await t.db.as<{ out: unknown }>(t.asha,'select public.api_security_status($1) as out',[t.ws]);
    expect(row!.out).toEqual({ shared_execution_enabled:false,production_execution_enabled:false,sso_enabled:false,untrusted_scripts_enabled:false,policy_version:1 });
    await expect(t.db.as(t.sam,'select public.api_security_status($1)',[t.ws])).rejects.toThrow(/not a member/);
  });

  it('T02/T05 actual membership and machine credential endpoints deny without a fresh proof', async () => {
    const mutations = [
      ['select public.remove_member($1,$2)',[t.ws,t.asha.id]],
      ['select public.transfer_ownership($1,$2)',[t.ws,t.meera.id]],
      ["select public.set_member_role($1,$2,'tester')",[t.ws,t.meera.id]],
      ["select public.create_ci_token($1,'Fixture')",[t.ws]],
      ["select public.create_mcp_token($1,'Fixture')",[t.ws]],
    ] as const;
    for (const [sql,params] of mutations) {
      await expect(t.db.as(t.ravi,sql,[...params])).rejects.toThrow(/mfa_required/);
    }
    await t.db.pg.query(`select set_config('request.jwt.claims',$1,false)`, [JSON.stringify({ sub:t.ravi.id,aal:'aal2',app_metadata:{ providers:['google'] } })]);
    await t.db.pg.query('set role authenticated');
    try {
      for (const [sql,params] of mutations) await expect(t.db.pg.query(sql,[...params])).rejects.toThrow(/fresh_challenge_unavailable/);
    } finally { await t.db.pg.query('reset role'); }
    expect(await t.db.as(t.ravi,"select user_id from public.workspace_members where workspace_id=$1 and role='owner'",[t.ws])).toEqual([{user_id:t.ravi.id}]);
    expect((await t.db.pg.query('select * from private.ci_tokens')).rows).toEqual([]);
    expect((await t.db.pg.query('select * from private.mcp_tokens')).rows).toEqual([]);
    // Independent concurrent transaction verification is pending; no current endpoint can mutate membership.
  });
});


describe('security upgrade of disposable preexisting data', () => {
  it('T01/T05/T08 revokes previously queued cloud jobs and blocks the same secret RPCs after upgrade', async () => {
    const old = await teamDb({ throughMigration: '20270109090000_api_artifacts_created_at.sql' });
    try {
      const call = async (user: TestUser, fn: string, ...args: unknown[]) => {
        const [row] = await old.db.as<{ out: Record<string, unknown> }>(user, `select public.${fn}(${args.map((_,i) => `$${i+1}`).join(',')}) as out`,args);
        return row!.out;
      };
      await old.db.as(old.ravi,'update public.workspace_settings set api_workbench=true where workspace_id=$1',[old.ws]);
      const folder = await call(old.asha,'api_create_folder',old.ws,null,'Fixtures');
      const content = { format:1,definition:{method:'GET',url:'https://fixture.invalid/order',query:[],headers:[],auth:{type:'none'},body:{kind:'none'},settings:{followRedirects:false,maxRedirects:0,timeouts:{connectMs:1000,headersMs:2000,totalMs:3000}}},variables:[] };
      const req = await call(old.asha,'api_create_request',old.ws,folder.id,'Get order',JSON.stringify(content));
      const suite = await call(old.asha,'api_suite_create',old.ws,'Smoke',JSON.stringify({format:1,steps:[{id:'s1',requestId:req.id,requestRevision:1,onFail:'stop'}],data:null}));
      await call(old.kiran,'api_suite_approve',old.ws,suite.id,1);
      const run = await call(old.asha,'api_run_start',old.ws,suite.id,1,null,'cloud','upgrade');
      expect(run.state).toBe('queued');
      await old.db.pg.query('set role service_role');
      const claimed = (await old.db.pg.query<{ out: { jobId: string; attempt: number } }>("select public.api_cloud_job_claim('before-upgrade-worker') as out")).rows[0]!.out;
      await old.db.pg.query('reset role');
      const queued = await call(old.asha,'api_run_start',old.ws,suite.id,1,null,'cloud','queued-before-upgrade');
      const env = await call(old.ravi,'api_environment_save',old.ws,null,'Staging','cloud','{}','staging',false,'[]',null);
      const environmentId = (env.environment as { id: string }).id;
      // Contract-only vault door: no external provider or plaintext stored in this fixture.
      await old.db.pg.exec(`create or replace function private.api_vault_put(p_name text,p_value text,p_existing uuid) returns uuid language sql as $$ select gen_random_uuid() $$`);
      await call(old.ravi,'api_secret_set',old.ws,environmentId,'PAYMENT_STAGING','synthetic-only');
      await old.db.pg.exec(readFileSync(join(import.meta.dirname,'../migrations/20270110090000_security_foundation.sql'),'utf8'));
      await expect(call(old.asha,'api_run_start',old.ws,suite.id,1,null,'cloud','after-upgrade')).rejects.toThrow(/shared_execution_disabled/);
      await expect(call(old.ravi,'api_secret_set',old.ws,environmentId,'PAYMENT_STAGING','synthetic-replacement')).rejects.toThrow(/mfa_required/);
      await expect(call(old.ravi,'api_secret_delete',old.ws,environmentId,'PAYMENT_STAGING')).rejects.toThrow(/mfa_required/);
      await old.db.pg.query('set role service_role');
      try {
        await expect(old.db.pg.query("select public.api_cloud_job_claim('upgrade-worker')")).rejects.toThrow(/shared_execution_disabled/);
        await expect(old.db.pg.query('select public.api_cloud_job_heartbeat($1,$2)',[claimed.jobId,claimed.attempt])).rejects.toThrow(/shared_execution_disabled/);
        await expect(old.db.pg.query('select public.api_secret_resolve($1,$2,$3,$4)',[old.ws,environmentId,run.id,['PAYMENT_STAGING']])).rejects.toThrow(/shared_execution_disabled/);
      } finally { await old.db.pg.query('reset role'); }
      expect((await old.db.pg.query("select state from private.api_jobs order by created_at")).rows).toEqual([{state:'running'},{state:'queued'}]);
      expect(await call(old.asha,'api_run_cancel',old.ws,queued.id)).toMatchObject({ state:'cancelled',cancelRequested:true });
      expect(await call(old.asha,'api_run_cancel',old.ws,run.id)).toMatchObject({ state:'running',cancelRequested:true });
      await old.db.pg.query('set role service_role');
      try {
        await expect(old.db.pg.query('select public.api_cloud_job_heartbeat($1,$2)',[claimed.jobId,claimed.attempt])).rejects.toThrow(/shared_execution_disabled/);
        const stopped = (await old.db.pg.query<{ out: unknown }>("select public.api_cloud_job_finish($1,$2,'cancelled',null,false) as out",[claimed.jobId,claimed.attempt])).rows[0]!.out;
        expect(stopped).toMatchObject({ state:'cancelled',cancelRequested:true });
      } finally { await old.db.pg.query('reset role'); }
      expect((await old.db.pg.query("select state from private.api_runs order by created_at")).rows).toEqual([{state:'cancelled'},{state:'cancelled'}]);
      await expect(old.db.pg.query("update private.api_runs set state='running',cancel_requested=false where id=$1",[run.id])).rejects.toThrow(/shared_execution_disabled/);
    } finally { await old.db.pg.close(); }
  }, 30_000);
});
