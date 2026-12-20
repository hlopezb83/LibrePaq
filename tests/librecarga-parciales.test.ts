import { describe, expect, test } from 'bun:test';
import { createMockCatalog } from '../src/shared/__tests__/test-helpers';
import { buildLibreCargaProposal as build } from '../src/lib/librecarga/propuesta';
import { mxnCents } from '../src/lib/librecarga/moneda';
import { computeCfdiTotals } from '../src/lib/services/cfdi-filter';
import type { CfdiDocument } from '../src/shared/types';
import type { PlanContext, Proposal } from '../src/lib/librecarga/types';

const companyId = 'comp-test';
const date = '2026-11-25';
function context(rounding = true): PlanContext {
  const { accounts } = createMockCatalog();
  accounts.find(a => a.id === 'acc-bancos')!.currency = 'USD';
  const entries = [
    ['bank:USD', 'acc-bancos'],
    ['role:receivable', 'acc-clientes'],
    ['role:payable', 'acc-proveedores'],
    ['role:fx_loss', 'acc-sueldos'],
    ...(rounding ? [['role:rounding', 'acc-costo-cloud']] : []),
  ] as [string, string][];
  return {
    companyId, companyRfc: 'AAA010101AAA', accounts, documents: [], parties: [], segments: [],
    options: {date, openingVerified: false}, locked: false,
    mappings: entries.map(([key, account_id]) => ({key, company_id: companyId, account_id, segment_id: null})),
  };
}
function payment(appliedMxn?: number | null, amount = 50.01): Proposal {
  return {
    company_id: companyId, id: 'p1', kind: 'payment', version: 1, source: 'pago', status: 'pending',
    created_at: date, updated_at: date, previous_poliza_id: null, poliza_id: null, reason: null,
    data: {
      date, currency: 'USD', rate: 18.5, reference: 'Pago 1', amount, state: 'active', bankId: 'USD',
      applications: [{id:'f1', currency:'USD', rate:18.5, amount, applied: amount, appliedMxn}],
    },
  };
}

describe('P2-05 • aplicación de parcialidades al centavo', () => {
  test('la última parcialidad de USD 0.29 liquida la deuda sin perder el medio centavo', () => {
    const first = build(payment(36994.63, 1999.71), context()).movements;
    const last = build(payment(undefined, 0.29), context(false)).movements;
    expect(first[1]!.cargo).toBe(36994.63);
    expect(last[0]!.abono).toBe(5.37);
    expect(last[1]!.cargo).toBe(5.37);
    expect(Math.round(first[1]!.cargo * 100) + Math.round(last[1]!.cargo * 100)).toBe(3700000);
    expect(mxnCents(0.2901, 18.5)).toBe(537);
    expect(mxnCents(0.2899, 18.5)).toBe(536);
    expect(mxnCents(-0.29, 18.5)).toBe(-537);
    expect(mxnCents(1e-7, 18.5)).toBe(0);
  });
  test('la factura extranjera sin XML coincide en póliza y total de Bóveda', () => {
    const ctx = context(false);
    const evt = payment(undefined, 0.29);
    evt.kind = 'purchase';
    evt.data = {
      date, currency: 'USD', rate: 18.5, amount: 0.29, reference: 'Sin XML',
      state: 'active', foreign: true, thirdParty: 'proveedor', support: 'sha256:' + 'b'.repeat(64),
    };
    ctx.options.thirdPartyId = 'tp';
    ctx.parties = [{
      id: 'tp', companyId, rfc: 'XEXX010101000', nombre: 'Proveedor', rol: 'PROVEEDOR',
      cuentaOperacionCode: '', cuentaContrapartidaCode: ctx.accounts.find(a => a.id === 'acc-proveedores')!.code, tipoTerceroDiot: '05',
      tipoOperacionDiot: '85', tasaIvaDefault: 0, estatus69B: 'LIMPIO', pais: 'USA',
      idFiscal: 'US-71', updatedAt: date,
    }];
    ctx.mappings.push({company_id: companyId, key: 'role:cost', account_id: 'acc-costo-cloud', segment_id: null});
    const uuid = 'EXT-LC-' + 'A'.repeat(64);
    ctx.insertCfdi = {uuid, third_party_id: 'tp', is_foreign_no_cfdi: true};
    const plan = build(evt, ctx);
    const document = {
      uuid, isForeignNoCfdi: true, moneda: 'USD', tipoCambio: 18.5, subtotal: 0.29, total: 0.29,
      tipoComprobante: 'I', ivaTrasladado: 0, isrRetenido: 0, ivaRetenido: 0,
    } as CfdiDocument;
    expect(plan.movements[0]?.cargo).toBe(5.37);
    expect(plan.movements[1]?.abono).toBe(5.37);
    expect(computeCfdiTotals([document]).total).toBe(5.37);
    expect(computeCfdiTotals([{...document, tipoComprobante: 'E'}]).subtotal).toBe(-5.37);
  });
  test('al liquidar USD 2,000 conserva divisa, banco y deuda y separa el centavo de redondeo', () => {
    const first = build(payment(925.18),context()).movements;
    const last = build(payment(undefined,1949.99),context(false)).movements;
    expect(first.map(m=>[m.accountId,m.cargo,m.abono])).toEqual([
      ['acc-bancos',0,925.19],['acc-proveedores',925.18,0],['acc-costo-cloud',0.01,0],
    ]);
    expect(first[0]?.abonoMe).toBe(50.01);
    expect(first[1]?.cargoMe).toBe(50.01);
    expect(last).toHaveLength(2);
    expect(last[1]?.cargo).toBe(36074.82);
    expect(Math.round(first[1]!.cargo*100)+Math.round(last[1]!.cargo*100)).toBe(3700000);
  });
  test('invierte los signos para CxC y respeta la cuenta de cliente', () => {
    const rows = build({...payment(925.18),kind:'receipt'},context()).movements;
    expect(rows.map(m=>[m.accountId,m.cargo,m.abono])).toEqual([
      ['acc-bancos',925.19,0],['acc-clientes',0,925.18],['acc-costo-cloud',0,0.01],
    ]);
  });
  test('no reclasifica el redondeo como pérdida cambiaria', () => {
    const p = payment(925.18);
    p.data.rate = 19.5;
    p.data.fx = 50.01;
    const rows = build(p,context()).movements;
    expect(rows.find(m=>m.accountId==='acc-sueldos')?.cargo).toBe(50.01);
    expect(rows.find(m=>m.accountId==='acc-costo-cloud')?.cargo).toBe(0.01);
  });
  test('sólo exige cuenta de redondeo cuando hay diferencia y rechaza importes no verificables', () => {
    expect(build(payment(undefined,50),context(false)).movements).toHaveLength(2);
    expect(() => build(payment(925.18),context(false))).toThrow('role:rounding');
    for (const invalid of [925.17,925.181,null]) expect(() => build(payment(invalid),context())).toThrow();
    const invalid = context();
    invalid.mappings.find(m => m.key === 'role:rounding')!.account_id='acc-bancos';
    expect(() => build(payment(925.18),invalid)).toThrow('redondeo');
  });
});
