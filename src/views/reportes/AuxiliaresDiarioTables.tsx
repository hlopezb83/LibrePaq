import { useMemo, useRef } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { BookText, Check, Copy, FileSpreadsheet } from 'lucide-react';
import { Button, EmptyState, SectionCard, TableShell } from '../../components/ui';
import { useCopyToClipboard } from '../../hooks/useCopyToClipboard';
import { formatCurrency, formatShortDate } from '../../lib/formatters';
import type { Poliza } from '../../shared/types';
import type { AuxiliarAccountBlock } from './auxiliaresDiarioExport';

function UuidCopyCell({
  uuid,
  copiedUuid,
  onCopy
}: {
  uuid?: string | null;
  copiedUuid: string | null;
  onCopy: (uuid: string) => void;
}) {
  if (!uuid) return <span>—</span>;
  const isCopied = copiedUuid === uuid;
  return (
    <Button
      variant="secondary"
      size="sm"
      onClick={() => onCopy(uuid)}
      title={`Copiar UUID fiscal completo: ${uuid}`}
      aria-label={`Copiar UUID fiscal ${uuid}`}
      className="py-0.5! px-1.5! gap-1! rounded-md! text-[11px]! font-mono font-normal! bg-slate-100! hover:bg-blue-50! text-slate-700! hover:text-blue-800! border-slate-200! hover:border-blue-300! shadow-none!"
    >
      {isCopied ? (
        <>
          <Check className="w-3 h-3 text-emerald-700 shrink-0" aria-hidden="true" />
          <span className="text-emerald-800 font-semibold">Copiado</span>
        </>
      ) : (
        <>
          <span>{uuid.slice(0, 8)}…</span>
          <Copy className="w-2.5 h-2.5 text-slate-600 shrink-0" aria-hidden="true" />
        </>
      )}
    </Button>
  );
}

interface DiarioRow {
  id: string;
  fecha: string;
  tipo: Poliza['tipo'];
  folio: number;
  accountId: string;
  accountCode: string;
  accountName: string;
  concepto: string;
  cfdiUuid?: string | null;
  cargo: number;
  abono: number;
}

export function DiarioGeneralTable({
  polizas,
  diarioTotals,
  onSelectAccount
}: {
  polizas: Poliza[];
  diarioTotals: { cargos: number; abonos: number };
  onSelectAccount: (accountId: string) => void;
}) {
  const { copiedKey: copiedUuid, copy } = useCopyToClipboard<string>(1800);
  const parentRef = useRef<HTMLDivElement>(null);

  const diarioRows = useMemo<DiarioRow[]>(
    () =>
      polizas.flatMap((p) =>
        p.movements.map((m) => ({
          id: m.id,
          fecha: p.fecha,
          tipo: p.tipo,
          folio: p.folio,
          accountId: m.accountId,
          accountCode: m.accountCode,
          accountName: m.accountName,
          concepto: m.concepto || p.concepto,
          cfdiUuid: m.cfdiUuid || p.cfdiUuid,
          cargo: m.cargo,
          abono: m.abono
        }))
      ),
    [polizas]
  );

  const shouldVirtualize = diarioRows.length > 50;
  const rowVirtualizer = useVirtualizer({
    count: shouldVirtualize ? diarioRows.length : 0,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 36,
    overscan: 10
  });

  const virtualItems = shouldVirtualize ? rowVirtualizer.getVirtualItems() : [];
  const paddingTop = virtualItems.length > 0 ? (virtualItems[0]?.start ?? 0) : 0;
  const paddingBottom =
    virtualItems.length > 0
      ? rowVirtualizer.getTotalSize() - (virtualItems[virtualItems.length - 1]?.end ?? 0)
      : 0;

  const renderRow = (row: DiarioRow, virtualIndex?: number) => (
    <tr
      key={row.id}
      ref={virtualIndex !== undefined ? rowVirtualizer.measureElement : undefined}
      data-index={virtualIndex}
      className="hover:bg-blue-50/30"
    >
      <td className="py-2 px-2.5 font-mono tabular-nums whitespace-nowrap">{formatShortDate(row.fecha)}</td>
      <td className="py-2 px-2.5 font-mono tabular-nums font-bold text-blue-900 whitespace-nowrap">{row.tipo} #{row.folio}</td>
      <td className="py-2 px-2.5 font-mono whitespace-nowrap">
        <button type="button" onClick={() => onSelectAccount(row.accountId)} className="text-blue-800 hover:underline font-bold cursor-pointer">
          {row.accountCode}
        </button>
      </td>
      <td className="py-2 px-2.5 text-slate-800 max-w-[180px] truncate" title={row.accountName}>{row.accountName}</td>
      <td className="py-2 px-2.5 text-slate-600 max-w-[240px] truncate" title={row.concepto}>{row.concepto}</td>
      <td className="py-2 px-2.5 font-mono text-[11px] text-slate-600 whitespace-nowrap">
        <UuidCopyCell
          uuid={row.cfdiUuid}
          copiedUuid={copiedUuid}
          onCopy={(u) => void copy(u, u)}
        />
      </td>
      <td className="py-2 px-2.5 text-right font-mono tabular-nums whitespace-nowrap">{row.cargo > 0 ? formatCurrency(row.cargo) : '—'}</td>
      <td className="py-2 pl-2.5 pr-5 text-right font-mono tabular-nums whitespace-nowrap">{row.abono > 0 ? formatCurrency(row.abono) : '—'}</td>
    </tr>
  );

  return (
    <SectionCard as="div" className="p-0! overflow-x-clip">
      <span className="visually-hidden" aria-live="polite">
        {copiedUuid ? `UUID ${copiedUuid} copiado al portapapeles` : ''}
      </span>
      <TableShell
        scrollContainerRef={parentRef}
        caption="Diario General de pólizas contables"
        stickyHeader
        maxHeightClassName="max-h-[min(560px,65dvh)]"
        className="[scrollbar-gutter:stable]"
        tableClassName="text-xs"
      >
        <thead className="sticky top-0 z-20">
          <tr className="bg-slate-50 border-b border-slate-300 text-[11px] font-bold uppercase text-slate-600">
            <th scope="col" className="py-2.5 px-2.5 whitespace-nowrap">Fecha</th>
            <th scope="col" className="py-2.5 px-2.5 whitespace-nowrap">Póliza</th>
            <th scope="col" className="py-2.5 px-2.5 whitespace-nowrap">Cuenta</th>
            <th scope="col" className="py-2.5 px-2.5 whitespace-nowrap">Nombre</th>
            <th scope="col" className="py-2.5 px-2.5">Concepto</th>
            <th scope="col" className="py-2.5 px-2.5 whitespace-nowrap">UUID CFDI</th>
            <th scope="col" className="py-2.5 px-2.5 text-right whitespace-nowrap">Cargo</th>
            <th scope="col" className="py-2.5 pl-2.5 pr-5 text-right whitespace-nowrap">Abono</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200">
          {diarioRows.length === 0 ? (
            <tr>
              <td colSpan={8} className="py-6 px-4">
                <EmptyState
                  icon={<BookText className="w-5 h-5" aria-hidden="true" />}
                  tone="slate"
                  title="Sin pólizas en el rango"
                  description="Sin pólizas registradas en el rango de periodos o fechas seleccionado."
                />
              </td>
            </tr>
          ) : shouldVirtualize ? (
            <>
              {paddingTop > 0 && (
                <tr aria-hidden="true" data-spacer="true">
                  <td data-spacer="true" colSpan={8} style={{ height: `${paddingTop}px` }} />
                </tr>
              )}
              {virtualItems.map((virtualRow) => {
                const row = diarioRows[virtualRow.index];
                return row ? renderRow(row, virtualRow.index) : null;
              })}
              {paddingBottom > 0 && (
                <tr aria-hidden="true" data-spacer="true">
                  <td data-spacer="true" colSpan={8} style={{ height: `${paddingBottom}px` }} />
                </tr>
              )}
            </>
          ) : (
            diarioRows.map((row) => renderRow(row))
          )}
        </tbody>
        <tfoot className="sticky bottom-0 z-10 bg-[#0A1120] text-white font-mono font-bold tabular-nums shadow-2xl">
          <tr className="bg-[#0A1120] border-t-2 border-blue-500">
            <td colSpan={6} className="py-2.5 px-2.5 text-right uppercase whitespace-nowrap">Sumas Iguales ({polizas.length} pólizas):</td>
            <td className="py-2.5 px-2.5 text-right text-cyan-300 whitespace-nowrap">{formatCurrency(diarioTotals.cargos)}</td>
            <td className="py-2.5 pl-2.5 pr-5 text-right text-cyan-300 whitespace-nowrap">{formatCurrency(diarioTotals.abonos)}</td>
          </tr>
        </tfoot>
      </TableShell>
    </SectionCard>
  );
}

export function AuxiliaresAccountBlocks({
  auxiliarBlocks,
  onSelectAccount
}: {
  auxiliarBlocks: AuxiliarAccountBlock[];
  onSelectAccount: (accountId: string) => void;
}) {
  const { copiedKey: copiedUuid, copy } = useCopyToClipboard<string>(1800);

  return (
    <div className="space-y-4">
      <span className="visually-hidden" aria-live="polite">
        {copiedUuid ? `UUID ${copiedUuid} copiado al portapapeles` : ''}
      </span>
      {auxiliarBlocks.length === 0 ? (
        <EmptyState
          variant="card"
          tone="slate"
          icon={<FileSpreadsheet className="w-5 h-5" aria-hidden="true" />}
          title="Sin cuentas con movimiento"
          description="No se encontraron cuentas con saldo o movimiento en el rango seleccionado."
        />
      ) : (
        auxiliarBlocks.map((b) => (
          <SectionCard key={b.account.id} as="div" className="p-0! overflow-x-clip">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
              <button type="button" onClick={() => onSelectAccount(b.account.id)} className="font-bold text-blue-900 hover:underline cursor-pointer">
                <span className="font-mono mr-1.5">{b.account.code}</span>{b.account.name}
              </button>
              <div className="font-mono tabular-nums flex flex-wrap gap-3 text-[11px]">
                <span>Inicial: <strong>{formatCurrency(b.initialBalance)}</strong></span>
                <span>Cargos: <strong>{formatCurrency(b.totalCharges)}</strong></span>
                <span>Abonos: <strong>{formatCurrency(b.totalCredits)}</strong></span>
                <span className="text-blue-900">Final: <strong>{formatCurrency(b.finalBalance)}</strong></span>
              </div>
            </div>
            {b.entries.length === 0 ? (
              <p className="px-4 py-2.5 text-xs text-slate-600 italic">
                Sin movimientos registrados en el rango; saldo inicial conservado.
              </p>
            ) : (
              <TableShell
                caption={`Movimientos auxiliares de ${b.account.code} ${b.account.name}`}
                stickyHeader
                className="[scrollbar-gutter:stable]"
                tableClassName="text-xs"
              >
                <thead className="bg-slate-50">
                  <tr className="border-b border-slate-200 text-[11px] font-bold uppercase text-slate-600">
                    <th scope="col" className="py-1.5 px-2.5">Fecha</th>
                    <th scope="col" className="py-1.5 px-2.5">Póliza</th>
                    <th scope="col" className="py-1.5 px-2.5">Referencia</th>
                    <th scope="col" className="py-1.5 px-2.5">Concepto</th>
                    <th scope="col" className="py-1.5 px-2.5">UUID CFDI</th>
                    <th scope="col" className="py-1.5 px-2.5 text-right">Cargo</th>
                    <th scope="col" className="py-1.5 px-2.5 text-right">Abono</th>
                    <th scope="col" className="py-1.5 pl-2.5 pr-4 text-right">Saldo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {b.entries.map((e) => (
                    <tr key={e.movementId} className="hover:bg-blue-50/30">
                      <td className="py-1.5 px-2.5 font-mono tabular-nums whitespace-nowrap">{formatShortDate(e.fecha)}</td>
                      <td className="py-1.5 px-2.5 font-mono tabular-nums font-semibold text-blue-900 whitespace-nowrap">{e.tipoPoliza} #{e.folioPoliza}</td>
                      <td className="py-1.5 px-2.5 font-mono text-slate-600 whitespace-nowrap">{e.referencia}</td>
                      <td className="py-1.5 px-2.5 text-slate-700">{e.concepto}</td>
                      <td className="py-1.5 px-2.5 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                        <UuidCopyCell
                          uuid={e.cfdiUuid}
                          copiedUuid={copiedUuid}
                          onCopy={(u) => void copy(u, u)}
                        />
                      </td>
                      <td className="py-1.5 px-2.5 text-right font-mono tabular-nums whitespace-nowrap">{e.cargo > 0 ? formatCurrency(e.cargo) : '—'}</td>
                      <td className="py-1.5 px-2.5 text-right font-mono tabular-nums whitespace-nowrap">{e.abono > 0 ? formatCurrency(e.abono) : '—'}</td>
                      <td className="py-1.5 pl-2.5 pr-4 text-right font-mono tabular-nums font-bold whitespace-nowrap">{formatCurrency(e.runningBalance)}</td>
                    </tr>
                  ))}
                </tbody>
              </TableShell>
            )}
          </SectionCard>
        ))
      )}
    </div>
  );
}
