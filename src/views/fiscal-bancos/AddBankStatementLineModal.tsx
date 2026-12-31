import React, { useEffect, useRef, useState } from 'react';
import { RegistroMovimientoFormulario } from './RegistroMovimientoFormulario';

export interface BankLineFormProps {
  bFecha: string;
  setBFecha: (d: string) => void;
  bRef: string;
  setBRef: (r: string) => void;
  bDesc: string;
  setBDesc: (d: string) => void;
  bTipo: 'CARGO' | 'ABONO';
  setBTipo: (t: 'CARGO' | 'ABONO') => void;
  bMonto: number;
  setBMonto: (m: number) => void;
  onAddBankLineSubmit: (e: React.FormEvent) => void;
  isAddBankLinePending: boolean;
}

interface AddBankStatementLineModalProps extends BankLineFormProps {
  addBankModalRef: React.RefObject<HTMLDialogElement | null>;
  isOpen: boolean;
  onClose: () => void;
  isWriteLocked?: boolean;
  activeYear?: number;
  activePeriod?: number;
}

export function useRegistroMovimiento({
  addBankModalRef,
  isOpen,
  onClose,
  bFecha,
  setBFecha,
  bRef,
  setBRef,
  bDesc,
  setBDesc,
  bTipo,
  setBTipo,
  bMonto,
  setBMonto,
  onAddBankLineSubmit,
  isAddBankLinePending,
  isWriteLocked = false,
  activeYear,
  activePeriod
}: AddBankStatementLineModalProps) {
  const [montoDraft, setMontoDraft] = useState(bMonto > 0 ? String(bMonto) : '');
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const wasPendingRef = useRef(false);

  useEffect(() => {
    if (bMonto === 0) setMontoDraft('');
  }, [bMonto]);

  useEffect(() => {
    if (!isOpen) setConfirmDiscard(false);
  }, [isOpen]);

  useEffect(() => {
    if (wasPendingRef.current && !isAddBankLinePending && isOpen && !addBankModalRef.current?.open) {
      setConfirmDiscard(false);
      onClose();
    }
    wasPendingRef.current = isAddBankLinePending;
  }, [isAddBankLinePending, isOpen, addBankModalRef, onClose]);

  const trimmedRef = bRef.trim();
  const trimmedDesc = bDesc.trim();
  const hasUnsavedInputs = Boolean(trimmedRef || trimmedDesc || bMonto > 0 || montoDraft.trim() !== '');

  const handleClose = () => {
    if (isAddBankLinePending) return;
    if (hasUnsavedInputs && !confirmDiscard) {
      setConfirmDiscard(true);
      return;
    }
    setConfirmDiscard(false);
    onClose();
  };

  const handleConfirmDiscard = () => {
    setConfirmDiscard(false);
    setBRef('');
    setBDesc('');
    setBMonto(0);
    setMontoDraft('');
    onClose();
  };
  const isOutOfPeriod = Boolean(
    activeYear &&
      activePeriod &&
      bFecha.length >= 7 &&
      (Number(bFecha.slice(0, 4)) !== activeYear || (activePeriod <= 12 && Number(bFecha.slice(5, 7)) !== activePeriod))
  );

  return {
    addBankModalRef, isOpen, bFecha, setBFecha, bRef, setBRef, bDesc, setBDesc, bTipo,
    setBTipo, bMonto, setBMonto, onAddBankLineSubmit, isAddBankLinePending, isWriteLocked,
    activeYear, activePeriod, montoDraft, setMontoDraft, confirmDiscard, setConfirmDiscard,
    trimmedRef, trimmedDesc, handleClose, handleConfirmDiscard, isOutOfPeriod
  };
}

export function AddBankStatementLineModal(props: AddBankStatementLineModalProps) {
  const estado = useRegistroMovimiento(props);
  return <RegistroMovimientoFormulario {...estado} />;
}
