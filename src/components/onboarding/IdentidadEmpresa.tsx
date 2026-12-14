import { FormField, Input, Select } from '../ui';
import { WizardXmlAutofillBox } from './WizardXmlAutofillBox';
import { WizardModulo11Breakdown } from './WizardModulo11Breakdown';
import { WizardPersonTypeSelector } from './WizardPersonTypeSelector';
import type { useIdentidadEmpresa } from './WizardStep1Identity';
import { PeriodoInicial } from './PeriodoInicial';

export function IdentidadEmpresa(estado: ReturnType<typeof useIdentidadEmpresa>) {
  const {
    personType, setPersonType, name, setName, rfc, codigoPostal, setCodigoPostal,
    regimenFiscal, setRegimenFiscal, isRfcValid, rfcModulo11, showModulo11Breakdown,
    xmlCandidates, activeXmlRole, onXmlLoaded, onFileLoaded, onSelectXmlCandidate,
    selectRegimenes, setTouched, showNameError, showRfcError, showCpError, handleRfcChange,
    rfcExtra
  } = estado;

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

      <PeriodoInicial {...estado} />
    </div>
  );
}
