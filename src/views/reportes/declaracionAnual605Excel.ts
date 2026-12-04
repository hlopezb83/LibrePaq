import writeXlsx, { type SheetData } from 'write-excel-file/browser';
import { sanitizeSpreadsheetText } from '../../shared/date-utils';
import type { Sueldos605AnnualSummary } from '../../shared/engine/sueldos-605.engine';
import type { Company } from '../../shared/types';

const sCell = (val: string, bold = false) => ({
  type: String as typeof String,
  value: sanitizeSpreadsheetText(val),
  ...(bold ? { fontWeight: 'bold' as const } : {})
});

const nCell = (val: number, bold = false) => ({
  type: Number as typeof Number,
  value: Number.isFinite(val) ? Number(val.toFixed(2)) : 0,
  format: '#,##0.00',
  ...(bold ? { fontWeight: 'bold' as const } : {})
});

export async function exportDeclaracionAnual605Excel(
  company: Company | null | undefined,
  summary: Sueldos605AnnualSummary
): Promise<void> {
  const rfc = company?.rfc || 'SIN_RFC';
  const name = company?.name || rfc;

  const resumenSheet: SheetData = [
    [sCell(`Declaración Anual Sueldos y Salarios (605) — ${summary.ejercicio}`, true)],
    [sCell(`Contribuyente: ${name} (${rfc})`)],
    [sCell('Concepto', true), sCell('Detalle', true), sCell('Importe MXN', true)],
    [sCell('Ingresos por Nómina Gravados'), sCell(`${summary.recibosCount} recibo(s)`), nCell(summary.totalGravado)],
    [sCell('Ingresos por Nómina Exentos'), sCell('No acumulables'), nCell(summary.totalExento)],
    [sCell('Intereses Reales Bancarios (614)'), sCell('Constancia bancaria'), nCell(summary.interesesBancarios614)],
    [sCell('Total Ingresos Acumulables'), sCell('Base previa'), nCell(summary.ingresosAcumulables, true)],
    [sCell('(-) Deducciones Personales Aplicadas (Art. 151)'), sCell(`Tope global: $${summary.topeGlobalArt151.toFixed(2)}`), nCell(-summary.totalDeduccionesAplicadas)],
    [sCell('Base Gravable Anual'), sCell('Tarifa Art. 152 LISR'), nCell(summary.baseGravable, true)],
    [sCell('ISR Causado del Ejercicio'), sCell(`Tasa efectiva ${summary.effectiveRatePct}%`), nCell(summary.isrCausado)],
    [sCell('(-) ISR Retenido por Patrones'), sCell('CFDI Nómina 1.2'), nCell(-summary.totalIsrRetenidoNomina)],
    [sCell('(-) ISR Retenido por Bancos (614)'), sCell('Constancia bancaria'), nCell(-summary.isrRetenidoBancos614)],
    [
      sCell(summary.resultadoTipo === 'SALDO_A_FAVOR' ? 'Saldo a Favor Estimado' : 'ISR a Cargo Estimado', true),
      sCell(summary.resultadoTipo),
      nCell(Math.abs(summary.saldoFinal), true)
    ]
  ];

  const patronesSheet: SheetData = [
    [sCell('RFC Patrón', true), sCell('Razón Social', true), sCell('Recibos', true), sCell('Gravado', true), sCell('Exento', true), sCell('ISR Retenido', true)],
    ...summary.employers.map((e) => [
      sCell(e.rfc),
      sCell(e.nombre),
      { type: Number as typeof Number, value: e.recibosCount },
      nCell(e.gravado),
      nCell(e.exento),
      nCell(e.isrRetenido)
    ])
  ];

  const deduccionesSheet: SheetData = [
    [sCell('Uso CFDI', true), sCell('Categoría Art. 151', true), sCell('CFDIs', true), sCell('Facturado', true), sCell('Notas Créd.', true), sCell('Rechazado Efectivo', true), sCell('Aplicado', true), sCell('Nota', true)],
    ...summary.deductionRows.map((d) => [
      sCell(d.code),
      sCell(d.label),
      { type: Number as typeof Number, value: d.cfdiCount },
      nCell(d.grossAmount),
      nCell(d.creditNotesAmount),
      nCell(d.rejectedCashAmount),
      nCell(d.appliedAmount, true),
      sCell(d.capNote || 'Deducible')
    ])
  ];

  await writeXlsx([
    { sheet: 'Resumen Art 152', data: resumenSheet, columns: [{ width: 42 }, { width: 32 }, { width: 18 }] },
    { sheet: 'Patrones Nomina', data: patronesSheet, columns: [{ width: 16 }, { width: 38 }, { width: 10 }, { width: 16 }, { width: 16 }, { width: 16 }] },
    { sheet: 'Deducciones D01-D10', data: deduccionesSheet, columns: [{ width: 12 }, { width: 40 }, { width: 8 }, { width: 14 }, { width: 14 }, { width: 16 }, { width: 14 }, { width: 28 }] }
  ]).toFile(`Declaracion_Anual_605_${rfc}_${summary.ejercicio}.xlsx`);
}
