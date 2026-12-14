import { expect, test } from 'bun:test';
import { adminApi } from '../src/lib/api/admin.api';
import { loadStoredViewedPeriods, saveStoredViewedPeriods } from '../src/context/companyPeriodStorage';
import { readLocalPayrollSettings, writeLocalPayrollSettings } from '../src/lib/payroll-settings-storage';
import { getSupportSession, setSupportActorAllowed } from '../src/lib/support-impersonation';
import { readSoapRequestsFromStorage, saveSoapRequestToStorage } from '../src/lib/supabase/supabase-soap-mappers';
import { getMyWhatsAppContactStatus } from '../src/lib/user-contact';
import { browserSat69BStorage } from '../src/lib/sat-69b-storage';
import { requests } from './cfdi-consulta-datos';

async function withStorage(run: (set: (key: string, val: unknown) => void) => Promise<void> | void) {
  const values = new Map<string, string>();
  const storage = {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => values.set(k, v), removeItem: (k: string) => values.delete(k),
  };
  const original = new Map(['window', 'localStorage', 'sessionStorage', 'fetch']
    .map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  try {
    for (const k of ['sessionStorage', 'localStorage']) Object.defineProperty(globalThis, k, { configurable: true, value: storage });
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { localStorage: storage } });
    Object.defineProperty(globalThis, 'fetch', { configurable: true, value: async () => Response.json(null, { status: 404 }) });
    await run((key, value) => storage.setItem(key, JSON.stringify(value)));
  } finally {
    for (const [k, desc] of original) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else Reflect.deleteProperty(globalThis, k);
    }
  }
}

test('Los periodos y montos de nómina respetan el usuario y la empresa de la clave local', () => withStorage(set => {
  saveStoredViewedPeriods('u', { local: { year: 2026, period: 13 } });
  expect(loadStoredViewedPeriods('u')).toEqual({ local: { year: 2026, period: 13 } });
  set('librepaq_viewed_periods_u', { a: { year: '2026', period: '01' }, b: null, c: { year: 2026, period: true } });
  expect(loadStoredViewedPeriods('u')).toEqual({ a: { year: 2026, period: 1 } });
  set('librepaq_viewed_periods_u', []);
  expect(loadStoredViewedPeriods('u')).toEqual({});
  // Clave persistida por clientes anteriores. La prueba también protege su formato.
  const key = 'lp_payroll_settings_empresa_2026_10';
  const read = () => readLocalPayrollSettings('empresa', 2026, 10);
  const settings = { companyId: 'empresa', ejercicio: 2026, periodo: 10, stateCode: 'JAL', isnRate: 3, rcv: 4.15, imssPatronal: 0, infonavit: 0 };
  set(key, settings);
  expect(read()).toEqual(settings);
  for (const changes of [{ periodo: 9 }, { ejercicio: 2025 }, { companyId: 'ajena' }, { rcv: true }]) {
    set(key, { ...settings, ...changes });
    expect(read().rcv).toBe(0);
  }
  writeLocalPayrollSettings({ ...settings, companyId: 'nomina-simulada' });
  expect(readLocalPayrollSettings('nomina-simulada', 2026, 10).rcv).toBe(4.15);
}));

test('Un respaldo local de SAT comprueba estatus y evita mezclar RFC o solicitudes', () => withStorage(set => {
  const row = requests[0]!;
  const key = 'librepaq_soap_requests_' + row.companyId;
  saveSoapRequestToStorage(row.companyId, row, []);
  expect(readSoapRequestsFromStorage(row.companyId)).toEqual([row]);
  set(key, [row, { ...row, companyId: 'otra' }]);
  expect(readSoapRequestsFromStorage(row.companyId)).toEqual([row]);
  set(key, [{ ...row, estadoSolicitud: 'INVENTADO' }]);
  expect(readSoapRequestsFromStorage(row.companyId)).toEqual([]);
  const records = [{ rfc: 'AAA010101AAA', nombre: 'Empresa de ejemplo', situacion: 'PRESUNTO', status: 'PRESUNTO_EFOS' } as const];
  const meta = { totalCount: 1, cloudSynced: false, updatedAt: '2026-01-23' };
  browserSat69BStorage.saveRecords(records, meta);
  expect(browserSat69BStorage.loadRecords()).toEqual(records);
  expect(browserSat69BStorage.loadMeta()).toEqual(meta);
  set('librepaq_sat_69b_records_v1', [{ ...records[0], status: 1 }]);
  set('librepaq_sat_69b_meta_v1', { ...meta, totalCount: -1 });
  expect(browserSat69BStorage.loadRecords()).toBeNull();
  expect(browserSat69BStorage.loadMeta()).toBeNull();
}));

test('Soporte, avisos y consentimiento local rechazan identidad y booleanos inválidos', () => withStorage(async set => {
  const key = 'librepaq_global_broadcast';
  const msg = { id: '1', title: 'Aviso', message: 'Temporal', active: true, type: 'info' as const, createdAt: '2026', updatedAt: '2026' };
  set(key, msg);
  expect(adminApi.getBroadcastMessage()).toEqual(msg);
  for (const bad of [{ active: 'false' }, { expiresAt: 'sin fecha' }, { expiresAt: '2000-01-01' }]) {
    set(key, { ...msg, ...bad });
    expect(adminApi.getBroadcastMessage()).toBeNull();
  }
  setSupportActorAllowed(true);
  try {
    const session = { companyId: '1', companyName: 'Ejemplo', companyRfc: 'AAA010101AAA', startedAt: '2026-10-01' };
    set('librepaq_support_session', session);
    expect(getSupportSession()).toEqual(session);
    set('librepaq_support_session', { ...session, companyRfc: {} });
    expect(getSupportSession()).toBeNull();
  } finally { setSupportActorAllowed(null); }
  const cache = 'librepaq_whatsapp_contact_v1:u';
  set(cache, { userId: 'u', whatsappOptInSatAlerts: 'false' });
  expect(await getMyWhatsAppContactStatus('u')).toBeNull();
  set(cache, { userId: 'otra', whatsappOptInSatAlerts: true });
  expect(await getMyWhatsAppContactStatus('u')).toBeNull();
  set(cache, { userId: 'u', whatsappOptInSatAlerts: false });
  expect((await getMyWhatsAppContactStatus('u'))?.whatsappOptInSatAlerts).toBe(false);
}));
