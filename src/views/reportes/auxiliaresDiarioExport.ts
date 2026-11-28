import writeXlsx, { type SheetData } from 'write-excel-file/browser';
import { formatCurrency } from '../../lib/formatters';
import { sanitizeSpreadsheetText } from '../../shared/date-utils';
import { fromCents, toCents } from '../../shared/accounting-engine';
import type { Company, Poliza } from '../../shared/types';
import {
  buildAuxiliarAccountBlocks,
  formatAuxiliarDateRangeSuffix,
  type AuxiliarAccountBlock
} from './auxiliaresRangeBuilder';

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

export function escapeHtml(val: string | number | null | undefined): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function printReportHtmlDocument(title: string, subtitle: string, bodyHtml: string): boolean {
  if (typeof window === 'undefined') return false;
  const win = window.open('', '_blank', 'width=1024,height=800');
  if (!win) return false;
  win.document.open();
  win.document.write(`<!doctype html><html lang="es"><head><meta charset="utf-8"/><title>${escapeHtml(title)}</title>
  <style>
    @page { size: letter portrait; margin: 10mm; }
    body { font-family: system-ui, sans-serif; color: #0f172a; font-size: 10px; margin: 0; }
    h1 { font-size: 14px; margin: 0 0 2px; text-transform: uppercase; }
    p { margin: 0 0 10px; color: #475569; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 12px; }
    th, td { border: 1px solid #cbd5e1; padding: 4px 6px; text-align: left; }
    thead th { background: #f1f5f9; font-size: 9px; text-transform: uppercase; }
    tfoot td { background: #f8fafc; font-weight: 700; border-top: 2px solid #0f172a; }
    .right { text-align: right; font-family: monospace; font-variant-numeric: tabular-nums; }
    .mono { font-family: monospace; }
    .tabular { font-variant-numeric: tabular-nums; }
    .subrow { background: #f8fafc; font-weight: 700; }
  </style></head><body>
  <h1>${escapeHtml(title)}</h1><p>${escapeHtml(subtitle)}</p>${bodyHtml}</body></html>`);
  win.document.close();
  win.focus();
  setTimeout(() => win.print(), 200);
  return true;
}

export function printDiarioOrAuxiliarReport(params: {
  mode: 'DIARIO' | 'AUXILIAR';
  company: Company;
  ejercicio: number;
  effectiveFrom: number;
  effectiveTo: number;
  dateFrom?: string;
  dateTo?: string;
  codeFrom: string;
  codeTo: string;
  polizas: readonly Poliza[];
  diarioTotals: { cargos: number; abonos: number };
  auxiliarBlocks: readonly AuxiliarAccountBlock[];
}): boolean {
  const { mode, company, ejercicio, effectiveFrom, effectiveTo, dateFrom, dateTo, codeFrom, codeTo, polizas, diarioTotals, auxiliarBlocks } = params;
  const pLabel = `P${String(effectiveFrom).padStart(2, '0')} a P${String(effectiveTo).padStart(2, '0')} · Ejercicio ${ejercicio}${formatAuxiliarDateRangeSuffix(dateFrom, dateTo)}`;

  if (mode === 'DIARIO') {
    const rowsHtml = polizas
      .flatMap((p) =>
        p.movements.map(
          (m) =>
            `<tr><td class="mono">${escapeHtml(p.fecha)}</td><td class="mono">${escapeHtml(p.tipo)} #${escapeHtml(p.folio)}</td><td class="mono">${escapeHtml(m.cfdiUuid || p.cfdiUuid || '')}</td><td class="mono">${escapeHtml(m.accountCode)}</td><td>${escapeHtml(m.accountName)}</td><td>${escapeHtml(m.concepto || p.concepto)}</td><td class="right tabular">${m.cargo > 0 ? escapeHtml(formatCurrency(m.cargo)) : '—'}</td><td class="right tabular">${m.abono > 0 ? escapeHtml(formatCurrency(m.abono)) : '—'}</td></tr>`
        )
      )
      .join('');
    return printReportHtmlDocument(
      `Diario General — ${company.name} (${company.rfc})`,
      pLabel,
      `<table><thead><tr><th>Fecha</th><th>Póliza</th><th>UUID CFDI</th><th>Cuenta</th><th>Nombre</th><th>Concepto</th><th class="right">Cargo</th><th class="right">Abono</th></tr></thead><tbody>${rowsHtml}</tbody><tfoot><tr><td colspan="6" class="right">SUMAS IGUALES:</td><td class="right tabular">${escapeHtml(formatCurrency(diarioTotals.cargos))}</td><td class="right tabular">${escapeHtml(formatCurrency(diarioTotals.abonos))}</td></tr></tfoot></table>`
    );
  }

  const bodyHtml = auxiliarBlocks
    .map(
      (b) =>
        `<table><thead><tr><th colspan="8">${escapeHtml(b.account.code)} — ${escapeHtml(b.account.name)} (Saldo Inicial: ${escapeHtml(formatCurrency(b.initialBalance))})</th></tr><tr><th>Fecha</th><th>Póliza</th><th>Referencia</th><th>UUID CFDI</th><th>Concepto</th><th class="right">Cargo</th><th class="right">Abono</th><th class="right">Saldo Progresivo</th></tr></thead><tbody>${b.entries
          .map(
            (e) =>
              `<tr><td class="mono">${escapeHtml(e.fecha)}</td><td class="mono">${escapeHtml(e.tipoPoliza)} #${escapeHtml(e.folioPoliza)}</td><td class="mono">${escapeHtml(e.referencia)}</td><td class="mono">${escapeHtml(e.cfdiUuid || '')}</td><td>${escapeHtml(e.concepto)}</td><td class="right tabular">${e.cargo > 0 ? escapeHtml(formatCurrency(e.cargo)) : '—'}</td><td class="right tabular">${e.abono > 0 ? escapeHtml(formatCurrency(e.abono)) : '—'}</td><td class="right tabular">${escapeHtml(formatCurrency(e.runningBalance))}</td></tr>`
          )
          .join('')}</tbody><tfoot><tr><td colspan="5" class="right">Totales ${escapeHtml(b.account.code)}:</td><td class="right tabular">${escapeHtml(formatCurrency(b.totalCharges))}</td><td class="right tabular">${escapeHtml(formatCurrency(b.totalCredits))}</td><td class="right tabular">${escapeHtml(formatCurrency(b.finalBalance))}</td></tr></tfoot></table>`
    )
    .join('');

  return printReportHtmlDocument(
    `Auxiliar de Movimientos — ${company.name} (${company.rfc})`,
    `${pLabel} · Cuentas ${codeFrom} a ${codeTo}`,
    bodyHtml
  );
}
