import { getRequiredSupabase } from './supabase';
import type { FinancialStatementsResponse } from '../shared/types';
import { canReadExerciseReports } from './rebuild-year';
import { readExerciseReport } from './supabase/supabase-reports-version';

export async function loadExerciseReport(
  company: string, year: number, period: number, expected?: FinancialStatementsResponse['simulation']
) {
  if (!canReadExerciseReports()) throw Error('El laboratorio de informes no está disponible.');
  if (!Number.isInteger(period) || period < 1 || period > 13) throw Error('Elige un periodo del 1 al 13.');
  const { data, error } = await getRequiredSupabase().rpc('exercise_ledger', {
    p_company: company, p_year: year,
    ...(expected ? { p_book: expected.book, p_generation: expected.generation } : {})
  });
  if (error?.code === '42501') throw Error('Solicita al despacho permiso para consultar el ejercicio.');
  if (error) throw Error('No se pudo verificar el libro activo. Actualiza el reporte.');
  // Sólo NULL explícito indica que la empresa y ejercicio no participan en el piloto.
  return data === null ? null : readExerciseReport(data,company,year);
}
