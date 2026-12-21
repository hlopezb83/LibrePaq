import type { Company } from '../../shared/types';
import { getRequiredSupabase } from '../supabase';
import { assertSupabasePeriodOpen } from '../supabase/supabase-polizas-locks';
import { catalog } from './catalogos';
import { FIELDS } from './consultas';
import { fail } from './cuentas';
import { reviewError } from './erroresRevision';
import { type Pending, revisionKey } from './pendientes';
import { buildLibreCargaProposal, initialReviewDate, validDate } from './propuesta';
import { preview } from './servicio';
import type { Plan, Proposal } from './types';

export const batchLimit = 20;
export const batchKey = (p: Pending) => [p.company_id, p.kind, p.currency, p.date.slice(0, 7)].join(':');
export function compatibleBatches(code: string, rows: Pending[]) {
  const seen = new Set<string>(), repeated = new Set<string>();
  if (code.startsWith('manual:')) for (const p of rows) {
    if (!eligibleForBatch(p)) continue;
    const key = batchKey(p);
    if (seen.has(key)) repeated.add(key);
    seen.add(key);
  }
  return repeated;
}

type Db = ReturnType<typeof getRequiredSupabase>;
export type BatchPreview = {
  companyId: string;
  token: string;
  requestId: string;
  items: { row: Pending; plan: Plan }[];
};

const changed = 'La selección o su configuración cambió. Recalcula las causas y previsualiza de nuevo.';
const retry = 'No se pudo confirmar el resultado. Reintenta este mismo lote para recuperar el acuse sin duplicar pólizas.';

export function eligibleForBatch(p: Pending) {
  // En la importación de compras el método puede venir exclusivamente en la Bóveda.
  const purchase = p.kind === 'purchase' && (!p.method || p.method === 'PPD') && p.currency === 'MXN' &&
    (p.allocations?.length ?? 0) <= 1 && !p.allocations?.some(a => a.thirdParty || a.category);
  return p.status === 'pending' && p.state === 'active' && !p.issue && !p.opening && !p.foreign &&
    !p.reason?.trim() && !p.allocations?.some(a => a.thirdParty) &&
    !p.previous_poliza_id && (purchase || p.kind === 'accrual_cost' || p.kind === 'accrual_income') &&
    validDate(p.date) && p.amount > 0 && Number.isFinite(p.amount) &&
    (!p.coveredOn || p.coveredOn.slice(0, 7) <= p.date.slice(0, 7));
}

function selection(company: string, rows: Pending[]) {
  if (rows.length < 2 || rows.length > batchLimit) fail(`Selecciona de 2 a ${batchLimit} propuestas.`);
  const ids = rows.map(p => p.id);
  if (new Set(ids).size !== rows.length || new Set(rows.map(p => p.source)).size !== rows.length) {
    fail('El lote incluye propuestas u operaciones repetidas.');
  }
  if (rows.some(p => p.company_id !== company || !eligibleForBatch(p))) fail(changed);
  const first = rows[0] ?? fail(changed);
  if (rows.some(p => p.kind !== first.kind || p.date.slice(0, 7) !== first.date.slice(0, 7) ||
    p.currency !== first.currency)) fail('Selecciona el mismo tipo de operación, mes y moneda.');
  return ids;
}

function batchError(code: string) {
  if (code === 'LC_BATCH_MIXED') return 'Separa por tipo, mes, moneda y cuentas. En compras usa el mismo proveedor y regla.';
  if (code === 'LC_BATCH_UNSAFE') return 'Revisa cada propuesta. Las compras requieren XML vigente en Bóveda y una misma regla exacta.';
  if (code === 'LC_BATCH_CONFLICT') return 'Esta solicitud ya tiene otra revisión. Consulta la bandeja antes de repetirla.';
  if (/LOCKED|PERIOD_CLOSED/.test(code)) return 'El periodo está cerrado. No se contabilizó el lote.';
  if (/FORBIDDEN|PERMISSION|ACCESS_DENIED/.test(code)) return 'Sin permiso para aprobar en esta empresa.';
  if (/^LC_BATCH_/.test(code)) return changed;
  const detail = reviewError(code, false);
  return detail === code ? 'No se pudo validar el lote. Actualiza la bandeja y revisa las propuestas.' : detail;
}

async function fingerprint(company: string, ids: string[], db: Db) {
  const { data, error } = await db.rpc('lc_batch_fingerprint', { p_company: company, p_events: ids });
  if (error) fail(batchError(error.message));
  return data || fail(changed);
}

function accounts(plan: Plan) {
  return JSON.stringify(['cargo', 'abono'].map(side => [...new Set(plan.movements
    .filter(m => (side === 'cargo' ? m.cargo : m.abono) > 0).map(m => m.accountId))].sort()));
}

// Para los devengos del mismo periodo se consultan una sola vez el catálogo y el cierre.
// El cálculo y las verificaciones de cada póliza son los de la revisión individual.
async function calculate(company: Company, events: Proposal[], db: Db) {
  const first = events[0] ?? fail(changed);
  if (first.kind === 'purchase') return purchases(company, events, db);
  const date = first.data.date;
  const [config] = await Promise.all([
    catalog(company.id, db),
    assertSupabasePeriodOpen(company.id, Number(date.slice(0, 4)), Number(date.slice(5, 7)), db),
  ]);
  return events.map(p => buildLibreCargaProposal(p, {
    ...config, companyId: company.id, companyRfc: company.rfc, documents: [], locked: false,
    options: { date: initialReviewDate(p), openingVerified: false },
  }));
}

// Mantener el cotejo individual de cada XML y las comprobaciones del proveedor.
async function purchases(company: Company, events: Proposal[], db: Db) {
  const plans: Plan[] = [];
  for (let i = 0; i < events.length; i += 3) {
    const next = await Promise.all(events.slice(i, i + 3).map(p =>
      preview(company, p.id, { date: p.data.date, openingVerified: false }, db)));
    plans.push(...next);
  }
  const rule = plans[0]?.poliza.reclassRules?.[0];
  if (!rule || plans.some(({ poliza, cfdi }) => cfdi || poliza.reclassRules?.length !== 1 ||
    poliza.reclassRules[0]?.id !== rule.id || poliza.reclassRules[0].version !== rule.version)) {
    fail(batchError('LC_BATCH_UNSAFE'));
  }
  return plans;
}

export async function previewBatch(company: Company, rows: Pending[], db = getRequiredSupabase()): Promise<BatchPreview> {
  const ids = selection(company.id, rows);
  const token = await fingerprint(company.id, ids, db);
  const { data, error } = await db.from('lc_proposals').select(FIELDS).eq('company_id', company.id).in('id', ids);
  if (error || !data || data.length !== rows.length) fail(changed);
  const byId = new Map(data.map(p => [p.id, p]));
  const events = rows.map(row => {
    const p = byId.get(row.id);
    if (!p || revisionKey(p) !== revisionKey(row) || p.kind !== row.kind || p.source !== row.source ||
      p.status !== row.status || p.data.amount !== row.amount || p.data.date !== row.date ||
      p.data.currency !== row.currency || p.data.state !== row.state ||
      !eligibleForBatch({ ...p, ...p.data })) fail(changed);
    return p;
  });
  const plans = await calculate(company, events, db);
  const template = accounts(plans[0] ?? fail(changed));
  if (plans.some(plan => plan.poliza.evidenceOnly || !plan.movements.length || accounts(plan) !== template)) {
    fail('Las partidas usan cuentas distintas o requieren revisión individual. Separa estas propuestas.');
  }
  if (await fingerprint(company.id, ids, db) !== token) fail(changed);
  return { companyId: company.id, token, requestId: crypto.randomUUID(),
    items: rows.map((row, i) => ({ row, plan: plans[i] ?? fail(changed) })) };
}

// La RPC valida la huella dentro de la transacción. Repetir la misma petición recupera
// incluso un acuse perdido después del COMMIT, cuando ya no hay propuestas pendientes.
export async function approveBatch(company: Company, shown: BatchPreview, db = getRequiredSupabase()) {
  if (shown.companyId !== company.id || !shown.token || !shown.requestId) fail(changed);
  const ids = selection(company.id, shown.items.map(i => i.row));
  const { data, error } = await db.rpc('lc_review_batch', {
    p_company: company.id, p_request: shown.requestId, p_fingerprint: shown.token,
    p_items: shown.items.map(({ row, plan }) =>
      ({ id: row.id, poliza: plan.poliza, movements: plan.movements, cfdi: plan.cfdi })),
  });
  if (error) fail(error.message.startsWith('LC_') ? batchError(error.message) : retry);
  if (data?.requestId !== shown.requestId || data.count !== ids.length || !Array.isArray(data.results) ||
    data.results.length !== ids.length || new Set(data.results.map(r => r.poliza_id)).size !== ids.length) fail(retry);
  return ids.map(id => {
    const result = data.results.find(r => r.id === id);
    if (!result?.poliza_id || result.status !== 'approved') fail(retry);
    return { id, polizaId: result.poliza_id };
  });
}
