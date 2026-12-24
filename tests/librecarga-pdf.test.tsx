import { inactiveRegistry } from './padron-fixture';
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
import { foreignRow, foreignSuppliers } from '../src/lib/librecarga/extranjero';
import { decide, preview } from '../src/lib/librecarga/servicio';
import { ProveedorExtranjero } from '../src/views/librecarga/DetallePropuesta';
import { SAMPLE_ACCOUNT } from './fiscal-bancos-datos';
import { computeCfdiTotals, filterCfdis } from '../src/lib/services/cfdi-filter';
import { mapSupabaseCfdi } from '../src/lib/supabase/supabase-cfdi-mappers';
import type { Database } from '../src/lib/database.types';
import type { Company, ThirdPartyRecord } from '../src/shared/types';
import type { Proposal } from '../src/lib/librecarga/types';
function samplePdf(marker = 'A') {
  let body = '%PDF-1.7\n% ' + marker + '\n';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>',
  ];
  const offsets = objects.map((value, n) => {
    const index = body.length;
    body += (n + 1) + ' 0 obj\n' + value + '\nendobj\n';
    return String(index).padStart(10, '0') + ' 00000 n \n';
  });
  return body + 'xref\n0 4\n0000000000 65535 f \n' + offsets.join('') +
    'trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n' + body.length + '\n%%EOF\n';
}
const pdf = samplePdf(),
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
  cuentaContrapartidaCode: '201-01-001',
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

test('la apertura y la compra exigen proveedor identificable y auxiliar de pasivo propio y afectable', async () => {
  const account = { ...SAMPLE_ACCOUNT, companyId: company.id, code: third.cuentaContrapartidaCode, type: 'PASIVO' as const };
  const bad = [{ pais: 'MX' }, { pais: 'Otro' }, { pais: 'Sin país' }, { idFiscal: 'XEXX010101000' },
    { idFiscal: 'N/A' }, { cuentaContrapartidaCode: '' }, { companyId: 'otra' }, { rol: 'CLIENTE' as const }];
  const suppliers = foreignSuppliers(company.id, [third, ...bad.map(change => ({ ...third, ...change }))], [account]);
  expect(suppliers).toEqual([third]);
  expect(foreignSuppliers(company.id, [third], [{ ...account, isAffectable: false }, { ...account, type: 'ACTIVO' },
    { ...account, companyId: 'otra' }])).toEqual([]);
  const singleton = { loading: false, error: null, suppliers, select: () => {} };
  const choice = renderToStaticMarkup(<ProveedorExtranjero {...singleton} />);
  expect(choice).toContain('USA · X12345 · 201-01-001');
  expect(choice).toContain('Coteja proveedor, folio, fecha, moneda e importe');
  expect(renderToStaticMarkup(<ProveedorExtranjero {...singleton} suppliers={[]} />)).toContain('Completa el país');
  for (const change of [{ date: '2026-02-30' }, { amount: 0 }, { amount: 10.005 }, { reference: p.source.toUpperCase() }]) {
    await expect(foreignRow(company, { ...p, data: { ...p.data, ...change } }, third)).rejects.toThrow();
  }
  const fake = '%PDF-1.4\ntexto sin objetos\n%%EOF';
  const fakePath = org + '/' + await sha256Hex(new TextEncoder().encode(fake).buffer) + '.pdf';
  await expect(downloadOriginalPdf(company.id, { document: 'doc' }, mockDb(fakePath, fake).db))
    .rejects.toThrow('archivo PDF');
});

test('previsualizar coteja cada folio, vuelve a leer el PDF al aprobar y distingue la repetición de un original', async () => {
  const config = { event: p, file: pdf, duplicate: false, identity: 'X12345', approvals: 0, downloads: 0, existing: false };
  const { id: company_id } = company;
  const body = (file: string) => sha256Hex(new TextEncoder().encode(file).buffer);
  const db = createClient<Database>('http://127.0.0.1:9', 'local', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: Object.assign(async (url: RequestInfo | URL, init?: RequestInit) => {
      const route = new URL(String(url)).pathname, d = config.event.data;
      if (route.startsWith('/storage/v1/object/librecarga-pdf/')) {
        expect(route).toEndWith(org + '/' + sourceDigest(d.support) + '.pdf');
        expect(init?.cache).toBe('no-store');
        config.downloads++;
        return new Response(config.file, { headers: { 'content-type': 'application/pdf' } });
      }
      switch (route.split('/').at(-1)) {
        case 'lc_proposals': return Response.json(config.event);
        case 'lc_mappings': return Response.json([{ key: 'role:cost', account_id: 'expense', segment_id: null, company_id }]);
        case 'bank_registry': return Response.json(inactiveRegistry);
        case 'accounts': return Response.json([
          { id: 'expense', code: '501-01-101', name: 'Fletes', company_id, currency: 'USD', type: 'COSTOS', is_affectable: true },
          { id: 'debt', code: third.cuentaContrapartidaCode, name: 'Deuda', company_id, currency: 'USD', type: 'PASIVO', is_affectable: true },
        ]);
        case 'third_parties': return Response.json([{ ...third, company_id,
          id_fiscal: config.identity, cuenta_contrapartida_code: third.cuentaContrapartidaCode }]);
        case 'cfdi_documents': return Response.json(config.existing
          ? [{ ...await foreignRow(company, config.event, third), company_id, id: 'previo', fecha: '2027-04-11' }] : []);
        case 'business_segments':
        case 'period_locks': return Response.json([]);
        case 'lc_foreign_check':
          expect(JSON.parse(String(init?.body))).toEqual({ p_company: company_id, p_event: config.event.id, p_supplier: third.id });
          return config.duplicate ? Response.json({ message: 'LC_FOREIGN_DUPLICATE' }, { status: 400 }) : Response.json(true);
        case 'lc_pdf': return Response.json(org + '/' + sourceDigest(d.support) + '.pdf');
        case 'lc_review':
          config.approvals++;
          return Response.json({ status: 'approved' });
        default: throw Error('Consulta inesperada en el escenario de proveedor extranjero.');
      }
    }, { preconnect() {} }) },
  });
  const options = { date: day, thirdPartyId: third.id, openingVerified: false };
  const first = await preview(company, p.id, options, db);
  expect(first.cfdi).toMatchObject({ foreign_country: 'USA', foreign_tax_id: 'X12345', fecha: day, folio: 'INV/4',
    total: 200, moneda: 'USD', third_party_id: third.id });
  expect(config.downloads).toBe(1);
  config.file = samplePdf('B');
  await expect(decide(company, p, options, 'approve', '', first, db)).rejects.toThrow('SHA-256');
  expect(config.downloads).toBe(2);
  config.file = pdf;
  config.identity = 'CAMBIO';
  await expect(decide(company, p, options, 'approve', '', first, db)).rejects.toThrow('Cambió');
  expect(config.approvals).toBe(0);
  config.identity = third.idFiscal!;
  config.existing = true;
  await expect(preview(company, p.id, options, db)).rejects.toThrow('otro documento');
  config.existing = false;
  await decide(company, p, options, 'approve', '', first, db);
  config.file = samplePdf('B');
  config.event = { ...p, id: 'segundo', source: 'foreign-invoice-5',
    data: { ...p.data, reference: 'INV/5', support: 'sha256:' + await body(config.file) } };
  const second = await preview(company, config.event.id, options, db);
  expect(second.cfdi?.uuid).not.toBe(first.cfdi?.uuid);
  expect(second.cfdi).toMatchObject({ folio: 'INV/5', fecha: day, total: 200, moneda: 'USD', third_party_id: third.id });
  await decide(company, config.event, options, 'approve', '', second, db);
  config.duplicate = true;
  config.event = { ...p, id: 'repetido', source: 'foreign-invoice-copy', data: { ...p.data, reference: 'INV/6' } };
  await expect(preview(company, config.event.id, options, db)).rejects.toThrow('ya consta');
  expect(config.approvals).toBe(2);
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
  const opening = view(
    <Revision company={company} p={{ ...p, data: { ...p.data, opening: true, cutoff: '2027-05-01' } }}
      connected close={() => {}} />,
  );
  expect(opening).toContain('Proveedor extranjero del catálogo');
  expect(opening).toContain('Coteja proveedor, folio, fecha, moneda e importe');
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
