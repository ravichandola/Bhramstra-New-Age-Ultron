// @vitest-environment node
import {expect,it} from 'vitest';
import {fakeResolver,fakeTransport} from '../gateway/fakes.ts';
import {createManagedNetwork} from './executionNetwork.ts';
it('pins the public connection and refuses every credentialed redirect',async()=>{
 const inner=fakeTransport();const dns=fakeResolver();
 const network=createManagedNetwork(inner.transport,dns.resolver,async()=>true);
 expect(await network.checkDestination('https://example.com/',new AbortController().signal)).toBe(true);
 expect(await network.send({url:'https://example.com/',method:'GET',headers:[['Authorization','synthetic-only']]},
  {signal:new AbortController().signal,redirects:false,maxResponseBytes:100})).toBe('ok');
 expect(await inner.calls[0]!.options.checkRedirect('/other',1)).toEqual({ok:false,reason:'too_many_redirects'});
 expect(inner.calls[0]!.options.destination.hostname).toBe('example.com');
});
