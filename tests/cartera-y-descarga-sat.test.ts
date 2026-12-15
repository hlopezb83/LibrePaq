import { expect, test } from 'bun:test';
import { supabaseCfdi } from '../src/lib/supabase/supabase-cfdi';
import { supabaseCxcSat } from '../src/lib/supabase/supabase-cxc-sat';
import { supabaseFielAndSoap } from '../src/lib/supabase/supabase-fiel-soap';
import { readRelated } from '../src/shared/engine/cfdi-json';
import { summarizeSatVerification } from '../src/shared/sat-download-feedback';
import { withLocalQueries } from './supabase-lecturas-locales';
import { resolveCfdiEffectivePeriod } from '../supabase/functions/sat-status-verify/verify-helpers';
import { resolveEffectivePeriod } from '../supabase/functions/sat-soap-sync/ingest-guards';

const companyId = 'prueba-cartera';
const ids = ['11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222'];
const facturas = ids.map(uuid => ({
  id: uuid, uuid, company_id: companyId, fecha: '2026-01-01T00:00:00Z', tipo_comprobante: 'I',
  direction: 'EMITIDO', status_sat: 'VIGENTE', metodo_pago: 'PPD', moneda: 'MXN', total: 100, subtotal: 100
}));
const pago = {
  ...facturas[0]!, id: 'rep', uuid: '33333333-3333-3333-3333-333333333333',
  tipo_comprobante: 'P', fecha: '2026-02-08T00:00:00Z', fecha_pago: null,
  related_docs: null, uuid_relacionado: ids[0]
};
const xml = `<cfdi:Comprobante TipoDeComprobante="P"><cfdi:Complemento>
  <pago20:Pagos><pago20:Pago FechaPago="2026-01-31T12:00:00" MonedaP="MXN" Monto="100">
  <pago20:DoctoRelacionado IdDocumento="${ids[0]}" ImpPagado="80" ImpSaldoAnt="100" ImpSaldoInsoluto="20"/>
  <pago20:DoctoRelacionado IdDocumento="${ids[1]}" ImpPagado="20" ImpSaldoAnt="100" ImpSaldoInsoluto="80"/>
  </pago20:Pago></pago20:Pagos></cfdi:Complemento></cfdi:Comprobante>`;

test('La verificación SAT usa el periodo efectivo de pagos y nóminas históricos', () => {
  const row = { ...pago, xml_raw: xml };
  expect(resolveEffectivePeriod(row)).toEqual({ ejercicio: 2026, periodo: 1 });
  expect(resolveCfdiEffectivePeriod(row)).toEqual({ ejercicio: 2026, periodo: 1 });
  expect(resolveCfdiEffectivePeriod({ ...row, fecha_pago: '2025-12-31' })).toEqual({ ejercicio: 2025, periodo: 12 });
  const payroll = { ...row, tipo_comprobante: 'N', xml_raw: '<nomina12:Nomina FechaPago="2026-01-29"/>' };
  expect(resolveCfdiEffectivePeriod(payroll)).toEqual({ ejercicio: 2026, periodo: 1 });
  expect(resolveEffectivePeriod(payroll)).toEqual({ ejercicio: 2026, periodo: 1 });
  expect(resolveCfdiEffectivePeriod({ ...row, tipo_comprobante: 'I' })?.periodo).toBe(2);
  const addenda = '<cfdi:Addenda><Pago FechaPago="2025-06-01"/></cfdi:Addenda>';
  expect(resolveEffectivePeriod({ ...row, xml_raw: addenda })?.periodo).toBe(2);
  expect(resolveCfdiEffectivePeriod({ ...row, xml_raw: '<!--' + xml + '-->' })?.periodo).toBe(2);
});

test('La cartera aplica cada importe de un REP histórico sin exponer el XML ni escribir el desglose', async () => {
  const requests: URL[] = [];
  await withLocalQueries((url, init) => {
    if (init?.method !== 'GET') throw Error('Solo se permiten lecturas');
    requests.push(url);
    return Response.json(url.searchParams.get('select') === 'id,xml_raw'
      ? [{ id: pago.id, xml_raw: xml }] : [...facturas, pago]);
  }, async () => {
    const cartera = await supabaseCxcSat.getCxcCxpAging(companyId, '2026-02-28');
    expect(cartera.cxcItems.map(item => item.saldoInsolutoMxn)).toEqual([20, 80]);
    const enero = await supabaseCfdi.getCfdis(companyId, { includeXml: false, ejercicio: 2026, periodo: 1 });
    const febrero = await supabaseCfdi.getCfdis(companyId, { includeXml: false, ejercicio: 2026, periodo: 2 });
    expect(enero.find(r => r.id === pago.id)).toMatchObject({ fechaPago: '2026-01-31', xmlRaw: '' });
    expect(febrero).toHaveLength(0);
  });
  expect(requests[2]?.searchParams.get('or')).toContain('fecha_pago.is.null');
  expect(requests[1]?.searchParams.get('id')).toBe('in.(rep)');
  for (const url of requests) expect(url.searchParams.get('company_id')).toBe('eq.' + companyId);
});

test('Los datos estructurados tienen prioridad y las relaciones corruptas no se sustituyen en silencio', () => {
  const source = { ...pago, xml_raw: xml };
  const manual = [{ idDocumento: ids[1]!, impPagado: 17, numParcialidad: 1, impSaldoAnt: 100, impSaldoInsoluto: 83 }];
  expect(readRelated('[]', source)?.map(r => r.impPagado)).toEqual([80, 20]);
  expect(readRelated(manual, source)).toEqual(manual);
  expect(() => readRelated('[{', source)).toThrow('ilegibles');
});

test('La verificación manual conserva un error definitivo aunque el estado de sesión sea cero', async () => {
  const calls: string[] = [];
  await withLocalQueries((url) => {
    calls.push(url.pathname);
    return Response.json({ ok: true, results: [
      { id: 'agotada', estadoSolicitud: 'ERROR', estadoSat: '0', tipoSolicitud: 'RECIBIDOS' },
      { id: 'lista', estadoSolicitud: 'TERMINADA', estadoSat: '3', tipoSolicitud: 'EMITIDOS', numeroCfdis: 4 }
    ] });
  }, async () => {
    const res = await supabaseFielAndSoap.verifyPendingSatRequests(companyId);
    expect(res).toMatchObject({ rejectedCount: 1, pendingCount: 0, downloadedCount: 4 });
    expect(res.message).toMatch(/parcial.*Recibidas.*Emitidas/i);
  });
  expect(calls).toHaveLength(1);
});

test('Solo se comunica un rango vacío cuando existe confirmación, incluso sin inserciones', () => {
  const done = { estadoSolicitud: 'TERMINADA', codigoEstadoSat: '5000', numeroCfdis: 0 };
  const existing = { ...done, mensajeSat: 'Los 2 comprobantes ya existían en la Bóveda.' };
  expect(summarizeSatVerification([existing]).message).toContain('ya existían');
  expect(summarizeSatVerification([done]).message).not.toContain('confirmó 0');
  expect(summarizeSatVerification([{ ...done, codigoEstadoSat: '5004' }]).message).toContain('confirmó 0');
});
