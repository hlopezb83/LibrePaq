import { expect, spyOn, test } from 'bun:test';
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from '@tanstack/react-router';
import * as session from '../src/context/CompanyContext';
import { ToastProvider } from '../src/context/ToastContext';
import { UIModalProvider } from '../src/context/UIModalContext';
import { localApiClient } from '../src/lib/api-client';
import { supabaseCloudApi } from '../src/lib/supabase/supabase-client-facade';
import * as inbox from '../src/lib/librecarga/recepcion-bancaria';
import * as review from '../src/lib/bank-review';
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
  const spies = [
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
  const spies = [...matches,spyOn(session,'useCompany').mockReturnValue(ctx),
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
      await p.click(button(p,'Conciliar $250.00'));
      await visible(p,'Conciliado · EGRESO #9');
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
