import { downloadCsvFile } from '../../lib/formatters';
import type { FinancialStatementsResponse } from '../../shared/types';
import type { AnnualTaxSummaryResponse } from '../../shared/types/annual-tax.types';

export function exportarDeclaracionCsv(data: FinancialStatementsResponse, annualTaxData: AnnualTaxSummaryResponse) {
  if (data.simulation) throw Error('Usa el CSV del laboratorio para una simulación.');
  const { reconciliation: rec, determination: det, inflation: inf } = annualTaxData;
  const isPersonaFisica =
    det.tipoRegimenAnual === 'PF_RESICO' || det.tipoRegimenAnual === 'PF_ART152';
  const isPfResico = det.tipoRegimenAnual === 'PF_RESICO';
  const isPmResico = det.tipoRegimenAnual === 'PM_RESICO';
  const pmResicoDedFlujo = det.ingresosNominales - rec.utilidadFiscalAntesPtu;
  const anualRows: Array<Array<string | number>> = isPersonaFisica
    ? [
        ['Base Gravable Persona Física', 'Ingresos Cobrados / Acumulables del Ejercicio', det.ingresosNominales],
        ...(isPfResico
          ? []
          : [
              ['Base Gravable Persona Física', '(-) Deducciones Autorizadas y PTU Pagada', -(det.ingresosNominales - rec.utilidadFiscal)],
              ['Base Gravable Persona Física', '(-) Pérdidas Fiscales Aplicadas', -rec.perdidasFiscalesAplicadas],
              ['Base Gravable Persona Física', '(-) Deducciones Personales Aplicadas (Art. 151 LISR)', -(rec.deduccionesPersonalesAplicadas ?? 0)]
            ]),
        ['Base Gravable Persona Física', '(=) Base / Resultado Fiscal Anual', isPfResico ? det.ingresosNominales : rec.resultadoFiscal],
        ['Determinación ISR Anual', 'Tasa / Tarifa Aplicable (%)', `${det.tasaAplicablePct.toFixed(2)}%`],
        ['Determinación ISR Anual', 'ISR Anual Causado', det.isrAnualCausado],
        ['Determinación ISR Anual', '(-) Pagos Provisionales Efectuados', -det.pagosProvisionalesEfectuados],
        ['Determinación ISR Anual', '(-) ISR Retenido Acreditable', -det.isrRetenidoAcreditable],
        ['Determinación ISR Anual', det.isrAnualCargoFavor >= 0 ? '(=) ISR Anual a Cargo' : '(=) Saldo a Favor de ISR', det.isrAnualCargoFavor >= 0 ? det.isrACargo : det.isrAFavor],
        ...(det.ptuPorPagar10Pct > 0 ? [['Determinación ISR Anual', 'PTU por Pagar (10%)', det.ptuPorPagar10Pct]] : [])
      ]
    : [
        ...(isPmResico
          ? [
              ['Conciliación Flujo PM RESICO', 'Ingresos Efectivamente Cobrados / Nominales', det.ingresosNominales],
              ['Conciliación Flujo PM RESICO', '(-) Deducciones Autorizadas Pagadas e Inv. Art. 31', -pmResicoDedFlujo],
              ['Conciliación Flujo PM RESICO', '(=) Utilidad Fiscal antes de PTU', rec.utilidadFiscalAntesPtu],
              ['Conciliación Flujo PM RESICO', '(-) PTU Pagada en el Ejercicio', -rec.ptuPagadaEjercicio],
              ['Conciliación Flujo PM RESICO', '(=) Utilidad / Pérdida Fiscal', rec.utilidadFiscal],
              ['Conciliación Flujo PM RESICO', '(-) Pérdidas Fiscales Aplicadas', -rec.perdidasFiscalesAplicadas],
              ['Conciliación Flujo PM RESICO', '(=) Resultado Fiscal Gravable', rec.resultadoFiscal]
            ]
          : [
              ['Conciliación Contable-Fiscal', 'Utilidad / Pérdida Contable', rec.utilidadContable],
              ['Conciliación Contable-Fiscal', '(+) Ingresos Fiscales No Contables', rec.ingresosFiscalesNoContables],
              ['Conciliación Contable-Fiscal', '(+) Deducciones Contables No Fiscales', rec.deduccionesContablesNoFiscales],
              ['Conciliación Contable-Fiscal', '(-) Deducciones Fiscales No Contables', -rec.deduccionesFiscalesNoContables],
              ['Conciliación Contable-Fiscal', '(-) PTU Pagada en el Ejercicio', -rec.ptuPagadaEjercicio],
              ['Conciliación Contable-Fiscal', '(=) Utilidad / Pérdida Fiscal', rec.utilidadFiscal],
              ['Conciliación Contable-Fiscal', '(-) Pérdidas Fiscales Aplicadas', -rec.perdidasFiscalesAplicadas],
              ['Conciliación Contable-Fiscal', '(=) Resultado Fiscal Gravable', rec.resultadoFiscal]
            ]),
        ['Ajuste Anual por Inflación', 'Promedio Anual de Créditos', inf.promedioCreditos],
        ['Ajuste Anual por Inflación', 'Promedio Anual de Deudas', inf.promedioDeudas],
        ['Ajuste Anual por Inflación', `Efecto (${inf.tipo})`, inf.tipo === 'ACUMULABLE' ? inf.ajusteAcumulable : inf.tipo === 'DEDUCIBLE' ? -inf.ajusteDeducible : 0],
        ['Determinación ISR Anual', 'ISR Anual Causado', det.isrAnualCausado],
        ['Determinación ISR Anual', '(-) Pagos Provisionales Efectuados', -det.pagosProvisionalesEfectuados],
        ['Determinación ISR Anual', '(-) ISR Retenido Acreditable', -det.isrRetenidoAcreditable],
        ['Determinación ISR Anual', det.isrAnualCargoFavor >= 0 ? '(=) ISR Anual a Cargo' : '(=) Saldo a Favor de ISR', det.isrAnualCargoFavor >= 0 ? det.isrACargo : det.isrAFavor],
        ['Determinación ISR Anual', 'PTU por Pagar (10%)', det.ptuPorPagar10Pct],
        ...(!isPmResico
          ? [['Determinación ISR Anual', 'Nuevo Coeficiente de Utilidad', det.nuevoCoeficienteUtilidad.toFixed(4)]]
          : []),
        ['CUCA y CUFIN', 'CUCA Final Actualizada', det.cucaFinal],
        ['CUCA y CUFIN', 'CUFIN Final Actualizada', det.cufinFinal]
      ];
  downloadCsvFile(
    `Declaracion_Anual_${data.company.rfc}_${annualTaxData.ejercicio}.csv`,
    ['Sección', 'Concepto', 'Importe / Valor'],
    anualRows
  );
  return 'Declaración Anual exportada en CSV';
}
