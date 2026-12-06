import { inventoryApi } from './api/inventory.api';
import { isCloudBackendActive } from './supabase';
import { supabaseInventory } from './supabase/supabase-inventory';
import { withGuestDemoClient } from './sandbox/guest-demo-proxy';
import { createReadOnlyGuardedClient } from './support-impersonation';

const shouldUseSupabase = isCloudBackendActive();

const rawClient = shouldUseSupabase ? supabaseInventory : inventoryApi;

export const inventoryClient: typeof rawClient = createReadOnlyGuardedClient(
  withGuestDemoClient(rawClient),
  new Set(['saveInventoryPeriod'])
);
