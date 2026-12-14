import { ArrowRightLeft } from 'lucide-react';
import { AlertBanner, Button, Checkbox, EmptyState, SectionCard, TableShell } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import type { useFlujosCapital } from './FlujosCapitalTab';

type Estado = ReturnType<typeof useFlujosCapital>;

type Props = {
  estado: Estado;
};

export function ComparativoInteranual({
  estado
}: Props) {
  const {
    ejercicio, isLoadingPrevReports, onSelectAccount, activeSubTab, hideZeroRows,
    setHideZeroRows, data, comparativeRows, prevYearHeader
  } = estado;
  return (
    <div id="nif-subpanel-COMPARATIVO" role="tabpanel" aria-labelledby="nif-subtab-COMPARATIVO" hidden={activeSubTab !== 'COMPARATIVO'}>
      <SectionCard as="div" className="p-4! sm:p-6!" bodyClassName="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ArrowRightLeft className="w-5 h-5 text-blue-700" aria-hidden="true" />
            <h3 className="text-sm font-bold text-slate-900 uppercase">
              Comparativo Interanual: Ejercicio <span className="font-mono tabular-nums">{ejercicio}</span> vs. <span className="font-mono tabular-nums">{prevYearHeader}</span>
            </h3>
          </div>
          <Checkbox
            id="comparative-hide-zero"
            checked={hideZeroRows}
            onChange={setHideZeroRows}
            containerClassName="items-center! no-print"
            label={<span className="font-medium">Ocultar cuentas sin saldo</span>}
          />
        </div>

        {isLoadingPrevReports ? (
          <AlertBanner tone="blue">
            Consultando saldos comparativos del <span className="font-mono tabular-nums">{prevYearHeader}</span>...
          </AlertBanner>
        ) : !data.hasPreviousComparative ? (
          <AlertBanner tone="warning">
            No existen saldos previos registrados para el <span className="font-mono tabular-nums">{prevYearHeader}</span>; la columna comparativa se muestra en <span className="font-mono tabular-nums">$0.00</span>.
          </AlertBanner>
        ) : null}

        {comparativeRows.length === 0 ? (
          <EmptyState
            variant="dashed"
            tone="slate"
            icon={<ArrowRightLeft className="w-5 h-5" aria-hidden="true" />}
            title="Sin saldos en el comparativo"
            description="No hay cuentas con saldo distinto de cero en este comparativo interanual."
            actions={
              hideZeroRows ? (
                <Button variant="primary" size="sm" className="no-print" onClick={() => setHideZeroRows(false)}>
                  Mostrar cuentas sin saldo
                </Button>
              ) : undefined
            }
          />
        ) : (
          <TableShell
            caption="Comparativo Interanual de Balanza"
            stickyHeader
            maxHeightClassName="max-h-[540px]"
            className="max-w-full rounded-xl border border-slate-200"
            tableClassName="text-xs"
          >
            <thead className="sticky top-0 bg-slate-100 text-slate-800 border-b border-slate-200 z-10">
              <tr>
                <th scope="col" className="text-left px-3 py-2.5 font-bold">Código</th>
                <th scope="col" className="text-left px-3 py-2.5 font-bold">Cuenta Contable</th>
                <th scope="col" className="text-right px-3 py-2.5 font-bold whitespace-nowrap">Ejercicio <span className="font-mono tabular-nums">{ejercicio}</span></th>
                <th scope="col" className="text-right px-3 py-2.5 font-bold whitespace-nowrap font-mono tabular-nums">{prevYearHeader}</th>
                <th scope="col" className="text-right px-3 py-2.5 font-bold whitespace-nowrap">Variación $</th>
                <th scope="col" className="text-right px-3 py-2.5 font-bold whitespace-nowrap">Variación %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {comparativeRows.map((row) => (
                <tr key={row.code} className={row.level <= 2 ? 'bg-slate-50/90 font-bold text-slate-900' : 'text-slate-700 hover:bg-blue-50/30'}>
                  <th scope="row" className="text-left px-3 py-2 font-mono tabular-nums text-blue-800 whitespace-nowrap">
                    {onSelectAccount ? (
                      <button type="button" onClick={() => onSelectAccount(row.accountId)} aria-label={`Ver auxiliar de la cuenta ${row.code} ${row.name}`} title={`Ver auxiliar contable de ${row.code}`} className="underline decoration-dotted cursor-pointer">
                        {row.code}
                      </button>
                    ) : row.code}
                  </th>
                  <td className="px-3 py-2">{row.name}</td>
                  <td className="text-right px-3 py-2 font-mono tabular-nums whitespace-nowrap">{formatCurrency(row.currentBalance)}</td>
                  <td className="text-right px-3 py-2 font-mono tabular-nums whitespace-nowrap text-slate-700">{formatCurrency(row.previousBalance)}</td>
                  <td className={`text-right px-3 py-2 font-mono tabular-nums whitespace-nowrap ${row.varianceAmount < 0 ? 'text-red-700' : 'text-emerald-800'}`}>
                    {formatCurrency(row.varianceAmount)}
                  </td>
                  <td className="text-right px-3 py-2 font-mono tabular-nums whitespace-nowrap text-slate-700">
                    {row.variancePct === null ? <span title="Sin saldo en el ejercicio anterior para calcular variación porcentual">N/A</span> : `${row.variancePct > 0 ? '+' : ''}${row.variancePct.toFixed(2)}%`}
                  </td>
                </tr>
              ))}
            </tbody>
          </TableShell>
        )}
      </SectionCard>
    </div>
  );
}
