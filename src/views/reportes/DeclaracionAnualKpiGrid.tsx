import { Calculator, Landmark, Percent, Scale } from 'lucide-react';
import { KpiCard } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import type { AnnualFiscalReconciliation, AnnualTaxDetermination } from '../../shared/types/annual-tax.types';

export function DeclaracionAnualKpiGrid({
  determination,
  reconciliation
}: {
  determination: AnnualTaxDetermination;
  reconciliation: AnnualFiscalReconciliation;
}) {
  const isNetCargo = determination.isrAnualCargoFavor >= 0;
  const isPersonaFisica =
    determination.tipoRegimenAnual === 'PF_RESICO' || determination.tipoRegimenAnual === 'PF_ART152';
  const isPfResico = determination.tipoRegimenAnual === 'PF_RESICO';

  return (
    <div className={`grid grid-cols-1 sm:grid-cols-2 ${isPersonaFisica ? 'xl:grid-cols-3' : 'xl:grid-cols-4'} gap-3.5`}>
      <KpiCard
        label={isPfResico ? 'Ingresos Cobrados (Base RESICO)' : 'Resultado Fiscal'}
        value={formatCurrency(isPfResico ? determination.ingresosNominales : reconciliation.resultadoFiscal)}
        icon={<Scale className="w-4 h-4" aria-hidden="true" />}
        iconTone="blue"
        hint={
          <span className="font-mono tabular-nums">
            {isPfResico
              ? 'Flujo de efectivo acumulado (Art. 113-F)'
              : `Utilidad Fiscal: ${formatCurrency(reconciliation.utilidadFiscal)}`}
          </span>
        }
      />

      <KpiCard
        label={`ISR Anual (${determination.tasaAplicablePct.toFixed(2)}%)`}
        value={formatCurrency(determination.isrAnualCausado)}
        valueClassName="text-blue-900"
        icon={<Landmark className="w-4 h-4" aria-hidden="true" />}
        iconTone={isNetCargo ? 'amber' : 'emerald'}
        hint={
          <span className={`font-bold font-mono tabular-nums ${isNetCargo ? 'text-amber-700' : 'text-emerald-700'}`}>
            {isNetCargo
              ? `Neto a Cargo: ${formatCurrency(determination.isrACargo)}`
              : `Saldo a Favor: ${formatCurrency(determination.isrAFavor)}`}
          </span>
        }
      />

      <KpiCard
        label="PTU por Pagar (10%)"
        value={formatCurrency(determination.ptuPorPagar10Pct)}
        icon={<Calculator className="w-4 h-4" aria-hidden="true" />}
        iconTone="default"
        hint={
          <span className="font-mono tabular-nums">
            Renta Gravable: {formatCurrency(determination.ptuBase)}
          </span>
        }
      />

      {!isPersonaFisica && (
        <KpiCard
          label="Nuevo Coeficiente de Utilidad"
          value={determination.nuevoCoeficienteUtilidad.toFixed(4)}
          valueClassName="text-emerald-800"
          icon={<Percent className="w-4 h-4" aria-hidden="true" />}
          iconTone="emerald"
          hint={
            determination.tipoRegimenAnual !== 'PM_GENERAL' ? (
              <span className="font-medium text-amber-800">
                Aplica solo a PM Régimen General (Art. 14 LISR)
              </span>
            ) : (
              <span className="font-mono tabular-nums">
                Ingresos Nom.: {formatCurrency(determination.ingresosNominales)}
              </span>
            )
          }
        />
      )}
    </div>
  );
}
