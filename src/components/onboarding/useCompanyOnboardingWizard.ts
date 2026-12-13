import React, { useState, useEffect, useMemo } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient, invalidateAccountingQueries } from '../../lib/api-client';
import { REGIMENES_FISCALES_SAT } from '../../shared/sat-constants';
import { validateRfcModulo11 } from '../../shared/accounting-engine';
import { getCurrentFiscalPeriod } from '../../shared/date-utils';
import type { CfdiCompanyCandidate } from '../../shared/cfdi-company-extractor';
import { recordFirstCompany } from '../../lib/company-conversion';
import { useToast } from '../../context/ToastContext';
import { useAuth } from '../../context/AuthContext';
import { parseDecimalDraft } from '../../lib/decimal-input';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import type { Company } from '../../shared/types';
import { useOnboardingAutofill } from './useOnboardingAutofill';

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

  const { year: defaultYear, period: defaultPeriod } = getCurrentFiscalPeriod();

  const [step, setStep] = useState<number>(1);
  const [personType, setPersonType] = useState<'MORAL' | 'FISICA'>('MORAL');
  const [name, setName] = useState('');
  const [rfc, setRfc] = useState('');
  const [codigoPostal, setCodigoPostal] = useState('');
  const [regimenFiscal, setRegimenFiscal] = useState<string>(
    REGIMENES_FISCALES_SAT[0] ?? '601 - General de Ley Personas Morales'
  );
  const [currentYear, setCurrentYear] = useState(defaultYear);
  const [currentPeriod, setCurrentPeriod] = useState(defaultPeriod);

  // Step 2: Catálogo Preset
  const [catalogPreset, setCatalogPreset] = useState<
    'SAT_STANDARD' | 'RESICO_SIMPLIFIED' | 'CUSTOM'
  >('SAT_STANDARD');

  // Step 3: Tesorería y Bancos (Omitido por defecto para no crear saldos falsos no solicitados)
  const [initialBankName, setInitialBankName] = useState('');
  const [initialBankAccount, setInitialBankAccount] = useState('');
  const [initialBankBalanceDraft, setInitialBankBalanceDraft] = useState('');
  const [createOpeningEntry, setCreateOpeningEntry] = useState(false);

  const initialBankBalance = useMemo(() => {
    const n = parseDecimalDraft(initialBankBalanceDraft);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }, [initialBankBalanceDraft]);

  // Step 4: e.firma (Omitir por defecto para no frenar el alta inicial)
  const [skipFiel, setSkipFiel] = useState(true);
  const [fielCerBase64, setFielCerBase64] = useState<string | null>(null);
  const [fielCerName, setFielCerName] = useState<string | null>(null);
  const [fielKeyBase64, setFielKeyBase64] = useState<string | null>(null);
  const [fielKeyName, setFielKeyName] = useState<string | null>(null);
  const [fielPassword, setFielPassword] = useState('');

  // Autocompletado desde XML CFDI
  const [xmlCandidates, setXmlCandidates] = useState<CfdiCompanyCandidate[]>([]);
  const [activeXmlRole, setActiveXmlRole] = useState<'EMISOR' | 'RECEPTOR' | null>(null);
  const [creationFlow, setCreationFlow] = useState<'express' | 'wizard' | 'xml_autofill'>(
    'wizard'
  );

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showModulo11Breakdown, setShowModulo11Breakdown] = useState(false);
  const [bypassRfcCheckDigit, setBypassRfcCheckDigit] = useState(false);

  const resetForm = () => {
    setStep(1);
    setPersonType('MORAL');
    setName('');
    setRfc('');
    setCodigoPostal('');
    setRegimenFiscal(REGIMENES_FISCALES_SAT[0] ?? '601 - General de Ley Personas Morales');
    setCurrentYear(defaultYear);
    setCurrentPeriod(defaultPeriod);
    setCatalogPreset('SAT_STANDARD');
    setInitialBankName('');
    setInitialBankAccount('');
    setInitialBankBalanceDraft('');
    setCreateOpeningEntry(false);
    setSkipFiel(true);
    setFielCerBase64(null);
    setFielCerName(null);
    setFielKeyBase64(null);
    setFielKeyName(null);
    setFielPassword('');
    setXmlCandidates([]);
    setActiveXmlRole(null);
    setCreationFlow('wizard');
    setErrorMessage(null);
    setShowModulo11Breakdown(false);
    setBypassRfcCheckDigit(false);
  };

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const handleClose = () => resetForm();
    dialog.addEventListener('close', handleClose);
    return () => dialog.removeEventListener('close', handleClose);
  }, [dialogRef]);

  const isRfcValid =
    personType === 'MORAL'
      ? /^[A-Z&Ñ]{3}[0-9]{6}[A-Z0-9]{3}$/.test(rfc)
      : /^[A-Z&Ñ]{4}[0-9]{6}[A-Z0-9]{3}$/.test(rfc);

  const isCodigoPostalValid = /^(?!00000)\d{5}$/.test(codigoPostal.trim());

  const rfcModulo11 = useMemo(() => (rfc ? validateRfcModulo11(rfc) : null), [rfc]);

  const canProceedStep1 =
    name.trim().length >= 3 &&
    isRfcValid &&
    isCodigoPostalValid &&
    Boolean(regimenFiscal);

  const isDirty = Boolean(
    name.trim() ||
    rfc.trim() ||
    codigoPostal.trim() ||
    initialBankName ||
    initialBankAccount.trim() ||
    initialBankBalanceDraft.trim() ||
    !skipFiel ||
    fielCerName ||
    fielKeyName
  );

  const handleRegimenChange = (nextRegimen: string) => {
    setRegimenFiscal(nextRegimen);
    if (nextRegimen.startsWith('626')) {
      setCatalogPreset('RESICO_SIMPLIFIED');
    } else {
      setCatalogPreset('SAT_STANDARD');
    }
  };

  const applyXmlCandidate = (cand: CfdiCompanyCandidate) => {
    setActiveXmlRole(cand.role);
    setPersonType(cand.personType);
    setName(cand.name);
    setRfc(cand.rfc);
    handleRegimenChange(cand.regimenFiscal);
    if (cand.codigoPostal.length === 5) {
      setCodigoPostal(cand.codigoPostal);
    }
    setCreationFlow('xml_autofill');
    setBypassRfcCheckDigit(false);
    setErrorMessage(null);
  };

  const {
    handleFileAutofill,
    handleXmlAutofill,
    handleCerFileChange,
    handleKeyFileChange,
    handleFielDrop
  } =
    useOnboardingAutofill({
      setXmlCandidates,
      applyXmlCandidate,
      setFielCerName,
      setFielCerBase64,
      setFielKeyName,
      setFielKeyBase64,
      toast
    });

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
      toast.success(`¡Empresa "${created.name}" creada y activada con éxito!`);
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
    personType,
    setPersonType,
    name,
    setName,
    rfc,
    setRfc,
    codigoPostal,
    setCodigoPostal,
    regimenFiscal,
    setRegimenFiscal: handleRegimenChange,
    currentYear,
    setCurrentYear,
    currentPeriod,
    setCurrentPeriod,
    catalogPreset,
    setCatalogPreset,
    initialBankName,
    setInitialBankName,
    initialBankAccount,
    setInitialBankAccount,
    initialBankBalanceDraft,
    setInitialBankBalanceDraft,
    initialBankBalance,
    createOpeningEntry,
    setCreateOpeningEntry,
    skipFiel,
    setSkipFiel,
    fielCerName,
    fielKeyName,
    fielPassword,
    setFielPassword,
    xmlCandidates,
    activeXmlRole,
    handleXmlAutofill,
    handleFileAutofill,
    applyXmlCandidate,
    errorMessage,
    setErrorMessage,
    showModulo11Breakdown,
    setShowModulo11Breakdown,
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
