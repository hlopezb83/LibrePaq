import { test, expect } from 'bun:test';
import { buildLibreCargaProposal as build } from '../src/lib/librecarga/propuesta';
import { event, cfdi, context, amount, id, company, day, uuid } from './librecarga-fixtures';

function balanced(rows: ReturnType<typeof build>['movements']) {
  const cents = (n: number) => Math.round(n * 100);
  expect(rows.length).toBeGreaterThanOrEqual(2);
  for (const row of rows) {
    expect(row.cargo >= 0 && row.abono >= 0 && (row.cargo > 0) !== (row.abono > 0)).toBe(true);
    expect(cents(row.cargo + row.abono) / 100).toBe(row.cargo + row.abono);
  }
  expect(rows.reduce((sum,r) => sum + cents(r.cargo) - cents(r.abono), 0)).toBe(0);
}

for (const [kind, cash, sign] of [['sale','receipt',1], ['purchase','payment',-1]] as const) {
  for (const method of ['PUE','PPD'] as const) {
    test(kind+' '+method+' · dos parcialidades conservan el IVA y liquidan la cuenta sin duplicar banco', () => {
      const c = context(), p = event(kind, { method, uuid });
      const doc = cfdi(p, { metodoPago: method });
      const invoice = build(p, { ...c, cfdi: doc }).movements;
      balanced(invoice);
      c.documents = [doc];
      const key = method === 'PUE' ? 'clearing:'+cash : sign === 1 ? 'role:receivable' : 'role:payable';
      const account = id(c,key);
      expect(amount(invoice,account)).toBe(116 * sign);
      const rows = [ ...invoice ];
      for (const value of [0.01, 115.99]) {
        const move = event(cash, { amount: value, relatedUuid: uuid });
        const first = build(move, c);
        expect(build(move,c)).toEqual(first);
        balanced(first.movements);
        rows.push(...first.movements);
      }
      expect(Math.round(amount(rows, account)*100)).toBe(0);
      expect(rows.filter(r => r.accountId === 'acc-bancos')).toHaveLength(2);
      expect(amount(rows,'acc-bancos')).toBe(116 * sign);
      const move = event(cash, { relatedUuid: uuid });
      for (const other of [{ ...doc, companyId: 'ajena' },{ ...doc, statusSat: 'CANCELADO' as const }]) {
        expect(()=>build(move,{ ...c, documents: [other] })).toThrow('vigente');
      }
    });
  }
  test(cash+' · las aplicaciones de una transferencia conservan las paridades de cada documento', () => {
    const second = 'A0000000-0000-4000-8000-000000000002';
    const c = context();
    const p = event(cash, { amount: 1800, fx: 50, applications: [
      { id: 'a', uuid, amount: 900, applied: 50, currency: 'USD', rate: 17 },
      { id: 'b', uuid: second, amount: 900, applied: 45, currency: 'EUR', rate: 20 },
    ] });
    c.documents = [cfdi(event(kind), { moneda: 'USD', tipoCambio: 17 }),
      cfdi(event(kind), { uuid: second, moneda: 'EUR', tipoCambio: 20 })];
    const rows = build(p, c).movements;
    balanced(rows);
    expect(rows.filter(r=>r.accountId==='acc-bancos')).toHaveLength(1);
    expect(amount(rows,'acc-bancos')).toBe(1800 * sign);
    expect(amount(rows,id(c,sign===1?'role:fx_gain':'role:fx_loss'))).toBe(-50 * sign);
    p.data.applications![1]!.amount = 899.99;
    expect(()=>build(p,c)).toThrow('suma');
  });
}

for (const currency of ['MXN','EUR','USD'] as const) {
  test('anticipo reembolsado en '+currency+' deja saldos en cero, incluso con centavos', () => {
    const c = context();
    if (currency === 'USD') c.accounts.find(a=>a.id==='acc-bancos')!.currency = currency;
    const data = { currency, amount: 193.27, rate: currency === 'MXN' ? 1 : 18.4567 };
    const debit = build(event('advance',data),c).movements;
    const credit = build(event('advance_refund',data),c).movements;
    balanced(debit);
    balanced(credit);
    for (const key of ['role:advance_supplier','bank:bank-1']) {
      expect(amount([...debit,...credit],id(c,key))).toBe(0);
    }
  });
}

for (const kind of ['accrual_income','accrual_cost','commission','insurance'] as const) {
  test(kind+' · tres embarques conservan el centavo residual sin afectar el banco', () => {
    const c = context();
    c.segments = [{ companyId: company, id:'seg', code:'M', name:'Marítimo', isActive:true }];
    c.mappings.push({ company_id:company, key:'mode:SEA', segment_id:'seg', account_id:null });
    const p = event(kind, { amount: 100, allocations:[33.33,33.33,33.34].map((value,i)=>({
      shipmentId:'a0000000-0000-4000-8000-00000000000'+i, reference:'S'+i, mode:'SEA', amount:value,
    })) });
    const rows = build(p,c).movements;
    balanced(rows);
    expect(amount(rows,'acc-bancos')).toBe(0);
    expect(rows.filter(m=>m.businessSegmentId==='seg').map(m=>m.cargo+m.abono)).toEqual([33.33,33.33,33.34]);
    expect(()=>build(p, { ...c, locked:true })).toThrow('abierto');
    const reverse = build({ ...p, data:{ ...p.data, state:'cancelled', cancelledOn:day },
      previous_poliza_id:'original' },c);
    expect(reverse.movements).toEqual([]);
  });
}
