export type EvidenceStore = 'object'|'metadata'|'index'|'cache'|'temp';
export interface EvidenceCleanupJob { evidence_id:string; workspace_id:string; object_path:string; lease:string; confirmed:EvidenceStore[] }
export interface EvidenceCleanupPorts {
  claim(workspaceId:string):Promise<EvidenceCleanupJob|null>;
  /** Must be idempotent. Runs under a separate maintenance identity, not a general worker key. */
  remove(store:EvidenceStore,job:EvidenceCleanupJob):Promise<void>;
  acknowledge(job:EvidenceCleanupJob,store:EvidenceStore,ok:boolean):Promise<void>;
}
export type EvidenceMaintenanceRpc = (name:string,args:Record<string,unknown>)=>Promise<unknown>;
/** The caller supplies a client authenticated as bhramastra_retention_maintenance.
 * No general execution worker or browser can invoke these SQL functions. */
export function rpcEvidenceCleanup(rpc:EvidenceMaintenanceRpc,stores:Record<Exclude<EvidenceStore,'metadata'>,(job:EvidenceCleanupJob)=>Promise<void>>):EvidenceCleanupPorts {
  return {
    async claim(workspaceId) {
      const out=await rpc('security_evidence_cleanup_claim',{p_workspace:workspaceId});
      if(out===null)return null;
      if(!out || typeof out!=='object')throw new Error('cleanup_contract_invalid');
      const row=out as Record<string,unknown>;
      if(typeof row.evidence_id!=='string'||typeof row.workspace_id!=='string'||typeof row.object_path!=='string'||typeof row.lease!=='string'||!Array.isArray(row.confirmed)
        ||row.confirmed.some(v=>!['object','metadata','index','cache','temp'].includes(String(v))))throw new Error('cleanup_contract_invalid');
      return row as unknown as EvidenceCleanupJob;
    },
    async remove(store,job) {
      // SQL acknowledgement removes known artifact metadata atomically. All external stores
      // require explicit configured adapters; none silently reports successful deletion.
      if(store!=='metadata')await stores[store](job);
    },
    async acknowledge(job,store,ok) {
      await rpc('security_evidence_cleanup_ack',{p_workspace:job.workspace_id,p_id:job.evidence_id,p_lease:job.lease,p_store:store,p_ok:ok});
    },
  };
}
/** One scoped job per tick. SQL preserves its deletion intent until every store confirms. */
export async function reconcileEvidence(workspaceId:string,ports:EvidenceCleanupPorts):Promise<'idle'|'pending'|'complete'> {
  const job=await ports.claim(workspaceId);
  if(!job) return 'idle';
  if(job.workspace_id!==workspaceId) throw new Error('cleanup_scope_mismatch');
  for(const store of ['object','metadata','index','cache','temp'] as const) {
    if(job.confirmed.includes(store)) continue;
    try { await ports.remove(store,job); }
    catch { await ports.acknowledge(job,store,false); return 'pending'; }
    await ports.acknowledge(job,store,true);
  }
  return 'complete';
}
