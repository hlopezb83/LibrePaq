import { useId } from 'react';
import type React from 'react';
import { Lock, LockOpen, ShieldAlert } from 'lucide-react';
import { AlertBanner, Button, ModalShell } from '../ui';

export type PreLockCheck = { checking: boolean; failed: boolean; retry: () => void };

export interface PeriodLockConfirmDialogProps {
  preLockCheck?: PreLockCheck;
  dialogRef: React.RefObject<HTMLDialogElement | null>;
  isOpen: boolean;
  isPeriodLocked: boolean;
  companyName: string;
  companyRfc: string;
  period: number;
  year: number;
  isPending: boolean;
  pendingCfdisCount?: number;
  unreconciledBankLinesCount?: number;
  onCancel: () => void;
  onConfirm: () => void;
}

export function buildPreLockChecklistWarnings(
  pendingCfdisCount = 0,
  unreconciledBankLinesCount = 0
): string[] {
  const warnings: string[] = [];
  if (pendingCfdisCount > 0) {
    warnings.push(`${pendingCfdisCount} CFDI(s) del periodo pendientes de contabilizar.`);
  }
  if (unreconciledBankLinesCount > 0) {
    warnings.push(`${unreconciledBankLinesCount} movimiento(s) bancario(s) sin conciliar.`);
  }
  return warnings;
}

export function PeriodLockConfirmDialog({
  dialogRef,
  isOpen,
  isPeriodLocked,
  companyName,
  companyRfc,
  period,
  year,
  isPending,
  preLockCheck,
  pendingCfdisCount = 0,
  unreconciledBankLinesCount = 0,
  onCancel,
  onConfirm
}: PeriodLockConfirmDialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const periodLabel = `P${String(period).padStart(2, '0')}/${year}`;
  const blocked = !isPeriodLocked && preLockCheck && (preLockCheck.checking || preLockCheck.failed);
  const preLockWarnings = !isPeriodLocked && !blocked
    ? buildPreLockChecklistWarnings(pendingCfdisCount, unreconciledBankLinesCount)
    : [];

  return (
    <ModalShell
      dialogRef={dialogRef}
      isOpen={isOpen}
      onClose={onCancel}
      role="alertdialog"
      maxWidth="md"
      noPrint
      busy={isPending}
      bodyClassName="space-y-3"
      titleId={titleId}
      descriptionId={descriptionId}
      icon={
        isPeriodLocked ? (
          <LockOpen className="w-5 h-5" aria-hidden="true" />
        ) : (
          <Lock className="w-5 h-5" aria-hidden="true" />
        )
      }
      iconTone={isPeriodLocked ? 'emerald' : 'amber'}
      title={
        isPeriodLocked
          ? `¿Reabrir el periodo ${periodLabel}?`
          : `¿Bloquear el periodo ${periodLabel}?`
      }
      subtitle={
        isPeriodLocked
          ? `Al reabrir ${periodLabel} para ${companyName} (${companyRfc}), se volverá a permitir el registro y modificación de pólizas, CFDIs e inventarios.`
          : `Al bloquear ${periodLabel} para ${companyName} (${companyRfc}), nadie podrá capturar, editar ni eliminar pólizas o inventarios de ese mes ante el SAT.`
      }
      footer={
        <>
          <Button
            variant="secondary"
            autoFocus
            disabled={isPending}
            onClick={onCancel}
          >
            Cancelar
          </Button>
          <Button
            variant="primary"
            loading={isPending}
            disabled={Boolean(blocked) || isPending}
            title={isPending ? 'Actualizando candado de periodo...' : undefined}
            onClick={onConfirm}
          >
            {isPending
              ? 'Actualizando...'
              : isPeriodLocked
              ? 'Sí, reabrir periodo'
              : 'Sí, bloquear periodo'}
          </Button>
        </>
      }
    >
      {blocked && (preLockCheck.checking ? (
        <p role="status">Verificando comprobantes y movimientos bancarios…</p>
      ) : (
        <AlertBanner tone="warning" icon={<ShieldAlert className="w-4 h-4" aria-hidden="true" />}>
          <p role="alert">No pudimos verificar los pendientes. Vuelve a consultar antes de bloquear el periodo.</p>
          <Button variant="secondary" onClick={preLockCheck.retry}>Reintentar</Button>
        </AlertBanner>
      ))}
      {preLockWarnings.length > 0 && (
        <AlertBanner tone="warning" icon={<ShieldAlert className="w-4 h-4" aria-hidden="true" />}>
          <div className="space-y-1">
            <p className="font-semibold">Checklist previo al cierre de {periodLabel}:</p>
            <ul className="list-disc pl-4 space-y-0.5">
              {preLockWarnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </div>
        </AlertBanner>
      )}
      <AlertBanner
        tone={isPeriodLocked ? 'info' : 'warning'}
        icon={<ShieldAlert className="w-4 h-4" aria-hidden="true" />}
      >
        Esta acción queda registrada en la Bitácora Contable de la empresa.
      </AlertBanner>
    </ModalShell>
  );
}
