import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { setGuestDemoMode } from '../src/lib/sandbox/guest-demo-mode';
import { setClientReadOnlyMode } from '../src/lib/support-impersonation';
import { supabase } from '../src/lib/supabase';
import {
  DEFAULT_DELIVERABLE_CONFIG,
  saveDeliverableBranding
} from '../src/lib/supabase/supabase-deliverables-branding';
import {
  clearFielStatusCache,
  purgeLegacyFielLocalStorage,
  supabaseFielAndSoap
} from '../src/lib/supabase/supabase-fiel-soap';

type UpsertCall = {
  table: string;
  payload: Record<string, unknown>;
  options: Record<string, unknown>;
};

function createMockStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    removeItem: (key: string) => {
      store.delete(key);
    },
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    }
  };
}

const originalLocalStorage = globalThis.localStorage;
const originalWindow = globalThis.window;

describe('Ronda 18 Ola 1: Client Security & Deliverable Branding [ME-06]', () => {
  let mockStorage: Storage;
  let fromSpy: ReturnType<typeof spyOn> | null = null;
  let overriddenFunctions = false;

  beforeEach(() => {
    setGuestDemoMode(false);
    setClientReadOnlyMode(false);
    clearFielStatusCache();
    setGuestDemoMode(false);
    setClientReadOnlyMode(false);
    mockStorage = createMockStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: mockStorage,
      configurable: true,
      writable: true
    });
    Object.defineProperty(globalThis, 'window', {
      value: { localStorage: mockStorage },
      configurable: true,
      writable: true
    });
  });

  afterEach(() => {
    fromSpy?.mockRestore();
    fromSpy = null;
    if (overriddenFunctions && supabase) {
      delete (supabase as unknown as Record<string, unknown>).functions;
      overriddenFunctions = false;
    }
    clearFielStatusCache();
    setGuestDemoMode(false);
    setClientReadOnlyMode(false);

    if (originalLocalStorage !== undefined) {
      Object.defineProperty(globalThis, 'localStorage', {
        value: originalLocalStorage,
        configurable: true,
        writable: true
      });
    } else {
      delete (globalThis as Record<string, unknown>).localStorage;
    }

    if (originalWindow !== undefined) {
      Object.defineProperty(globalThis, 'window', {
        value: originalWindow,
        configurable: true,
        writable: true
      });
    } else {
      delete (globalThis as Record<string, unknown>).window;
    }
  });

  test('saveDeliverableBranding upserts org_ scope_key with company_id: null and checks orgError', async () => {
    expect(supabase).not.toBeNull();
    if (!supabase) return;

    const upsertCalls: UpsertCall[] = [];
    let mockOrgUpsertError: { message: string } | null = null;

    fromSpy = spyOn(supabase, 'from').mockImplementation(((table: string) => ({
      upsert: async (payload: Record<string, unknown>, options: Record<string, unknown>) => {
        upsertCalls.push({ table, payload, options });
        const scopeKey = String(payload.scope_key ?? '');
        if (scopeKey.startsWith('org_')) {
          return { error: mockOrgUpsertError };
        }
        return { error: null };
      }
    })) as unknown as typeof supabase.from);

    const okResult = await saveDeliverableBranding('comp-123', DEFAULT_DELIVERABLE_CONFIG, {
      organizationId: 'org-999',
      saveAtOrgLevel: true
    });

    expect(okResult).toEqual({ savedToCloud: true });
    expect(upsertCalls).toHaveLength(2);

    const compUpsert = upsertCalls.find((c) => c.payload.scope_key === 'comp_comp-123');
    const orgUpsert = upsertCalls.find((c) => c.payload.scope_key === 'org_org-999');

    expect(compUpsert).toBeDefined();
    expect(compUpsert?.payload.company_id).toBe('comp-123');

    expect(orgUpsert).toBeDefined();
    expect(orgUpsert?.payload.company_id).toBeNull();
    expect(orgUpsert?.payload.organization_id).toBe('org-999');

    upsertCalls.length = 0;
    mockOrgUpsertError = { message: 'chk_despacho_branding_scope_key failed' };

    const failOrgResult = await saveDeliverableBranding('comp-123', DEFAULT_DELIVERABLE_CONFIG, {
      organizationId: 'org-999',
      saveAtOrgLevel: true
    });

    expect(failOrgResult).toEqual({ savedToCloud: false });
  });

  test('FIEL remota no se conserva tras perder acceso ni se persiste en localStorage', async () => {
    if (supabase) {
      fromSpy = spyOn(supabase, 'from').mockImplementation((() => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: null, error: null })
          })
        })
      })) as unknown as typeof supabase.from);

      Object.defineProperty(supabase, 'functions', {
        value: {
          invoke: async () => ({
            data: {
              ok: true,
              fielStatus: {
                companyId: 'comp-fiel-1',
                hasCredentials: true,
                hasPrivateKey: true,
                rfcTitular: 'XAXX010101000',
                nombreTitular: 'Contribuyente Oficial',
                numeroSerieCertificado: '00001000000000000000',
                validFrom: '2025-01-01T00:00:00.000Z',
                validTo: '2029-01-01T00:00:00.000Z',
                isExpired: false,
                sha1Fingerprint: 'ABCDEF',
                certificateBase64: null,
                updatedAt: '2026-01-01T00:00:00.000Z'
              }
            },
            error: null
          })
        },
        configurable: true
      });
      overriddenFunctions = true;
    }

    mockStorage.setItem('librepaq_fiel_credentials_legacy-comp', JSON.stringify({ rfcTitular: 'OLD' }));
    mockStorage.setItem('librepaq_theme', 'dark');

    purgeLegacyFielLocalStorage();
    expect(mockStorage.getItem('librepaq_fiel_credentials_legacy-comp')).toBeNull();
    expect(mockStorage.getItem('librepaq_theme')).toBe('dark');

    const saved = await supabaseFielAndSoap.saveFielCredentials({
      companyId: 'comp-fiel-1',
      passphrase: 'secret-passphrase'
    });

    expect(saved.hasCredentials).toBe(true);
    expect(mockStorage.getItem('librepaq_fiel_credentials_comp-fiel-1')).toBeNull();

    const fetched = await supabaseFielAndSoap.getFielStatus('comp-fiel-1');
    expect(fetched.hasCredentials).toBe(false);
    expect(fetched.rfcTitular).toBeNull();
    expect(fetched.companyId).toBe('comp-fiel-1');
    expect(mockStorage.getItem('librepaq_fiel_credentials_comp-fiel-1')).toBeNull();

    clearFielStatusCache();
    setGuestDemoMode(false);
    setClientReadOnlyMode(false);
    const afterClear = await supabaseFielAndSoap.getFielStatus('comp-fiel-1');
    expect(afterClear.hasCredentials).toBe(false);
  });
});
