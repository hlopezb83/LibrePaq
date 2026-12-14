import { BookMarked, Plus, RefreshCw } from 'lucide-react';
import { AlertBanner, Button, EmptyState, SectionCard, StatusBadge } from '../../components/ui';
import { AccountingRuleRow } from './AccountingRuleRow';
import type { useReglasContables } from './AccountingRulesCard';
import { CriteriosRegla } from './CriteriosRegla';

export function FormularioReglasContables(estado: ReturnType<typeof useReglasContables>) {
  const {
    isReadOnly, confirmDeleteRuleId, setConfirmDeleteRuleId, rules, isLoading, isError, error,
    refetch, createMutation, deleteMutation, addDisabled, addDisabledReason, handleSubmit
  } = estado;

  return (
    <SectionCard as="div" className="p-0! overflow-x-clip" bodyClassName="mt-0!">
      <div className="p-5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-xl bg-blue-50 border border-blue-200 text-blue-700 flex items-center justify-center shrink-0">
            <BookMarked className="w-4 h-4" aria-hidden="true" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900">Reglas Contables por RFC / ClaveProdServ y No Deducibles (801)</h3>
            <p className="text-xs text-slate-600">Asigna cuentas automáticas y % de deducibilidad (Art. 28 LISR) al contabilizar CFDI.</p>
          </div>
        </div>
        <StatusBadge tone="blue" shape="pill">
          {rules.length} {rules.length === 1 ? 'regla activa' : 'reglas activas'}
        </StatusBadge>
      </div>

      <form onSubmit={handleSubmit} className="p-5 border-b border-slate-200 bg-slate-50/40 space-y-3">
        <CriteriosRegla estado={estado} />
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <span className="text-[11px] text-slate-600">
            Precedencia: <strong>RFC</strong> &gt; <strong>ClaveProdServ</strong> &gt; <strong>Uso CFDI</strong>. Prioridad: <strong>menor número = mayor prioridad</strong> (ej. 10 antes que 20). Deducibilidad &lt; 100% envía diferencia + IVA a cuenta 801.
          </span>
          <Button
            type="submit"
            variant="primary"
            disabled={addDisabled}
            loading={createMutation.isPending}
            title={addDisabledReason}
            leftIcon={<Plus className="w-3.5 h-3.5" aria-hidden="true" />}
            className="self-start sm:self-auto"
          >
            {createMutation.isPending ? 'Guardando...' : 'Agregar Regla'}
          </Button>
        </div>
      </form>

      <div className="divide-y divide-slate-200 max-h-80 overflow-y-auto">
        {isError ? (
          <div className="p-4">
            <AlertBanner
              tone="danger"
              action={
                <Button variant="danger" size="sm" leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />} onClick={() => void refetch()}>
              Reintentar
            </Button>
              }
            >
              {error instanceof Error ? error.message : 'Error al cargar las reglas contables.'}
            </AlertBanner>
          </div>
        ) : isLoading ? (
          <div role="status" aria-live="polite" aria-busy="true" className="p-5 text-xs text-slate-600 text-center">
            Cargando reglas contables...
          </div>
        ) : rules.length === 0 ? (
          <EmptyState
            icon={<BookMarked className="w-5 h-5" aria-hidden="true" />}
            tone="slate"
            title="Sin reglas contables registradas"
            description="Activa «Recordar regla contable» al contabilizar un CFDI o agrega una arriba."
          />
        ) : (
          rules.map((rule) => (
            <AccountingRuleRow
              key={rule.id}
              rule={rule}
              isReadOnly={isReadOnly}
              isConfirmingDelete={confirmDeleteRuleId === rule.id}
              isDeleting={deleteMutation.isPending}
              onRequestDelete={setConfirmDeleteRuleId}
              onCancelDelete={() => setConfirmDeleteRuleId(null)}
              onConfirmDelete={(id) => deleteMutation.mutate(id)}
            />
          ))
        )}
      </div>
    </SectionCard>
  );
}
