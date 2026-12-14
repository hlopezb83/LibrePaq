import { Landmark } from 'lucide-react';
import { SectionCard, TableShell } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import type { AnnualFiscalReconciliation, AnnualTaxDetermination, AnnualTaxInputs } from '../../shared/types/annual-tax.types';
export { DeclaracionAnualKpiGrid } from './DeclaracionAnualKpiGrid';

interface DeclaracionAnualIsrCardProps {
  ejercicio: number;
  determination: AnnualTaxDetermination;
  reconciliation: AnnualFiscalReconciliation;
  inputs: AnnualTaxInputs;
}

function formatNegativeOrZero(value: number): string {
  return value > 0 ? formatCurrency(-value) : formatCurrency(0);
}

export function DeclaracionAnualIsrCard({
  ejercicio,
  determination,
  inputs
}: Omit<DeclaracionAnualIsrCardProps, 'reconciliation'>) {
  const isNetCargo = determination.isrAnualCargoFavor >= 0;
  const isPersonaFisica =
    determination.tipoRegimenAnual === 'PF_RESICO' || determination.tipoRegimenAnual === 'PF_ART152';
  const netLabel = isNetCargo ? '(=) ISR Anual a Cargo' : '(=) Saldo a Favor de ISR';
  const netAmount = isNetCargo ? determination.isrACargo : determination.isrAFavor;

  return (
    <div className="space-y-4">
      <SectionCard
        headingLevel="h3"
        title={`Determinación de ISR Anual a Cargo / Favor (${ejercicio})`}
        actions={<Landmark className="w-4 h-4 text-blue-700" aria-hidden="true" />}
        headerClassName="border-b border-slate-200 pb-2"
        className="p-4!"
        bodyClassName="mt-3!"
      >
        <TableShell
          caption={`Determinación de ISR Anual a Cargo o Saldo a Favor del ejercicio ${ejercicio}`}
          tableClassName="text-xs"
        >
          <thead className="bg-slate-50 text-slate-700 border-b border-slate-200">
            <tr>
              <th scope="col" className="text-left py-1.5 px-2 font-bold">Concepto Fiscal</th>
              <th scope="col" className="text-right py-1.5 px-2 font-bold whitespace-nowrap">Importe MXN</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            <tr>
              <th scope="row" className="py-1.5 px-2 text-left font-semibold text-slate-800">
                ISR Causado ({determination.tasaAplicablePct.toFixed(2)}%)
              </th>
              <td className="py-1.5 px-2 text-right font-mono tabular-nums whitespace-nowrap text-slate-900 font-semibold">
                {formatCurrency(determination.isrAnualCausado)}
              </td>
            </tr>
            <tr>
              <th scope="row" className="py-1.5 px-2 text-left font-normal text-slate-700">
                (-) Pagos Provisionales Efectuados
              </th>
              <td className="py-1.5 px-2 text-right font-mono tabular-nums whitespace-nowrap text-emerald-700">
                {formatNegativeOrZero(determination.pagosProvisionalesEfectuados)}
              </td>
            </tr>
            <tr>
              <th scope="row" className="py-1.5 px-2 text-left font-normal text-slate-700">
                (-) ISR Retenido Acreditable
              </th>
              <td className="py-1.5 px-2 text-right font-mono tabular-nums whitespace-nowrap text-emerald-700">
                {formatNegativeOrZero(determination.isrRetenidoAcreditable)}
              </td>
            </tr>
            <tr className={isNetCargo ? 'bg-amber-50/70 font-extrabold text-amber-950' : 'bg-emerald-50/70 font-extrabold text-emerald-950'}>
              <th scope="row" className="py-2 px-2 text-left font-extrabold text-inherit">{netLabel}</th>
              <td className="py-2 px-2 text-right font-mono tabular-nums whitespace-nowrap text-inherit">
                {formatCurrency(netAmount)}
              </td>
            </tr>
          </tbody>
        </TableShell>
      </SectionCard>

      {!isPersonaFisica && (
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <SectionCard as="div" className="p-4!" bodyClassName="space-y-2 text-xs">
          <h3 className="text-sm font-bold text-slate-900 border-b border-slate-200 pb-1.5">
            CUCA — Cuenta de Capital de Aportación (Art. 78)
          </h3>
          <div className="flex justify-between gap-2">
            <span className="text-slate-700">CUCA Inicial Actualizada</span>
            <span className="font-mono tabular-nums whitespace-nowrap text-slate-900">{formatCurrency(determination.cucaActualizada)}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-700">(+) Aportaciones</span>
            <span className="font-mono tabular-nums whitespace-nowrap text-slate-900">{formatCurrency(inputs.aportacionesCapital)}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-700">(-) Reducciones</span>
            <span className="font-mono tabular-nums whitespace-nowrap text-slate-900">{formatNegativeOrZero(inputs.reduccionesCapital)}</span>
          </div>
          <div className="flex justify-between gap-2 font-extrabold text-slate-900 border-t border-slate-200 pt-1.5">
            <span>(=) CUCA Final</span>
            <span className="font-mono tabular-nums whitespace-nowrap">{formatCurrency(determination.cucaFinal)}</span>
          </div>
        </SectionCard>

        <SectionCard as="div" className="p-4!" bodyClassName="space-y-2 text-xs">
          <h3 className="text-sm font-bold text-slate-900 border-b border-slate-200 pb-1.5">
            CUFIN — Cuenta de Utilidad Fiscal Neta (Art. 77)
          </h3>
          <div className="flex justify-between gap-2">
            <span className="text-slate-700">CUFIN Inicial Actualizada</span>
            <span className="font-mono tabular-nums whitespace-nowrap text-slate-900">{formatCurrency(determination.cufinActualizada)}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-700">(+) UFIN del Ejercicio</span>
            <span className="font-mono tabular-nums whitespace-nowrap text-slate-900">{formatCurrency(determination.ufinDelEjercicio)}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-700">(-) Dividendos Pagados</span>
            <span className="font-mono tabular-nums whitespace-nowrap text-slate-900">{formatNegativeOrZero(inputs.dividendosPagados)}</span>
          </div>
          <div className="flex justify-between gap-2 font-extrabold text-slate-900 border-t border-slate-200 pt-1.5">
            <span>(=) CUFIN Final</span>
            <span className="font-mono tabular-nums whitespace-nowrap">{formatCurrency(determination.cufinFinal)}</span>
          </div>
        </SectionCard>
      </div>
      )}
    </div>
  );
}
