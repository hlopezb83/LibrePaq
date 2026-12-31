import writeXlsx, { type SheetData } from 'write-excel-file/browser';
import { sheetText as sCell, xNum } from '../../lib/excel-celdas';
import { fromCents, toCents } from '../../shared/accounting-engine';
import type { Company, Poliza } from '../../shared/types';
import { buildAuxiliarAccountBlocks, formatAuxiliarDateRangeSuffix, type AuxiliarAccountBlock } from './auxiliaresRangeBuilder';

export { buildAuxiliarAccountBlocks, type AuxiliarAccountBlock };

interface LedgerPeriod {
  company: Company;
  ejercicio: number;
  periodFrom: number;
  periodTo: number;
  dateFrom?: string;
  dateTo?: string;
}

function ledgerSheet(
  { company, ejercicio, periodFrom, periodTo, dateFrom, dateTo }: LedgerPeriod,
  title: string,
  columns: [label: string, width: number][]
) {
  const from = 'P' + String(periodFrom).padStart(2, '0');
  const to = 'P' + String(periodTo).padStart(2, '0');
  const dateSuffix = formatAuxiliarDateRangeSuffix(dateFrom, dateTo);
  const rows: SheetData = [
    [sCell(`${company.name} (${company.rfc})`, true)],
    [sCell(`${title} - Ejercicio ${ejercicio} (${from} a ${to})${dateSuffix}`, true)],
    [],
    columns.map(([label]) => sCell(label, true))
  ];
  const save = (prefix: string) => writeXlsx([{
    sheet: title, data: rows, columns: columns.map(([, width]) => ({ width }))
  }]).toFile(`${prefix}_${company.rfc}_${ejercicio}_${from}-${to}.xlsx`);
  return { rows, save };
}

export async function exportDiarioGeneralXlsx(params: LedgerPeriod & { polizas: readonly Poliza[] }): Promise<void> {
  const { rows, save } = ledgerSheet(params, 'Diario General', [
    ['Fecha', 13], ['Póliza', 15], ['Cuenta', 15], ['Nombre Cuenta', 28], ['Referencia', 14],
    ['Concepto', 34], ['UUID CFDI', 36], ['Cargo (Debe)', 16], ['Abono (Haber)', 16]
  ]);

  let totalCargosCents = 0;
  let totalAbonosCents = 0;
  for (const p of params.polizas) {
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
        xNum(m.cargo),
        xNum(m.abono)
      ]);
    }
  }

  rows.push([
    sCell('SUMAS IGUALES', true), ...Array.from({ length: 6 }, () => sCell('')),
    xNum(fromCents(totalCargosCents), true),
    xNum(fromCents(totalAbonosCents), true)
  ]);

  await save('Diario_General');
}

export async function exportAuxiliaresRangeXlsx(params: LedgerPeriod & { blocks: readonly AuxiliarAccountBlock[] }): Promise<void> {
  const { rows, save } = ledgerSheet(params, 'Auxiliar de Movimientos', [
    ['Cuenta', 32], ['Fecha', 13], ['Póliza', 15], ['Referencia', 14], ['Concepto', 34],
    ['UUID CFDI', 36], ['Cargo (Debe)', 16], ['Abono (Haber)', 16], ['Saldo Progresivo', 18]
  ]);

  for (const b of params.blocks) {
    rows.push([
      sCell(`${b.account.code} - ${b.account.name}`, true),
      sCell('SALDO INICIAL', true),
      sCell(''),
      sCell(''),
      sCell(`Naturaleza ${b.account.nature}`),
      sCell(''),
      xNum(0),
      xNum(0),
      xNum(b.initialBalance, true)
    ]);
    for (const e of b.entries) {
      rows.push([
        sCell(b.account.code),
        sCell(e.fecha),
        sCell(`${e.tipoPoliza} #${e.folioPoliza}`),
        sCell(e.referencia),
        sCell(e.concepto),
        sCell(e.cfdiUuid || ''),
        xNum(e.cargo),
        xNum(e.abono),
        xNum(e.runningBalance)
      ]);
    }
    rows.push([
      sCell(`Subtotal ${b.account.code}`, true),
      sCell(''), sCell(''), sCell(''),
      sCell('Saldo Final de Cuenta', true),
      sCell(''),
      xNum(b.totalCharges, true),
      xNum(b.totalCredits, true),
      xNum(b.finalBalance, true)
    ]);
  }

  await save('Auxiliar_Movimientos');
}

export { escapeHtml, printReportHtmlDocument, printDiarioOrAuxiliarReport } from './impresionAuxiliares';
