import { accrual, accrualIssue, validAccrualAccount } from './devengos';
import { treasuryConflict } from './enlace';
import type { Pending } from './pendientes';
import { kindLabel, type PlanContext } from './types';

type Options = Pick<PlanContext, 'accounts' | 'mappings' | 'segments'>;
export type Cause = { code: string; title: string; mapping?: string; rows: Pending[] };
const titles: Record<string, string> = {
  'role:accrual_income': 'Falta la cuenta de provisiones de ingreso',
  'role:accrual_cost': 'Falta la cuenta de provisiones de costo',
  'role:commission_payable': 'Falta la cuenta de comisiones por pagar',
  'role:cost': 'Falta la cuenta de costos',
  'role:revenue': 'Falta la cuenta de ingresos',
  'role:third_party': 'Falta la cuenta para fondos de terceros',
  'role:unapplied_payment': 'Falta la cuenta de pagos por identificar',
};
function issue(code: string, title: string, mapping?: string) { return { code, title, mapping }; }
function correction(key: string, title?: string) {
  return issue('map:' + key, title || titles[key] || 'Falta una equivalencia contable', key);
}

function classifier(company: string, options: Options) {
  const links = new Map(options.mappings.filter(m => m.company_id === company).map(m => [m.key, m]));
  const accounts = new Map(options.accounts.filter(a => a.companyId === company && a.isAffectable).map(a => [a.id, a]));
  const segments = new Set(options.segments.filter(s => s.companyId === company && s.isActive).map(s => s.id));
  const mapped = (key: string) => accounts.get(links.get(key)?.account_id || '');
  function account(key: string) {
    const a = mapped(key);
    if (!a) return correction(key);
    if (!validAccrualAccount(key, a)) return correction(key, 'Revisar el tipo de cuenta');
    return undefined;
  }
  function origin(p: Pending) {
    const text = p.reason || p.issue || '';
    if (/relaci[oó]n|v[ií]nculo|facturad|facturaci[oó]n/i.test(text)) return issue('invoice', 'Revisar la relación de facturación');
    if (/tipo de cambio|paridad/i.test(text)) return issue('rate', 'Corregir el tipo de cambio');
    if (/banc|cargo|liquidaci[oó]n/i.test(text)) return issue('bank', 'Verificar el movimiento bancario');
    if (/xml|uuid|cfdi/i.test(text)) return issue('cfdi', 'Cotejar el comprobante fiscal');
    if (p.kind === 'rep') return issue('rep', 'Vincular el complemento de pago');
    if (p.status === 'rejected') return issue('rejected:' + p.kind, 'Revisar rechazo · ' + kindLabel[p.kind]);
    return issue('origin:' + (text || p.kind), text || 'Corregir en LibreCarga · ' + kindLabel[p.kind]);
  }
  return function classify(p: Pending) {
    if (p.status !== 'pending' || p.state === 'excluded' || p.state === 'pending' || p.issue) return origin(p);
    if (p.state === 'cancelled') return issue('reverse', 'Revisar la reversión');
    if (p.currency !== 'MXN' && !(Number(p.rate) > 1)) return issue('rate', 'Corregir el tipo de cambio');
    if (p.opening) return issue('opening', 'Cotejar el saldo de apertura');
    const problem = accrualIssue(p.kind, p.source, p);
    if (problem === 'LC_BANK_CURRENCY') return issue('rate', 'Corregir el tipo de cambio');
    if (problem === 'LC_ACCRUAL_SUPPORT') return issue(problem, 'Falta soporte del devengo');
    if (problem === 'LC_COMMISSION_AMOUNT') return issue(problem, 'Corregir el importe de la comisión');
    if (problem) return issue(problem, 'Verificar el soporte de la comisión');
    if (p.kind.startsWith('commission')) {
      const missing = account('role:commission_payable');
      if (missing) return missing;
    }
    if (p.kind.startsWith('accrual_')) {
      const missing = account('role:' + p.kind);
      if (missing) return missing;
    }
    if (accrual(p.kind) && p.allocations?.some(a => !a.thirdParty && !a.category)) {
      const specific = 'category:' + p.kind + ':' + p.category;
      const missing = account(p.category && links.has(specific) ? specific
        : p.kind === 'accrual_income' ? 'role:revenue' : 'role:cost');
      if (missing) return missing;
    }
    if (['payment', 'receipt', 'transfer', 'commission_payment', 'advance', 'advance_refund'].includes(p.kind)) {
      const keys = [p.bankId ? 'bank:' + p.bankId : 'cash:' + p.currency];
      if (p.kind === 'transfer' && p.targetBankId) keys.push('bank:' + p.targetBankId);
      for (const key of keys) {
        const a = mapped(key);
        if (!a || treasuryConflict(company, key, a, options.mappings)) return correction(key, 'Revisar la cuenta de banco o caja');
      }
      if (p.kind === 'commission_payment' && p.bankId && mapped('role:unapplied_payment')?.type !== 'ACTIVO') {
        return correction('role:unapplied_payment');
      }
    }
    for (const part of p.allocations || []) {
      const segment = 'segment:' + part.shipmentId, mode = 'mode:' + part.mode;
      const direct = links.get(segment)?.segment_id;
      if (!segments.has(direct || links.get(mode)?.segment_id || '')) {
        return correction(direct ? segment : mode, 'Falta el segmento de ' + (direct ? part.reference : part.mode));
      }
      const key = part.thirdParty ? 'role:third_party' : part.category && 'category:' + p.kind + ':' + part.category;
      if (key && (!mapped(key) || accrual(p.kind) && account(key))) return correction(key);
    }
    if (p.foreign && p.kind.startsWith('purchase')) return issue('foreign', 'Cotejar PDF y proveedor extranjero');
    return issue('manual:' + p.kind, 'Revisión individual · ' + kindLabel[p.kind]);
  };
}

export function groupByCause(company: string, rows: Pending[], options: Options) {
  const groups = new Map<string, Cause>(), classify = classifier(company, options);
  for (const item of rows) {
    if (item.company_id !== company || !['pending','blocked','rejected'].includes(item.status)) continue;
    const cause = classify(item);
    const group = groups.get(cause.code) || { ...cause, rows: [] as Pending[] };
    group.rows.push(item);
    groups.set(cause.code, group);
  }
  return [...groups.values()].sort((a,b) => b.rows.length - a.rows.length || a.title.localeCompare(b.title));
}
