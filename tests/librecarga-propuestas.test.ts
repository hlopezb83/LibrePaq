import { describe, expect, test } from 'bun:test';
import { buildLibreCargaProposal as build } from '../src/lib/librecarga/propuesta';
import { createMockCatalog } from '../src/shared/__tests__/test-helpers';
import { roleKeys } from '../src/lib/librecarga/cuentas';
import { documentDirection } from '../src/lib/librecarga/documentos';
import { buildAutoPolizaPlan } from '../src/shared/engine/auto-poliza.engine';
import type { CfdiDocument } from '../src/shared/types';
import type { BridgeData, PlanContext, Proposal, SourceKind } from '../src/lib/librecarga/types';

const company = 'comp-test', day = '2026-12-13', uuid = 'A0000000-0000-4000-8000-000000000001';
const base: BridgeData = {
  date: day,
  currency: 'MXN',
  amount: 116,
  rate: 1,
  reference: 'F100',
  state: 'active',
  bankId: 'bank-1',
};
function event(kind: SourceKind, changes: Partial<BridgeData> = {}): Proposal {
  return {
    id: 'e1',
    kind,
    company_id: company,
    source: 'r1',
    version: 1,
    data: { ...base, ...changes },
    status: 'pending',
    reason: null,
    poliza_id: null,
    previous_poliza_id: null,
    created_at: day,
    updated_at: day,
  };
}
function context(): PlanContext {
  const { accounts } = createMockCatalog();
  const keys = [
    ...roleKeys.map((k) => 'role:' + k),
    'clearing:receipt',
    'clearing:payment',
    'bank:bank-1',
    'bank:bank-2',
    'cash:MXN',
  ];
  const defaults: Record<string, string> = {
    'role:revenue': 'acc-ventas',
    'role:cost': 'acc-costo-cloud',
    'role:receivable': 'acc-clientes',
    'role:payable': 'acc-proveedores',
    'bank:bank-1': 'acc-bancos',
  };
  const mappings = keys.map((key, i) => {
    let id = defaults[key];
    if (!id) {
      id = 'mapping-' + i;
      accounts.push({ ...accounts[1]!, code: '110-90-' + String(i).padStart(3, '0'), id, name: key });
    }
    return { company_id: company, key, account_id: id, segment_id: null };
  });
  return {
    companyId: company,
    companyRfc: 'AAA010101AAA',
    accounts,
    mappings,
    segments: [],
    documents: [],
    parties: [],
    locked: false,
    options: { date: day, openingVerified: false },
  };
}
function cfdi(p: Proposal, extra: Partial<CfdiDocument> = {}): CfdiDocument {
  const dir = documentDirection(p), received = dir === 'RECIBIDO';
  return {
    id: 'c',
    companyId: company,
    uuid,
    fecha: day,
    tipoComprobante: 'I',
    direction: dir,
    serie: 'F',
    folio: '100',
    emisorRfc: received ? 'BBB010101BBB' : 'AAA010101AAA',
    emisorNombre: 'Emisor',
    receptorRfc: received ? 'AAA010101AAA' : 'BBB010101BBB',
    receptorNombre: 'Receptor',
    conceptoPrincipal: 'Servicio',
    claveProdServ: '01010101',
    moneda: 'MXN',
    tipoCambio: 1,
    subtotal: 100,
    descuento: 0,
    ivaTrasladado: 16,
    isrRetenido: 0,
    ivaRetenido: 0,
    total: 116,
    metodoPago: 'PPD',
    formaPago: '99',
    usoCfdi: 'G03',
    statusSat: 'VIGENTE',
    polizaId: null,
    xmlRaw: '',
    ...extra,
  };
}
function amount(rows: ReturnType<typeof build>['movements'], id: string) {
  return rows.filter((m) => m.accountId === id).reduce((v, m) => v + m.cargo - m.abono, 0);
}
function id(c: PlanContext, key: string) {
  return c.mappings.find((m) => m.key === key)!.account_id!;
}

describe('Bandeja LibreCarga y aprobación humana', () => {
  test('controla empresa, período y versión, evita movimiento para cancelación sin original', () => {
    const p = event('receipt'), c = context();
    expect(() => build(p, { ...c, companyId: 'otro' })).toThrow('empresa');
    expect(() => build(p, { ...c, locked: true })).toThrow('abierto');
    expect(() => build({ ...p, status: 'approved' }, c)).toThrow('resuelta');
    expect(() => build(event('receipt', { state: 'cancelled' }), c)).toThrow('original');
    const reverse = build({ ...event('receipt', { state: 'cancelled' }), previous_poliza_id: 'pol-1' }, c);
    expect(reverse.movements).toEqual([]);
    expect(reverse.poliza.fecha).toBe(day);
  });
  test('apertura exige confirmación humana, registra únicamente saldo documental verificado', () => {
    const p = event('sale', {
        opening: true,
        date: '2026-11-30',
        cutoff: day,
        openAmount: 93,
        existingBalance: 1200,
      }),
      c = context();
    expect(() => build(p, c)).toThrow('Verifica');
    c.options = { ...c.options, openingVerified: true, openingAmount: 60 };
    expect(amount(build(p, c).movements, 'acc-clientes')).toBe(60);
    c.options.openingAmount = 94;
    expect(() => build(p, c)).toThrow('saldo');
    c.options.openingAmount = 0;
    expect(build(p, c).poliza.evidenceOnly).toBe(true);
  });
  test('apertura bancaria negativa usa signo de la cuenta, TC y cotejo previo en MXN', () => {
    const p = {
      ...event('payment', {
        opening: true,
        date: '2026-11-30',
        cutoff: day,
        currency: 'USD',
        rate: 18,
        openAmount: 50,
        existingBalance: -800,
      }),
      source: 'opening:bank-1',
    };
    const c = context();
    c.options.openingVerified = true;
    expect(() => build(p, c)).toThrow('no corresponde a USD');
    c.accounts.find(a => a.id === 'acc-bancos')!.currency = 'USD';
    expect(() => build(p, c)).toThrow('saldo en moneda original');
    c.bankNominal = -45;
    expect(() => build(p, c)).toThrow('requieren conciliación');
    p.data.rate = 20;
    p.data.existingBalance = -900;
    const lines = build(p, c).movements;
    expect(amount(lines, 'acc-bancos')).toBe(-100);
    expect(lines[0]).toMatchObject({ abonoMe: 5, tipoCambio: 20, monedaOrigen: 'USD' });
    p.data.existingBalance = -1000;
    c.bankNominal = -50;
    expect(build(p, c).movements).toEqual([]);
  });
  for (const kind of ['sale', 'purchase'] as const) {
    test(kind + ' rechaza diferencias de método y enlaces contra banco o caja antes de contabilizar', () => {
      const p = event(kind, { method: 'PPD' }), c = context();
      c.cfdi = cfdi(p, { metodoPago: 'PUE' });
      expect(() => build(p, c)).toThrow('método de pago');
      p.data.method = 'PUE';
      const key = kind === 'sale' ? 'clearing:receipt' : 'clearing:payment';
      const mapping = c.mappings.find((m) => m.key === key)!;
      for (const k of ['bank:bank-1', 'bank:bank-2', 'cash:MXN']) {
        mapping.account_id = id(c, k);
        expect(() => build(p, c)).toThrow('enlace PUE');
      }
      c.cfdi.metodoPago = 'PPD';
      expect(() => build(p, c)).toThrow('método de pago');
    });
    test(kind + ' PPD IVA separado y PUE conciliado con el banco una vez', () => {
      const p = event(kind), c = context();
      c.cfdi = cfdi(p);
      const doc = build(p, c);
      const account = kind === 'sale' ? 'acc-clientes' : 'acc-proveedores', sign = kind === 'sale' ? 1 : -1;
      expect(amount(doc.movements, account)).toBe(sign * 116);
      expect(doc.movements).toHaveLength(3);
      c.cfdi.metodoPago = 'PUE';
      const cashDoc = build(p, c);
      const key = kind === 'sale' ? 'clearing:receipt' : 'clearing:payment';
      expect(amount(cashDoc.movements, id(c, key))).toBe(sign * 116);
      expect(amount(cashDoc.movements, 'acc-bancos')).toBe(0);
      const pay = event(kind === 'sale' ? 'receipt' : 'payment', { relatedUuid: uuid });
      c.documents = [c.cfdi];
      const cash = build(pay, c);
      expect(amount(cash.movements, id(c, key))).toBe(-sign * 116);
      expect(amount(cash.movements, 'acc-bancos')).toBe(sign * 116);
    });
  }
  test('restringe folio, fecha, RFC y CFDI ya contabilizado', () => {
    const p = event('sale', { uuid }), c = context();
    c.cfdi = cfdi(p, { uuid: 'otro' });
    expect(() => build(p, c)).toThrow('UUID');
    c.cfdi = cfdi(p, { fecha: '2026-10-10' });
    expect(() => build(p, c)).toThrow('fecha');
    c.cfdi = cfdi(p, { emisorRfc: 'OTRO' });
    expect(() => build(p, c)).toThrow('RFC');
    c.cfdi = cfdi(p, { polizaId: 'pol-existente' });
    expect(() => build(p, c)).toThrow('póliza');
  });
  for (const [kind, dir] of [['sale_credit', 'EMITIDO'], ['purchase_credit', 'RECIBIDO']] as const) {
    test(kind + ' exige la factura base y conserva el motor fiscal de notas', () => {
      const p = event(kind, { relatedUuid: uuid }), c = context(), original = cfdi(p);
      c.cfdi = cfdi(p, { uuid: 'credit', uuidRelacionado: uuid, tipoComprobante: 'E', direction: dir });
      expect(() => build(p, c)).toThrow('bóveda');
      c.documents = [original];
      c.overrides = { relatedIsPpd: true };
      const result = build(p, c);
      expect(result.movements.length).toBeGreaterThanOrEqual(3);
      expect(amount(result.movements, 'acc-bancos')).toBe(0);
    });
  }
  for (const supplier of [false, true]) {
    test((supplier ? 'REP proveedor cotejado en bóveda' : 'REP cliente') + ' reclasifica sólo IVA', () => {
      const p = {
          ...event('rep', { relatedUuid: uuid, state: supplier ? 'pending' : 'active' }),
          source: supplier ? 'supplier:p1' : 'customer:r1',
        },
        c = context();
      const original = cfdi(p);
      c.cfdi = cfdi(p, {
        uuid: 'rep',
        uuidRelacionado: uuid,
        tipoComprobante: 'P',
        fechaPago: day,
        relatedDocs: [{
          idDocumento: uuid,
          numParcialidad: 1,
          impSaldoAnt: 116,
          impPagado: 116,
          impSaldoInsoluto: 0,
          monedaDr: 'MXN',
        }],
      });
      c.documents = [original];
      if (supplier) {
        expect(() => build(p, c)).toThrow();
        c.options.repUuid = 'rep';
      }
      const plan = build(p, c);
      expect(plan.movements).toHaveLength(2);
      expect(plan.movements.map((m) => m.cargo + m.abono)).toEqual([16, 16]);
      expect(amount(plan.movements, 'acc-bancos')).toBe(0);
      expect(buildAutoPolizaPlan(c.cfdi, c.accounts).movements.length).toBeGreaterThan(2);
      if (supplier) {
        expect(plan.poliza.repUuid).toBe('rep');
        c.cfdi.fechaPago = '2026-12-01';
        expect(() => build(p, c)).toThrow('fecha de pago');
        c.cfdi.fechaPago = day;
      } else {
        const issued = {...p, data:{...p.data, paymentOn: day}};
        expect(build(issued, c).movements).toHaveLength(2);
        c.cfdi.fechaPago = '2026-12-01';
        expect(() => build(issued, c)).toThrow('fecha de pago');
        c.cfdi.fechaPago = day;
      }
      c.cfdi.ivaTrasladado = 0;
      expect(build(p, c).poliza.evidenceOnly).toBe(true);
    });
  }
  test('transferencia multimoneda con comisión y cobro con diferencial documentado', () => {
    const c = context(), b = c.accounts.find((a) => a.id === 'acc-bancos')!;
    b.currency = 'USD';
    const p = event('transfer', {
      amount: 50,
      currency: 'USD',
      rate: 18,
      targetBankId: 'bank-2',
      targetCurrency: 'MXN',
      targetAmount: 900,
      fee: 2,
    });
    const rows = build(p, c).movements;
    expect(amount(rows, 'acc-bancos')).toBe(-936);
    expect(amount(rows, id(c, 'role:fee'))).toBe(36);
    const r = event('receipt', {
      amount: 50,
      currency: 'USD',
      rate: 18,
      fx: 50,
      applications: [{ id: 'i', uuid, amount: 50, applied: 50, currency: 'USD', rate: 17 }],
    });
    c.documents = [cfdi(r, { moneda: 'USD', tipoCambio: 17 })];
    expect(amount(build(r, c).movements, id(c, 'role:fx_gain'))).toBe(-50);
    r.data.fx = -50;
    expect(() => build(r, c)).toThrow('diferencial');
  });
  for (
    const [kind, debit, credit] of [
      ['advance', 'role:advance_supplier', 'bank:bank-1'],
      ['advance_refund', 'bank:bank-1', 'role:advance_supplier'],
      ['advance_apply', 'role:payable', 'role:advance_supplier'],
      ['adjustment', 'role:payable', 'role:adjustment'],
      ['commission', 'role:cost', 'role:commission_payable'],
      ['commission_payment', 'role:commission_payable', 'role:unapplied_payment'],
      ['insurance', 'role:cost', 'role:payable'],
      ['accrual_cost', 'role:cost', 'role:accrual_cost'],
      ['accrual_income', 'role:accrual_income', 'role:revenue'],
    ] as const
  ) {
    test(kind + ' · partida doble y cuenta de contrapartida', () => {
      const c = context(),
        p = event(kind, { applications: [{ id: 'i', applied: 116, amount: 116, currency: 'MXN', rate: 1 }] });
      if (kind === 'commission_payment') {
        expect(() => build(p, c)).toThrow('cargo bancario');
        p.data.support = 'bank:' + uuid.toLowerCase();
        c.accounts.find((a) => a.id === id(c, debit))!.type = 'PASIVO';
        c.accounts.find((a) => a.id === id(c, credit))!.type = 'ACTIVO';
        expect(amount(build(p, c).movements, id(c, 'bank:bank-1'))).toBe(0);
        const cash = event('commission_payment', { bankId: undefined, method: 'Efectivo' });
        expect(amount(build(cash, c).movements, id(c, 'cash:MXN'))).toBe(-116);
      }
      if (kind === 'adjustment') {
        p.data.bankId = undefined;
        expect(() => build(p, c)).toThrow('autorización');
        p.data.support = 'cxp:' + uuid;
        const map = c.mappings.find((m) => m.key === 'role:adjustment')!;
        const valid = map.account_id;
        map.account_id = id(c, 'bank:bank-1');
        expect(() => build(p, c)).toThrow('efectivo');
        map.account_id = valid;
      }
      const rows = build(p, c).movements;
      expect(amount(rows, id(c, debit))).toBe(116);
      expect(amount(rows, id(c, credit))).toBe(-116);
    });
  }
  test('embarques y fondos de terceros preservan centavos, linaje y segmento', () => {
    const c = context(),
      p = event('accrual_income', {
        amount: 100,
        allocations: [{ shipmentId: 's1', reference: 'S1', mode: 'AIR', amount: 30 }, {
          shipmentId: 's2',
          reference: 'S2',
          mode: 'AIR',
          amount: 70,
          thirdParty: true,
        }],
      });
    expect(() => build(p, c)).toThrow('segmento');
    c.segments = [{ companyId: company, id: 'seg', code: 'A', name: 'Aéreo', isActive: true }];
    c.mappings.push({ company_id: company, key: 'mode:AIR', segment_id: 'seg', account_id: null });
    const rows = build(p, c).movements;
    expect(amount(rows, id(c, 'role:revenue'))).toBe(-30);
    expect(amount(rows, id(c, 'role:third_party'))).toBe(-70);
    expect(rows.filter((m) => m.businessSegmentId).map((m) => m.shipmentId)).toEqual(['s1', 's2']);
    p.data.allocations![1]!.amount = 69;
    expect(() => build(p, c)).toThrow('incompleto');
  });
  test('REP de USD normalizado a MXN comprueba cada factura, importe y paridad', () => {
    const p = event('rep', { amount: 100, currency: 'USD', rate: 18, relatedUuid: uuid }), c = context();
    const dr = {
      idDocumento: uuid,
      numParcialidad: 1,
      impSaldoAnt: 100,
      impPagado: 100,
      impSaldoInsoluto: 0,
      monedaDr: 'USD',
      pagoMoneda: 'USD',
      pagoTipoCambio: 18,
    };
    c.cfdi = cfdi(p, {
      uuid: 'rep-usd',
      tipoComprobante: 'P',
      uuidRelacionado: uuid,
      total: 1800,
      subtotal: 1800,
      ivaTrasladado: 0,
      relatedDocs: [dr],
    });
    c.documents = [cfdi(p, { moneda: 'USD', tipoCambio: 18, total: 100 })];
    expect(build(p, c).document).toEqual({ uuid: 'rep-usd', currency: 'MXN', amount: 1800 });
    c.cfdi.total = 1799.99;
    expect(() => build(p, c)).toThrow('importe');
    c.cfdi.total = 1800;
    dr.impPagado = 99.99;
    expect(() => build(p, c)).toThrow('concilian');
    dr.impPagado = 100;
    dr.pagoTipoCambio = 17;
    expect(() => build(p, c)).toThrow('tipo de cambio');
    dr.pagoTipoCambio = 18;
    c.cfdi.relatedDocs = [];
    expect(() => build(p, c)).toThrow('desglose');
  });
  test('REP proveedor desde la segunda factura coteja todo el lote sin repetir el banco', () => {
    const c = context(), invoices = [uuid, 'A0000000-0000-4000-8000-000000000002'];
    const applications = [80, 36].map((amount, i) => ({
      id: 'p' + i,
      uuid: invoices[i]!,
      amount,
      applied: amount,
      currency: 'MXN',
    }));
    const p = {
      ...event('rep', {
        amount: 36,
        state: 'pending',
        relatedUuid: invoices[1]!,
        supplierBatch: { id: 'lote', applications },
      }),
      status: 'blocked' as const,
      source: 'supplier:p1',
    };
    c.options.repUuid = 'agrupado';
    c.documents = invoices.map((id) => cfdi(p, { uuid: id }));
    const relatedDocs = applications.map((a) => ({
      idDocumento: a.uuid,
      numParcialidad: 1,
      impSaldoAnt: a.amount,
      impPagado: a.amount,
      impSaldoInsoluto: 0,
      monedaDr: 'MXN',
    }));
    c.cfdi = cfdi(p, {
      uuid: 'agrupado',
      tipoComprobante: 'P',
      fechaPago: day,
      relatedDocs,
    });
    const plan = build(p, c);
    expect(plan.poliza.supplierBatchId).toBe('lote');
    expect(plan.movements.map((m) => m.cargo + m.abono)).toEqual([16, 16]);
    expect(amount(plan.movements, 'acc-bancos')).toBe(0);
    expect(p.data.amount).toBe(36);
    expect(() => build({ ...p, source: 'supplier:p3' }, c)).toThrow('lote');
    applications[0]!.amount = 79.99;
    expect(() => build(p, c)).toThrow('importe');
    applications[0]!.amount = 80;
    c.cfdi = { ...c.cfdi, relatedDocs: [relatedDocs[1]!], total: 36, subtotal: 31.03, ivaTrasladado: 4.97 };
    expect(build(p, c).poliza.supplierBatchId).toBeUndefined();
  });
  test('REP agrupado sólo autoriza todos los documentos e importes acreditados', () => {
    const p = event('rep', { amount: 116, relatedUuid: uuid }), c = context();
    const partition = (idDocumento: string, impPagado: number) => ({
      idDocumento,
      numParcialidad: 1,
      impSaldoAnt: impPagado,
      impPagado,
      impSaldoInsoluto: 0,
      monedaDr: 'MXN',
    });
    c.cfdi = cfdi(p, {
      uuid: 'rep',
      uuidRelacionado: uuid,
      tipoComprobante: 'P',
      relatedDocs: [partition(uuid, 80), partition('invoice2', 36)],
    });
    c.documents = [cfdi(p), cfdi(p, { uuid: 'invoice2' })];
    expect(() => build(p, c)).toThrow('concilian');
    p.data.applications = [{ id: 'a1', uuid, amount: 80, applied: 80, currency: 'MXN' }, {
      id: 'a2',
      uuid: 'invoice2',
      amount: 36,
      applied: 36,
      currency: 'MXN',
    }];
    expect(build(p, c).movements).toHaveLength(2);
    p.data.applications[1]!.amount = 35.99;
    expect(() => build(p, c)).toThrow('centavo');
  });
  test('apertura de anticipo y nota de proveedor abren saldos deudores y sólo contra capital de apertura', () => {
    const c = context();
    c.options = { date: day, openingVerified: true, openingAmount: 50 };
    for (
      const [kind, key] of [['advance', 'role:advance_supplier'], [
        'purchase_credit',
        'role:payable',
      ]] as const
    ) {
      const p = event(kind, { opening: true, openAmount: 60, date: '2026-11-30', cutoff: day });
      const plan = build(p, c);
      expect(amount(plan.movements, id(c, key))).toBe(50);
      expect(amount(plan.movements, id(c, 'role:opening'))).toBe(-50);
      expect(amount(plan.movements, 'acc-bancos')).toBe(0);
    }
  });
  for (
    const [kind, key, sign] of [['receipt', 'role:unapplied_receipt', 1], [
      'payment',
      'role:unapplied_payment',
      -1,
    ]] as const
  ) {
    test('cartola ' + kind + ' con soporte y sin aplicación mantiene banco sin cartera ni IVA', () => {
      const c = context(),
        p = { ...event(kind, { category: 'banco_sin_aplicacion', support: 'mov-5' }), source: 'bank:mov-5' };
      const suspense = c.accounts.find((a) => a.id === id(c, key))!;
      suspense.type = kind === 'receipt' ? 'PASIVO' : 'ACTIVO';
      suspense.satGroupCode = 'dedicada-01';
      const shown = build(p, c);
      expect(shown.movements).toHaveLength(2);
      expect(amount(shown.movements, 'acc-bancos')).toBe(sign * 116);
      expect(amount(shown.movements, suspense.id)).toBe(-sign * 116);
      expect(shown.cfdi).toBeNull();
      for (
        const invalid of [{ support: 'otro' }, { category: 'otro' }, { relatedUuid: uuid }, { fx: 1 }, {
          applications: [{ id: 'p', amount: 116, applied: 116, currency: 'MXN' }],
        }]
      ) {
        expect(() => build({ ...p, data: { ...p.data, ...invalid } }, c)).toThrow('cartola');
      }
      c.options.date = '2026-12-12';
      expect(() => build(p, c)).toThrow('anterior');
      c.options.date = day;
      expect(build(p, c).poliza.fecha).toBe(day);
      c.options.date = '2027-01-08';
      expect(build(p, c).poliza.fecha).toBe('2027-01-08');
      const cancel = build({
        ...p,
        previous_poliza_id: 'pol-cartola',
        data: { ...p.data, state: 'cancelled' },
      }, c);
      expect(cancel.movements).toEqual([]);
      expect(cancel.poliza.evidenceOnly).toBeUndefined();
      c.mappings.find((m) => m.key === key)!.account_id = kind === 'receipt'
        ? 'acc-proveedores'
        : 'acc-iva-acreditable';
      expect(() => build(p, c)).toThrow('cartera e impuestos');
      c.mappings = c.mappings.filter((m) => m.key !== key);
      expect(() => build(p, c)).toThrow(key);
    });
  }
  test('banco EUR en auxiliar MXN mantiene origen; rechaza su registro en una cuenta USD', () => {
    const c = context(), p = event('advance', { amount: 100, currency: 'EUR', rate: 21 });
    const [debit, credit] = build(p, c).movements;
    expect(debit?.cargo).toBe(2100);
    expect(credit?.abonoMe).toBe(100);
    expect(credit?.tipoCambio).toBe(21);
    expect(credit?.monedaOrigen).toBe('EUR');
    c.accounts.find((a) => a.id === 'acc-bancos')!.currency = 'USD';
    expect(() => build(p, c)).toThrow('moneda');
  });
  test('solicita revisión de una provisión recuperada o corregida en período abierto', () => {
    const p = { ...event('accrual_income', { amount: 270 }), previous_poliza_id: 'pol-provision' },
      c = context();
    c.options.date = '2027-01-02';
    const correction = build(p, c);
    expect(correction.poliza.periodo).toBe(1);
    expect(amount(correction.movements, id(c, 'role:revenue'))).toBe(-270);
  });
  test('proveedor extranjero sin XML requiere soporte, identificación confirmada y documento normalizado', () => {
    const c = context(),
      p = event('purchase', {
        foreign: true,
        support: 'sha256:'+'a'.repeat(64),
        thirdParty: 'proveedor',
        currency: 'USD',
        rate: 18,
      });
    expect(() => build(p, c)).toThrow('proveedor');
    c.options.thirdPartyId='tp';c.parties=[{id:'tp',companyId:company,rfc:'XEXX010101000',nombre:'Proveedor',rol:'PROVEEDOR',cuentaOperacionCode:'',cuentaContrapartidaCode:'',tipoTerceroDiot:'05',tipoOperacionDiot:'85',tasaIvaDefault:0,estatus69B:'LIMPIO',pais:'USA',idFiscal:'US-71',updatedAt:day}];
    c.insertCfdi = { uuid: 'EXT-S-7',third_party_id:'tp', is_foreign_no_cfdi: true };
    const plan = build(p, c);
    expect(amount(plan.movements, id(c, 'role:cost'))).toBe(2088);
    expect(plan.poliza.cfdiUuid).toBe('EXT-S-7');
    p.data.support='pantalla.pdf';expect(()=>build(p,c)).toThrow('SHA-256');
    p.data.support='sha256:'+'a'.repeat(64);c.insertCfdi.third_party_id='otro';expect(()=>build(p,c)).toThrow('seleccionado');
  });
});

describe('Importes fiscales recibidos de LibreCarga', () => {
  test('compra a crédito con descuento, bases 16 y 0, retención de ISR e IVA', () => {
    const p = event('purchase', { amount: 100 }), c = context();
    c.cfdi = cfdi(p, {
      subtotal: 120,
      descuento: 20,
      ivaTrasladado: 8,
      isrRetenido: 5,
      ivaRetenido: 3,
      total: 100,
      taxBreakdown: { base16: 50, iva16: 8, base8: 0, iva8: 0, base0: 50, baseExento: 0, ieps: 0 },
    });
    const { movements } = build(p, c);
    expect(amount(movements, 'acc-proveedores')).toBe(-100);
    expect(amount(movements, 'acc-costo-cloud')).toBe(100);
    expect(amount(movements, 'acc-iva-pend-acred')).toBe(8);
    expect(amount(movements, 'acc-ret-isr')).toBe(-5);
    expect(amount(movements, 'acc-ret-iva')).toBe(-3);
    expect(amount(movements, 'acc-bancos')).toBe(0);
  });
  test('sustitución sólo con el UUID anterior acreditado y comprobante vigente', () => {
    const prior = '00000000-3333-4444-5555-000000000001';
    const p = event('sale', { replacesUuid: prior }), c = context();
    c.cfdi = cfdi(p);
    expect(() => build(p, c)).toThrow('sustituido');
    c.cfdi.uuidRelacionado = prior;
    expect(amount(build(p, c).movements, 'acc-clientes')).toBe(116);
    c.cfdi.statusSat = 'CANCELADO';
    expect(() => build(p, c)).toThrow('cancelado');
  });
});
