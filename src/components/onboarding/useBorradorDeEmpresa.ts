import { useState, useEffect, useMemo } from 'react';
import { REGIMENES_FISCALES_SAT } from '../../shared/sat-constants';
import { validateRfcModulo11 } from '../../shared/accounting-engine';
import { getCurrentFiscalPeriod } from '../../shared/date-utils';
import type { CfdiCompanyCandidate } from '../../shared/cfdi-company-extractor';
import { useToast } from '../../context/ToastContext';
import { parseDecimalDraft } from '../../lib/decimal-input';
import { useOnboardingAutofill } from './useOnboardingAutofill';
import type { UseCompanyOnboardingWizardProps } from './useCompanyOnboardingWizard';

export function useBorradorDeEmpresa(dialogRef: UseCompanyOnboardingWizardProps['dialogRef'], toast: ReturnType<typeof useToast>) {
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

  return {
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
  };
}
