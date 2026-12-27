import { expect, spyOn, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRootRoute, createMemoryHistory, createRouter, RouterContextProvider } from '@tanstack/react-router';
import { ToastProvider } from '../src/context/ToastContext';
import { UIModalProvider } from '../src/context/UIModalContext';
import { localApiClient } from '../src/lib/api-client';
import * as files from '../src/lib/librecarga/estados';
import { supabaseCloudApi } from '../src/lib/supabase/supabase-client-facade';
import type { CfdiDocument, Poliza } from '../src/shared/types';
import { BankBookMovementsTable } from '../src/views/fiscal-bancos/BankBookMovementsTable';
import { RevisionOrigen } from '../src/views/fiscal-bancos/RevisionOrigen';
import { reviewUuid, sourceGroup } from '../src/views/fiscal-bancos/consultaPorUuid';
import { useBancosTabState } from '../src/views/fiscal-bancos/useBancosTabState';
import { data, entry, invoice, scope } from './conciliacion-contexto-datos';
import { SAMPLE_RECON } from './fiscal-bancos-datos';
import { conPantalla } from './piloto-dom';
import { button, visible } from './recepcion-bancaria-datos';

const group = sourceGroup(data, [data.statementLines[2]!])!;
const bill: CfdiDocument = { ...invoice, direction: 'EMITIDO', metodoPago: 'PPD', polizaId: 'diario', total: 960 };
const dr = { idDocumento: bill.uuid, numParcialidad: 1, impPagado: 960, impSaldoAnt: 960, impSaldoInsoluto: 0,
  monedaDr: 'MXN', pagoMoneda: 'MXN' };
const rep: CfdiDocument = { ...bill, id: 'pago', tipoComprobante: 'P', polizaId: 'ingreso', uuidRelacionado: bill.uuid,
  uuid: 'aaaaaaaa-2222-4222-8222-222222222222', relatedDocs: [dr] };
const journal: Poliza = { ...entry, id: 'diario', tipo: 'DIARIO' };
const income: Poliza = { ...entry, id: 'ingreso', tipo: 'INGRESO', folio: 11, cfdiUuid: rep.uuid,
  movements: entry.movements.map((m, i) => ({ ...m, cfdiUuid: rep.uuid, cargo: i ? 0 : 960, abono: i ? 960 : 0 })) };

test('El UUID de la factura o del REP separa el diario del cobro sin sugerir cruces ambiguos', async () => {
  let docs = [bill, rep], books = [journal, income];
  const spies = [localApiClient, supabaseCloudApi].flatMap(api => [
    spyOn(api, 'getCfdis').mockImplementation(async (_, q) => q?.periodo === 10 ? docs : []),
    spyOn(api, 'getPolizas').mockImplementation(async (_, _year, month) => month === 10 ? books : []),
  ]);
  const lookup = (doc: CfdiDocument) => reviewUuid(data, group, doc.uuid.toUpperCase());
  try {
    for (const doc of [rep, bill]) {
      const result = await lookup(doc);
      expect(result.entry?.id).toBe(income.id);
      expect(result.doc?.uuid).toBe(rep.uuid);
      expect(result.entry && result.related?.journal?.id).toBe(journal.id);
    }
    books = [income, { ...journal, reversedPolizaId: 'anterior' }];
    const result = await lookup(rep);
    expect(result.entry?.id).toBe(income.id);
    expect(result.entry && result.related?.journal).toBeUndefined();
    books = [journal, { ...income, cfdiUuid: bill.uuid, movements: entry.movements }];
    expect((await lookup(rep)).entry).toBeUndefined();
    books = [journal, income];
    for (const change of [{ relatedDocs: [dr, dr] }, { relatedDocs: [] }, { receptorRfc: 'otro' },
      { relatedDocs: [{ ...dr, monedaDr: 'USD' }] }, { relatedDocs: [{ ...dr, impPagado: 959.99 }] },
      { companyId: 'otra' }, { libreCargaReversed: true }, { uuidRelacionado: 'otro' }]) {
      docs = [bill, { ...rep, ...change }];
      for (const doc of [bill, rep]) expect((await lookup(doc)).entry).toBeUndefined();
    }
    docs = [bill, rep, { ...rep, uuid: 'otro-pago' }];
    expect((await lookup(bill)).message).toContain('Busca el UUID del REP');
    docs = [rep];
    expect((await lookup(rep)).message).toContain('una sola factura');
  } finally { spies.forEach(s => s.mockRestore()); }
});

test('Revisar origen ofrece dos destinos distintos y retira los enlaces al editar el UUID', async () => {
  const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory({ initialEntries: ['/'] }) });
  const spies = [localApiClient, supabaseCloudApi].flatMap(api => [
    spyOn(api, 'getCfdis').mockImplementation(async (_, q) => q?.periodo === 10 ? [bill, rep] : []),
    spyOn(api, 'getPolizas').mockImplementation(async (_, _year, month) => month === 10 ? [income, journal] : []),
  ]);
  const history = spyOn(files, 'statementHistory').mockResolvedValue([]);
  try {
    await conPantalla(async p => {
      await p.render(<RouterContextProvider router={router}>
        <RevisionOrigen data={data} actor={scope.actor} rows={group.rows} close={() => {}} />
      </RouterContextProvider>);
      const input = p.root.querySelector('textarea')!;
      await p.cambiar(input, rep.uuid);
      await p.click(button(p, 'Buscar póliza existente'));
      await visible(p, 'Abrir ingreso 11');
      const links = Array.from(p.root.querySelectorAll<HTMLAnchorElement>('a[href*="polizaId"]'));
      expect(links.map(a => new URL(a.href).searchParams.get('polizaId'))).toEqual([income.id, journal.id]);
      expect(links.every(a => a.target === '_blank' && a.rel === 'noopener')).toBe(true);
      await p.cambiar(input, '');
      expect(p.root.querySelector('a[href*="polizaId"]')).toBeNull();
    });
  } finally { history.mockRestore(); spies.forEach(s => s.mockRestore()); }
});

test('La última cuenta sobrevive al regreso de Pólizas sólo en la misma sesión y contexto', async () => {
  const spies = [localApiClient, supabaseCloudApi].map(api => spyOn(api,'getBankReconciliation').mockResolvedValue(data));
  const first = { ...data.account, id: 'otro' };
  function Banco({ actor, role }: { actor: string; role: string }) {
    const state = useBancosTabState({ activeCompanyId: scope.company, actorId: actor, role,
      currentYear: 2026, currentPeriod: 10, accounts: [first, data.account], isPeriodLocked: false, enabled: true });
    return <button onClick={() => state.setSelectedBankId(scope.account)}>{state.effectiveBankId}</button>;
  }
  try {
    await conPantalla(async p => {
      const show = (actor = scope.actor, role = 'admin') => p.render(<ToastProvider><UIModalProvider>
        <Banco actor={actor} role={role} />
      </UIModalProvider></ToastProvider>);
      const control = () => p.root.querySelector('button')!;
      await show();
      expect(control().textContent).toBe(first.id);
      for (const [actor, role] of [[scope.actor, 'admin'], [scope.actor, 'lector'], ['nuevo', 'admin']]) {
        await p.click(control());
        await p.render(null);
        await show(actor, role);
        expect(control().textContent).toBe(actor === scope.actor && role === 'admin' ? scope.account : first.id);
        await show();
      }
    });
  } finally { spies.forEach(s => s.mockRestore()); }
});

test('Al salir la última partida de arrastre, el auxiliar vacío conserva la confirmación del cruce', () => {
  const book = { ...SAMPLE_RECON.bookMovements[0]!, polizaFolio: 'INGRESO #11' };
  const html = renderToStaticMarkup(<BankBookMovementsTable reconData={data} lastMatch={{ book }} />);
  expect(html).toContain('Sin partidas pendientes en esta vista');
  expect(html).toContain('Cruce confirmado · INGRESO #11');
});
