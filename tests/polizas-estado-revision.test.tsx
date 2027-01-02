import { expect, spyOn, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import * as session from '../src/context/CompanyContext';
import * as backend from '../src/lib/supabase';
import * as review from '../src/lib/bank-review';
import * as impact from '../src/lib/aviso-cruces';
import * as ratify from '../src/lib/ratificacion-add';
import * as bank from '../src/lib/supabase/supabase-bank-helpers';
import * as source from '../src/lib/librecarga/recepcion-bancaria';
import { localApiClient } from '../src/lib/api-client';
import { supabaseCloudApi } from '../src/lib/supabase/supabase-client-facade';
import { CruceDePoliza } from '../src/views/polizas/CruceDePoliza';
import { PolizaCardItem } from '../src/views/polizas/PolizaCardItem';
import { RatificacionAdd } from '../src/views/polizas/RatificacionAdd';
import { UltimoContacto } from '../src/views/librecarga/BancosOrigen';
import { conPantalla } from './piloto-dom';
import { screenState } from './fiscal-bancos-render';
import { button, visible } from './recepcion-bancaria-datos';
import { data, entry, scope } from './conciliacion-contexto-datos';
import { SAMPLE_RECON } from './fiscal-bancos-datos';

const journal={...entry,movements:entry.movements.map((m,i)=>i ? {...m,accountId:scope.account,
  accountName:data.account.name,accountCode:data.account.code} : {...m,accountCode:'601-01-001'})};
const proof={name:'Revisor de prueba',at:'2026-11-05T12:00:00Z',actor:scope.actor,reason:'Cotejo de póliza',evidence:'Doc. 7'};
const preview:ratify.AddRatification={company:scope.company,id:entry.id,number:entry.folio,kind:entry.tipo,
  year:entry.ejercicio,period:entry.periodo,date:entry.fecha,concept:entry.concepto,uuid:entry.cfdiUuid,issue:null,
  revision:'1'.repeat(64),bankCount:0,proof,lines:journal.movements.map(m=>({code:m.accountCode,name:m.accountName,
    debit:m.cargo,credit:m.abono}))};
const model=()=>({...screenState(()=>session.useCompany()),actorId:scope.actor,activeCompanyId:scope.company,
  effectiveCompanyRole:'CONTADOR' as const,isRoleResolving:false,isReadOnlyClient:false,isReadOnlySupportMode:false});
const zero={status:'verified' as const,company:scope.company,journal:entry.id,
  individual:0,grouped:0,otherJournals:0,revision:'0'.repeat(64)};
const noop=()=>{};

test('La ficha exacta conserva los faltantes históricos, abre la constancia de la versión actual y distingue el banco pendiente',async()=>{
  const ctx=model();
  const read=spyOn(ratify,'requestRatification').mockResolvedValue(preview);
  const spies=[read,spyOn(session,'useOptionalCompany').mockReturnValue(ctx),
    spyOn(ratify,'canConsultRatification').mockReturnValue(true),
    spyOn(review,'checkReviewMode').mockReturnValue(false),
    spyOn(impact,'consultarCruces').mockResolvedValue(zero)];
  try {
    await conPantalla(async p=>{
      await p.render(<PolizaCardItem pol={journal} isExpanded compactMode={false} isExactMatch isPeriodLocked={false}
        copiedPolizaId={null} confirmDeleteId={null} onToggleExpand={noop} onCopyPoliza={noop} onDuplicate={noop}
        onEdit={noop} onConfirmDelete={noop} onCancelDelete={noop} onRequestDelete={noop} onOpenLedger={noop}/>);
      await visible(p,'Constancia vigente de esta versión');
      await visible(p,'Por conciliar');
      expect(p.root.textContent).toContain('Aprobación histórica');
      expect(p.root.textContent).toContain('Faltan el responsable y la fecha.');
      expect(p.root.textContent).not.toContain('Revisar y ratificar');
      read.mockResolvedValue({...preview,proof:null});
      await p.click(button(p,'Volver a consultar'));
      await visible(p,'Pendiente de ratificación');
      expect(p.root.textContent).not.toContain('Ver constancia');
      read.mockResolvedValue(preview);
      await visible(p,'Volver a consultar');
      await p.click(button(p,'Volver a consultar'));
      await visible(p,'Ver constancia');
      await p.click(button(p,'Ver constancia'));
      await visible(p,proof.evidence);
      expect(p.root.querySelector('dialog input')).toBeNull();
      expect(read.mock.calls.every(args=>args[1]===undefined)).toBe(true);
    });
  } finally {spies.forEach(s=>s.mockRestore());}
});

test('La ratificación respeta rol, versión, empresa y periodo. En la lista no hay consultas automáticas',async()=>{
  const ctx=model();
  const current=spyOn(session,'useOptionalCompany').mockReturnValue(ctx);
  const read=spyOn(ratify,'requestRatification').mockResolvedValue({...preview,proof:null});
  const spies=[current,read,spyOn(ratify,'canConsultRatification').mockReturnValue(true)];
  try {
    await conPantalla(async p=>{
      const render=(consult=true,locked=false)=>p.render(<RatificacionAdd pol={journal} locked={locked} consult={consult}/>);
      await render(false);
      expect(read).not.toHaveBeenCalled();
      await render();
      await visible(p,'Pendiente de ratificación');
      await p.click(button(p,'Revisar y ratificar'));
      await visible(p,'Referencia de la evidencia');
      await render(true,true);
      await visible(p,'periodo de la póliza está cerrado');
      expect(p.root.textContent).not.toContain('Revisar y ratificar');
      read.mockResolvedValue({...preview,number:entry.folio+1});
      await render();
      await visible(p,'La póliza cambió');
      expect(p.root.textContent).not.toContain('Constancia vigente');
      current.mockReturnValue({...ctx,effectiveCompanyRole:'AUXILIAR'});
      await render();
      expect(p.root.textContent).toContain('Consulta a Contabilidad');
      expect(p.root.querySelector('button')).toBeNull();
      current.mockReturnValue({...ctx,activeCompanyId:'otra'});
      await render();
      expect(p.root.querySelector('button')).toBeNull();
      current.mockReturnValue(ctx);
      read.mockRejectedValue(Error('RATIFY_ACCESS'));
      await render();
      await visible(p,'Sin verificar');
      expect(p.root.textContent).not.toContain('Pendiente de ratificación');
    });
  } finally {spies.forEach(s=>s.mockRestore());}
});

test('Una línea principal agrupada muestra el grupo y los folios visibles. El acceso denegado no equivale a pendiente',async()=>{
  const ctx=model();
  const line={...data.statementLines[2]!,companyId:scope.company,accountId:scope.account,matchedMovementId:'m1'};
  const book={...SAMPLE_RECON.bookMovements[0]!,polizaId:entry.id,movementId:'m1',isMatched:true,polizaFolio:'EGRESO #9'};
  const second={...book,polizaId:'otra',movementId:'m2',polizaFolio:'EGRESO #10'};
  const access=spyOn(review,'reviewAccess').mockResolvedValue({bank:true,legacy:false,review:true});
  const check=spyOn(impact,'consultarCruces').mockResolvedValue({...zero,grouped:1,otherJournals:1});
  const ids=['m1','m2'];
  const readers=[localApiClient,supabaseCloudApi].map(api=>spyOn(api,'getBankReconciliation').mockResolvedValue({
    ...data,statementLines:[line],bookMovements:[book,second]}));
  const spies=[access,check,spyOn(session,'useOptionalCompany').mockReturnValue(ctx),
    spyOn(backend,'isCloudBackendActive').mockReturnValue(true),spyOn(review,'checkReviewMode').mockReturnValue(true),
    spyOn(bank,'fetchActiveN1MatchedMap').mockResolvedValue({matchedIds:new Set(ids),byLineId:new Map([[line.id,ids]]),usdByLineId:new Map()}),
    spyOn(source,'receivedStatements').mockResolvedValue([]),...readers];
  try {
    await conPantalla(async p=>{
      await p.render(<CruceDePoliza pol={journal}/>);
      await visible(p,'Cruce agrupado');
      expect(p.root.textContent).toContain('1 póliza adicional vinculada');
      expect(p.root.textContent).toContain('EGRESO #9, EGRESO #10');
      expect(p.root.textContent).toContain('Total de la línea');
      expect(p.root.textContent).not.toContain('Banco conciliado');
      access.mockResolvedValue({bank:false,legacy:false,review:false});
      await p.click(button(p,'Volver a consultar'));
      await visible(p,'Sin acceso para verificar');
      expect(check).toHaveBeenCalledTimes(1);
      expect(p.root.textContent).not.toContain('EGRESO #10');
      expect(p.root.textContent).not.toContain('Por conciliar');
      access.mockResolvedValue({bank:true,legacy:false,review:true});
      for (const status of ['unavailable','denied','stale'] as const) {
        check.mockResolvedValue({status});
        await p.click(button(p,'Volver a consultar'));
        await visible(p,status==='unavailable'?'No se pudo verificar':status==='denied'?'Sin acceso':'Actualiza la ficha');
        expect(p.root.textContent).not.toContain('partidas conciliadas');
        expect(p.root.textContent).not.toContain('Ver cruce');
        expect(p.root.textContent).not.toContain('Por conciliar');
        expect(readers.reduce((sum,read)=>sum+read.mock.calls.length,0)).toBe(1);
      }
    });
  } finally {spies.forEach(s=>s.mockRestore());}
});

test('La cola de envío de LibreCarga distingue el dato desconocido de cero y de las pólizas registradas',()=>{
  const text=renderToStaticMarkup(<UltimoContacto status={{connected:true,suspended:false,paused:true,authorized:true,
    pilot:true,queued:null,failed:0,accounts:[],lastContactAt:proof.at,receivedAt:null}}/>).replace(/<[^>]*>/g,'');
  expect(text).toContain('Sin dato en cola y 0 con error');
  expect(text).toContain('Pólizas en LibrePaq');
  expect(text).toContain('revisa si ya tiene póliza');
});
