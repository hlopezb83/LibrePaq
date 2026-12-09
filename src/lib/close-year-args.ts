export interface CloseYearPolizaOptions {
  ejercicio?: number;
  switchToPeriod13?: boolean;
}

export interface ResolvedCloseYearPolizaArgs {
  ejercicio?: number;
  switchToPeriod13: boolean;
  hasExplicitSwitch: boolean;
}

/**
 * Unifica los parámetros de `closeYearPoliza(companyId, optionsOrYear?, explicitYear?)`
 * entre llamadas con número (`ejercicio`), booleano legado (`switchToPeriod13`),
 * o el objeto tipado `{ ejercicio?, switchToPeriod13? }`.
 */
export function resolveCloseYearPolizaArgs(
  optionsOrYear?: number | boolean | CloseYearPolizaOptions,
  explicitYear?: number
): ResolvedCloseYearPolizaArgs {
  if (typeof optionsOrYear === 'object' && optionsOrYear !== null) {
    return {
      ejercicio: optionsOrYear.ejercicio ?? explicitYear,
      switchToPeriod13: optionsOrYear.switchToPeriod13 ?? true,
      hasExplicitSwitch: optionsOrYear.switchToPeriod13 !== undefined
    };
  }
  if (typeof optionsOrYear === 'boolean') {
    return {
      ejercicio: explicitYear,
      switchToPeriod13: optionsOrYear,
      hasExplicitSwitch: true
    };
  }
  return {
    ejercicio: optionsOrYear ?? explicitYear,
    switchToPeriod13: true,
    hasExplicitSwitch: false
  };
}
