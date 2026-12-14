import { ConfirmarDiferenciaUsd } from './ConfirmarDiferenciaUsd';
import { useEffect, useState } from 'react';
import { CheckCircle2, Coins, Sparkles } from 'lucide-react';
import { Button, SectionCard, StatusBadge } from '../../components/ui';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { formatCurrency } from '../../lib/formatters';
import type { FiscalWorkpaperResponse } from '../../shared/types';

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
          <ConfirmarDiferenciaUsd
            isLocked={isLocked}
            hasUnsavedParams={hasUnsavedParams}
            diffAmt={diffAmt}
            isUtilidad={isUtilidad}
            setConfirmExchange={setConfirmExchange}
            exchangeLock={exchangeLock}
            existingExchangePoliza={existingExchangePoliza}
            genExchangePolizaMutation={genExchangePolizaMutation}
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
