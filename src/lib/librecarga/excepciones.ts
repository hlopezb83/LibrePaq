import { getRequiredSupabase } from '../supabase';
import type { Cause } from './causas';
import type { Pending } from './pendientes';

export const areas = ['Facturación', 'Cuentas por pagar', 'Tesorería', 'Operaciones', 'Comisiones', 'Contabilidad'] as const;
export const trackingStates = { open: 'Abierto', working: 'En proceso', ready: 'Listo para comprobar' };
export const actions = {
  take: 'Tomar caso', assign: 'Asignar', unassign: 'Quitar responsable',
  start: 'Iniciar', ready: 'Listo para comprobar', reopen: 'Reabrir',
};
type Area = typeof areas[number];
export type CaseAction = keyof typeof actions;
export type Tracking = {
  eventId: string; ownerId: string | null; status: keyof typeof trackingStates; version: number; updatedAt: string | null;
};
export type CaseList = { userId: string; members: { id: string; name: string }[]; rows: Tracking[] };
export type Entry = {
  actor: string | null; action: CaseAction; ownerId: string | null; note: string | null; date: string;
  version: number; status: Tracking['status']; eventVersion: number; cause: string;
};
export type CaseParams = {
  p_company: string; p_event: string; p_version: number; p_action: CaseAction; p_owner: string | null;
  p_note: string | null; p_event_version: number; p_event_updated_at: string; p_cause: string;
};
export type Exception = {
  proposal: Pending; track: Tracking; area: Area; suggestion: string;
  title: string; cause: string; mapping?: string;
};

function recommend(cause: string, p: Pending): [Area, string] {
  if (cause === 'map') return ['Contabilidad', 'Corrige la equivalencia de la empresa y comprueba de nuevo la propuesta.'];
  if (cause === 'manual') return ['Contabilidad', 'Revisa las partidas y decide si procede aprobar la propuesta actual.'];
  if (cause === 'reverse') return ['Contabilidad', 'Contrasta la baja con la póliza original y el periodo de reversión.'];
  if (cause === 'opening') return ['Contabilidad', 'Coteja los auxiliares y saldos iniciales antes de proponer la apertura.'];
  if (p.kind.startsWith('purchase') && /pdf/i.test([p.issue, p.reason].join(' '))) {
    return ['Operaciones', 'Adjunta o verifica el PDF original en la factura de proveedor de LibreCarga.'];
  }
  if (cause === 'foreign') return ['Cuentas por pagar', 'Comprueba el PDF original, proveedor, identificación fiscal, país y cuenta.'];
  if (cause === 'rate') return ['Tesorería', 'Verifica la moneda y el tipo de cambio histórico en LibreCarga.'];
  if (cause === 'rep' || p.kind === 'rep') return ['Facturación', 'Coteja el REP vigente con el pago y sus parcialidades.'];
  if (cause === 'bank' || cause === 'LC_COMMISSION_BANK_PENDING' ||
    ['payment','receipt','transfer','advance','advance_apply','advance_refund'].includes(p.kind)) {
    return ['Tesorería', 'Coteja la cuenta, el movimiento y las aplicaciones del pago en LibreCarga.'];
  }
  if (p.kind.startsWith('commission')) return ['Comisiones', 'Revisa la comisión, su cobro y la liquidación en LibreCarga.'];
  if (p.kind.startsWith('purchase') || p.kind === 'adjustment') {
    return ['Cuentas por pagar', 'Verifica el comprobante del proveedor y su relación con el costo.'];
  }
  if (p.kind.startsWith('sale') || (p.kind === 'accrual_income' &&
    (cause === 'invoice' || /factura/i.test(p.issue || p.reason || '')))) {
    return ['Facturación', 'Verifica la factura, sus conceptos y el embarque vinculado en LibreCarga.'];
  }
  return ['Operaciones', 'Revisa el expediente, la distribución y el soporte del concepto en LibreCarga.'];
}

// El estado de la propuesta vigente decide si el caso sigue abierto. Una exclusión
// local de Por causa no crea seguimiento ni retira un caso del centro.
export function exceptionRows(company: string, groups: Cause[], directory: CaseList) {
  const tracks = new Map(directory.rows.map(row => [row.eventId, row]));
  const rows: Exception[] = [];
  for (const group of groups) {
    const cause = group.code.split(':', 1)[0]!;
    for (const p of group.rows) {
      if (p.company_id !== company || !['blocked','pending','rejected'].includes(p.status)) continue;
      const track = tracks.get(p.id);
      if (cause === 'manual' && !track) continue;
      const [area, suggestion] = recommend(cause, p);
      rows.push({ proposal: p, cause, area, suggestion, mapping: group.mapping,
        title: cause === 'manual' ? 'Comprobar la propuesta actual' : group.title,
        track: track ?? { eventId:p.id, ownerId:null, status:'open', version:0, updatedAt:null } });
    }
  }
  return rows;
}

export type CaseFilters = { owner: string; area: string; status: string; search: string };
export function filterCases(rows: Exception[], filters: CaseFilters, userId: string) {
  const { owner, area, status, search } = filters;
  const term = search.toLocaleUpperCase('es-MX').trim();
  return rows.filter(({ track, area: group, proposal: p, title }) =>
    (!owner || track.ownerId === (owner === 'mine' ? userId : owner === 'none' ? null : owner)) &&
    (!status || track.status === status) && (!area || group === area) &&
    (!term || [title,p.reference,p.reason,p.issue,p.source,...(p.allocations || []).map(a => a.reference)]
      .join(' ').toLocaleUpperCase('es-MX').includes(term)));
}

const errors: Record<string, string> = {
  LC_EXCEPTION_STALE: 'El caso cambió. Actualiza los casos antes de continuar.',
  LC_EXCEPTION_MEMBER: 'El responsable ya no está disponible para esta empresa.',
  LC_EXCEPTION_OWNER: 'Solo el responsable puede avanzar este caso.',
  LC_EXCEPTION_ACTION: 'Esta acción no corresponde al estado actual del caso.',
  LC_EXCEPTION_CAUSE: 'La causa cambió. Actualiza los casos para revisarla.',
  LC_EXCEPTION_NOTE: 'Usa una nota en texto plano de hasta 500 caracteres.',
  LC_FORBIDDEN: 'Revisa tus permisos contables en esta empresa.',
  LC_NOT_CONNECTED: 'La conexión con LibreCarga ya no está activa.',
};
function result<T>({ data, error }: { data: T | null; error: { message: string } | null }): T {
  if (error || data == null) throw Error(errors[error?.message ?? ''] ??
    'No se pudo confirmar el resultado. Actualiza los casos y consulta la bitácora antes de reintentar.');
  return data;
}
export async function caseList(company: string, db = getRequiredSupabase()) {
  return result(await db.rpc('lc_exception_list', { p_company: company }));
}
export async function caseHistory(company: string, event: string, db = getRequiredSupabase()) {
  return result(await db.rpc('lc_exception_history', { p_company: company, p_event: event }));
}
export async function updateCase(company: string, row: Exception, action: CaseAction, owner: string, note: string,
  db = getRequiredSupabase()) {
  const { track, proposal: p, cause } = row;
  if (p.company_id !== company || track.eventId !== p.id) throw Error(errors.LC_FORBIDDEN);
  if (action === 'assign' && !owner) throw Error(errors.LC_EXCEPTION_MEMBER);
  if (note.trim().length > 500) throw Error(errors.LC_EXCEPTION_NOTE);
  const updated = result(await db.rpc('lc_exception_update', {
    p_company: company, p_event: p.id, p_version: track.version, p_action: action,
    p_owner: action === 'assign' ? owner : null, p_note: note.trim() || null,
    p_event_version: p.version, p_event_updated_at: p.updated_at, p_cause: cause,
  }));
  if (updated.eventId !== p.id || updated.version !== track.version + 1) throw Error(errors.LC_EXCEPTION_STALE);
  return updated;
}
