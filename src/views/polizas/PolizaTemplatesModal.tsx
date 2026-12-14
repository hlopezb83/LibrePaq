import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useOptionalCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { apiClient } from '../../lib/api-client';
import type { Account, BusinessSegment, PolizaTemplate, PolizaType } from '../../shared/types';
import { createInitialTemplateDraftRows, stripTemplateDraftIds, toTemplateDraftRows, validatePolizaTemplateDraft, type TemplateDraftRow } from './polizaTemplateHelpers';
import { DialogoPlantillas } from './DialogoPlantillas';

interface PolizaTemplatesModalProps {
  isOpen: boolean; onClose: () => void; companyId: string; isWriteBlocked: boolean;
  templates: PolizaTemplate[]; affectableAccounts: Account[]; businessSegments?: BusinessSegment[];
  onApplyTemplate: (tpl: PolizaTemplate) => void;
}

export function usePlantillasPoliza({
  isOpen, onClose, companyId, isWriteBlocked: isWriteBlockedProp, templates, affectableAccounts, businessSegments, onApplyTemplate
}: PolizaTemplatesModalProps) {
  const companyCtx = useOptionalCompany();
  const isWriteBlocked = isWriteBlockedProp || (companyCtx ? !companyCtx.canManageFiscalConfig : false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const queryClient = useQueryClient();
  const toast = useToast();
  const { data: fetchedSegments = [] } = useQuery({
    queryKey: ['business-segments', companyId],
    queryFn: () => apiClient.listBusinessSegments(companyId),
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
        return apiClient.updatePolizaTemplate(editingId, {
          companyId, name, tipo, conceptoDefault, movementsJson: cleanRows
        });
      }
      return apiClient.createPolizaTemplate({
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
    mutationFn: (id: string) => apiClient.deletePolizaTemplate(id, companyId),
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

  return {
    isOpen, onClose, templates, onApplyTemplate, isWriteBlocked, dialogRef, activeSegments,
    validAffectable, editingId, name, setName, tipo, setTipo, conceptoDefault,
    setConceptoDefault, amountMode, formError, confirmDiscard, setConfirmDiscard,
    pendingEditTemplate, setPendingEditTemplate, rows, setRows, resetForm, saveMutation,
    deleteMutation, validation, handleSubmit, applyEditTemplate, startEdit, switchMode,
    isBusy, handleSafeClose
  };
}

export function PolizaTemplatesModal(props: PolizaTemplatesModalProps) {
  const estado = usePlantillasPoliza(props);
  return <DialogoPlantillas {...estado} />;
}
