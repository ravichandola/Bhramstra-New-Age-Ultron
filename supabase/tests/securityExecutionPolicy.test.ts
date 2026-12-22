// @vitest-environment node
import {afterEach,beforeEach,expect,it} from 'vitest';
import {teamDb} from './team';
let t:Awaited<ReturnType<typeof teamDb>>;
let request:string;let environment:string;let approval:string;
beforeEach(async()=>{
 t=await teamDb();
 await t.db.as(t.ravi,'update public.workspace_settings set api_workbench=true where workspace_id=$1',[t.ws]);
 const [folder]=await t.db.as<{out:{id:string}}>(t.asha,"select public.api_create_folder($1,null,'Fixture') as out",[t.ws]);
 const content={format:1,definition:{method:'GET',url:'https://payment.fixture.test/orders',query:[],headers:[],auth:{type:'none'},body:{kind:'none'},settings:{followRedirects:false,maxRedirects:0,timeouts:{connectMs:1000,headersMs:2000,totalMs:3000}}},variables:[]};
 request=(await t.db.as<{out:{id:string}}>(t.asha,"select public.api_create_request($1,$2,'Order',$3::jsonb) as out",[t.ws,folder!.out.id,JSON.stringify(content)]))[0]!.out.id;
 const [env]=await t.db.as<{out:{environment:{id:string}}}>(t.ravi,"select public.api_environment_save($1,null,'Staging','companion','{}','staging',false,'[]',null) as out",[t.ws]);
 environment=env!.out.environment.id;
 // Explicit trusted approval fixture. Public mutations require root's fresh-MFA flow, never a fake AAL flag.
 await t.db.pg.query("insert into private.security_execution_roles values($1,$2,'executor')",[t.ws,t.asha.id]);
 const a=await t.db.pg.query<{id:string}>(`insert into private.security_execution_approvals(workspace_id,request_id,request_revision,environment_id,environment_revision,request_hash,environment_hash,method,url,secret_name,injection_header,injection_prefix,output_enums,approved_by)
 select $1,$2,1,$3,1,r.content_hash,e.content_hash,'GET','https://payment.fixture.test/orders','PAYMENT_STAGING','Authorization','Bearer ','{"status":["ok"]}',$4
 from private.api_request_revisions r,private.api_environment_revisions e where r.request_id=$2 and e.environment_id=$3 returning id`,[t.ws,request,environment,t.kiran.id]);
 approval=a.rows[0]!.id;
 await t.db.pg.query("insert into private.security_execution_grants values($1,$2,$3,now()+interval '1 day',null)",[t.ws,approval,t.asha.id]);
},30000);
afterEach(async()=>{await t?.db.pg.close();});
const decision=async(user:typeof t.asha,workspace=t.ws)=>(await t.db.as<{out:{decision:string}}>(user,'select public.security_execution_decision($1,$2) as out',[workspace,approval]))[0]!.out.decision;
it('T01 no implicit administrator execute; only the explicitly granted Executor can run',async()=>{
 expect(await decision(t.asha)).toBe('ALLOW');expect(await decision(t.ravi)).toBe('DENY');
 await t.db.pg.query("update private.security_execution_roles set role='viewer' where user_id=$1",[t.asha.id]);
 expect(await decision(t.asha)).toBe('DENY');
});
it('T08 checks current revision, environment and revocation before any managed use',async()=>{
 await t.db.pg.query("update private.api_environments set kind='production' where id=$1",[environment]);
 expect(await decision(t.asha)).toBe('DENY');
 await t.db.pg.query("update private.api_environments set kind='staging' where id=$1",[environment]);
 await t.db.pg.query('update private.security_execution_grants set revoked_at=now()');
 expect(await decision(t.asha)).toBe('DENY');
});
it('T16 denies another tenant and a removed actor with an existing session',async()=>{
 const [beta]=await t.db.as<{id:string}>(t.sam,"select public.create_workspace('Beta') as id");
 expect(await decision(t.asha,beta!.id)).toBe('DENY');expect(await decision(t.sam)).toBe('DENY');
 await t.db.pg.query('delete from public.workspace_members where workspace_id=$1 and user_id=$2',[t.ws,t.asha.id]);
 expect(await decision(t.asha)).toBe('DENY');
});
it('Executor cannot edit or replace an approved request; approval rows are immutable',async()=>{
 await expect(t.db.as(t.asha,"select public.api_rename_request($1,$2,'Changed')",[t.ws,request])).rejects.toThrow(/role_denied/);
 await expect(t.db.pg.query("update private.security_execution_approvals set url='https://other.fixture.test/'")).rejects.toThrow(/approval_immutable/);
 await expect(t.db.as(t.asha,'select * from private.security_execution_grants')).rejects.toThrow(/permission denied/);
});
