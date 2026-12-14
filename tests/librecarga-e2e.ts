/**
 * Regresión optativa sobre el stack local pc-lp-db, autorizado por el operador.
 * Requiere LP_BRIDGE_E2E_TOKEN de GoTrue (contador) y LP_BRIDGE_E2E_KEY del gateway sintético.
 * Ejecutar con bun tests/librecarga-e2e.ts una vez vinculada pc_empresa_a.
 */
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '../src/lib/database.types';
import type { Proposal } from '../src/lib/librecarga/types';
import { decide, preview } from '../src/lib/librecarga/servicio';
import type { Company } from '../src/shared/types';

const token = process.env.LP_BRIDGE_E2E_TOKEN, key = process.env.LP_BRIDGE_E2E_KEY;
if (!token || !key) throw Error('Se requieren credenciales sintéticas del stack local LibrePaq.');
const origin = 'http://127.0.0.1:58441';
const db = createClient<Database, 'public'>(origin, key, {
  accessToken: () => Promise.resolve(token),
  auth: { persistSession: false, autoRefreshToken: false },
});
const supplied = process.env.LP_BRIDGE_EVENT, mode = process.env.LP_BRIDGE_MODE ?? 'approve';
if (supplied && !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(supplied)) {
  throw Error('Evento inválido.');
}
assert(['preview', 'approve'].includes(mode));
const id = supplied ?? randomUUID(), tag = id.slice(0, 8), day = '2026-11-10';
let uuid = randomUUID().toUpperCase();
const companyId = 'pc_empresa_a';
const company: Company = {
  id: companyId,
  name: 'Empresa sintética',
  rfc: 'PCO010101AA1',
  regimenFiscal: '601',
  codigoPostal: '01000',
  maskFormat: '',
  currentYear: 2026,
  currentPeriod: 11,
  createdAt: day,
};
const xml =
  '<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Fecha="' +
  day + 'T12:00:00" Folio="E2E-' + tag +
  '" SubTotal="100" Total="116" Moneda="MXN" MetodoPago="PPD" FormaPago="99" TipoDeComprobante="I"><cfdi:Emisor Rfc="' +
  company.rfc +
  '" Nombre="Empresa sintetica"/><cfdi:Receptor Rfc="BBB010101BBB" Nombre="Cliente sintetico"/><cfdi:Conceptos><cfdi:Concepto ClaveProdServ="01010101" Cantidad="1" ValorUnitario="100" Descripcion="Flete" Importe="100"/></cfdi:Conceptos><cfdi:Impuestos TotalImpuestosTrasladados="16"><cfdi:Traslados><cfdi:Traslado Impuesto="002" TasaOCuota="0.160000" Importe="16" TipoFactor="Tasa"/></cfdi:Traslados></cfdi:Impuestos><cfdi:Complemento><tfd:TimbreFiscalDigital UUID="' +
  uuid + '"/></cfdi:Complemento></cfdi:Comprobante>';
let p: Proposal = {
  id,
  company_id: companyId,
  kind: 'sale',
  source: 'ui-e2e-' + tag,
  version: 1,
  data: {
    date: day,
    currency: 'MXN',
    amount: 116,
    rate: 1,
    reference: 'E2E-' + tag,
    state: 'active',
    uuid,
    xml,
    thirdParty: 'ui-e2e',
    category: 'ui-e2e',
  },
  status: 'pending',
  reason: null,
  poliza_id: null,
  previous_poliza_id: null,
  created_at: day,
  updated_at: day,
};
function sql(statement: string) {
  const res = Bun.spawnSync([
    'docker',
    'exec',
    '-i',
    'pc-lp-db',
    'psql',
    '-X',
    '-A',
    '-t',
    '-q',
    '-U',
    'postgres',
    '-d',
    'postgres',
    '-v',
    'ON_ERROR_STOP=1',
  ], { stdin: Buffer.from(statement) });
  if (res.exitCode !== 0) throw Error(res.stderr.toString());
  return res.stdout.toString().trim();
}
assert.equal(sql("select rfc from companies where id='pc_empresa_a'"), company.rfc);
assert.equal(sql("select active from lc_links where company_id='pc_empresa_a'"), 't');
if (supplied) {
  const incoming = await db.from('lc_proposals').select(
    'id,company_id,kind,source,version,data,status,reason,previous_poliza_id,poliza_id,created_at,updated_at',
  ).eq('company_id', companyId).eq('id', supplied).single();
  if (incoming.error || !incoming.data) throw Error(incoming.error?.message || 'Falta propuesta transmitida');
  p = incoming.data;
  assert.equal(p.kind, 'sale');
  assert.equal(p.data.date, day);
  assert.equal(p.data.currency, 'MXN');
  assert.equal(p.data.amount, 116);
  assert.equal(p.data.rfc, 'BBB010101BBB');
  assert(p.data.thirdParty);
  assert(p.data.xml);
  assert(p.data.uuid && /^[a-f0-9-]{36}$/i.test(p.data.uuid));
  uuid = p.data.uuid.toUpperCase();
  assert.equal(p.data.allocations?.length, 1);
  const shipment = p.data.allocations![0]!;
  assert(shipment.shipmentId);
  assert(shipment.mode);
  assert(!shipment.thirdParty);
  if (p.status === 'approved' || p.status === 'linked') {
    console.log(JSON.stringify({ empresa: companyId, evento: p.id, estado: p.status, poliza: p.poliza_id }));
    process.exit(0);
  }
  sql(
    "insert into accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code) values ('pc_ui_iva_pendiente','pc_empresa_a','209-01-001','IVA pendiente E2E','PASIVO','ACREEDORA',3,true,'209.01') on conflict(company_id,code) do nothing; insert into business_segments(id,company_id,code,name) values ('pc_ui_e2e_mar','pc_empresa_a','LC-E2E-MAR','Marítimo de prueba') on conflict do nothing;",
  );
  const acct = (key: string, account_id: string) => ({
    company_id: companyId,
    key,
    account_id,
    segment_id: null,
  });
  const keys = [
    acct('party:customer:' + p.data.thirdParty, 'pc_cta_cxc'),
    acct('role:revenue', 'pc_cta_venta'),
  ];
  if (p.data.category) keys.push(acct('category:sale:' + p.data.category, 'pc_cta_venta'));
  if (shipment.category) keys.push(acct('category:sale:' + shipment.category, 'pc_cta_venta'));
  const { error: mapError } = await db.from('lc_mappings').upsert([
    ...new Map(keys.map((k) => [k.key, k])).values(),
    {
      company_id: companyId,
      key: 'segment:' + shipment.shipmentId,
      account_id: null,
      segment_id: 'pc_ui_e2e_mar',
    },
  ], { onConflict: 'company_id,key', ignoreDuplicates: true });
  if (mapError) throw Error(mapError.message);
} else {sql(
    "begin; insert into accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code) values ('pc_ui_iva_pendiente','pc_empresa_a','209-01-001','IVA pendiente E2E','PASIVO','ACREEDORA',3,true,'209.01') on conflict(company_id,code) do nothing; insert into lc_mappings(company_id,key,account_id) values('pc_empresa_a','category:sale:ui-e2e','pc_cta_venta'),('pc_empresa_a','party:customer:ui-e2e','pc_cta_cxc') on conflict do nothing; insert into lc_proposals(id,company_id,kind,source,version,data,status,digest) values ('" +
      id + "','pc_empresa_a','sale','ui-e2e-" + tag + "',1,'" + JSON.stringify(p.data).replaceAll("'", "''") +
      "'::jsonb,'pending','" + id + "'); commit;",
  );}
const options = { date: day, openingVerified: false };
const shown = await preview(company, id, options, db);
assert.deepEqual(shown.movements.map((m) => [m.cargo, m.abono]).sort(), [[0, 100], [0, 16], [116, 0]].sort());
assert.equal(shown.cfdi?.xml_raw, p.data.xml);
if (supplied) {
  assert(
    shown.movements.some((m) =>
      m.shipmentId === p.data.allocations![0]!.shipmentId && m.businessSegmentId === 'pc_ui_e2e_mar'
    ),
  );
}
if (mode === 'preview') {
  console.log(
    JSON.stringify({
      empresa: companyId,
      evento: id,
      estado: 'previsualizada',
      cargo: 116,
      abono: 116,
      partidas: shown.movements.length,
      embarque: p.data.allocations?.[0]?.shipmentId,
    }),
  );
  process.exit(0);
}
assert.equal(
  sql("select count(*) from cfdi_documents where company_id='pc_empresa_a' and upper(uuid)='" + uuid + "'"),
  '0',
);
const ack = await decide(company, p, options, 'approve', 'Validación del stack sintético', shown, db);
assert(ack && typeof ack === 'object' && 'poliza_id' in ack && typeof ack.poliza_id === 'string');
const poliza = ack.poliza_id;
assert.match(poliza, /^pol_[\da-f-]+$/);
const persisted = sql(
  "select p.review_status||'|'||sum(m.cargo)||'|'||sum(m.abono)||'|'||count(*) from polizas p join poliza_movements m on m.poliza_id=p.id where p.id='" +
    poliza + "' and p.company_id='pc_empresa_a' group by p.review_status",
);
const [review, debit, credit, n] = persisted.split('|');
assert.equal(review, 'APROBADA');
assert.equal(Number(debit), 116);
assert.equal(Number(credit), 116);
assert.equal(Number(n), 3);
assert.equal(
  sql("select poliza_id from cfdi_documents where company_id='pc_empresa_a' and upper(uuid)='" + uuid + "'"),
  poliza,
);
if (supplied) {
  assert.equal(
    sql("select count(*) from lc_shipments where company_id='pc_empresa_a' and event_id='" + id + "'"),
    '1',
  );
}
const repeated = await decide(company, p, options, 'approve', 'Reintento sintético', shown, db);
assert(repeated && typeof repeated === 'object' && 'poliza_id' in repeated && repeated.poliza_id === poliza);
console.log(
  JSON.stringify({
    empresa: companyId,
    evento: id,
    poliza,
    periodo: '2026-11',
    cargo: 116,
    abono: 116,
    partidas: 3,
    cfdiVinculado: true,
    reintentoMismaPoliza: true,
  }),
);
