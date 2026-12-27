import { expect, spyOn, test } from 'bun:test';
import { act } from 'react';
import { createRootRoute, createMemoryHistory, createRouter, RouterContextProvider } from '@tanstack/react-router';
import { localApiClient } from '../src/lib/api-client';
import { supabaseCloudApi } from '../src/lib/supabase/supabase-client-facade';
import * as files from '../src/lib/librecarga/estados';
import { reviewPeriods, reviewUuid, sourceGroup } from '../src/views/fiscal-bancos/consultaPorUuid';
import { BankStatementTable } from '../src/views/fiscal-bancos/BankStatementTable';
import { CfdiPolizaTab } from '../src/views/cfdi/preview/CfdiPolizaTab';
import { conPantalla } from './piloto-dom';
import { button, visible } from './recepcion-bancaria-datos';
import { data, entry, invoice, receipt, scope } from './conciliacion-contexto-datos';

const rows = [4, 0.64].map((cargoBanco, i) => ({ ...data.statementLines[0]!, id:'ret'+i, fecha:'2026-09-30',
  cargoBanco, periodo:9, abonoBanco:0, referencia:'', descripcion:i ? 'IVA' : 'Comisión' }));
const date = '2026-10-02';
const doc = { ...invoice, fecha:date, total:4.64 };
const book = { ...entry, fecha:date, movements:entry.movements.map((m,i) =>
  ({ ...m, cargo:i ? 0 : 4.64, abono:i ? 4.64 : 0 })) };
const history = { ...receipt, from:'2026-09-01', to:'2026-09-30', count:2 };
const state = { ...data, statementLines:[...rows, { ...rows[0]!, id:'other', fecha:'2026-10-01', periodo:10,
  descripcion:'2 comisiones a 4.00', cargoBanco:8 }] };
const group = sourceGroup(state,rows)!;
const noop = () => {};

test('El grupo conserva centavos y separa cuenta, sentido, moneda y mes', () => {
  expect(group.amount).toBe(4.64);
  expect(sourceGroup(state, state.statementLines)).toBeUndefined();
  for (const change of [{companyId:'otra'},{accountId:'otro'},{matchedMovementId:'previo'},
    {cargoBanco:0,abonoBanco:4},{currency:'USD' as const}]) {
    expect(sourceGroup(state,[rows[0]!,{...rows[1]!, ...change}])).toBeUndefined();
  }
  expect(reviewPeriods({...group,month:12},state)).toEqual([{year:2026,month:12},{year:2027,month:1},{year:2026,month:10}]);
});

test('Buscar UUID en dos meses solo presenta la contrapartida única del mismo auxiliar o la provisional', async () => {
  let docs = [doc], books = [book];
  const spies = [localApiClient,supabaseCloudApi].flatMap(api => [
    spyOn(api,'getCfdis').mockImplementation(async (_,q) => q?.periodo===10 ? docs : []),
    spyOn(api,'getPolizas').mockImplementation(async (_,year,month) => month===10 && year===2026 ? books : []),
  ]);
  const lookup = () => reviewUuid(state, group, doc.uuid.toUpperCase());
  try {
    expect((await lookup()).pending).toBe(true);
    books = [{...book, movements:book.movements.map(m=>({...m,accountCode:state.account.code,accountId:state.account.id}))}];
    expect((await lookup()).pending).toBe(false);
    books = [{...book,movements:book.movements.map(m=>({...m,accountCode:'102-01-099'}))}];
    expect((await lookup()).message).toContain('contrapartida única');
    books = [{...book,companyId:'otro'}];
    expect((await lookup()).message).toContain('No se confirmó');
    docs = [{...doc,polizaId:''}];
    expect((await lookup()).message).toContain('sin póliza');
    docs = [{...doc,total:4}];
    expect((await lookup()).message).toContain('requiere revisión');
    docs = [{...doc,companyId:'otro'}];
    expect((await lookup()).message).toContain('Sin CFDI');
  } finally { spies.forEach(s=>s.mockRestore()); }
});

test('Revisión de dos retiros, PDF del mes anterior, filtro y búsqueda sin altas', async () => {
  const router=createRouter({routeTree:createRootRoute(),history:createMemoryHistory({initialEntries:['/']})});
  const historySpy=spyOn(files,'statementHistory').mockResolvedValue([history]);
  const lineSpy=spyOn(files,'statementLines').mockResolvedValue(rows.map(r=>({id:r.id,reference:'',
    date:r.fecha,description:r.descripcion,amount:-r.cargoBanco,page:2})));
  const spies=[localApiClient,supabaseCloudApi].flatMap(api=>[
    spyOn(api,'getCfdis').mockImplementation(async (_,q)=>q?.periodo===10?[doc]:[]),
    spyOn(api,'getPolizas').mockImplementation(async (_c,_y,month)=>month===9?[]:[book]),
    spyOn(api,'getCfdiXml').mockResolvedValue(''),
  ]);
  try {
    await conPantalla(async p=>{
      const render=(searchQuery='',selection=rows,receiptOnly=false)=>p.render(<RouterContextProvider router={router}>
        <BankStatementTable key={String(receiptOnly)} reconData={state} receiptOnly={receiptOnly} actor="tester"
          evidence={{entries:new Map(),pages:new Map(),scope}} searchQuery={searchQuery}
          isReadOnlyClient={receiptOnly} isPeriodLocked={false} isUnmatchPending={false}
          selectedLineIds={new Set(selection.map(r=>r.id))} isCreatePolizaPending={false} onUnmatchBankLine={noop}
          onCreatePolizaFromBank={()=>{throw Error('Alta inesperada');}} />
      </RouterContextProvider>);
      const header = document.createElement('header');
      header.id = 'workspace-sticky-header';
      document.body.prepend(header);
      await render('',[],true);
      expect(p.root.textContent).not.toContain('30 Sep');
      await p.click(p.root.querySelector('input[type=checkbox]')!);
      expect(p.root.textContent).toContain('30 Sep');
      await p.click(button(p,'Añadir a revisión'));
      await p.click(button(p,'Añadir a revisión'));
      expect(p.root.textContent).toContain('2 retiros');
      expect(p.root.textContent).toContain('$4.64 MXN');
      expect(button(p,'Buscar póliza').disabled).toBe(false);
      expect(button(p,'Buscar póliza').closest<HTMLElement>('.sticky')?.style.top).toBe('0px');
      expect(p.root.textContent).not.toContain('Crear Póliza');
      await p.click(button(p,'Quitar de revisión'));
      expect(p.root.textContent).toContain('1 retiro');
      expect(p.root.textContent).toContain('$0.64 MXN');
      await render('30 Sep');
      expect(p.root.textContent).not.toContain('2 comisiones');
      await render('=4.00');
      expect(p.root.textContent).toContain('1 de 3 movimientos');
      expect(p.root.textContent).toContain('Selección fuera del filtro');
      await render('2026-09-30');
      expect(p.root.textContent).toContain('2 de 3 movimientos');
      await render();
      await p.cambiar(p.root.querySelector('select')!,'2026-09');
      expect(p.root.textContent).not.toContain('2 comisiones');
      await p.click(button(p,'Buscar póliza'));
      await visible(p,'pág. 2');
      expect(historySpy.mock.calls[0]?.[0]).toMatchObject({...scope,month:9});
      expect(Array.from(p.root.querySelectorAll('button')).filter(b=>b.textContent?.includes('Buscar póliza'))).toHaveLength(1);
      const input=p.root.querySelector('form textarea')!;
      await p.cambiar(input,'123');
      const enter = () => act(async () => {
        const event = new KeyboardEvent('keydown', {key:'Enter', bubbles:true, cancelable:true});
        input.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(true);
      });
      await enter();
      expect(button(p,'Buscar póliza existente').disabled).toBe(true);
      await p.cambiar(input,doc.uuid);
      await enter();
      await visible(p,'Contrapartida pendiente');
      await p.click(button(p,'Revisar póliza y CFDI'));
      await p.esperar(()=>!!document.querySelector('#cfdi-prev-panel-POLIZA table'));
      await p.click(document.querySelector('[aria-label="Cerrar vista previa"]')!);
      await p.click(button(p,'Cerrar revisión'));
      await render('',[]);
      await p.click(button(p,'Revisar origen'));
      await visible(p,'1 retiro');
      await p.click(button(p,'Cerrar revisión'));
      await render('',state.statementLines);
      expect(p.root.textContent).not.toContain('Buscar póliza');
      expect(p.root.textContent).toContain('misma cuenta y mes');
    });
  } finally {historySpy.mockRestore();lineSpy.mockRestore();spies.forEach(s=>s.mockRestore());}
});

test('Póliza vinculada en espera o con fallo jamás muestra una proyección', async () => {
  const router=createRouter({routeTree:createRootRoute(),history:createMemoryHistory({initialEntries:['/']})});
  let ready=false;
  const spies=[localApiClient,supabaseCloudApi].map(api=>spyOn(api,'getPolizas').mockImplementation(async ()=>{
    if (!ready) throw Error('sin conexión');
    return [book];
  }));
  try {
    await conPantalla(async p=>{
      await p.render(<RouterContextProvider router={router}><CfdiPolizaTab cfdi={doc} autoPlan={null} onClose={noop}/></RouterContextProvider>);
      await visible(p,'Reintentar consulta');
      expect(p.root.textContent).not.toContain('proyectar');
      ready=true;
      await p.click(button(p,'Reintentar consulta'));
      await visible(p,'Clasificación pendiente');
    });
  } finally {spies.forEach(s=>s.mockRestore());}
});
