import { ShieldCheck, ExternalLink } from 'lucide-react';
import { AdminErrorBanner, SectionCard, StatusBadge, getButtonClasses } from '../../components/ui';
import type { useIndicadoresPlataforma } from './SuperAdminMetricsCards';

export function IndicadoresPlataforma(estado: ReturnType<typeof useIndicadoresPlataforma>) {
  const {
    onRefresh, isError, statusConfig, syncTime, row1Cards, row2Cards, renderCard
  } = estado;

  return (
    <div className="space-y-4">
      <SectionCard as="div" bodyClassName="mt-0! flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-700 shrink-0">
            <ShieldCheck className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm sm:text-base font-bold text-slate-900">Infraestructura Cloud en Producción</h2>
              <StatusBadge tone={statusConfig.tone} dot>
                {statusConfig.label}
              </StatusBadge>
            </div>
            <p className="text-xs text-slate-600 mt-0.5 font-mono tabular-nums">
              librepaq.com · Supabase PostgreSQL · Firebase Hosting · {syncTime ? `Actualizado: ${syncTime}` : 'Sin sincronización reciente'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <a
            href="https://supabase.com/dashboard"
            target="_blank"
            rel="noopener noreferrer"
            className={getButtonClasses('secondary', 'sm')}
          >
            Supabase Console
            <span className="visually-hidden"> (abre en nueva pestaña)</span>
            <ExternalLink className="w-3 h-3 text-slate-600" aria-hidden="true" />
          </a>
          <a
            href="https://console.firebase.google.com"
            target="_blank"
            rel="noopener noreferrer"
            className={getButtonClasses('secondary', 'sm')}
          >
            Firebase Console
            <span className="visually-hidden"> (abre en nueva pestaña)</span>
            <ExternalLink className="w-3 h-3 text-slate-600" aria-hidden="true" />
          </a>
        </div>
      </SectionCard>

      {isError && (
        <AdminErrorBanner
          message="No se pudieron actualizar algunas métricas de la plataforma en Supabase."
          onRetry={onRefresh}
        />
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">{row1Cards.map(renderCard)}</div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">{row2Cards.map(renderCard)}</div>
    </div>
  );
}
