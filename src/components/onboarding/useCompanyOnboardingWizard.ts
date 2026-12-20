import React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient, invalidateAccountingQueries } from '../../lib/api-client';
import { recordFirstCompany } from '../../lib/company-conversion';
import { useToast } from '../../context/ToastContext';
import { useAuth } from '../../context/AuthContext';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import type { Company } from '../../shared/types';
import { useBorradorDeEmpresa } from './useBorradorDeEmpresa';

export interface UseCompanyOnboardingWizardProps {
  dialogRef: React.RefObject<HTMLDialogElement | null>;
  onCompanyCreated: (companyId: string, company?: Company) => void | Promise<void>;
}

export function useCompanyOnboardingWizard({
  dialogRef,
  onCompanyCreated
}: UseCompanyOnboardingWizardProps) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const { user } = useAuth();
  const userScope = user?.id ?? 'demo';
  const submitLock = useSubmitLock();

  const {
    step, setStep, personType, setPersonType, name, setName, rfc, setRfc, codigoPostal,
    setCodigoPostal, regimenFiscal, currentYear, setCurrentYear, currentPeriod,
    setCurrentPeriod, catalogPreset, setCatalogPreset, initialBankName, setInitialBankName,
    initialBankAccount, setInitialBankAccount, initialBankBalanceDraft,
    setInitialBankBalanceDraft, createOpeningEntry, setCreateOpeningEntry, initialBankBalance,
    skipFiel, setSkipFiel, fielCerBase64, fielCerName, fielKeyBase64, fielKeyName,
    fielPassword, setFielPassword, xmlCandidates, activeXmlRole, creationFlow, errorMessage,
    setErrorMessage, showModulo11Breakdown, setShowModulo11Breakdown, bypassRfcCheckDigit,
    setBypassRfcCheckDigit, isRfcValid, isCodigoPostalValid, rfcModulo11, canProceedStep1,
    isDirty, handleRegimenChange, applyXmlCandidate, handleFileAutofill, handleXmlAutofill,
    handleCerFileChange, handleKeyFileChange, handleFielDrop
  } = useBorradorDeEmpresa(dialogRef, toast);

  const createCompanyMutation = useMutation({
    mutationFn: async (flowOverride?: 'express' | 'wizard' | 'xml_autofill') => {
      const resolvedFlow = flowOverride || creationFlow;
      const preset =
        regimenFiscal.startsWith('626') && resolvedFlow !== 'wizard'
          ? 'RESICO_SIMPLIFIED'
          : catalogPreset;
      const created = await apiClient.createCompany({
        name: name.trim(),
        rfc: rfc.trim().toUpperCase(),
        regimenFiscal,
        codigoPostal: codigoPostal.trim(),
        currentYear,
        currentPeriod,
        catalogPreset: preset,
        initialBankName: initialBankName || undefined,
        initialBankAccount: initialBankName ? initialBankAccount : undefined,
        initialBankBalance: initialBankName ? initialBankBalance : 0,
        createOpeningEntry: Boolean(initialBankName && createOpeningEntry),
        fielCerBase64: skipFiel ? undefined : fielCerBase64 || undefined,
        fielKeyBase64: skipFiel ? undefined : fielKeyBase64 || undefined,
        fielPassword: skipFiel ? undefined : fielPassword || undefined
      });
      return { created, resolvedFlow };
    },
    onSuccess: async ({ created, resolvedFlow }) => {
      queryClient.setQueryData<Company[]>(['companies', userScope], (prev = []) => {
        const filtered = (prev || []).filter((c) => c.id !== created.id);
        return [...filtered, created];
      });
      void queryClient.invalidateQueries({ queryKey: ['companies'] });
      invalidateAccountingQueries(queryClient);
      void recordFirstCompany(created, resolvedFlow, userScope, () => apiClient.getCompanies());

      await onCompanyCreated(created.id, created);
      dialogRef.current?.close();
      toast.success('Empresa creada y activada', `${created.name} (${created.rfc})`);
    },
    onError: (err: unknown) => {
      setErrorMessage(toFriendlyErrorMessage(err, 'No se pudo crear la empresa.'));
    }
  });

  const validateStep1Modulo11 = (): boolean => {
    if (!canProceedStep1) {
      setErrorMessage(
        !isCodigoPostalValid
          ? 'Ingresa un Código Postal fiscal válido de 5 dígitos (distinto de 00000).'
          : 'Por favor completa Razón Social, RFC válido y Código Postal de 5 dígitos.'
      );
      return false;
    }
    if (
      rfcModulo11 &&
      rfcModulo11.isValidFormat &&
      rfcModulo11.expectedCheckDigit &&
      rfcModulo11.actualCheckDigit &&
      !rfcModulo11.isValidCheckDigit &&
      !bypassRfcCheckDigit
    ) {
      setErrorMessage(
        `Advertencia dígito verificador SAT (Módulo 11): El último dígito ('${rfcModulo11.actualCheckDigit}') no coincide con el esperado ('${rfcModulo11.expectedCheckDigit}'). Pulsa "Corregir a ${rfcModulo11.expectedCheckDigit}" o vuelve a pulsar para conservar este RFC.`
      );
      setBypassRfcCheckDigit(true);
      return false;
    }
    return true;
  };

  const submitCompany = (flowOverride?: 'express' | 'wizard' | 'xml_autofill') => {
    void submitLock.runLocked(async () => {
      try {
        await createCompanyMutation.mutateAsync(flowOverride);
      } catch { /* Error manejado por onError de la mutación */ }
    });
  };

  const quickCreateCompany = () => {
    if (submitLock.isLocked()) return;
    setErrorMessage(null);
    if (!validateStep1Modulo11()) return;
    const flow = activeXmlRole ? 'xml_autofill' : 'express';
    submitCompany(flow);
  };

  const nextStep = () => {
    setErrorMessage(null);
    if (step === 1 && !validateStep1Modulo11()) return;
    if (step === 4 && !skipFiel && (!fielCerBase64 || !fielKeyBase64 || !fielPassword.trim())) {
      setErrorMessage(
        'Para configurar la e.firma ahora, adjunta el certificado (.cer), la clave privada (.key) y escribe su contraseña, o selecciona "Configurar después".'
      );
      return;
    }
    setStep((prev) => Math.min(5, prev + 1));
  };

  const prevStep = () => {
    setErrorMessage(null);
    setStep((prev) => Math.max(1, prev - 1));
  };

  const goToStep = (targetStep: number) => {
    if (targetStep < 1 || targetStep > 5 || targetStep >= step) return;
    setErrorMessage(null);
    setStep(targetStep);
  };

  return {
    step,
    personType, setPersonType,
    name, setName,
    rfc, setRfc,
    codigoPostal, setCodigoPostal,
    regimenFiscal,
    setRegimenFiscal: handleRegimenChange,
    currentYear, setCurrentYear,
    currentPeriod, setCurrentPeriod,
    catalogPreset, setCatalogPreset,
    initialBankName, setInitialBankName,
    initialBankAccount, setInitialBankAccount,
    initialBankBalanceDraft, setInitialBankBalanceDraft,
    initialBankBalance,
    createOpeningEntry, setCreateOpeningEntry,
    skipFiel, setSkipFiel,
    fielCerName,
    fielKeyName,
    fielPassword, setFielPassword,
    xmlCandidates,
    activeXmlRole,
    handleXmlAutofill,
    handleFileAutofill,
    applyXmlCandidate,
    errorMessage, setErrorMessage,
    showModulo11Breakdown, setShowModulo11Breakdown,
    setBypassRfcCheckDigit,
    isRfcValid,
    isCodigoPostalValid,
    isDirty,
    rfcModulo11,
    canProceedStep1,
    handleCerFileChange,
    handleKeyFileChange,
    handleFielDrop,
    createCompanyMutation,
    submitCompany,
    quickCreateCompany,
    nextStep,
    prevStep,
    goToStep
  };
}
