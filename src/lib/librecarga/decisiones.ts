import { reviewError } from './erroresRevision';
import type { getRequiredSupabase } from '../supabase';
import { fail } from './cuentas';
import type { Company } from '../../shared/types';
import type { Plan, Proposal, ReviewOptions } from './types';

export async function reviewDecision(
  company: Company,
  p: Proposal,
  options: ReviewOptions,
  action: 'approve' | 'reject',
  reason: string,
  shown: Plan | undefined,
  db: ReturnType<typeof getRequiredSupabase>,
  compute: typeof import('./servicio').preview,
) {
  if (action === 'reject' && !reason.trim()) fail('Captura el motivo de rechazo.');
  const { data: current, error: readError } = await db.from('lc_proposals').select('status,poliza_id').eq(
    'company_id',
    company.id,
  ).eq('id', p.id).single();
  if (readError || !current) fail(readError?.message || 'No se encontró la propuesta de esta empresa.');
  if (
    (action === 'approve' && ['approved', 'linked'].includes(current.status)) ||
    (action === 'reject' && current.status === 'rejected')
  ) return current;
  if (!['blocked', 'pending'].includes(current.status)) {
    fail('La propuesta ya fue resuelta por otra revisión.');
  }
  if (action === 'approve' && !shown) fail('Revisa los movimientos antes de aprobar.');
  if (
    action === 'approve' &&
    JSON.stringify(await compute(company, p.id, options, db)) !== JSON.stringify(shown)
  ) fail('Cambió la propuesta o su catálogo. Vuelve a calcular y revisar.');
  const { data, error } = await db.rpc('lc_review', {
    p_company: company.id,
    p_event: p.id,
    p_action: action,
    p_reason: reason.trim(),
    p_poliza: shown?.poliza ?? null,
    p_movements: shown?.movements ?? [],
    p_cfdi: shown?.cfdi ?? null,
  });
  if (error) {
    throw Error(reviewError(error.message, !!p.data.foreign));
  }
  const status = typeof data === 'object' && data && 'status' in data ? data.status : null;
  if (action === 'approve' ? !['approved', 'linked'].includes(String(status)) : status !== 'rejected') {
    fail('La propuesta se resolvió con otro estado. Actualiza la bandeja.');
  }
  return data;
}
