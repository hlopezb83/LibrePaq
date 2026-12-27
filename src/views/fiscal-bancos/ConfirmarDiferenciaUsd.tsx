import { InlineConfirm } from '../../components/ui';
import type { SubmitLock } from '../../hooks/useSubmitLock';
import { formatCurrency } from '../../lib/formatters';

type ConfirmarDiferenciaUsdProps = {
  existingExchangePoliza: { folio: string | number } | null;
  genExchangePolizaMutation: { isPending: boolean; mutate: (vars: void, opts?: { onSuccess?: () => void }) => void };
  setConfirmExchange: (value: boolean) => void;
  exchangeLock: Pick<SubmitLock, 'tryAcquire'>;
  diffAmt: number;
  isUtilidad: boolean;
  isLocked: boolean;
  hasUnsavedParams: boolean;
};

export function ConfirmarDiferenciaUsd({
  existingExchangePoliza, genExchangePolizaMutation, setConfirmExchange,
  exchangeLock, diffAmt, isUtilidad, isLocked, hasUnsavedParams,
}: ConfirmarDiferenciaUsdProps) {
  return (
    <InlineConfirm
      tone="warning"
      ariaLabel="Confirmar póliza de fluctuación cambiaria USD"
      busy={genExchangePolizaMutation.isPending}
      confirmLabel={genExchangePolizaMutation.isPending ? 'Generando...' : 'Confirmar Póliza'}
      cancelLabel="Cancelar"
      className="w-full justify-between mt-2"
      message={
        <span className="font-mono tabular-nums text-xs">
          {existingExchangePoliza ? `Ya existe póliza #${existingExchangePoliza.folio}. ` : ''}
          {isUtilidad
            ? `Debe: Clientes/Bancos USD (${formatCurrency(diffAmt)}) · Haber: 702-01 Utilidad Cambiaria (${formatCurrency(diffAmt)})`
            : `Debe: 701-01 Pérdida Cambiaria (${formatCurrency(diffAmt)}) · Haber: Clientes/Bancos USD (${formatCurrency(diffAmt)})`}
        </span>
      }
      onCancel={() => setConfirmExchange(false)}
      onConfirm={() => {
        if (isLocked || diffAmt === 0 || hasUnsavedParams || genExchangePolizaMutation.isPending || !exchangeLock.tryAcquire()) return;
        genExchangePolizaMutation.mutate(undefined, { onSuccess: () => setConfirmExchange(false) });
      }}
    />
  );
}
