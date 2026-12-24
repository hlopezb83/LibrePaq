import { expect, test } from 'bun:test';
import { makeCfdi } from './cfdi-escenarios';
import { buildAddPosting } from '../src/shared/engine/add-posting';
import { buildAutoPolizaPlan, resolveFiscalAccount } from '../src/shared/engine/auto-poliza.engine';
import { buildConcentratedBatchGroups } from '../src/shared/engine/auto-poliza-batch';
import { buildPlanDraftsFromCfdi } from '../src/views/polizas/filterPolizas';
import {
  buildContabilizarPreviewMovements, registeredCounters, resolveDefaultAccountsForCfdi
} from '../src/views/cfdi/cfdiCuentasSugeridas';
import {
  bank, baseAccounts, cash, closed, custom, doc, invoice, mxn, payable, paymentNode, payroll,
  primary, registry, rep, usd
} from './padron-bancos-add-datos';

const chosen = (code: string) => ({ counterAccountCode: code });
const selected = chosen(mxn.code);

test('El padrón cambia sólo la empresa activada e impide usar cuentas heredadas y alias', () => {
  const single = registry.filter(a => !a.satGroupCode.startsWith('102') || a.id === custom.id);
  for (const enabled of [true, false]) {
    expect(() => buildAddPosting(doc, single, {}, enabled)).toThrow(/banco habilitado/);
    expect(() => buildAddPosting(doc, registry, {}, enabled)).toThrow(/banco habilitado/);
    expect(() => buildAddPosting(doc, registry, chosen('ausente'), enabled)).toThrow(/no está disponible/);
  }
  for (const a of [primary, payroll, closed, bank('102-01-008', { companyId: 'otra' }),
    bank('102-01-009', { bankEligibility: undefined }), bank('102-01-010', { bankValidTo: '2026-10-14' })]) {
    expect(() => buildAddPosting(doc, [...registry, a], chosen(a.id))).toThrow(/banco habilitado/);
  }
  expect(() => resolveFiscalAccount(registry, 'BANCO_PRINCIPAL', 'ausente')).toThrow(/explícitamente/);
  expect(() => resolveFiscalAccount(registry, 'BANCO_SECUNDARIO', payroll.id)).toThrow(/auxiliar/);
  expect(() => resolveFiscalAccount(registry, 'PROVEEDORES_NACIONALES', mxn.id)).toThrow(/auxiliar/);
  expect(resolveFiscalAccount(baseAccounts, 'BANCO_PRINCIPAL').id).toBe(primary.id);
  expect(buildAddPosting(doc, baseAccounts, {}, false).movements.some(m => m.accountId === primary.id)).toBeTrue();
  expect(buildPlanDraftsFromCfdi(doc, baseAccounts).movements.some(m => m.accountId === primary.id)).toBeTrue();
  expect(() => buildPlanDraftsFromCfdi(doc, registry)).toThrow(/banco habilitado/);
});

test('PUE requiere el medio de liquidación correcto y PPD no puede moverse a caja o bancos', () => {
  for (const formaPago of ['02', '03', '28']) {
    const cfdi = { ...doc, formaPago };
    expect(buildAddPosting(cfdi, registry, { bankOrCounterpartyAccountId: custom.id }).selectedBankId).toBe(custom.id);
    expect(() => buildAddPosting(cfdi, registry, chosen(payable.code))).toThrow(/banco/);
    expect(registeredCounters(cfdi, registry)).toEqual({ label: 'Banco del pago en MXN', accounts: [mxn, custom] });
    expect(resolveDefaultAccountsForCfdi(cfdi, registry).counterAccountCode).toBe('');
  }
  const efectivo = { ...doc, formaPago: '01' };
  expect(registeredCounters(efectivo, registry).label).toBe('Caja en MXN');
  expect(() => buildAddPosting(efectivo, registry, selected)).toThrow(/caja/);
  expect(buildAddPosting(efectivo, registry, chosen(cash.code)).isBalanced).toBeTrue();
  const tarjeta = { ...doc, formaPago: '04' };
  expect(registeredCounters(tarjeta, registry).label).toBe('Contracuenta del medio de pago');
  expect(() => buildAddPosting(tarjeta, registry, selected)).toThrow(/medio de pago/);
  expect(buildAddPosting(tarjeta, registry, chosen(payable.code)).isBalanced).toBeTrue();
  expect(buildAddPosting(invoice, registry, {}).isBalanced).toBeTrue();
  expect(buildPlanDraftsFromCfdi(invoice, registry).movements.some(m => m.accountId === primary.id)).toBeFalse();
  expect(resolveDefaultAccountsForCfdi(invoice, registry).counterAccountCode).toStartWith('201');
  for (const account of [cash, custom, mxn]) {
    expect(() => buildAddPosting(invoice, registry, chosen(account.code))).toThrow(/crédito/);
    expect(() => buildAddPosting({ ...doc, tipoComprobante: 'E' }, registry,
      { ...chosen(account.code), relatedIsPpd: true })).toThrow(/crédito/);
  }
  expect(buildAutoPolizaPlan(doc, registry, chosen(payable.code)).isBalanced).toBeTrue();
  expect(buildContabilizarPreviewMovements(doc, registry, '', custom.code).some(x => x.code === custom.code)).toBeTrue();
  expect(buildContabilizarPreviewMovements(doc, registry, '', primary.code)).toEqual([]);
});

test('La fecha, forma y divisa de cada nodo del REP prevalecen sobre la emisión y el encabezado', () => {
  const valid = rep(paymentNode('03', 20, 'USD', 20) + paymentNode('03', 40, 'USD', 19));
  const options = chosen(usd.code);
  expect(registeredCounters(valid, registry)).toEqual({ label: 'Banco del pago en USD', accounts: [usd] });
  const plan = buildAddPosting(valid, registry, options);
  expect(plan.movements.filter(m => m.accountId === usd.id).map(m => [m.abonoMe, m.tipoCambio])).toEqual([[20, 20], [40, 19]]);
  expect(() => buildAddPosting(valid, registry, selected)).toThrow(/USD/);
  expect(() => buildAddPosting(rep(paymentNode('03', 1160, 'USD', 1)), registry, options)).toThrow(/tipo de cambio/);
  expect(() => buildAddPosting(rep(paymentNode('99')), registry, selected)).toThrow(/FormaDePagoP/);
  expect(() => buildAddPosting(rep(paymentNode('03', 600) + paymentNode('01', 560)), registry, selected)).toThrow(/medios/);
  expect(() => buildAddPosting(rep(paymentNode('01')), registry, selected)).toThrow(/caja/);
  expect(registeredCounters(rep(''), registry).accounts).toEqual([]);
  const foreign = { ...doc, moneda: 'USD', tipoCambio: 18 };
  for (const tipoCambio of [NaN, 0, 1, 0.5]) {
    expect(() => buildAddPosting({ ...foreign, tipoCambio }, registry, options)).toThrow(/tipo de cambio/);
  }
  expect(buildAddPosting(foreign, registry, options).movements.find(m => m.accountId === usd.id))
    .toMatchObject({ abono: 20880, abonoMe: 1160, tipoCambio: 18 });
});

test('Nómina y lote no heredan el 002, concentraciones con códigos propios se separan', () => {
  const nomina = makeCfdi({ fecha: '2026-10-30', fechaPago: '2026-10-01', direction: 'EMITIDO',
    tipoComprobante: 'N', total: 1000, ivaTrasladado: 0, formaPago: '99' });
  expect(() => buildAddPosting(nomina, registry, {})).toThrow(/banco/);
  expect(() => buildPlanDraftsFromCfdi(nomina, registry)).toThrow(/banco/);
  expect(buildAddPosting(nomina, registry, selected).selectedBankId).toBe(mxn.id);
  const second = bank('AUX-SEGUNDO');
  const items = [custom, second].map(a => ({
    cfdi: { ...nomina, id: a.id, uuid: crypto.randomUUID() }, plan: buildAddPosting(nomina, [...registry, second], chosen(a.code)),
    accountingDate: '2026-10-01', year: 2026, period: 10, counterpartyRfc: 'AAA010101AAA'
  }));
  expect(buildConcentratedBatchGroups(items, 'BY_NOMINA', false)).toHaveLength(2);
});
