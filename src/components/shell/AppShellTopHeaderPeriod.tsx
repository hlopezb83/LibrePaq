import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react';
import { MESES_SAT } from '../../shared/sat-constants';
import { IconButton, Select } from '../ui';

interface AppShellTopHeaderPeriodProps {
  currentPeriod: number;
  currentYear: number;
  stepPeriod: (delta: number) => void;
  updatePeriod: (year: number, period: number) => void;
}

export function resolveAvailablePeriodYears(
  currentYear: number,
  referenceYear = new Date().getFullYear()
): number[] {
  const minYear = Math.min(2022, currentYear);
  const maxYear = Math.max(referenceYear + 1, currentYear + 1, 2027);
  return Array.from({ length: maxYear - minYear + 1 }, (_, idx) => minYear + idx);
}

export function resolveTopHeaderPeriodStep(
  currentYear: number,
  currentPeriod: number,
  delta: -1 | 1,
  years: readonly number[]
): { year: number; period: number; useStepPeriod: boolean } | null {
  const curIdx = years.indexOf(currentYear);
  if (delta === -1) {
    if (currentPeriod > 1) {
      return { year: currentYear, period: currentPeriod - 1, useStepPeriod: true };
    }
    const prevYear = curIdx > 0 ? years[curIdx - 1] : undefined;
    return prevYear !== undefined ? { year: prevYear, period: 12, useStepPeriod: false } : null;
  }
  if (currentPeriod < 13) {
    return { year: currentYear, period: currentPeriod + 1, useStepPeriod: true };
  }
  const nextYear = curIdx >= 0 && curIdx < years.length - 1 ? years[curIdx + 1] : undefined;
  return nextYear !== undefined ? { year: nextYear, period: 1, useStepPeriod: false } : null;
}

export function AppShellTopHeaderPeriod({
  currentPeriod,
  currentYear,
  stepPeriod,
  updatePeriod
}: AppShellTopHeaderPeriodProps) {
  const years = resolveAvailablePeriodYears(currentYear);
  const prevTarget = resolveTopHeaderPeriodStep(currentYear, currentPeriod, -1, years);
  const nextTarget = resolveTopHeaderPeriodStep(currentYear, currentPeriod, 1, years);

  const handleStep = (delta: -1 | 1) => {
    const target = delta === -1 ? prevTarget : nextTarget;
    if (!target) return;
    if (target.useStepPeriod) stepPeriod(delta);
    else updatePeriod(target.year, target.period);
  };

  return (
    <div className="flex items-center gap-0.5 bg-slate-50 border border-slate-300/90 rounded-xl px-1 py-0.5 min-w-0 max-w-full shrink">
      <IconButton
        size="sm"
        variant="ghost"
        onClick={() => handleStep(-1)}
        disabled={!prevTarget}
        title={
          !prevTarget
            ? `Ya estás en el primer periodo disponible (Enero ${years[0]})`
            : currentPeriod <= 1
              ? `Periodo anterior (Diciembre ${prevTarget.year})`
              : 'Periodo anterior'
        }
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
        onClick={() => handleStep(1)}
        disabled={!nextTarget}
        title={
          !nextTarget
            ? `Ya estás en el último periodo disponible (Cierre Anual P13 ${years[years.length - 1]})`
            : currentPeriod >= 13
              ? `Periodo siguiente (Enero ${nextTarget.year})`
              : 'Periodo siguiente'
        }
        ariaLabel="Cambiar al periodo contable siguiente"
        icon={<ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />}
      />
    </div>
  );
}
