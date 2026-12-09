import writeXlsx, { type SheetData } from 'write-excel-file/browser';
import { sanitizeSpreadsheetText } from '../../shared/date-utils';
import type { AnnualTaxSummaryResponse } from '../../shared/types/annual-tax.types';
import type { FiscalLossCarryforward } from '../../shared/types/fiscal-annual.types';

const sCell = (val: string, bold = false) => ({
  type: String as typeof String,
  value: sanitizeSpreadsheetText(val),
  ...(bold ? { fontWeight: 'bold' as const } : {})
});

const nCell = (val: number, bold = false) => ({
  type: Number as typeof Number,
  value: Number.isFinite(val) ? val : 0,
  format: '#,##0.00',
  ...(bold ? { fontWeight: 'bold' as const } : {})
});

export async function exportDeclaracionAnualXlsx(
  summary: AnnualTaxSummaryResponse,
  losses: readonly FiscalLossCarryforward[] = []
): Promise<void> {
  const { company, ejercicio, reconciliation: rec, determination: det, inflation: inf } = summary;
  const isPf = det.tipoRegimenAnual === 'PF_RESICO' || det.tipoRegimenAnual === 'PF_ART152';
  const isPmResico = det.tipoRegimenAnual === 'PM_RESICO';
  const pmResicoDed = det.ingresosNominales - rec.utilidadFiscalAntesPtu;

  const baseRows: SheetData = [
    [sCell(`${company.name} (${company.rfc})`, true)],
    [sCell(`Declaración Anual LISR — Ejercicio ${ejercicio} (${det.tipoRegimenAnual})`, true)],
    [],
    [sCell('Sección', true), sCell('Concepto Fiscal', true), sCell('Importe MXN', true)],
    ...(isPf
      ? [
          [sCell('Base Gravable'), sCell('Ingresos Cobrados / Acumulables'), nCell(det.ingresosNominales)],
          ...(det.tipoRegimenAnual === 'PF_ART152'
            ? [
                [sCell('Base Gravable'), sCell('(-) Deducciones Autorizadas y PTU'), nCell(-(det.ingresosNominales - rec.utilidadFiscal))],
                [sCell('Base Gravable'), sCell('(-) Pérdidas Fiscales Aplicadas'), nCell(-rec.perdidasFiscalesAplicadas)],
                [sCell('Base Gravable'), sCell('(-) Deducciones Personales (Art. 151)'), nCell(-(rec.deduccionesPersonalesAplicadas ?? 0))]
              ]
            : []),
          [sCell('Base Gravable'), sCell('(=) Base / Resultado Fiscal'), nCell(det.tipoRegimenAnual === 'PF_RESICO' ? det.ingresosNominales : rec.resultadoFiscal)]
        ]
      : isPmResico
        ? [
            [sCell('Conciliación Flujo PM RESICO'), sCell('Ingresos Efectivamente Cobrados'), nCell(det.ingresosNominales)],
            [sCell('Conciliación Flujo PM RESICO'), sCell('(-) Deducciones Autorizadas Pagadas e Inv. Art. 31'), nCell(-pmResicoDed)],
            [sCell('Conciliación Flujo PM RESICO'), sCell('(=) Utilidad Fiscal antes de PTU'), nCell(rec.utilidadFiscalAntesPtu)],
            [sCell('Conciliación Flujo PM RESICO'), sCell('(-) PTU Pagada en el Ejercicio'), nCell(-rec.ptuPagadaEjercicio)],
            [sCell('Conciliación Flujo PM RESICO'), sCell('(=) Utilidad / Pérdida Fiscal'), nCell(rec.utilidadFiscal, true)],
            [sCell('Conciliación Flujo PM RESICO'), sCell('(-) Pérdidas Fiscales Actualizadas Aplicadas'), nCell(-rec.perdidasFiscalesAplicadas)],
            [sCell('Conciliación Flujo PM RESICO'), sCell('(=) Resultado Fiscal Gravable'), nCell(rec.resultadoFiscal, true)]
          ]
        : [
            [sCell('Conciliación Contable-Fiscal'), sCell('Utilidad / Pérdida Contable'), nCell(rec.utilidadContable)],
            [sCell('Conciliación Contable-Fiscal'), sCell('(+) Ingresos Fiscales No Contables'), nCell(rec.ingresosFiscalesNoContables)],
            [sCell('Conciliación Contable-Fiscal'), sCell('(+) Deducciones Contables No Fiscales'), nCell(rec.deduccionesContablesNoFiscales)],
            [sCell('Conciliación Contable-Fiscal'), sCell('(-) Deducciones Fiscales No Contables'), nCell(-rec.deduccionesFiscalesNoContables)],
            [sCell('Conciliación Contable-Fiscal'), sCell('(-) PTU Pagada en el Ejercicio'), nCell(-rec.ptuPagadaEjercicio)],
            [sCell('Conciliación Contable-Fiscal'), sCell('(=) Utilidad / Pérdida Fiscal'), nCell(rec.utilidadFiscal, true)],
            [sCell('Conciliación Contable-Fiscal'), sCell('(-) Pérdidas Fiscales Actualizadas Aplicadas'), nCell(-rec.perdidasFiscalesAplicadas)],
            [sCell('Conciliación Contable-Fiscal'), sCell('(=) Resultado Fiscal Gravable'), nCell(rec.resultadoFiscal, true)]
          ]),
    ...(!isPf
      ? [
          [sCell('Ajuste Anual Inflación'), sCell('Promedio Anual Créditos'), nCell(inf.promedioCreditos)],
          [sCell('Ajuste Anual Inflación'), sCell('Promedio Anual Deudas'), nCell(inf.promedioDeudas)],
          [sCell('Ajuste Anual Inflación'), sCell(`Efecto (${inf.tipo})`), nCell(inf.tipo === 'ACUMULABLE' ? inf.ajusteAcumulable : -inf.ajusteDeducible)],
          [sCell('CUCA / CUFIN'), sCell('CUCA Final Actualizada'), nCell(det.cucaFinal)],
          [sCell('CUCA / CUFIN'), sCell('CUFIN Final Actualizada'), nCell(det.cufinFinal)]
        ]
      : []),
    [sCell('Determinación ISR'), sCell(`ISR Causado (${det.tasaAplicablePct.toFixed(2)}%)`), nCell(det.isrAnualCausado, true)],
    [sCell('Determinación ISR'), sCell('(-) Pagos Provisionales Efectuados'), nCell(-det.pagosProvisionalesEfectuados)],
    [sCell('Determinación ISR'), sCell('(-) ISR Retenido Acreditable'), nCell(-det.isrRetenidoAcreditable)],
    [sCell('Determinación ISR'), sCell(det.isrAnualCargoFavor >= 0 ? '(=) ISR Anual a Cargo' : '(=) Saldo a Favor ISR'), nCell(det.isrAnualCargoFavor >= 0 ? det.isrACargo : det.isrAFavor, true)],
    [sCell('Determinación ISR'), sCell('PTU por Pagar (10%)'), nCell(det.ptuPorPagar10Pct)],
    ...(losses.length > 0
      ? [
          [],
          [sCell('Pérdidas Fiscales Art. 57', true), sCell('Año Origen / Estatus', true), sCell('Remanente Nominal', true)],
          ...losses.map((l) => [
            sCell(`Pérdida ${l.lossYear}`),
            sCell(ejercicio - l.lossYear > 10 ? 'Expirada (>10 años)' : `Vigente (${10 - (ejercicio - l.lossYear)} años rest.)`),
            nCell(l.remainingAmount)
          ])
        ]
      : [])
  ];

  await writeXlsx([
    {
      sheet: 'Declaracion Anual',
      data: baseRows,
      columns: [{ width: 28 }, { width: 46 }, { width: 18 }]
    }
  ]).toFile(`Declaracion_Anual_${company.rfc}_${ejercicio}.xlsx`);
}
