import writeXlsx, { type SheetData } from 'write-excel-file/browser';
import { sanitizeSpreadsheetText } from '../../shared/date-utils';
import { fromCents, toCents } from '../../shared/accounting-engine';
import type { Company, Poliza } from '../../shared/types';
import { buildAuxiliarAccountBlocks, formatAuxiliarDateRangeSuffix, type AuxiliarAccountBlock } from './auxiliaresRangeBuilder';

export { buildAuxiliarAccountBlocks, type AuxiliarAccountBlock };

const sCell = (val: string, bold = false) => ({
  type: String as typeof String,
  value: sanitizeSpreadsheetText(val),
  ...(bold ? { fontWeight: 'bold' as const } : {})
});

export async function exportDiarioGeneralXlsx(params: {
  company: Company;
  ejercicio: number;
  periodFrom: number;
  periodTo: number;
  dateFrom?: string;
  dateTo?: string;
  polizas: readonly Poliza[];
}): Promise<void> {
  const { company, ejercicio, periodFrom, periodTo, dateFrom, dateTo, polizas } = params;
  const dateSuffix = formatAuxiliarDateRangeSuffix(dateFrom, dateTo);
  const rows: SheetData = [
    [sCell(`${company.name} (${company.rfc})`, true)],
    [sCell(`Diario General - Ejercicio ${ejercicio} (P${String(periodFrom).padStart(2, '0')} a P${String(periodTo).padStart(2, '0')})${dateSuffix}`, true)],
    [],
    [
      sCell('Fecha', true),
      sCell('Póliza', true),
      sCell('Cuenta', true),
      sCell('Nombre Cuenta', true),
      sCell('Referencia', true),
      sCell('Concepto', true),
      sCell('UUID CFDI', true),
      sCell('Cargo (Debe)', true),
      sCell('Abono (Haber)', true)
    ]
  ];

  let totalCargosCents = 0;
  let totalAbonosCents = 0;
  for (const p of polizas) {
    for (const m of p.movements) {
      totalCargosCents += toCents(m.cargo);
      totalAbonosCents += toCents(m.abono);
      rows.push([
        sCell(p.fecha),
        sCell(`${p.tipo} #${p.folio}`),
        sCell(m.accountCode),
        sCell(m.accountName),
        sCell(m.referencia || ''),
        sCell(m.concepto || p.concepto),
        sCell(m.cfdiUuid || p.cfdiUuid || ''),
        { type: Number, value: m.cargo, format: '$#,##0.00' },
        { type: Number, value: m.abono, format: '$#,##0.00' }
      ]);
    }
  }

  rows.push([
    sCell('SUMAS IGUALES', true),
    sCell(''),
    sCell(''),
    sCell(''),
    sCell(''),
    sCell(''),
    sCell(''),
    { type: Number, value: fromCents(totalCargosCents), format: '$#,##0.00', fontWeight: 'bold' },
    { type: Number, value: fromCents(totalAbonosCents), format: '$#,##0.00', fontWeight: 'bold' }
  ]);

  await writeXlsx([
    {
      sheet: 'Diario General',
      data: rows,
      columns: [
        { width: 13 }, { width: 15 }, { width: 15 }, { width: 28 }, { width: 14 },
        { width: 34 }, { width: 36 }, { width: 16 }, { width: 16 }
      ]
    }
  ]).toFile(`Diario_General_${company.rfc}_${ejercicio}_P${String(periodFrom).padStart(2, '0')}-P${String(periodTo).padStart(2, '0')}.xlsx`);
}

export async function exportAuxiliaresRangeXlsx(params: {
  company: Company;
  ejercicio: number;
  periodFrom: number;
  periodTo: number;
  dateFrom?: string;
  dateTo?: string;
  blocks: readonly AuxiliarAccountBlock[];
}): Promise<void> {
  const { company, ejercicio, periodFrom, periodTo, dateFrom, dateTo, blocks } = params;
  const dateSuffix = formatAuxiliarDateRangeSuffix(dateFrom, dateTo);
  const rows: SheetData = [
    [sCell(`${company.name} (${company.rfc})`, true)],
    [sCell(`Auxiliar de Movimientos - Ejercicio ${ejercicio} (P${String(periodFrom).padStart(2, '0')} a P${String(periodTo).padStart(2, '0')})${dateSuffix}`, true)],
    [],
    [
      sCell('Cuenta', true),
      sCell('Fecha', true),
      sCell('Póliza', true),
      sCell('Referencia', true),
      sCell('Concepto', true),
      sCell('UUID CFDI', true),
      sCell('Cargo (Debe)', true),
      sCell('Abono (Haber)', true),
      sCell('Saldo Progresivo', true)
    ]
  ];

  for (const b of blocks) {
    rows.push([
      sCell(`${b.account.code} - ${b.account.name}`, true),
      sCell('SALDO INICIAL', true),
      sCell(''),
      sCell(''),
      sCell(`Naturaleza ${b.account.nature}`),
      sCell(''),
      { type: Number, value: 0, format: '$#,##0.00' },
      { type: Number, value: 0, format: '$#,##0.00' },
      { type: Number, value: b.initialBalance, format: '$#,##0.00', fontWeight: 'bold' }
    ]);
    for (const e of b.entries) {
      rows.push([
        sCell(b.account.code),
        sCell(e.fecha),
        sCell(`${e.tipoPoliza} #${e.folioPoliza}`),
        sCell(e.referencia),
        sCell(e.concepto),
        sCell(e.cfdiUuid || ''),
        { type: Number, value: e.cargo, format: '$#,##0.00' },
        { type: Number, value: e.abono, format: '$#,##0.00' },
        { type: Number, value: e.runningBalance, format: '$#,##0.00' }
      ]);
    }
    rows.push([
      sCell(`Subtotal ${b.account.code}`, true),
      sCell(''),
      sCell(''),
      sCell(''),
      sCell('Saldo Final de Cuenta', true),
      sCell(''),
      { type: Number, value: b.totalCharges, format: '$#,##0.00', fontWeight: 'bold' },
      { type: Number, value: b.totalCredits, format: '$#,##0.00', fontWeight: 'bold' },
      { type: Number, value: b.finalBalance, format: '$#,##0.00', fontWeight: 'bold' }
    ]);
  }

  await writeXlsx([
    {
      sheet: 'Auxiliar de Movimientos',
      data: rows,
      columns: [
        { width: 32 }, { width: 13 }, { width: 15 }, { width: 14 },
        { width: 34 }, { width: 36 }, { width: 16 }, { width: 16 }, { width: 18 }
      ]
    }
  ]).toFile(`Auxiliar_Movimientos_${company.rfc}_${ejercicio}_P${String(periodFrom).padStart(2, '0')}-P${String(periodTo).padStart(2, '0')}.xlsx`);
}

export { escapeHtml, printReportHtmlDocument, printDiarioOrAuxiliarReport } from './impresionAuxiliares';
