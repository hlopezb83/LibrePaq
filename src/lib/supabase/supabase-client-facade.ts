import type { LibrePaqDataClient } from '../data-client.types';
import { supabaseAccountLedger } from './supabase-account-ledger';
import { supabaseAccountingRules } from './supabase-accounting-rules';
import { supabaseAdminApi } from './supabase-admin';
import { supabaseAdminEnterpriseApi } from './supabase-admin-enterprise';
import { supabaseAdminOpsApi } from './supabase-admin-ops';
import { supabaseAnnualTax } from './supabase-annual-tax';
import { supabaseBackupRestore } from './supabase-backup-restore';
import { supabaseBank } from './supabase-bank';
import { supabaseBankN1 } from './supabase-bank-n1';
import { supabaseCfdi } from './supabase-cfdi';
import { supabaseClosingAndVerification } from './supabase-closing-verification';
import { supabaseCloudExtras } from './supabase-cloud-extras';
import { supabaseCompaniesAndAccounts } from './supabase-companies-accounts';
import { supabaseCxcSat } from './supabase-cxc-sat';
import { supabaseDiot } from './supabase-diot';
import { supabaseFielAndSoap } from './supabase-fiel-soap';
import { supabaseFiscalAndAssets } from './supabase-fiscal-assets';
import { supabaseFiscalWorkpaper } from './supabase-fiscal-workpaper';
import { supabaseInventory } from './supabase-inventory';
import { supabasePolizas } from './supabase-polizas';
import { supabasePolizasReclassify } from './supabase-polizas-reclassify';
import { supabaseReportsAndDashboard } from './supabase-reports-dashboard';
import { segmentsTemplatesClient } from './supabase-segments-templates';

const { getTaxParameters: getSupabaseTaxParameters, ...supabaseFiscalWorkpaperRest } = supabaseFiscalWorkpaper;

import { supabaseVault } from './supabase-vault';

export const supabaseCloudApi = {
  ...supabaseVault,
  ...supabaseCompaniesAndAccounts,
  ...supabaseAccountLedger,
  ...supabasePolizas,
  ...supabasePolizasReclassify,
  ...supabaseCfdi,
  ...supabaseReportsAndDashboard,
  ...supabaseDiot,
  ...supabaseBank,
  ...supabaseBankN1,
  ...supabaseFiscalAndAssets,
  ...supabaseFiscalWorkpaperRest,
  ...supabaseCxcSat,
  ...supabaseFielAndSoap,
  ...supabaseAdminApi,
  ...supabaseAdminEnterpriseApi,
  ...supabaseAdminOpsApi,
  ...supabaseBackupRestore,
  ...supabaseClosingAndVerification,
  ...supabaseAccountingRules,
  ...supabaseAnnualTax,
  ...supabaseInventory,
  ...segmentsTemplatesClient,
  ...supabaseCloudExtras,
  getTaxParameters: (companyId: string, year?: number, period?: number) =>
    getSupabaseTaxParameters(companyId, year ?? new Date().getFullYear(), period)
} satisfies LibrePaqDataClient;
