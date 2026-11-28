import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRightLeft } from 'lucide-react';
import { AlertBanner, Button, Checkbox, FormField, InlineConfirm, ModalShell, Select } from '../../components/ui';
import { useToast } from '../../context/ToastContext';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { apiClient, invalidateAccountingQueries } from '../../lib/api-client';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { MESES_SAT } from '../../shared/sat-constants';
import type { AccountWithBalance } from '../../shared/types';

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

export function ReclassifyAccountModal({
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
  const queryClient = useQueryClient();
  const toast = useToast();
  const submitLock = useSubmitLock();
  const affectableAccounts = useMemo(
    () => accounts.filter((a) => a.isAffectable),
    [accounts]
  );

  const { data: allPeriodLocks = [] } = useQuery({
    queryKey: ['period-locks-reclassify', companyId, currentYear],
    queryFn: () => Promise.all(Array.from({ length: 13 }, (_, idx) => apiClient.getPeriodLock(companyId, currentYear, idx + 1).catch(() => null))),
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

  const reclassifyMutation = useMutation({
    mutationFn: async () => {
      if (isReadOnlyClient) {
        throw new Error('Acceso de solo lectura: no puedes reclasificar cuentas.');
      }
      if (overlapsLockedPeriod) {
        throw new Error(
          `El rango seleccionado incluye periodos bloqueados (${lockedPeriodsLabel}/${currentYear}).`
        );
      }
      if (!fromAccountId || !toAccountId) {
        throw new Error('Selecciona cuenta origen y cuenta destino.');
      }
      if (fromAccountId === toAccountId) {
        throw new Error('La cuenta origen y la cuenta destino deben ser distintas.');
      }
      return apiClient.reclassifyAccountMovements({
        companyId,
        fromAccountId,
        toAccountId,
        ejercicio: currentYear,
        periodFrom: minPeriod,
        periodTo: maxPeriod
      });
    },
    onSuccess: (res) => {
      invalidateAccountingQueries(queryClient, [
        'accounts', 'polizas', 'account-ledger', 'reports', 'dashboard', 'fiscal-workpaper', 'diot', 'sat-xml'
      ]);
      if (res.updatedMovementsCount === 0) {
        toast.info('Sin movimientos por reclasificar', 'No se encontraron partidas en la cuenta origen dentro del rango seleccionado.');
      } else {
        toast.success(
          'Reclasificación Masiva Completada',
          `Se reclasificaron ${res.updatedMovementsCount} movimiento(s) en ${res.affectedPolizasCount} póliza(s).`
        );
      }
      onClose();
    },
    onError: (err: unknown) => {
      const msg = toFriendlyErrorMessage(err, 'No fue posible completar la reclasificación de cuenta.');
      setFormError(msg);
      toast.error('Error al reclasificar cuenta', msg);
    },
    onSettled: () => submitLock.release()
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

  return (
    <ModalShell
      dialogRef={dialogRef}
      isOpen={isOpen}
      onClose={requestClose}
      busy={reclassifyMutation.isPending}
      deferClose={isDirty}
      usePortal={true}
      maxWidth="lg"
      titleId="reclassify-modal-title"
      title="Reclasificación Masiva de Cuentas"
      subtitle={`Traslada movimientos entre cuentas afectables en ${currentYear} respetando candados SAT.`}
      icon={<ArrowRightLeft className="w-5 h-5" aria-hidden="true" />}
      iconTone="amber"
      closeLabel="Cerrar modal de reclasificación"
      footer={
        <>
          <Button
            variant="secondary"
            size="md"
            disabled={reclassifyMutation.isPending}
            onClick={requestClose}
          >
            Cancelar
          </Button>
          <Button
            variant="primary"
            size="md"
            loading={reclassifyMutation.isPending}
            disabled={isSubmitDisabled}
            title={disabledReason}
            onClick={() => {
              if (!isSubmitDisabled && submitLock.tryAcquire()) reclassifyMutation.mutate();
            }}
            leftIcon={<ArrowRightLeft className="w-4 h-4" aria-hidden="true" />}
          >
            {reclassifyMutation.isPending ? 'Reclasificando...' : 'Ejecutar Reclasificación'}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-xs">
        {showDiscardConfirm && isDirty && (
          <InlineConfirm
            tone="warning"
            message="Tienes cambios sin guardar en la reclasificación. ¿Deseas descartarlos?"
            cancelLabel="Seguir editando"
            confirmLabel="Descartar y cerrar"
            onCancel={() => setShowDiscardConfirm(false)}
            onConfirm={() => { setShowDiscardConfirm(false); onClose(); }}
            className="w-full justify-between"
          />
        )}
        {formError && <AlertBanner tone="danger">{formError}</AlertBanner>}

        {overlapsLockedPeriod && (
          <AlertBanner tone="danger">
            El rango seleccionado (P{String(minPeriod).padStart(2, '0')}–P{String(maxPeriod).padStart(2, '0')}) incluye periodos bloqueados ante el SAT: {lockedPeriodsLabel}/{currentYear}.
          </AlertBanner>
        )}

        <FormField label="Cuenta Origen (afectable)" htmlFor="reclass-from">
          <Select
            id="reclass-from"
            value={fromAccountId}
            onChange={(e) => {
              const nextFrom = e.target.value;
              setFromAccountId(nextFrom);
              if (nextFrom === toAccountId) {
                const nextDistinct = affectableAccounts.find((a) => a.id !== nextFrom)?.id || '';
                setToAccountId(nextDistinct);
              }
            }}
            className="font-mono"
          >
            {affectableAccounts.map((acc) => (
              <option key={acc.id} value={acc.id}>
                {acc.code} — {acc.name}
              </option>
            ))}
          </Select>
        </FormField>

        <FormField label="Cuenta Destino (afectable)" htmlFor="reclass-to">
          <Select
            id="reclass-to"
            value={toAccountId}
            onChange={(e) => setToAccountId(e.target.value)}
            className="font-mono"
          >
            {affectableAccounts
              .filter((acc) => acc.id !== fromAccountId)
              .map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.code} — {acc.name}
                </option>
              ))}
          </Select>
        </FormField>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {periodSelectors.map((sel) => (
            <FormField key={sel.id} label={sel.label} htmlFor={sel.id}>
              <Select
                id={sel.id}
                value={sel.value}
                onChange={(e) => sel.onChange(Number(e.target.value))}
                className="font-mono"
              >
                {MESES_SAT.map((m) => (
                  <option key={m.periodo} value={m.periodo}>
                    P{String(m.periodo).padStart(2, '0')} — {m.nombre}
                  </option>
                ))}
              </Select>
            </FormField>
          ))}
        </div>

        {fromAccount && toAccount && (
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
            <div className="font-bold text-slate-800">Resumen de Impacto</div>
            <p className="text-[11px] text-slate-700 leading-relaxed">
              Se reasignarán todos los movimientos de{' '}
              <strong className="font-mono text-slate-900">{fromAccount.code}</strong> ({fromAccount.name}) hacia{' '}
              <strong className="font-mono text-slate-900">{toAccount.code}</strong> ({toAccount.name}) en{' '}
              <strong className="font-mono tabular-nums">
                P{String(minPeriod).padStart(2, '0')}–P{String(maxPeriod).padStart(2, '0')}/{currentYear}
              </strong>.
            </p>
            <Checkbox
              checked={confirmImpact}
              onChange={setConfirmImpact}
              containerClassName="pt-1"
              label={
                <span className="text-[11px] font-semibold text-slate-800">
                  Confirmo trasladar los movimientos del rango seleccionado (acción masiva sobre pólizas abiertas).
                </span>
              }
            />
          </div>
        )}

        <AlertBanner tone="warning" title="Protección de Candado SAT:">
          Si cualquiera de los periodos afectados tiene candado fiscal activo, la operación será rechazada automáticamente sin alterar las pólizas cerradas.
        </AlertBanner>
      </div>
    </ModalShell>
  );
}
