import { AlertCircle, AlertTriangle } from 'lucide-react';
import { AlertBanner, Button } from '../../components/ui';
import type { useAvisosCfdi } from './CfdiAlertsBanners';
import { c4 } from '../../components/ui/cls';

export function AvisosCfdi(estado: ReturnType<typeof useAvisosCfdi>) {
  const {
    satBatchAlert, cancelledWithPolizaCount, onReverseCancelledPoliza,
    onDismissCancelledAlert, onLocateCancelled, onDismissSatBatchAlert, batchPartialAlert,
    onDismissBatchPartialAlert, invalidExchangeRateCount, onLocateInvalidExchangeRate,
    renderReverseAction
  } = estado;

  return (
    <>
      {satBatchAlert && satBatchAlert.cancelledWithPolizaCount > 0 && (
        <AlertBanner
          tone="danger"
          icon={<AlertCircle className="w-4 h-4" aria-hidden="true" />}
          title={`Alerta SAT: ${satBatchAlert.cancelledWithPolizaCount} ${
            satBatchAlert.cancelledWithPolizaCount === 1
              ? 'factura cancelada aún tiene póliza contable registrada'
              : 'facturas canceladas aún tienen póliza contable registrada'
          }`}
          onDismiss={onDismissSatBatchAlert}
          dismissLabel="Ocultar alerta de facturas canceladas con póliza"
          action={
            <div className={c4}>
              {renderReverseAction('secondary')}
              {satBatchAlert.alerts[0] && (
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => onLocateCancelled(satBatchAlert)}
                >
                  {satBatchAlert.cancelledWithPolizaCount === 1
                    ? 'Localizar cancelado'
                    : `Localizar cancelados (${satBatchAlert.cancelledWithPolizaCount})`}
                </Button>
              )}
            </div>
          }
        >
          <span>
            De {satBatchAlert.checkedCount} comprobantes validados ante el SAT,{' '}
            <strong>{satBatchAlert.cancelledWithPolizaCount}</strong> están cancelados y mantienen
            póliza contable activa. Concilia los movimientos bancarios antes de decidir una reversión.
          </span>
        </AlertBanner>
      )}

      {(!satBatchAlert || satBatchAlert.cancelledWithPolizaCount === 0) &&
        cancelledWithPolizaCount > 0 &&
        onReverseCancelledPoliza && (
          <AlertBanner
            tone="danger"
            icon={<AlertCircle className="w-4 h-4" aria-hidden="true" />}
            title={`${cancelledWithPolizaCount} CFDI(s) CANCELADO(s) con póliza contable activa`}
            onDismiss={onDismissCancelledAlert}
            dismissLabel="Ocultar alerta de CFDIs cancelados con póliza"
            action={renderReverseAction('danger')}
          >
            <span>
              El SAT reporta estos comprobantes como cancelados. Sus pólizas siguen activas.
              Si hay complementos de pago, comprueba el cobro o pago en el banco antes de revertir.
            </span>
          </AlertBanner>
        )}

      {invalidExchangeRateCount > 0 && (
        <AlertBanner
          tone="warning"
          icon={<AlertTriangle className="w-4 h-4" aria-hidden="true" />}
          title={`${invalidExchangeRateCount} CFDI(s) con tipo de cambio inválido`}
          action={
            onLocateInvalidExchangeRate ? (
              <Button variant="secondary" size="sm" onClick={onLocateInvalidExchangeRate}>
                Localizar afectados
              </Button>
            ) : undefined
          }
        >
          <span>
            Existen comprobantes en moneda extranjera sin tipo de cambio o equivalencia válida. No se
            podrán contabilizar hasta corregir o reimportar el XML con su tipo de cambio SAT.
          </span>
        </AlertBanner>
      )}

      {batchPartialAlert && batchPartialAlert.items.length > 0 && (
        <AlertBanner
          tone="warning"
          icon={<AlertTriangle className="w-4 h-4" aria-hidden="true" />}
          title={batchPartialAlert.title}
          onDismiss={onDismissBatchPartialAlert}
          dismissLabel="Descartar aviso de errores en lote"
        >
          <p className="mt-0.5">{batchPartialAlert.summary}</p>
          <ul className="mt-2 bg-white border border-amber-200 rounded-xl p-2.5 space-y-1 max-h-36 overflow-y-auto font-mono text-[11px] text-slate-800">
            {batchPartialAlert.items.slice(0, 15).map((item, idx) => (
              <li key={`${item.id}-${idx}`} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <strong className="text-amber-950">{item.uuid ? item.uuid : item.id}:</strong>
                <span className="font-sans text-slate-700">{item.error}</span>
              </li>
            ))}
            {batchPartialAlert.items.length > 15 && (
              <li className="font-sans text-amber-800 font-semibold">
                ... y {batchPartialAlert.items.length - 15} incidencia(s) adicional(es).
              </li>
            )}
          </ul>
        </AlertBanner>
      )}
    </>
  );
}
