import { expect, spyOn, test } from 'bun:test';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '../src/lib/database.types';
import * as backend from '../src/lib/supabase';
import * as session from '../src/context/CompanyContext';
import { RatificacionAdd } from '../src/views/polizas/RatificacionAdd';
import { requestRatification } from '../src/lib/ratificacion-add';
import { conPantalla } from './piloto-dom';
import { screenState } from './fiscal-bancos-render';
import { button, visible } from './recepcion-bancaria-datos';
import { entry, scope } from './conciliacion-contexto-datos';

const preview={id:entry.id,company:scope.company,kind:entry.tipo,number:entry.folio,date:entry.fecha,
  period:entry.periodo,year:entry.ejercicio,concept:'Pago de prueba',uuid:entry.cfdiUuid,
  bankCount:1,issue:null,proof:null,revision:'e'.repeat(64),
  lines:[{code:'701-10-001',name:'Comisiones',debit:250,credit:0},{code:'102-01-003',name:'Bancos',debit:0,credit:250}]};
const proof={actor:scope.actor,name:'Contador de prueba',at:'2026-12-27T16:00:00Z',
  reason:'Revisión bancaria',evidence:'Expediente de prueba'};
const input={confirmed:true,reason:proof.reason,evidence:proof.evidence,revision:preview.revision};
const args={company:scope.company,journal:entry.id,actor:scope.actor};

test('Ratificación de ADD · lectura, confirmación expresa, error de versión y constancia sin segunda firma',async()=>{
  let response:unknown=preview;
  let failure=false;
  const calls:unknown[]=[];
  const local=createClient<Database>('http://127.0.0.1:9','local',{
    auth:{persistSession:false,autoRefreshToken:false},
    global:{fetch:Object.assign(async (url:RequestInfo|URL,init?:RequestInit)=>{
      expect(new URL(String(url)).pathname).toBe('/rest/v1/rpc/erp_add_ratification');
      calls.push(JSON.parse(String(init?.body)));
      return failure ? Response.json({message:'RATIFY_STALE'},{status:400}) : Response.json(response);
    },{preconnect:()=>{}})},
  });
  const ctx={...screenState(()=>session.useCompany()),actorId:scope.actor,activeCompanyId:scope.company,
    effectiveCompanyRole:'CONTADOR' as const,isRoleResolving:false,isReadOnlyClient:false,isReadOnlySupportMode:false};
  const account=spyOn(session,'useOptionalCompany').mockReturnValue(ctx);
  const cloud=spyOn(backend,'isCloudBackendActive').mockReturnValue(true);
  const client=spyOn(backend,'getRequiredSupabase').mockReturnValue(local);
  try {
    await conPantalla(async p=>{
      const render=(locked=false)=>p.render(<RatificacionAdd pol={entry} locked={locked}/>);
      const send=()=>button(p,'Ratificar aprobación');
      const fill=async()=>{
        const fields=p.root.querySelectorAll('dialog input');
        expect(fields).toHaveLength(3);
        await p.cambiar(fields[0]!,proof.reason);
        await p.cambiar(fields[1]!,proof.evidence);
        expect(send().disabled).toBe(true);
        await p.click(fields[2]!);
        expect(send().disabled).toBe(false);
      };
      account.mockReturnValue({...ctx,effectiveCompanyRole:'AUXILIAR'});
      await render();
      expect(p.root.textContent).toBe('');
      account.mockReturnValue(ctx);
      await render(true);
      await p.click(button(p,'Consultar ratificación'));
      await visible(p,'periodo de la póliza está cerrado');
      expect(p.root.querySelector('input')).toBeNull();
      await render();
      await p.click(button(p,'Revisar y ratificar'));
      await visible(p,'Comisiones');
      await fill();
      await p.click(button(p,'Cancelar'));
      expect(calls).toHaveLength(2);
      await p.click(button(p,'Revisar y ratificar'));
      await visible(p,'Comisiones');
      expect(send().disabled).toBe(true);
      await fill();
      failure=true;
      await p.click(send());
      await visible(p,'La póliza cambió');
      failure=false;
      await p.click(button(p,'Volver a consultar'));
      await visible(p,'Comisiones');
      await fill();
      response={...preview,proof};
      await p.click(send());
      await visible(p,'Ratificación registrada');
      expect(p.root.textContent).toContain(proof.evidence);
      expect(p.root.textContent).toContain(proof.name);
      expect(p.root.querySelector('input')).toBeNull();
      expect(calls.at(-1)).toEqual({p_company:scope.company,p_journal:entry.id,p_actor:scope.actor,p_confirm:input});
      account.mockReturnValue({...ctx,activeCompanyId:'otra'});
      await render();
      expect(p.root.textContent).toBe('');
    });
    response={...preview,id:'otra'};
    await expect(requestRatification(args)).rejects.toThrow('RATIFY_SCOPE');
    response={...preview,proof:{...proof,actor:'otro'}};
    await expect(requestRatification(args,input)).rejects.toThrow('RATIFY_SCOPE');
    cloud.mockReturnValue(false);
    await expect(requestRatification(args)).rejects.toThrow('RATIFY_ACCESS');
  } finally { account.mockRestore();cloud.mockRestore();client.mockRestore(); }
});
