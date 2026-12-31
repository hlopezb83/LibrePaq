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
      cargoFixed: 1000
    }),
    createBlankTemplateDraftRow({
      accountCode: blank ? '' : affectable[1]?.code || '102-01-001',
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

export function usesPercentages(rows: readonly PolizaTemplateMovement[]) {
  return rows.some((r) => Number(r.cargoPct || 0) > 0 || Number(r.abonoPct || 0) > 0);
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
  const result = (error: string | null): TemplateValidationResult => ({
    isValid: error === null, error, missingAccountCodes, usesPct: usesPercentages(rows),
    sumCargoFixed, sumAbonoFixed, sumCargoPct, sumAbonoPct
  });

  if (!name.trim()) return result('Ingresa un nombre para la pre-póliza.');
  if (rows.length < 2) return result('Una pre-póliza requiere al menos 2 partidas (partida doble).');
  if (missingAccountCodes.length > 0) {
    const codes = Array.from(new Set(missingAccountCodes.filter(Boolean))).join(', ') || 'sin seleccionar';
    return result(`Hay partidas con cuentas faltantes o no afectables: ${codes}.`);
  }
  for (const r of rows) {
    const cf = Number(r.cargoFixed || 0);
    const af = Number(r.abonoFixed || 0);
    const cp = Number(r.cargoPct || 0);
    const ap = Number(r.abonoPct || 0);
    if (cf < 0 || af < 0 || cp < 0 || ap < 0) {
      return result('No se permiten importes o porcentajes negativos.');
    }
    if ((cf > 0 && af > 0) || (cp > 0 && ap > 0)) {
      return result('Cada partida debe tener solo Cargo o solo Abono.');
    }
  }

  const fixedBalanced = toCents(sumCargoFixed) === toCents(sumAbonoFixed);
  const pctBalanced = Math.abs(sumCargoPct - sumAbonoPct) < 0.01;
  const hasAnyValue = toCents(sumCargoFixed) > 0 || sumCargoPct > 0;
  if (!hasAnyValue || !fixedBalanced || !pctBalanced) {
    return result('La pre-póliza debe cuadrar en partida doble (Debe = Haber en importes fijos y/o porcentajes > 0).');
  }
  return result(null);
}
