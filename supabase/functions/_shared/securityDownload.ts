export interface EvidenceDownload {
  id: string; path: string; bucket: 'workspace'; mediaType: string; bytes: number;
}
export interface SecurityDownloadDeps {
  /** Verifies identity with Auth and invokes the scoped SQL authorization under that user's JWT. */
  authorize(token: string, path: string): Promise<EvidenceDownload | null>;
  /** Trusted Storage port; never signs a bearer URL. */
  download(bucket: 'workspace', path: string): Promise<Blob>;
  allowedOrigins: readonly string[];
}
const media = new Set(['application/json','text/plain','image/png','image/jpeg']);
export class EvidenceIdentityInvalid extends Error { constructor(){super('unauthenticated');} }
async function boundedBody(req:Request):Promise<string> {
  if(!req.body) return '';
  const reader=req.body.getReader();const chunks:Uint8Array[]=[];let total=0;
  try { for(;;) { const {done,value}=await reader.read();if(done)break;total+=value.byteLength;
    if(total>1024){await reader.cancel();throw new Error('body_too_large');} chunks.push(value);
  }} finally {reader.releaseLock();}
  const data=new Uint8Array(total);let at=0;for(const chunk of chunks){data.set(chunk,at);at+=chunk.byteLength;}
  return new TextDecoder().decode(data);
}
const error = (status: number) => new Response(JSON.stringify({ code: status===404?'not_found':status===401?'unauthenticated':'unavailable' }), {
  status, headers: { 'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff' },
});
export async function handleSecurityDownload(req: Request, deps: SecurityDownloadDeps): Promise<Response> {
  const origin=req.headers.get('origin');
  if (origin && !deps.allowedOrigins.includes(origin)) return error(404);
  const cors = origin ? { 'access-control-allow-origin':origin, 'vary':'Origin' } : {};
  if(req.method==='OPTIONS') return new Response(null,{status:204,headers:{...cors,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'authorization, content-type, apikey, x-client-info'}});
  if(req.method!=='POST') return error(405);
  const token=req.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9._~-]+)$/)?.[1];
  if(!token) return error(401);
  try {
    const text=await boundedBody(req);
    if(text.length>1024) return error(404);
    const body:unknown=JSON.parse(text);
    const path=body && typeof body==='object' ? (body as Record<string,unknown>).path : undefined;
    if(typeof path!=='string' || !/^[a-f0-9-]{36}\/evidence\/[a-f0-9-]{36}$/.test(path)) return error(404);
    const decision=await deps.authorize(token,path);
    if(!decision) return error(404);
    if(decision.path!==path || decision.bucket!=='workspace' || !media.has(decision.mediaType) || decision.bytes<0 || decision.bytes>8388608) return error(503);
    const data=await deps.download(decision.bucket,decision.path);
    if(data.size!==decision.bytes || data.size>8388608) return error(503);
    // Do not release downloaded bytes after a revocation/expiry during the object fetch.
    const current=await deps.authorize(token,path);
    if(!current || current.id!==decision.id || current.path!==path || current.mediaType!==decision.mediaType || current.bytes!==decision.bytes) return error(404);
    return new Response(data,{headers:{...cors,'content-type':'application/octet-stream','x-evidence-content-type':decision.mediaType,'access-control-expose-headers':'x-evidence-content-type','content-length':String(data.size),
      'cache-control':'private, no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'; sandbox",
      'content-disposition':'attachment; filename="evidence"'}});
  } catch (failure) { return error(failure instanceof EvidenceIdentityInvalid?401:503); }
}
