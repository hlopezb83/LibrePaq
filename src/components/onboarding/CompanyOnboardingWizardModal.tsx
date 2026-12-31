import React, { useEffect, useRef, useState } from 'react';
import { apiClient } from '../../lib/api-client';
import { useToast } from '../../context/ToastContext';
import { useUnsavedChangesGuard } from '../../hooks/useUnsavedChangesGuard';
import type { Company } from '../../shared/types';
import { useCompanyOnboardingWizard } from './useCompanyOnboardingWizard';
import { AsistenteDeAlta } from './AsistenteDeAlta';

interface CompanyOnboardingWizardModalProps {
  dialogRef: React.RefObject<HTMLDialogElement | null>;
  isOpen: boolean;
  onClose?: () => void;
  onCompanyCreated: (companyId: string, company?: Company) => void;
}

export function useAsistenteDeAlta({
  dialogRef,
  isOpen,
  onClose,
  onCompanyCreated
}: CompanyOnboardingWizardModalProps) {
  const toast = useToast();
  const [replaceBaseCatalog, setReplaceBaseCatalog] = useState(false);
  const replaceBaseCatalogRef = useRef(false);
  const createOpeningEntryRef = useRef(false);
  const catalogPresetRef = useRef<'SAT_STANDARD' | 'RESICO_SIMPLIFIED' | 'CUSTOM'>('SAT_STANDARD');

  const handleWrappedCompanyCreated = async (companyId: string, company?: Company) => {
    const shouldClearBase =
      catalogPresetRef.current === 'CUSTOM' &&
      replaceBaseCatalogRef.current &&
      !createOpeningEntryRef.current;
    if (shouldClearBase) {
      try {
        await apiClient.replaceCompanyCatalog(companyId, []);
      } catch {
        toast.warning(
          'Empresa creada, pero no se pudo limpiar el catálogo base automáticamente. Puedes ajustarlo en Catálogo de Cuentas.'
        );
      }
    }
    setReplaceBaseCatalog(false);
    setConfirmDiscard(false);
    onClose?.();
    onCompanyCreated(companyId, company);
  };

  const { isCodigoPostalValid: _isCodigoPostalValid, ...alta } = useCompanyOnboardingWizard({
    dialogRef,
    onCompanyCreated: (cid, comp) => handleWrappedCompanyCreated(cid, comp)
  });
  const { step, catalogPreset, createOpeningEntry, errorMessage, isDirty, createCompanyMutation } = alta;

  catalogPresetRef.current = catalogPreset;
  replaceBaseCatalogRef.current = replaceBaseCatalog;
  createOpeningEntryRef.current = createOpeningEntry;

  useEffect(() => {
    if (catalogPreset !== 'CUSTOM' && replaceBaseCatalog) {
      setReplaceBaseCatalog(false);
    }
  }, [catalogPreset, replaceBaseCatalog]);

  const errorAlertRef = useRef<HTMLDivElement>(null);
  const confirmDiscardRef = useRef<HTMLDivElement>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  useUnsavedChangesGuard(isOpen && isDirty);

  const scrollBodyTop = () => {
    dialogRef.current?.querySelector('.overflow-y-auto')?.scrollTo({ top: 0, behavior: 'auto' });
  };

  useEffect(() => {
    scrollBodyTop();
  }, [step]);

  useEffect(() => {
    if (!errorMessage) return;
    scrollBodyTop();
    requestAnimationFrame(() => errorAlertRef.current?.focus());
  }, [errorMessage]);

  useEffect(() => {
    if (!confirmDiscard) return;
    scrollBodyTop();
    requestAnimationFrame(() => confirmDiscardRef.current?.focus());
  }, [confirmDiscard]);

  const forceClose = () => {
    setConfirmDiscard(false);
    if (dialogRef.current?.open) dialogRef.current.close();
    onClose?.();
  };

  const handleRequestClose = () => {
    if (createCompanyMutation.isPending) return;
    if (confirmDiscard) {
      setConfirmDiscard(false);
      return;
    }
    if (isDirty) {
      setConfirmDiscard(true);
      return;
    }
    forceClose();
  };

  return {
    dialogRef, isOpen, replaceBaseCatalog, setReplaceBaseCatalog, ...alta, errorAlertRef,
    confirmDiscardRef, confirmDiscard, setConfirmDiscard, forceClose, handleRequestClose
  };
}

export function CompanyOnboardingWizardModal(props: CompanyOnboardingWizardModalProps) {
  const estado = useAsistenteDeAlta(props);
  return <AsistenteDeAlta {...estado} />;
}
