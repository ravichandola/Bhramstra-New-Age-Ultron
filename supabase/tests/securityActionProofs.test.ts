// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { teamDb } from './team';
import type { TestUser } from './db';

let t: Awaited<ReturnType<typeof teamDb>>;
const session = '10000000-0000-4000-8000-000000000001';
const otherSession = '10000000-0000-4000-8000-000000000002';
const factor = '20000000-0000-4000-8000-000000000001';
const challenge = '30000000-0000-4000-8000-000000000001';
beforeEach(async () => {
 t = await teamDb({ throughMigration: '20270111090000_security_action_proofs.sql' });
 // Explicit Auth contract fixture. The normal database helper never grants MFA/session state.
 await t.db.pg.exec('create table auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz)');
 await t.db.pg.query('insert into auth.sessions values($1,$2,null),($3,$2,null)',[session,t.ravi.id,otherSession]);
},30_000);
afterEach(async () => { await t?.db.pg.close(); });
async function as<T=Record<string,unknown>>(user: TestUser,sql:string,args:unknown[]=[],options:{proof?:string;session?:string;aal?:string}={}) {
 await t.db.pg.query('reset role');
 await t.db.pg.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:user.id,email:user.email,aal:options.aal??'aal2',session_id:options.session??session,app_metadata:{providers:user.providers,provider:user.providers[0]}})]);
 await t.db.pg.query("select set_config('request.headers',$1,false)",[JSON.stringify(options.proof?{'x-bhramastra-action-proof':options.proof}:{})]);
 await t.db.pg.query('set role authenticated');
 try { return (await t.db.pg.query<T>(sql,args)).rows; }
 finally { await t.db.pg.query('reset role'); }
}
async function verifier<T=Record<string,unknown>>(fn:string,args:unknown[]) {
 await t.db.pg.query('set role security_verifier');
 try { return (await t.db.pg.query<{out:T}>(`select public.${fn}(${args.map((_,i)=>'$'+(i+1)).join(',')}) as out`,args)).rows[0]!.out; }
 finally { await t.db.pg.query('reset role'); }
}
async function intent(operation='member.remove',resource:string|null=t.asha.id,binding:Record<string,unknown>={}) {
 return (await as<{out:{intentId:string;actorId:string;sessionId:string}}>(t.ravi,'select public.security_action_intent_create($1,$2,$3,$4) as out',[t.ws,operation,resource,JSON.stringify(binding)]))[0]!.out;
}
async function issue(operation='member.remove',resource:string|null=t.asha.id,binding:Record<string,unknown>={}) {
 const i=await intent(operation,resource,binding);
 await verifier('security_challenge_bind',[i.intentId,t.ravi.id,session,factor,challenge]);
 const a=await verifier<{attemptId:string}>('security_challenge_attempt',[i.intentId,t.ravi.id,session]);
 const p=await verifier<{proof:string;expiresAt:string}>('security_challenge_complete',[i.intentId,t.ravi.id,session,a.attemptId]);
 return {...i,...p};
}

describe('server-confirmed action proofs: current proof migration',()=>{
 it('T05/T06 performs the exact mutation once with atomic audit and keeps only a verifier',async()=>{
  const p=await issue();
  expect(p.actorId).toBe(t.ravi.id); expect(p.sessionId).toBe(session);
  const stored=await t.db.pg.query('select * from private.security_action_proofs');
  expect(JSON.stringify(stored.rows)).not.toContain(p.proof);
  await as(t.ravi,'select public.remove_member($1,$2)',[t.ws,t.asha.id],{proof:p.proof});
  expect((await t.db.pg.query('select user_id from public.workspace_members where workspace_id=$1 and user_id=$2',[t.ws,t.asha.id])).rows).toEqual([]);
  await expect(as(t.ravi,'select public.remove_member($1,$2)',[t.ws,t.asha.id],{proof:p.proof})).rejects.toThrow(/action_proof_invalid/);
  expect((await t.db.pg.query('select consumed_at from private.security_action_proofs')).rows[0]!.consumed_at).not.toBeNull();
  expect((await t.db.pg.query('select * from public.security_audit_events')).rows).toHaveLength(2);
 });
 it('rejects general AAL2, actor/session substitution, resource and operation drift',async()=>{
  const p=await issue();
  await expect(as(t.ravi,'select public.remove_member($1,$2)',[t.ws,t.asha.id])).rejects.toThrow(/fresh_challenge_unavailable/);
  await expect(as(t.ravi,'select public.remove_member($1,$2)',[t.ws,t.asha.id],{proof:p.proof,aal:'aal1'})).rejects.toThrow(/mfa_required/);
  for(const opts of [{session:otherSession},{ }]) {
   const target=opts.session?t.asha.id:t.meera.id;
   await expect(as(t.ravi,'select public.remove_member($1,$2)',[t.ws,target],{proof:p.proof,...opts})).rejects.toThrow(/action_proof_invalid/);
  }
  await expect(as(t.ravi,"select public.set_member_role($1,$2,'reviewer')",[t.ws,t.asha.id],{proof:p.proof})).rejects.toThrow(/action_proof_invalid/);
  await as(t.ravi,'select public.remove_member($1,$2)',[t.ws,t.asha.id],{proof:p.proof});
 });
 it('binds desired role and denies unsupported binding values or lost role',async()=>{
  const p=await issue('member.set_role',t.asha.id,{role:'reviewer'});
  await expect(as(t.ravi,"select public.set_member_role($1,$2,'admin')",[t.ws,t.asha.id],{proof:p.proof})).rejects.toThrow(/action_proof_invalid/);
  await as(t.ravi,"select public.set_member_role($1,$2,'reviewer')",[t.ws,t.asha.id],{proof:p.proof});
  await expect(intent('member.set_role',t.asha.id,{role:'owner'})).rejects.toThrow(/action_denied/);
  await expect(intent('member.set_role',t.asha.id,{role:'tester',extra:'value'})).rejects.toThrow(/action_denied/);
  await expect(intent('member.remove',t.ravi.id)).rejects.toThrow(/action_denied/);
 });
 it('T06 expiry and session revocation invalidate previously issued proofs',async()=>{
  const p=await issue();
  await t.db.pg.query("update private.security_action_proofs set expires_at=clock_timestamp()-interval '1 second'");
  await expect(as(t.ravi,'select public.remove_member($1,$2)',[t.ws,t.asha.id],{proof:p.proof})).rejects.toThrow(/action_proof_invalid/);
  const q=await issue();
  await t.db.pg.query('insert into private.security_session_revocations(session_id) values($1)',[session]);
  await expect(as(t.ravi,'select public.remove_member($1,$2)',[t.ws,t.asha.id],{proof:q.proof})).rejects.toThrow(/action_proof_invalid/);
 });
 it('ordinary identities and service workers cannot mint verification proofs or mutate ledgers',async()=>{
  const i=await intent();
  await expect(as(t.ravi,'select public.security_challenge_bind($1,$2,$3,$4,$5)',[i.intentId,t.ravi.id,session,factor,challenge])).rejects.toThrow(/permission denied/);
  await expect(as(t.ravi,'select * from private.security_action_proofs')).rejects.toThrow(/permission denied/);
  await t.db.pg.query('set role service_role');
  try { await expect(t.db.pg.query('select public.security_challenge_complete($1,$2,$3,$4)',[i.intentId,t.ravi.id,session,challenge])).rejects.toThrow(/permission denied/); }
  finally { await t.db.pg.query('reset role'); }
 });
 it('durably limits attempts and permits only one concurrent verification reservation',async()=>{
  const i=await intent();
  await verifier('security_challenge_bind',[i.intentId,t.ravi.id,session,factor,challenge]);
  for(let n=0;n<5;n++) {
   const a=await verifier<{attemptId:string}>('security_challenge_attempt',[i.intentId,t.ravi.id,session]);
   await expect(verifier('security_challenge_attempt',[i.intentId,t.ravi.id,session])).rejects.toThrow(/challenge_unavailable/);
   await verifier('security_challenge_fail',[i.intentId,t.ravi.id,session,a.attemptId]);
  }
  await expect(verifier('security_challenge_attempt',[i.intentId,t.ravi.id,session])).rejects.toThrow(/challenge_unavailable/);
 });
 it('audit failure rolls back both mutation and proof consumption',async()=>{
  const p=await issue();
  await t.db.pg.exec("create function private.test_action_audit_failure() returns trigger language plpgsql as $$ begin raise exception 'audit_unavailable'; end $$; create trigger test_action_audit_failure before insert on public.security_audit_events for each row execute function private.test_action_audit_failure()");
  await expect(as(t.ravi,'select public.remove_member($1,$2)',[t.ws,t.asha.id],{proof:p.proof})).rejects.toThrow(/audit_unavailable/);
  expect((await t.db.pg.query('select user_id from public.workspace_members where user_id=$1',[t.asha.id])).rows).toHaveLength(1);
  expect((await t.db.pg.query('select consumed_at from private.security_action_proofs')).rows[0]!.consumed_at).toBeNull();
 });
 it('T05 secret replacement UPSERT consumes once and retains no transaction bypass marker',async()=>{
  await as(t.ravi,'update public.workspace_settings set api_workbench=true where workspace_id=$1',[t.ws]);
  const env=(await as<{out:{environment:{id:string}}}>(t.ravi,"select public.api_environment_save($1,null,'Staging','cloud','{}','staging',false,'[]',null) as out",[t.ws]))[0]!.out.environment.id;
  await t.db.pg.exec("create or replace function private.api_vault_put(p_name text,p_value text,p_existing uuid) returns uuid language sql as $$ select coalesce(p_existing,gen_random_uuid()) $$");
  for(let n=0;n<2;n++) {
   const p=await issue('secret.replace',env,{key:'PAYMENT_STAGING'});
   await as(t.ravi,'select public.api_secret_set($1,$2,$3,$4)',[t.ws,env,'PAYMENT_STAGING','synthetic-test-only'],{proof:p.proof});
  }
  expect((await t.db.pg.query('select * from private.api_secret_refs')).rows).toHaveLength(1);
  expect((await t.db.pg.query('select * from private.security_action_contexts')).rows).toEqual([]);
  expect(JSON.stringify((await t.db.pg.query('select * from public.security_audit_events')).rows)).not.toContain('synthetic-test-only');
 });
});
