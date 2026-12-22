// @vitest-environment node
import {expect,it,vi} from 'vitest';
import {reconcileEvidence,rpcEvidenceCleanup,type EvidenceCleanupJob} from './evidenceCleanup.ts';
it('T20 retries only unconfirmed stores and records an outage without raw exception text',async()=>{
  const job:EvidenceCleanupJob={evidence_id:'item',workspace_id:'alpha',object_path:'opaque',lease:'lease',confirmed:['object']};
  const acknowledge=vi.fn(async()=>{});
  const remove=vi.fn(async()=>{throw new Error('synthetic-marker');});
  expect(await reconcileEvidence('alpha',{claim:async()=>job,remove,acknowledge})).toBe('pending');
  expect(remove).toHaveBeenCalledWith('metadata',job);
  expect(acknowledge).toHaveBeenCalledWith(job,'metadata',false);
  expect(JSON.stringify(acknowledge.mock.calls)).not.toContain('synthetic-marker');
  await expect(reconcileEvidence('beta',{claim:async()=>job,remove,acknowledge})).rejects.toThrow('scope_mismatch');
});
it('uses the scoped maintenance RPC adapter and completes every required store',async()=>{
  const job:EvidenceCleanupJob={evidence_id:'item',workspace_id:'alpha',object_path:'opaque',lease:'lease',confirmed:[]};
  const rpc=vi.fn(async(name:string)=>name==='security_evidence_cleanup_claim'?job:null);
  const remove=vi.fn(async()=>{});
  expect(await reconcileEvidence('alpha',rpcEvidenceCleanup(rpc,{object:remove,index:remove,cache:remove,temp:remove}))).toBe('complete');
  expect(remove).toHaveBeenCalledTimes(4);
  expect(rpc).toHaveBeenCalledWith('security_evidence_cleanup_ack',{p_workspace:'alpha',p_id:'item',p_lease:'lease',p_store:'metadata',p_ok:true});
});
