import { useState, type ChangeEvent } from 'react';
import { useOptionalCompany } from '../../../context/CompanyContext';
import { MESES_SAT } from '../../../shared/sat-constants';
import { ConfiguracionDictamen } from './ConfiguracionDictamen';

interface DeliverableConfigTabProps {
  firmName: string;
  setFirmName: (val: string) => void;
  preparerName: string;
  setPreparerName: (val: string) => void;
  issuanceCity: string;
  setIssuanceCity: (val: string) => void;
  issuanceDate: string;
  setIssuanceDate: (val: string) => void;
  auditorName: string;
  setAuditorName: (val: string) => void;
  auditorCedula: string;
  setAuditorCedula: (val: string) => void;
  legalRepName: string;
  setLegalRepName: (val: string) => void;
  legalRepTitle: string;
  setLegalRepTitle: (val: string) => void;
  logoDataUrl: string;
  setLogoDataUrl: (val: string) => void;
  accountantNotes: string;
  setAccountantNotes: (val: string) => void;
  includeCoverRatios: boolean;
  setIncludeCoverRatios: (val: boolean) => void;
  includeBalanza: boolean;
  setIncludeBalanza: (val: boolean) => void;
  includeResultados: boolean;
  setIncludeResultados: (val: boolean) => void;
  includeBalance: boolean;
  setIncludeBalance: (val: boolean) => void;
  includeNifAging: boolean;
  setIncludeNifAging: (val: boolean) => void;
  includeDia17: boolean;
  setIncludeDia17: (val: boolean) => void;
  hideZeroAccounts?: boolean;
  setHideZeroAccounts?: (val: boolean) => void;
  isReadOnly?: boolean;
  isSavingBranding?: boolean;
  onSaveBranding?: () => void;
  canSaveAtOrgLevel?: boolean;
  isSavingOrgBranding?: boolean;
  onSaveOrgBranding?: () => void;
  year?: number;
  period?: number;
  mesNombre?: string;
  onPreviewDossier: () => void;
}

export function useConfiguracionDictamen({
  firmName, setFirmName,
  preparerName, setPreparerName,
  issuanceCity, setIssuanceCity,
  issuanceDate, setIssuanceDate,
  auditorName, setAuditorName,
  auditorCedula, setAuditorCedula,
  legalRepName, setLegalRepName,
  legalRepTitle, setLegalRepTitle,
  logoDataUrl, setLogoDataUrl,
  accountantNotes, setAccountantNotes,
  includeCoverRatios, setIncludeCoverRatios,
  includeBalanza, setIncludeBalanza,
  includeResultados, setIncludeResultados,
  includeBalance, setIncludeBalance,
  includeNifAging, setIncludeNifAging,
  includeDia17, setIncludeDia17,
  hideZeroAccounts = false, setHideZeroAccounts,
  isReadOnly = false, isSavingBranding = false, onSaveBranding,
  canSaveAtOrgLevel = false, isSavingOrgBranding = false, onSaveOrgBranding,
  year, period, mesNombre,
  onPreviewDossier
}: DeliverableConfigTabProps) {
  const companyCtx = useOptionalCompany();
  const resolvedYear = year ?? companyCtx?.activeCompany?.currentYear;
  const resolvedPeriod = period ?? companyCtx?.activeCompany?.currentPeriod;
  const resolvedMesNombre = mesNombre ?? (resolvedPeriod ? MESES_SAT.find((m) => m.periodo === resolvedPeriod)?.nombre : undefined);
  const notesPeriodSuffix = resolvedYear && resolvedPeriod ? (resolvedPeriod === 13 ? ` (Cierre Anual ${resolvedYear})` : ` (${resolvedMesNombre ?? `Periodo ${resolvedPeriod}`} ${resolvedYear})`) : '';
  const [logoError, setLogoError] = useState<string | null>(null);
  const [confirmRemoveLogo, setConfirmRemoveLogo] = useState(false);
  const [confirmApplyAll, setConfirmApplyAll] = useState(false);

  const handleLogoFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const input = e.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (file.size > 500 * 1024) {
      setLogoError('El logotipo debe pesar máximo 500 KB (PNG, JPG, WEBP o SVG).');
      return;
    }
    setLogoError(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setLogoDataUrl(reader.result);
    };
    reader.onerror = () => {
      setLogoError('No se pudo leer el archivo de logotipo. Intenta con otra imagen.');
    };
    reader.readAsDataURL(file);
  };

  const docsList = [
    { id: 'deliv-include-cover', label: '0. Portada Ejecutiva, Razones Financieras y Notas', checked: includeCoverRatios, set: setIncludeCoverRatios },
    { id: 'deliv-include-balanza', label: '1. Balanza de Comprobación Anexo 24 (SAT)', checked: includeBalanza, set: setIncludeBalanza },
    { id: 'deliv-include-resultados', label: '2. Estado de Resultados Integral (NIF B-3 Mes + Acum. Ejercicio)', checked: includeResultados, set: setIncludeResultados },
    { id: 'deliv-include-balance', label: '3. Balance General Clasificado (NIF B-6)', checked: includeBalance, set: setIncludeBalance },
    { id: 'deliv-include-nif-aging', label: '4. Flujos (NIF B-2), Capital (NIF B-4), Conciliación Bancaria y CxC/CxP', checked: includeNifAging, set: setIncludeNifAging },
    { id: 'deliv-include-dia17', label: '5. Cédula Impuestos Federales Día 17', checked: includeDia17, set: setIncludeDia17 }
  ];

  return {
    firmName, setFirmName, preparerName, setPreparerName, issuanceCity, setIssuanceCity,
    issuanceDate, setIssuanceDate, auditorName, setAuditorName, auditorCedula,
    setAuditorCedula, legalRepName, setLegalRepName, legalRepTitle, setLegalRepTitle,
    logoDataUrl, setLogoDataUrl, accountantNotes, setAccountantNotes, hideZeroAccounts,
    setHideZeroAccounts, isReadOnly, isSavingBranding, onSaveBranding, canSaveAtOrgLevel,
    isSavingOrgBranding, onSaveOrgBranding, onPreviewDossier, notesPeriodSuffix, logoError,
    confirmRemoveLogo, setConfirmRemoveLogo, confirmApplyAll, setConfirmApplyAll,
    handleLogoFileChange, docsList
  };
}

export function DeliverableConfigTab(props: DeliverableConfigTabProps) {
  const estado = useConfiguracionDictamen(props);
  return <ConfiguracionDictamen {...estado} />;
}
