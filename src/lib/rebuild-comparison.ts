import type { TypedSupabaseClient } from './supabase';
import { readRebuildComparison, type RebuildScope } from '../shared/rebuild-comparison';

// El laboratorio inyecta el cliente. No crear conexiones ni resolver un proyecto por defecto.
export async function fetchRebuildComparison(client: Pick<TypedSupabaseClient, 'rpc'>, scope: RebuildScope) {
  const { data, error } = await client.rpc('rebuild_exercise', {
    p_company: scope.company, p_year: scope.year, p_action: 'read', p_data: {}
  });
  if (error) throw new Error(error.message);
  return readRebuildComparison(data, scope);
}
