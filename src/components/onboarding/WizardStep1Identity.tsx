import { useState } from 'react';
import { AlertCircle, CheckCircle2, Sparkles } from 'lucide-react';
import { REGIMENES_FISCALES_SAT, MESES_SAT } from '../../shared/sat-constants';
import type { RfcModulo11Result } from '../../shared/accounting-engine';
import type { CfdiCompanyCandidate } from '../../shared/cfdi-company-extractor';
import { Button, FormField, Input, Select, StatusBadge } from '../ui';
import { resolveAvailablePeriodYears } from '../shell/AppShellTopHeaderPeriod';
import { WizardXmlAutofillBox } from './WizardXmlAutofillBox';
import { WizardModulo11Breakdown } from './WizardModulo11Breakdown';
import { WizardPersonTypeSelector } from './WizardPersonTypeSelector';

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

export function WizardStep1Identity({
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

  return (
    <div className="space-y-4">
      <WizardXmlAutofillBox
        candidates={xmlCandidates}
        activeRole={activeXmlRole}
        onXmlLoaded={onXmlLoaded}
        onFileLoaded={onFileLoaded}
        onSelectCandidate={onSelectXmlCandidate}
      />

      <WizardPersonTypeSelector
        personType={personType}
        onSelectPersonType={(nextType, defaultRegimen) => {
          setPersonType(nextType);
          setRegimenFiscal(defaultRegimen);
        }}
      />

      <FormField
        label="Razón Social o Nombre Completo"
        htmlFor="wizard-comp-name"
        required
        errorId="wizard-name-error"
        error={showNameError ? 'Captura al menos 3 caracteres para la razón social o nombre.' : undefined}
      >
        <Input
          id="wizard-comp-name"
          type="text"
          required
          aria-invalid={showNameError}
          aria-describedby={showNameError ? 'wizard-name-error' : undefined}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => setTouched((prev) => (prev.name ? prev : { ...prev, name: true }))}
          placeholder={
            personType === 'MORAL'
              ? 'Ej. Soluciones Contables y Fiscales S.A. de C.V.'
              : 'Ej. Lic. Laura Gómez Morales'
          }
          className={`py-2.5 text-sm ${showNameError ? 'border-red-500 bg-red-50/20' : ''}`}
        />
      </FormField>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <FormField
          label={`RFC ${personType === 'MORAL' ? '(12 caracteres)' : '(13 caracteres)'}`}
          htmlFor="wizard-comp-rfc"
          required
          errorId="wizard-rfc-error"
          error={
            showRfcError
              ? personType === 'MORAL'
                ? 'Formato esperado: 3 letras + 6 dígitos + 3 caracteres (puedes pegar RFC de 13 para Persona Física).'
                : 'Formato esperado para Persona Física: 4 letras + 6 dígitos + 3 caracteres.'
              : undefined
          }
        >
          <Input
            id="wizard-comp-rfc"
            name="rfc"
            type="text"
            required
            spellCheck={false}
            autoComplete="off"
            maxLength={13}
            aria-invalid={showRfcError}
            aria-describedby={showRfcError ? 'wizard-rfc-error' : undefined}
            value={rfc}
            onChange={(e) => handleRfcChange(e.target.value)}
            onBlur={() => setTouched((prev) => (prev.rfc ? prev : { ...prev, rfc: true }))}
            placeholder={personType === 'MORAL' ? 'BBA830831LJ2' : 'GODE561231GR8'}
            className={`py-2.5 text-sm font-mono uppercase ${
              isRfcValid
                ? rfcModulo11?.isValidCheckDigit
                  ? 'border-emerald-500 bg-emerald-50/20'
                  : 'border-amber-400 bg-amber-50/20'
                : showRfcError
                  ? 'border-red-500 bg-red-50/20'
                  : ''
            }`}
          />
          {rfcExtra && <div className="mt-1.5">{rfcExtra}</div>}
        </FormField>

        <FormField
          label="Código Postal Fiscal (5 dígitos)"
          htmlFor="wizard-comp-cp"
          required
          errorId="wizard-cp-error"
          error={showCpError ? 'Ingresa un Código Postal válido de 5 dígitos (no 00000).' : undefined}
        >
          <Input
            id="wizard-comp-cp"
            name="codigoPostal"
            type="text"
            inputMode="numeric"
            spellCheck={false}
            autoComplete="off"
            maxLength={5}
            required
            aria-invalid={showCpError}
            aria-describedby={showCpError ? 'wizard-cp-error' : undefined}
            value={codigoPostal}
            onChange={(e) => {
              const nextCp = e.target.value.replace(/\D/g, '');
              if (nextCp.length === 5) {
                setTouched((prev) => (prev.cp ? prev : { ...prev, cp: true }));
              }
              setCodigoPostal(nextCp);
            }}
            onBlur={() => setTouched((prev) => (prev.cp ? prev : { ...prev, cp: true }))}
            placeholder="Ej. 06600"
            className={`py-2.5 text-sm font-mono ${showCpError ? 'border-red-500 bg-red-50/20' : ''}`}
          />
          {rfcExtra && <div className="mt-1.5">{rfcExtra}</div>}
        </FormField>
      </div>

      {showModulo11Breakdown && rfcModulo11 && rfcModulo11.steps.length > 0 && (
        <WizardModulo11Breakdown personType={personType} rfcModulo11={rfcModulo11} />
      )}

      <FormField
        label="Régimen Fiscal SAT"
        htmlFor="wizard-comp-regimen"
        required
        hint={
          regimenFiscal ? (
            <span className="leading-snug break-words">
              Seleccionado: <span className="font-medium text-slate-800">{regimenFiscal}</span>
            </span>
          ) : undefined
        }
      >
        <Select
          id="wizard-comp-regimen"
          required
          title={regimenFiscal}
          value={regimenFiscal}
          onChange={(e) => setRegimenFiscal(e.target.value)}
          className="py-2.5 text-xs sm:text-sm"
        >
          {selectRegimenes.map((reg) => (
            <option key={reg} value={reg}>
              {reg}
            </option>
          ))}
        </Select>
      </FormField>

      {regimenFiscal.startsWith('605') && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-900">
          <strong>Modo Asalariado 605:</strong> LibrePaq enfocará tu menú en Nómina, Deducciones Personales y Declaración Anual (sin pólizas contables).
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-1 pb-2">
        <FormField label="Ejercicio Fiscal de Arranque" htmlFor="wizard-comp-year">
          <Select
            id="wizard-comp-year"
            value={currentYear}
            onChange={(e) => setCurrentYear(Number(e.target.value))}
            className="font-bold font-mono"
          >
            {resolveAvailablePeriodYears(currentYear).map((yr) => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
          </Select>
        </FormField>

        <FormField label="Mes de Inicio Contable" htmlFor="wizard-comp-period">
          <Select
            id="wizard-comp-period"
            value={currentPeriod}
            onChange={(e) => setCurrentPeriod(Number(e.target.value))}
            className="font-bold"
          >
            {MESES_SAT.slice(0, 12).map((m) => (
              <option key={m.periodo} value={m.periodo}>
                P{String(m.periodo).padStart(2, '0')} - {m.nombre}
              </option>
            ))}
          </Select>
        </FormField>
      </div>
    </div>
  );
}
