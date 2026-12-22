// @vitest-environment node
import {expect,it,vi} from 'vitest';
import {handleSecurityDownload,type EvidenceDownload} from './securityDownload.ts';
const path='00000000-0000-4000-8000-000000000001/evidence/10000000-0000-4000-8000-000000000001';
const req=()=>new Request('https://fixture.invalid',{method:'POST',headers:{authorization:'Bearer synthetic-token'},body:JSON.stringify({path})});
const decision:EvidenceDownload={id:'item',path,bucket:'workspace',mediaType:'text/plain',bytes:2};
it('downloads bytes only after current identity/scope authorization, with no signed URL or caching',async()=>{
  const authorize=vi.fn(async()=>decision);
  const response=await handleSecurityDownload(req(),{authorize,download:async()=>new Blob(['ok']),allowedOrigins:[]});
  expect(response.status).toBe(200);expect(await response.text()).toBe('ok');
  expect(authorize).toHaveBeenCalledTimes(2);expect(response.headers.get('cache-control')).toContain('no-store');
});
it('T16 blocks revocation during fetch and never echoes provider errors',async()=>{
  const authorize=vi.fn().mockResolvedValueOnce(decision).mockResolvedValueOnce(null);
  expect((await handleSecurityDownload(req(),{authorize,download:async()=>new Blob(['ok']),allowedOrigins:[]})).status).toBe(404);
  const response=await handleSecurityDownload(req(),{authorize:async()=>{throw new Error('synthetic-marker');},download:async()=>new Blob(),allowedOrigins:[]});
  expect(response.status).toBe(503);expect(await response.text()).not.toContain('synthetic-marker');
});
