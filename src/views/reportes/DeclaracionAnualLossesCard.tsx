import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { annualTaxClient } from '../../lib/annual-tax-client';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import type { AnnualTaxRegimeType } from '../../shared/types/annual-tax.types';
import type { FiscalLossCarryforward } from '../../shared/types/fiscal-annual.types';
import { TablaPerdidasAnuales } from './TablaPerdidasAnuales';

export { exportDeclaracionAnualXlsx } from './declaracionAnualExcelExport';

interface DeclaracionAnualLossesCardProps {
  companyId: string;
  ejercicio: number;
  tipoRegimenAnual: AnnualTaxRegimeType;
  isReadOnly?: boolean;
}

export function usePerdidasAnuales({
  companyId,
  ejercicio,
  tipoRegimenAnual,
  isReadOnly: isReadOnlyProp = false
}: DeclaracionAnualLossesCardProps) {
  const { isReadOnlySupportMode, isReadOnlyClient, effectiveCompanyRole } = useCompany();
  const isReadOnly =
    Boolean(isReadOnlyProp) ||
    isReadOnlySupportMode ||
    isReadOnlyClient ||
    effectiveCompanyRole === 'AUXILIAR';
  const toast = useToast();
  const queryClient = useQueryClient();
  const saveLock = useSubmitLock();
  const deleteLock = useSubmitLock();
  const [lossYear, setLossYear] = useState(String(ejercicio - 1));
  const [originalAmount, setOriginalAmount] = useState('');
  const [remainingAmount, setRemainingAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [formErrors, setFormErrors] = useState<{ year?: string; orig?: string; rem?: string }>({});

  const { data: losses = [], isLoading, isError, error, refetch } = useQuery<FiscalLossCarryforward[]>({
    queryKey: ['annual-tax-losses', companyId],
    queryFn: () => annualTaxClient.listFiscalLosses(companyId),
    enabled: Boolean(companyId) && tipoRegimenAnual !== 'PF_RESICO'
  });

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (isReadOnly) {
        throw new Error('Modo solo lectura: no es posible modificar pérdidas fiscales.');
      }
      const yr = Math.round(Number(lossYear));
      const orig = Number(originalAmount) || 0;
      const rem = remainingAmount.trim() ? Number(remainingAmount) : orig;
      return annualTaxClient.upsertFiscalLoss(companyId, {
        lossYear: yr,
        originalAmount: orig,
        appliedAmount: Math.max(0, orig - rem),
        remainingAmount: rem,
        inpcFirstUpdateMonth: 7,
        notes: notes.trim(),
        ejercicio
      });
    },
    onSuccess: (next) => {
      queryClient.setQueryData(['annual-tax-losses', companyId], next);
      void queryClient.invalidateQueries({ queryKey: ['annual-tax', companyId, ejercicio] });
      setOriginalAmount('');
      setRemainingAmount('');
      setNotes('');
      toast.success('Pérdida fiscal Art. 57 LISR guardada');
    },
    onError: (err: unknown) => {
      toast.error(toFriendlyErrorMessage(err, 'Error al guardar pérdida fiscal'));
    }
  });

  const deleteMutation = useMutation({
    mutationFn: async (lossId: string) => {
      if (isReadOnly) {
        throw new Error('Modo solo lectura: no es posible eliminar pérdidas fiscales.');
      }
      return annualTaxClient.deleteFiscalLoss(companyId, lossId, ejercicio);
    },
      onSuccess: (next) => {
      queryClient.setQueryData(['annual-tax-losses', companyId], next);
      void queryClient.invalidateQueries({ queryKey: ['annual-tax', companyId, ejercicio] });
      setConfirmDeleteId(null);
      toast.success('Pérdida fiscal eliminada');
    },
    onError: (err: unknown) => {
      toast.error(toFriendlyErrorMessage(err, 'Error al eliminar pérdida fiscal'));
    }
  });

  useEffect(() => {
    if (!saveMutation.isPending) saveLock.release();
  }, [saveMutation.isPending, saveLock]);

  useEffect(() => {
    if (!deleteMutation.isPending) deleteLock.release();
  }, [deleteMutation.isPending, deleteLock]);

  if (tipoRegimenAnual === 'PF_RESICO') return null;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (isReadOnly || saveMutation.isPending) return;
    const yr = Math.round(Number(lossYear));
    const orig = Number(originalAmount);
    const rem = remainingAmount.trim() ? Number(remainingAmount) : orig;
    const nextErrors: { year?: string; orig?: string; rem?: string } = {};
    if (!Number.isInteger(yr) || yr < 2000 || yr >= ejercicio) {
      nextErrors.year = `Año entre 2000 y ${ejercicio - 1}.`;
    }
    if (!Number.isFinite(orig) || orig <= 0) {
      nextErrors.orig = 'Captura un monto mayor a $0.00.';
    }
    if (!Number.isFinite(rem) || rem < 0 || (Number.isFinite(orig) && orig > 0 && rem > orig)) {
      nextErrors.rem = 'Debe ser entre $0.00 y la pérdida original.';
    }
    if (Object.keys(nextErrors).length > 0) {
      setFormErrors(nextErrors);
      return;
    }
    setFormErrors({});
    if (!saveLock.tryAcquire()) return;
    saveMutation.mutate();
  };

  return {
    ejercicio, isReadOnly, deleteLock, lossYear, setLossYear, originalAmount,
    setOriginalAmount, remainingAmount, setRemainingAmount, notes, setNotes, confirmDeleteId,
    setConfirmDeleteId, formErrors, setFormErrors, losses, isLoading, isError, error, refetch,
    saveMutation, deleteMutation, handleSubmit
  };
}

export function DeclaracionAnualLossesCard(props: DeclaracionAnualLossesCardProps) {
  const estado = usePerdidasAnuales(props);
  return estado && <TablaPerdidasAnuales {...estado} />;
}
