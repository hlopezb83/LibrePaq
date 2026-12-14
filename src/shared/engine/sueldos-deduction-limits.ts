import { getOfficialUmaAnual } from './annual-tax-reconcile.helper';
import { fromCents, toCents } from './invariants-and-math';
import { PERSONAL_DEDUCTION_CATALOG, TUITION_LEVEL_CAPS_MXN, type PersonalDeductionRow, type Sueldos605ManualInputs } from './sueldos-605.types';

export type DeductionTotals = { cfdiCount: number; grossCents: number; creditCents: number; cashRejectedCents: number };

export function applyAnnualDeductionCaps(
  ejercicio: number, manual: Sueldos605ManualInputs, catAcc: ReadonlyMap<string, DeductionTotals>,
  ingresosTotalesCents: number, ingresosAcumulablesCents: number
) {
  const umaAnual = getOfficialUmaAnual(ejercicio);
  const fiveUmasCents = toCents(umaAnual * 5);
  const fifteenPctCents = Math.round(ingresosTotalesCents * 0.15);
  const topeGlobalCents = Math.min(fifteenPctCents, fiveUmasCents);

  let remainingGlobalCents = topeGlobalCents;
  const deductionRows: PersonalDeductionRow[] = [];
  let totalFacturadasCents = 0;
  let totalRechazadasCents = 0;
  let totalAplicadasCents = 0;

  for (const code of Object.keys(PERSONAL_DEDUCTION_CATALOG)) {
    const meta = PERSONAL_DEDUCTION_CATALOG[code]!;
    const acc = catAcc.get(code) ?? { cfdiCount: 0, grossCents: 0, creditCents: 0, cashRejectedCents: 0 };
    const netBeforeCapCents = Math.max(0, acc.grossCents - acc.creditCents);
    if (acc.cfdiCount === 0 && netBeforeCapCents === 0 && acc.cashRejectedCents === 0) continue;

    let appliedCents: number;
    let capNote: string | undefined;

    if (code === 'D04') {
      const capD04 = Math.round(ingresosAcumulablesCents * 0.07);
      appliedCents = Math.min(netBeforeCapCents, capD04);
      if (netBeforeCapCents > capD04) capNote = 'Topado al 7% de ingresos acumulables';
    } else if (code === 'D06') {
      const capD06 = Math.min(Math.round(ingresosAcumulablesCents * 0.10), fiveUmasCents);
      appliedCents = Math.min(netBeforeCapCents, capD06);
      if (netBeforeCapCents > capD06) capNote = 'Topado al menor entre 10% o 5 UMAs';
    } else if (code === 'D10') {
      const level = TUITION_LEVEL_CAPS_MXN[manual.nivelColegiaturaD10];
      const capD10 = toCents(level.cap);
      appliedCents = Math.min(netBeforeCapCents, capD10);
      if (netBeforeCapCents > capD10) capNote = `Topado a ${level.label}`;
    } else {
      appliedCents = Math.min(netBeforeCapCents, remainingGlobalCents);
      remainingGlobalCents = Math.max(0, remainingGlobalCents - appliedCents);
      if (netBeforeCapCents > appliedCents) capNote = 'Limitado por tope global Art. 151';
    }

    if (acc.creditCents > acc.grossCents) {
      capNote = 'Nota de crédito supera monto facturado';
    }

    totalFacturadasCents += acc.grossCents;
    totalRechazadasCents += acc.cashRejectedCents;
    totalAplicadasCents += appliedCents;
    deductionRows.push({
      code,
      label: meta.label,
      cfdiCount: acc.cfdiCount,
      grossAmount: fromCents(acc.grossCents),
      creditNotesAmount: fromCents(acc.creditCents),
      rejectedCashAmount: fromCents(acc.cashRejectedCents),
      deductibleBeforeCap: fromCents(netBeforeCapCents),
      appliedAmount: fromCents(appliedCents),
      exemptFromGlobalCap: meta.exemptFromGlobalCap,
      capNote
    });
  }
  return {
    umaAnual, topeGlobalCents, deductionRows, totalFacturadasCents, totalRechazadasCents,
    totalAplicadasCents
  };
}
