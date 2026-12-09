import { bankN1Api } from './api/bank-n1.api';
import { isCloudBackendActive } from './supabase';
import { supabaseBankN1 } from './supabase/supabase-bank-n1';
import { withGuestDemoClient } from './sandbox/guest-demo-proxy';
import { createReadOnlyGuardedClient } from './support-impersonation';

const shouldUseSupabase = isCloudBackendActive();

const rawClient = shouldUseSupabase ? supabaseBankN1 : bankN1Api;

const WRITE_METHODS = new Set(['applyBankN1Matches', 'applyBankNmMatches', 'importBankPdfLines']);

export const bankN1Client: typeof rawClient = createReadOnlyGuardedClient(
  withGuestDemoClient(rawClient),
  WRITE_METHODS
);
