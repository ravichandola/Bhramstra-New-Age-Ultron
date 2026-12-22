// @vitest-environment node
import { afterEach,beforeEach,describe,expect,it } from 'vitest';
import { teamDb } from './team';
let t:Awaited<ReturnType<typeof teamDb>>;
beforeEach(async()=>{t=await teamDb();},30000);
afterEach(async()=>{await t?.db.pg.close();});
const id='10000000-0000-4000-8000-000000000001';
async function fixture(workspace=t.ws,parent='parent') {
  await t.db.pg.query("insert into public.regression_runs(workspace_id,id,suite_id,started_at,outcome) values($1,$2,'fixture',now(),'completed')",[workspace,parent]);
  await t.db.pg.query("insert into private.security_evidence(id,workspace_id,parent_kind,parent_id,object_path,media_type,bytes,expires_at,reviewed) values($1,$2,'regression_run',$3,$4,'text/plain',2,'2099-01-01',true)",[id,workspace,parent,`${workspace}/evidence/${id}`]);
  return `${workspace}/evidence/${id}`;
}
const authorize=async(user:typeof t.ravi,path:string)=>(await t.db.as<{out:unknown}>(user,'select public.security_evidence_authorize($1) as out',[path]))[0]!.out;
async function clock(value:string){await t.db.pg.exec(`create or replace function private.security_evidence_now() returns timestamptz language sql volatile as $$ select '${value}'::timestamptz $$`);}
async function maintenance<T>(sql:string,args:unknown[]=[]){await t.db.pg.query('set role bhramastra_retention_maintenance');try{return(await t.db.pg.query<T>(sql,args)).rows;}finally{await t.db.pg.query('reset role');}}
describe('reviewed evidence boundary',()=>{
  it('T15/T16 derives tenant and parent from stored records and blocks direct Storage reads',async()=>{
    const path=await fixture();
    expect(await authorize(t.ravi,path)).toMatchObject({path,mediaType:'text/plain'});
    expect(await authorize(t.sam,path)).toBeNull();
    expect(await authorize(t.asha,path)).toBeNull();
    await t.db.pg.query('insert into private.security_evidence_grants values($1,$2,$3,$4)',[t.ws,id,t.asha.id,'2099-01-01']);
    expect(await authorize(t.asha,path)).toMatchObject({path});
    await t.db.pg.query('insert into storage.objects(bucket_id,name) values($1,$2)',['workspace',path]);
    expect(await t.db.as(t.ravi,'select name from storage.objects where name=$1',[path])).toEqual([]);
    await expect(t.db.as(t.ravi,'insert into storage.objects(bucket_id,name) values($1,$2)',['workspace',`${t.ws}/evidence/other`])).rejects.toThrow(/row-level security/);
    const [beta]=await t.db.as<{id:string}>(t.sam,"select public.create_workspace('Beta') as id");
    await expect(t.db.pg.query("insert into private.security_evidence(id,workspace_id,parent_kind,parent_id,object_path,media_type,bytes,expires_at) values(gen_random_uuid(),$1,'regression_run','parent','bad','text/plain',2,'2099-01-01')",[beta!.id])).rejects.toThrow(/evidence_parent_not_found/);
    await t.db.pg.query('delete from public.workspace_members where workspace_id=$1 and user_id=$2',[t.ws,t.asha.id]);
    expect(await authorize(t.asha,path)).toBeNull();
  });
  it('T19 advancing a fake UTC clock blocks reads before cleanup; holds remain inaccessible',async()=>{
    const path=await fixture();
    await clock('2099-01-02Z');
    expect(await authorize(t.ravi,path)).toBeNull();
    await t.db.pg.query('update private.security_evidence set held=true where id=$1',[id]);
    expect(await authorize(t.ravi,path)).toBeNull();
    expect((await maintenance<{out:unknown}>('select public.security_evidence_cleanup_claim($1) as out',[t.ws]))[0]!.out).toBeNull();
    const preview=await t.db.as<{out:unknown}>(t.ravi,'select public.security_evidence_retention_preview($1) as out',[t.ws]);
    expect(preview[0]!.out).toMatchObject({expired:1,held:1,eligible:0,pending:0});
  });
  it('T20 records deletion intent across outages, fences retries, retains restore markers and never touches Beta',async()=>{
    await fixture();await clock('2099-01-02Z');
    const [beta]=await t.db.as<{id:string}>(t.sam,"select public.create_workspace('Beta') as id");
    await expect(t.db.as(t.ravi,'select public.security_evidence_cleanup_claim($1)',[t.ws])).rejects.toThrow(/permission denied/);
    type Job={evidence_id:string;lease:string;object_path:string;attempt:number};
    const first=(await maintenance<{out:Job}>('select public.security_evidence_cleanup_claim($1) as out',[t.ws]))[0]!.out;
    await maintenance('select public.security_evidence_cleanup_ack($1,$2,$3,$4,false)',[t.ws,id,first.lease,'object']);
    expect((await t.db.pg.query('select state,last_error,object_path from private.security_evidence_cleanup')).rows).toEqual([{state:'pending',last_error:'store_unavailable',object_path:first.object_path}]);
    await clock('2099-01-02T00:01:00Z');
    const retry=(await maintenance<{out:Job}>('select public.security_evidence_cleanup_claim($1) as out',[t.ws]))[0]!.out;
    expect(retry.attempt).toBe(2);
    await expect(maintenance('select public.security_evidence_cleanup_ack($1,$2,$3,$4,true)',[t.ws,id,first.lease,'object'])).rejects.toThrow(/lease_lost/);
    for(const store of ['object','metadata','index','cache','temp'])await maintenance('select public.security_evidence_cleanup_ack($1,$2,$3,$4,true)',[t.ws,id,retry.lease,store]);
    expect((await t.db.pg.query('select state,completed_at is not null as completed from private.security_evidence_cleanup')).rows).toEqual([{state:'complete',completed:true}]);
    expect((await maintenance<{out:unknown}>('select public.security_evidence_cleanup_claim($1) as out',[beta!.id]))[0]!.out).toBeNull();
    // Restored bytes cannot restore ordinary access while the durable marker remains.
    expect(await authorize(t.ravi,first.object_path)).toBeNull();
  });
});
