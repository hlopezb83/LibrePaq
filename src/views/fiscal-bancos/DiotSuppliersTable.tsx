import { FileSpreadsheet } from 'lucide-react';
import { EmptyState, TableShell } from '../../components/ui';
import { useListBlock, ListBlocks } from '../../components/ListBlocks';
import { useCopyToClipboard } from '../../hooks/useCopyToClipboard';
import { formatCurrency } from '../../lib/formatters';
import { fromCents, toCents } from '../../shared/engine/invariants-and-math';
import type { Efos69BStatus } from '../../shared/types';
import { DiotSupplierRows, getRowActosPagadosCents } from './DiotSupplierRows';

export interface DiotSupplierRowWithEfos {
  rfc: string;
  nombre: string;
  tipoTercero: string;
  tipoOperacion: string;
  cfdiCount: number;
  actosPagados16: number;
  actosPagados8?: number;
  importacionesTangibles16?: number;
  importacionesIntangibles16?: number;
  ivaAcreditable16: number;
  ivaRetenido: number;
  isrRetenido: number;
  batchLine: string;
  isEfos: boolean;
  efosStatus: Efos69BStatus;
}

export interface DiotSuppliersTableProps {
  verifyCopy?: (action: () => Promise<boolean>) => Promise<boolean>;
  rows: DiotSupplierRowWithEfos[];
  mesName: string;
  ejercicio: number;
  totals: {
    actosPagados16: number;
    actosPagados8?: number;
    ivaAcreditable16: number;
    ivaRetenido: number;
    isrRetenido: number;
  };
  onClassifySupplier?: (row: DiotSupplierRowWithEfos) => void;
}

export function DiotSuppliersTable({
  verifyCopy,
  rows,
  mesName,
  ejercicio,
  totals,
  onClassifySupplier
}: DiotSuppliersTableProps) {
  const { copiedKey, copy } = useCopyToClipboard<string>(1800);
  const copyBatchLine: typeof copy = (...args) => verifyCopy ? verifyCopy(() => copy(...args)) : copy(...args);
  const block = useListBlock(rows.length, JSON.stringify([rows[0]?.rfc, rows.length]));
  const totalActosPagadosCents =
    rows.length > 0
      ? rows.reduce((acc, r) => acc + getRowActosPagadosCents(r), 0)
      : toCents(totals.actosPagados16);

  return (
    <>
      <span className="visually-hidden" role="status" aria-live="polite">
        {copiedKey ? 'Línea batch DIOT copiada al portapapeles' : ''}
      </span>
      <ListBlocks block={block} label="Proveedores DIOT" />
      <TableShell
        caption="Padrón de terceros para la declaración DIOT del SAT"
        stickyHeader
        isEmpty={rows.length === 0}
        emptyState={
          <EmptyState
            icon={<FileSpreadsheet className="w-6 h-6" aria-hidden="true" />}
            tone="blue"
            title={`Sin operaciones DIOT en ${mesName} ${ejercicio}`}
            description="No se registraron operaciones pagadas y contabilizadas con proveedores en este periodo."
          />
        }
        className="max-h-[440px] overflow-y-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
      >
        <thead className="sticky top-0 z-10">
          <tr className="bg-slate-50 border-b border-slate-300 text-[11px] font-bold uppercase tracking-wider text-slate-600">
            <th scope="col" className="py-2.5 px-2.5 whitespace-nowrap">Tercero / Operación</th>
            <th scope="col" className="py-2.5 px-2.5 whitespace-nowrap">RFC Proveedor</th>
            <th scope="col" className="py-2.5 px-2.5">Nombre / Razón Social</th>
            <th scope="col" className="py-2.5 px-2.5 text-right whitespace-nowrap">Actos Pagados</th>
            <th scope="col" className="py-2.5 px-2.5 text-right whitespace-nowrap">IVA Acred.</th>
            <th scope="col" className="py-2.5 px-2.5 text-right whitespace-nowrap">IVA Ret.</th>
            <th scope="col" className="py-2.5 px-2.5 text-right whitespace-nowrap">ISR Ret.</th>
            <th scope="col" className="py-2.5 px-2.5">Línea Batch SAT (.txt)</th>
          </tr>
        </thead>
        <DiotSupplierRows rows={rows.slice(block.start, block.end)} onClassifySupplier={onClassifySupplier} copyBatchLine={copyBatchLine} copiedKey={copiedKey} />
        {rows.length > 0 && (
          <tfoot className="sticky bottom-0 z-10 bg-slate-100 [&_td]:bg-slate-100">
            <tr className="border-t-2 border-slate-300 font-mono text-xs font-bold text-slate-900">
              <td colSpan={3} className="py-2.5 px-2.5 font-sans text-right uppercase tracking-wider text-slate-700">
                Totales DIOT ({rows.length} proveedores):
              </td>
              <td className="py-2.5 px-2.5 text-right whitespace-nowrap tabular-nums">
                {formatCurrency(fromCents(totalActosPagadosCents))}
              </td>
              <td className="py-2.5 px-2.5 text-right text-emerald-800 whitespace-nowrap tabular-nums">
                {formatCurrency(totals.ivaAcreditable16)}
              </td>
              <td className={`py-2.5 px-2.5 text-right whitespace-nowrap tabular-nums ${totals.ivaRetenido > 0 ? 'text-red-700' : 'text-slate-600'}`}>
                {formatCurrency(totals.ivaRetenido)}
              </td>
              <td className={`py-2.5 px-2.5 text-right whitespace-nowrap tabular-nums ${totals.isrRetenido > 0 ? 'text-red-700' : 'text-slate-600'}`}>
                {formatCurrency(totals.isrRetenido)}
              </td>
              <td />
            </tr>
          </tfoot>
        )}
      </TableShell>
    </>
  );
}
