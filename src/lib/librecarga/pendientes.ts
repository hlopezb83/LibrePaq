import { getRequiredSupabase } from '../supabase';
import { chunkArray, fetchAllRows } from '../supabase/supabase-pagination';
import { FIELDS } from './consultas';
import { catalog } from './catalogos';
import { groupByCause, type Cause } from './causas';
import type { BridgeData, Proposal } from './types';

export type Pending = Pick<Proposal, 'id' | 'company_id' | 'source' | 'kind' | 'status' | 'version' | 'updated_at' |
  'previous_poliza_id' | 'reason'> & Pick<BridgeData, 'date' | 'amount' | 'currency' | 'rate' | 'state' | 'reference' |
  'foreign' | 'opening' | 'bankId' | 'targetBankId' | 'support' | 'category' | 'issue' | 'thirdParty' | 'allocations' |
  'originalAmount' | 'coveredAmount' | 'coveredOn' | 'commissions' | 'method'>;

const fields = 'id,company_id,source,kind,status,version,updated_at,previous_poliza_id,reason,' +
  'date:data->>date,reference:data->>reference,amount:data->amount,currency:data->>currency,rate:data->rate,' +
  'state:data->>state,foreign:data->foreign,opening:data->opening,bankId:data->>bankId,targetBankId:data->>targetBankId,' +
  'support:data->>support,category:data->>category,issue:data->>issue,thirdParty:data->>thirdParty,allocations:data->allocations,' +
  'originalAmount:data->originalAmount,coveredAmount:data->coveredAmount,coveredOn:data->>coveredOn,' +
  'commissions:data->commissions,method:data->>method';
const pending = ['pending', 'blocked', 'rejected'] as const;

// El historial conserva el estado rechazado incluso si ya llegó otra versión aprobada.
// Sólo esos orígenes requieren la segunda lectura, sin documentos ni datos monetarios.
async function currentCases(company: string, rows: Pending[], db: ReturnType<typeof getRequiredSupabase>) {
  const rejected = rows.filter(r => r.status === 'rejected');
  if (!rejected.length) return rows;
  const versions = new Map<string, number>();
  for (const sources of chunkArray([...new Set(rejected.map(r => r.source))], 25)) {
    const history = await fetchAllRows((from, to) =>
      db.from('lc_proposals').select('kind,source,version').eq('company_id', company)
        .in('source', sources).order('id').range(from, to), 100);
    for (const h of history) {
      const key = h.kind + ':' + h.source;
      versions.set(key, Math.max(versions.get(key) ?? 0, h.version));
    }
  }
  return rows.filter(r => r.status !== 'rejected' || versions.get(r.kind + ':' + r.source) === r.version);
}

// La paginación por clave evita saltar filas si otra persona retira un caso de la bandeja.
// El listado nunca necesita los XML ni el detalle completo de cada evento.
async function queue(company: string, db: ReturnType<typeof getRequiredSupabase>) {
  const rows: Pending[] = [];
  let after = '';
  for (;;) {
    let query = db.from('lc_proposals').select(fields).eq('company_id', company)
      .in('status', pending).order('id').limit(500);
    if (after) query = query.gt('id', after);
    const { data, error } = await query.overrideTypes<Pending[], { merge: false }>();
    if (error) throw Error(error.message);
    const last = data.at(-1);
    if (!last) return currentCases(company, rows, db);
    if (last.id <= after || data.some(p => p.company_id !== company || !pending.some(s => p.status === s))) {
      throw Error('La bandeja cambió durante la lectura. Recalcula las causas.');
    }
    after = last.id;
    rows.push(...data);
  }
}

export async function reviewGroups(company: string, db = getRequiredSupabase()) {
  const [rows, options] = await Promise.all([queue(company, db), catalog(company, db)]);
  return groupByCause(company, rows, options);
}

export function revisionKey(p: Pick<Proposal, 'id' | 'company_id' | 'version' | 'updated_at'>) {
  return [p.company_id, p.id, p.version, p.updated_at].join(':');
}

export async function caseDetail(company: string, item: Pending, db = getRequiredSupabase()) {
  const { data, error } = await db.from('lc_proposals').select(FIELDS)
    .eq('company_id', company).eq('id', item.id).eq('version', item.version).maybeSingle();
  if (error) throw Error(error.message);
  if (!data || data.company_id !== company || revisionKey(data) !== revisionKey(item) || data.status !== item.status ||
    !(await currentCases(company, [item], db)).length) {
    throw Error('La propuesta cambió. Recalcula las causas antes de revisarla.');
  }
  return data;
}

export function reviewSummary(snapshot: Cause, groups: Cause[], exceptions: Set<string>) {
  const before = new Set(snapshot.rows.map(revisionKey).filter(k => !exceptions.has(k)));
  const still = new Set(groups.find(g => g.code === snapshot.code)?.rows.map(revisionKey));
  const changed = groups.filter(g => g.code !== snapshot.code).flatMap(g => g.rows)
    .filter(p => before.has(revisionKey(p))).length;
  const remaining = [...before].filter(k => still.has(k)).length;
  return { changed, remaining, retired: before.size - changed - remaining };
}
