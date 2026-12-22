import { checkDestination, type Resolver } from '@bhramastra/api-core';
import type { PinnedTransport } from '../gateway/ports.ts';
import { createGuardedTransport } from '../gateway/guardedTransport.ts';
import type { ManagedExecutionPorts } from './executionBroker.ts';

/** Managed calls never follow redirects. DNS is checked before resolution and pinned again at handoff. */
export function createManagedNetwork(inner: PinnedTransport, resolver: Resolver, reauthorize: () => Promise<boolean>): Pick<ManagedExecutionPorts,'checkDestination'|'send'> {
 const guarded=createGuardedTransport({resolver,reauthorize,inner:{...inner,send:(request,options)=>inner.send(request,{
  ...options,checkRedirect:async()=>({ok:false,reason:'too_many_redirects'}),
 })}});
 return {
  checkDestination:async(url,signal)=>{try{return new URL(url).protocol==='https:'&&(await checkDestination(url,resolver,{signal})).ok;}catch{return false;}},
  async send(request,options){
   const timeouts={connectMs:5_000,headersMs:10_000,totalMs:15_000};
   const signal=AbortSignal.any([options.signal,AbortSignal.timeout(timeouts.totalMs)]);
   const result=await guarded.send({...request,settings:{followRedirects:false,maxRedirects:0,timeouts}},
    {signal,deadlines:timeouts,onSent:()=>undefined});
   if(result.outcome!=='response')throw new Error('transport_unavailable');
   if(!result.body)return '';
   const reader=result.body.getReader();let bytes=0;const chunks:Uint8Array[]=[];
   try{
    while(true){
     const next=await reader.read();if(next.done)break;
     bytes+=next.value.byteLength;if(bytes>options.maxResponseBytes)throw new Error('response_limit');
     chunks.push(next.value);
    }
    return Buffer.concat(chunks).toString('utf8');
   }finally{await reader.cancel().catch(()=>undefined);reader.releaseLock();}
  },
 };
}
