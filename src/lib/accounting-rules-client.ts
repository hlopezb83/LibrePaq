import { accountingRulesApi } from './api/accounting-rules.api';
import { isCloudBackendActive } from './supabase';
import { supabaseAccountingRules } from './supabase/supabase-accounting-rules';
import { withGuestDemoClient } from './sandbox/guest-demo-proxy';
import { createReadOnlyGuardedClient } from './support-impersonation';

const shouldUseSupabase = isCloudBackendActive();

const rawClient = shouldUseSupabase ? supabaseAccountingRules : accountingRulesApi;

const WRITE_METHODS = new Set(['upsertAccountingRule', 'deleteAccountingRule']);

export const accountingRulesClient: typeof rawClient = createReadOnlyGuardedClient(
  withGuestDemoClient(rawClient),
  WRITE_METHODS
);
