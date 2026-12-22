// @vitest-environment node
import {expect,it,vi} from 'vitest';
import {supabaseReportRepository} from './reportRepository';
import type {ClientProvider} from './client';
it('rechecks each report read through the gateway and refuses a revoked second read',async()=>{
  const invoke=vi.fn().mockResolvedValueOnce({data:new Blob(['ok']),response:new Response(null,{headers:{'x-evidence-content-type':'text/plain'}}),error:null})
    .mockResolvedValueOnce({data:null,error:{message:'synthetic-marker'}});
  const repo=supabaseReportRepository((()=>({functions:{invoke}})) as unknown as ClientProvider);
  expect(await repo.fileText('opaque')).toBe('ok');
  await expect(repo.fileText('opaque')).rejects.toThrow(/unavailable/);
  expect(invoke).toHaveBeenCalledTimes(2);
});
