import type { ManagedDispatch } from '../../../packages/api-contracts/src/executionPolicy.ts';
import type { ManagedExecutionPorts } from './executionBroker.ts';

type Rpc = (name: string,args: Record<string,unknown>) => Promise<unknown>;
/** Caller-scoped client only. Resolution is supplied by the paired device; no device value enters an RPC. */
export function createManagedDispatchRepository(rpc: Rpc): Pick<ManagedExecutionPorts,'load'|'authorize'|'finish'> {
 const snapshots=new Map<string,string>();
 return {
  async load(id){
   const result=await rpc('security_dispatch_claim',{p_job:id});
   if(!result||typeof result!=='object')return null;
   const job=result as ManagedDispatch;
   if(job.id!==id||!job.approval||typeof job.actorId!=='string'||typeof job.workerId!=='string')return null;
   snapshots.set(id,JSON.stringify(job));return job;
  },
  async authorize(job){
   const result=await rpc('security_dispatch_check',{p_job:job.id});
   return result!==null&&snapshots.has(job.id)&&JSON.stringify(result)===snapshots.get(job.id)&&JSON.stringify(job)===snapshots.get(job.id);
  },
  async finish(id,result){
   try{await rpc('security_dispatch_finish',{p_job:id,p_outcome:result.outcome,p_fields:result.outcome==='completed'?result.fields:{}});}
   finally{snapshots.delete(id);}
  },
 };
}
