import { expect, test } from 'bun:test';
import { cfdi, company, day, event } from './librecarga-fixtures';
import type { Company, TaxParametersRecord } from '../src/shared/types';
import { BASE_ACCOUNTS_ACTIVO } from '../src/shared/catalogs/base-accounts-activo.seed';
import { BASE_ACCOUNTS_PASIVO_CAPITAL } from '../src/shared/catalogs/base-accounts-pasivo-capital.seed';
import { BASE_ACCOUNTS_RESULTADOS } from '../src/shared/catalogs/base-accounts-resultados.seed';
import { buildAutoPolizaPlan } from '../src/shared/engine/auto-poliza.engine';
import { computeCashBasisFiscalSummary } from '../src/shared/engine/cash-basis-fiscal.engine';
import { computeCxcCxpAging } from '../src/shared/engine/cxc-cxp.engine';
import { computeDiotReportData } from '../src/shared/engine/diot.engine';
import { computeFiscalWorkpaperFromTrialBalance } from '../src/shared/engine/fiscal-trial-balance.engine';
import { computeFiscalWorkpaper, calculateResicoPfRate } from '../src/shared/engine/fiscal.engine';
import { computeSueldos605AnnualSummary } from '../src/shared/engine/sueldos-605.engine';
import { buildTaxProvisionMovements } from '../src/shared/engine/tax-provision.engine';
import { computeThreeWayTieout, type TieoutCauseCode } from '../src/shared/engine/three-way-tieout.engine';
import { computeSatAddPillar } from '../src/shared/engine/three-way-tieout.helpers';

const firm: Company = { id:'comp-test',name:'Ejemplo',rfc:'AAA010101AAA',regimenFiscal:'601',codigoPostal:'01000',
  maskFormat:'',currentPeriod:12,currentYear:2026,createdAt:day };
const period = { company: firm, ejercicio: 2026, periodo: 12 };
const parameters: TaxParametersRecord = {
  companyId: company, ejercicio: 2026, periodo: 12, coeficienteUtilidad: 0.2,
  perdidasFiscalesPendientes: 0, pagosProvisionalesAnteriores: 0, saldoFavorIvaAnterior: 0,
  tipoCambioDofCierre: 19.5, ptuPagadaEjercicio: 0, overridePagosAnteriores: false,
  overrideSaldoFavorIva: false, overridePerdidasFiscales: false, ivaRetenidoEnteradoMesAnterior: 0,
  overrideIvaRetenidoEnterado: false,
};
const accounts = [...BASE_ACCOUNTS_ACTIVO, ...BASE_ACCOUNTS_PASIVO_CAPITAL, ...BASE_ACCOUNTS_RESULTADOS]
  .map(a => ({ ...a, id: 'acc_' + a.code, companyId: company, initialBalance: 0, initialBalanceComputed: 0,
    periodCharges: 0, periodCredits: 0, finalBalance: 0 }));
const sale = cfdi(event('sale'), { polizaId: 'p' });

test('una venta a crédito conserva la partida doble, el segmento y los saldos abiertos', () => {
  const plan = buildAutoPolizaPlan(sale, accounts, { businessSegmentId: '  Mar  ' });
  expect([plan.totalCargo, plan.totalAbono, plan.isBalanced, plan.businessSegmentId]).toEqual([116, 116, true, 'Mar']);
  const cfdis = [sale, { ...sale, companyId: 'otra', uuid: 'otra' }];
  const aging = computeCxcCxpAging({ companyId: company, cfdis, asOfIso: day });
  expect([aging.cxcTotal, aging.cxpTotal, aging.cxcItems.length]).toEqual([116, 0, 1]);
  expect(() => buildAutoPolizaPlan({ ...sale, moneda: 'EUR', tipoCambio: 0 }, accounts)).toThrow(/tipo de cambio/i);
});

test('los totales de la venta se calculan después de aplicar el ajuste permitido a ingresos', () => {
  for (const [total, ingreso, abonos, cuadra] of [
    [115.94, 100, 116, false], [115.95, 99.95, 115.95, true],
    [116.05, 100.05, 116.05, true], [116.06, 100.06, 116.06, true]
  ] as const) {
    const plan = buildAutoPolizaPlan({ ...sale, total }, accounts);
    expect([plan.totalCargo, plan.totalAbono, plan.isBalanced]).toEqual([total, abonos, cuadra]);
    expect(plan.movements.map(m => [m.accountCode, m.cargo, m.abono])).toEqual([
      ['105-01-099', total, 0], ['401-01-001', 0, ingreso], ['209-01-001', 0, 16]
    ]);
  }
});

test('la cartera PPD no anticipa el IVA ni se duplica en la conciliación', () => {
  const cfdis = [sale, { ...sale, statusSat: 'CANCELADO' as const, uuid: 'cancelada' }];
  const cash = computeCashBasisFiscalSummary({ ...period, cfdis });
  expect(cash.ingresosPeriodo).toBe(0);
  const pillar = computeSatAddPillar(cfdis, 2026, 12, firm);
  expect([pillar.ingCents, pillar.ivaTrasCents]).toEqual([10000, 0]);
  const tieout = computeThreeWayTieout({ ...period, cfdis, polizas: [], trialBalance: [] });
  const causes: TieoutCauseCode[] = tieout.causes.map(c => c.code);
  expect(causes).toContain('DISCREPANCIA_ADD_LIBROS');
  expect([tieout.satAdd.ingresosNetos, tieout.satAdd.ivaTrasladado]).toEqual([100, 0]);
});

test('sólo el gasto pagado forma parte del archivo mensual DIOT', () => {
  const paid = { ...sale, direction: 'RECIBIDO' as const, metodoPago: 'PUE' as const, emisorRfc: 'BBB010101BBB' };
  const result = computeDiotReportData({ ...period, cfdis: [paid, sale],
    trialBalance: [], polizaIdsInPeriod: new Set(['p']) });
  expect(result.filename).toBe('DIOT_AAA010101AAA_2026_12.txt');
  expect(result.rows).toHaveLength(1);
  expect(result.totals.ivaAcreditable16).toBe(16);
});

test('provisión y valuación de un saldo parcial conservan importes en pesos y moneda original', () => {
  const summary = computeFiscalWorkpaper({ ...period, parameters, ingresosPeriodo: 100,
    ingresosAcumuladosEjercicio: 100, deduccionesAutorizadasPeriodo: 0, ivaTrasladadoCobrado: 16,
    ivaAcreditablePagado: 0, isrRetenidoPorPagar: 0, ivaRetenidoPorPagar: 0, isrRetenidoFavorPeriodo: 0,
    usdCfdis: [{ ...sale, tipoCambio: 18, saldoInsolutoUsd: 10 }] });
  expect(summary.fluctuacionCambiaria.diferenciaCambiariaMxn).toBe(15);
  expect(summary.resumenLineaCapturaSat.totalEstimadoDia17).toBe(22);
  const moves = buildTaxProvisionMovements(summary, accounts, 12, 2026);
  expect(moves.reduce((v, m) => v + m.cargo, 0)).toBe(22);
  expect(moves.reduce((v, m) => v + m.abono, 0)).toBe(22);
});

test('la balanza y la anual de sueldos sin operación conservan ceros sin generar provisiones', () => {
  const summary = computeFiscalWorkpaperFromTrialBalance({ ...period, parameters, trialBalance: accounts, cfdis: [] });
  expect(summary.resumenLineaCapturaSat.totalEstimadoDia17).toBe(0);
  expect(() => buildTaxProvisionMovements(summary, accounts, 12, 2026)).toThrow(/provisionar/);
  const annual = computeSueldos605AnnualSummary({ ejercicio: 2026, cfdis: [] });
  expect([annual.recibosCount, annual.saldoFinal, annual.resultadoTipo]).toEqual([0, 0, 'EN_CERO']);
});

test('el umbral RESICO se evalúa en centavos y clasifica exactamente el límite inferior', () => {
  expect(calculateResicoPfRate(2_500_000)).toBe(1);
  expect(calculateResicoPfRate(2_500_001)).toBe(1.1);
});
