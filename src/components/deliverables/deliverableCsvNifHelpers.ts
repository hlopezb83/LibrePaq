import { buildTopCounterpartyAging } from '../../lib/excel-bancarios-cxc-sheets';
import { sanitizeSpreadsheetText } from '../../shared/date-utils';
import type { CxcCxpAgingResponse } from '../../shared/types';
import type { ExtendedFinancialStatementsResponse } from '../../shared/types/extended-statements.types';

export type CsvRow = Array<string | number | null | undefined>;

export function buildCsvContent(headers: string[], rows: CsvRow[]): string {
  const escapeCell = (val: string | number | null | undefined): string => {
    if (val === null || val === undefined) return '';
    const str = typeof val === 'number' ? String(val) : sanitizeSpreadsheetText(String(val));
    if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const lines = [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))];
  return '\uFEFF' + lines.join('\r\n');
}

export function buildFlujosNifB2Csv(data: ExtendedFinancialStatementsResponse): { headers: string[]; rows: CsvRow[] } {
  const cf = data.cashFlow;
  const headers = ['Sección NIF B-2', 'Código / SAT', 'Concepto', 'Importe MXN'];
  const rows: CsvRow[] = [
    ['ACTIVIDADES DE OPERACIÓN', 'NETO', 'Utilidad (o Pérdida) Neta del Periodo', cf.utilidadNeta],
    ...cf.ajustesPartidasVirtuales.map((item) => ['Partidas Virtuales', item.satReference ?? item.code, item.label, item.amount]),
    ...cf.cambiosCapitalTrabajo.map((item) => ['Capital de Trabajo', item.satReference ?? item.code, item.label, item.amount]),
    ['FLUJO NETO DE OPERACIÓN', '', 'Suma de Actividades de Operación', cf.flujoNetoOperacion],
    ...(cf.actividadesInversion.length > 0
      ? cf.actividadesInversion.map((item) => ['ACTIVIDADES DE INVERSIÓN', item.satReference ?? item.code, item.label, item.amount])
      : [['ACTIVIDADES DE INVERSIÓN', '15x', 'Sin movimientos de inversión en el periodo', 0]]),
    ['FLUJO NETO DE INVERSIÓN', '', 'Suma de Actividades de Inversión', cf.flujoNetoInversion],
    ...(cf.actividadesFinanciamiento.length > 0
      ? cf.actividadesFinanciamiento.map((item) => ['ACTIVIDADES DE FINANCIAMIENTO', item.satReference ?? item.code, item.label, item.amount])
      : [['ACTIVIDADES DE FINANCIAMIENTO', '25x/301', 'Sin movimientos de financiamiento en el periodo', 0]]),
    ['FLUJO NETO DE FINANCIAMIENTO', '', 'Suma de Actividades de Financiamiento', cf.flujoNetoFinanciamiento],
    ['VARIACIÓN NETA DE EFECTIVO', 'NIF B-2', 'Operación + Inversión + Financiamiento', cf.variacionNetaEfectivo],
    ['EFECTIVO AL INICIO DEL PERIODO', '101/102/103', 'Efectivo y Equivalentes Iniciales', cf.efectivoInicial],
    ['EFECTIVO AL FINAL DEL PERIODO', '101/102/103', 'Efectivo y Equivalentes Finales', cf.efectivoFinal],
    ['RECONCILIACIÓN NIF B-2', cf.isReconciled ? 'CUADRADO' : 'DIFERENCIA', 'Diferencia vs Variación de Caja/Bancos', cf.diferenciaReconciliacion]
  ];
  return { headers, rows };
}

export function buildCambiosCapitalNifB4Csv(data: ExtendedFinancialStatementsResponse): { headers: string[]; rows: CsvRow[] } {
  const headers = [
    'Concepto / Movimiento',
    'Capital Social (301)',
    'Reserva Legal (303)',
    'Resultados Acumulados (304)',
    'Resultado del Ejercicio (302/Neto)',
    'Total Capital Contable'
  ];
  const rows: CsvRow[] = data.equityChanges.rows.map((r) => [
    r.concepto,
    r.capitalSocial,
    r.reservaLegal,
    r.resultadosAcumulados,
    r.resultadoEjercicio,
    r.total
  ]);
  return { headers, rows };
}

export function buildComparativoAnualCsv(data: ExtendedFinancialStatementsResponse): { headers: string[]; rows: CsvRow[] } {
  const headers = [
    'Código',
    'Nombre de la Cuenta',
    'Tipo',
    'Agrupador SAT',
    `Ejercicio ${data.ejercicio}`,
    data.previousEjercicioLabel,
    'Variación $ MXN',
    'Variación %'
  ];
  const rows: CsvRow[] = data.comparative.map((r) => [
    r.code,
    r.name,
    r.type,
    r.satGroupCode,
    r.currentBalance,
    r.previousBalance,
    r.varianceAmount,
    r.variancePct === null ? 'N/A' : `${r.variancePct.toFixed(2)}%`
  ]);
  return { headers, rows };
}

export function buildAgingResumenCsv(aging: CxcCxpAgingResponse): { headers: string[]; rows: CsvRow[] } {
  const headers = ['Cartera', 'Doctos', '0-30 días MXN', '31-60 días MXN', '61-90 días MXN', '+90 días MXN', 'Saldo Total MXN'];
  const rows: CsvRow[] = [
    ['CxC Clientes', aging.cxcItems.length, aging.cxcBuckets['0_30'], aging.cxcBuckets['31_60'], aging.cxcBuckets['61_90'], aging.cxcBuckets['90_PLUS'], aging.cxcTotal],
    ['CxP Proveedores', aging.cxpItems.length, aging.cxpBuckets['0_30'], aging.cxpBuckets['31_60'], aging.cxpBuckets['61_90'], aging.cxpBuckets['90_PLUS'], aging.cxpTotal]
  ];
  return { headers, rows };
}

export function buildAgingTopContrapartesCsv(aging: CxcCxpAgingResponse): { headers: string[]; rows: CsvRow[] } {
  const topCxc = buildTopCounterpartyAging(aging.cxcItems, 20);
  const topCxp = buildTopCounterpartyAging(aging.cxpItems, 20);
  const headers = ['Cartera', 'RFC', 'Razón Social', 'Doctos', 'Máx. Días', 'Vencido >30d MXN', 'Saldo Total MXN'];
  const rows: CsvRow[] = [
    ...topCxc.map((c) => ['CxC Cliente', c.rfc, c.nombre, c.docsCount, c.maxDaysPast, c.vencidoMas30Mxn, c.saldoInsolutoMxn]),
    ...topCxp.map((p) => ['CxP Proveedor', p.rfc, p.nombre, p.docsCount, p.maxDaysPast, p.vencidoMas30Mxn, p.saldoInsolutoMxn])
  ];
  return { headers, rows };
}
