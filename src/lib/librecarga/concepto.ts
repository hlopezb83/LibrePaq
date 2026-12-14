import { getRequiredSupabase } from '../supabase';

export async function changeJournalConcept(company: string, journal: string, previous: string, value: string) {
  const { error } = await getRequiredSupabase().rpc('lc_change_concept', {
    p_company: company, p_poliza: journal, p_previous: previous, p_concept: value.trim(),
  });
  if (error?.message === 'LC_CONCEPT_CHANGED') {
    throw Error('Otra persona editó el concepto. Cancela y vuelve a abrirlo para ver el cambio.');
  }
  if (error?.message === 'LC_PERIOD_LOCKED') throw Error('El periodo ya está cerrado.');
  if (error) throw Error('No se pudo guardar el concepto. Revisa tus permisos y la póliza.');
}
