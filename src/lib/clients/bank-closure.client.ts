import { isCloudBackendActive, isSupabaseConfigured, supabase } from '../supabase';
import { isGuestDemoMode } from '../sandbox/guest-demo-mode';

export function canUseCloudBankClosure(): boolean {
  return isCloudBackendActive() && isSupabaseConfigured && Boolean(supabase) && !isGuestDemoMode();
}

export async function deleteBankClosureBalanceCloud(
  companyId: string,
  accountId: string,
  ejercicio: number,
  periodo: number
): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase
    .from('bank_reconciliation_closures')
    .delete()
    .eq('company_id', companyId)
    .eq('account_id', accountId)
    .eq('ejercicio', ejercicio)
    .eq('periodo', periodo);
  if (error) throw new Error(error.message);
}
