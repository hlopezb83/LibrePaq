import { Calendar, Check, Copy, KeyRound, Lock, LockOpen } from 'lucide-react';
import { IconButton, KpiCard, StatusBadge } from '../../components/ui';
import { formatAdminDate } from './adminFormatters';
import type { useDetalleEmpresa } from './SuperAdminCompanyDrawer';

export function ResumenEmpresa(estado: ReturnType<typeof useDetalleEmpresa>) {
  const {
    copiedKey, copy, detail, fiel, stats
  } = estado;
  if (!detail) return null;
  return (
    <>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        {stats.map((stat) => (
          <KpiCard
            key={stat.label}
            label={stat.label}
            value={stat.value.toLocaleString('es-MX')}
            icon={stat.icon}
            iconTone="blue"
            className="p-3 sm:p-3.5"
          />
        ))}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
        <div className="p-3.5 rounded-xl border border-slate-200 space-y-2">
          <h3 className="font-bold text-slate-800 flex items-center gap-1.5"><KeyRound className="w-4 h-4 text-blue-700" aria-hidden="true" /> Certificado de e.firma</h3>
          <div className="flex items-center justify-between">
            <span className="text-slate-600">Estado</span>
            <StatusBadge tone={fiel.tone}>
              {fiel.label}
            </StatusBadge>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-600 shrink-0">Serie</span>
            <div className="flex items-center gap-1 min-w-0">
              <span className="font-mono text-[11px] text-slate-900 truncate">{detail.fielNumeroSerie || 'N/D'}</span>
              {detail.fielNumeroSerie && (
                <IconButton
                  size="sm"
                  variant="ghost"
                  onClick={() => void copy(detail.fielNumeroSerie!, 'fiel')}
                  ariaLabel="Copiar número de serie e.firma"
                  title={copiedKey === 'fiel' ? 'Número de serie copiado' : 'Copiar número de serie e.firma'}
                  className="shrink-0"
                  icon={copiedKey === 'fiel' ? <Check className="w-3 h-3 text-emerald-700" aria-hidden="true" /> : <Copy className="w-3 h-3" aria-hidden="true" />}
                />
              )}
            </div>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-600">Vencimiento</span>
            {detail.hasFiel && detail.fielValidTo ? (
              <span className={`font-semibold ${fiel.tone === 'red' ? 'text-red-700' : 'text-slate-900'}`}>
                {formatAdminDate(detail.fielValidTo, 'Fecha no disponible')}
              </span>
            ) : (
              <span className="text-slate-600">{detail.hasFiel ? 'Fecha no disponible' : 'No aplica'}</span>
            )}
          </div>
        </div>

        <div className="p-3.5 rounded-xl border border-slate-200 space-y-2">
          <h3 className="font-bold text-slate-800 flex items-center gap-1.5"><Calendar className="w-4 h-4 text-blue-600" aria-hidden="true" /> Periodo y Actividad Reciente</h3>
          <div className="flex items-center justify-between">
            <span className="text-slate-600">Candado Periodo:</span>
            <StatusBadge
              tone={detail.isCurrentPeriodLocked ? 'amber' : 'emerald'}
              icon={detail.isCurrentPeriodLocked ? <Lock className="w-3 h-3" aria-hidden="true" /> : <LockOpen className="w-3 h-3" aria-hidden="true" />}
            >
              P{String(detail.company.currentPeriod).padStart(2, '0')}/{detail.company.currentYear} {detail.isCurrentPeriodLocked ? 'Cerrado' : 'Abierto'}
            </StatusBadge>
          </div>
          <div className="flex items-center justify-between"><span className="text-slate-600">Última póliza:</span><span className="font-semibold text-slate-900">{formatAdminDate(detail.lastPolizaAt)}</span></div>
          <div className="flex items-center justify-between"><span className="text-slate-600">Último CFDI:</span><span className="font-semibold text-slate-900">{formatAdminDate(detail.lastCfdiDate)}</span></div>
        </div>
      </div>
    </>
  );
}
