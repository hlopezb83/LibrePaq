import { getRequiredSupabase } from '../supabase';
import { fromCents, toCents } from '../../shared/engine/invariants-and-math';
import { getLastDateForPeriod } from '../../shared/date-utils';
import type { Proposal } from './types';

const metrics = ['cxc', 'cxp', 'banks', 'revenue', 'costs'] as const;
type Metric = typeof metrics[number];
export const concepts: Record<Metric,string> = {
  cxc: 'Cuentas por cobrar', cxp: 'Cuentas por pagar', banks: 'Bancos', revenue: 'Ingresos', costs: 'Costos',
};
export type Breakdown = Metric | 'exceptions';
type Amounts = Partial<Record<Metric, number | null>>;
export type SharedCut = {
  period: string; cutoff: string; asOf: string; expected: Amounts; sources: number; covered: number;
  unacknowledged: number; incomplete: number; stale: boolean;
};
export type CloseReport = {
  period: string; cutoff: string; closed: boolean; yearClosed: boolean; actual: Amounts;
  coverage: { pending: number; blocked: number; rejected: number; approved: number; linked: number; unmapped: Metric[] };
  origin: SharedCut | null; difference: Amounts | null;
};
export type DetailRow = {
  code?: string; amount?: number; day: string | null; reference: string | null; uuid: string | null;
  shipment?: string | null; poliza_id: string | null; event_id: string | null;
  kind?: Proposal['kind']; reason?: string | null; status?: Proposal['status'];
};
export type ClosePage = { rows: DetailRow[]; more: boolean };
const errors: Record<string,string> = {
  LC_FORBIDDEN: 'Verifica tus permisos contables en esta empresa.',
  LC_NOT_CONNECTED: 'La conexión con LibreCarga ya no está activa.',
  LC_MONTHLY_PERIOD: 'Elige una fecha entre el inicio de la vinculación y hoy.',
  LC_CATEGORY: 'Elige un rubro del informe.', LC_PAGE: 'Selecciona una página válida.',
};
function result<T>({ data, error }: { data: T | null; error: { message: string } | null }) {
  if (!data || error) throw Error(errors[error?.message ?? ''] ?? 'No se pudo consultar la conciliación. Vuelve a intentar.');
  return data;
}

export async function monthlyClose(company: string, period: string, db = getRequiredSupabase()) {
  const report = result(await db.rpc('lc_monthly_close', { p_company: company, p_period: period }));
  const source = report.origin;
  if (report.period !== period || source && (source.period !== period || source.cutoff !== report.cutoff)) {
    throw Error('Las fechas del corte cambiaron. Actualiza la conciliación.');
  }
  return report;
}
export async function closeDetail(company: string, period: string, metric: Breakdown, page: number, db = getRequiredSupabase()) {
  return result(await db.rpc('lc_monthly_detail', {
    p_company: company, p_period: period, p_metric: metric, p_page: page,
  }));
}

// Validar cada rubro por separado. Una diferencia de otro signo en otra cuenta
// nunca compensa el descuadre y un dato ausente no equivale a un saldo de cero.
function exact(n?: number | null) {
  return n != null && Number.isFinite(n) && Number.isSafeInteger(toCents(n)) && fromCents(toCents(n)) === n ? n : null;
}
export function compareClose(report: CloseReport, now: number) {
  const { coverage, origin } = report;
  const rows = metrics.map(key => {
    const left = exact(origin?.expected?.[key]);
    const right = coverage.unmapped.includes(key) ? null : exact(report.actual?.[key]);
    const delta = exact(report.difference?.[key]);
    const difference = left !== null && right !== null && delta !== null &&
      toCents(left) - toCents(right) === toCents(delta) ? delta : null;
    return { key, left, right, difference };
  });
  const minutes = origin ? (now - Date.parse(origin.asOf)) / 60_000 : NaN;
  const age = Number.isFinite(minutes) && minutes >= -1 ? Math.max(0,Math.floor(minutes)) : null;
  const stale = !!origin && (origin.stale !== false || age === null || minutes > 1440);
  const missing = rows.filter(r => r.difference === null).length;
  const different = rows.filter(r => r.difference !== null && r.difference !== 0).length;
  const pending = coverage.pending + coverage.blocked + coverage.rejected;
  const partialStart = report.cutoff > report.period.slice(0,7) + '-01';
  const partial = partialStart || report.period !== getLastDateForPeriod(Number(report.period.slice(0,4)),Number(report.period.slice(5,7)));
  const uncovered = !origin || !(origin.sources > 0) || origin.covered !== origin.sources ||
    origin.incomplete !== 0 || origin.unacknowledged !== 0;
  const verdict = !origin ? 'Sin corte compartido' : stale ? 'Corte desactualizado' :
    missing || uncovered ? 'Cobertura incompleta' : different ? 'Hay diferencias' :
    pending !== 0 ? 'Hay pendientes de cierre' : partial ? 'Saldos coincidentes al día indicado' :
    'Saldos coincidentes al fin de mes';
  return { rows, stale, age, missing, different, pending, partial, partialStart, uncovered, verdict };
}
