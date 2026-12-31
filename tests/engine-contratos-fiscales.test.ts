import { expect, test } from 'bun:test';
import { cfdi, context, day, event, uuid } from './librecarga-fixtures';
import type { Company } from '../src/shared/types';
import { resolveDiotDocAmounts, type DiotInheritedPago } from '../src/shared/engine/diot-txt';
import { computeExtendedFinancialStatements } from '../src/shared/engine/extended-statements.engine';
import { classifyPnlBucket, isIsrExpenseAccount, isNonDeductible801Account } from '../src/shared/engine/financial-reports-helpers';
import { serializeClosingMovements, deserializeClosingMovements } from '../src/shared/engine/financial-reports-rollup';
import { buildFinancialStatementsFromTrialBalance } from '../src/shared/engine/financial-reports.engine';
import { computeUpdatedFiscalLossesCents, type CustomInpcLossInput } from '../src/shared/engine/fiscal-params-carryforward.helper';
import { computeNet113RetainedIsrCents, isContaminated113Concept, isProvisionOrAcred113Abono } from '../src/shared/engine/fiscal-trial-balance-retentions.helper';
import { resolveOpenUsdPpdCfdis, hasUnpaidPpdInvoicesByDirection } from '../src/shared/engine/fiscal-trial-balance.helper';
import { evaluateResicoPmInvestmentCap, RESICO_PM_ANNUAL_INVESTMENT_CAP_MXN, type ResicoPmInvestmentCapResult } from '../src/shared/engine/fixed-assets.engine';
import { computeMonthlyIncomeStatement12Col, buildIncomeStatement12ColCsv } from '../src/shared/engine/income-statement-12m.engine';
import { extractTipoNomina, extractSubsidioEmpleo } from '../src/shared/engine/payroll-summary-helpers';
import { computePayrollPeriodSummary } from '../src/shared/engine/payroll-summary.engine';
import { roundArt20Cff } from '../src/shared/engine/sat-dyp-formatter';
import { resolveFxMonetaryAccount, resolveUsdMonetaryTargets } from '../src/shared/engine/fx-monetary-targets';
import { push118WithCap, type ExchangeFluctuationMovementInput } from '../src/shared/engine/tax-provision-helpers';

const firm: Company = { id:'comp-test',name:'Ejemplo',rfc:'AAA010101AAA',regimenFiscal:'601',codigoPostal:'01000',
  maskFormat:'',currentPeriod:12,currentYear:2025,createdAt:day };

test('el cierre se puede transportar sin perder centavos ni compartir el estado del origen', () => {
  const map = new Map([['ventas', { cargoCents: 103, abonoCents: 0 }]]);
  const record = serializeClosingMovements(map);
  map.clear();
  expect(deserializeClosingMovements(record)?.get('ventas')).toEqual({ cargoCents: 103, abonoCents: 0 });
  expect(serializeClosingMovements(map)).toBeUndefined();
  expect(classifyPnlBucket({ code: '702-02', satGroupCode: '702', type: 'INGRESOS' })).toBe('RIF_PRODUCTOS');
});

test('sin operación ni comparativo se preservan los doce meses y los resultados a cero', () => {
  const data = computeMonthlyIncomeStatement12Col(firm, [], [], 2025);
  expect(data.monthLabels).toHaveLength(12);
  expect(buildIncomeStatement12ColCsv(data, firm)).toContain('Total Anual');
  expect(buildFinancialStatementsFromTrialBalance(firm, [], 2025, 1).incomeStatement.utilidadNeta).toBe(0);
  expect(computeExtendedFinancialStatements({ company: firm, ejercicio: 2025, periodo: 1,
    currentTrialBalance: [] }).hasPreviousComparative).toBe(false);
});

test('el REP sin desglose usa la paridad de la factura solo dentro del corte', () => {
  const invoice = cfdi(event('sale'), { moneda: 'USD', tipoCambio: 18 });
  const rep = cfdi(event('rep'), { tipoComprobante: 'P', uuid: 'P', uuidRelacionado: uuid,
    fechaPago: '2027-01-01', total: 900 });
  const docs = [invoice, rep];
  expect(resolveOpenUsdPpdCfdis(docs, 2026, 13)[0]?.saldoInsolutoUsd).toBe(116);
  expect(resolveOpenUsdPpdCfdis(docs, 2027, 1)[0]?.saldoInsolutoUsd).toBe(66);
  expect(hasUnpaidPpdInvoicesByDirection([invoice], 2026, 12).hasUnpaidEmitidos).toBe(true);
});

test('la equivalencia del REP convierte la aplicación a USD sin volver a aplicar la paridad', () => {
  const invoice = cfdi(event('sale'), { moneda: 'USD', tipoCambio: 18 });
  const dr = { idDocumento: uuid, impSaldoAnt: 1160, impPagado: 500, impSaldoInsoluto: 660,
    numParcialidad: 1, monedaDr: 'EUR', pagoMoneda: 'USD', equivalenciaDr: 10 };
  const rep = cfdi(event('rep'), { tipoComprobante: 'P', uuid: 'P', relatedDocs: [dr] });
  expect(resolveOpenUsdPpdCfdis([invoice, rep], 2026, 12)[0]?.saldoInsolutoUsd).toBe(66);
});

test('el tope de IVA pagado se comparte entre aplicaciones y nunca genera un abono adicional', () => {
  const movements: Parameters<typeof push118WithCap>[0] = [];
  const account = context().accounts[0]!;
  const cap = { cents: 115 };
  for (const [asked, applied] of [[0, 0], [101, 101], [20, 14], [1, 0]] as const) {
    expect(push118WithCap(movements, account, null, asked, cap, 'F', 'IVA')).toBe(applied);
  }
  expect(cap.cents).toBe(0);
  expect(movements.map(m => [m.cargo, m.abono])).toEqual([[0, 1.01], [0, 0.14]]);
});

test('nómina extraordinaria y periodo sin nóminas se distinguen', () => {
  expect(extractTipoNomina('<Nomina TipoNomina="E"/>')).toBe('E');
  expect(computePayrollPeriodSummary({ cfdis: [], trialBalance: [], ejercicio: 2025, periodo: 1 }).nominaCount).toBe(0);
});

test('la DIOT, las retenciones y el redondeo de declaraciones manejan unidades distintas', () => {
  expect(resolveDiotDocAmounts(cfdi(event('sale'))).iva16Mxn).toBe(16);
  expect(computeNet113RetainedIsrCents([{ cargo: 12.51 }, { abono: 2 }])).toBe(1051);
  expect(roundArt20Cff(1050, { isCents: true })).toBe(10);
  expect(roundArt20Cff(-10.51)).toBe(-11);
  expect(evaluateResicoPmInvestmentCap([], 2025).assetCount).toBe(0);
  expect(computeUpdatedFiscalLossesCents([], 123, 2025)).toBe(0);
});

test('el gasto no deducible y el subsidio al empleo se excluyen del ISR', () => {
  const expense = { code: '801-01-002', satGroupCode: '601.74' };
  expect(isNonDeductible801Account(expense)).toBe(true);
  expect(isIsrExpenseAccount(expense)).toBe(false);
  expect(isIsrExpenseAccount({ ...expense, code: '801-01-001', satGroupCode: '611' })).toBe(true);
  expect(extractSubsidioEmpleo('<OtroPago TipoOtroPago="002" Importe="15.01"/>')).toBe(15.01);
  expect(isContaminated113Concept('Subsidio al empleo')).toBe(true);
  expect(isProvisionOrAcred113Abono('ISR-M12')).toBe(true);
});

test('la actualización conserva los dos pasos del índice y el tope de inversión se expresa en pesos', () => {
  const inpc: CustomInpcLossInput = [
    { year: 2031, month: 7, inpcValue: 200 }, { year: 2031, month: 12, inpcValue: 210 },
  ];
  expect(computeUpdatedFiscalLossesCents([{ lossYear: 2031, remainingAmount: 100,
    inpcFirstUpdateMonth: 7 }], 231, 2032, inpc)).toBe(11550);
  const result: ResicoPmInvestmentCapResult = evaluateResicoPmInvestmentCap([], 2025);
  expect(result.capMxn).toBe(RESICO_PM_ANNUAL_INVESTMENT_CAP_MXN);
  expect(result.capMxn).toBe(3_000_000);
});

test('el REP conserva el porcentaje deducible de origen y el saldo en moneda extranjera se valúa por cuenta', () => {
  const inherited: DiotInheritedPago = { rate: 16, deductiblePct: 50 };
  const rep = cfdi(event('rep'), { tipoComprobante: 'P', uuid: 'P' });
  expect(resolveDiotDocAmounts(rep, undefined, { inherited }).iva16Mxn).toBe(8);
  const account = { ...context().accounts[0]!, type: 'ACTIVO', currency: 'USD',
    nature: 'DEUDORA', code: '105-01', initialBalance: 180, isAffectable: true } as const;
  const movements: ExchangeFluctuationMovementInput[] = [{ accountId: account.id, cargoMe: 10 }];
  const result = resolveUsdMonetaryTargets([account], 1000, 18, 19, { movements });
  expect(result.usedExactMe).toBe(true);
  expect(result.targets.map(t => t.diffCents)).toEqual([1000]);
});

test('sin cuenta extranjera 201 se prefiere un pasivo USD, después el proveedor nacional', () => {
  const nacional = { ...context().accounts[0]!, type: 'PASIVO', currency: 'MXN', name: 'Proveedores nacionales',
    nature: 'ACREEDORA', code: '201-01-099', satGroupCode: '201.01', isAffectable: true } as const;
  const pasivo = { ...nacional, id: 'acreedor', code: '205-01', satGroupCode: '205.01', currency: 'USD' } as const;
  const cuenta201 = { ...pasivo, id: 'preferente', code: '201-02', satGroupCode: '201.02' };
  expect(resolveFxMonetaryAccount([nacional, pasivo, cuenta201], true)).toBe(cuenta201);
  expect(resolveFxMonetaryAccount([nacional, pasivo], true)).toBe(pasivo);
  expect(resolveFxMonetaryAccount([nacional, { ...pasivo, isAffectable: false }], true)).toBe(nacional);
});
