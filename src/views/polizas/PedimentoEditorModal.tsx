import { useEffect, useState } from 'react';
import type { Account } from '../../shared/types';
import { usePedimentoForm } from './usePedimentoForm';
import { FormularioPedimento } from './FormularioPedimento';

export interface PedimentoEditorModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentYear: number;
  currentPeriod: number;
  isPeriodLocked?: boolean;
  isReadOnlyClient?: boolean;
  accounts: Account[];
  onSavePoliza: (poliza: {
    tipo: 'EGRESO' | 'DIARIO';
    fecha: string;
    concepto: string;
    movements: Array<{ accountCode: string; concepto: string; cargo: number; abono: number }>;
  }) => void;
  isSaving: boolean;
}

export function useEditorPedimento({
  isOpen,
  onClose,
  currentYear,
  currentPeriod,
  isPeriodLocked = false,
  isReadOnlyClient = false,
  accounts,
  onSavePoliza,
  isSaving
}: PedimentoEditorModalProps) {
  const isWriteBlocked = isPeriodLocked || isReadOnlyClient;
  const f = usePedimentoForm({
    isOpen,
    onClose,
    currentYear,
    currentPeriod,
    isPeriodLocked,
    isReadOnlyClient,
    isSaving,
    accounts,
    onSavePoliza
  });

  const [confirmDiscard, setConfirmDiscard] = useState(false);

  useEffect(() => {
    if (isOpen) setConfirmDiscard(false);
  }, [isOpen]);

  const isDirty = Boolean(
    f.aduana ||
      f.patente ||
      f.consecutivo ||
      f.valorAduanaRaw ||
      f.dtaRaw ||
      f.prvRaw ||
      f.ivaPagadoRaw ||
      f.ano !== String(currentYear).slice(-2)
  );

  const handleSafeClose = () => {
    if (isSaving) return;
    if (confirmDiscard) {
      requestAnimationFrame(() =>
        f.dialogRef.current?.querySelector<HTMLButtonElement>('[role="alertdialog"] button')?.focus()
      );
      return;
    }
    if (isDirty) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  };

  const isInvalidTotal = !Number.isFinite(f.totalDesembolso) || f.totalDesembolso <= 0;
  const isSubmitDisabled = isSaving || isWriteBlocked || !f.isPedimentoIdComplete || isInvalidTotal || !f.cuentaBancoCode;
  const disabledTitle = isReadOnlyClient
    ? 'Modo solo lectura: no se pueden generar pólizas'
    : isPeriodLocked
    ? 'Periodo fiscal bloqueado ante el SAT'
    : !f.isPedimentoIdComplete
    ? 'Completa los 15 dígitos oficiales del pedimento (2+2+4+7)'
    : isInvalidTotal
    ? 'Captura los importes de DTA, PRV o IVA Aduanal mayores a $0.00'
    : !f.cuentaBancoCode
    ? 'Selecciona un banco habilitado en pesos o el agente aduanal'
    : 'Generar póliza contable de pedimento';

  return {
    isOpen, onClose, currentYear, currentPeriod, accounts, isSaving, f, confirmDiscard,
    setConfirmDiscard, handleSafeClose, isSubmitDisabled, disabledTitle
  };
}

export function PedimentoEditorModal(props: PedimentoEditorModalProps) {
  const estado = useEditorPedimento(props);
  return <FormularioPedimento {...estado} />;
}
