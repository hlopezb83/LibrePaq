import { expect, spyOn, test } from 'bun:test';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterContextProvider } from '@tanstack/react-router';
import { AddCfdiRoute } from '../src/views/AddCfdiView';
import { addSearchSchema, libreCargaSearchSchema } from '../src/routerSearchSchemas';
import { buscarComprobante } from '../src/lib/consulta-comprobante';
import { ConsultaComprobante } from '../src/views/cfdi/ConsultaComprobante';
import { EstadoFiscalLocal, fuenteFiscal } from '../src/views/cfdi/preview/EstadoFiscalLocal';
import { RecepcionBancaria } from '../src/views/librecarga/RecepcionBancaria';
import { localApiClient } from '../src/lib/api-client';
import { supabaseCloudApi } from '../src/lib/supabase/supabase-client-facade';
import * as cloud from '../src/lib/supabase';
import * as ctx from '../src/context/CompanyContext';
import { invoice } from './conciliacion-contexto-datos';
import { company } from './fiscal-bancos-escenarios';
import { operate, scope, verified, visible } from './recepcion-bancaria-datos';
import { conPantalla } from './piloto-dom';

const uuid = crypto.randomUUID();
const doc = { ...invoice, uuid: uuid.toUpperCase(), companyId: scope.company, tipoComprobante: 'P' as const };

test('El UUID exacto no admite patrones, ambigüedad o cambio de empresa al leer el detalle', async () => {
  const signal = new AbortController().signal;
  const deps = [localApiClient, supabaseCloudApi].map(api => spyOn(api, 'getVaultRows').mockResolvedValue([doc]));
  const mode = spyOn(cloud, 'isCloudBackendActive').mockReturnValue(true);
  const client = cloud.getRequiredSupabase();
  const row = { id: doc.id, uuid, company_id: scope.company };
  let rows = [row];
  const filters: string[] = [];
  const query = {
    select: () => query, eq: (k: string, v: string) => { filters.push(k, v); return query; },
    ilike: (k: string, v: string) => { filters.push(k, v); return query; },
    limit: () => query, abortSignal: () => ({ data: rows }),
  };
  const read = spyOn(client, 'from').mockImplementation((() => query) as never);
  try {
    expect(addSearchSchema.safeParse({ uuid: '%' }).success).toBe(false);
    expect(await buscarComprobante(scope.company, '%', signal)).toBeNull();
    expect(read).not.toHaveBeenCalled();
    expect(await buscarComprobante(scope.company, uuid, signal)).toEqual(doc);
    expect(filters).toEqual(['company_id', scope.company, 'uuid', doc.uuid]);
    rows = [row, row];
    expect(await buscarComprobante(scope.company, uuid, signal)).toBeNull();
    rows = [row];
    expect(await buscarComprobante('otra', uuid, signal)).toBeNull();
    for (const spy of deps) spy.mockResolvedValue([{ ...doc, uuid: crypto.randomUUID() }]);
    expect(await buscarComprobante(scope.company, uuid, signal)).toBeNull();
  } finally { for (const spy of [...deps, read, mode]) spy.mockRestore(); }
});

test('Bóveda rechaza el UUID de una empresa ajena antes de solicitar comprobantes', async () => {
  const root = createRootRoute();
  const route = createRoute({ getParentRoute: () => root, path: '/add', validateSearch: addSearchSchema, component: AddCfdiRoute });
  const url = '/add?companyId=ajena&sat=open&uuid=' + uuid;
  const router = createRouter({ routeTree: root.addChildren([route]), history: createMemoryHistory({ initialEntries: [url] }) });
  await router.load();
  const current = spyOn(ctx, 'useCompany').mockReturnValue({
    actorId: scope.actor, activeCompany: { ...company, id: scope.company }, effectiveCompanyRole: 'CONTADOR',
  } as ReturnType<typeof ctx.useCompany>);
  const calls = [localApiClient, supabaseCloudApi].map(api => spyOn(api, 'getCfdis'));
  try {
    await conPantalla(async p => {
      await p.render(<RouterContextProvider router={router}><AddCfdiRoute /></RouterContextProvider>);
      await visible(p, 'Revisa la empresa');
      expect(p.root.textContent).not.toContain(uuid);
      for (const call of calls) expect(call).not.toHaveBeenCalled();
    });
  } finally { current.mockRestore(); for (const call of calls) call.mockRestore(); }
});

test('La liga abre únicamente el comprobante guardado y respeta el mes activo', async () => {
  const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory({ initialEntries: ['/'] }) });
  const active = { ...company, id: scope.company, currentPeriod: 2 };
  const current = spyOn(ctx, 'useCompany').mockReturnValue({
    actorId: scope.actor, activeCompany: active, effectiveCompanyRole: 'CONTADOR',
  } as ReturnType<typeof ctx.useCompany>);
  const mode = spyOn(cloud, 'isCloudBackendActive').mockReturnValue(false);
  const calls = [localApiClient, supabaseCloudApi].map(api => spyOn(api, 'getCfdis')
    .mockResolvedValue([{ ...doc, xmlRaw: '<cfdi:Comprobante />' }, { ...doc, id: 'otro', uuid: crypto.randomUUID() }]));
  try {
    await conPantalla(async p => {
      await p.render(<RouterContextProvider router={router}><ConsultaComprobante uuid={uuid} company={scope.company} /></RouterContextProvider>);
      await p.esperar(() => !!document.body.textContent?.includes(doc.uuid.slice(0, 18)));
      expect(document.body.textContent).not.toContain('Descargar del SAT');
      expect(active.currentPeriod).toBe(2);
      expect(calls.flatMap(s => s.mock.calls)).toEqual([[scope.company]]);
    });
  } finally { current.mockRestore(); mode.mockRestore(); for (const call of calls) call.mockRestore(); }
});

test('La Bóveda identifica la fuente y distingue trámite, acuse y conciliación', async () => {
  const fallback = 'Registro local · sin fecha de verificación';
  for (const satCheckedAt of [null, '', 'ayer', '2026-99-99']) {
    expect(fuenteFiscal({ satSource: 'uuid', satCheckedAt })).toBe(fallback);
  }
  expect(fuenteFiscal({ satSource: 'uuid', satCheckedAt: '2026-12-28T23:03:00+00:00' })).toContain('17:03 CDMX');
  expect(fuenteFiscal({ satSource: 'manual', satCheckedAt: '2026-12-28T23:03:00Z' })).toContain('Consulta manual');
  const mode = spyOn(cloud, 'isCloudBackendActive').mockReturnValue(false);
  try {
    await conPantalla(async p => {
      for (const phase of ['En proceso', 'Solicitud rechazada', 'Aceptada']) {
        await p.render(<EstadoFiscalLocal cfdi={{ ...doc, estatusCancelacion: phase,
          statusSat: phase === 'Aceptada' ? 'CANCELADO' : 'VIGENTE' }} />);
        expect(p.root.textContent).toContain(fallback);
        expect(p.root.textContent).toContain('Acuse de cancelación · sin confirmar');
        expect(p.root.textContent).toContain('conciliación en Bancos');
        if (phase !== 'En proceso') expect(p.root.textContent).toContain(phase);
      }
    });
  } finally { mode.mockRestore(); }
});

test('La comprobación usa únicamente la fecha del documento solicitado, sin llamar al SAT', async () => {
  const mode = spyOn(cloud, 'isCloudBackendActive').mockReturnValue(true);
  const db = cloud.getRequiredSupabase();
  const rpc = spyOn(db, 'rpc').mockImplementation((() => ({
    abortSignal: () => Promise.resolve({ data: { [doc.id]: { uuid, satStatus: doc.statusSat,
      satCheckedAt: '2026-08-31T18:02:00Z', satSource: 'metadata', substitutions: [{
        originalUuid: crypto.randomUUID(), originalFolio: 'P21', replacementUuid: uuid, replacementFolio: 'P187',
        relation: '04', source: 'vault_xml', cancellationReceipt: 'unknown',
        cancellationStatus: 'En proceso', originalSatStatus: 'VIGENTE',
      }] } } }),
  })) as never);
  try {
    await conPantalla(async p => {
      await p.render(<EstadoFiscalLocal cfdi={doc} />);
      await visible(p, 'Metadatos SAT');
      expect(p.root.textContent).toContain('12:02 CDMX');
      expect(p.root.textContent).toContain('P21 → P187');
      expect(p.root.textContent).toContain('Acuse de cancelación · sin confirmar');
      expect(rpc).toHaveBeenCalledWith('erp_cfdi_checks', { p_company: scope.company, p_ids: [doc.id] });
      await p.render(<EstadoFiscalLocal cfdi={{ ...doc, statusSat: 'CANCELADO' }} />);
      expect(p.root.textContent).not.toContain('12:02 CDMX');
      await p.render(<EstadoFiscalLocal cfdi={{ ...doc, id: 'otro' }} />);
      expect(p.root.textContent).toContain('Registro local · sin fecha de verificación');
    });
  } finally { rpc.mockRestore(); mode.mockRestore(); }
});

test('El acuse se abre por cuenta, mes y versión vigente, sin incorporar ni descargar', async () => {
  const receipt = { ...verified, count: 66, version: 3 };
  expect(libreCargaSearchSchema.safeParse({ versionAcuse: 0 }).success).toBe(false);
  await operate(async (p, f) => {
    const id = crypto.randomUUID();
    f.rows = [receipt, verified, { ...receipt, id, objectName: receipt.objectName.replace(receipt.id, id) }];
    const view = (version: number) => <RecepcionBancaria scope={scope} originBank={receipt.bankId}
      focusReceipt={receipt.id} initialMonth="2026-09" focusVersion={version} readOnly />;
    await p.render(view(2));
    await visible(p, 'El acuse solicitado cambió');
    expect(p.root.querySelector('article')).toBeNull();
    await p.render(view(3));
    await visible(p, 'Versión vigente 3');
    expect(p.root.querySelectorAll('article')).toHaveLength(1);
    expect(p.root.textContent).toContain('66 movimientos');
    expect(f.writes).toHaveLength(0);
    expect(f.downloads).toHaveLength(0);
  });
});
