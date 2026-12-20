// Invocado por LibreCarga/scripts/puente/local-foreign.mjs tras la captura de la factura.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '../src/lib/database.types';
import type { Company } from '../src/shared/types';
import { decide, preview } from '../src/lib/librecarga/servicio';
import { downloadOriginalPdf, resolveOriginalPdf } from '../src/lib/librecarga/pdf';

const {
  LP_BRIDGE_E2E_TOKEN: token,
  LP_BRIDGE_OTHER_TOKEN: other,
  LP_BRIDGE_E2E_KEY: key,
  LP_FOREIGN_EVENT: id,
  LP_FOREIGN_SHA: digest,
  LP_FOREIGN_BYTES: length,
} = process.env;
if (
  !token || !other || !key || !id || !digest || !/^[0-9a-f-]{36}$/.test(id) ||
  !/^[0-9a-f]{64}$/.test(digest) || !(Number(length) > 0)
) throw Error('Se requiere la factura de prueba de LibreCarga.');
const dbFor = (accessToken: string) =>
  createClient<Database, 'public'>('http://127.0.0.1:58441', key, {
    accessToken: () => Promise.resolve(accessToken),
    auth: { persistSession: false, autoRefreshToken: false },
  });
const db = dbFor(token), second = dbFor(other);
const company: Company = {
  id: 'pc_empresa_a',
  name: 'Empresa pc_empresa_a',
  rfc: 'PCO010101AA1',
  regimenFiscal: '601',
  codigoPostal: '64000',
  maskFormat: '',
  currentYear: 2026,
  currentPeriod: 11,
  createdAt: '2026-11-01',
};
const branch = 'pc_empresa_b', org = '83380000-0000-4000-8000-000000000001';
const shipment = '83380000-0000-4000-8000-000000000825', segment = 'pc_extranjero_mar827';
const supplier = '83380000-0000-4000-8000-000000000824', folio = 'PC-FOREIGN-827';
const options = { date: '2026-11-22', openingVerified: false, thirdPartyId: 'pc_proveedor_ext827' };
function sql(query: string) {
  const result = Bun.spawnSync([
    'docker',
    'exec',
    '-i',
    'pc-lp-db',
    'psql',
    '-U',
    'postgres',
    '-XqAt',
    '-v',
    'ON_ERROR_STOP=1',
  ], { stdin: Buffer.from(query) });
  if (result.exitCode !== 0) throw Error(result.stderr.toString());
  return result.stdout.toString().trim();
}
async function readPdf(source: { event: string; support: string } | { document: string }) {
  const reference = await resolveOriginalPdf(company.id, source, db);
  assert.deepEqual(reference, { path: org + '/' + digest + '.pdf', digest });
  const file = await downloadOriginalPdf(company.id, source, db);
  assert.equal(file.type, 'application/pdf');
  const bytes = Buffer.from(await file.arrayBuffer());
  assert.equal(bytes.length, Number(length));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), digest);
  assert.ok(bytes.subarray(0, 8).equals(Buffer.from('%PDF-1.4')));
  assert.ok(bytes.toString('ascii').trimEnd().endsWith('%%EOF'));
  return bytes;
}
const incoming = await db.from('lc_proposals').select('*').eq('company_id', company.id).eq('id', id).single();
if (incoming.error || !incoming.data) {
  throw Error(incoming.error?.message || 'No se recibió la compra extranjera.');
}
const p = incoming.data;
assert.equal(p.kind, 'purchase');
assert.deepEqual([
  p.data.foreign,
  p.data.amount,
  p.data.currency,
  p.data.rate,
  p.data.reference,
  p.data.thirdParty,
  p.data.date,
], [true, 2000, 'USD', 18.5, folio, supplier, options.date]);
assert.ok(!p.data.xml && !p.data.uuid);
assert.equal(p.data.support, 'sha256:' + digest);
assert.deepEqual(p.data.allocations?.map((a) => [a.shipmentId, a.reference, a.amount]), [[
  shipment,
  'ELIMP00827',
  2000,
]]);
const eventSource = { event: id, support: 'sha256:' + digest };
const eventBytes = await readPdf(eventSource);
const notVisible = await second.from('lc_proposals').select('id').eq('company_id', branch).eq('id', id);
assert.ifError(notVisible.error);
assert.deepEqual(notVisible.data, []);
await assert.rejects(
  resolveOriginalPdf(branch, eventSource, second),
  /no está disponible|no se pudo autorizar/i,
);

// Sólo catálogo ficticio del caso. La recepción, aprobación, documento y partidas se crean mediante el flujo real.
sql([
  'BEGIN;',
  'INSERT INTO accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,currency) VALUES',
  "('pc_costo_ext827','pc_empresa_a','501-82-701','Flete extranjero PC827','COSTOS','DEUDORA',3,true,'501.01','USD'),",
  "('pc_cxp_ext827','pc_empresa_a','201-82-701','Proveedor extranjero PC827','PASIVO','ACREEDORA',3,true,'201.02','USD') ON CONFLICT(id) DO NOTHING;",
  "INSERT INTO business_segments(id,company_id,code,name) VALUES('pc_extranjero_mar827','pc_empresa_a','EXT827','Flete marítimo internacional') ON CONFLICT(id) DO NOTHING;",
  "INSERT INTO third_parties(id,company_id,rfc,nombre,rol,cuenta_operacion_code,cuenta_contrapartida_code,id_fiscal,pais,tipo_tercero_diot) VALUES('pc_proveedor_ext827','pc_empresa_a','XEXX010101000','Synthetic Pacific Freight','PROVEEDOR','501-82-701','201-82-701','US-PC-827','USA','05') ON CONFLICT(id) DO NOTHING;",
  'INSERT INTO lc_mappings(company_id,key,account_id,segment_id) VALUES',
  "('pc_empresa_a','category:purchase:83380000-0000-4000-8000-000000000826','pc_costo_ext827',null),",
  "('pc_empresa_a','party:supplier:83380000-0000-4000-8000-000000000824','pc_cxp_ext827',null),",
  "('pc_empresa_a','segment:83380000-0000-4000-8000-000000000825',null,'pc_extranjero_mar827') ON CONFLICT(company_id,key) DO NOTHING; COMMIT;",
].join('\n'));
const docs = () =>
  db.from('cfdi_documents').select(
    'id,uuid,folio,direction,is_foreign_no_cfdi,xml_raw,total,subtotal,moneda,tipo_cambio,poliza_id,emisor_nombre',
  )
    .eq('company_id', company.id).eq('folio', folio);
const countPosted = () =>
  sql(
    "SELECT count(DISTINCT p.id) FROM polizas p JOIN poliza_movements m ON m.poliza_id=p.id WHERE p.company_id='pc_empresa_a' AND m.account_id='pc_cxp_ext827'",
  );
if (p.status !== 'approved') {
  assert.equal(p.status, 'pending');
  assert.equal(p.poliza_id, null);
  const before = await docs();
  assert.ifError(before.error);
  assert.deepEqual(before.data, []);
  assert.equal(countPosted(), '0');
  const args = { p_company: company.id, p_event: id, p_supplier: options.thirdPartyId };
  const checked = await db.rpc('lc_foreign_check', args);
  assert.ifError(checked.error);
  assert.equal(checked.data, true);
  assert.ok((await db.rpc('lc_foreign_check', { ...args, p_supplier: 'sin-identidad' })).error);
  assert.ok((await second.rpc('lc_foreign_check', args)).error);
  const shown = await preview(company, id, options, db);
  assert.equal(shown.cfdi?.third_party_id, options.thirdPartyId);
  assert.equal(shown.cfdi?.foreign_country, 'USA');
  assert.equal(shown.cfdi?.foreign_tax_id, 'US-PC-827');
  assert.equal(shown.cfdi?.folio, folio);
  assert.equal(shown.cfdi?.fecha, p.data.date);
  assert.equal(shown.cfdi?.moneda, p.data.currency);
  assert.equal(shown.cfdi?.total, p.data.amount);
  assert.equal(shown.cfdi?.is_foreign_no_cfdi, true);
  assert.deepEqual(
    shown.movements.map((m) => [m.accountId, m.cargo, m.abono, m.cargoMe, m.abonoMe, m.tipoCambio]).sort(),
    [['pc_costo_ext827', 37000, 0, 2000, 0, 18.5], ['pc_cxp_ext827', 0, 37000, 0, 2000, 18.5]].sort(),
  );
  const expense = shown.movements.find((m) => m.accountId === 'pc_costo_ext827');
  assert.equal(expense?.shipmentId, shipment);
  assert.equal(expense.businessSegmentId, segment);
  assert.equal(countPosted(), '0');
  const ack = await decide(
    company,
    p,
    options,
    'approve',
    'Compra extranjera con soporte verificado',
    shown,
    db,
  );
  assert.ok(ack && typeof ack === 'object' && 'poliza_id' in ack && ack.poliza_id);
}
const result = await docs();
assert.ifError(result.error);
assert.equal(result.data?.length, 1);
const d = result.data![0]!;
assert.deepEqual([
  d.is_foreign_no_cfdi,
  d.xml_raw,
  d.direction,
  d.moneda,
  d.tipo_cambio,
  d.subtotal,
  d.total,
  d.emisor_nombre,
], [true, '', 'RECIBIDO', 'USD', 18.5, 2000, 2000, 'Synthetic Pacific Freight']);
assert.match(d.uuid, /^EXT-LC-[0-9A-F]{64}$/);
const poliza = d.poliza_id;
assert.ok(poliza);
const ledger = await db.from('poliza_movements').select(
  'account_id,cargo,abono,cargo_me,abono_me,tipo_cambio,business_segment_id',
).eq('poliza_id', poliza);
assert.ifError(ledger.error);
assert.deepEqual(
  ledger.data?.map(
    (m) => [m.account_id, m.cargo, m.abono, m.cargo_me, m.abono_me, m.tipo_cambio, m.business_segment_id],
  ).sort(),
  [['pc_costo_ext827', 37000, 0, 2000, 0, 18.5, segment], ['pc_cxp_ext827', 0, 37000, 0, 2000, 18.5, null]]
    .sort(),
);
assert.equal(
  sql(
    "SELECT count(*) FROM lc_shipments WHERE company_id='pc_empresa_a' AND shipment_id='" + shipment +
      "' AND event_id='" + id + "' AND reference='ELIMP00827'",
  ),
  '1',
);
const repeat = await decide(
  company,
  p,
  options,
  'approve',
  'Reintento de la compra extranjera',
  undefined,
  db,
);
assert.ok(repeat && typeof repeat === 'object' && 'poliza_id' in repeat && repeat.poliza_id === poliza);
assert.equal(countPosted(), '1');
assert.deepEqual(await readPdf({ document: d.id }), eventBytes);
const forbidden = await second.from('cfdi_documents').select('id').eq('company_id', branch).eq('id', d.id);
assert.ifError(forbidden.error);
assert.deepEqual(forbidden.data, []);
await assert.rejects(
  resolveOriginalPdf(branch, { document: d.id }, second),
  /no está disponible|no se pudo autorizar/i,
);
const privateDownload = await second.storage.from('librecarga-pdf').download(org + '/' + digest + '.pdf');
assert.ok(privateDownload.error);
assert.equal(privateDownload.data, null);
console.log(
  JSON.stringify({
    documento: d.id,
    poliza,
    sha256: digest,
    bytes: Number(length),
    segmento: segment,
    partidas: ledger.data?.length,
    empresaAislada: true,
  }),
);
