import { DatosPartida } from './DatosPartida';
import { useMemo } from 'react';
import { BookOpen } from 'lucide-react';
import { StatusBadge, TableShell } from '../../components/ui';
import { CopyableChip } from '../../components/ui/CopyableChip';
import { formatCurrency } from '../../lib/formatters';
import type { BusinessSegment, Poliza } from '../../shared/types';
import { c0, c146 } from '../../components/ui/cls';

interface PolizaCardMovementsTableProps {
  pol: Poliza;
  businessSegments?: BusinessSegment[];
  onOpenLedger: (accountId: string) => void;
}

export function PolizaCardMovementsTable({
  pol,
  businessSegments = [],
  onOpenLedger
}: PolizaCardMovementsTableProps) {
  const segmentsById = useMemo(
    () => new Map(businessSegments.map((s) => [s.id, s])),
    [businessSegments]
  );
  return (
    <>
      <div className="sm:hidden px-3 py-1.5 bg-slate-50/80 border-b border-slate-200 text-[11px] font-medium text-slate-600 flex items-center justify-between gap-2 no-print">
        <span className={c0}>
          {pol.movements.length} partida{pol.movements.length === 1 ? '' : 's'}
        </span>
      </div>
      <TableShell tableClassName="journal-rows journal-read" caption={`Partidas de la póliza ${pol.tipo} #${pol.folio}`}>
        <thead>
          <tr className="border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-600 bg-slate-50/90">
            <th scope="col" className="py-2 px-2.5 sm:px-3.5 w-32 sm:w-40 whitespace-nowrap">
              Cuenta (Mayor)
            </th>
            <th scope="col" className="py-2 px-2.5 sm:px-3.5 min-w-[140px] sm:w-52">
              Nombre de Cuenta
            </th>
            <th scope="col" className="py-2 px-2.5 sm:px-3.5 w-20 sm:w-28 whitespace-nowrap">
              Ref.
            </th>
            <th scope="col" className="py-2 px-2.5 sm:px-3.5 min-w-[150px] sm:min-w-[200px]">
              Concepto del Movimiento
            </th>
            <th scope="col" className="py-2 px-2.5 sm:px-3.5 w-28 sm:w-32 text-right whitespace-nowrap">
              Cargo (Debe)
            </th>
            <th scope="col" className="py-2 px-2.5 sm:px-3.5 w-28 sm:w-32 text-right whitespace-nowrap">
              Abono (Haber)
            </th>
          </tr>
        </thead>
        <tbody className={c146}>
          {pol.movements.map((mov, idx) => (
            <tr key={mov.id} className="hover:bg-blue-50/30 transition">
              <td className="py-2 px-2.5 sm:px-3.5">
                <button
                  type="button"
                  onClick={() => onOpenLedger(mov.accountId)}
                  title="Abrir Tarjeta Auxiliar / Libro Mayor de esta cuenta"
                  aria-label={`Abrir Libro Mayor de cuenta ${mov.accountCode}`}
                  className="group/acc inline-flex items-center gap-1.5 font-mono tabular-nums font-bold text-blue-800 hover:text-blue-950 transition cursor-pointer rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                >
                  <span className="px-1.5 py-0.5 rounded-md bg-blue-50 group-hover/acc:bg-blue-100/80 border border-blue-200/70 group-hover/acc:border-blue-300 text-blue-900 underline decoration-dotted underline-offset-2 inline-flex items-center gap-1 shadow-2xs whitespace-nowrap">
                    <BookOpen className="w-3 h-3 text-blue-600 group-hover/acc:text-blue-800 shrink-0" aria-hidden="true" />
                    <span>{mov.accountCode}</span>
                  </span>
                  <span className="hidden xl:inline text-[11px] text-slate-600 font-sans font-medium group-hover/acc:text-blue-700">
                    Mayor
                  </span>
                </button>
              </td>
              <td className="py-2 px-2.5 sm:px-3.5 font-medium text-slate-800">{mov.accountName}</td>
              <td className="py-2 px-2.5 sm:px-3.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                {mov.referencia && <span className="lg:hidden">Referencia </span>}{mov.referencia}
              </td>
              <td className="py-2 px-2.5 sm:px-3.5 text-slate-600">
                <div>{mov.concepto}</div>
                {(mov.cfdiUuid || mov.paymentMethodSat || mov.chequeNum || mov.accountDest || mov.businessSegmentId) && (
                  <DatosPartida number={idx + 1} label="Datos adicionales" className="flex-wrap items-center gap-1 mt-0.5">
                    {mov.cfdiUuid && (
                      <CopyableChip
                        value={mov.cfdiUuid}
                        label={`UUID: ${mov.cfdiUuid.slice(0, 12)}...`}
                        ariaLabel={`Copiar UUID CFDI ${mov.cfdiUuid}`}
                        title={`Copiar UUID CFDI vinculado: ${mov.cfdiUuid}`}
                      />
                    )}
                    {(mov.paymentMethodSat || mov.chequeNum || mov.accountDest) && (
                      <StatusBadge tone="blue" shape="tag">
                        {mov.chequeNum ? `Cheque ${mov.chequeNum}` : mov.paymentMethodSat ? `SAT ${mov.paymentMethodSat}` : 'Banco Anexo 24'}
                      </StatusBadge>
                    )}
                    {mov.businessSegmentId && (() => {
                      const seg = segmentsById.get(mov.businessSegmentId);
                      const label = seg ? `${seg.code} — ${seg.name}` : `Segmento (${mov.businessSegmentId.slice(0, 8)})`;
                      return <StatusBadge tone="amber" shape="tag">{label}</StatusBadge>;
                    })()}
                  </DatosPartida>
                )}
              </td>
              <td className="py-2 px-2.5 sm:px-3.5 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                {mov.cargo > 0 ? formatCurrency(mov.cargo) : '—'}
              </td>
              <td className="py-2 px-2.5 sm:px-3.5 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                {mov.abono > 0 ? formatCurrency(mov.abono) : '—'}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="bg-slate-50 border-t border-slate-200 font-mono tabular-nums text-xs font-bold">
            <td colSpan={4} className="py-2 px-2.5 sm:px-3.5 text-right text-slate-700">
              Sumas Iguales (Partida Doble):
            </td>
            <td className="py-2 px-2.5 sm:px-3.5 text-right text-slate-900 whitespace-nowrap">
              {formatCurrency(pol.totalCargos)}
            </td>
            <td className="py-2 px-2.5 sm:px-3.5 text-right text-slate-900 whitespace-nowrap">
              {formatCurrency(pol.totalAbonos)}
            </td>
          </tr>
        </tfoot>
      </TableShell>

      {/* Bloques de firmas contables para impresión y auditoría */}
      <div className="px-4 sm:px-6 py-3 bg-slate-50/60 border-t border-slate-200 hidden print:grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-6 text-center text-[11px] text-slate-600">
        <div className="pt-4 border-t border-slate-300">
          <strong className="text-slate-700 block">ELABORÓ</strong>
          <span>Auxiliar / Contador General</span>
        </div>
        <div className="pt-4 border-t border-slate-300">
          <strong className="text-slate-700 block">REVISÓ</strong>
          <span>Auditoría Fiscal / C.P.C.</span>
        </div>
        <div className="pt-4 border-t border-slate-300">
          <strong className="text-slate-700 block">AUTORIZÓ</strong>
          <span>Dirección / Representante Legal</span>
        </div>
      </div>
    </>
  );
}
