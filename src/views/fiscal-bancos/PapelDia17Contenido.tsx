import { FiscalDossier } from './FiscalDossier';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { AlertBanner, Button, EmptyState, LoadingState, StatusBadge } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { calculateDia17Deadline } from '../../shared/date-utils';
import { PapelDia17IsrCard, PapelDia17IvaCard, PapelDia17UsdCard } from './PapelDia17Cards';
import { PapelDia17DypDrawer } from './PapelDia17DypDrawer';
import { PapelDia17SummaryBar } from './PapelDia17SummaryBar';
import { ResicoCashBasisBanner } from './ResicoCashBasisBanner';
import type { usePanelDia17 } from './PapelDia17Tab';
import { PapelDia17Calculo } from './PapelDia17Calculo';

export function PapelDia17Contenido(estado: ReturnType<typeof usePanelDia17>) {
  const {
    year, period, isReadOnly, isWriteLocked, lockTitle, showAllEfos, setShowAllEfos,
    workpaper, loadingWp, isErrorWp, errorWp, refetchWp, hasUnsavedParams,
    existingExchangePoliza, unpostedPaidCfdisCount, copiedSatDyp, handleCopySatDyp,
    genExchangePolizaMutation
  } = estado;

  if (isErrorWp) {
    return (
      <div role="alert" className="max-w-lg mx-auto my-12">
        <EmptyState
          variant="card"
          tone="red"
          icon={<AlertCircle className="w-6 h-6" aria-hidden="true" />}
          title="Error al calcular Papel de Trabajo Día 17"
          description={toFriendlyErrorMessage(errorWp, 'Error de conexión')}
          actions={
            <Button
              variant="primary"
              onClick={() => void refetchWp()}
              leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
            >
              Reintentar cálculo
            </Button>
          }
        />
      </div>
    );
  }

  if (loadingWp || !workpaper) {
    return (
      <LoadingState title="Calculando Papel de Trabajo Fiscal Día 17 (ISR Provisional + IVA Definitivo + Fluctuación Cambiaria)..." />
    );
  }

  const cap = workpaper.resumenLineaCapturaSat;
  const isResico = workpaper.isrProvisional.esResico;
  const isPersonaFisica = workpaper.company.rfc.trim().length === 13;
  const isResicoPf = isResico && isPersonaFisica;
  const isPfGeneral = isPersonaFisica && !isResico;
  const deadline = calculateDia17Deadline(year, period);
  const periodBadge = `P${String(period).padStart(2, '0')}/${year} · Límite SAT: ${deadline.formattedSpanish}`;

  return (
    <div className="space-y-5">
      <PapelDia17Calculo
        estado={estado} workpaper={workpaper} periodBadge={periodBadge} isResico={isResico}
        isResicoPf={isResicoPf} isPfGeneral={isPfGeneral} cap={cap}
      />

      {unpostedPaidCfdisCount > 0 && (
        <AlertBanner tone="warning" title={`CFDIs pagados sin póliza contable en el periodo (${unpostedPaidCfdisCount})`}>
          Hay {unpostedPaidCfdisCount} comprobante(s) pagado(s) del periodo sin póliza vinculada; contabilízalos para alinear Balanza, DIOT y Cédula Día 17.
        </AlertBanner>
      )}

      <PapelDia17SummaryBar
        cap={cap} saldoFavorIvaRemanente={workpaper.ivaDefinitivo.saldoFavorIvaRemanente}
        year={year} period={period} retencionesDesglose={workpaper.retencionesDesglose}
      />

      <PapelDia17DypDrawer
        workpaper={workpaper} year={year} period={period}
        hasUnsavedParams={hasUnsavedParams} onCopyFullGuide={handleCopySatDyp} copiedFullGuide={copiedSatDyp}
      />

      <FiscalDossier companyId={workpaper.company.id} year={year} period={period} />
      {!!workpaper.ivaDefinitivo.ivaBrutoPorRevisar?.length && <div role="alert" className="rounded-md bg-amber-50 p-3 text-amber-950">
        <strong>Importes provisionales. Revise IVA bruto en 118 con retención en 216.</strong>
        <p>El importe de libros se conserva hasta la corrección autorizada. La provisión está bloqueada.</p>
        {workpaper.ivaDefinitivo.ivaBrutoPorRevisar.map(row => <p key={row.uuid + row.folio}>
          Póliza {row.folio} · {row.uuid} · retención por revisar $ {row.amount.toFixed(2)}
        </p>)}
      </div>}
      <ResicoCashBasisBanner workpaper={workpaper} />

      {(() => {
        const wpWarnings = workpaper as typeof workpaper & {
          efos69bWarnings?: Array<{ uuid: string; rfc: string; severity: string; fecha: string; total: number; message: string }>;
          resicoPmCapWarning?: string;
        };
        return (
          <>
            {wpWarnings.efos69bWarnings && wpWarnings.efos69bWarnings.length > 0 && (
              <AlertBanner
                tone="warning"
                title={`Alerta EFOS 69-B CFF (${wpWarnings.efos69bWarnings.length} comprobante(s) — Respaldo de Materialidad Art. 69-B CFF)`}
              >
                <p className="text-xs mb-1">
                  Los comprobantes de proveedores en listado EFOS (Presunto o Definitivo) requieren seguimiento de materialidad o desvirtuación ante el SAT (Art. 69-B CFF).
                </p>
                <ul className="list-disc pl-4 text-[11px] space-y-0.5">
                  {(showAllEfos ? wpWarnings.efos69bWarnings : wpWarnings.efos69bWarnings.slice(0, 5)).map((w) => (
                    <li key={w.uuid}>
                      <StatusBadge tone={w.severity === 'PRESUNTO' ? 'amber' : 'red'} shape="tag" className="mr-1.5">
                        {w.severity === 'PRESUNTO' ? 'PRESUNTO' : 'DEFINITIVO'}
                      </StatusBadge>
                      <strong className="font-mono">{w.rfc}</strong> · {w.fecha} · <span className="font-mono tabular-nums">{formatCurrency(w.total)}</span> · {w.message}
                    </li>
                  ))}
                </ul>
                {wpWarnings.efos69bWarnings.length > 5 && (
                  <Button type="button" size="sm" variant="ghost" onClick={() => setShowAllEfos((p) => !p)} className="mt-1 px-1.5 py-0.5 text-[11px] font-semibold text-amber-950 hover:bg-amber-100">
                    {showAllEfos ? 'Mostrar solo 5 avisos' : `Ver todos los avisos (${wpWarnings.efos69bWarnings.length})`}
                  </Button>
                )}
              </AlertBanner>
            )}
            {wpWarnings.resicoPmCapWarning && (
              <AlertBanner tone="warning" title="Tope de Inversión RESICO PM (Art. 209 LISR)">
                <span className="text-xs">{wpWarnings.resicoPmCapWarning}</span>
              </AlertBanner>
            )}
          </>
        );
      })()}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3.5">
        <PapelDia17IsrCard workpaper={workpaper} period={period} />
        <PapelDia17IvaCard workpaper={workpaper} />
        <PapelDia17UsdCard
          workpaper={workpaper}
          isPeriodLocked={isWriteLocked}
          isReadOnlyClient={isReadOnly}
          lockTitle={lockTitle}
          hasUnsavedParams={hasUnsavedParams}
          existingExchangePoliza={existingExchangePoliza}
          genExchangePolizaMutation={genExchangePolizaMutation}
        />
      </div>
    </div>
  );
}
