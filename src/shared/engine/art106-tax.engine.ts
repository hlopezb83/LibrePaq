/**
 * Determinación del Pago Provisional de ISR para Personas Físicas con
 * Actividades Empresariales y Profesionales (Art. 106 LISR).
 * Tarifas oficiales Anexo 8 RMF (2023-2025 y actualización inflacionaria Art. 152 LISR 2026+).
 */

export interface Art96Bracket {
  readonly lowerLimit: number;
  readonly limit: number;
  readonly cuota: number;
  readonly pct: number;
}

/** Tarifa mensual base Anexo 8 RMF 2023-2025 (cuotas fijas verificadas al centavo) */
export const ART_96_BRACKETS_2025: readonly Art96Bracket[] = [
  { lowerLimit: 0.01, limit: 746.04, cuota: 0.0, pct: 0.0192 },
  { lowerLimit: 746.05, limit: 6332.05, cuota: 14.32, pct: 0.064 },
  { lowerLimit: 6332.06, limit: 11128.01, cuota: 371.83, pct: 0.1088 },
  { lowerLimit: 11128.02, limit: 12935.82, cuota: 893.63, pct: 0.16 },
  { lowerLimit: 12935.83, limit: 15487.71, cuota: 1182.88, pct: 0.1792 },
  { lowerLimit: 15487.72, limit: 31236.49, cuota: 1640.18, pct: 0.2136 },
  { lowerLimit: 31236.50, limit: 49233.0, cuota: 5004.12, pct: 0.2352 },
  { lowerLimit: 49233.01, limit: 93993.9, cuota: 9236.89, pct: 0.3 },
  { lowerLimit: 93993.91, limit: 125325.2, cuota: 22665.17, pct: 0.32 },
  { lowerLimit: 125325.21, limit: 375975.61, cuota: 32691.18, pct: 0.34 },
  { lowerLimit: 375975.62, limit: Infinity, cuota: 117912.32, pct: 0.35 }
];

/**
 * Tarifa mensual actualizada por inflación acumulada >10% (Art. 152 LISR / Anexo 8 RMF 2026,
 * factor de actualización 1.1321 aplicado sobre la tarifa base 2023-2025).
 */
export const ART_96_BRACKETS_2026: readonly Art96Bracket[] = [
  { lowerLimit: 0.01, limit: 844.59, cuota: 0.0, pct: 0.0192 },
  { lowerLimit: 844.60, limit: 7168.51, cuota: 16.22, pct: 0.064 },
  { lowerLimit: 7168.52, limit: 12598.02, cuota: 420.95, pct: 0.1088 },
  { lowerLimit: 12598.03, limit: 14644.64, cuota: 1011.68, pct: 0.16 },
  { lowerLimit: 14644.65, limit: 17533.64, cuota: 1339.14, pct: 0.1792 },
  { lowerLimit: 17533.65, limit: 35362.83, cuota: 1856.84, pct: 0.2136 },
  { lowerLimit: 35362.84, limit: 55736.68, cuota: 5665.16, pct: 0.2352 },
  { lowerLimit: 55736.69, limit: 106410.5, cuota: 10457.09, pct: 0.3 },
  { lowerLimit: 106410.51, limit: 141880.66, cuota: 25659.23, pct: 0.32 },
  { lowerLimit: 141880.67, limit: 425641.99, cuota: 37009.69, pct: 0.34 },
  { lowerLimit: 425642.00, limit: Infinity, cuota: 133488.54, pct: 0.35 }
];

/** Tarifa anual oficial Art. 152 LISR / Anexo 8 RMF 2023-2025 */
export const ART_152_ANNUAL_BRACKETS_2025: readonly Art96Bracket[] = [
  { lowerLimit: 0.01, limit: 8952.49, cuota: 0.0, pct: 0.0192 },
  { lowerLimit: 8952.50, limit: 75984.55, cuota: 171.88, pct: 0.064 },
  { lowerLimit: 75984.56, limit: 133536.07, cuota: 4461.94, pct: 0.1088 },
  { lowerLimit: 133536.08, limit: 155229.80, cuota: 10723.55, pct: 0.16 },
  { lowerLimit: 155229.81, limit: 185852.57, cuota: 14194.54, pct: 0.1792 },
  { lowerLimit: 185852.58, limit: 374837.88, cuota: 19682.13, pct: 0.2136 },
  { lowerLimit: 374837.89, limit: 590795.99, cuota: 60049.40, pct: 0.2352 },
  { lowerLimit: 590796.00, limit: 1127926.84, cuota: 110842.74, pct: 0.3 },
  { lowerLimit: 1127926.85, limit: 1503902.46, cuota: 271981.99, pct: 0.32 },
  { lowerLimit: 1503902.47, limit: 4511707.37, cuota: 392294.17, pct: 0.34 },
  { lowerLimit: 4511707.38, limit: Infinity, cuota: 1414947.85, pct: 0.35 }
];

/** Tarifa anual Art. 152 LISR actualizada por inflación >10% (Anexo 8 RMF 2026, factor 1.1321) */
export const ART_152_ANNUAL_BRACKETS_2026: readonly Art96Bracket[] = [
  { lowerLimit: 0.01, limit: 10135.11, cuota: 0.0, pct: 0.0192 },
  { lowerLimit: 10135.12, limit: 86022.11, cuota: 194.59, pct: 0.064 },
  { lowerLimit: 86022.12, limit: 151176.19, cuota: 5051.37, pct: 0.1088 },
  { lowerLimit: 151176.20, limit: 175735.66, cuota: 12140.13, pct: 0.16 },
  { lowerLimit: 175735.67, limit: 210403.69, cuota: 16069.64, pct: 0.1792 },
  { lowerLimit: 210403.70, limit: 424353.97, cuota: 22282.14, pct: 0.2136 },
  { lowerLimit: 424353.98, limit: 668840.14, cuota: 67981.93, pct: 0.2352 },
  { lowerLimit: 668840.15, limit: 1276925.98, cuota: 125485.07, pct: 0.3 },
  { lowerLimit: 1276925.99, limit: 1702567.97, cuota: 307910.81, pct: 0.32 },
  { lowerLimit: 1702567.98, limit: 5107703.92, cuota: 444116.23, pct: 0.34 },
  { lowerLimit: 5107703.93, limit: Infinity, cuota: 1601862.46, pct: 0.35 }
];

export interface Art106BracketDetail {
  lowerLimit: number;
  upperLimit: number;
  cuotaFija: number;
  excedente: number;
  marginalRatePct: number;
  impuestoMarginal: number;
}

export function calculateArt106PfIsr(
  baseGravableCents: number,
  periodo: number,
  ejercicio = 2025
): { isrCents: number; effectiveRatePct: number; bracketDetail?: Art106BracketDetail } {
  if (baseGravableCents <= 0) return { isrCents: 0, effectiveRatePct: 0 };
  const m = Math.max(1, Math.min(12, periodo));
  const baseMxn = baseGravableCents / 100;
  const brackets = ejercicio >= 2026 ? ART_96_BRACKETS_2026 : ART_96_BRACKETS_2025;

  let prevLimit = 0;
  for (const b of brackets) {
    const curLimit = b.limit === Infinity ? Infinity : Number((b.limit * m).toFixed(2));
    const curCuota = Number((b.cuota * m).toFixed(2));
    if (baseMxn <= curLimit) {
      const curLower = Number((prevLimit + 0.01).toFixed(2));
      const excedente = Math.max(0, baseMxn - curLower);
      const impuestoMarginal = Number((excedente * b.pct).toFixed(2));
      const isrMxn = Number((curCuota + impuestoMarginal).toFixed(2));
      const isrCents = Math.round(isrMxn * 100);
      const effectiveRatePct = Number(((isrMxn / baseMxn) * 100).toFixed(2));
      return {
        isrCents,
        effectiveRatePct,
        bracketDetail: {
          lowerLimit: curLower,
          upperLimit: curLimit,
          cuotaFija: curCuota,
          excedente: Number(excedente.toFixed(2)),
          marginalRatePct: Number((b.pct * 100).toFixed(2)),
          impuestoMarginal
        }
      };
    }
    prevLimit = curLimit;
  }
  return { isrCents: Math.round(baseMxn * 0.35 * 100), effectiveRatePct: 35.0 };
}

/**
 * Calcula el ISR anual para Personas Físicas conforme al Art. 152 LISR (Anexo 8 RMF 2025/2026).
 */
export function calculateArt152AnnualPfIsr(
  baseGravableCents: number,
  ejercicio = 2025
): { isrCents: number; effectiveRatePct: number; bracketDetail?: Art106BracketDetail } {
  if (baseGravableCents <= 0) return { isrCents: 0, effectiveRatePct: 0 };
  const baseMxn = baseGravableCents / 100;
  const brackets = ejercicio >= 2026 ? ART_152_ANNUAL_BRACKETS_2026 : ART_152_ANNUAL_BRACKETS_2025;

  for (const b of brackets) {
    if (baseMxn <= b.limit) {
      const excedente = Math.max(0, baseMxn - b.lowerLimit);
      const impuestoMarginal = Number((excedente * b.pct).toFixed(2));
      const isrMxn = Number((b.cuota + impuestoMarginal).toFixed(2));
      const isrCents = Math.round(isrMxn * 100);
      const effectiveRatePct = Number(((isrMxn / baseMxn) * 100).toFixed(2));
      return {
        isrCents,
        effectiveRatePct,
        bracketDetail: {
          lowerLimit: b.lowerLimit,
          upperLimit: b.limit,
          cuotaFija: b.cuota,
          excedente: Number(excedente.toFixed(2)),
          marginalRatePct: Number((b.pct * 100).toFixed(2)),
          impuestoMarginal
        }
      };
    }
  }
  return { isrCents: Math.round(baseMxn * 0.35 * 100), effectiveRatePct: 35.0 };
}
