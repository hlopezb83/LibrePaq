import { useBancosTabState } from '../src/views/fiscal-bancos/useBancosTabState';
import { useConciliacionTabActions } from '../src/views/fiscal-bancos/useConciliacionTabActions';
import { cruceDeEstado } from '../src/lib/cruce-entre-meses';
import * as verificacion from '../src/lib/supabase/supabase-bank-validation';
import { avisarCambioPoliza, recibirCambioPoliza } from '../src/lib/aviso-poliza';
import { matchesConciliacionQuery } from '../src/views/fiscal-bancos/useConciliacionFilters';
import { appendBlankDraftMovement } from '../src/views/polizas/polizaDirtyCheck';
import { toast } from 'sonner';
import { expect, spyOn, test } from 'bun:test';
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from '@tanstack/react-router';
import * as session from '../src/context/CompanyContext';
import { ToastProvider } from '../src/context/ToastContext';
import { UIModalProvider } from '../src/context/UIModalContext';
import { localApiClient } from '../src/lib/api-client';
import { supabaseCloudApi } from '../src/lib/supabase/supabase-client-facade';
import * as inbox from '../src/lib/librecarga/recepcion-bancaria';
import * as review from '../src/lib/bank-review';
import * as impact from '../src/lib/aviso-cruces';
import { focusedMatch, parseBankTarget, bankTargetSearch } from '../src/lib/consulta-bancaria';
import { CruceDePoliza } from '../src/views/polizas/CruceDePoliza';
import { ConsultaEstado } from '../src/views/fiscal-bancos/ConsultaEstado';
import { ConciliacionBancosTab } from '../src/views/fiscal-bancos/ConciliacionBancosTab';
import { possibleMatches } from '../src/views/fiscal-bancos/posiblesCruces';
import { bankProps, screenState } from './fiscal-bancos-render';
import { SAMPLE_RECON } from './fiscal-bancos-datos';
import { conPantalla } from './piloto-dom';
import { button, visible } from './recepcion-bancaria-datos';
import { data, entry, receipt, scope } from './conciliacion-contexto-datos';
import { PolizasView } from '../src/views/PolizasView';
import * as manager from '../src/views/polizas/usePolizasManager';

const book = {...SAMPLE_RECON.bookMovements[0]!, polizaId:entry.id, movementId:'mov-9',polizaFolio:'EGRESO #9',
  polizaEjercicio:entry.ejercicio,polizaPeriodo:entry.periodo};
const line = {...SAMPLE_RECON.statementLines[0]!,accountId:scope.account,companyId:scope.company};
const pair = {line:line.id,movement:book.movementId};
const posted = {...data, statementLines:[{...line,matchedMovementId:book.movementId,matchedPolizaFolio:book.polizaFolio}],
  bookMovements:[{...book,isMatched:true}]};
const journal = {...entry, movements: entry.movements.map((m,i)=>i ? {...m,id:book.movementId,
  accountCode:data.account.code,accountName:data.account.name,accountId:scope.account} : m)};
const router=()=>createRouter({routeTree:createRootRoute(),history:createMemoryHistory({initialEntries:['/']})});
const company = () => ({ ...screenState(()=>session.useCompany()), activeCompanyId:scope.company,actorId:scope.actor });

test('El enlace exige la pareja guardada aunque existan dos importes iguales', () => {
  const second = {...book,movementId:'mov-10'};
  const similar = {...data,statementLines:[line],bookMovements:[book,second,{...book,isMatched:true},
    {...book,abonoContable:0,cargoContable:250}]};
  expect(possibleMatches(similar).get(line.id)).toEqual([book,second]);
  expect(focusedMatch(similar,pair)).toBeNull();
  expect(focusedMatch(posted,{...pair,movement:second.movementId})).toBeNull();
  expect(focusedMatch({...posted,bookMovements:[...posted.bookMovements,second]},pair)?.bookMovements).toEqual(posted.bookMovements);
  expect(possibleMatches(posted).size).toBe(0);
  expect(parseBankTarget(bankTargetSearch(scope,receipt,receipt.bankId,pair).consultaBanco,'ajena')).toBeNull();
});

test('La póliza exacta enfoca su concepto y permite revisar el cruce autorizado sin editar', async () => {
  const model = screenState(manager.usePolizasManager);
  const linked = {id:entry.id,year:scope.year,period:scope.month,companyId:scope.company};
  const ctx = company();
  const verified = {status:'verified' as const,company:scope.company,journal:entry.id,individual:1,
    grouped:0,otherJournals:0,revision:'a'.repeat(64)};
  const check = spyOn(impact,'consultarCruces').mockResolvedValue(verified);
  const spies = [
    check,
    spyOn(manager,'usePolizasManager').mockReturnValue({...model,linked,polizas:[journal],filteredPolizas:[journal],
      isLoading:false,isError:false,searchQuery:'EGRESO #9'}),
    spyOn(session,'useOptionalCompany').mockReturnValue(ctx),
    spyOn(review,'checkReviewMode').mockReturnValue(true),
    spyOn(review,'reviewAccess').mockResolvedValue({bank:true,review:false,legacy:false}),
    spyOn(inbox,'receivedStatements').mockResolvedValue([[receipt]]),
    ...[localApiClient,supabaseCloudApi].map(api=>spyOn(api,'getBankReconciliation').mockResolvedValue(posted))
  ];
  try {
    await conPantalla(async p=>{
      const r=router();
      await p.render(<RouterContextProvider router={r}><UIModalProvider><ToastProvider>
        <PolizasView/>
      </ToastProvider></UIModalProvider></RouterContextProvider>);
      await visible(p,'Ver cruce');
      expect(document.activeElement?.tagName).toBe('H2');
      expect(p.root.querySelector('#polizas-search')).toBeNull();
      expect(p.root.textContent).toContain('Más acciones');
      expect(p.root.textContent).toContain('Faltan el responsable y la fecha');
      expect(p.root.textContent).toContain('1 de 2 partidas por clasificar');
      const sums = [...p.root.querySelectorAll('span')].find(el=>el.textContent==='Sumas iguales');
      expect(sums?.classList.contains('text-slate-600')).toBe(true);
      expect(sums?.querySelector('svg')).toBeNull();
      const a=p.root.querySelector<HTMLAnchorElement>('a[href*="consultaBanco"]')!;
      const raw=new URL(a.href).searchParams.get('consultaBanco')!;
      expect(parseBankTarget(raw,scope.company)?.cruce).toEqual(pair);
      await p.render(<RouterContextProvider router={r}><ConsultaEstado raw={raw} company={scope.company}
        activeMonth={11} activeYear={2026} actor={scope.actor} allowed accessError={false}/></RouterContextProvider>);
      await visible(p,'Mostrando el cruce seleccionado');
      expect(p.root.textContent).toContain('Mostrando el cruce seleccionado · $250.00 MXN');
      expect(p.root.textContent).toContain('Periodo activo noviembre');
      expect(p.root.textContent).toContain('Cruzado con Banco');
      expect(p.root.textContent).not.toContain('Desconciliar');
      expect(p.root.textContent).not.toContain('Busca por fecha');
      const link = p.root.querySelector<HTMLAnchorElement>('a[href*="polizaId"]')!;
      const destino = new URL(link.href).searchParams;
      expect(destino.get('companyId')).toBe(scope.company);
      expect(destino.get('polizaId')).toBe(entry.id);
      expect(link.target).toBe('_blank');
      await p.click(button(p,'Ver todo el estado'));
      expect(p.root.textContent).toContain('Busca por fecha');
      expect(p.root.querySelector('input[type=search]')).not.toBeNull();
      const bank=journal.movements[1]!;
      const split={...journal,movements:[...journal.movements,{...bank,id:'second'}]};
      check.mockResolvedValue({...verified,individual:2});
      const other={...posted.statementLines[0]!,id:'other',matchedMovementId:'second',cargoBanco:12};
      const both={...posted,statementLines:[...posted.statementLines,other],bookMovements:[
        ...posted.bookMovements,{...posted.bookMovements[0]!,movementId:'second',abonoContable:12}]};
      const readers=[localApiClient,supabaseCloudApi].map(api=>spyOn(api,'getBankReconciliation').mockResolvedValue(both));
      try {
        await p.render(<RouterContextProvider router={r}><CruceDePoliza pol={split}/></RouterContextProvider>);
        await visible(p,'2 de 2 partidas conciliadas');
        await p.esperar(()=>p.root.querySelectorAll('a[href*="consultaBanco"]').length===2);
        const anchors=Array.from(p.root.querySelectorAll<HTMLAnchorElement>('a'));
        const pairs=anchors.map(a=>parseBankTarget(new URL(a.href).searchParams.get('consultaBanco')!,scope.company)?.cruce);
        expect(pairs).toEqual([pair,{line:'other',movement:'second'}]);
      }finally{readers.forEach(s=>s.mockRestore());}
      await p.render(<CruceDePoliza pol={{...journal,companyId:'ajena'}}/>);
      expect(p.root.textContent).toBe('');
    });
  } finally { spies.forEach(s=>s.mockRestore()); }
});

test('Seleccionar no registra nada. Solo la confirmación manual muestra el resultado',async()=>{
  const ctx = company();
  function previousData() { return {...data,periodo:11,statementLines:[line],bookMovements:[book]}; }
  const matches = [localApiClient,supabaseCloudApi].map(api=>spyOn(api,'manualMatchBankLine')
    .mockResolvedValueOnce({matched:false,reconciliation:previousData()}).mockResolvedValue({matched:true,reconciliation:posted}));
  // Verificar el aviso en la frontera con Sonner. Su animación puede sobrevivir al DOM de la prueba.
  const failure = spyOn(toast,'error').mockReturnValue('sin-cruce');
  const success = spyOn(toast,'success').mockReturnValue('cruce');
  const spies = [...matches,failure,success,spyOn(session,'useCompany').mockReturnValue(ctx),
    ...[localApiClient,supabaseCloudApi].map(api=>spyOn(api,'getAccounts').mockResolvedValue([]))];
  const previous = previousData();
  try {
    await conPantalla(async p=>{
      await p.render(<RouterContextProvider router={router()}><ToastProvider>
        <ConciliacionBancosTab {...bankProps()} reconData={previous}/>
      </ToastProvider></RouterContextProvider>);
      await visible(p,'Posible cruce · EGRESO #9');
      const select=p.root.querySelectorAll('tbody input[type=checkbox]');
      expect(select).toHaveLength(2);
      await p.click(button(p,'Marcar para cruce'));
      await p.click(select[1]!);
      expect(matches.flatMap(s=>s.mock.calls)).toHaveLength(0);
      expect(p.root.textContent).toContain('Diferencia del cruce $0.00');
      await p.click(button(p,'Conciliar $250.00'));
      await p.esperar(()=>p.client.isMutating()===0);
      expect(p.root.textContent).not.toContain('Conciliado · EGRESO #9');
      expect(failure).toHaveBeenCalledTimes(1);
      expect(success).not.toHaveBeenCalled();
      await p.click(button(p,'Conciliar $250.00'));
      await visible(p,'Conciliado · EGRESO #9');
      expect(success).toHaveBeenCalledTimes(1);
      expect(matches.flatMap(s=>s.mock.calls)).toEqual([[line.id,book.movementId],[line.id,book.movementId]]);
      await p.click(button(p,'Ocultar aviso'));
      expect(p.root.textContent).not.toContain('Conciliado · EGRESO #9');
      let requested = '';
      await p.render(<RouterContextProvider router={router()}><ToastProvider>
        <ConciliacionBancosTab {...bankProps()} reconData={posted} onUnmatchBankLine={id=>{requested=id;}}/>
      </ToastProvider></RouterContextProvider>);
      await p.click(button(p,'Desconciliar'));
      await p.click(button(p,'Confirmar'));
      expect(requested).toBe(line.id);
    });
  } finally { spies.forEach(s=>s.mockRestore()); }
});


test('El corte anterior no cambia al abrir una póliza del mes siguiente', async () => {
  const earlier = {...posted,bookMovements:[]};
  const laterBook = {...posted.bookMovements[0]!, fecha:'2026-11-02',polizaPeriodo:11,polizaEjercicio:2026};
  const later = {...posted,periodo:11, bookMovements:[laterBook]};
  const target = { ...scope, version:receipt.version, id:receipt.id, cruce:pair };
  const signal = new AbortController().signal;
  const movement = { id:pair.movement, ejercicio:2026, periodo:11, accountId:scope.account, polizaId:book.polizaId, cargo:0, abono:250 };
  const verify = spyOn(verificacion,'fetchVerifiedMovementsForCompany').mockResolvedValue(new Map([[movement.id,movement]]));
  const spies = [localApiClient,supabaseCloudApi].map(api=>spyOn(api,'getBankReconciliation')
    .mockImplementation(async (_c,_a,_y,m)=>m===11 ? later : earlier));
  const docs=spyOn(inbox,'receivedStatements').mockResolvedValue([[receipt]]);
  try {
    expect(await cruceDeEstado(target,receipt,{...earlier,statementLines:[line]},signal)).toBeNull();
    expect(verify).not.toHaveBeenCalled();
    const result = await cruceDeEstado(target,receipt,earlier,signal);
    expect(result?.summary).toBe(earlier.summary);
    expect(result?.periodo).toBe(scope.month);
    expect(result?.bookMovements).toEqual([laterBook]);
    await conPantalla(async p=>{
      const raw = bankTargetSearch(scope,receipt,receipt.bankId,pair).consultaBanco;
      await p.render(<RouterContextProvider router={router()}><ConsultaEstado raw={raw} company={scope.company}
        actor={scope.actor} allowed accessError={false}/></RouterContextProvider>);
      await visible(p,'La póliza se muestra como referencia');
      const href=p.root.querySelector<HTMLAnchorElement>('a[href*="polizaId"]')!.href;
      expect(new URL(href).searchParams.get('periodo')).toContain('11');
      await p.click(button(p,'Ver todo el estado'));
      expect(p.root.textContent).not.toContain('La póliza se muestra como referencia');
      expect(p.root.querySelector('a[href*="polizaId"]')).toBeNull();
    });
    verify.mockResolvedValueOnce(new Map([[movement.id,{...movement,accountId:'otro'}]]));
    expect(await cruceDeEstado(target,receipt,earlier,signal)).toBeNull();
    verify.mockRejectedValueOnce(Error('sin acceso'));
    expect(await cruceDeEstado(target,receipt,earlier,signal)).toBeNull();
    for(const spy of spies) spy.mockResolvedValue({...later, statementLines:[line]});
    expect(await cruceDeEstado(target,receipt,earlier,signal)).toBeNull();
  } finally {verify.mockRestore(); docs.mockRestore();spies.forEach(s=>s.mockRestore());}
});

test('Las fechas del PDF filtran en Banco y Libros sin trasladar días inválidos',()=>{
  for (const q of ['31/08/2026','31/8/2026','2026-08-31','31 Ago 2026']) {
    expect(matchesConciliacionQuery(q,['2026-08-31T12:00:00Z','31 Ago 2026'])).toBe(true);
  }
  expect(matchesConciliacionQuery('31/02/2026',['2026-03-03'])).toBe(false);
  expect(matchesConciliacionQuery('29/02/2024',['2024-02-29'])).toBe(true);
  expect(matchesConciliacionQuery('=4.00',[4.64])).toBe(false);
  expect(appendBlankDraftMovement([], [data.account], 'Banco')[0]?.accountId).toBe('');
});

test('El piloto conserva la revisión agrupada y evita enviar cruces múltiples',async()=>{
  const ctx=company();
  const previous={...data,statementLines:[{...line,cargoBanco:240},{...line,id:'b2',cargoBanco:10}],bookMovements:[book]};
  const changed=spyOn(toast,'info').mockReturnValue('seleccion');
  const spies=[changed,spyOn(session,'useCompany').mockReturnValue(ctx),...[localApiClient,supabaseCloudApi].map(api=>spyOn(api,'getAccounts').mockResolvedValue([]))];
  try {
    await conPantalla(async p=>{
      const r=router();
      let count=0;
      const setup=(pilot:boolean,value=previous)=>p.render(<RouterContextProvider router={r}><ToastProvider>
        <ConciliacionBancosTab {...bankProps()} reconData={value} requiresReview={pilot} onRetryRecon={()=>count++}/>
      </ToastProvider></RouterContextProvider>);
      await setup(true);
      await p.click(button(p,'Actualizar movimientos'));
      expect(count).toBe(1);
      expect(p.root.textContent).not.toContain('Conciliar Múltiples Pólizas');
      const boxes=p.root.querySelectorAll('tbody input[type=checkbox]');
      expect(boxes).toHaveLength(3);
      for (const box of boxes) await p.click(box);
      expect(p.root.textContent).toContain('una partida a la vez');
      expect(p.root.textContent).toContain('revisa el desglose');
      expect(p.root.textContent).not.toContain('Conciliar N:M');
      await setup(false);
      expect(p.root.textContent).toContain('Conciliar N:M');
      await setup(true,{...previous,bookMovements:[{...book,abonoContable:240}]});
      await p.esperar(()=>!p.root.querySelector('tbody input:checked'));
      expect(p.root.textContent).not.toContain('una partida a la vez');
      expect(changed.mock.calls.at(-1)?.[0]).toBe('Cambió la selección');
    });
  }finally{spies.forEach(s=>s.mockRestore());}
});

test('Otra pestaña recibe el aviso de su empresa y libera el canal al salir',async()=>{
  await conPantalla(async p=>{
    const before=window.BroadcastChannel;
    Object.defineProperty(window,'BroadcastChannel',{configurable:true,value:BroadcastChannel});
    let total=0;
    const off=recibirCambioPoliza('empresa',()=>total++);
    try {
      avisarCambioPoliza('otra');
      avisarCambioPoliza('empresa');
      await p.esperar(()=>total===1);
      expect(total).toBe(1);
    }finally{off();Object.defineProperty(window,'BroadcastChannel',{configurable:true,value:before});}
  });
});


test('Bancos vuelve a consultar al guardar una póliza y bloquea el envío de grupos del piloto',async()=>{
  const queries=[localApiClient,supabaseCloudApi].map(api=>spyOn(api,'getBankReconciliation').mockResolvedValue(posted));
  const submits=[localApiClient,supabaseCloudApi].map(api=>spyOn(api,'manualMatchBankLine').mockRejectedValue(Error('BANK_ALREADY_MATCHED')));
  const failure=spyOn(toast,'error').mockReturnValue('no-guardado');
  const calls=()=>queries.flatMap(s=>s.mock.calls).length;
  function Demo({ enabled=true }:{enabled?:boolean}){
    const bank=useBancosTabState({activeCompanyId:scope.company,accounts:[data.account],currentYear:2026,
      currentPeriod:10,isPeriodLocked:false,enabled});
    const actions=useConciliacionTabActions({companyId:scope.company,companyName:'Demo',companyRfc:'XAXX010101000',
      effectiveBankId:scope.account,year:2026,period:10,isWriteLocked:false,individualOnly:true,
      reconData:bank.reconData,reconFormula:bank.reconFormula});
    return <>
      <button onClick={()=>{void actions.handleProposeN1();void actions.handleApplyN1();
        actions.manualMatchMutation.mutate({lineIds:['a','b'],movementIds:['m']});}}>Grupo</button>
      <button onClick={()=>actions.manualMatchMutation.mutate({lineIds:['a'],movementIds:['m']})}>Individual</button>
    </>;
  }
  try{
    await conPantalla(async p=>{
      Object.defineProperty(window,'BroadcastChannel',{configurable:true,value:BroadcastChannel});
      await p.render(<ToastProvider><Demo enabled={false}/></ToastProvider>);
      avisarCambioPoliza(scope.company);
      expect(calls()).toBe(0);
      await p.render(<ToastProvider><Demo/></ToastProvider>);
      await p.esperar(()=>calls()>0 && p.client.isFetching()===0);
      const first=calls();
      avisarCambioPoliza(scope.company);
      await p.esperar(()=>calls()>first && p.client.isFetching()===0);
      await p.click(button(p,'Grupo'));
      await p.esperar(()=>p.client.isMutating()===0);
      expect(submits.flatMap(s=>s.mock.calls)).toHaveLength(0);
      expect(failure).toHaveBeenCalledTimes(1);
      const next=calls();
      await p.click(button(p,'Individual'));
      await p.esperar(()=>calls()>next);
      expect(submits.flatMap(s=>s.mock.calls)).toHaveLength(1);
      expect(failure.mock.calls.at(-1)?.[0]).toBe('No se guardó el cruce');
    });
  }finally{[...queries,...submits,failure].forEach(s=>s.mockRestore());}
});

test('El enlace de MCP aísla la línea sin mostrar partidas de otro periodo ni fingir un cruce', async () => {
  const input = { ...scope, id: receipt.id, version: receipt.version, line: line.id };
  const target = parseBankTarget('v1:' + JSON.stringify(input), scope.company);
  if (!target) throw Error('Falta el destino bancario');
  const signal = new AbortController().signal;
  const view = { ...data, statementLines: [line, { ...line, id: 'similar' }], bookMovements: [book] };
  const selected = await cruceDeEstado(target, receipt, view, signal);
  expect(selected?.statementLines).toEqual([line]);
  expect(selected?.bookMovements).toEqual([]);
  expect(await cruceDeEstado({ ...target, month: 9 }, receipt, view, signal)).toBeNull();
  expect(await cruceDeEstado({ ...target, account: 'otra' }, receipt, view, signal)).toBeNull();
  expect(await cruceDeEstado(target, receipt, { ...view, statementLines: [line, line] }, signal)).toBeNull();
  expect(parseBankTarget('v1:' + JSON.stringify({ ...input, cruce: pair }), scope.company)).toBeNull();
});
