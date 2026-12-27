import { ListBlocks, useListBlock } from '../../components/ListBlocks';
import { FileSpreadsheet } from 'lucide-react';
import { EmptyState, SectionCard, TableShell } from '../../components/ui';
import { useCopyToClipboard } from '../../hooks/useCopyToClipboard';
import { formatCurrency, formatShortDate } from '../../lib/formatters';
import type { AuxiliarAccountBlock } from './auxiliaresDiarioExport';
import { UuidCopyCell } from './UuidCopyCell';
import { c12 } from '../../components/ui/cls';

export function AuxiliaresAccountBlocks({
  auxiliarBlocks,
  onSelectAccount
}: {
  auxiliarBlocks: AuxiliarAccountBlock[];
  onSelectAccount: (accountId: string) => void;
}) {
  const accounts = useListBlock(auxiliarBlocks.length, auxiliarBlocks[0]?.account.id ?? '', 10);
  return (
    <div className="space-y-4">
      <ListBlocks block={accounts} label="Cuentas de auxiliares" />
      {auxiliarBlocks.length === 0 ? (
        <EmptyState
          variant="card"
          tone="slate"
          icon={<FileSpreadsheet className="w-5 h-5" aria-hidden="true" />}
          title="Sin cuentas con movimiento"
          description="No se encontraron cuentas con saldo o movimiento en el rango seleccionado."
        />
      ) : (
        auxiliarBlocks.slice(accounts.start, accounts.end).map((b) => (
          <AccountEntries key={b.account.id} b={b} onSelectAccount={onSelectAccount} />
        ))
      )}
    </div>
  );
}

function AccountEntries({ b, onSelectAccount }: { b: AuxiliarAccountBlock; onSelectAccount: (id: string) => void }) {
  const block = useListBlock(b.entries.length, b.entries[0]?.movementId ?? '');
  const { copiedKey: copiedUuid, copy } = useCopyToClipboard<string>(1800);

  return (
    <>
      <span className="visually-hidden" aria-live="polite">
        {copiedUuid ? `UUID ${copiedUuid} copiado al portapapeles` : ''}
      </span>
      <SectionCard as="div" className="p-0! overflow-x-clip">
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
            <tbody className={c12}>
              {b.entries.slice(block.start, block.end).map((e) => (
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
        <ListBlocks block={block} label={`Movimientos de ${b.account.code}`} />
      </SectionCard>
    </>
  );
}
