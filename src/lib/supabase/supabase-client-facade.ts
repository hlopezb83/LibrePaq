import { supabase } from '../supabase';
import { supabaseCompaniesAndAccounts } from './supabase-companies-accounts';
import { supabaseAccountLedger } from './supabase-account-ledger';
import { supabasePolizas } from './supabase-polizas';
import { supabasePolizasReclassify } from './supabase-polizas-reclassify';
import { supabaseCfdi } from './supabase-cfdi';
import { supabaseReportsAndDashboard } from './supabase-reports-dashboard';
import { supabaseDiot } from './supabase-diot';
import { supabaseBank } from './supabase-bank';
import { supabaseFiscalAndAssets } from './supabase-fiscal-assets';
import { supabaseFiscalWorkpaper } from './supabase-fiscal-workpaper';
import { supabaseCxcSat } from './supabase-cxc-sat';
import { supabaseFielAndSoap } from './supabase-fiel-soap';
import { supabaseAdminApi } from './supabase-admin';
import { supabaseAdminEnterpriseApi } from './supabase-admin-enterprise';
import { supabaseAdminOpsApi } from './supabase-admin-ops';
import { supabaseBackupRestore } from './supabase-backup-restore';
import { supabaseClosingAndVerification } from './supabase-closing-verification';
import {
  deleteCustomInpcEntry,
  listCustomInpcEntries,
  upsertCustomInpcEntry
} from './supabase-custom-inpc';

export const supabaseCloudApi = {
  ...supabaseCompaniesAndAccounts,
  ...supabaseAccountLedger,
  ...supabasePolizas,
  ...supabasePolizasReclassify,
  ...supabaseCfdi,
  ...supabaseReportsAndDashboard,
  ...supabaseDiot,
  ...supabaseBank,
  ...supabaseFiscalAndAssets,
  ...supabaseFiscalWorkpaper,
  ...supabaseCxcSat,
  ...supabaseFielAndSoap,
  ...supabaseAdminApi,
  ...supabaseAdminEnterpriseApi,
  ...supabaseAdminOpsApi,
  ...supabaseBackupRestore,
  ...supabaseClosingAndVerification,
  listCustomInpcEntries,
  upsertCustomInpcEntry,
  deleteCustomInpcEntry,
  async unlinkReversedCancelledCfdis(
    companyId: string,
    cfdiIds: string[],
    reversePolizaId?: string
  ): Promise<{ unlinkedCount: number }> {
    if (!supabase) throw new Error('Supabase no disponible');
    const { data, error } = await supabase.rpc('unlink_reversed_cancelled_cfdis_atomic', {
      p_company_id: companyId,
      p_cfdi_ids: cfdiIds,
      p_reverse_poliza_id: reversePolizaId ?? ''
    });
    if (error) throw new Error(error.message);
    const parsed = data as { unlinkedCount?: number; unlinked_count?: number } | null;
    return {
      unlinkedCount: Number(parsed?.unlinkedCount ?? parsed?.unlinked_count ?? cfdiIds.length)
    };
  }
};

export default supabaseCloudApi;
