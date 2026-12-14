import { describe, expect, test } from 'bun:test';
import { createMockCatalog } from '../src/shared/__tests__/test-helpers';
import { buildLibreCargaProposal as build } from '../src/lib/librecarga/propuesta';
import { paymentCents } from '../src/lib/librecarga/moneda';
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
    ['role:fx_gain', 'acc-ventas'],
    ['role:advance_supplier', 'acc-honorarios'],
    ['clearing:payment', 'acc-clientes'],
    ...(rounding ? [['role:rounding', 'acc-costo-cloud']] : []),
  ] as [string, string][];
  return {
    companyId, companyRfc: 'AAA010101AAA', accounts, documents: [], parties: [], segments: [],
    options: {date, openingVerified: false}, locked: false,
    mappings: entries.map(([key, account_id]) => ({key, company_id: companyId, account_id, segment_id: null})),
  };
}
function payment(amount = 100): Proposal {
  return {
    company_id: companyId, id: 'p1', kind: 'payment', version: 1, source: 'pago', status: 'pending',
    created_at: date, updated_at: date, previous_poliza_id: null, poliza_id: null, reason: null,
    data: {
      date, currency: 'USD', rate: 18.5, reference: 'Pago 1', amount, state: 'active', bankId: 'USD',
      applications: [{id:'f1', currency:'USD', rate:18.5, amount, applied: amount}],
    },
  };
}


describe('Valuación entre LibreCarga y LibrePaq', () => {
  test('FIN-05 el anticipo y la deuda comparten el centavo de la parcialidad sin generar FX', () => {
    const first = payment(50.01), last = payment(49.99);
    for (const p of [first,last]) {
      p.kind = 'advance_apply';
      p.data.advanceRate = 18.5;
    }
    first.data.advanceMxn = 925.18;
    first.data.applications![0]!.appliedMxn = 925.18;
    const rows = [first,last].flatMap(p => build(p,context(false)).movements);
    expect(rows.map(m => [m.accountId,m.cargo,m.abono])).toEqual([
      ['acc-proveedores',925.18,0],['acc-honorarios',0,925.18],
      ['acc-proveedores',924.82,0],['acc-honorarios',0,924.82],
    ]);
    expect(rows[1]!.abonoMe! + rows[3]!.abonoMe!).toBe(100);
  });

  test('FIN-05 separa el centavo de dos facturas y rechaza saldos o cuentas sin validar', () => {
    const p = payment(50.01);
    p.kind = 'advance_apply';
    p.data.advanceRate = 18.5;
    p.data.advanceMxn = 925.18;
    expect(build(p,context()).movements.map(m => [m.accountId,m.cargo,m.abono])).toEqual([
      ['acc-proveedores',925.19,0],['acc-honorarios',0,925.18],['acc-costo-cloud',0,0.01],
    ]);
    expect(() => build(p,context(false))).toThrow('role:rounding');
    for (const value of [925.17,925.181,0,-1,NaN]) {
      p.data.advanceMxn = value;
      expect(() => build(p,context())).toThrow();
    }
  });

  for (const rate of [19.5, 17.5]) {
    test('FIN-05 cancela anticipos por su costo original al aplicar a ' + rate, () => {
      const p = payment();
      p.kind = 'advance_apply';
      p.data.rate = rate;
      p.data.applications = [{ id:'doc', currency:'MXN', rate:1, amount:100, applied:rate*100 }];
      expect(() => build(p,context())).toThrow('tipo de cambio');
      p.data.advanceRate = 18.5;
      const rows = build(p,context()).movements;
      expect(rows[0]?.cargo).toBe(rate*100);
      expect(rows[1]).toMatchObject({accountId:'acc-honorarios',abono:1850,abonoMe:100,tipoCambio:18.5});
      expect(rows[2]).toMatchObject(rate > 18.5
        ? {accountId:'acc-ventas',abono:100}
        : {accountId:'acc-sueldos',cargo:100});
    });
    test('FIN-08 registra la diferencia del pago a ' + rate + ' sin alterar la deuda', () => {
      const p = payment();
      p.data.rate = rate;
      expect(() => build(p,context())).toThrow('diferencial');
      p.data.fx = (rate-18.5)*100;
      const rows = build(p,context()).movements;
      expect(rows[0]).toMatchObject({accountId:'acc-bancos',abono:rate*100,abonoMe:100});
      expect(rows[1]).toMatchObject({accountId:'acc-proveedores',cargo:1850,cargoMe:100});
      expect(rows[2]).toMatchObject(rate > 18.5
        ? {accountId:'acc-sueldos',cargo:100}
        : {accountId:'acc-ventas',abono:100});
      p.data.applications![0]!.applied = 99.99;
      expect(() => build(p,context())).toThrow('aplicado');
    });
  }

  for (const amounts of [[50.01,1949.99],[50.01,100.01,150.01,1699.97]]) {
    test('FIN-09 lote de ' + amounts.length + ' facturas sin diferencial ficticio', () => {
      const p = payment(2000);
      p.data.applications = amounts.map((amount,i) => ({
        id:String(i), amount, applied:amount, rate:18.5, currency:'USD',
      }));
      expect(() => build(p,context(false))).toThrow('role:rounding');
      const rows = build(p,context()).movements;
      expect(rows).toHaveLength(amounts.length+2);
      expect(rows[0]).toMatchObject({accountId:'acc-bancos',abono:37000,abonoMe:2000});
      expect(rows.at(-1)).toMatchObject({accountId:'acc-costo-cloud',abono:amounts.length/200});
      p.kind = 'receipt';
      expect(build(p,context()).movements.at(-1))
        .toMatchObject({accountId:'acc-costo-cloud',cargo:amounts.length/200});
    });

    test('FIN-09 REP de ' + amounts.length + ' facturas cuadra en USD y no repite el banco', () => {
      const p = payment(amounts[0]), ctx = context();
      p.kind = 'rep';
      p.source = 'supplier:0';
      p.status = 'blocked';
      p.data.state = 'pending';
      p.data.relatedUuid = 'f0';
      p.data.supplierBatch = {id:'lote', applications:amounts.map((amount,i) => ({
        id:String(i), uuid:'f'+i, amount, applied:amount, rate:18.5, currency:'USD',
      }))};
      ctx.options.repUuid = 'REP';
      const relatedDocs = amounts.map((amount,i) => ({
        idDocumento:'f'+i, numParcialidad:1, impSaldoAnt:amount, impPagado:amount, impSaldoInsoluto:0,
        monedaDr:'USD', pagoMoneda:'USD', pagoTipoCambio:18.5, fechaPago:date,
      }));
      const fiscal = {
        companyId,fecha:date,direction:'RECIBIDO',emisorRfc:'BBB010101BBB',receptorRfc:ctx.companyRfc,
        statusSat:'VIGENTE',metodoPago:'PPD',isrRetenido:0,ivaRetenido:0,descuento:0,
      };
      ctx.documents = amounts.map((amount,i) => ({
        ...fiscal,uuid:'f'+i,moneda:'USD',tipoCambio:18.5,total:amount,tipoComprobante:'I',
      } as CfdiDocument));
      ctx.cfdi = {
        ...fiscal,uuid:'REP',tipoComprobante:'P',moneda:'MXN',tipoCambio:1,total:37000,
        subtotal:32000,ivaTrasladado:5000,relatedDocs,
      } as CfdiDocument;
      const plan = build(p,ctx);
      expect(plan.poliza.supplierBatchId).toBe('lote');
      expect(plan.movements.some(m => m.accountId === 'acc-bancos')).toBe(false);
      expect(plan.movements.map(m => m.cargo+m.abono)).toEqual([5000,5000]);
      relatedDocs[0]!.impPagado += 0.01;
      relatedDocs[1]!.impPagado -= 0.01;
      expect(() => build(p,ctx)).toThrow('centavo');
    });
  }
  test('FIN-09 exactitud de EquivalenciaDR en lotes de monedas distintas', () => {
    expect(paymentCents(925.19,18.5)).toBe(5001);
    expect(paymentCents(1.01,2)).toBe(51);
    expect(paymentCents(1,1e-5)).toBe(10000000);
    for(const rate of [undefined,0,-1,Infinity]) expect(() => paymentCents(1,rate)).toThrow();
  });

  test('TES-01 usa el banco USD y conserva aplicación y paridad de la factura', () => {
    const p = payment(1950);
    p.data = {
      ...p.data, currency:'MXN', rate:1, bankAmount:100,bankRate:19.5,bankCurrency:'USD',fx:100,
      applications:[{id:'doc',currency:'USD',rate:18.5,amount:1950,applied:100}],
    };
    expect(build(p,context()).movements).toMatchObject([
      {accountId:'acc-bancos',abono:1950,abonoMe:100,tipoCambio:19.5,monedaOrigen:'USD'},
      {accountId:'acc-proveedores',cargo:1850,cargoMe:100,tipoCambio:18.5},
      {accountId:'acc-sueldos',cargo:100},
    ]);
    for(const changes of [{bankAmount:100.01},{bankAmount:undefined},{bankRate:19},{bankCurrency:undefined},{bankId:null}]) {
      expect(() => build({...p,data:{...p.data,...changes}},context())).toThrow('bancario');
    }
    const c=context();
    c.accounts.find(a=>a.id==='acc-bancos')!.currency='MXN';
    expect(() => build(p,c)).toThrow('moneda');
  });

  test('TES-01 cobro en pesos a cuenta USD conserva pesos al redondear la cartola', () => {
    const p=payment(1951);
    p.kind='receipt';
    p.data={
      ...p.data,currency:'MXN',rate:1,bankAmount:100.05,bankRate:19.5,bankCurrency:'USD',
      applications:[{id:'doc',currency:'MXN',rate:1,amount:1951,applied:1951}],
    };
    expect(build(p,context()).movements).toMatchObject([
      {accountId:'acc-bancos',cargo:1951,cargoMe:100.05,tipoCambio:19.5,monedaOrigen:'USD'},
      {accountId:'acc-clientes',abono:1951},
    ]);
  });

  test('TES-01 banco MXN recibe el importe convertido del cobro en USD', () => {
    const p=payment(),c=context();
    p.kind='receipt';
    p.data={...p.data,bankCurrency:'MXN',bankRate:1,bankAmount:1850};
    c.accounts.find(a=>a.id==='acc-bancos')!.currency='MXN';
    const rows=build(p,c).movements;
    expect(rows[0]).toMatchObject({accountId:'acc-bancos',cargo:1850});
    expect(rows[0]?.cargoMe).toBeUndefined();
    expect(rows[1]?.abonoMe).toBe(100);
    p.data.bankAmount=1850.01;
    expect(() => build(p,c)).toThrow('bancario');
  });
});
