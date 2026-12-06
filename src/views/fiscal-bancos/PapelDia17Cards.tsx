import { useEffect, useState } from 'react';
import { CheckCircle2, Coins, Sparkles } from 'lucide-react';
import { Button, InlineConfirm, SectionCard, StatusBadge } from '../../components/ui';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { formatCurrency } from '../../lib/formatters';
import { fromCents, toCents } from '../../shared/accounting-engine';
import type { FiscalWorkpaperResponse } from '../../shared/types';

export function PapelDia17IsrCard({ workpaper, period }: { workpaper: FiscalWorkpaperResponse; period: number }) {
  const isPersonaFisica = workpaper.company.rfc.trim().length === 13;
  const isResico = workpaper.isrProvisional.esResico;
  const isResicoPf = isResico && isPersonaFisica;
  const isResicoPm = isResico && !isPersonaFisica;
  const isPfGeneral = isPersonaFisica && !isResico;
  const dedAcum =
    workpaper.isrProvisional.deduccionesAcumuladasEjercicio ??
    workpaper.isrProvisional.deduccionesAutorizadasPeriodo;
  const isrMethodLabel = isResicoPf
    ? 'RESICO PF Flujo'
    : isResicoPm
      ? 'RESICO PM Flujo'
      : isPfGeneral
        ? 'Art. 106 LISR — Tarifa Progresiva'
        : 'Art. 14 C.U.';

  const isrRetBancos = workpaper.isrProvisional.isrRetenidoBancos ?? 0;
  const isrRetTerceros = isrRetBancos > 0 ? Math.max(0, workpaper.isrProvisional.isrRetenidoPeriodo - isrRetBancos) : workpaper.isrProvisional.isrRetenidoPeriodo;

  return (
    <SectionCard as="div" bodyClassName="space-y-2.5">
      <div className="border-b border-slate-200 pb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-bold uppercase tracking-wider text-blue-800">1. Pago Provisional ISR ({isrMethodLabel})</h3>
        <StatusBadge tone="blue" shape="tag" className="shrink-0">Tasa {workpaper.isrProvisional.tasaIsrPct}%</StatusBadge>
      </div>
      <dl className="space-y-1.5 text-xs font-mono tabular-nums">
        <div className="flex justify-between">
          <dt className="font-sans text-slate-600">Ingresos Nominales del Mes:</dt>
          <dd className="font-semibold text-slate-900">{formatCurrency(workpaper.isrProvisional.ingresosPeriodo)}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="font-sans text-slate-600">Ingresos Acumulados (P01-P{String(period).padStart(2, '0')}):</dt>
          <dd className="font-semibold text-slate-900">{formatCurrency(workpaper.isrProvisional.ingresosAcumuladosEjercicio)}</dd>
        </div>
        {!isResicoPf && (isResicoPm || isPfGeneral) && (
          <>
            <div className="flex justify-between">
              <dt className="font-sans text-slate-600">(-) Deducciones del Mes:</dt>
              <dd className="font-semibold text-slate-900">-{formatCurrency(workpaper.isrProvisional.deduccionesAutorizadasPeriodo)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="font-sans text-slate-600">(-) Deducciones Acumuladas (P01-P{String(period).padStart(2, '0')}):</dt>
              <dd className="font-semibold text-slate-900">-{formatCurrency(dedAcum)}</dd>
            </div>
          </>
        )}
        {!isResicoPf && (
          <div className="flex justify-between">
            <dt className="font-sans text-slate-600">
              {isResicoPm || isPfGeneral
                ? '(=) Utilidad Fiscal (Ing. - Ded.):'
                : `(x) Coeficiente Utilidad (${workpaper.isrProvisional.coeficienteUtilidadAplicado.toFixed(4)}):`}
            </dt>
            <dd className="font-semibold text-slate-900">
              {formatCurrency(
                (workpaper.isrProvisional.ptuPagadaAplicada ?? 0) > 0
                  ? fromCents(
                      toCents(workpaper.isrProvisional.utilidadFiscalEstimada) +
                        toCents(workpaper.isrProvisional.ptuPagadaAplicada ?? 0)
                    )
                  : workpaper.isrProvisional.utilidadFiscalEstimada
              )}
            </dd>
          </div>
        )}
        {!isResicoPf && (workpaper.isrProvisional.ptuPagadaAplicada ?? 0) > 0 && (
          <div className="flex justify-between">
            <dt className="font-sans text-slate-600">(-) PTU Pagada Deducible:</dt>
            <dd className="text-emerald-700">-{formatCurrency(workpaper.isrProvisional.ptuPagadaAplicada ?? 0)}</dd>
          </div>
        )}
        {!isResicoPf && (
          <div className="flex justify-between">
            <dt className="font-sans text-slate-600">(-) Pérdidas Fiscales Amortizadas:</dt>
            <dd className="text-emerald-700">-{formatCurrency(workpaper.isrProvisional.perdidasFiscalesAplicadas)}</dd>
          </div>
        )}
        <div className="flex justify-between pt-1 border-t border-slate-100">
          <dt className="font-sans font-semibold text-slate-800">(=) Base Gravable ISR:</dt>
          <dd className="font-bold text-slate-900">{formatCurrency(workpaper.isrProvisional.baseGravableIsr)}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="font-sans text-slate-600">(=) ISR Causado del Periodo:</dt>
          <dd className="font-semibold text-slate-900">{formatCurrency(workpaper.isrProvisional.isrCausado)}</dd>
        </div>
        {!isResicoPf && (
          <div className="flex justify-between">
            <dt className="font-sans text-slate-600">(-) Pagos Prov. Anteriores:</dt>
            <dd className="text-emerald-700">-{formatCurrency(workpaper.isrProvisional.pagosProvisionalesPrevios)}</dd>
          </div>
        )}
        {isrRetBancos > 0 ? (
          <>
            <div className="flex justify-between">
              <dt className="font-sans text-slate-600">(-) ISR Retenido por Terceros:</dt>
              <dd className="text-emerald-700">-{formatCurrency(isrRetTerceros)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="font-sans text-slate-600">(-) ISR Retenido por Bancos (Art. 54 LISR):</dt>
              <dd className="text-emerald-700">-{formatCurrency(isrRetBancos)}</dd>
            </div>
          </>
        ) : (
          <div className="flex justify-between">
            <dt className="font-sans text-slate-600">(-) ISR Retenido por Clientes:</dt>
            <dd className="text-emerald-700">-{formatCurrency(workpaper.isrProvisional.isrRetenidoPeriodo)}</dd>
          </div>
        )}
        <div className="flex justify-between pt-2 border-t border-slate-200 text-sm">
          <dt className="font-sans font-bold text-slate-900">ISR A CARGO DÍA 17:</dt>
          <dd className="font-bold text-blue-800">{formatCurrency(workpaper.isrProvisional.isrNetoAPagar)}</dd>
        </div>
      </dl>
    </SectionCard>
  );
}

export function PapelDia17IvaCard({ workpaper }: { workpaper: FiscalWorkpaperResponse }) {
  const ivaRetEnterado = workpaper.ivaDefinitivo.ivaRetenidoEnteradoMesAnterior ?? 0;
  const hasProration = Boolean(workpaper.ivaBreakdown && workpaper.ivaBreakdown.prorationFactor < 1);
  const art5 = workpaper.art5IvaBreakdown;
  return (
    <SectionCard as="div" bodyClassName="space-y-2.5">
      <div className="border-b border-slate-200 pb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-800">
          2. Determinación Definitiva de IVA (Flujo)
        </h3>
        <StatusBadge tone="emerald" shape="tag" className="shrink-0">LIVA Art. 1-B / 5</StatusBadge>
      </div>
      <dl className="space-y-1.5 text-xs font-mono tabular-nums">
        <div className="flex justify-between">
          <dt className="font-sans text-slate-600">(+) IVA Trasladado Cobrado:</dt>
          <dd className="font-semibold text-slate-900">{formatCurrency(workpaper.ivaDefinitivo.ivaTrasladadoCobrado)}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="font-sans text-slate-600">(-) IVA Acreditable Pagado DIOT:</dt>
          <dd className="text-emerald-700">-{formatCurrency(workpaper.ivaDefinitivo.ivaAcreditablePagado)}</dd>
        </div>
        {ivaRetEnterado > 0 && (
          <div className="flex justify-between text-[11px] text-emerald-800 pl-3">
            <dt className="font-sans">Incluye IVA Ret. Enterado M-1 (Art. 5-IV):</dt>
            <dd className="font-semibold">{formatCurrency(ivaRetEnterado)}</dd>
          </div>
        )}
        {hasProration && workpaper.ivaBreakdown && (
          <div className="flex justify-between text-[11px] text-amber-800">
            <dt className="font-sans">Proporción Acreditable Art. 5 LIVA:</dt>
            <dd className="font-semibold">{(workpaper.ivaBreakdown.prorationFactor * 100).toFixed(2)}%</dd>
          </div>
        )}
        {hasProration && art5 && (
          <div className="pl-3 space-y-1 border-l-2 border-amber-200 text-[11px] text-slate-700">
            <div className="flex justify-between">
              <dt className="font-sans">IVA 100% Gravado (Intacto Art. 5-V):</dt>
              <dd className="font-semibold text-emerald-700">{formatCurrency(art5.ivaAcreditableIntacto)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="font-sans">IVA Mixto Prorrateado (de {formatCurrency(art5.ivaAcreditableMixtoSinProrrateo)}):</dt>
              <dd className="font-semibold text-amber-800">{formatCurrency(art5.ivaAcreditableMixtoProrrateado)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="font-sans">IVA Exento No Acreditable:</dt>
              <dd className="font-semibold text-slate-800">{formatCurrency(art5.ivaExentoNoAcreditable)}</dd>
            </div>
          </div>
        )}
        <div className="flex justify-between">
          <dt className="font-sans text-slate-600">(-) IVA Retenido Acreditable (por Clientes):</dt>
          <dd className="text-emerald-700">-{formatCurrency(workpaper.ivaDefinitivo.ivaRetenidoAcreditable ?? 0)}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="font-sans text-slate-600">(-) Saldo a Favor IVA Acreditado:</dt>
          <dd className="text-emerald-700">-{formatCurrency(workpaper.ivaDefinitivo.saldoFavorIvaAcreditable)}</dd>
        </div>
        <div className="flex justify-between pt-2 border-t border-slate-200 text-sm">
          <dt className="font-sans font-bold text-slate-900">
            {workpaper.ivaDefinitivo.ivaNetoAPagar > 0 ? 'IVA DEFINITIVO A CARGO:' : 'SALDO A FAVOR IVA DEL MES:'}
          </dt>
          <dd className={`font-bold ${workpaper.ivaDefinitivo.ivaNetoAPagar > 0 ? 'text-blue-800' : 'text-emerald-800'}`}>
            {formatCurrency(
              workpaper.ivaDefinitivo.ivaNetoAPagar > 0
                ? workpaper.ivaDefinitivo.ivaNetoAPagar
                : (workpaper.ivaDefinitivo.saldoFavorIvaMes ?? workpaper.ivaDefinitivo.saldoFavorIvaRemanente)
            )}
          </dd>
        </div>
        {workpaper.ivaDefinitivo.ivaNetoAPagar === 0 &&
          workpaper.ivaDefinitivo.saldoFavorIvaRemanente > (workpaper.ivaDefinitivo.saldoFavorIvaMes ?? 0) && (
            <div className="flex justify-between text-[11px] text-slate-600">
              <dt className="font-sans">Saldo a Favor Acumulado (Próx. Mes):</dt>
              <dd className="font-semibold text-emerald-700">{formatCurrency(workpaper.ivaDefinitivo.saldoFavorIvaRemanente)}</dd>
            </div>
          )}
      </dl>
    </SectionCard>
  );
}

export function PapelDia17UsdCard({
  workpaper,
  isPeriodLocked = false,
  isReadOnlyClient = false,
  lockTitle,
  hasUnsavedParams = false,
  existingExchangePoliza = null,
  genExchangePolizaMutation
}: {
  workpaper: FiscalWorkpaperResponse;
  isPeriodLocked?: boolean;
  isReadOnlyClient?: boolean;
  lockTitle?: string;
  hasUnsavedParams?: boolean;
  existingExchangePoliza?: { folio: string | number } | null;
  genExchangePolizaMutation: { isPending: boolean; mutate: (vars: void, opts?: { onSuccess?: () => void }) => void };
}) {
  const isLocked = isPeriodLocked || isReadOnlyClient;
  const noExchangeDiff = workpaper.fluctuacionCambiaria.diferenciaCambiariaMxn === 0;
  const [confirmExchange, setConfirmExchange] = useState(false);
  const exchangeLock = useSubmitLock();

  useEffect(() => {
    if (!genExchangePolizaMutation.isPending) exchangeLock.release();
  }, [genExchangePolizaMutation.isPending, exchangeLock]);

  const diffAmt = Math.abs(workpaper.fluctuacionCambiaria.diferenciaCambiariaMxn);
  const isUtilidad = workpaper.fluctuacionCambiaria.tipoDiferencia === 'UTILIDAD_CAMBIARIA';
  return (
    <SectionCard as="div" bodyClassName="space-y-2.5">
      <div className="border-b border-slate-200 pb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
          <Coins className="w-4 h-4 text-amber-600 shrink-0" aria-hidden="true" />
          3. Fluctuación Cambiaria USD (NIF B-15)
        </h3>
        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {existingExchangePoliza && (
            <StatusBadge tone="emerald" shape="tag" icon={<CheckCircle2 className="w-3 h-3" aria-hidden="true" />}>
              Póliza #{existingExchangePoliza.folio}
            </StatusBadge>
          )}
          <StatusBadge tone="amber" shape="tag" className="tabular-nums">
            TC {workpaper.fluctuacionCambiaria.tipoCambioDofCierre.toFixed(4)}
          </StatusBadge>
        </div>
      </div>

      <div className="space-y-2 text-xs">
        <dl className="space-y-1.5 font-mono tabular-nums pt-1">
          <div className="flex justify-between">
            <dt className="font-sans text-slate-600">Saldo USD en CFDI/Bancos:</dt>
            <dd className="font-semibold text-slate-900">
              $
              {workpaper.fluctuacionCambiaria.saldoMonedaExtranjeraUsd.toLocaleString('en-US', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2
              })}{' '}
              USD
            </dd>
          </div>
          <div className="flex justify-between">
            <dt className="font-sans text-slate-600">Valuación Cierre DOF (MXN):</dt>
            <dd className="font-semibold text-slate-900">
              {formatCurrency(workpaper.fluctuacionCambiaria.valuacionCierreDofMxn)}
            </dd>
          </div>
          <div className="flex justify-between">
            <dt className="font-sans text-slate-600">Saldo en Libros (MXN):</dt>
            <dd className="font-semibold text-slate-900">
              {formatCurrency(workpaper.fluctuacionCambiaria.valuacionLibrosMxn)}
            </dd>
          </div>
          <div className="flex justify-between pt-1 border-t border-slate-200 text-xs font-bold">
            <dt className="font-sans text-slate-800">
              {noExchangeDiff
                ? 'Diferencia Cambiaria:'
                : workpaper.fluctuacionCambiaria.tipoDiferencia === 'UTILIDAD_CAMBIARIA'
                  ? 'Utilidad Cambiaria:'
                  : 'Pérdida Cambiaria:'}
            </dt>
            <dd
              className={
                noExchangeDiff
                  ? 'text-slate-700'
                  : workpaper.fluctuacionCambiaria.tipoDiferencia === 'UTILIDAD_CAMBIARIA'
                    ? 'text-emerald-700'
                    : 'text-red-700'
              }
            >
              {formatCurrency(workpaper.fluctuacionCambiaria.diferenciaCambiariaMxn)}
            </dd>
          </div>
        </dl>

        {confirmExchange && !noExchangeDiff ? (
          <InlineConfirm
            tone="warning"
            ariaLabel="Confirmar póliza de fluctuación cambiaria USD"
            busy={genExchangePolizaMutation.isPending}
            confirmLabel={genExchangePolizaMutation.isPending ? 'Generando...' : 'Confirmar Póliza'}
            cancelLabel="Cancelar"
            className="w-full justify-between mt-2"
            message={
              <span className="font-mono text-[11px]">
                {existingExchangePoliza ? `Ya existe póliza #${existingExchangePoliza.folio}. ` : ''}
                {isUtilidad
                  ? `Debe: Clientes/Bancos USD (${formatCurrency(diffAmt)}) · Haber: 702-01 Utilidad Cambiaria (${formatCurrency(diffAmt)})`
                  : `Debe: 701-01 Pérdida Cambiaria (${formatCurrency(diffAmt)}) · Haber: Clientes/Bancos USD (${formatCurrency(diffAmt)})`}
              </span>
            }
            onCancel={() => setConfirmExchange(false)}
            onConfirm={() => {
              if (isLocked || noExchangeDiff || hasUnsavedParams || genExchangePolizaMutation.isPending || !exchangeLock.tryAcquire()) return;
              genExchangePolizaMutation.mutate(undefined, { onSuccess: () => setConfirmExchange(false) });
            }}
          />
        ) : (
          <Button
            variant="secondary"
            loading={genExchangePolizaMutation.isPending}
            disabled={isLocked || noExchangeDiff || hasUnsavedParams}
            title={
              isLocked ? (lockTitle ?? (isReadOnlyClient ? 'Modo solo lectura' : 'Periodo fiscal bloqueado ante el SAT'))
                : hasUnsavedParams ? 'Aplica los cambios con Recalcular antes de generar la póliza cambiaria'
                : noExchangeDiff ? 'Sin diferencia cambiaria pendiente por contabilizar'
                : 'Generar póliza de utilidad o pérdida cambiaria USD'
            }
            onClick={() => setConfirmExchange(true)}
            leftIcon={<Sparkles className="w-3.5 h-3.5" aria-hidden="true" />}
            className="w-full mt-2 bg-amber-100 hover:bg-amber-200 text-amber-950 border-amber-300"
          >
            {genExchangePolizaMutation.isPending ? 'Generando Póliza USD...' : 'Generar Póliza Fluctuación USD'}
          </Button>
        )}
      </div>
    </SectionCard>
  );
}
