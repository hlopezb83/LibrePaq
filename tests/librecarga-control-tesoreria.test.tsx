import { expect, test } from 'bun:test';
import { Children, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { QueryClient } from '@tanstack/react-query';
import { buildLibreCargaProposal as build } from '../src/lib/librecarga/propuesta';
import { treasuryConflict } from '../src/lib/librecarga/enlace';
import { Equivalencias } from '../src/views/librecarga/Configuracion';
import { SaldoApertura } from '../src/views/librecarga/SaldoApertura';
import { amount, cfdi, company, context, day, event, id, uuid } from './librecarga-fixtures';
import { exercise } from './fiscal-bancos-transiciones';

const bank = 'acc-bancos';
const payment = { id: 'd', uuid, currency: 'USD', amount: 1950, applied: 100, rate: 18.5 };
const opening = { date: '2025-12-31', cutoff: '2026-01-01', opening: true, openAmount: 100, existingBalance: 0 };

test('los cinco auxiliares permanecen separados, incluso con la misma moneda e importe', () => {
  const c = context();
  const base = c.accounts.find(a => a.id === bank)!;
  for (let i = 1; i <= 5; i++) {
    const currency = i > 3 ? 'USD' : 'MXN';
    const key = 'bank:cuenta-' + i;
    const account = { ...base, id: 'cuenta-' + i, code: '102-02-00' + i, currency } as const;
    c.accounts.push(account);
    c.mappings.push({ company_id: company, key, account_id: account.id, segment_id: null });
    const p = event('receipt', { amount: 100, bankId: account.id, rate: currency === 'USD' ? 18 : 1, currency });
    expect(build(p, c).movements[0]?.accountId).toBe(account.id);
  }
  c.mappings.push({ company_id: 'otra', key: 'cash:USD', account_id: bank, segment_id: null });
  expect(build(event('receipt'), c).movements[0]?.accountId).toBe(bank);
  c.mappings.at(-1)!.company_id = company;
  expect(() => build(event('payment'), c)).toThrow('ya está asignado');
  expect(treasuryConflict(company, 'cash:MXN', base, [])).toContain('101');
  expect(treasuryConflict(company, 'bank:uno', { ...base, type: 'PASIVO' }, [])).toContain('102');
  expect(treasuryConflict(company, 'bank:uno', base, [
    { company_id: company, key: 'clearing:payment', account_id: bank, segment_id: null },
  ])).toContain('enlace');
});

test('factura USD pagada desde MXN separa el banco de la valuación documental y rechaza discrepancias', () => {
  const c = context(), p = event('payment', { amount: 1950, fx: 100, applications: [payment], rfc: 'BBB010101BBB' });
  const doc = cfdi(event('purchase'), { moneda: 'USD', tipoCambio: 18.5, total: 100 });
  c.documents = [doc];
  const plan = build(p, c);
  expect(plan.movements[0]).toMatchObject({ accountId: bank, abono: 1950 });
  expect(plan.movements[0]!.abonoMe).toBeUndefined();
  expect(plan.movements[1]).toMatchObject({ cargo: 1850, cargoMe: 100, monedaOrigen: 'USD', tipoCambio: 18.5 });
  expect(amount(plan.movements, id(c, 'role:fx_loss'))).toBe(100);
  for (const change of [
    { receptorRfc: 'CCC010101CCC' }, { emisorRfc: 'CCC010101CCC' }, { tipoCambio: 18.8 },
    { tipoComprobante: 'E' as const }, { tipoCambioInvalido: true }, { libreCargaReversed: true },
    { moneda: 'EUR' }, { total: 99.99 },
  ]) {
    expect(() => build(p, { ...c, documents: [{ ...doc, ...change }] })).toThrow();
  }
  p.data.amount = 3900;
  p.data.applications = [payment, { ...payment, id: 'otra' }];
  expect(() => build(p, c)).toThrow('excede');
  expect(() => build(event('receipt', { rate: null, currency: 'USD' }), c)).toThrow('tipo de cambio');
});

test('el anticipo aplicado conserva su costo y nunca toma como contrapartida otro banco', () => {
  const c = context(), p = event('advance_apply', {
    amount: 1950, applications: [payment], advanceRate: 1,
  });
  c.documents = [cfdi(event('purchase'), { moneda: 'USD', tipoCambio: 18.5 })];
  const plan = build(p, c);
  expect(amount(plan.movements, bank)).toBe(0);
  expect(amount(plan.movements, id(c, 'role:advance_supplier'))).toBe(-1950);
  expect(() => build(p, { ...c, advanceAccount: bank })).toThrow('caja');
  c.documents[0]!.statusSat = 'CANCELADO';
  expect(() => build(p, c)).toThrow('vigente');
});

test('traspaso entre monedas concilia destino y comisión y rechaza diferenciales ficticios', () => {
  const c = context(), p = event('transfer', {
    amount: 100, currency: 'USD', rate: 18.5, targetCurrency: 'MXN', targetBankId: 'bank-2',
    targetAmount: 1851, fx: 1, fee: 1,
  });
  c.accounts.find(a => a.id === bank)!.currency = 'USD';
  const rows = build(p, c).movements;
  expect(amount(rows, bank)).toBe(-1868.5);
  expect(amount(rows, id(c, 'bank:bank-2'))).toBe(1851);
  expect(amount(rows, id(c, 'role:fx_gain'))).toBe(-1);
  expect(amount(rows, id(c, 'role:fee'))).toBe(18.5);
  p.data.fx = 0;
  expect(() => build(p, c)).toThrow('diferencial');
  p.data.targetAmount = 1850.001;
  expect(() => build(p, c)).toThrow('importe');
  p.data.targetCurrency = 'USD';
  p.data.targetAmount = 100;
  p.data.fx = 1;
  c.accounts.find(a => a.id === id(c, 'bank:bank-2'))!.currency = 'USD';
  expect(() => build(p, c)).toThrow('diferencial');
});

test('el REP tardío respeta parcialidad, UUID, moneda y saldos. Cancelarlo no vuelve a mover el banco', () => {
  const c = context(), p = { ...event('rep', { relatedUuid: uuid }), source: 'supplier:pago' };
  const dr = { idDocumento: uuid, impSaldoAnt: 200, impPagado: 116, impSaldoInsoluto: 84,
    numParcialidad: 2, monedaDr: 'MXN', fechaPago: day };
  c.documents = [cfdi(p, { total: 200 })];
  c.cfdi = cfdi(p, { uuid: 'rep', tipoComprobante: 'P', fecha: '2026-12-20', relatedDocs: [dr] });
  c.options.repUuid = 'rep';
  expect(amount(build(p, c).movements, bank)).toBe(0);
  const reversal = { ...p, previous_poliza_id: 'original', data: { ...p.data, state: 'cancelled' as const } };
  expect(build(reversal, c).movements).toEqual([]);
  c.options.repUuid = 'distinto';
  expect(() => build(p, c)).toThrow('seleccionado');
  c.options.repUuid = 'rep';
  c.cfdi.relatedDocs = [dr, dr];
  expect(() => build(p, c)).toThrow('parcialidad');
  c.cfdi.relatedDocs = [{ ...dr, impSaldoInsoluto: 83 }];
  expect(() => build(p, c)).toThrow('centavo');
  c.cfdi.relatedDocs = [{ ...dr, monedaDr: 'USD', equivalenciaDr: 1 }];
  expect(() => build(p, c)).toThrow('moneda');
});

test('apertura extranjera propone sólo el faltante con auxiliar y proveedor acreditados', () => {
  const c = context(), p = event('purchase', {
    ...opening, currency: 'USD', rate: 18.5, existingBalance: 370, openingAccount: 'acc-proveedores',
    foreign: true, thirdParty: 'externo', support: 'sha256:' + 'a'.repeat(64),
  });
  c.options = { date: opening.cutoff, openingVerified: true, openingAmount: 80, thirdPartyId: 'tp' };
  c.parties = [{
    id: 'tp', companyId: company, rfc: 'XEXX010101000', nombre: 'Proveedor', rol: 'PROVEEDOR',
    cuentaOperacionCode: '', cuentaContrapartidaCode: c.accounts.find(a => a.id === 'acc-proveedores')!.code,
    tipoTerceroDiot: '05', tipoOperacionDiot: '85', tasaIvaDefault: 0, estatus69B: 'LIMPIO',
    pais: 'USA', idFiscal: 'US-71', updatedAt: day,
  }];
  const plan = build(p, c);
  expect(plan.poliza).toMatchObject({ foreignSupplierId: 'tp', foreignTaxId: 'US-71', foreignCountry: 'USA' });
  c.parties[0]!.idFiscal = 'US-72';
  expect(build(p, c)).not.toEqual(plan);
  c.parties[0]!.idFiscal = 'US-71';
  c.parties[0]!.pais = 'CAN';
  expect(build(p, c)).not.toEqual(plan);
  c.parties[0]!.pais = 'USA';
  expect(plan.movements[0]).toMatchObject({ abono: 1480, abonoMe: 80 });
  expect(plan.cfdi).toBeNull();
  c.options.openingAmount = 80.01;
  expect(() => build(p, c)).toThrow('faltante');
  c.options.openingAmount = 0;
  expect(build(p, c).poliza.evidenceOnly).toBe(true);
  c.mappings.push({ company_id: company, key: 'party:supplier:externo', account_id: bank, segment_id: null });
  expect(() => build(p, c)).toThrow('no coincide');
});

test('un banco incorporado en agosto permanece en agosto y la apertura no sustituye el extracto', () => {
  const date = '2026-08-01';
  const c = context(), p = { ...event('receipt', { ...opening, date, cutoff: date, amount: 100, openingAccount: bank }),
    source: 'opening:bank-1' };
  c.options = { date, openingVerified: true };
  expect(build(p, c).poliza.periodo).toBe(8);
  for (const change of [{ cutoff: '2026-01-01' }, { cutoff: '2026-02-31' }, { existingBalance: undefined },
    { openingAccount: 'otro' }, { bankId: 'otro' }, { amount: 99 }]) {
    expect(() => build({ ...p, data: { ...p.data, ...change } }, c)).toThrow();
  }
  expect(html(<SaldoApertura p={p} options={c.options} accountLabel='Banco' error={null} change={() => {}} />))
    .toContain('pendiente hasta cotejar el extracto');
});

test('Equivalencias muestra el conflicto entre banco y caja antes de guardar', () => {
  const q = new QueryClient({ defaultOptions: { queries: { enabled: false, retry: false } } });
  q.setQueryData(['lc', company, 'catalog'], context());
  q.setQueryData(['lc', company, 'mapping-options'], []);
  function change(type: string, value: string) {
    return (tree: ReactNode) => {
      Children.forEach(tree, child => {
        if (!isValidElement<{ children?: ReactNode; onChange?: (e: { target: { value: string } }) => void }>(child)) return;
        if (child.type === type) child.props.onChange!({ target: { value } });
        else change(type, value)(child.props.children);
      });
    };
  }
  const trees = exercise(() => Equivalencias({ company }), [change('input', 'bank:nuevo'), change('select', bank)], q);
  expect(html(trees[2])).toContain('ya está asignado');
});
