import { getRequiredSupabase, supabase } from '../supabase';
import { assertSupabasePeriodOpen } from './supabase-polizas-mappers';

/**
 * Candado de periodo para pérdidas fiscales (Art. 57 LISR): la declaración anual vive en los
 * periodos 12 y 13 del ejercicio. Paridad con `upsertFiscalLossRepo` / `deleteFiscalLossRepo`
 * de SQLite (Ronda 16 · P1-02).
 */
export async function assertSupabaseFiscalLossPeriodsOpen(companyId: string, ejercicio?: number): Promise<void> {
  if (!supabase) return;
  let year = ejercicio && ejercicio >= 2000 ? Math.round(ejercicio) : 0;
  if (!year) {
    const { data, error } = await getRequiredSupabase()
      .from('companies')
      .select('current_year')
      .eq('id', companyId)
      .maybeSingle();
    if (error) throw new Error(`[Supabase Candado] No se pudo resolver el ejercicio activo: ${error.message}`);
    year = Number((data as { current_year?: number } | null)?.current_year ?? 0);
  }
  if (!year) throw new Error('[Supabase Candado] No se pudo determinar el ejercicio para validar el candado fiscal.');
  await assertSupabasePeriodOpen(companyId, year, 12);
  await assertSupabasePeriodOpen(companyId, year, 13);
}
