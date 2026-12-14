import { expect, test } from 'bun:test';
import { createClient } from '@supabase/supabase-js';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ToastProvider } from '../src/context/ToastContext';
import { CfdiInvoicePreviewModal } from '../src/views/cfdi/preview/CfdiInvoicePreviewModal';
import { CfdiActionsCell } from '../src/views/cfdi/CfdiActionsCell';
import { Revision } from '../src/views/librecarga/Revision';
import { downloadOriginalPdf, resolveOriginalPdf } from '../src/lib/librecarga/pdf';
import { sha256Hex, sourceDigest } from '../src/lib/librecarga/huellaPdf';
import { foreignRow } from '../src/lib/librecarga/extranjero';
import { computeCfdiTotals, filterCfdis } from '../src/lib/services/cfdi-filter';
import { mapSupabaseCfdi } from '../src/lib/supabase/supabase-cfdi-mappers';
import type { Database } from '../src/lib/database.types';
import type { Company, ThirdPartyRecord } from '../src/shared/types';
import type { Proposal } from '../src/lib/librecarga/types';
const pdf = '%PDF-1.7\nsoporte sintético\n%%EOF',
  org = 'a0000000-0000-4000-8000-000000000001',
  day = '2027-04-10';
const digest = await sha256Hex(new TextEncoder().encode(pdf).buffer),
  support = 'sha256:' + digest,
  path = org + '/' + digest + '.pdf';
const company: Company = {
  id: 'empresa',
  name: 'Empresa',
  rfc: 'EMP010101AAA',
  regimenFiscal: '601',
  codigoPostal: '01000',
  maskFormat: '',
  currentYear: 2027,
  currentPeriod: 4,
  createdAt: day,
};
const third: ThirdPartyRecord = {
  id: 'tp-local',
  companyId: company.id,
  nombre: 'External Vendor',
  rfc: 'XEXX010101000',
  rol: 'PROVEEDOR',
  cuentaOperacionCode: '',
  cuentaContrapartidaCode: '',
  tipoTerceroDiot: '05',
  tipoOperacionDiot: '85',
  tasaIvaDefault: 0,
  estatus69B: 'LIMPIO',
  idFiscal: 'X12345',
  pais: 'USA',
  updatedAt: day,
};
const p: Proposal = {
  id: 'evt',
  kind: 'purchase',
  source: 'foreign-invoice-4',
  version: 1,
  company_id: company.id,
  status: 'pending',
  poliza_id: null,
  previous_poliza_id: null,
  reason: null,
  created_at: day,
  updated_at: day,
  data: {
    foreign: true,
    thirdParty: 'vendor-lc',
    support,
    date: day,
    amount: 200,
    rate: 18.5,
    currency: 'USD',
    reference: '  INV/4  ',
    state: 'active',
  },
};
function mockDb(location: string | null, bytes = pdf, code = 200, storageCode = 200) {
  const calls: Array<
    { route: string; body?: unknown; token: string | null; cache: RequestCache | undefined }
  > = [];
  const db = createClient<Database, 'public'>('http://127.0.0.1:9', 'anon-sintetica', {
    accessToken: () => Promise.resolve('sesion-sintetica'),
    global: {
      fetch: Object.assign((url: RequestInfo | URL, init?: RequestInit) => {
        const route = new URL(String(url)).pathname, token = new Headers(init?.headers).get('Authorization');
        calls.push({
          route,
          token,
          body: init?.body ? JSON.parse(String(init.body)) : null,
          cache: init?.cache,
        });
        if (route.endsWith('/rpc/lc_pdf')) {
          return Promise.resolve(
            Response.json(code === 200 ? location : { code: '42501', message: 'denegado' }, {
              status: code,
            }),
          );
        }
        if (!route.startsWith('/storage/v1/object/librecarga-pdf/')) {
          throw Error('Ruta ajena al bucket privado');
        }
        return Promise.resolve(
          new Response(bytes, { status: storageCode, headers: { 'content-type': 'application/pdf' } }),
        );
      }, { preconnect: () => {} }),
    },
  });
  return { db, calls };
}
test('permiso de propuesta y documento, bucket autenticado, sin URL compartida y bytes verificados', async () => {
  for (const ref of [{ event: 'evento', support }, { document: 'documento' }] as const) {
    const { db, calls } = mockDb(path);
    const blob = await downloadOriginalPdf(company.id, ref, db);
    expect(await blob.text()).toBe(pdf);
    expect(blob.type).toBe('application/pdf');
    expect(calls.map((c) => c.route)).toEqual([
      '/rest/v1/rpc/lc_pdf',
      '/storage/v1/object/librecarga-pdf/' + path,
    ]);
    expect(calls[0]?.body).toEqual(
      'event' in ref
        ? { p_company: company.id, p_event: 'evento' }
        : { p_company: company.id, p_document: 'documento' },
    );
    expect(calls.every((c) => c.token === 'Bearer sesion-sintetica')).toBe(true);
    expect(calls[1]?.cache).toBe('no-store');
  }
});
test('soporte SHA estricto, permisos, objeto ausente, rutas distintas y contenido modificado', async () => {
  const ref = { event: 'evt', support };
  for (const wrong of [support.toUpperCase(), support + '\n', 'a.pdf', 'sha256:1234']) {
    expect(sourceDigest(wrong)).toBeNull();
  }
  for (
    const bad of [
      null,
      'https://example.invalid/a.pdf',
      '../' + path,
      org + '/' + digest.toUpperCase() + '.pdf',
      path + '\n',
      org + '/' + 'a'.repeat(64) + '.pdf',
    ]
  ) {
    const { db, calls } = mockDb(bad);
    await expect(resolveOriginalPdf(company.id, ref, db)).rejects.toThrow();
    expect(calls).toHaveLength(1);
  }
  const denied = mockDb(path, pdf, 403);
  await expect(downloadOriginalPdf(company.id, ref, denied.db)).rejects.toThrow('autorizar');
  expect(denied.calls).toHaveLength(1);
  const corrupt = mockDb(path, pdf + 'cambio');
  await expect(downloadOriginalPdf(company.id, ref, corrupt.db)).rejects.toThrow('SHA-256');
  const missing = mockDb(path, '', 200, 404);
  await expect(downloadOriginalPdf(company.id, ref, missing.db)).rejects.toThrow('recuperar');
  const txt = 'texto sin PDF', hash = await sha256Hex(new TextEncoder().encode(txt).buffer);
  const nonPdf = mockDb(org + '/' + hash + '.pdf', txt);
  await expect(downloadOriginalPdf(company.id, { document: 'doc' }, nonPdf.db)).rejects.toThrow(
    'archivo PDF',
  );
});
test('identidad extranjera idempotente por empresa, fuente, clase y versión con folio original y tercero confirmado', async () => {
  const row = await foreignRow(company, p, third);
  expect(row.uuid).toMatch(/^EXT-LC-[A-F0-9]{64}$/);
  expect(row.folio).toBe('INV/4');
  expect(row.third_party_id).toBe(third.id);
  expect(row.is_foreign_no_cfdi).toBe(true);
  expect(row.xml_raw).toBe('');
  expect(row.tipo_cambio).toBe(18.5);
  expect(row.total).toBe(200);
  expect((await foreignRow(company, { ...p, id: 'reenvio' }, third)).uuid).toBe(row.uuid);
  for (const change of [{ source: 'otro' }, { kind: 'purchase_credit' as const }, { version: 2 }]) {
    expect((await foreignRow(company, { ...p, ...change }, third)).uuid).not.toBe(row.uuid);
  }
  await expect(foreignRow(company, p, { ...third, companyId: 'otro' })).rejects.toThrow('proveedor');
  await expect(foreignRow(company, p, { ...third, idFiscal: ' ' })).rejects.toThrow('proveedor');
  await expect(foreignRow(company, { ...p, data: { ...p.data, support: 'externa.pdf' } }, third)).rejects
    .toThrow('SHA-256');
  const nc = await foreignRow(company, { ...p, kind: 'purchase_credit' }, third);
  expect(nc.tipo_comprobante).toBe('E');
});
const view = (child: React.ReactNode) =>
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>{child}</ToastProvider>
    </QueryClientProvider>,
  );
test('PDF en revisión pendiente y aprobada, y en el inspector real de Bóveda sólo para el registro aprobado', async () => {
  for (const estado of ['pending', 'approved'] as const) {
    const html = view(
      <Revision
        company={company}
        p={{ ...p, status: estado, poliza_id: estado === 'approved' ? 'pol' : null }}
        connected
        close={() => {}}
      />,
    );
    expect(html).toContain('Descargar PDF original');
    expect(html).not.toContain(digest);
    if (estado === 'pending') expect(html).toContain('Proveedor extranjero del catálogo');
    else expect(html).not.toContain('Previsualizar contabilización');
  }
  const noSupport = view(
    <Revision company={company} p={{ ...p, data: { ...p.data, support: '' } }} connected close={() => {}} />,
  );
  expect(noSupport).toContain('Pendiente de respaldo');
  expect(noSupport).not.toContain('Descargar PDF original');
  const row = await foreignRow(company, p, third),
    doc = mapSupabaseCfdi({ ...row, company_id: company.id, id: 'doc', poliza_id: 'pol' }),
    inspect = (c: typeof doc) =>
      view(<CfdiInvoicePreviewModal cfdi={c} onClose={() => {}} onDownloadXml={() => {}} />);
  expect(inspect(doc)).toContain('Descargar PDF original');
  const retired = { ...doc, libreCargaReversed: true };
  expect(inspect(retired)).toContain('Revertido');
  expect(inspect(retired)).toContain('Descargar PDF original');
  expect(computeCfdiTotals([retired]).total).toBe(0);
  expect(computeCfdiTotals([doc]).total).toBe(3700);
  expect(filterCfdis([retired], 'ALL', 'ALL', '', 'ALL', '2027-04')).toHaveLength(1);
  expect(filterCfdis([retired], 'ALL', 'ALL', '', 'ALL', '2027-04', 'ALL', 'VIGENTE')).toHaveLength(0);
  expect(inspect(doc)).not.toContain('Descargar XML original');
  expect(inspect({ ...doc, polizaId: null })).not.toContain('Descargar PDF original');
  expect(inspect({ ...doc, isForeignNoCfdi: false })).toContain('Descargar XML original');
  const ignore = () => {};
  const actions = (row: typeof doc) =>
    view(
      <CfdiActionsCell
        row={row}
        confirmDeleteCfdiId={null}
        setConfirmDeleteCfdiId={ignore}
        onConfirmDelete={ignore}
        isDeletePending={false}
        isPeriodLocked={false}
        onOpenContabilizarModal={ignore}
        onVerifySat={ignore}
        isVerifySatPending={false}
        onPreviewInvoice={ignore}
        onOpenXmlViewer={ignore}
      />,
    );
  expect(actions(doc)).toContain('Ver documento y PDF original');
  expect(actions(doc)).not.toContain('Más acciones para');
  expect(actions({ ...doc, isForeignNoCfdi: false })).toContain('Ver factura impresa');
  for (const uuid of ['NOCFDI-CAJA', 'EXT-PACIFIC', 'EXT-LC-725']) {
    const manual = { ...doc, uuid };
    const html = inspect(manual);
    expect(html).toContain('Inspector y Visor de CFDI 4.0');
    expect(html).toContain('Descargar XML original');
    expect(html).not.toContain('Documento extranjero sin CFDI');
    expect(html).not.toContain('Descargar PDF original');
    expect(actions(manual)).toContain('Ver factura impresa');
    expect(actions(manual)).toContain('Más acciones para');
  }
});
