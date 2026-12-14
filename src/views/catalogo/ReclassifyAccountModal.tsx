import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { apiClient } from '../../lib/api-client';
import { queryKeys } from '../../lib/query-keys';
import type { AccountWithBalance } from '../../shared/types';
import { useReclasificarMovimientos } from './useReclasificarMovimientos';
import { Reclasificacion } from './Reclasificacion';

interface ReclassifyAccountModalProps {
  isOpen: boolean;
  companyId: string;
  currentYear: number;
  currentPeriod: number;
  isPeriodLocked: boolean;
  isReadOnlyClient: boolean;
  accounts: AccountWithBalance[];
  onClose: () => void;
}

export function useReclasificacion({
  isOpen,
  companyId,
  currentYear,
  currentPeriod,
  isPeriodLocked,
  isReadOnlyClient,
  accounts,
  onClose
}: ReclassifyAccountModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const prevIsOpenRef = useRef(false);
  const prevCompanyIdRef = useRef(companyId);

  const submitLock = useSubmitLock();
  const affectableAccounts = useMemo(
    () => accounts.filter((a) => a.isAffectable),
    [accounts]
  );

  const { data: allPeriodLocks = [] } = useQuery({
    queryKey: queryKeys.periodLocksByYear(companyId, currentYear),
    queryFn: () => apiClient.getPeriodLocksByYear(companyId, currentYear),
    enabled: isOpen && Boolean(companyId && currentYear)
  });

  const [fromAccountId, setFromAccountId] = useState('');
  const [toAccountId, setToAccountId] = useState('');
  const [periodFrom, setPeriodFrom] = useState<number>(currentPeriod);
  const [periodTo, setPeriodTo] = useState<number>(currentPeriod);
  const [confirmImpact, setConfirmImpact] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);

  useEffect(() => {
    const justOpened = isOpen && !prevIsOpenRef.current;
    const companyChanged = companyId !== prevCompanyIdRef.current;
    prevIsOpenRef.current = isOpen;
    prevCompanyIdRef.current = companyId;

    if (justOpened || (isOpen && companyChanged)) {
      submitLock.release();
      setShowDiscardConfirm(false);
      setFormError(null);
      setConfirmImpact(false);
      setPeriodFrom(currentPeriod);
      setPeriodTo(currentPeriod);
      const firstId = affectableAccounts[0]?.id || '';
      setFromAccountId(firstId);
      setToAccountId(affectableAccounts.find((a) => a.id !== firstId)?.id || '');
    } else if (!isOpen) {
      submitLock.release();
      setShowDiscardConfirm(false);
    } else {
      const validFrom = affectableAccounts.some((a) => a.id === fromAccountId);
      const validTo = affectableAccounts.some((a) => a.id === toAccountId && a.id !== fromAccountId);
      if (!validFrom || !validTo) {
        const firstId = validFrom ? fromAccountId : (affectableAccounts[0]?.id || '');
        if (!validFrom) setFromAccountId(firstId);
        setToAccountId(affectableAccounts.find((a) => a.id !== firstId)?.id || '');
      }
    }
  }, [isOpen, companyId, currentPeriod, affectableAccounts, fromAccountId, toAccountId, submitLock]);

  const defaultFromId = affectableAccounts[0]?.id || '';
  const defaultToId = affectableAccounts.find((a) => a.id !== defaultFromId)?.id || '';
  const isDirty = Boolean(
    isOpen &&
      (fromAccountId !== defaultFromId ||
        toAccountId !== defaultToId ||
        periodFrom !== currentPeriod ||
        periodTo !== currentPeriod ||
        confirmImpact)
  );

  const requestClose = () => {
    if (reclassifyMutation.isPending) return;
    if (isDirty) {
      setShowDiscardConfirm(true);
      return;
    }
    setShowDiscardConfirm(false);
    onClose();
  };

  const minPeriod = Math.min(periodFrom, periodTo);
  const maxPeriod = Math.max(periodFrom, periodTo);
  const lockedPeriodsInRange = useMemo(() => {
    const lockedSet = new Set<number>(isPeriodLocked ? [currentPeriod] : []);
    for (const lock of allPeriodLocks) if (lock?.isLocked) lockedSet.add(lock.periodo);
    return Array.from({ length: maxPeriod - minPeriod + 1 }, (_, idx) => minPeriod + idx).filter((p) => lockedSet.has(p));
  }, [allPeriodLocks, isPeriodLocked, currentPeriod, minPeriod, maxPeriod]);
  const overlapsLockedPeriod = lockedPeriodsInRange.length > 0;
  const lockedPeriodsLabel = lockedPeriodsInRange.map((p) => `P${String(p).padStart(2, '0')}`).join(', ');

  const fromAccount = useMemo(
    () => affectableAccounts.find((a) => a.id === fromAccountId) ?? null,
    [affectableAccounts, fromAccountId]
  );
  const toAccount = useMemo(
    () => affectableAccounts.find((a) => a.id === toAccountId) ?? null,
    [affectableAccounts, toAccountId]
  );

  const reclassifyMutation = useReclasificarMovimientos({
    companyId, currentYear, isReadOnlyClient, overlapsLockedPeriod, lockedPeriodsLabel,
    fromAccountId, toAccountId, minPeriod, maxPeriod, onClose, setFormError, submitLock
  });

  const isSubmitDisabled =
    reclassifyMutation.isPending ||
    isReadOnlyClient ||
    overlapsLockedPeriod ||
    !fromAccountId ||
    !toAccountId ||
    fromAccountId === toAccountId ||
    !confirmImpact;

  const disabledReason = isReadOnlyClient
    ? 'Acceso de solo lectura: no puedes reclasificar cuentas'
    : overlapsLockedPeriod
    ? `El rango incluye periodos bloqueados (${lockedPeriodsLabel}/${currentYear})`
    : !fromAccountId || !toAccountId || fromAccountId === toAccountId
    ? 'Selecciona una cuenta origen y una cuenta destino distintas'
    : !confirmImpact
    ? 'Marca la casilla de confirmación antes de ejecutar la reclasificación'
    : 'Ejecutar reclasificación masiva';

  const periodSelectors = [
    { id: 'reclass-pfrom', label: `Periodo Inicial (${currentYear})`, value: periodFrom, onChange: setPeriodFrom },
    { id: 'reclass-pto', label: `Periodo Final (${currentYear})`, value: periodTo, onChange: setPeriodTo }
  ];

  return {
    isOpen, currentYear, onClose, dialogRef, submitLock, affectableAccounts, fromAccountId,
    setFromAccountId, toAccountId, setToAccountId, confirmImpact, setConfirmImpact, formError,
    showDiscardConfirm, setShowDiscardConfirm, isDirty, requestClose, minPeriod, maxPeriod,
    overlapsLockedPeriod, lockedPeriodsLabel, fromAccount, toAccount, reclassifyMutation,
    isSubmitDisabled, disabledReason, periodSelectors
  };
}

export function ReclassifyAccountModal(props: ReclassifyAccountModalProps) {
  const estado = useReclasificacion(props);
  return <Reclasificacion {...estado} />;
}
