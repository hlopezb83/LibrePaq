import { z } from 'zod';
import { fetchWithTimeout } from './api/api-helpers';
import { isGuestDemoMode } from './sandbox/guest-demo-mode';
import { getRequiredSupabase, isCloudBackendActive } from './supabase';
import { isReadOnlyWriteBlocked } from './support-impersonation';

export type Scope = { company: string; journal: string; actor: string };
const count = z.number().int().nonnegative();
const verified = z.object({
  company: z.string(), journal: z.string(), individual: count, grouped: count,
  otherJournals: count, revision: z.string().regex(/^[a-f0-9]{64}$/)
});
export type Impact =
  | ({ status: 'verified' } & z.infer<typeof verified>)
  | { status: 'unavailable' | 'denied' | 'stale' };

/** Ningún fallo de lectura equivale a una consulta sin cruces. */
export async function consultarCruces({ company, journal, actor }: Scope): Promise<Impact> {
  if (isReadOnlyWriteBlocked()) return { status: 'stale' };
  if (isGuestDemoMode()) return { status: 'unavailable' };
  const cloud = isCloudBackendActive();
  if (!actor && !cloud) return { status: 'unavailable' };
  if (!actor || !company || !journal) return { status: 'stale' };
  try {
    if (!cloud) {
      const query = new URLSearchParams({ companyId: company });
      const url = '/api/polizas/' + encodeURIComponent(journal) + '/bank-impact?' + query;
      const res = await fetchWithTimeout(url, { cache: 'no-store', headers: { 'X-Expected-Actor': actor } }, 8000);
      if (res.status === 403) return { status: 'denied' };
      if (res.status === 401 || res.status === 404) return { status: 'stale' };
      if (!res.ok) return { status: 'unavailable' };
      return validate(await res.json(), company, journal);
    }
    const { data, error } = await getRequiredSupabase().rpc('erp_journal_bank_impact', {
      p_company: company, p_journal: journal, p_actor: actor
    }).abortSignal(AbortSignal.timeout(8000));
    if (error) {
      if (error.code === '42501') return { status: 'denied' };
      if (['BANK_SESSION', 'BANK_JOURNAL'].includes(error.message)) return { status: 'stale' };
      return { status: 'unavailable' };
    }
    return validate(data, company, journal);
  } catch {
    return { status: 'unavailable' };
  }
}

function validate(data: unknown, company: string, journal: string): Impact {
  const current = verified.parse(data);
  if (current.company !== company || current.journal !== journal) return { status: 'stale' };
  return { status: 'verified', ...current };
}

export function conRiesgo(check: Impact) {
  return check.status !== 'verified' || check.individual + check.grouped > 0;
}

export function mismoAlcance(before: Impact, after: Impact) {
  if (before.status !== 'verified' || after.status !== 'verified') return before.status === after.status;
  return before.revision === after.revision && before.company === after.company && before.journal === after.journal &&
    before.individual === after.individual && before.grouped === after.grouped && before.otherJournals === after.otherJournals;
}

export function resumenCruces(check: Impact) {
  if (check.status === 'stale') return 'La sesión o la póliza cambió. Vuelve a abrirla antes de guardar.';
  if (check.status === 'denied') return 'Sin permiso para verificar cruces en Bancos. Consulta a Contabilidad.';
  if (check.status !== 'verified') return 'No se pudieron verificar los cruces bancarios.';
  if (!conRiesgo(check)) return 'No se encontraron cruces bancarios para esta póliza.';
  const { individual, grouped, otherJournals } = check;
  return [
    individual ? individual === 1 ? '1 línea individual' : individual + ' líneas individuales' : '',
    grouped ? grouped === 1 ? '1 línea agrupada' : grouped + ' líneas agrupadas' : '',
    otherJournals ? otherJournals === 1 ? '1 póliza adicional vinculada' : otherJournals + ' pólizas adicionales vinculadas' : ''
  ].filter(Boolean).join(' · ') + '.';
}
