import { useMemo, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { BookmarkCheck, Plus, X } from 'lucide-react';
import { AlertBanner, Button, FormField, IconButton, Input, ModalShell, SegmentedControl, Select } from '../../components/ui';
import { useToast } from '../../context/ToastContext';
import { ronda11Client } from '../../lib/supabase/supabase-ronda11';
import type { Account, PolizaTemplate, PolizaTemplateMovement, PolizaType } from '../../shared/types';
import { validatePolizaTemplateDraft } from './polizaTemplateHelpers';
import { PolizaTemplatesSavedList } from './PolizaTemplatesSavedList';

interface PolizaTemplatesModalProps {
  isOpen: boolean;
  onClose: () => void;
  companyId: string;
  isWriteBlocked: boolean;
  templates: PolizaTemplate[];
  affectableAccounts: Account[];
  onApplyTemplate: (tpl: PolizaTemplate) => void;
}

export function PolizaTemplatesModal({
  isOpen,
  onClose,
  companyId,
  isWriteBlocked,
  templates,
  affectableAccounts,
  onApplyTemplate
}: PolizaTemplatesModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const queryClient = useQueryClient();
  const toast = useToast();

  const validAffectable = useMemo(
    () => affectableAccounts.filter((a) => a.isAffectable),
    [affectableAccounts]
  );
  const validAffectableCodes = useMemo(
    () => new Set(validAffectable.map((a) => a.code)),
    [validAffectable]
  );

  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [tipo, setTipo] = useState<PolizaType>('DIARIO');
  const [conceptoDefault, setConceptoDefault] = useState('');
  const [amountMode, setAmountMode] = useState<'FIXED' | 'PCT'>('FIXED');
  const [formError, setFormError] = useState<string | null>(null);
  const [rows, setRows] = useState<PolizaTemplateMovement[]>(() => [
    { accountCode: validAffectable[0]?.code || '601-01-003', concepto: '', cargoFixed: 1000, abonoFixed: 0 },
    { accountCode: validAffectable[1]?.code || '102-01-001', concepto: '', cargoFixed: 0, abonoFixed: 1000 }
  ]);

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setTipo('DIARIO');
    setConceptoDefault('');
    setAmountMode('FIXED');
    setFormError(null);
    setRows([
      { accountCode: validAffectable[0]?.code || '601-01-003', concepto: '', cargoFixed: 1000, abonoFixed: 0 },
      { accountCode: validAffectable[1]?.code || '102-01-001', concepto: '', cargoFixed: 0, abonoFixed: 1000 }
    ]);
  };

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['poliza-templates', companyId] });

  const saveMutation = useMutation({
    mutationFn: () => {
      if (editingId) {
        return ronda11Client.updatePolizaTemplate(editingId, {
          companyId, name, tipo, conceptoDefault, movementsJson: rows
        });
      }
      return ronda11Client.createPolizaTemplate({
        companyId, name, tipo, conceptoDefault, movementsJson: rows
      });
    },
    onSuccess: (saved) => {
      toast.success(`Pre-póliza "${saved.name}" guardada`);
      resetForm();
      invalidate();
    },
    onError: (err: Error) => toast.error(err.message)
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => ronda11Client.deletePolizaTemplate(id, companyId),
    onSuccess: () => {
      toast.success('Pre-póliza eliminada');
      if (editingId) resetForm();
      invalidate();
    },
    onError: (err: Error) => toast.error(err.message)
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

  const startEdit = (t: PolizaTemplate) => {
    setEditingId(t.id);
    setName(t.name);
    setTipo(t.tipo);
    setConceptoDefault(t.conceptoDefault);
    setFormError(null);
    const hasPct = t.movementsJson.some((m) => Number(m.cargoPct || 0) > 0 || Number(m.abonoPct || 0) > 0);
    setAmountMode(hasPct ? 'PCT' : 'FIXED');
    setRows(t.movementsJson.length > 0 ? t.movementsJson : []);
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

  if (!isOpen) return null;

  const isBusy = saveMutation.isPending || deleteMutation.isPending;

  return (
    <ModalShell
      dialogRef={dialogRef}
      isOpen={isOpen}
      onClose={onClose}
      usePortal
      busy={isBusy}
      maxWidth="4xl"
      titleId="poliza-templates-modal-title"
      closeLabel="Cerrar catálogo de pre-pólizas"
      icon={<BookmarkCheck className="w-5 h-5" aria-hidden="true" />}
      iconTone="blue"
      title="Pre-pólizas y Pólizas Recurrentes (CONTPAQi)"
      subtitle="Administra plantillas contables reutilizables y aplícalas en 1 clic al capturar una póliza."
      bodyClassName="space-y-4 scrollable-panel text-xs"
      footer={<Button variant="secondary" onClick={onClose} disabled={isBusy}>Cerrar</Button>}
    >
      {isWriteBlocked && (
        <AlertBanner tone="info">Modo solo lectura o periodo bloqueado: solo puedes consultar pre-pólizas.</AlertBanner>
      )}

      {!isWriteBlocked && (
        <form onSubmit={handleSubmit} className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <FormField htmlFor="tpl-name" label="Nombre de la Pre-póliza" required className="sm:col-span-5">
              <Input id="tpl-name" size="sm" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej. Renta Mensual Oficina" />
            </FormField>
            <FormField htmlFor="tpl-tipo" label="Tipo" required className="sm:col-span-2">
              <Select id="tpl-tipo" size="sm" value={tipo} onChange={(e) => setTipo(e.target.value as PolizaType)}>
                <option value="DIARIO">DIARIO</option>
                <option value="EGRESO">EGRESO</option>
                <option value="INGRESO">INGRESO</option>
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
                  leftIcon={<Plus className="w-3 h-3" aria-hidden="true" />}
                  onClick={() => setRows((prev) => [...prev, { accountCode: '', concepto: '', cargoFixed: 0, abonoFixed: 0, cargoPct: 0, abonoPct: 0 }])}
                >
                  Partida
                </Button>
              </div>
            </div>
            {rows.map((r, idx) => {
              const isMissingAcc = !r.accountCode || !validAffectableCodes.has(r.accountCode);
              const cargoVal = amountMode === 'PCT' ? (r.cargoPct ?? 0) : (r.cargoFixed ?? 0);
              const abonoVal = amountMode === 'PCT' ? (r.abonoPct ?? 0) : (r.abonoFixed ?? 0);
              return (
                <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                  <Select
                    size="sm"
                    containerClassName="sm:col-span-4"
                    aria-label={`Cuenta plantilla partida ${idx + 1}`}
                    value={r.accountCode}
                    onChange={(e) => setRows((prev) => prev.map((it, i) => (i === idx ? { ...it, accountCode: e.target.value } : it)))}
                    className={`font-mono text-[11px] ${isMissingAcc ? 'border-amber-500 bg-amber-50' : ''}`}
                  >
                    <option value="">-- Seleccionar cuenta afectable --</option>
                    {r.accountCode && !validAffectableCodes.has(r.accountCode) && (
                      <option value={r.accountCode} disabled>
                        ⚠ {r.accountCode} (No existe / no afectable)
                      </option>
                    )}
                    {validAffectable.map((a) => (
                      <option key={a.id} value={a.code}>{a.code} — {a.name}</option>
                    ))}
                  </Select>
                  <Input
                    type="text"
                    size="sm"
                    aria-label={`Concepto plantilla partida ${idx + 1}`}
                    placeholder="Concepto partida..."
                    value={r.concepto ?? ''}
                    onChange={(e) => setRows((prev) => prev.map((it, i) => (i === idx ? { ...it, concepto: e.target.value } : it)))}
                    className="sm:col-span-3 text-[11px]"
                  />
                  <Input
                    type="number"
                    size="sm"
                    inputMode="decimal"
                    step="0.01"
                    min="0"
                    onWheel={(e) => e.currentTarget.blur()}
                    aria-label={`${amountMode === 'PCT' ? 'Cargo %' : 'Cargo'} plantilla partida ${idx + 1}`}
                    placeholder={amountMode === 'PCT' ? 'Cargo %' : 'Cargo'}
                    value={cargoVal}
                    onChange={(e) => {
                      const val = Math.max(0, Number(e.target.value) || 0);
                      setRows((prev) =>
                        prev.map((it, i) =>
                          i === idx
                            ? amountMode === 'PCT'
                              ? { ...it, cargoPct: val, abonoPct: 0, cargoFixed: 0, abonoFixed: 0 }
                              : { ...it, cargoFixed: val, abonoFixed: 0, cargoPct: 0, abonoPct: 0 }
                            : it
                        )
                      );
                    }}
                    className="sm:col-span-2 text-right font-mono tabular-nums text-[11px]"
                  />
                  <Input
                    type="number"
                    size="sm"
                    inputMode="decimal"
                    step="0.01"
                    min="0"
                    onWheel={(e) => e.currentTarget.blur()}
                    aria-label={`${amountMode === 'PCT' ? 'Abono %' : 'Abono'} plantilla partida ${idx + 1}`}
                    placeholder={amountMode === 'PCT' ? 'Abono %' : 'Abono'}
                    value={abonoVal}
                    onChange={(e) => {
                      const val = Math.max(0, Number(e.target.value) || 0);
                      setRows((prev) =>
                        prev.map((it, i) =>
                          i === idx
                            ? amountMode === 'PCT'
                              ? { ...it, abonoPct: val, cargoPct: 0, cargoFixed: 0, abonoFixed: 0 }
                              : { ...it, abonoFixed: val, cargoFixed: 0, cargoPct: 0, abonoPct: 0 }
                            : it
                        )
                      );
                    }}
                    className="sm:col-span-2 text-right font-mono tabular-nums text-[11px]"
                  />
                  <div className="sm:col-span-1 flex justify-end sm:justify-center">
                    <IconButton
                      size="sm"
                      variant="ghost"
                      ariaLabel={`Quitar partida ${idx + 1}`}
                      disabled={rows.length <= 2}
                      title={rows.length <= 2 ? 'Se requieren al menos 2 partidas' : `Quitar partida ${idx + 1}`}
                      onClick={() => setRows((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-red-600 hover:bg-red-50"
                      icon={<X className="w-3.5 h-3.5" aria-hidden="true" />}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex items-center justify-end gap-2">
            {editingId && <Button type="button" variant="secondary" size="sm" onClick={resetForm}>Cancelar edición</Button>}
            <Button
              type="submit"
              variant="primary"
              size="sm"
              loading={saveMutation.isPending}
              disabled={saveMutation.isPending || !name.trim()}
              title={!name.trim() ? 'Captura un nombre para guardar la pre-póliza' : undefined}
            >
              {editingId ? 'Actualizar Pre-póliza' : 'Guardar Pre-póliza'}
            </Button>
          </div>
        </form>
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
