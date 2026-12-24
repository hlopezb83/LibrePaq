import {spyOn} from 'bun:test';
import * as cloud from '../src/lib/supabase';
import * as demo from '../src/lib/sandbox/guest-demo-mode';
import {withLocalQueries} from './supabase-lecturas-locales';

export async function consultarDocumento(response: (body: Record<string,unknown>) => object, run:()=>Promise<void>) {
  const online=spyOn(cloud,'isCloudBackendActive').mockReturnValue(true);
  const guest=spyOn(demo,'isGuestDemoMode').mockReturnValue(false);
  try {
    await withLocalQueries((url,init)=>{
      if(!url.pathname.endsWith('/rpc/exercise_documents')) throw Error(url.pathname);
      const {p_data}=JSON.parse(String(init?.body));
      return Response.json({...p_data,...response(p_data)});
    },run);
  } finally { guest.mockRestore(); online.mockRestore(); }
}
