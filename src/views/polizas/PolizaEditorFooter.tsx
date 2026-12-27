import React, { useEffect, useState } from 'react';
import { ControlesPieEditor } from './ControlesPieEditor';

interface PolizaEditorFooterProps {
  isBalanced: boolean;
  totalCargos: number;
  totalAbonos: number;
  difference: number;
  missingAccountCount?: number;
  classificationPending?: boolean;
  isPendingSave: boolean;
  isPeriodLocked: boolean;
  editingPolizaId: string | null;
  submitButtonRef: React.RefObject<HTMLButtonElement | null>;
  autoBalanceDifference: () => void;
  onSaveAsTemplate?: (name: string) => Promise<void>;
  isSavingTemplate?: boolean;
  confirmDiscard?: boolean;
  onConfirmDiscard?: () => void;
  onCancelDiscard?: () => void;
  onCancel: () => void;
}

export function usePieEditor({
  isBalanced,
  totalCargos,
  totalAbonos,
  difference,
  missingAccountCount = 0,
  classificationPending = false,
  isPendingSave,
  isPeriodLocked,
  editingPolizaId,
  submitButtonRef,
  autoBalanceDifference,
  onSaveAsTemplate,
  isSavingTemplate = false,
  confirmDiscard,
  onConfirmDiscard,
  onCancelDiscard,
  onCancel
}: PolizaEditorFooterProps) {
  const [namingTemplate, setNamingTemplate] = useState(false);
  const [templateName, setTemplateName] = useState('');
  useEffect(() => {
    setNamingTemplate(false);
    setTemplateName('');
  }, [editingPolizaId]);
  const isEmpty = totalCargos === 0 && totalAbonos === 0;
  const isRealDiscrepancy = !isBalanced && !isEmpty;

  const handleSaveTemplate = async () => {
    if (!onSaveAsTemplate || isPendingSave || isSavingTemplate || !templateName.trim()) return;
    try {
      await onSaveAsTemplate(templateName.trim());
      setTemplateName('');
      setNamingTemplate(false);
    } catch {
      // Error already notified by mutation/caller; keep inline input open
    }
  };

  return {
    isBalanced, totalCargos, totalAbonos, difference, missingAccountCount, classificationPending, isPendingSave,
    isPeriodLocked, editingPolizaId, submitButtonRef, autoBalanceDifference, onSaveAsTemplate,
    isSavingTemplate, confirmDiscard, onConfirmDiscard, onCancelDiscard, onCancel,
    namingTemplate, setNamingTemplate, templateName, setTemplateName, isEmpty,
    isRealDiscrepancy, handleSaveTemplate
  };
}

export function PolizaEditorFooter(props: PolizaEditorFooterProps) {
  const estado = usePieEditor(props);
  return <ControlesPieEditor {...estado} />;
}
