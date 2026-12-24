import { fromCents, sumCents, toCents } from '../../shared/engine/invariants-and-math';
import type { Account, PolizaTemplateMovement } from '../../shared/types';
import { bankChoiceRequired } from '../../shared/engine/add-posting-bank-choice';

export interface TemplateDraftRow extends PolizaTemplateMovement {
  id: string;
}

export function createBlankTemplateDraftRow(
  overrides: Partial<PolizaTemplateMovement> = {}
): TemplateDraftRow {
  return {
    id: crypto.randomUUID(),
    accountCode: '',
    concepto: '',
    cargoFixed: 0,
    abonoFixed: 0,
    cargoPct: 0,
    abonoPct: 0,
    ...overrides
  };
}

export function createInitialTemplateDraftRows(affectable: readonly Account[]): TemplateDraftRow[] {
  const blank = bankChoiceRequired(affectable);
  return [
    createBlankTemplateDraftRow({
      accountCode: blank ? '' : affectable[0]?.code || '601-01-003',
      cargoFixed: 1000,
      abonoFixed: 0
    }),
    createBlankTemplateDraftRow({
      accountCode: blank ? '' : affectable[1]?.code || '102-01-001',
      cargoFixed: 0,
      abonoFixed: 1000
    })
  ];
}

export function toTemplateDraftRows(rows: readonly PolizaTemplateMovement[]): TemplateDraftRow[] {
  return rows.map((row) => ({ ...row, id: crypto.randomUUID() }));
}

export function stripTemplateDraftIds(rows: readonly TemplateDraftRow[]): PolizaTemplateMovement[] {
  return rows.map(({ id: _ignored, ...rest }) => rest);
}

export interface TemplateValidationResult {
  isValid: boolean;
  error: string | null;
  missingAccountCodes: string[];
  usesPct: boolean;
  sumCargoFixed: number;
  sumAbonoFixed: number;
  sumCargoPct: number;
  sumAbonoPct: number;
}

export function validatePolizaTemplateDraft(params: {
  name: string;
  rows: readonly PolizaTemplateMovement[];
  affectableAccounts: readonly Account[];
}): TemplateValidationResult {
  const { name, rows, affectableAccounts } = params;
  const affectableCodes = new Set(
    affectableAccounts.filter((a) => a.isAffectable).map((a) => a.code)
  );
  const missingAccountCodes = rows
    .map((r) => r.accountCode)
    .filter((code) => !code || !affectableCodes.has(code));

  const sumCargoFixed = fromCents(sumCents(rows.map((r) => Number(r.cargoFixed || 0))));
  const sumAbonoFixed = fromCents(sumCents(rows.map((r) => Number(r.abonoFixed || 0))));
  const sumCargoPct = Number(rows.reduce((s, r) => s + Number(r.cargoPct || 0), 0).toFixed(4));
  const sumAbonoPct = Number(rows.reduce((s, r) => s + Number(r.abonoPct || 0), 0).toFixed(4));
  const usesPct = rows.some((r) => Number(r.cargoPct || 0) > 0 || Number(r.abonoPct || 0) > 0);

  if (!name.trim()) {
    return { isValid: false, error: 'Ingresa un nombre para la pre-póliza.', missingAccountCodes, usesPct, sumCargoFixed, sumAbonoFixed, sumCargoPct, sumAbonoPct };
  }
  if (rows.length < 2) {
    return { isValid: false, error: 'Una pre-póliza requiere al menos 2 partidas (partida doble).', missingAccountCodes, usesPct, sumCargoFixed, sumAbonoFixed, sumCargoPct, sumAbonoPct };
  }
  if (missingAccountCodes.length > 0) {
    return {
      isValid: false,
      error: `Hay partidas con cuentas faltantes o no afectables: ${Array.from(new Set(missingAccountCodes.filter(Boolean))).join(', ') || 'sin seleccionar'}.`,
      missingAccountCodes,
      usesPct,
      sumCargoFixed,
      sumAbonoFixed,
      sumCargoPct,
      sumAbonoPct
    };
  }
  for (const r of rows) {
    const cf = Number(r.cargoFixed || 0);
    const af = Number(r.abonoFixed || 0);
    const cp = Number(r.cargoPct || 0);
    const ap = Number(r.abonoPct || 0);
    if (cf < 0 || af < 0 || cp < 0 || ap < 0) {
      return { isValid: false, error: 'No se permiten importes o porcentajes negativos.', missingAccountCodes, usesPct, sumCargoFixed, sumAbonoFixed, sumCargoPct, sumAbonoPct };
    }
    if ((cf > 0 && af > 0) || (cp > 0 && ap > 0)) {
      return { isValid: false, error: 'Cada partida debe tener solo Cargo o solo Abono.', missingAccountCodes, usesPct, sumCargoFixed, sumAbonoFixed, sumCargoPct, sumAbonoPct };
    }
  }

  const fixedBalanced = toCents(sumCargoFixed) === toCents(sumAbonoFixed);
  const pctBalanced = Math.abs(sumCargoPct - sumAbonoPct) < 0.01;
  const hasAnyValue = toCents(sumCargoFixed) > 0 || sumCargoPct > 0;
  if (!hasAnyValue || !fixedBalanced || !pctBalanced) {
    return {
      isValid: false,
      error: 'La pre-póliza debe cuadrar en partida doble (Debe = Haber en importes fijos y/o porcentajes > 0).',
      missingAccountCodes,
      usesPct,
      sumCargoFixed,
      sumAbonoFixed,
      sumCargoPct,
      sumAbonoPct
    };
  }

  return {
    isValid: true,
    error: null,
    missingAccountCodes,
    usesPct,
    sumCargoFixed,
    sumAbonoFixed,
    sumCargoPct,
    sumAbonoPct
  };
}
