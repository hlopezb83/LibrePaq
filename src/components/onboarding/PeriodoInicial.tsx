import { MESES_SAT } from '../../shared/sat-constants';
import { FormField, Select } from '../ui';
import { resolveAvailablePeriodYears } from '../shell/AppShellTopHeaderPeriod';
import type { useIdentidadEmpresa } from './WizardStep1Identity';

export function PeriodoInicial(estado: ReturnType<typeof useIdentidadEmpresa>) {
  const {
    currentYear, setCurrentYear, currentPeriod, setCurrentPeriod
  } = estado;
  return (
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
  );
}
