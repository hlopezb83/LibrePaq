import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react';
import { MESES_SAT } from '../../shared/sat-constants';
import { IconButton, Select } from '../ui';

interface AppShellTopHeaderPeriodProps {
  currentPeriod: number;
  currentYear: number;
  stepPeriod: (delta: number) => void;
  updatePeriod: (year: number, period: number) => void;
}

export function AppShellTopHeaderPeriod({
  currentPeriod,
  currentYear,
  stepPeriod,
  updatePeriod
}: AppShellTopHeaderPeriodProps) {
  const years = Array.from(new Set([2022, 2023, 2024, 2025, 2026, 2027, currentYear])).sort((a, b) => a - b);

  return (
    <div className="flex items-center gap-0.5 bg-slate-50 border border-slate-300/90 rounded-xl px-1 py-0.5 min-w-0 max-w-full shrink">
      <IconButton
        size="sm"
        variant="ghost"
        onClick={() => stepPeriod(-1)}
        disabled={currentPeriod <= 1}
        title={currentPeriod <= 1 ? 'Ya estás en el primer periodo del ejercicio (Enero)' : 'Periodo anterior'}
        ariaLabel="Cambiar al periodo contable anterior"
        icon={<ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />}
      />

      <Calendar className="w-3 h-3 text-blue-700 shrink-0 hidden @[380px]:block mx-0.5" aria-hidden="true" />

      <div className="flex items-center min-w-0">
        <label htmlFor="period-selector" className="visually-hidden">
          Periodo Contable
        </label>
        <Select
          id="period-selector"
          name="currentPeriod"
          size="sm"
          value={currentPeriod}
          onChange={(e) => updatePeriod(currentYear, Number(e.target.value))}
          containerClassName="min-w-0 max-w-full"
          className="text-[11px] sm:text-xs font-bold text-slate-800 bg-transparent border-transparent py-1 pl-1.5 pr-6"
        >
          {MESES_SAT.map((m) => (
            <option key={m.periodo} value={m.periodo}>
              P{String(m.periodo).padStart(2, '0')} - {m.periodo === 13 ? 'Cierre Anual' : m.nombre}
            </option>
          ))}
        </Select>
        <span className="text-slate-400 text-xs mx-0.5 shrink-0" aria-hidden="true">/</span>
        <label htmlFor="year-selector" className="visually-hidden">
          Ejercicio Fiscal
        </label>
        <Select
          id="year-selector"
          name="currentYear"
          size="sm"
          value={currentYear}
          onChange={(e) => updatePeriod(Number(e.target.value), currentPeriod)}
          containerClassName="shrink-0"
          className="text-[11px] sm:text-xs font-bold font-mono text-blue-800 bg-transparent border-transparent py-1 pl-1.5 pr-6"
        >
          {years.map((yr) => (
            <option key={yr} value={yr}>
              {yr}
            </option>
          ))}
        </Select>
      </div>

      <IconButton
        size="sm"
        variant="ghost"
        onClick={() => stepPeriod(1)}
        disabled={currentPeriod >= 13}
        title={currentPeriod >= 13 ? 'Ya estás en el último periodo (Cierre Anual P13)' : 'Periodo siguiente'}
        ariaLabel="Cambiar al periodo contable siguiente"
        icon={<ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />}
      />
    </div>
  );
}
