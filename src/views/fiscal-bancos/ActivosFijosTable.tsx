import { useState } from 'react';
import { Building } from 'lucide-react';
import { EmptyState, TableShell } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import type { FixedAssetWithCalculation } from '../../shared/types';
import { ActivosFijosFilas } from './ActivosFijosFilas';

export interface ActivosFijosTableProps {
  assets: FixedAssetWithCalculation[];
  isPeriodLocked?: boolean;
  isReadOnlyClient?: boolean;
  onEditAsset?: (asset: FixedAssetWithCalculation) => void;
  onRetireAsset?: (asset: FixedAssetWithCalculation) => void;
  onDeleteAsset: (id: string, options?: { onSettled?: () => void }) => void;
  isDeleting: boolean;
}

export function ActivosFijosTable({
  assets,
  isPeriodLocked = false,
  isReadOnlyClient = false,
  onEditAsset,
  onRetireAsset,
  onDeleteAsset,
  isDeleting
}: ActivosFijosTableProps) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const isWriteLocked = isPeriodLocked || isReadOnlyClient;
  const lockReason = isPeriodLocked
    ? 'Periodo fiscal bloqueado ante el SAT'
    : isReadOnlyClient
      ? 'Modo solo lectura'
      : undefined;

  const totalMoi = assets.reduce((s, a) => s + a.montoOriginalInversion, 0);
  const totalDepContable = assets.reduce((s, a) => s + a.depreciacionMensualContable, 0);
  const totalDepFiscal = assets.reduce((s, a) => s + a.depreciacionMensualFiscalActualizada, 0);
  const totalValorLibros = assets.reduce((s, a) => s + a.valorNetoEnLibros, 0);

  return (
    <TableShell
      caption="Cédula de activos fijos y depreciación mensual contable y fiscal INPC"
      stickyHeader
      isEmpty={assets.length === 0}
      emptyState={
        <EmptyState
          icon={<Building className="w-6 h-6" aria-hidden="true" />}
          tone="blue"
          title="No hay activos fijos registrados para esta empresa"
          description="Captura un activo fijo en el formulario superior para calcular su depreciación contable y deducción fiscal actualizada."
        />
      }
      className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded-xl"
    >
      <thead className="sticky top-0 z-10">
        <tr className="bg-slate-50 border-b border-slate-300 text-[11px] font-bold uppercase tracking-wider text-slate-600">
          <th scope="col" className="py-2 px-2.5">Código / Bien</th>
          <th scope="col" className="py-2 px-2.5 whitespace-nowrap">Adquisición</th>
          <th scope="col" className="py-2 px-2.5 text-right whitespace-nowrap">MOI</th>
          <th scope="col" className="py-2 px-2.5 text-right whitespace-nowrap">Tasa / Meses</th>
          <th scope="col" className="py-2 px-2.5 text-right whitespace-nowrap">Dep. Contable</th>
          <th scope="col" className="py-2 px-2.5 text-right whitespace-nowrap">INPC</th>
          <th scope="col" className="py-2 px-2.5 text-right whitespace-nowrap">Dep. Fiscal Act.</th>
          <th scope="col" className="py-2 px-2.5 text-right whitespace-nowrap">Valor Libros</th>
          <th scope="col" className="py-2 px-2.5 text-center whitespace-nowrap">Estatus</th>
          <th scope="col" className="py-2 px-2.5 text-right whitespace-nowrap">Acciones</th>
        </tr>
      </thead>
      <ActivosFijosFilas
        assets={assets} onEditAsset={onEditAsset} onRetireAsset={onRetireAsset} onDeleteAsset={onDeleteAsset}
        isDeleting={isDeleting} isWriteLocked={isWriteLocked} lockReason={lockReason}
        confirmDeleteId={confirmDeleteId} setConfirmDeleteId={setConfirmDeleteId}
      />
      {assets.length > 0 && (
        <tfoot className="bg-slate-100 border-t-2 border-slate-300 font-mono text-xs font-bold text-slate-900">
          <tr>
            <td colSpan={2} className="py-2.5 px-2.5 font-sans text-right uppercase tracking-wider text-slate-700">
              Totales ({assets.length} activos):
            </td>
            <td className="py-2.5 px-2.5 text-right whitespace-nowrap tabular-nums">{formatCurrency(totalMoi)}</td>
            <td />
            <td className="py-2.5 px-2.5 text-right text-blue-800 whitespace-nowrap tabular-nums">
              {formatCurrency(totalDepContable)}
            </td>
            <td />
            <td className="py-2.5 px-2.5 text-right text-emerald-800 whitespace-nowrap tabular-nums">
              {formatCurrency(totalDepFiscal)}
            </td>
            <td className="py-2.5 px-2.5 text-right whitespace-nowrap tabular-nums">
              {formatCurrency(totalValorLibros)}
            </td>
            <td colSpan={2} />
          </tr>
        </tfoot>
      )}
    </TableShell>
  );
}
