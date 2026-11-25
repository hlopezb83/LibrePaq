import { ArrowRight, CheckCircle2, FileCode2, KeyRound, Landmark, Lock, LockOpen } from 'lucide-react';
import { Button, StatusBadge, TableShell } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import type { DespachoClientHealthRow, FielTrafficLightStatus } from '../../lib/supabase/supabase-despacho-monitor';

export interface DespachoMonitorTableProps {
  rows: DespachoClientHealthRow[];
  activeCompanyId: string;
  onSelectCompany: (companyId: string, companyName: string, rfc: string) => void;
  onDrillDown: (row: DespachoClientHealthRow, target: 'ADD' | 'DIA17' | 'EFIRMA') => void;
  renderOverallPill: (status: DespachoClientHealthRow['overallTrafficLight']) => React.ReactNode;
  renderFielBadge: (status: FielTrafficLightStatus, daysRemaining: number | null) => React.ReactNode;
}

export function DespachoMonitorTable({
  rows,
  activeCompanyId,
  onSelectCompany,
  onDrillDown,
  renderOverallPill,
  renderFielBadge
}: DespachoMonitorTableProps) {
  return (
    <TableShell
      caption="Estado fiscal y contable por RFC del despacho"
      className="hidden md:block"
      tableClassName="text-xs"
    >
      <thead className="bg-slate-100/80 border-b border-slate-200 text-slate-700 font-bold">
        <tr>
          <th scope="col" className="py-3 px-4">Empresa / RFC</th>
          <th scope="col" className="py-3 px-3">Periodo / Candado</th>
          <th scope="col" className="py-3 px-3 text-center">CFDIs Pend.</th>
          <th scope="col" className="py-3 px-3 text-center">Bancos Pend.</th>
          <th scope="col" className="py-3 px-3">Día 17 / DIOT</th>
          <th scope="col" className="py-3 px-3">e.firma SAT</th>
          <th scope="col" className="py-3 px-3 text-center">Semáforo</th>
          <th scope="col" className="py-3 px-4 text-right">Acciones</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-200">
        {rows.map((row) => {
          const isActive = row.companyId === activeCompanyId;
          return (
            <tr
              key={row.companyId}
              aria-label={`${row.companyName}, RFC ${row.rfc}, periodo P${String(row.periodo).padStart(2, '0')}/${row.ejercicio}`}
              onClick={() => onSelectCompany(row.companyId, row.companyName, row.rfc)}
              className={`cursor-pointer transition-colors ${isActive ? 'bg-blue-50/70' : 'hover:bg-slate-50'}`}
            >
              <th scope="row" className="py-3 px-4 text-left font-normal">
                <div className="font-bold text-slate-900 flex items-center gap-1.5">
                  <span>{row.companyName}</span>
                  {isActive && (
                    <StatusBadge tone="blue" shape="tag">
                      Activa
                    </StatusBadge>
                  )}
                </div>
                <div className="font-mono text-[11px] text-slate-600">{row.rfc}</div>
              </th>
              <td className="py-3 px-3 whitespace-nowrap">
                <div className="flex flex-wrap items-center gap-1.5 font-mono tabular-nums">
                  <span className="font-bold text-slate-800">
                    P{String(row.periodo).padStart(2, '0')}/{row.ejercicio}
                  </span>
                  {row.periodLockStatus === 'BLOQUEADO_SAT' ? (
                    <StatusBadge tone="amber" shape="tag" icon={<Lock className="w-3 h-3" aria-hidden="true" />}>
                      Bloqueado SAT
                    </StatusBadge>
                  ) : (
                    <StatusBadge tone="emerald" shape="tag" icon={<LockOpen className="w-3 h-3" aria-hidden="true" />}>
                      Abierto
                    </StatusBadge>
                  )}
                </div>
              </td>
              <td className="py-3 px-3 text-center font-mono tabular-nums">
                <StatusBadge tone={row.pendingCfdisCount === 0 ? 'emerald' : 'amber'}>
                  {row.pendingCfdisCount}
                </StatusBadge>
              </td>
              <td className="py-3 px-3 text-center font-mono tabular-nums">
                <StatusBadge
                  tone={row.pendingBankLinesCount === 0 ? 'emerald' : 'amber'}
                  icon={<Landmark className="w-3 h-3" aria-hidden="true" />}
                >
                  {row.pendingBankLinesCount}
                </StatusBadge>
              </td>
              <td className="py-3 px-3 whitespace-nowrap font-mono tabular-nums">
                {row.dia17Ready ? (
                  <span className="inline-flex items-center gap-1 text-emerald-800 font-semibold font-sans">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                    Listo (<span className="font-mono">{formatCurrency(row.ivaNetoAPagar)}</span> IVA)
                  </span>
                ) : (
                  <span className="text-amber-800 font-medium font-sans">
                    {row.hasSavedTaxParams ? 'Sin cálculo del periodo' : 'Faltan parámetros'}
                  </span>
                )}
              </td>
              <td className="py-3 px-3 whitespace-nowrap">{renderFielBadge(row.fielStatus, row.fielDaysRemaining)}</td>
              <td className="py-3 px-3 text-center whitespace-nowrap">{renderOverallPill(row.overallTrafficLight)}</td>
              <td className="py-3 px-4 text-right whitespace-nowrap">
                <div className="inline-flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => onDrillDown(row, 'ADD')}
                    title={`Ir a CFDIs ADD de ${row.companyName}`}
                    leftIcon={<FileCode2 className="w-3 h-3 text-blue-700" aria-hidden="true" />}
                  >
                    CFDIs
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => onDrillDown(row, 'DIA17')}
                    title={`Ir a Bancos / Día 17 de ${row.companyName}`}
                    leftIcon={<Landmark className="w-3 h-3 text-emerald-700" aria-hidden="true" />}
                  >
                    Día 17
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => onDrillDown(row, 'EFIRMA')}
                    title={`Configurar e.firma de ${row.companyName}`}
                    leftIcon={<KeyRound className="w-3 h-3 text-amber-700" aria-hidden="true" />}
                  >
                    e.firma
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => onSelectCompany(row.companyId, row.companyName, row.rfc)}
                    rightIcon={<ArrowRight className="w-3 h-3" aria-hidden="true" />}
                    className="bg-blue-50 hover:bg-blue-100 text-blue-800 border-blue-200 font-bold"
                  >
                    {isActive ? 'En uso' : 'Abrir'}
                  </Button>
                </div>
              </td>
            </tr>
          );
        })}
      </tbody>
    </TableShell>
  );
}
