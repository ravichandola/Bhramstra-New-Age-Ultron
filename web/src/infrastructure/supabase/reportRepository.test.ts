// @vitest-environment node
import {expect,it,vi} from 'vitest';
import {supabaseReportRepository} from './reportRepository';
import type {ClientProvider} from './client';
const EVIDENCE='11111111-1111-1111-1111-111111111111/evidence/22222222-2222-2222-2222-222222222222';
it('rechecks each evidence read through the gateway and refuses a revoked second read',async()=>{
  const invoke=vi.fn().mockResolvedValueOnce({data:new Blob(['ok']),response:new Response(null,{headers:{'x-evidence-content-type':'text/plain'}}),error:null})
    .mockResolvedValueOnce({data:null,error:{message:'synthetic-marker'}});
  const repo=supabaseReportRepository((()=>({functions:{invoke}})) as unknown as ClientProvider);
  expect(await repo.fileText(EVIDENCE)).toBe('ok');
  await expect(repo.fileText(EVIDENCE)).rejects.toThrow(/unavailable/);
  expect(invoke).toHaveBeenCalledTimes(2);
});

it('reads shared scan reports and screenshots straight from storage, not the evidence gateway',async()=>{
  const invoke=vi.fn();
  const download=vi.fn().mockResolvedValue({data:new Blob(['<html>']),error:null});
  const createSignedUrl=vi.fn().mockResolvedValue({data:{signedUrl:'https://signed'},error:null});
  const repo=supabaseReportRepository((()=>({functions:{invoke},storage:{from:()=>({download,createSignedUrl})}})) as unknown as ClientProvider);
  const path='11111111-1111-1111-1111-111111111111/scans/r.html';
  expect(await repo.fileText(path)).toBe('<html>');
  expect(await repo.fileText(path)).toBe('<html>');
  expect(download).toHaveBeenCalledTimes(1);
  expect(await repo.fileLink(path)).toBe('https://signed');
  expect(invoke).not.toHaveBeenCalled();
});
