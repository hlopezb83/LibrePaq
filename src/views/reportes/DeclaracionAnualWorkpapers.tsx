import { useState } from 'react';
import { Calculator, ChevronDown, ChevronUp } from 'lucide-react';
import { AlertBanner, Button, SectionCard, StatusBadge, TableShell } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import type {
  AnnualFiscalReconciliation,
  AnnualInflationResult,
  AnnualTaxDetermination
} from '../../shared/types/annual-tax.types';

const INFLATION_TIPO_LABELS: Record<AnnualInflationResult['tipo'], string> = {
  ACUMULABLE: 'Ingreso Acumulable',
  DEDUCIBLE: 'Deducción Autorizada',
  NEUTRO: 'Sin Efecto (Neutro)'
};

export function DeclaracionAnualPfBaseCard({
  determination,
  reconciliation
}: {
  determination: AnnualTaxDetermination;
  reconciliation: AnnualFiscalReconciliation;
}) {
  const isResico = determination.tipoRegimenAnual === 'PF_RESICO';
  const baseValue = isResico ? determination.ingresosNominales : reconciliation.resultadoFiscal;

  return (
    <SectionCard
      headingLevel="h3"
      title={`Integración de Base Gravable — ${isResico ? 'RESICO PF (Art. 113-F)' : 'Actividad Empresarial / Prof. (Art. 152)'}`}
      actions={<Calculator className="w-4 h-4 text-blue-700" aria-hidden="true" />}
      headerClassName="border-b border-slate-200 pb-2"
      className="p-4!"
      bodyClassName="mt-3! space-y-3"
    >
      <TableShell caption="Integración de base gravable anual Persona Física" stickyHeader tableClassName="text-xs">
        <thead className="bg-slate-50 text-slate-700 border-b border-slate-200">
          <tr>
            <th scope="col" className="text-left py-1.5 px-2 font-bold">Concepto Fiscal</th>
            <th scope="col" className="text-right py-1.5 px-2 font-bold whitespace-nowrap">Importe MXN</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          <tr>
            <th scope="row" className="py-1.5 px-2 text-left font-normal text-slate-700">
              Ingresos Cobrados / Acumulables del Ejercicio
            </th>
            <td className="py-1.5 px-2 text-right font-mono tabular-nums whitespace-nowrap text-slate-900">
              {formatCurrency(determination.ingresosNominales)}
            </td>
          </tr>
          {determination.tipoRegimenAnual === 'PF_ART152' && (
            <>
              <tr>
                <th scope="row" className="py-1.5 px-2 text-left font-normal text-slate-700">
                  (-) Deducciones Autorizadas y No Deducibles Netos
                </th>
                <td className="py-1.5 px-2 text-right font-mono tabular-nums whitespace-nowrap text-emerald-700">
                  {formatCurrency(-(determination.ingresosNominales - reconciliation.utilidadFiscal))}
                </td>
              </tr>
              <tr>
                <th scope="row" className="py-1.5 px-2 text-left font-normal text-slate-700">
                  (-) Pérdidas Fiscales de Ejercicios Anteriores
                </th>
                <td className="py-1.5 px-2 text-right font-mono tabular-nums whitespace-nowrap text-emerald-700">
                  {formatCurrency(-reconciliation.perdidasFiscalesAplicadas)}
                </td>
              </tr>
              <tr>
                <th scope="row" className="py-1.5 px-2 text-left font-normal text-slate-700">
                  (-) Deducciones Personales Art. 151 (Tope: {formatCurrency(reconciliation.deduccionesPersonalesTope ?? 0)})
                </th>
                <td className="py-1.5 px-2 text-right font-mono tabular-nums whitespace-nowrap text-emerald-700">
                  {formatCurrency(-(reconciliation.deduccionesPersonalesAplicadas ?? 0))}
                </td>
              </tr>
            </>
          )}
          <tr className="bg-blue-50/70 font-extrabold text-blue-950">
            <th scope="row" className="py-2 px-2 text-left font-extrabold">(=) Base Gravable ISR Anual</th>
            <td className={`py-2 px-2 text-right font-mono tabular-nums whitespace-nowrap ${baseValue < 0 ? 'text-red-700' : ''}`}>
              {formatCurrency(baseValue)}
            </td>
          </tr>
        </tbody>
      </TableShell>
      {isResico && (
        <AlertBanner tone="blue">
          <strong>Regla 3.13.7 RMF y Art. 113-G LISR:</strong> Las Personas Físicas en RESICO determinan su ISR anual sobre ingresos efectivamente cobrados (sin deducciones); su base de PTU (10%) descuenta erogaciones estrictamente indispensables pagadas (<span className="font-mono tabular-nums">{formatCurrency(determination.ptuBase)}</span>).
        </AlertBanner>
      )}
    </SectionCard>
  );
}

export function DeclaracionAnualConciliationCards({
  ejercicio,
  determination,
  reconciliation,
  inflation
}: {
  ejercicio: number;
  determination: AnnualTaxDetermination;
  reconciliation: AnnualFiscalReconciliation;
  inflation: AnnualInflationResult;
}) {
  const [showMonthlyInflation, setShowMonthlyInflation] = useState(false);
  const isPmResico = determination.tipoRegimenAnual === 'PM_RESICO';
  const pmResicoDedFlujo = determination.ingresosNominales - reconciliation.utilidadFiscalAntesPtu;

  const conciliationRows: ReadonlyArray<{ label: string; value: number; rowClass?: string; labelClass?: string; valueClass?: string }> = isPmResico
    ? [
        { label: 'Ingresos Efectivamente Cobrados / Nominales', value: determination.ingresosNominales, labelClass: 'font-semibold text-slate-800', valueClass: 'font-semibold text-slate-900' },
        { label: '(-) Deducciones Autorizadas Pagadas e Inv. Art. 31 (neto No Ded.)', value: -pmResicoDedFlujo, valueClass: 'text-emerald-700' },
        { label: '(=) Utilidad Fiscal antes de PTU', value: reconciliation.utilidadFiscalAntesPtu, rowClass: 'bg-slate-50 font-semibold text-slate-900' },
        { label: '(-) PTU Pagada en el Ejercicio', value: -reconciliation.ptuPagadaEjercicio, valueClass: 'text-emerald-700' },
        { label: '(=) Utilidad / Pérdida Fiscal', value: reconciliation.utilidadFiscal, rowClass: 'bg-slate-50 font-bold text-slate-900', labelClass: 'font-bold text-slate-900', valueClass: 'font-bold text-slate-900' },
        { label: '(-) Pérdidas Fiscales Actualizadas Aplicadas', value: -reconciliation.perdidasFiscalesAplicadas, valueClass: 'text-emerald-700' },
        { label: '(=) Resultado Fiscal Gravable', value: reconciliation.resultadoFiscal, rowClass: 'bg-blue-50/70 font-extrabold text-blue-950', labelClass: 'font-extrabold text-blue-950', valueClass: 'font-extrabold text-blue-950' }
      ]
    : [
        { label: 'Utilidad / Pérdida Contable', value: reconciliation.utilidadContable, labelClass: 'font-semibold text-slate-800', valueClass: 'font-semibold text-slate-900' },
        { label: '(+) Ingresos Fiscales No Contables (Ajuste Inflación)', value: reconciliation.ingresosFiscalesNoContables, valueClass: 'text-amber-800' },
        { label: '(+) Deducciones Contables No Fiscales (Provisión ISR, Depreciación Contable y No Deducibles)', value: reconciliation.deduccionesContablesNoFiscales },
        { label: '(-) Deducciones Fiscales No Contables (Inv. Art. 31 + Inflación Ded.)', value: -reconciliation.deduccionesFiscalesNoContables, valueClass: 'text-emerald-700' },
        { label: '(-) PTU Pagada en el Ejercicio', value: -reconciliation.ptuPagadaEjercicio, valueClass: 'text-emerald-700' },
        { label: '(=) Utilidad / Pérdida Fiscal', value: reconciliation.utilidadFiscal, rowClass: 'bg-slate-50 font-bold text-slate-900', labelClass: 'font-bold text-slate-900', valueClass: 'font-bold text-slate-900' },
        { label: '(-) Pérdidas Fiscales Actualizadas Aplicadas', value: -reconciliation.perdidasFiscalesAplicadas, valueClass: 'text-emerald-700' },
        { label: '(=) Resultado Fiscal Gravable', value: reconciliation.resultadoFiscal, rowClass: 'bg-blue-50/70 font-extrabold text-blue-950', labelClass: 'font-extrabold text-blue-950', valueClass: 'font-extrabold text-blue-950' }
      ];

  const inflationRows: ReadonlyArray<{ label: string; value: string; bold?: boolean }> = [
    { label: 'Promedio Anual de Créditos (102, 103, 105, 106, 107*, 113*)', value: formatCurrency(inflation.promedioCreditos) },
    { label: 'Promedio Anual de Deudas (201, 202, 205, 213*, 216, 251–253)', value: formatCurrency(inflation.promedioDeudas) },
    { label: 'Diferencia Promedios', value: formatCurrency(inflation.diferenciaPromedios), bold: true },
    { label: `Factor Ajuste (${inflation.inpcCierreActual.toFixed(3)} / ${inflation.inpcCierreAnterior.toFixed(3)} - 1)`, value: inflation.factorAjuste.toFixed(4) }
  ];

  const inflationEffectLabel =
    inflation.tipo === 'ACUMULABLE' ? 'Ajuste Anual Acumulable' : inflation.tipo === 'DEDUCIBLE' ? 'Ajuste Anual Deducible' : 'Ajuste Anual por Inflación (Neutro)';
  const inflationEffectValue =
    inflation.tipo === 'ACUMULABLE' ? inflation.ajusteAcumulable : inflation.tipo === 'DEDUCIBLE' ? inflation.ajusteDeducible : 0;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <SectionCard
        as="div"
        headingLevel="h3"
        title={isPmResico ? 'Conciliación en Flujo de Efectivo (PM RESICO)' : 'Conciliación Contable-Fiscal'}
        actions={<Calculator className="w-4 h-4 text-blue-700" aria-hidden="true" />}
        headerClassName="border-b border-slate-200 pb-2"
        className="p-4!"
        bodyClassName="mt-3!"
      >
        <TableShell caption={`Conciliación fiscal del ejercicio ${ejercicio}`} stickyHeader tableClassName="text-xs">
          <thead className="bg-slate-50 text-slate-700 border-b border-slate-200">
            <tr>
              <th scope="col" className="text-left py-1.5 px-2 font-bold">Concepto</th>
              <th scope="col" className="text-right py-1.5 px-2 font-bold whitespace-nowrap">Importe MXN</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {conciliationRows.map((row) => (
              <tr key={row.label} className={row.rowClass}>
                <th scope="row" className={`py-1.5 px-2 text-left font-normal ${row.labelClass ?? 'text-slate-700'}`}>{row.label}</th>
                <td className={`py-1.5 px-2 text-right font-mono tabular-nums whitespace-nowrap ${row.value < 0 ? 'text-red-700' : row.valueClass ?? 'text-slate-900'}`}>{formatCurrency(row.value)}</td>
              </tr>
            ))}
          </tbody>
        </TableShell>
      </SectionCard>

      <SectionCard
        as="div"
        headingLevel="h3"
        title="Ajuste Anual por Inflación (Art. 44–46)"
        actions={
          <span role="status">
            <StatusBadge tone={inflation.tipo === 'ACUMULABLE' ? 'amber' : inflation.tipo === 'DEDUCIBLE' ? 'emerald' : 'slate'}>
              {INFLATION_TIPO_LABELS[inflation.tipo]}
            </StatusBadge>
          </span>
        }
        headerClassName="border-b border-slate-200 pb-2"
        className="p-4!"
        bodyClassName="mt-3! space-y-3"
      >
        <TableShell caption="Cálculo del Ajuste Anual por Inflación Artículos 44 al 46 LISR" stickyHeader tableClassName="text-xs">
          <thead className="bg-slate-50 text-slate-700 border-b border-slate-200">
            <tr>
              <th scope="col" className="text-left py-1.5 px-2 font-bold">Concepto</th>
              <th scope="col" className="text-right py-1.5 px-2 font-bold whitespace-nowrap">Importe / Factor</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {inflationRows.map((row) => (
              <tr key={row.label}>
                <th scope="row" className="py-1.5 px-2 text-left font-normal text-slate-700">{row.label}</th>
                <td className={`py-1.5 px-2 text-right font-mono tabular-nums whitespace-nowrap text-slate-900 ${row.bold ? 'font-semibold' : ''}`}>{row.value}</td>
              </tr>
            ))}
            <tr className="bg-slate-50 font-bold text-slate-900">
              <th scope="row" className="py-2 px-2 text-left font-bold text-slate-900">{inflationEffectLabel}</th>
              <td className="py-2 px-2 text-right font-mono tabular-nums whitespace-nowrap text-slate-900">{formatCurrency(inflationEffectValue)}</td>
            </tr>
          </tbody>
        </TableShell>
        <Button
          variant="ghost" size="sm" aria-expanded={showMonthlyInflation} aria-controls="annual-inflation-monthly-panel"
          onClick={() => setShowMonthlyInflation((prev) => !prev)} className="text-blue-700 hover:text-blue-800 px-2"
          leftIcon={showMonthlyInflation ? <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" /> : <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />}
        >
          {showMonthlyInflation ? 'Ocultar desglose mensual (12 meses)' : 'Ver desglose mensual (12 meses)'}
        </Button>
        {showMonthlyInflation && (
          <div id="annual-inflation-monthly-panel" className="border border-slate-200 rounded-xl overflow-hidden">
            <TableShell
              caption="Desglose mensual de créditos y deudas"
              stickyHeader
              maxHeightClassName="max-h-52"
              tableClassName="text-[11px]"
            >
              <thead className="bg-slate-50 text-slate-700 sticky top-0">
                <tr><th scope="col" className="text-left py-1.5 px-2">Mes</th><th scope="col" className="text-right py-1.5 px-2">Créditos</th><th scope="col" className="text-right py-1.5 px-2">Deudas</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {inflation.monthlyRows.map((row) => (
                  <tr key={row.periodo}>
                    <th scope="row" className="py-1 px-2 text-left font-medium text-slate-700">{row.mesNombre}</th>
                    <td className="py-1 px-2 text-right font-mono tabular-nums">{formatCurrency(row.creditosCierre)}</td>
                    <td className="py-1 px-2 text-right font-mono tabular-nums">{formatCurrency(row.deudasCierre)}</td>
                  </tr>
                ))}
              </tbody>
            </TableShell>
          </div>
        )}
      </SectionCard>
    </div>
  );
}
