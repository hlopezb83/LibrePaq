import { supabase } from '../supabase';
import { toCents } from '../../shared/accounting-engine';
import { assertAccountHasNoBankLinesInSupabase, assertNoLockedPeriodsInSupabase } from './supabase-accounts-guards';

export async function deleteAccount(accountId: string): Promise<{ deleted: boolean; hasMovements?: boolean }> {
  if (!supabase) return { deleted: false };
  const { data: acc, error: readError } = await supabase.from('accounts')
    .select('code, company_id, initial_balance')
    .eq('id', accountId)
    .maybeSingle();
  if (readError) throw new Error(readError.message);
  if (!acc) return { deleted: false };

  const { count: movCount, error: movError } = await supabase.from('poliza_movements')
    .select('id', { count: 'exact', head: true }).eq('account_id', accountId);
  if (movError) throw new Error(movError.message);
  if (movCount === null) throw new Error('No se pudo verificar si hay movimientos contables.');
  if (movCount > 0) return { deleted: false, hasMovements: true };

  await assertAccountHasNoBankLinesInSupabase(accountId);
  await assertNoLockedPeriodsInSupabase(String(acc.company_id), 'eliminar cuentas');
  if (toCents(Number(acc.initial_balance ?? 0)) !== 0) {
    throw new Error('No se puede eliminar la cuenta porque tiene saldo inicial distinto de cero.');
  }
  const { count: childCount, error: childError } = await supabase.from('accounts')
    .select('id', { count: 'exact', head: true })
    .eq('company_id', acc.company_id)
    .eq('parent_code', acc.code);
  if (childError) throw new Error(childError.message);
  if (childCount === null) throw new Error('No se pudo verificar si hay subcuentas.');
  if (childCount > 0) throw new Error('No se puede eliminar una cuenta que contiene subcuentas dependientes.');

  const { data, error } = await supabase.from('accounts').delete()
    .eq('id', accountId).eq('company_id', acc.company_id).select('id');
  if (error) throw new Error(error.message);
  return { deleted: data?.length === 1 && data[0]?.id === accountId, hasMovements: false };
}
