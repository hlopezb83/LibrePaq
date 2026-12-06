import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookmarkCheck, Plus } from 'lucide-react';
import { AlertBanner, Button, FormField, InlineConfirm, Input, ModalShell, SegmentedControl, Select } from '../../components/ui';
import { useOptionalCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { ronda11Client } from '../../lib/clients/templates-segments.client';
import type { Account, BusinessSegment, PolizaTemplate, PolizaType } from '../../shared/types';
import {
  createBlankTemplateDraftRow,
  createInitialTemplateDraftRows,
  stripTemplateDraftIds,
  toTemplateDraftRows,
  validatePolizaTemplateDraft,
  type TemplateDraftRow
} from './polizaTemplateHelpers';
import { PolizaTemplateBalanceSummary, PolizaTemplateRow } from './PolizaTemplateRow';
import { PolizaTemplatesSavedList } from './PolizaTemplatesSavedList';

interface PolizaTemplatesModalProps {
  isOpen: boolean; onClose: () => void; companyId: string; isWriteBlocked: boolean;
  templates: PolizaTemplate[]; affectableAccounts: Account[]; businessSegments?: BusinessSegment[];
  onApplyTemplate: (tpl: PolizaTemplate) => void;
}

export function PolizaTemplatesModal({
  isOpen, onClose, companyId, isWriteBlocked: isWriteBlockedProp, templates, affectableAccounts, businessSegments, onApplyTemplate
}: PolizaTemplatesModalProps) {
  const companyCtx = useOptionalCompany();
  const isWriteBlocked = isWriteBlockedProp || (companyCtx ? !companyCtx.canManageFiscalConfig : false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const queryClient = useQueryClient();
  const toast = useToast();
  const { data: fetchedSegments = [] } = useQuery({
    queryKey: ['business-segments', companyId],
    queryFn: () => ronda11Client.listBusinessSegments(companyId),
    enabled: isOpen && Boolean(companyId) && businessSegments === undefined
  });
  const activeSegments = useMemo(
    () => (businessSegments ?? fetchedSegments).filter((s) => s.isActive !== false),
    [businessSegments, fetchedSegments]
  );

  const validAffectable = useMemo(
    () => affectableAccounts.filter((a) => a.isAffectable),
    [affectableAccounts]
  );

  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [tipo, setTipo] = useState<PolizaType>('DIARIO');
  const [conceptoDefault, setConceptoDefault] = useState('');
  const [amountMode, setAmountMode] = useState<'FIXED' | 'PCT'>('FIXED');
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [pendingEditTemplate, setPendingEditTemplate] = useState<PolizaTemplate | null>(null);
  const [rows, setRows] = useState<TemplateDraftRow[]>(() =>
    createInitialTemplateDraftRows(validAffectable)
  );

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setTipo('DIARIO');
    setConceptoDefault('');
    setAmountMode('FIXED');
    setFormError(null);
    setConfirmDiscard(false);
    setPendingEditTemplate(null);
    setRows(createInitialTemplateDraftRows(validAffectable));
  };

  useEffect(() => {
    if (isOpen) {
      setConfirmDiscard(false);
      setPendingEditTemplate(null);
    }
  }, [isOpen]);

  const prevCompanyIdRef = useRef(companyId);
  useEffect(() => {
    if (prevCompanyIdRef.current !== companyId) {
      prevCompanyIdRef.current = companyId;
      resetForm();
    }
  }, [companyId]);

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['poliza-templates', companyId] });

  const saveMutation = useMutation({
    mutationFn: () => {
      const cleanRows = stripTemplateDraftIds(rows);
      if (editingId) {
        return ronda11Client.updatePolizaTemplate(editingId, {
          companyId, name, tipo, conceptoDefault, movementsJson: cleanRows
        });
      }
      return ronda11Client.createPolizaTemplate({
        companyId, name, tipo, conceptoDefault, movementsJson: cleanRows
      });
    },
    onSuccess: (saved) => {
      toast.success(`Pre-póliza "${saved.name}" guardada`);
      resetForm();
      invalidate();
    },
    onError: (err: unknown) =>
      toast.error(toFriendlyErrorMessage(err, 'No fue posible guardar la pre-póliza.'))
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => ronda11Client.deletePolizaTemplate(id, companyId),
    onSuccess: () => {
      toast.success('Pre-póliza eliminada');
      if (editingId) resetForm();
      invalidate();
    },
    onError: (err: unknown) =>
      toast.error(toFriendlyErrorMessage(err, 'No fue posible eliminar la pre-póliza.'))
  });

  const validation = useMemo(
    () => validatePolizaTemplateDraft({ name, rows, affectableAccounts: validAffectable }),
    [name, rows, validAffectable]
  );

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (isWriteBlocked) return;
    if (!validation.isValid) {
      setFormError(validation.error);
      return;
    }
    setFormError(null);
    saveMutation.mutate();
  };

  const applyEditTemplate = (t: PolizaTemplate) => {
    setEditingId(t.id);
    setName(t.name);
    setTipo(t.tipo);
    setConceptoDefault(t.conceptoDefault);
    setFormError(null);
    setPendingEditTemplate(null);
    const hasPct = t.movementsJson.some((m) => Number(m.cargoPct || 0) > 0 || Number(m.abonoPct || 0) > 0);
    setAmountMode(hasPct ? 'PCT' : 'FIXED');
    setRows(t.movementsJson.length > 0 ? toTemplateDraftRows(t.movementsJson) : []);
  };

  const startEdit = (t: PolizaTemplate) => {
    if (isDirty && editingId !== t.id) {
      setPendingEditTemplate(t);
      return;
    }
    applyEditTemplate(t);
  };

  const switchMode = (nextMode: 'FIXED' | 'PCT') => {
    setAmountMode(nextMode);
    setRows((prev) =>
      prev.map((r) =>
        nextMode === 'PCT'
          ? { ...r, cargoFixed: 0, abonoFixed: 0, cargoPct: r.cargoPct ?? 0, abonoPct: r.abonoPct ?? 0 }
          : { ...r, cargoPct: 0, abonoPct: 0, cargoFixed: r.cargoFixed ?? 0, abonoFixed: r.abonoFixed ?? 0 }
      )
    );
  };

  const isBusy = saveMutation.isPending || deleteMutation.isPending;
  const isDirty = Boolean(
    !isWriteBlocked &&
      (editingId !== null || name.trim() !== '' || conceptoDefault.trim() !== '' || rows.length > 2)
  );

  const handleSafeClose = () => {
    if (isBusy) return;
    if (confirmDiscard) {
      requestAnimationFrame(() =>
        dialogRef.current?.querySelector<HTMLButtonElement>('[role="alertdialog"] button')?.focus()
      );
      return;
    }
    if (isDirty) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  };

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
