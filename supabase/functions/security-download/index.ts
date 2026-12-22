import { createClient } from 'npm:@supabase/supabase-js@2';
import { handleSecurityDownload, EvidenceIdentityInvalid } from '../_shared/securityDownload.ts';

const url=Deno.env.get('SUPABASE_URL')!;
const key=Deno.env.get('SUPABASE_ANON_KEY')!;
const storage=createClient(url,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
const allowedOrigins=(Deno.env.get('SECURITY_ALLOWED_ORIGINS')??'').split(',').filter(Boolean);
Deno.serve(req=>handleSecurityDownload(req,{
  allowedOrigins,
  async authorize(token,path) {
    const user=createClient(url,key,{global:{headers:{Authorization:`Bearer ${token}`}},auth:{persistSession:false,autoRefreshToken:false}});
    const identity=await user.auth.getUser(token);
    if(identity.error || !identity.data.user) throw new EvidenceIdentityInvalid();
    const {data,error}=await user.rpc('security_evidence_authorize',{p_path:path});
    if(error) throw new Error('authorization_unavailable');
    return data;
  },
  async download(bucket,path) {
    const {data,error}=await storage.storage.from(bucket).download(path);
    if(error || !data) throw new Error('storage_unavailable');
    return data;
  },
}));
