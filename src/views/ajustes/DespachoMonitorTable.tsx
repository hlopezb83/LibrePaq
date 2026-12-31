import { CheckCircle2, Landmark } from 'lucide-react';
import { StatusBadge, TableShell } from '../../components/ui';
import { CopyableChip } from '../../components/ui/CopyableChip';
import { formatCurrency } from '../../lib/formatters';
import { AccionesDespacho, PeriodoDespacho, retencionesDia17, type DespachoMonitorProps } from './IndicadoresDespacho';
import { c150, c42 } from '../../components/ui/cls';

export function DespachoMonitorTable({
  rows,
  activeCompanyId,
  onSelectCompany,
  onDrillDown,
  renderOverallPill,
  renderFielBadge
}: DespachoMonitorProps) {
  return (
    <TableShell
      caption="Estado fiscal y contable por RFC del despacho"
      stickyHeader
      className="hidden md:block [scrollbar-gutter:stable]"
      tableClassName="text-xs"
    >
      <thead className="bg-slate-100/80 border-b border-slate-200 text-slate-700 font-bold uppercase tracking-wider text-[11px]">
        <tr>
          <th scope="col" className="py-2.5 px-2">Empresa / RFC</th>
          <th scope="col" className="py-2.5 px-1.5">Periodo</th>
          <th scope="col" className="py-2.5 px-1.5 text-center">CFDIs</th>
          <th scope="col" className="py-2.5 px-1.5 text-center">Bancos</th>
          <th scope="col" className="py-2.5 px-1.5">Día 17 / DIOT</th>
          <th scope="col" className="py-2.5 px-1.5">e.firma SAT</th>
          <th scope="col" className="py-2.5 px-1.5 text-center">Semáforo</th>
          <th scope="col" className="py-2.5 pl-1.5 pr-3 text-right">Acciones</th>
        </tr>
      </thead>
      <tbody className={c42}>
        {rows.map((row) => {
          const isActive = row.companyId === activeCompanyId;
          const retenciones = retencionesDia17(row);
          const desglose = row.dia17Ready
            ? `ISR ${formatCurrency(row.isrNetoAPagar)} · IVA ${formatCurrency(row.ivaNetoAPagar)}` +
              (retenciones > 0 ? ` · Ret ${formatCurrency(retenciones)}` : '')
            : '';
          return (
            <tr
              key={row.companyId}
              tabIndex={0}
              aria-label={`${row.companyName}, RFC ${row.rfc}, periodo P${String(row.periodo).padStart(2, '0')}/${row.ejercicio}`}
              onClick={() => { if (!isActive) onSelectCompany(row.companyId, row.companyName, row.rfc); }}
              onKeyDown={(e) => {
                if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault();
                  if (!isActive) onSelectCompany(row.companyId, row.companyName, row.rfc);
                }
              }}
              className={`erp-virtual-row transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-blue-700 ${isActive ? 'bg-blue-50/70' : 'hover:bg-slate-50 cursor-pointer'}`}
            >
              <th scope="row" className="py-2 px-2 text-left font-normal">
                <div className="font-bold text-slate-900 flex items-center gap-1 min-w-0">
                  <span className="truncate max-w-[120px] xl:max-w-[140px] 2xl:max-w-[180px]" title={row.companyName}>{row.companyName}</span>
                  {isActive && (
                    <StatusBadge tone="blue" shape="tag">
                      Activa
                    </StatusBadge>
                  )}
                </div>
                <div className="mt-0.5" onClick={(e) => e.stopPropagation()}>
                  <CopyableChip value={row.rfc} ariaLabel={`Copiar RFC ${row.rfc}`} />
                </div>
              </th>
              <td className="py-2 px-1.5 whitespace-nowrap">
                <div className="flex flex-wrap items-center gap-1 font-mono tabular-nums">
                  <PeriodoDespacho row={row} />
                </div>
              </td>
              <td className="py-2 px-1.5 text-center font-mono tabular-nums">
                <div className="inline-flex flex-col items-center gap-1">
                  <StatusBadge tone={row.pendingCfdisCount === 0 && (row.monthCfdisCount ?? 1) > 0 ? 'emerald' : row.pendingCfdisCount > 0 ? 'amber' : 'slate'}>
                    {row.pendingCfdisCount} pend.
                  </StatusBadge>
                  {row.monthCfdisCount !== undefined && (
                    <span className={`text-[11px] ${row.monthCfdisCount === 0 ? 'text-amber-800 font-semibold' : 'text-slate-600'}`}>
                      Mes: {row.monthCfdisCount}
                    </span>
                  )}
                  {(row.efosAlertsCount ?? 0) > 0 && (
                    <StatusBadge tone="red" shape="tag">
                      69-B: {row.efosAlertsCount}
                    </StatusBadge>
                  )}
                </div>
              </td>
              <td className="py-2 px-1.5 text-center font-mono tabular-nums">
                <StatusBadge
                  tone={row.pendingBankLinesCount === 0 ? 'emerald' : 'amber'}
                  icon={<Landmark className="w-3 h-3" aria-hidden="true" />}
                >
                  {row.pendingBankLinesCount}
                </StatusBadge>
              </td>
              <td className="py-2 px-1.5 whitespace-nowrap font-mono tabular-nums">
                {row.dia17Ready ? (
                  <div className="space-y-0.5">
                    <span className="inline-flex items-center gap-1 text-emerald-800 font-semibold font-sans">
                      <CheckCircle2 className={c150} aria-hidden="true" />
                      Listo
                    </span>
                    <div
                      className="text-slate-600 text-[11px] truncate max-w-[130px] xl:max-w-[165px]"
                      title={desglose}
                    >
                      {desglose}
                    </div>
                  </div>
                ) : (
                  <span className="text-amber-800 font-medium font-sans">
                    {row.hasSavedTaxParams ? 'Sin cálculo del periodo' : 'Faltan parámetros'}
                  </span>
                )}
              </td>
              <td className="py-2 px-1.5 whitespace-nowrap">{renderFielBadge(row.fielStatus, row.fielDaysRemaining)}</td>
              <td className="py-2 px-1.5 text-center whitespace-nowrap">{renderOverallPill(row.overallTrafficLight)}</td>
              <td className="py-2 pl-1.5 pr-3 text-right">
                <div className="inline-flex flex-wrap items-center justify-end gap-1 max-w-[148px] 2xl:max-w-none" onClick={(e) => e.stopPropagation()}>
                  <AccionesDespacho row={row} isActive={isActive} onDrillDown={onDrillDown} onSelectCompany={onSelectCompany} />
                </div>
              </td>
            </tr>
          );
        })}
      </tbody>
    </TableShell>
  );
}
