import { KpiCard, TableShell } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import type { SuaAndIsnProvisionResult } from '../../shared/types/payroll-summary.types';

export interface NominaProvisionPreviewTableProps {
  provision: SuaAndIsnProvisionResult;
}

export function NominaProvisionPreviewTable({ provision }: NominaProvisionPreviewTableProps) {
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <KpiCard
          label={`ISN ${provision.stateName} (${provision.tasaIsnPct}%)`}
          value={formatCurrency(provision.isnEstatal)}
          className="p-3 sm:p-3.5"
        />
        <KpiCard
          label="Total SUA Patronal (IMSS + RCV + INFONAVIT)"
          value={formatCurrency(provision.totalSuaPatronal)}
          className="p-3 sm:p-3.5"
        />
        <KpiCard
          tone="blue"
          label="Provisión Total (Póliza DIARIO)"
          value={formatCurrency(provision.totalProvision)}
          valueClassName="text-blue-800"
          className="p-3 sm:p-3.5"
        />
      </div>

      <TableShell
        caption="Previsualización de póliza de diario de provisión SUA e ISN"
        className="max-w-full border border-slate-200 rounded-xl"
        tableClassName="text-xs"
      >
        <thead className="bg-slate-100 text-slate-700 font-semibold">
          <tr>
            <th scope="col" className="px-3 py-2">Cuenta</th>
            <th scope="col" className="px-3 py-2">Concepto</th>
            <th scope="col" className="px-3 py-2 text-right">Cargo</th>
            <th scope="col" className="px-3 py-2 text-right">Abono</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200">
          {provision.polizaMovements.map((m, idx) => (
            <tr
              key={`${m.accountId}-${idx}`}
              aria-label={`Partida ${m.accountCode} ${m.accountName}: cargo ${formatCurrency(m.cargo)}, abono ${formatCurrency(m.abono)}`}
            >
              <th scope="row" className="px-3 py-2 font-mono font-normal text-slate-800 whitespace-nowrap">
                {m.accountCode} · {m.accountName}
              </th>
              <td className="px-3 py-2 text-slate-600">{m.concepto}</td>
              <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                {m.cargo > 0 ? formatCurrency(m.cargo) : '—'}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                {m.abono > 0 ? formatCurrency(m.abono) : '—'}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot className="bg-slate-50 font-bold text-slate-900 border-t border-slate-300">
          <tr>
            <th scope="row" colSpan={2} className="px-3 py-2 font-bold">
              Totales Póliza (Debe = Haber)
            </th>
            <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
              {formatCurrency(provision.totalCargos)}
            </td>
            <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
              {formatCurrency(provision.totalAbonos)}
            </td>
          </tr>
        </tfoot>
      </TableShell>
    </div>
  );
}
