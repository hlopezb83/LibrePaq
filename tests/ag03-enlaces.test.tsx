import { expect, spyOn, test } from 'bun:test';
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from '@tanstack/react-router';
import * as session from '../src/context/CompanyContext';
import { localApiClient } from '../src/lib/api-client';
import { supabaseCloudApi } from '../src/lib/supabase/supabase-client-facade';
import * as inbox from '../src/lib/librecarga/recepcion-bancaria';
import * as review from '../src/lib/bank-review';
import * as impact from '../src/lib/aviso-cruces';
import { EnlacePolizaCfdi } from '../src/views/cfdi/EnlacePolizaCfdi';
import { DocumentoBancario } from '../src/views/librecarga/DocumentoBancario';
import { CruceDePoliza } from '../src/views/polizas/CruceDePoliza';
import { screenState } from './fiscal-bancos-render';
import { SAMPLE_RECON } from './fiscal-bancos-datos';
import { conPantalla } from './piloto-dom';
import { button, visible } from './recepcion-bancaria-datos';
import { data, entry, invoice, receipt, scope, source } from './conciliacion-contexto-datos';

const company = () => ({ ...screenState(() => session.useCompany()), activeCompanyId:scope.company, actorId:scope.actor });
const router = () => createRouter({routeTree:createRootRoute(),history:createMemoryHistory({initialEntries:['/']})});
const journal = {...entry, tipo:'INGRESO' as const, folio:11, movements:entry.movements.map((m,i)=>i ? m :
  {...m,accountId:scope.account,accountName:data.account.name,accountCode:data.account.code})};
const book = {...SAMPLE_RECON.bookMovements[0]!,polizaId:entry.id,movementId:'m0',isMatched:true};
const lines = data.statementLines.map((l,i)=>({...l,companyId:scope.company,accountId:scope.account,
  matchedMovementId:i===2 ? book.movementId : null}));
const posted = {...data,statementLines:lines,bookMovements:[book]};
const apis = [localApiClient,supabaseCloudApi];

test('Bóveda anual resuelve la póliza exacta por empresa sin usar el periodo de timbrado',async()=>{
  const ctx = company();
  const row = {...invoice,companyId:scope.company,polizaId:entry.id,polizaFolio:'INGRESO-11',fecha:'2026-11-03'};
  const r=router();
  const navigation=spyOn(r,'navigate').mockResolvedValue(undefined);
  let mode='ok';
  const spies=[navigation,
    spyOn(session,'useOptionalCompany').mockReturnValue(ctx),
    ...apis.map(api=>spyOn(api,'getPolizas').mockImplementation(async(c,y,m,id)=>{
      if(mode==='fail') throw Error('offline');
      if(c!==scope.company || y!==undefined || m!=='ALL' || id!==entry.id) return [];
      return mode==='ok' ? [journal] : [{...journal,companyId:'otra'}];
    })),
  ];
  try {
    await conPantalla(async p=>{
      await p.render(<RouterContextProvider router={r}><EnlacePolizaCfdi row={row}/></RouterContextProvider>);
      for(const action of ['fail','missing','ok']){
        mode=action;
        await p.click(button(p,'Abrir INGRESO-11'));
        if(mode!=='ok') {
          await visible(p,mode==='fail'?'No se pudo consultar':'no disponible');
          expect(navigation).not.toHaveBeenCalled();
        }
      }
      expect(navigation).toHaveBeenCalledTimes(1);
      expect(navigation.mock.calls[0]?.[0]).toMatchObject({
        to:'/polizas',search:{polizaId:journal.id,companyId:scope.company,search:'INGRESO #11',periodo:'10',ejercicio:'2026'},
      });
    });
  } finally {spies.forEach(s=>s.mockRestore());}
});

test('Consulta explícita de cruce y constancias, sin atribuir una aprobación por el total vinculado',async()=>{
  let reads=0, mode='empty';
  const ctx=company();
  const reviewSpy=spyOn(review,'reviewAccess').mockResolvedValue({bank:true,review:true,legacy:false});
  const spies=[
    reviewSpy,spyOn(session,'useOptionalCompany').mockReturnValue(ctx),
    spyOn(impact,'consultarCruces').mockImplementation(async ({company,journal})=>({
      status:'verified',company,journal,individual:mode==='empty'?0:1,grouped:0,otherJournals:0,revision:'a'.repeat(64)
    })),
    spyOn(review,'checkReviewMode').mockReturnValue(true),
    spyOn(inbox,'receivedLines').mockResolvedValue(source),
    spyOn(inbox,'receivedStatements').mockResolvedValue([[receipt]]),
    ...apis.flatMap(api=>[
      spyOn(api,'getBankReconciliation').mockImplementation(async()=>{
        reads++;
        if(mode==='error') throw Error('offline');
        if(mode==='duplicate')return {...posted,statementLines:[...lines,lines[2]!]};
        return mode==='empty'?data:posted;
      }),
      spyOn(api,'getPolizas').mockImplementation(async()=>mode==='signed'?
        [{...journal,approvedBy:'u',approvedAt:'2026-11-06'}]:[journal]),
    ]),
  ];
  try {
    await conPantalla(async p=>{
      const r=router();
      const view=(version:number)=><RouterContextProvider router={r}>
        <DocumentoBancario scope={scope} disabled={false} versions={[{...receipt,posted:1,version}]}/>
        <CruceDePoliza pol={journal} manual/>
      </RouterContextProvider>;
      await p.render(view(1));
      expect(reads).toBe(0);
      expect(p.root.textContent).not.toContain('aprobada vinculada');
      await p.click(button(p,'Consultar cruce'));
      await visible(p,'No se encontró un cruce');
      mode='error';
      await p.click(button(p,'Volver a consultar'));
      await visible(p,'No se pudo verificar');
      mode='ok';
      await p.click(button(p,'Volver a consultar'));
      await visible(p,'Ver cruce');
      await p.click(button(p,'Revisar constancias'));
      await visible(p,'Constancia pendiente');
      expect(p.root.querySelector('a[href*="polizaId"]')?.textContent).toBe('INGRESO #11');
      await p.click(button(p,'Ocultar constancias'));
      mode='signed';
      await p.render(view(2));
      await p.click(button(p,'Revisar constancias'));
      await visible(p,'Con responsable y fecha');
      mode='duplicate';
      await p.render(view(3));
      await p.click(button(p,'Revisar constancias'));
      await visible(p,'No se pudieron comprobar');
      ctx.isReadOnlySupportMode=true;
      await p.render(view(4));
      expect(p.root.textContent).not.toContain('Revisar constancias');
      expect(p.root.textContent).not.toContain('Ver cruce');
    });
  } finally {spies.forEach(s=>s.mockRestore());}
});
