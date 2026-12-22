// @vitest-environment node
import { describe,expect,it,vi } from 'vitest';
import { executeManagedJob,type ManagedExecutionPorts } from './executionBroker.ts';
import type { ManagedDispatch } from '../../../packages/api-contracts/src/executionPolicy.ts';
const marker='synthetic-payment-fixture-only';
function fixture() {
 const job:ManagedDispatch={id:'job',actorId:'asha',workerId:'paired-local',approval:{id:'approved7',workspaceId:'alpha',requestId:'order',requestRevision:7,
 environmentId:'staging',environmentRevision:1,policyVersion:1,method:'GET',url:'https://payment.fixture.test/orders',secretName:'PAYMENT_STAGING',
 injectionHeader:'Authorization',injectionPrefix:'Bearer ',outputEnums:{status:['ok']}}};
 const sink:unknown[]=[];
 const ports:ManagedExecutionPorts={load:vi.fn(async()=>job),authorize:vi.fn(async()=>true),checkDestination:vi.fn(async()=>true),secret:vi.fn(async()=>({value:marker,version:'v2'})),
 send:vi.fn(async()=>JSON.stringify({status:'ok',echo:marker,headers:{Authorization:marker}})),finish:vi.fn(async(...args)=>{sink.push(args);})};
 return {job,ports,sink};
}
describe('credentialed managed broker',()=>{
 it('T21 denies disallowed outbound destinations before resolving the credential',async()=>{
 const f=fixture();f.ports.checkDestination=vi.fn(async()=>false);
 expect(await executeManagedJob('job',f.ports,new AbortController().signal)).toEqual({outcome:'blocked',reason:'destination_denied'});
 expect(f.ports.secret).not.toHaveBeenCalled();expect(f.ports.send).not.toHaveBeenCalled();
 });
 it('T07 sends the exact synthetic credential and persists approved finite output only',async()=>{
 const {ports,sink}=fixture();
 expect(await executeManagedJob('job',ports,new AbortController().signal)).toEqual({outcome:'completed',fields:{status:'ok'}});
 expect(ports.send).toHaveBeenCalledWith({url:'https://payment.fixture.test/orders',method:'GET',headers:[['Authorization',`Bearer ${marker}`]]},expect.objectContaining({redirects:false,maxResponseBytes:65536}));
 expect(JSON.stringify(sink)).not.toContain(marker);
 expect(JSON.stringify(sink)).not.toContain('Authorization');
 });
 it('T08 denies changed template before resolution and revocation again before handoff',async()=>{
 const f=fixture();f.job.approval.url='http://payment.fixture.test/orders';
 expect(await executeManagedJob('job',f.ports,new AbortController().signal)).toMatchObject({outcome:'blocked'});
 expect(f.ports.secret).not.toHaveBeenCalled();
 const r=fixture();r.ports.authorize=vi.fn(async(_job,phase)=>phase!=='dispatch');
 expect(await executeManagedJob('job',r.ports,new AbortController().signal)).toMatchObject({outcome:'blocked'});
 expect(r.ports.send).not.toHaveBeenCalled();
 });
 it('T07 suppresses even an approved output field if endpoint substitutes a secret',async()=>{
 const f=fixture();f.ports.send=vi.fn(async()=>JSON.stringify({status:marker}));
 expect(await executeManagedJob('job',f.ports,new AbortController().signal)).toEqual({outcome:'completed',fields:{}});
 expect(JSON.stringify(f.sink)).not.toContain(marker);
 });
 it('denies provider outage and marks ambiguous writes without retry or arbitrary exception text',async()=>{
 const f=fixture();f.ports.secret=vi.fn(async()=>{throw new Error(marker);});
 expect(await executeManagedJob('job',f.ports,new AbortController().signal)).toEqual({outcome:'blocked',reason:'provider_unavailable'});
 expect(f.ports.send).not.toHaveBeenCalled();
 const r=fixture();r.ports.send=vi.fn(async()=>{throw new Error(marker);});
 expect(await executeManagedJob('job',r.ports,new AbortController().signal)).toEqual({outcome:'needs_attention',reason:'dispatch_ambiguous'});
 expect(r.ports.send).toHaveBeenCalledTimes(1);
 expect(JSON.stringify(r.sink)).not.toContain(marker);
 });
 it('does not let an unavailable audit/persistence sink report success',async()=>{
 const f=fixture();f.ports.finish=async()=>{throw new Error('audit_unavailable');};
 await expect(executeManagedJob('job',f.ports,new AbortController().signal)).rejects.toThrow('audit_unavailable');
 });
});
