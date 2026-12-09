import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { AlertBanner, Button, EmptyState, FormField, IconButton, InlineConfirm, Input, SectionCard, StatusBadge, TableShell } from '../../components/ui';
import { useCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { annualTaxClient } from '../../lib/annual-tax-client';
import { formatCurrency } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { computeArt57LossCarryforwards } from '../../shared/engine/annual-tax-balances.helper';
import type { AnnualTaxRegimeType } from '../../shared/types/annual-tax.types';
import type { FiscalLossCarryforward } from '../../shared/types/fiscal-annual.types';

export { exportDeclaracionAnualXlsx } from './declaracionAnualExcelExport';

interface DeclaracionAnualLossesCardProps {
  companyId: string;
  ejercicio: number;
  tipoRegimenAnual: AnnualTaxRegimeType;
  isReadOnly?: boolean;
}

export function DeclaracionAnualLossesCard({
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

  return (
    <SectionCard bodyClassName="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5">
        <div>
          <h3 className="text-sm font-bold text-slate-900">
            Pérdidas Fiscales por Año de Origen (Art. 57 LISR · 10 años)
          </h3>
          <p className="text-xs text-slate-600">
            Actualización automática con INPC hasta junio de {ejercicio} y aplicación PEPS (más antigua primero) contra utilidad fiscal.
          </p>
        </div>
        <StatusBadge tone="slate">{losses.length} año(s) registrado(s)</StatusBadge>
      </div>

      {!isReadOnly && (
        <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-5 gap-2 items-start no-print">
          <FormField htmlFor="loss-year-input" label="Año Origen" error={formErrors.year}>
            <Input
              id="loss-year-input"
              size="sm"
              type="number"
              inputMode="numeric"
              min={2000}
              max={ejercicio - 1}
              aria-invalid={Boolean(formErrors.year) || undefined}
              value={lossYear}
              onWheel={(e) => e.currentTarget.blur()}
              onChange={(e) => { setLossYear(e.target.value); setFormErrors((p) => ({ ...p, year: undefined })); }}
              className="font-mono tabular-nums text-right"
            />
          </FormField>
          <FormField htmlFor="loss-orig-input" label="Pérdida Original" error={formErrors.orig}>
            <Input
              id="loss-orig-input"
              size="sm"
              type="number"
              inputMode="decimal"
              step="0.01"
              min={0}
              placeholder="0.00"
              aria-invalid={Boolean(formErrors.orig) || undefined}
              value={originalAmount}
              onWheel={(e) => e.currentTarget.blur()}
              onChange={(e) => { setOriginalAmount(e.target.value); setFormErrors((p) => ({ ...p, orig: undefined, rem: undefined })); }}
              className="font-mono tabular-nums text-right"
            />
          </FormField>
          <FormField htmlFor="loss-rem-input" label="Pendiente Nominal" error={formErrors.rem}>
            <Input
              id="loss-rem-input"
              size="sm"
              type="number"
              inputMode="decimal"
              step="0.01"
              min={0}
              placeholder="Igual original"
              aria-invalid={Boolean(formErrors.rem) || undefined}
              value={remainingAmount}
              onWheel={(e) => e.currentTarget.blur()}
              onChange={(e) => { setRemainingAmount(e.target.value); setFormErrors((p) => ({ ...p, rem: undefined })); }}
              className="font-mono tabular-nums text-right"
            />
          </FormField>
          <FormField htmlFor="loss-notes-input" label="Notas">
            <Input id="loss-notes-input" size="sm" type="text" placeholder="Opcional" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </FormField>
          <div className="sm:pt-5">
            <Button type="submit" size="sm" variant="primary" loading={saveMutation.isPending} leftIcon={<Plus className="w-3.5 h-3.5" aria-hidden="true" />}>
              Agregar / Actualizar
            </Button>
          </div>
        </form>
      )}

      {isLoading ? (
        <div role="status" aria-live="polite" aria-busy="true" className="py-4 text-xs text-slate-600 flex items-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-blue-700" aria-hidden="true" />
          <span>Cargando pérdidas fiscales registradas...</span>
        </div>
      ) : isError ? (
        <AlertBanner
          tone="danger"
          liveMode="alert"
          action={
            <Button variant="secondary" size="sm" onClick={() => void refetch()} leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}>
              Reintentar
            </Button>
          }
        >
          {toFriendlyErrorMessage(error, 'No se pudieron cargar las pérdidas fiscales.')}
        </AlertBanner>
      ) : losses.length === 0 ? (
        <EmptyState
          tone="slate"
          title="Sin pérdidas fiscales registradas"
          description="Aún no hay pérdidas fiscales de ejercicios anteriores por amortizar (Art. 57 LISR)."
        />
      ) : (
        <TableShell caption="Pérdidas fiscales por amortizar conforme al Art. 57 LISR" tableClassName="text-xs">
          <thead className="bg-slate-50 text-slate-700 border-b border-slate-200">
            <tr>
              <th scope="col" className="py-1.5 px-2 text-left">Año</th>
              <th scope="col" className="py-1.5 px-2 text-left">Vigencia (10 años)</th>
              <th scope="col" className="py-1.5 px-2 text-right">Original</th>
              <th scope="col" className="py-1.5 px-2 text-right">Pendiente Nominal</th>
              <th scope="col" className="py-1.5 px-2 text-right">Actualizada Art. 57</th>
              {!isReadOnly && <th scope="col" className="py-1.5 px-2 text-right no-print">Acción</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {losses.map((l) => {
              const age = ejercicio - l.lossYear;
              const expired = age > 10 || l.lossYear >= ejercicio;
              const upd = expired ? 0 : computeArt57LossCarryforwards([l], ejercicio, Number.MAX_SAFE_INTEGER).actualizadasCents / 100;
              return (
                <tr key={l.id}>
                  <td className="py-1.5 px-2 font-mono font-bold tabular-nums">{l.lossYear}</td>
                  <td className="py-1.5 px-2">
                    <StatusBadge tone={expired ? 'red' : 'emerald'} shape="tag">
                      {expired ? 'Expirada (>10 años)' : `Vigente (${10 - age} años)`}
                    </StatusBadge>
                  </td>
                  <td className="py-1.5 px-2 text-right font-mono tabular-nums">{formatCurrency(l.originalAmount)}</td>
                  <td className="py-1.5 px-2 text-right font-mono tabular-nums">{formatCurrency(l.remainingAmount)}</td>
                  <td className="py-1.5 px-2 text-right font-mono font-semibold tabular-nums text-blue-900">{formatCurrency(upd)}</td>
                  {!isReadOnly && (
                    <td className="py-1.5 px-2 text-right no-print">
                      {confirmDeleteId === l.id ? (
                        <InlineConfirm
                          message="¿Eliminar?"
                          confirmLabel="Eliminar"
                          ariaLabel={`Confirmar eliminación de pérdida fiscal ${l.lossYear}`}
                          busy={deleteMutation.isPending}
                          onCancel={() => setConfirmDeleteId(null)}
                          onConfirm={() => {
                            if (deleteMutation.isPending || !deleteLock.tryAcquire()) return;
                            deleteMutation.mutate(l.id);
                          }}
                        />
                      ) : (
                        <IconButton
                          size="sm"
                          variant="ghost"
                          ariaLabel={`Eliminar pérdida fiscal ${l.lossYear}`}
                          onClick={() => setConfirmDeleteId(l.id)}
                          className="text-red-700 hover:bg-red-50"
                          icon={<Trash2 className="w-3.5 h-3.5" aria-hidden="true" />}
                        />
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </TableShell>
      )}
    </SectionCard>
  );
}
