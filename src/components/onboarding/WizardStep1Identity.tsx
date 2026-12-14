import { useState } from 'react';
import { AlertCircle, CheckCircle2, Sparkles } from 'lucide-react';
import { REGIMENES_FISCALES_SAT } from '../../shared/sat-constants';
import type { RfcModulo11Result } from '../../shared/accounting-engine';
import type { CfdiCompanyCandidate } from '../../shared/cfdi-company-extractor';
import { Button, StatusBadge } from '../ui';
import { IdentidadEmpresa } from './IdentidadEmpresa';

const MORAL_REGIMEN_CODES = new Set(['601', '603', '610', '620', '622', '623', '624', '626']);
const FISICA_REGIMEN_CODES = new Set([
  '605', '606', '607', '608', '610', '611', '612', '614', '615', '616', '621', '622', '625', '626'
]);

export function filterRegimenesByPersonType(personType: 'MORAL' | 'FISICA'): string[] {
  const allowed = personType === 'MORAL' ? MORAL_REGIMEN_CODES : FISICA_REGIMEN_CODES;
  return REGIMENES_FISCALES_SAT.filter((reg) => allowed.has(reg.slice(0, 3)));
}

interface WizardStep1IdentityProps {
  personType: 'MORAL' | 'FISICA';
  setPersonType: (type: 'MORAL' | 'FISICA') => void;
  name: string;
  setName: (name: string) => void;
  rfc: string;
  setRfc: (rfc: string) => void;
  codigoPostal: string;
  setCodigoPostal: (cp: string) => void;
  regimenFiscal: string;
  setRegimenFiscal: (regimen: string) => void;
  currentYear: number;
  setCurrentYear: (year: number) => void;
  currentPeriod: number;
  setCurrentPeriod: (period: number) => void;
  isRfcValid: boolean;
  rfcModulo11: RfcModulo11Result | null;
  showModulo11Breakdown: boolean;
  setShowModulo11Breakdown: (show: boolean) => void;
  setBypassRfcCheckDigit: (bypass: boolean) => void;
  onClearModulo11Error: () => void;
  xmlCandidates: CfdiCompanyCandidate[];
  activeXmlRole: 'EMISOR' | 'RECEPTOR' | null;
  onXmlLoaded: (xmlText: string) => void;
  onFileLoaded?: (file: File) => void | Promise<void>;
  onSelectXmlCandidate: (candidate: CfdiCompanyCandidate) => void;
}

export function useIdentidadEmpresa({
  personType,
  setPersonType,
  name,
  setName,
  rfc,
  setRfc,
  codigoPostal,
  setCodigoPostal,
  regimenFiscal,
  setRegimenFiscal,
  currentYear,
  setCurrentYear,
  currentPeriod,
  setCurrentPeriod,
  isRfcValid,
  rfcModulo11,
  showModulo11Breakdown,
  setShowModulo11Breakdown,
  setBypassRfcCheckDigit,
  onClearModulo11Error,
  xmlCandidates,
  activeXmlRole,
  onXmlLoaded,
  onFileLoaded,
  onSelectXmlCandidate
}: WizardStep1IdentityProps) {
  const regimenesDisponibles = filterRegimenesByPersonType(personType);
  const selectRegimenes = regimenesDisponibles.includes(regimenFiscal)
    ? regimenesDisponibles
    : regimenFiscal
      ? [regimenFiscal, ...regimenesDisponibles]
      : regimenesDisponibles;

  const [touched, setTouched] = useState({ name: false, rfc: false, cp: false });

  const showNameError = touched.name && name.trim().length > 0 && name.trim().length < 3;
  const showRfcError = touched.rfc && rfc.length > 0 && !isRfcValid;
  const showCpError = touched.cp && codigoPostal.length > 0 && !/^(?!00000)\d{5}$/.test(codigoPostal);

  const handleRfcChange = (rawVal: string) => {
    const nextRfc = rawVal.toUpperCase().replace(/[^A-Z0-9&Ñ]/g, '').slice(0, 13);
    let nextPersonType = personType;
    if (nextRfc.length === 13 && /^[A-Z&Ñ]{4}\d{6}/.test(nextRfc) && personType !== 'FISICA') {
      nextPersonType = 'FISICA';
      setPersonType('FISICA');
      if (MORAL_REGIMEN_CODES.has(regimenFiscal.slice(0, 3)) && regimenFiscal.slice(0, 3) !== '626') {
        setRegimenFiscal('612 - Personas Físicas con Actividades Empresariales y Profesionales');
      }
    } else if (nextRfc.length === 12 && /^[A-Z&Ñ]{3}\d{6}/.test(nextRfc) && personType !== 'MORAL') {
      nextPersonType = 'MORAL';
      setPersonType('MORAL');
      if (!MORAL_REGIMEN_CODES.has(regimenFiscal.slice(0, 3))) {
        setRegimenFiscal(REGIMENES_FISCALES_SAT[0] ?? '601 - General de Ley Personas Morales');
      }
    }
    const targetLen = nextPersonType === 'FISICA' ? 13 : 12;
    if (nextRfc.length >= targetLen) {
      setTouched((prev) => (prev.rfc ? prev : { ...prev, rfc: true }));
    }
    setRfc(nextRfc);
    setBypassRfcCheckDigit(false);
    onClearModulo11Error();
  };

  const rfcExtra =
    isRfcValid && rfcModulo11 && (rfcModulo11.isValidCheckDigit || rfcModulo11.expectedCheckDigit) ? (
      <div className="flex items-center gap-1.5 flex-wrap">
        {rfcModulo11.isValidCheckDigit ? (
          <StatusBadge tone="emerald" shape="tag" icon={<CheckCircle2 className="w-3 h-3" aria-hidden="true" />}>
            <span title={rfcModulo11.message}>Dígito SAT válido</span>
          </StatusBadge>
        ) : (
          <>
            <StatusBadge tone="amber" shape="tag" icon={<AlertCircle className="w-3 h-3" aria-hidden="true" />}>
              <span title={rfcModulo11.message}>Dígito esperado: {rfcModulo11.expectedCheckDigit}</span>
            </StatusBadge>
            {rfcModulo11.expectedRfc && (
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Sparkles className="w-3 h-3 text-blue-700" aria-hidden="true" />}
                onClick={() => {
                  setRfc(rfcModulo11.expectedRfc!);
                  setBypassRfcCheckDigit(false);
                  onClearModulo11Error();
                }}
                className="px-2 py-0.5 text-[11px] bg-blue-50 text-blue-800 border-blue-200 hover:bg-blue-100"
              >
                Corregir a {rfcModulo11.expectedCheckDigit}
              </Button>
            )}
          </>
        )}
        {rfcModulo11.steps.length > 0 && (
          <button
            type="button"
            aria-expanded={showModulo11Breakdown}
            onClick={() => setShowModulo11Breakdown(!showModulo11Breakdown)}
            className="text-[11px] font-medium text-slate-600 hover:text-slate-900 underline ml-0.5 cursor-pointer"
          >
            {showModulo11Breakdown ? 'Ocultar detalle' : 'Ver detalle'}
          </button>
        )}
      </div>
    ) : undefined;

  return {
    personType, setPersonType, name, setName, rfc, codigoPostal, setCodigoPostal,
    regimenFiscal, setRegimenFiscal, currentYear, setCurrentYear, currentPeriod,
    setCurrentPeriod, isRfcValid, rfcModulo11, showModulo11Breakdown, xmlCandidates,
    activeXmlRole, onXmlLoaded, onFileLoaded, onSelectXmlCandidate, selectRegimenes,
    setTouched, showNameError, showRfcError, showCpError, handleRfcChange, rfcExtra
  };
}

export function WizardStep1Identity(props: WizardStep1IdentityProps) {
  const estado = useIdentidadEmpresa(props);
  return <IdentidadEmpresa {...estado} />;
}
