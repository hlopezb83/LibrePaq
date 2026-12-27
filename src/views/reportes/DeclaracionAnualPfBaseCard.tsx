import { Calculator } from 'lucide-react';
import { AlertBanner, SectionCard, TableShell } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import type { AnnualFiscalReconciliation, AnnualTaxDetermination } from '../../shared/types/annual-tax.types';
import { c0, c117, c12, c165, c34, c58, c75 } from '../../components/ui/cls';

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
      actions={<Calculator className={c34} aria-hidden="true" />}
      headerClassName="border-b border-slate-200 pb-2"
      className="p-4!"
      bodyClassName="mt-3! space-y-3"
    >
      <TableShell caption="Integración de base gravable anual Persona Física" stickyHeader tableClassName="text-xs">
        <thead className={c117}>
          <tr>
            <th scope="col" className="text-left py-1.5 px-2 font-bold">Concepto Fiscal</th>
            <th scope="col" className={c165}>Importe MXN</th>
          </tr>
        </thead>
        <tbody className={c12}>
          <tr>
            <th scope="row" className={c75}>
              Ingresos Cobrados / Acumulables del Ejercicio
            </th>
            <td className="py-1.5 px-2 text-right font-mono tabular-nums whitespace-nowrap text-slate-900">
              {formatCurrency(determination.ingresosNominales)}
            </td>
          </tr>
          {determination.tipoRegimenAnual === 'PF_ART152' && (
            <>
              <tr>
                <th scope="row" className={c75}>
                  (-) Deducciones Autorizadas y No Deducibles Netos
                </th>
                <td className={c58}>
                  {formatCurrency(-(determination.ingresosNominales - reconciliation.utilidadFiscal))}
                </td>
              </tr>
              <tr>
                <th scope="row" className={c75}>
                  (-) Pérdidas Fiscales de Ejercicios Anteriores
                </th>
                <td className={c58}>
                  {formatCurrency(-reconciliation.perdidasFiscalesAplicadas)}
                </td>
              </tr>
              <tr>
                <th scope="row" className={c75}>
                  (-) Deducciones Personales Art. 151 (Tope: {formatCurrency(reconciliation.deduccionesPersonalesTope ?? 0)})
                </th>
                <td className={c58}>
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
          <strong>Regla 3.13.7 RMF y Art. 113-G LISR:</strong> Las Personas Físicas en RESICO determinan su ISR anual sobre ingresos efectivamente cobrados (sin deducciones); su base de PTU (10%) descuenta erogaciones estrictamente indispensables pagadas (<span className={c0}>{formatCurrency(determination.ptuBase)}</span>).
        </AlertBanner>
      )}
    </SectionCard>
  );
}
