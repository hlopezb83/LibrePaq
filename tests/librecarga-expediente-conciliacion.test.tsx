import { expect, spyOn, test } from 'bun:test';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterContextProvider } from '@tanstack/react-router';
import * as auth from '../src/context/AuthContext';
import * as context from '../src/context/CompanyContext';
import * as service from '../src/lib/librecarga/consultas';
import * as config from '../src/lib/librecarga/configuracion';
import * as bank from '../src/lib/librecarga/bancos';
import { reconciliationDossier, type Dossier } from '../src/lib/librecarga/dossier';
import { getRequiredSupabase } from '../src/lib/supabase';
import { libreCargaSearchSchema } from '../src/routerSearchSchemas';
import { LibreCargaView } from '../src/views/LibreCargaView';
import { DossierConciliacion } from '../src/views/librecarga/DossierConciliacion';
import { company } from './fiscal-bancos-escenarios';
import { conPantalla } from './piloto-dom';
import { button, visible } from './recepcion-bancaria-datos';

const companyId = company.id;
const reference = 'ELIMP00373';
const id = crypto.randomUUID();
const fiscal = crypto.randomUUID();
const asOf = '2027-01-02T14:00:00Z';
const doc: Dossier['documents'][number] = {
  kind: 'purchase', sourceId: crypto.randomUUID(), eventId: id, version: 1830, uuid: fiscal, reference: 'FP-000377',
  date: '2026-10-13', currency: 'USD', amount: '179.80', vaultUnique: true, vaultStatus: 'VIGENTE', journalConflict: false,
  ack: { eventId: id, version: 1830, status: 'blocked', journalId: null, asOf },
  journal: { journalId: 'egreso-29', type: 'Egreso', folio: 29, year: 2026, month: 10, approved: false, temporary: true },
};
const app: Dossier['applications'][number] = {
  id: crypto.randomUUID(), documentUuid: fiscal, paymentId: crypto.randomUUID(), statementId: crypto.randomUUID(),
  statementVersion: 3, lineId: crypto.randomUUID(), bankId: crypto.randomUUID(), date: '2026-10-01',
  direction: 'withdrawal', currency: 'USD', amount: '179.80', rate: '18.071',
  bank: { status: 'incorporated', version: 3, lineId: 'banco-1', accountId: 'aux-usd', hasLedgerMatch: true },
};
const rich: Dossier = {
  found: true, company: companyId, shipmentId: crypto.randomUUID(), reference,
  capturedAt: asOf, originStale: true, sourcePaused: true,
  documents: [doc, { ...doc, sourceId: crypto.randomUUID(), reference: null, amount: null, vaultUnique: false,
    journalConflict: true, ack: null }, { ...doc, sourceId: crypto.randomUUID(), currency: 'XXX',
    kind: 'rep', eventId: null, version: null, journal: null, ack: null }],
  applications: [app, { ...app, id: crypto.randomUUID(), documentUuid: crypto.randomUUID(), direction: 'deposit', rate: null,
    bank: { status: 'unconfirmed', version: 3, lineId: null, accountId: null, hasLedgerMatch: false } }],
};
const empty = { ...rich, documents: [], applications: [], originStale: false };
const noMatch = { company: companyId, found: false };
const path = '/integraciones/librecarga';
function router(url = path) {
  const root = createRootRoute();
  const route = createRoute({ getParentRoute: () => root, path, validateSearch: libreCargaSearchSchema,
    component: LibreCargaView });
  return createRouter({ routeTree: root.addChildren([
    route, createRoute({ getParentRoute: () => root, path: '/add' }),
    createRoute({ getParentRoute: () => root, path: '/polizas' }),
  ]), history: createMemoryHistory({ initialEntries: [url] }) });
}

test('el expediente enlazado separa cruce del documento, acuse y evidencia bancaria', async () => {
  const nav = router(path + '?expediente=' + reference);
  await nav.load();
  const who = {actorId:'titular-dossier',activeCompanyId:companyId,effectiveCompanyRole:'CONTADOR',activeCompany:company} as
    ReturnType<typeof context.useCompany>;
  const rpc = spyOn(getRequiredSupabase(), 'rpc').mockImplementation(((name: string) =>
    Promise.resolve(name === 'lc_reconciliation_dossier' ? {data:rich,error:null} : {data:null,error:{message:'consulta local sin fixture'}})) as never);
  const spies = [
    rpc, spyOn(context,'useCompany').mockReturnValue(who), spyOn(context,'useOptionalCompany').mockReturnValue(who),
    spyOn(auth,'useAuth').mockReturnValue({loading:false,hasAdminAccess:false} as ReturnType<typeof auth.useAuth>),
    spyOn(config,'showBridge').mockReturnValue(true),
    spyOn(service,'companyLink').mockResolvedValue({ active:true, company_id:companyId,
      org_id:crypto.randomUUID(), rfc:company.rfc, cutoff:'2026-01-01', linked_at:'2026-02-01', revoked_at:null }),
    spyOn(service,'inbox').mockResolvedValue({rows:[],count:0}),
    spyOn(bank,'bankCatalog').mockResolvedValue({pilot:false,connected:true,authorized:true,paused:true,
      queued:0,failed:0,lastContactAt:null,receivedAt:null,suspended:false,accounts:[]}),
  ];
  try {
    await conPantalla(async p => {
      await p.render(<RouterContextProvider router={nav}><LibreCargaView/></RouterContextProvider>);
      await visible(p, 'Expediente de conciliación');
      await visible(p, 'FP-000377');
      await visible(p, 'La línea tiene cruces en libros. Verifica la parte de este documento.');
      await visible(p, 'La línea no coincide con la evidencia');
      await visible(p, 'Bloqueado · versión 1830');
      await visible(p, 'Sin acuse confirmado para la versión 1830');
      await visible(p, 'Partidas en cuenta temporal');
      await visible(p, 'Sin póliza acreditada');
      expect(p.root.textContent).toContain('más de un día');
      expect(p.root.textContent).toContain('Los identificadores de póliza discrepan');
      expect(p.root.querySelector('a[href*="polizaId=egreso-29"]')).not.toBeNull();
      await p.click(button(p,'Consultar expediente'));
      await p.esperar(() => rpc.mock.calls.filter(c => c[0] === 'lc_reconciliation_dossier').length === 2);
    });
  } finally { for(const spy of spies) spy.mockRestore(); }
});

test('el expediente permite reconsultar, distingue ausencia de error y valida el folio', async () => {
  const nav = router();
  await nav.load();
  let response: {data:unknown; error:null|{message:string}} = {data:noMatch,error:null};
  const rpc=spyOn(getRequiredSupabase(),'rpc').mockImplementation((() => Promise.resolve(response)) as never);
  try {
    await conPantalla(async p => {
      await p.render(<RouterContextProvider router={nav}><DossierConciliacion company={companyId}/></RouterContextProvider>);
      const input=p.root.querySelector('input')!;
      await p.cambiar(input,'ELIMP / 00373');
      await p.click(button(p,'Consultar expediente'));
      await visible(p,'Escribe el folio o UUID exacto');
      expect(rpc).not.toHaveBeenCalled();
      await p.cambiar(input,reference);
      await p.click(button(p,'Consultar expediente'));
      await visible(p,'No hay evidencia compartida');
      response={data:null,error:{message:'LC_DOSSIER_AMBIGUOUS'}};
      await p.click(button(p,'Consultar expediente'));
      await visible(p,'Más de un embarque coincide');
      response={data:empty,error:null};
      await p.click(button(p,'Consultar expediente'));
      await visible(p,'LibreCarga no compartió documentos');
      await visible(p,'LibreCarga no compartió aplicaciones verificadas');
    });
  } finally { rpc.mockRestore(); }
});

test('la lectura rechaza respuestas de otra empresa, pedidos inválidos y errores de acceso', async () => {
  const rpc=spyOn(getRequiredSupabase(),'rpc').mockImplementation((() =>
    Promise.resolve({data:{...noMatch,company:'empresa-ajena'},error:null})) as never);
  try {
    await expect(reconciliationDossier(companyId,'/')).rejects.toThrow('Escribe el folio');
    expect(rpc).not.toHaveBeenCalled();
    await expect(reconciliationDossier(companyId,reference)).rejects.toThrow('no coincide');
    rpc.mockImplementation((() => Promise.resolve({data:null,error:{message:'LC_FORBIDDEN'}})) as never);
    await expect(reconciliationDossier(companyId,reference)).rejects.toThrow('permisos');
  } finally { rpc.mockRestore(); }
});
