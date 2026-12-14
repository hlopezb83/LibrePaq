import { BookmarkCheck, Plus } from 'lucide-react';
import { AlertBanner, Button, FormField, InlineConfirm, Input, ModalShell, SegmentedControl, Select } from '../../components/ui';
import type { PolizaType } from '../../shared/types';
import { createBlankTemplateDraftRow } from './polizaTemplateHelpers';
import { PolizaTemplateBalanceSummary, PolizaTemplateRow } from './PolizaTemplateRow';
import { PolizaTemplatesSavedList } from './PolizaTemplatesSavedList';
import type { usePlantillasPoliza } from './PolizaTemplatesModal';

export function DialogoPlantillas(estado: ReturnType<typeof usePlantillasPoliza>) {
  const {
    isOpen, onClose, templates, onApplyTemplate, isWriteBlocked, dialogRef, activeSegments,
    validAffectable, editingId, name, setName, tipo, setTipo, conceptoDefault,
    setConceptoDefault, amountMode, formError, confirmDiscard, setConfirmDiscard,
    pendingEditTemplate, setPendingEditTemplate, rows, setRows, resetForm, saveMutation,
    deleteMutation, validation, handleSubmit, applyEditTemplate, startEdit, switchMode,
    isBusy, handleSafeClose
  } = estado;

  return (
    <ModalShell
      dialogRef={dialogRef}
      isOpen={isOpen}
      onClose={handleSafeClose}
      usePortal
      busy={isBusy}
      deferClose={true}
      maxWidth="4xl"
      titleId="poliza-templates-modal-title"
      closeLabel="Cerrar catálogo de pre-pólizas"
      icon={<BookmarkCheck className="w-5 h-5" aria-hidden="true" />}
      iconTone="blue"
      title="Pre-pólizas y Pólizas Recurrentes (CONTPAQi)"
      subtitle="Administra plantillas contables reutilizables y aplícalas en 1 clic al capturar una póliza."
      bodyClassName="space-y-4 scrollable-panel text-xs"
      footer={
        confirmDiscard ? (
          <InlineConfirm
            tone="danger"
            message="¿Descartar cambios de la plantilla?"
            confirmLabel="Sí, descartar"
            cancelLabel="Seguir editando"
            ariaLabel="Confirmar descarte de cambios de plantilla"
            onCancel={() => setConfirmDiscard(false)}
            onConfirm={() => {
              resetForm();
              onClose();
            }}
          />
        ) : (
          <Button variant="secondary" onClick={handleSafeClose} disabled={isBusy}>
            Cerrar
          </Button>
        )
      }
    >
      {isWriteBlocked && (
        <AlertBanner tone="info">Modo solo lectura o periodo bloqueado: solo puedes consultar pre-pólizas.</AlertBanner>
      )}

      {!isWriteBlocked && (
        <form onSubmit={handleSubmit} className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <FormField htmlFor="tpl-name" label="Nombre de la Pre-póliza" required className="sm:col-span-5">
              <Input id="tpl-name" size="sm" autoFocus required value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej. Renta Mensual Oficina" />
            </FormField>
            <FormField htmlFor="tpl-tipo" label="Tipo" required className="sm:col-span-2">
              <Select id="tpl-tipo" size="sm" value={tipo} onChange={(e) => setTipo(e.target.value as PolizaType)}>
                <option value="DIARIO">DIARIO</option>
                <option value="EGRESO">EGRESO</option>
                <option value="INGRESO">INGRESO</option>
                <option value="ORDEN">ORDEN</option>
              </Select>
            </FormField>
            <FormField htmlFor="tpl-concepto" label="Concepto predeterminado" className="sm:col-span-5">
              <Input id="tpl-concepto" size="sm" value={conceptoDefault} onChange={(e) => setConceptoDefault(e.target.value)} placeholder="Ej. Pago de renta mensual..." />
            </FormField>
          </div>

          <div className="space-y-1.5">
            {formError && <AlertBanner tone="danger">{formError}</AlertBanner>}
            {validation.missingAccountCodes.length > 0 && (
              <AlertBanner tone="warning">
                Cuentas no encontradas o no afectables: {Array.from(new Set(validation.missingAccountCodes.filter(Boolean))).join(', ') || 'sin seleccionar'}. Selecciona manualmente una cuenta afectable antes de guardar.
              </AlertBanner>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-slate-700">Partidas de la plantilla</span>
              <div className="flex flex-wrap items-center gap-2">
                <SegmentedControl
                  ariaLabel="Modo de captura de partidas"
                  size="sm"
                  value={amountMode}
                  onChange={switchMode}
                  options={[
                    { id: 'FIXED', label: 'Importe ($)' },
                    { id: 'PCT', label: 'Porcentaje (%)' }
                  ]}
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  title="Agregar partida a la pre-póliza"
                  leftIcon={<Plus className="w-3 h-3" aria-hidden="true" />}
                  onClick={() => setRows((prev) => [...prev, createBlankTemplateDraftRow()])}
                >
                  Partida
                </Button>
              </div>
            </div>
            {rows.map((row, idx) => (
              <PolizaTemplateRow
                key={row.id}
                idx={idx}
                row={row}
                rowsCount={rows.length}
                amountMode={amountMode}
                validAffectable={validAffectable}
                activeSegments={activeSegments}
                onChangeRow={(rowIdx, updater) =>
                  setRows((prev) => prev.map((it, i) => (i === rowIdx ? { ...updater(it), id: it.id } : it)))
                }
                onRemoveRow={(rowIdx) => setRows((prev) => prev.filter((_, i) => i !== rowIdx))}
              />
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/80">
            <PolizaTemplateBalanceSummary amountMode={amountMode} validation={validation} />
            <div className="flex items-center justify-end gap-2 ml-auto">
              {editingId && <Button type="button" variant="secondary" size="sm" onClick={resetForm}>Cancelar edición</Button>}
              <Button
                type="submit"
                variant="primary"
                size="sm"
                loading={saveMutation.isPending}
                disabled={saveMutation.isPending || !name.trim()}
                title={!name.trim() ? 'Captura un nombre para guardar la pre-póliza' : 'Guardar pre-póliza recurrente'}
              >
                {editingId ? 'Actualizar Pre-póliza' : 'Guardar Pre-póliza'}
              </Button>
            </div>
          </div>
        </form>
      )}

      {pendingEditTemplate && (
        <div className="flex justify-end">
          <InlineConfirm
            tone="warning"
            message={`¿Descartar los cambios actuales para editar "${pendingEditTemplate.name}"?`}
            confirmLabel="Sí, cambiar"
            cancelLabel="Cancelar"
            ariaLabel={`Confirmar cambio de plantilla a ${pendingEditTemplate.name}`}
            onCancel={() => setPendingEditTemplate(null)}
            onConfirm={() => applyEditTemplate(pendingEditTemplate)}
          />
        </div>
      )}

      <PolizaTemplatesSavedList
        templates={templates}
        isWriteBlocked={isWriteBlocked}
        deletingId={deleteMutation.isPending ? (deleteMutation.variables ?? null) : null}
        onUse={(tpl) => {
          onClose();
          onApplyTemplate(tpl);
        }}
        onEdit={startEdit}
        onDelete={(id) => deleteMutation.mutate(id)}
      />
    </ModalShell>
  );
}
