import { Check, Copy, SlidersHorizontal } from 'lucide-react';
import { Button, IconButton, StatusBadge } from '../../components/ui';
import { CopyableChip } from '../../components/ui/CopyableChip';
import { useCopyToClipboard } from '../../hooks/useCopyToClipboard';
import { formatCurrency } from '../../lib/formatters';
import { fromCents, toCents } from '../../shared/engine/invariants-and-math';
import type { Efos69BStatus } from '../../shared/types';
import type { DiotSuppliersTableProps, DiotSupplierRowWithEfos } from './DiotSuppliersTable';

const OP_LABELS: Record<string, string> = {
  '02': '02 Enajenación',
  '03': '03 Serv. Prof.',
  '06': '06 Arrend.',
  '07': '07 Imp. Bienes',
  '08': '08 Imp. Serv.',
  '85': '85 Otros',
  '87': '87 Global'
};

const TERCERO_LABELS: Record<string, string> = {
  '04': 'Nacional',
  '05': 'Extranjero',
  '15': 'Global'
};

const EFOS_BADGE_LABELS: Record<Efos69BStatus, string> = {
  LIMPIO: 'Limpio',
  PRESUNTO_EFOS: 'Presunto EFOS',
  DEFINITIVO_EFOS: 'Definitivo EFOS',
  DESVIRTUADO: 'Desvirtuado'
};

export function getRowActosPagadosCents(r: DiotSupplierRowWithEfos): number {
  const cols = r.batchLine ? r.batchLine.split('|') : [];
  const impTang = r.importacionesTangibles16 ?? Number(cols[13] || 0);
  const impIntang = r.importacionesIntangibles16 ?? Number(cols[15] || 0);
  return (
    toCents(r.actosPagados16) +
    toCents(r.actosPagados8 ?? 0) +
    toCents(impTang) +
    toCents(impIntang)
  );
}

type DiotSupplierRowsProps = Pick<DiotSuppliersTableProps,
  'rows' | 'onClassifySupplier'
> & {
  copyBatchLine: ReturnType<typeof useCopyToClipboard<string>>['copy'];
  copiedKey: string | null;
};

export function DiotSupplierRows({
  rows, onClassifySupplier, copyBatchLine, copiedKey
}: DiotSupplierRowsProps) {
  return (
    <tbody className="divide-y divide-slate-200 text-xs">
      {rows.map((r) => {
        const rowKey = `${r.rfc}::${r.nombre}::${r.tipoOperacion}`;
        const isLineCopied = copiedKey === rowKey;
        const actosPagadosCents = getRowActosPagadosCents(r);
        return (
          <tr
            key={rowKey}
            aria-label={`Proveedor ${r.nombre}, RFC ${r.rfc}, actos pagados ${formatCurrency(fromCents(actosPagadosCents))}`}
            className={`erp-virtual-row ${
              r.isEfos ? 'bg-red-50/70 hover:bg-red-50 transition' : 'hover:bg-blue-50/30 transition'
            }`}
          >
            <td className="py-2.5 px-2.5 whitespace-nowrap">
              <div className="flex items-center gap-1.5">
                <StatusBadge tone="slate">
                  {TERCERO_LABELS[r.tipoTercero] ?? r.tipoTercero} · {OP_LABELS[r.tipoOperacion] ?? r.tipoOperacion}
                </StatusBadge>
                {onClassifySupplier && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => onClassifySupplier(r)}
                    aria-label={`Clasificar DIOT de ${r.nombre}`}
                    title={`Clasificar operación DIOT de ${r.rfc} en el Padrón Fiscal`}
                    leftIcon={<SlidersHorizontal className="w-3 h-3" aria-hidden="true" />}
                    className="bg-blue-50 hover:bg-blue-100 text-blue-800 border-blue-200"
                  >
                    Clasificar
                  </Button>
                )}
              </div>
            </td>
            <th scope="row" className="py-2.5 px-2.5 font-mono font-bold text-blue-800 whitespace-nowrap text-left">
              <div className="flex items-center gap-1.5 flex-wrap">
                <CopyableChip value={r.rfc} ariaLabel={`Copiar RFC ${r.rfc}`} />
                {r.isEfos && (
                  <span title={`Proveedor publicado en lista negra del SAT Art. 69-B (${EFOS_BADGE_LABELS[r.efosStatus] ?? r.efosStatus})`}>
                    <StatusBadge tone="red" shape="tag">
                      {EFOS_BADGE_LABELS[r.efosStatus] ?? r.efosStatus}
                    </StatusBadge>
                  </span>
                )}
                {!r.isEfos && r.efosStatus === 'DESVIRTUADO' && (
                  <span title="Contribuyente que desvirtuó los hechos imputados ante el SAT (Art. 69-B)">
                    <StatusBadge tone="blue" shape="tag">Desvirtuado</StatusBadge>
                  </span>
                )}
              </div>
            </th>
            <td className="py-2.5 px-2.5 font-medium text-slate-900 max-w-[220px]">
              <span className="truncate block" title={r.nombre}>{r.nombre}</span>{' '}
              <span className="text-[11px] text-slate-600 font-normal">
                ({r.cfdiCount} CFDI)
              </span>
            </td>
            <td className="py-2.5 px-2.5 text-right font-mono font-semibold text-slate-900 whitespace-nowrap tabular-nums">
              {formatCurrency(fromCents(actosPagadosCents))}
            </td>
            <td className={`py-2.5 px-2.5 text-right font-mono whitespace-nowrap tabular-nums ${r.ivaAcreditable16 > 0 ? 'text-slate-900 font-semibold' : 'text-slate-600'}`}>
              {formatCurrency(r.ivaAcreditable16)}
            </td>
            <td className={`py-2.5 px-2.5 text-right font-mono whitespace-nowrap tabular-nums ${r.ivaRetenido > 0 ? 'text-red-700 font-semibold' : 'text-slate-600'}`}>
              {formatCurrency(r.ivaRetenido)}
            </td>
            <td className={`py-2.5 px-2.5 text-right font-mono whitespace-nowrap tabular-nums ${r.isrRetenido > 0 ? 'text-red-700 font-semibold' : 'text-slate-600'}`}>
              {formatCurrency(r.isrRetenido)}
            </td>
            <td className="py-2.5 px-2.5 font-mono text-[11px] text-slate-600">
              <div className="flex items-center gap-1.5">
                <code title={r.batchLine} className="max-w-[140px] truncate block">
                  {r.batchLine}
                </code>
                <IconButton
                  size="sm"
                  variant="ghost"
                  onClick={() => void copyBatchLine(r.batchLine, rowKey)}
                  ariaLabel={`Copiar línea batch DIOT de ${r.rfc}`}
                  title="Copiar línea batch SAT"
                  icon={
                    isLineCopied ? (
                      <Check className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    )
                  }
                />
              </div>
            </td>
          </tr>
        );
      })}
    </tbody>
  );
}
