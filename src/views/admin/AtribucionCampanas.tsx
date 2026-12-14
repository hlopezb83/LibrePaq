import { Download, Megaphone, TrendingUp } from 'lucide-react';
import { AdminErrorBanner, AdminTableEmptyState, Button, KpiCard, SectionCard, StatusBadge, TableShell, type BadgeTone } from '../../components/ui';
import type { useAtribucion } from './SuperAdminAdsAttributionTable';

export function AtribucionCampanas(estado: ReturnType<typeof useAtribucion>) {
  const {
    isLoading, isError, onRetry, funnelStats, campaignRows, gclidLeads, totalLeads,
    handleExportOfflineCsv, CHANNEL_META
  } = estado;

  return (
    <SectionCard as="div" bodyClassName="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <TrendingUp className="w-5 h-5 text-blue-600" aria-hidden="true" />
            Embudo de Atribución y Conversiones Offline
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">
            {isLoading
              ? 'Calculando distribución por canal y activación con empresa fiscal...'
              : (
                <>
                  Distribución por canal de{' '}
                  <span className="font-mono tabular-nums font-semibold">{totalLeads.toLocaleString('es-MX')}</span>{' '}
                  cuentas de clientes y activación con empresa fiscal
                </>
              )}
          </p>
        </div>

        <Button
          variant="primary"
          size="md"
          onClick={handleExportOfflineCsv}
          disabled={isLoading || gclidLeads.length === 0}
          title={gclidLeads.length === 0 ? 'Sin registros con GCLID para exportar' : undefined}
          aria-label={`Exportar CSV de conversiones offline con GCLID (${gclidLeads.length} registros)`}
          leftIcon={<Download className="w-3.5 h-3.5" aria-hidden="true" />}
        >
          Exportar CSV GCLID ({isLoading ? '...' : gclidLeads.length})
        </Button>
      </div>

      {isError && (
        <AdminErrorBanner
          message="No se pudo cargar la atribución de campañas desde Supabase."
          onRetry={onRetry}
        />
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
        {isLoading
          ? [0, 1, 2].map((idx) => (
              <div key={idx} aria-hidden="true" className="border border-slate-200 rounded-xl p-4 bg-slate-50/70 space-y-2.5 animate-pulse motion-reduce:animate-none">
                <div className="flex items-center justify-between">
                  <div className="h-5 w-24 rounded-full bg-slate-200" />
                  <div className="h-4 w-16 rounded bg-slate-200" />
                </div>
                <div className="flex items-baseline justify-between">
                  <div className="h-7 w-14 rounded bg-slate-200" />
                  <div className="h-4 w-24 rounded bg-slate-200" />
                </div>
                <div className="h-2 w-full rounded-full bg-slate-200" />
              </div>
            ))
          : funnelStats.map((stage) => (
          <KpiCard
            key={stage.channel}
            label={stage.label}
            value={stage.count.toLocaleString('es-MX')}
            icon={<Megaphone className="w-4 h-4" aria-hidden="true" />}
            iconTone={stage.iconTone}
            hint={
              <span className="flex items-center justify-between gap-2 font-mono tabular-nums">
                <span className="text-slate-700 font-semibold">{stage.sharePct}% del total</span>
                <span className="text-slate-700 font-semibold">
                  {stage.activated.toLocaleString('es-MX')} activados ({stage.activationPct}%)
                </span>
              </span>
            }
            footer={
              <div className="w-full h-2 rounded-full bg-slate-200 overflow-hidden" aria-hidden="true">
                <div className={`h-full rounded-full ${stage.barClass}`} style={{ width: `${stage.sharePct}%` }} />
              </div>
            }
            className="p-4 sm:p-4 bg-slate-50/70"
          />
        ))}
      </div>

      <TableShell
        caption="Atribución de usuarios registrados agrupados por campaña UTM y término de búsqueda"
        stickyHeader
        tableClassName="border-separate border-spacing-0"
        className="max-h-[60vh]"
      >
          <thead className="sticky top-0 z-10 bg-slate-50 text-slate-700 font-semibold uppercase tracking-wider text-[11px]">
            <tr>
              <th scope="col" className="py-2.5 px-3.5 border-b border-slate-200 bg-slate-50">Campaña (utm_campaign)</th>
              <th scope="col" className="py-2.5 px-3.5 border-b border-slate-200 bg-slate-50">Término (utm_term)</th>
              <th scope="col" className="py-2.5 px-3.5 border-b border-slate-200 bg-slate-50">Canal</th>
              <th scope="col" className="py-2.5 px-3.5 border-b border-slate-200 bg-slate-50 text-right">Registros</th>
              <th scope="col" className="py-2.5 px-3.5 border-b border-slate-200 bg-slate-50 text-right">Con GCLID</th>
              <th scope="col" className="py-2.5 px-3.5 border-b border-slate-200 bg-slate-50 text-right">Activados</th>
              <th scope="col" className="py-2.5 px-3.5 border-b border-slate-200 bg-slate-50 text-right">% Activación</th>
            </tr>
          </thead>
          <tbody className="text-slate-800">
            {isLoading ? (
              [0, 1, 2].map((idx) => (
                <tr key={idx} aria-hidden="true" className="animate-pulse motion-reduce:animate-none">
                  <td className="py-3 px-3.5 border-b border-slate-200"><div className="h-3.5 w-36 rounded bg-slate-200" /></td>
                  <td className="py-3 px-3.5 border-b border-slate-200"><div className="h-3.5 w-20 rounded bg-slate-200" /></td>
                  <td className="py-3 px-3.5 border-b border-slate-200"><div className="h-5 w-20 rounded-full bg-slate-200" /></td>
                  <td className="py-3 px-3.5 border-b border-slate-200"><div className="h-3.5 w-10 rounded bg-slate-200 ml-auto" /></td>
                  <td className="py-3 px-3.5 border-b border-slate-200"><div className="h-3.5 w-10 rounded bg-slate-200 ml-auto" /></td>
                  <td className="py-3 px-3.5 border-b border-slate-200"><div className="h-3.5 w-10 rounded bg-slate-200 ml-auto" /></td>
                  <td className="py-3 px-3.5 border-b border-slate-200"><div className="h-5 w-12 rounded-full bg-slate-200 ml-auto" /></td>
                </tr>
              ))
            ) : campaignRows.length === 0 ? (
              <AdminTableEmptyState
                colSpan={7}
                message="Aún no hay registros de clientes disponibles para calcular la atribución."
              />
            ) : (
              campaignRows.map((row) => {
                const pctTone: BadgeTone = row.activationPct >= 50 ? 'emerald' : row.activationPct > 0 ? 'amber' : 'slate';
                return (
                <tr key={row.key} className="hover:bg-slate-50/80 transition">
                  <th scope="row" className="py-2.5 px-3.5 font-bold text-slate-900 text-left border-b border-slate-200">{row.campaign}</th>
                  <td className="py-2.5 px-3.5 font-mono text-[11px] text-slate-700 border-b border-slate-200">{row.term}</td>
                  <td className="py-2.5 px-3.5 border-b border-slate-200">
                    <StatusBadge tone={CHANNEL_META[row.channel].tone}>
                      {CHANNEL_META[row.channel].label}
                    </StatusBadge>
                  </td>
                  <td className="py-2.5 px-3.5 text-right font-semibold font-mono tabular-nums border-b border-slate-200">{row.usersCount.toLocaleString('es-MX')}</td>
                  <td className="py-2.5 px-3.5 text-right font-mono tabular-nums text-slate-700 border-b border-slate-200">{row.gclidCount.toLocaleString('es-MX')}</td>
                  <td className="py-2.5 px-3.5 text-right font-semibold font-mono tabular-nums border-b border-slate-200">{row.activatedCount.toLocaleString('es-MX')}</td>
                  <td className="py-2.5 px-3.5 text-right border-b border-slate-200">
                    <StatusBadge tone={pctTone} className="font-mono tabular-nums">
                      {row.activationPct}%
                    </StatusBadge>
                  </td>
                </tr>
                );
              })
            )}
          </tbody>
      </TableShell>
    </SectionCard>
  );
}
