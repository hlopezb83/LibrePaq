import { Loader2, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { AlertBanner, Button, EmptyState, FormField, IconButton, InlineConfirm, Input, SectionCard, StatusBadge, TableShell } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { computeArt57LossCarryforwards } from '../../shared/engine/annual-tax-balances.helper';
import type { usePerdidasAnuales } from './DeclaracionAnualLossesCard';

export function TablaPerdidasAnuales(estado: NonNullable<ReturnType<typeof usePerdidasAnuales>>) {
  const {
    ejercicio, isReadOnly, deleteLock, lossYear, setLossYear, originalAmount,
    setOriginalAmount, remainingAmount, setRemainingAmount, notes, setNotes, confirmDeleteId,
    setConfirmDeleteId, formErrors, setFormErrors, losses, isLoading, isError, error, refetch,
    saveMutation, deleteMutation, handleSubmit
  } = estado;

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
