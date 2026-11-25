import type { RefObject } from 'react';
import { ExternalLink, FileCode2, SearchX } from 'lucide-react';
import { formatCurrency, formatShortDate } from '../../lib/formatters';
import { fromCents, sumCents } from '../../shared/accounting-engine';
import type { AccountLedgerEntry, AccountLedgerResponse } from '../../shared/types';
import { ClearFiltersButton, SectionCard, TableShell } from '../ui';

interface AccountLedgerTableProps {
  data: AccountLedgerResponse;
  mesNombre: string;
  filteredEntries: AccountLedgerEntry[];
  ledgerSearch: string;
  scrollParentRef?: RefObject<HTMLDivElement | null>;
  onClearSearch?: () => void;
  onGoToPoliza: (entry: Pick<AccountLedgerEntry, 'tipoPoliza' | 'folioPoliza' | 'periodo'>) => void;
}

function LedgerEntryRow({
  entry,
  onGoToPoliza
}: {
  entry: AccountLedgerEntry;
  onGoToPoliza: (entry: Pick<AccountLedgerEntry, 'tipoPoliza' | 'folioPoliza' | 'periodo'>) => void;
}) {
  return (
    <tr className="hover:bg-blue-50/40">
      <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">
        {formatShortDate(entry.fecha)}
      </td>
      <td className="py-2.5 px-3 whitespace-nowrap">
        <button
          type="button"
          onClick={() => onGoToPoliza(entry)}
          title={`Abrir póliza ${entry.tipoPoliza} #${entry.folioPoliza} en Pólizas Contables`}
          className="inline-flex items-center gap-1 font-mono tabular-nums font-bold text-blue-700 hover:text-blue-900 hover:underline cursor-pointer group"
        >
          <span>
            {entry.tipoPoliza} #{entry.folioPoliza}
          </span>
          <ExternalLink
            className="w-3 h-3 opacity-60 group-hover:opacity-100 text-blue-700"
            aria-hidden="true"
          />
        </button>
      </td>
      <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">{entry.referencia}</td>
      <td className="py-2.5 px-3 text-slate-800">
        <div>{entry.concepto}</div>
        {entry.cfdiUuid && (
          <div
            title={`UUID completo: ${entry.cfdiUuid}`}
            className="inline-flex items-center gap-1 text-[10px] font-mono text-slate-600"
          >
            <FileCode2 className="w-3 h-3 text-blue-700" aria-hidden="true" />
            <span>Folio Fiscal (UUID): {entry.cfdiUuid.slice(0, 14)}...</span>
          </div>
        )}
      </td>
      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900 font-medium whitespace-nowrap">
        {entry.cargo > 0 ? formatCurrency(entry.cargo) : '—'}
      </td>
      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900 font-medium whitespace-nowrap">
        {entry.abono > 0 ? formatCurrency(entry.abono) : '—'}
      </td>
      <td
        className={`py-2.5 px-3 text-right font-mono tabular-nums font-bold bg-slate-50/60 whitespace-nowrap ${
          entry.runningBalance < 0 ? 'text-red-700' : 'text-slate-900'
        }`}
      >
        {formatCurrency(entry.runningBalance)}
      </td>
    </tr>
  );
}

export function AccountLedgerTable({
  data,
  mesNombre,
  filteredEntries,
  ledgerSearch,
  onClearSearch,
  onGoToPoliza
}: AccountLedgerTableProps) {
  const isFiltered = Boolean(ledgerSearch.trim());
  const filteredCharges = isFiltered ? fromCents(sumCents(filteredEntries.map((e) => e.cargo))) : 0;
  const filteredCredits = isFiltered ? fromCents(sumCents(filteredEntries.map((e) => e.abono))) : 0;

  return (
    <SectionCard as="div" className="p-0! rounded-xl! overflow-hidden">
      <TableShell
        stickyHeader
        maxHeightClassName="max-h-[60vh]"
        caption={`Movimientos auxiliares de la cuenta ${data.account.code} ${data.account.name} en ${mesNombre} ${data.ejercicio}`}
        isEmpty={filteredEntries.length === 0}
        emptyIcon={<SearchX className="w-5 h-5" aria-hidden="true" />}
        emptyTitle={
          isFiltered
            ? 'No se encontraron movimientos con el filtro especificado'
            : 'Sin movimientos registrados en este periodo contable'
        }
        emptyDescription={
          isFiltered
            ? `No hay conceptos, referencias ni Folios Fiscales (UUID) que coincidan con "${ledgerSearch}".`
            : `Saldo inicial acumulado al inicio de ${mesNombre} ${data.ejercicio}: ${formatCurrency(data.initialBalance)}.`
        }
        emptyActions={
          isFiltered && onClearSearch ? (
            <ClearFiltersButton onClick={onClearSearch} label="Limpiar búsqueda" />
          ) : undefined
        }
      >
        <thead>
          <tr className="bg-slate-50 border-b border-slate-300 text-[11px] font-bold uppercase tracking-wider text-slate-600">
            <th scope="col" className="py-2.5 px-3 whitespace-nowrap">Fecha</th>
            <th scope="col" className="py-2.5 px-3 whitespace-nowrap">Póliza</th>
            <th scope="col" className="py-2.5 px-3 whitespace-nowrap">Referencia</th>
            <th scope="col" className="py-2.5 px-3 min-w-[200px]">Concepto / Folio Fiscal (UUID)</th>
            <th scope="col" className="py-2.5 px-3 text-right whitespace-nowrap">Cargo (Debe)</th>
            <th scope="col" className="py-2.5 px-3 text-right whitespace-nowrap">Abono (Haber)</th>
            <th scope="col" className="py-2.5 px-3 text-right whitespace-nowrap">Saldo Progresivo</th>
          </tr>
        </thead>

        <tbody className="divide-y divide-slate-200 text-xs print:hidden">
          <tr className="bg-slate-100/80 font-semibold text-slate-800">
            <td colSpan={6} className="py-2.5 px-3">
              Saldo Inicial Acumulado al inicio de {mesNombre} {data.ejercicio}
            </td>
            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap">
              {formatCurrency(data.initialBalance)}
            </td>
          </tr>
          {filteredEntries.map((entry) => (
            <LedgerEntryRow
              key={entry.movementId}
              entry={entry}
              onGoToPoliza={onGoToPoliza}
            />
          ))}
        </tbody>

        <tbody className="hidden print:table-row-group divide-y divide-slate-200 text-xs">
          <tr className="bg-slate-100/80 font-semibold text-slate-800">
            <td colSpan={6} className="py-2.5 px-3">
              Saldo Inicial Acumulado al inicio de {mesNombre} {data.ejercicio}
            </td>
            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-slate-900">
              {formatCurrency(data.initialBalance)}
            </td>
          </tr>
          {filteredEntries.map((entry) => (
            <LedgerEntryRow
              key={`print_${entry.movementId}`}
              entry={entry}
              onGoToPoliza={onGoToPoliza}
            />
          ))}
        </tbody>

        <tfoot>
          {isFiltered && (
            <tr className="bg-blue-50/90 border-t border-blue-200 text-blue-950 font-mono text-xs font-bold">
              <td colSpan={4} className="py-2 px-3 text-right">
                Subtotal filtrado ({filteredEntries.length} movimiento{filteredEntries.length === 1 ? '' : 's'}):
              </td>
              <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                {formatCurrency(filteredCharges)}
              </td>
              <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                {formatCurrency(filteredCredits)}
              </td>
              <td className="py-2 px-3 text-right text-[11px] text-blue-800">—</td>
            </tr>
          )}
          <tr className="bg-[#0A1120] text-white font-mono text-xs font-bold">
            <td colSpan={4} className="py-2.5 px-3 text-right uppercase tracking-wider">
              Sumas del Periodo y Saldo Final:
            </td>
            <td className="py-2.5 px-3 text-right text-slate-100 tabular-nums whitespace-nowrap">
              {formatCurrency(data.totalCharges)}
            </td>
            <td className="py-2.5 px-3 text-right text-slate-100 tabular-nums whitespace-nowrap">
              {formatCurrency(data.totalCredits)}
            </td>
            <td className="py-2.5 px-3 text-right text-blue-200 tabular-nums whitespace-nowrap">
              {formatCurrency(data.finalBalance)}
            </td>
          </tr>
        </tfoot>
      </TableShell>
    </SectionCard>
  );
}
