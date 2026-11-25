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
  deleteCustomInpcEntry
};

export default supabaseCloudApi;
