import { ArchiveX, Pencil, Trash2 } from 'lucide-react';
import { IconButton, InlineConfirm, StatusBadge, type BadgeTone } from '../../components/ui';
import { formatCurrency, formatShortDate } from '../../lib/formatters';
import type { FixedAssetWithCalculation } from '../../shared/types';
import type { ActivosFijosTableProps } from './ActivosFijosTable';

const STATUS_BADGES: Record<FixedAssetWithCalculation['estatus'], { label: string; tone: BadgeTone }> = {
  ACTIVO: { label: 'Activo', tone: 'emerald' },
  BAJA: { label: 'Baja', tone: 'red' },
  TOTALMENTE_DEPRECIADO: { label: '100% Dep.', tone: 'slate' }
};

type ActivosFijosFilasProps = Pick<ActivosFijosTableProps,
  'assets' | 'onEditAsset' | 'onRetireAsset' | 'onDeleteAsset' | 'isDeleting'
> & {
  isWriteLocked: boolean;
  lockReason: string | undefined;
  confirmDeleteId: string | null;
  setConfirmDeleteId: (id: string | null) => void;
};

export function ActivosFijosFilas({
  assets, onEditAsset, onRetireAsset, onDeleteAsset, isDeleting, isWriteLocked, lockReason,
  confirmDeleteId, setConfirmDeleteId
}: ActivosFijosFilasProps) {
  return (
    <tbody className="divide-y divide-slate-200 text-xs">
      {assets.map((asset) => {
        const badge = STATUS_BADGES[asset.estatus] ?? STATUS_BADGES.ACTIVO;
        return (
          <tr
            key={asset.id}
            aria-label={`Activo fijo ${asset.codigo} ${asset.nombre}, MOI ${formatCurrency(asset.montoOriginalInversion)}, estatus ${badge.label}`}
            className="erp-virtual-row hover:bg-blue-50/30"
          >
            <th scope="row" className="py-2 px-2.5 text-left font-normal">
              <div className="flex items-center gap-1.5 max-w-[280px]">
                <span className="font-mono font-bold text-blue-800 whitespace-nowrap shrink-0">{asset.codigo}</span>
                <span className="font-medium text-slate-900 truncate" title={asset.nombre}>{asset.nombre}</span>
              </div>
            </th>
            <td className="py-2 px-2.5 font-mono text-slate-600 whitespace-nowrap tabular-nums">
              {formatShortDate(asset.fechaAdquisicion)}
            </td>
            <td className="py-2 px-2.5 text-right font-mono font-semibold text-slate-900 whitespace-nowrap tabular-nums">
              {formatCurrency(asset.montoOriginalInversion)}
            </td>
            <td className="py-2 px-2.5 text-right font-mono text-slate-600 whitespace-nowrap tabular-nums">
              {asset.tasaAnualPct}% · {asset.mesesDepreciadosPrevios}m
            </td>
            <td className="py-2 px-2.5 text-right font-mono font-bold text-blue-800 whitespace-nowrap tabular-nums">
              {formatCurrency(asset.depreciacionMensualContable)}
            </td>
            <td className="py-2 px-2.5 text-right font-mono text-slate-700 whitespace-nowrap tabular-nums">
              {asset.factorActualizacionInpc.toFixed(4)}
            </td>
            <td className="py-2 px-2.5 text-right font-mono font-bold text-emerald-800 whitespace-nowrap tabular-nums">
              {formatCurrency(asset.depreciacionMensualFiscalActualizada)}
            </td>
            <td className="py-2 px-2.5 text-right font-mono text-slate-900 whitespace-nowrap tabular-nums">
              {formatCurrency(asset.valorNetoEnLibros)}
            </td>
            <td className="py-2 px-2.5 text-center whitespace-nowrap">
              <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
              {asset.estatus === 'BAJA' && asset.fechaBaja && (
                <div className="text-[11px] font-mono tabular-nums text-slate-600 mt-0.5">
                  {formatShortDate(asset.fechaBaja)}
                  {asset.precioVenta != null ? ` · ${formatCurrency(asset.precioVenta)}` : ''}
                </div>
              )}
            </td>
            <td className={`py-2 px-2.5 text-right ${confirmDeleteId === asset.id ? 'whitespace-normal' : 'whitespace-nowrap'}`}>
              {confirmDeleteId === asset.id ? (
                <InlineConfirm
                  ariaLabel={`Confirmar eliminación de ${asset.codigo}`}
                  tone="danger"
                  busy={isDeleting || isWriteLocked}
                  confirmLabel="Confirmar"
                  cancelLabel="Cancelar"
                  onCancel={() => setConfirmDeleteId(null)}
                  onConfirm={() => {
                    onDeleteAsset(asset.id, { onSettled: () => setConfirmDeleteId(null) });
                  }}
                />
              ) : (
                <div className="inline-flex items-center gap-1">
                  {onEditAsset && (
                    <IconButton
                      size="sm"
                      variant="ghost"
                      disabled={isDeleting || isWriteLocked || Boolean(asset.bajaPolizaId)}
                      onClick={() => onEditAsset(asset)}
                      title={lockReason ?? (asset.bajaPolizaId ? 'Revierte primero la póliza de baja' : 'Editar activo fijo')}
                      ariaLabel={`Editar activo fijo ${asset.codigo}`}
                      className="text-slate-600 hover:text-blue-700 hover:bg-blue-50"
                      icon={<Pencil className="w-3.5 h-3.5" aria-hidden="true" />}
                    />
                  )}
                  {onRetireAsset && asset.estatus === 'ACTIVO' && (
                    <IconButton
                      size="sm"
                      variant="ghost"
                      disabled={isDeleting || isWriteLocked}
                      onClick={() => {
                        setConfirmDeleteId(null);
                        onRetireAsset(asset);
                      }}
                      title={lockReason ?? 'Dar de baja / enajenar activo (Art. 31 LISR)'}
                      ariaLabel={`Dar de baja activo fijo ${asset.codigo}`}
                      className="text-slate-600 hover:text-amber-700 hover:bg-amber-50"
                      icon={<ArchiveX className="w-3.5 h-3.5" aria-hidden="true" />}
                    />
                  )}
                  <IconButton
                    size="sm"
                    variant="ghost"
                    disabled={isDeleting || isWriteLocked || Boolean(asset.bajaPolizaId)}
                    onClick={() => setConfirmDeleteId(asset.id)}
                    title={lockReason ?? (asset.bajaPolizaId ? 'Revierte primero la póliza de baja' : 'Eliminar activo fijo')}
                    ariaLabel={`Eliminar activo fijo ${asset.codigo} — ${asset.nombre}`}
                    className="text-slate-600 hover:text-red-700 hover:bg-red-50"
                    icon={<Trash2 className="w-3.5 h-3.5" aria-hidden="true" />}
                  />
                </div>
              )}
            </td>
          </tr>
        );
      })}
    </tbody>
  );
}
