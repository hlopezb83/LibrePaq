import { apiClient } from './api-client';
import { inventoryApi } from './api/inventory.api';
import { isGuestDemoMode } from './sandbox/guest-demo-mode';
import { withGuestDemoClient } from './sandbox/guest-demo-proxy';
import { isCloudBackendActive } from './supabase';
import {
  supabaseInventory,
  type SaveInventoryPeriodWithPolizaPayload
} from './supabase/supabase-inventory';
import { createReadOnlyGuardedClient } from './support-impersonation';

const supabaseDemoClient = withGuestDemoClient(supabaseInventory);
const localDemoClient = withGuestDemoClient(inventoryApi);
const getBaseClient = () => (isCloudBackendActive() ? supabaseDemoClient : localDemoClient);

const rawClient = {
  getInventoryPeriod: (companyId: string, ejercicio?: number, periodo?: number) =>
    getBaseClient().getInventoryPeriod(companyId, ejercicio, periodo),

  saveInventoryPeriod: (
    companyId: string,
    payload: Parameters<typeof inventoryApi.saveInventoryPeriod>[1]
  ) => getBaseClient().saveInventoryPeriod(companyId, payload),

  async saveInventoryPeriodWithPoliza(
    companyId: string,
    payload: SaveInventoryPeriodWithPolizaPayload
  ) {
    if (isCloudBackendActive() && !isGuestDemoMode()) {
      return supabaseInventory.saveInventoryPeriodWithPoliza(companyId, payload);
    }
    const createdPol = await apiClient.createPoliza({
      companyId,
      tipo: payload.poliza.tipo,
      fecha: payload.poliza.fecha,
      concepto: payload.poliza.concepto,
      origin: payload.poliza.origin,
      ejercicio: payload.poliza.ejercicio,
      periodo: payload.poliza.periodo,
      systemJobKey: payload.poliza.systemJobKey ?? undefined,
      movements: payload.poliza.movements
    });
    let inventory;
    try {
      inventory = await getBaseClient().saveInventoryPeriod(companyId, {
        ...payload.inventory,
        polizaId: createdPol.id
      });
    } catch (err) {
      await apiClient.deletePoliza(createdPol.id).catch(() => {});
      throw err;
    }
    if (payload.previousPolizaId && payload.previousPolizaId !== createdPol.id) {
      await apiClient.deletePoliza(payload.previousPolizaId).catch(() => {});
    }
    return {
      poliza: { id: createdPol.id, folio: createdPol.folio },
      inventory
    };
  }
};

export const inventoryClient: typeof rawClient = createReadOnlyGuardedClient(
  rawClient,
  new Set(['saveInventoryPeriod', 'saveInventoryPeriodWithPoliza'])
);
