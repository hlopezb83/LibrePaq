import { Link } from '@tanstack/react-router';
import { CheckCircle2, CloudDownload, Sparkles } from 'lucide-react';
import { Button, EmptyState, StatusBadge, getButtonClasses } from '../../components/ui';
import { formatCurrency, formatShortDate } from '../../lib/formatters';
import type { useComprobantesPendientes } from './DashboardAddAutomationSection';
import { c51 } from '../../components/ui/cls';

export function PendientesDePoliza(estado: ReturnType<typeof useComprobantesPendientes>) {
  const {
    pendingCfdis, isSinglePending, pendingCfdiId, onSingleAutoPoliza, cfdisTotalesPeriodo,
    isWriteSuppressed, isAnyPending
  } = estado;
  return (
    <>
      {pendingCfdis.length === 0 ? (
          <EmptyState
            tone={(cfdisTotalesPeriodo ?? 0) === 0 ? 'blue' : 'emerald'}
            icon={
              (cfdisTotalesPeriodo ?? 0) === 0 ? (
                <CloudDownload className="w-6 h-6" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="w-6 h-6" aria-hidden="true" />
              )
            }
            title={
              (cfdisTotalesPeriodo ?? 0) === 0
                ? 'Aún no tienes facturas registradas en este periodo'
                : '¡Todos los CFDIs del ADD están contabilizados!'
            }
            description={
              (cfdisTotalesPeriodo ?? 0) === 0
                ? isWriteSuppressed
                  ? 'Modo solo consulta: no hay comprobantes XML registrados para revisar en este periodo.'
                  : 'Sincroniza automáticamente tus facturas del SAT con tu e.firma o sube tus archivos XML en la Bóveda ADD.'
                : 'Todas tus facturas del periodo cuentan con su póliza contable correspondiente.'
            }
            actions={
              !isWriteSuppressed ? (
                <>
                  <Link
                    to="/add"
                    search={{ sat: 'open' }}
                    className={getButtonClasses('primary', 'md')}
                  >
                    <CloudDownload className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Descargar del SAT (e.firma)</span>
                  </Link>
                  <Link to="/add" className={getButtonClasses('secondary', 'md')}>
                    Subir Archivos XML
                  </Link>
                </>
              ) : undefined
            }
          />
        ) : (
          <div className="space-y-3">
            {pendingCfdis.map((cfdi) => {
              const serieFolio = [cfdi.serie, cfdi.folio].filter(Boolean).join('-') || 'S/F';
              const isRowPending = isSinglePending && pendingCfdiId === cfdi.id;
              return (
                <div
                  key={cfdi.id}
                  className="p-3.5 rounded-xl border border-slate-200 hover:border-blue-300 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition"
                >
                  <div className="space-y-1 min-w-0">
                    <div className={c51}>
                      <StatusBadge
                        tone={cfdi.direction === 'EMITIDO' ? 'emerald' : 'blue'}
                        shape="tag"
                      >
                        {cfdi.direction} ({cfdi.metodoPago})
                      </StatusBadge>
                      <span className="font-mono text-xs font-bold text-slate-900">
                        {serieFolio}
                      </span>
                      {(() => {
                        const partyName = cfdi.direction === 'EMITIDO' ? cfdi.receptorNombre : cfdi.emisorNombre;
                        return (
                          <span className="text-xs font-semibold text-slate-800 truncate min-w-0" title={partyName}>
                            {partyName}
                          </span>
                        );
                      })()}
                    </div>
                    <p className="text-xs text-slate-600 truncate" title={cfdi.conceptoPrincipal}>
                      {cfdi.conceptoPrincipal}
                    </p>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600 font-mono">
                      <span title={cfdi.uuid}>UUID: {cfdi.uuid.slice(0, 18)}...</span>
                      <span aria-hidden="true">•</span>
                      <span>{formatShortDate(cfdi.fecha)}</span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                    <div className="text-right">
                      <div className="text-sm font-bold font-mono tabular-nums text-slate-900">
                        {formatCurrency(cfdi.total)}
                      </div>
                      <div className="text-[11px] text-slate-600 font-mono tabular-nums">
                        IVA: {formatCurrency(cfdi.ivaTrasladado)}
                      </div>
                    </div>
                    {!isWriteSuppressed ? (
                      <Button
                        variant="primary"
                        size="md"
                        loading={isRowPending}
                        disabled={isAnyPending}
                        aria-label={`Generar póliza para CFDI ${serieFolio} (${cfdi.uuid.slice(0, 8)})`}
                        title={
                          isRowPending
                            ? 'Generando póliza contable...'
                            : isAnyPending
                            ? 'Procesando otra póliza contable...'
                            : 'Generar póliza cuadrada desde este CFDI'
                        }
                        onClick={() => onSingleAutoPoliza(cfdi.id)}
                        leftIcon={<Sparkles className="w-3.5 h-3.5" aria-hidden="true" />}
                      >
                        {isRowPending ? 'Generando...' : 'Generar Póliza'}
                      </Button>
                    ) : (
                      <StatusBadge tone="slate">Solo consulta</StatusBadge>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
    </>
  );
}
