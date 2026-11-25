import type { AccountNature, AccountType } from '../types';

function typeFromNumericPrefix(digits: string): AccountType {
  const first = digits.charAt(0);
  if (first === '1') return 'ACTIVO';
  if (first === '2') return 'PASIVO';
  if (first === '3') return 'CAPITAL';
  if (first === '4') return 'INGRESOS';
  if (first === '5') return 'COSTOS';
  if (first === '6') return 'GASTOS';
  if (first === '7') {
    const clean3 = digits.slice(0, 3);
    return clean3 === '702' || clean3 === '704' ? 'INGRESOS' : 'GASTOS';
  }
  return 'ORDEN';
}

/**
 * Clasifica el rubro contable por prefijo numérico SAT/CONTPAQi,
 * ubicando 402 en INGRESOS y 7xx (RIF) en INGRESOS/GASTOS (nunca ORDEN).
 * Las cuentas locales `801-*` se clasifican por su código agrupador SAT (`satGroupCode`).
 */
export function inferAccountTypeFromCode(
  code: string,
  rawTypeHint?: string,
  satGroupCode?: string
): AccountType {
  const hint = (rawTypeHint || '').trim().toUpperCase();
  if (hint && hint !== 'A' && hint !== 'D' && hint !== 'ACREEDORA' && hint !== 'DEUDORA') {
    if (hint === 'ACTIVO' || hint.startsWith('ACT') || /^A[AD]$/.test(hint)) return 'ACTIVO';
    if (hint === 'PASIVO' || hint.startsWith('P')) return 'PASIVO';
    if (hint === 'COSTOS' || hint.startsWith('COSTO')) return 'COSTOS';
    if (hint === 'CAPITAL' || hint.startsWith('C')) return 'CAPITAL';
    if (hint === 'INGRESOS' || hint.startsWith('I')) return 'INGRESOS';
    if (hint === 'GASTOS' || hint.startsWith('E') || hint.startsWith('G')) return 'GASTOS';
    if (hint === 'ORDEN' || hint.startsWith('O')) return 'ORDEN';
  }

  const digits = code.replace(/[^0-9]/g, '');
  if (digits.slice(0, 3) === '801') {
    const satDigits = (satGroupCode || '').replace(/[^0-9]/g, '');
    return satDigits && satDigits.slice(0, 3) !== '801' ? typeFromNumericPrefix(satDigits) : 'ORDEN';
  }
  const trimmed = code.trim();
  return typeFromNumericPrefix(trimmed.charAt(0) === '7' ? digits : trimmed);
}

/** Cuentas complementarias (contra-cuentas) de naturaleza contraria a su rubro. */
const ACREEDORA_PREFIXES_3 = new Set(['108', '171', '172', '173', '183', '503', '702', '704']);
const DEUDORA_PREFIXES_3 = new Set(['402']);
const DEUDORA_SUBACCOUNTS_5 = new Set(['30402', '30502']);
const ACREEDORA_SUBACCOUNTS_5 = new Set<string>();

function satExceptionNature(raw?: string): AccountNature | null {
  const parts = (raw || '').trim().split(/[^0-9]+/).filter(Boolean);
  const head = parts[0] ?? '';
  const sub5 =
    parts.length >= 2 && head.length === 3 && (parts[1] ?? '').length === 2
      ? head + parts[1]
      : parts.length === 1 && head.length >= 5
        ? head.slice(0, 5)
        : '';
  if (sub5 && DEUDORA_SUBACCOUNTS_5.has(sub5)) return 'DEUDORA';
  if (sub5 && ACREEDORA_SUBACCOUNTS_5.has(sub5)) return 'ACREEDORA';
  const c3 = head.slice(0, 3);
  if (c3.length < 3) return null;
  if (ACREEDORA_PREFIXES_3.has(c3)) return 'ACREEDORA';
  if (DEUDORA_PREFIXES_3.has(c3)) return 'DEUDORA';
  return null;
}

/**
 * Infiere la naturaleza contable respetando excepciones SAT:
 * - 108/171/172/173/183 (deterioro y depreciación/amortización acumulada) y 503 son ACREEDORA
 * - 402 (Devoluciones/descuentos sobre ventas) y 304.02 / 305.02 (pérdidas) son DEUDORA
 * - 702 / 704 (Productos financieros) son ACREEDORA
 * Las excepciones se buscan primero en `code` y luego en `satGroupCode`.
 */
export function inferAccountNatureFromCode(
  type: AccountType,
  rawNat?: string,
  code?: string,
  satGroupCode?: string
): AccountNature {
  const n = (rawNat || '').trim().toUpperCase();
  if (n === 'D' || n === 'DEUDORA' || n.endsWith('D')) return 'DEUDORA';
  if (n === 'A' || n === 'ACREEDORA' || n.endsWith('A')) return 'ACREEDORA';

  const exception = satExceptionNature(code) ?? satExceptionNature(satGroupCode);
  if (exception) return exception;

  return type === 'PASIVO' || type === 'CAPITAL' || type === 'INGRESOS'
    ? 'ACREEDORA'
    : 'DEUDORA';
}

/**
 * Normaliza montos de BN.xml: acepta "-1,234.50", "(1,234.50)", "1,234.50-" y "-0".
 * Devuelve un número finito (0 si no es interpretable); nunca `-0`.
 */
export function parseSignedAmount(raw: unknown): number {
  if (typeof raw === 'number') return Number.isFinite(raw) && raw !== 0 ? raw : 0;
  let s = String(raw ?? '').trim().replace(/[$\s,]/g, '');
  if (!s) return 0;
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  if (s.endsWith('-')) {
    negative = !negative;
    s = s.slice(0, -1);
  }
  if (s.startsWith('-')) {
    negative = !negative;
    s = s.slice(1);
  } else if (s.startsWith('+')) {
    s = s.slice(1);
  }
  const value = Number(s);
  if (!Number.isFinite(value) || value === 0) return 0;
  return negative ? -value : value;
}

/** Normaliza el padre: sin auto-padre (`parentCode === code` => null) y sin espacios. */
export function normalizeParentCode(code: string, parentCode?: string | null): string | null {
  const p = parentCode === undefined || parentCode === null ? '' : String(parentCode).trim();
  return p === '' || p === code.trim() ? null : p;
}

export interface AccountGraphNode {
  code: string;
  parentCode?: string | null;
  level?: number;
}

export interface AccountGraphIssue {
  code: string;
  reason: 'CYCLE' | 'MISSING_PARENT' | 'LEVEL_INCOHERENT';
  message: string;
}

/**
 * Valida el grafo de padres: acíclico, padres existentes (opcional) y nivel del hijo
 * estrictamente mayor al del padre. `onlyCodes` limita el reporte a ciertos códigos.
 */
export function validateAccountParentGraph(
  nodes: ReadonlyArray<AccountGraphNode>,
  opts: { requireKnownParent?: boolean; onlyCodes?: ReadonlySet<string> } = {}
): AccountGraphIssue[] {
  const byCode = new Map<string, { parent: string | null; level?: number }>();
  for (const n of nodes) {
    const code = n.code.trim();
    byCode.set(code, { parent: normalizeParentCode(code, n.parentCode), level: n.level });
  }
  const issues: AccountGraphIssue[] = [];
  const report = (issue: AccountGraphIssue): void => {
    if (!opts.onlyCodes || opts.onlyCodes.has(issue.code)) issues.push(issue);
  };

  const state = new Map<string, 1 | 2>();
  for (const start of byCode.keys()) {
    if (state.has(start)) continue;
    const path: string[] = [];
    let cur: string | null = start;
    while (cur !== null && byCode.has(cur) && !state.has(cur)) {
      state.set(cur, 1);
      path.push(cur);
      cur = byCode.get(cur)!.parent;
    }
    if (cur !== null && state.get(cur) === 1) {
      const cycle = path.slice(path.indexOf(cur));
      for (const c of cycle) {
        report({ code: c, reason: 'CYCLE', message: `La cuenta ${c} participa en un ciclo de cuentas padre (${cycle.join(' → ')}).` });
      }
    }
    for (const c of path) state.set(c, 2);
  }

  for (const [code, node] of byCode) {
    if (!node.parent) continue;
    const parent = byCode.get(node.parent);
    if (!parent) {
      if (opts.requireKnownParent) {
        report({ code, reason: 'MISSING_PARENT', message: `La cuenta ${code} referencia un padre inexistente (${node.parent}).` });
      }
      continue;
    }
    if (node.level !== undefined && parent.level !== undefined && node.level <= parent.level) {
      report({
        code,
        reason: 'LEVEL_INCOHERENT',
        message: `La cuenta ${code} (nivel ${node.level}) debe tener nivel mayor que su padre ${node.parent} (nivel ${parent.level}).`
      });
    }
  }
  return issues;
}
