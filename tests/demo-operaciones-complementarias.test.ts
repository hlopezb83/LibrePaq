import { afterEach, beforeEach, expect, test } from 'bun:test';
import { guestDemoApi as demo } from '../src/lib/sandbox/guest-demo-api';
import { getGuestDemoState, resetGuestDemoState } from '../src/lib/sandbox/guest-demo-store';
import { localApiClient } from '../src/lib/api-client';
import { DEFAULT_DELIVERABLE_CONFIG } from '../src/lib/deliverable-branding';
import { conPantalla } from './piloto-dom';

beforeEach(resetGuestDemoState);
afterEach(resetGuestDemoState);

test('Las operaciones exclusivas de servidor conservan sus errores y los indicadores vacíos del simulador', async () => {
  const registered = [
    'getAdminMetrics', 'getAdminCompanies', 'getAdminCompaniesPaginated', 'getAdminUsers', 'getAdminUsersPaginated',
    'publishBroadcast', 'clearBroadcast', 'getAdminSatHealth', 'getAdminCompanyDetail', 'setAdminUserStatus',
    'setAdminUserRole', 'deleteAdminCompany', 'getAdminAuditLogs', 'getAdminAuditLogsPaginated', 'getWorkspaceQuota',
    'upsertWorkspaceQuota', 'getAdminPlatformAlerts', 'runAdminHealthScan', 'updateAdminPlatformAlertStatus'
  ] as const;
  const cloud = ['saveFielCredentials', 'updateFielAutoSync', 'generateTestFiel', 'executeSatSoapDownload',
    'verifyPendingSatRequests', 'verifyCfdiSatStatus', 'verifyCfdisSatBatch'] as const;
  for (const [operations, reason] of [[registered, 'una cuenta registrada'], [cloud, 'conexión a la nube']] as const) {
    for (const operation of operations) {
      await expect(demo[operation]()).rejects.toThrow('DEMO_SANDBOX_UNSUPPORTED: La operación "' + operation + '" requiere ' + reason + '.');
    }
  }
  expect(await demo.getSatDownloadRequests('demo')).toEqual([]);
  expect(await demo.checkRfcsAgainstCloud69B(['AAA010101AAA'])).toEqual({ checkedCount: 0, matches: [] });
  const record = { rfc: 'AAA010101AAA', nombre: 'Prueba', situacion: 'PRESUNTO' as const, status: 'PRESUNTO_EFOS' as const };
  const progress: number[][] = [];
  expect(await demo.upsert69BBatchToCloud([record, record], { onProgress: (...counts) => progress.push(counts) })).toEqual({ upsertedCount: 1 });
  expect(progress).toEqual([[1, 1]]);
});

test('La demo separa segmentos, reglas y plantillas, y protege la última empresa', async () => {
  const [a, b, c] = getGuestDemoState().companies;
  const companyId = a!.id;
  const payload = { companyId, code: ' sur ', name: ' Región ' };
  const segment = await demo.createBusinessSegment(payload);
  expect(segment).toMatchObject({ code: 'SUR', name: 'Región', isActive: true });
  await expect(demo.createBusinessSegment(payload)).rejects.toThrow('Ya existe');
  await expect(demo.updateBusinessSegment(segment.id, { ...payload, companyId: b!.id })).rejects.toThrow('no encontrado');
  expect(await demo.updateBusinessSegment(segment.id, { ...payload, code: 'norte' })).toMatchObject({ code: 'NORTE' });
  expect(await demo.deleteBusinessSegment(segment.id, b!.id)).toEqual({ deleted: false });
  expect(await demo.deleteBusinessSegment(segment.id, companyId)).toEqual({ deleted: true });

  const rule = await demo.upsertAccountingRule({ companyId, operationAccountCode: '601-01-003', direction: 'RECIBIDO' });
  expect(rule).toMatchObject({ deductiblePct: 100, priority: 10 });
  await demo.deleteAccountingRule(b!.id, rule.id);
  expect(await demo.listAccountingRules(companyId)).toEqual([rule]);
  await demo.deleteAccountingRule(companyId, rule.id);
  expect(await demo.listAccountingRules(companyId)).toEqual([]);

  const draft = { companyId, tipo: 'DIARIO' as const, name: ' Pago ', conceptoDefault: ' A ', movementsJson: [] };
  const template = await demo.createPolizaTemplate(draft);
  expect(template.name).toBe('Pago');
  expect(await demo.updatePolizaTemplate(template.id, { ...draft, name: ' B ' })).toMatchObject({ name: 'B', conceptoDefault: 'A' });
  expect((await demo.listPolizaTemplates(b!.id)).some(t => t.id === template.id)).toBe(false);
  await demo.deletePolizaTemplate(template.id, companyId);
  expect((await demo.listPolizaTemplates(companyId)).some(t => t.id === template.id)).toBe(false);

  await demo.deleteCompany(b!.id);
  await demo.deleteCompany(c!.id);
  await expect(demo.deleteCompany(companyId)).rejects.toThrow('una empresa activa');
  expect((await demo.getCompanies()).map(item => item.id)).toEqual([companyId]);
});

test('INPC de la demo valida mes e importe y reemplaza una sola fila del periodo', async () => {
  const companyId = getGuestDemoState().companies[0]!.id;
  const row = { companyId, year: 2026, month: 10, inpcValue: 123.456 };
  await demo.upsertCustomInpcEntry(row);
  await expect(demo.upsertCustomInpcEntry({ ...row, month: 13 })).rejects.toThrow('entre 1 y 12');
  await expect(demo.upsertCustomInpcEntry({ ...row, inpcValue: NaN })).rejects.toThrow('mayor a cero');
  await demo.upsertCustomInpcEntry({ ...row, inpcValue: 123.789 });
  expect(await demo.listCustomInpcEntries(companyId)).toMatchObject([{ ...row, inpcValue: 123.789, source: 'MANUAL' }]);
});

for (const [mode, api] of Object.entries({ local: localApiClient, demo })) {
  test(mode + ' mantiene el membrete general, separa notas y respeta solo lectura', () => conPantalla(async () => {
    const companyId = 'expediente';
    const options = { year: 2026, period: 10 };
    const base = { ...DEFAULT_DELIVERABLE_CONFIG, firmName: 'Despacho Uno', accountantNotes: 'General' };
    expect(await api.saveDeliverableBranding(companyId, base)).toEqual({ savedToCloud: false });
    await api.saveDeliverableBranding(companyId, { ...base, accountantNotes: 'Octubre' }, options);
    await api.saveDeliverableBranding(companyId, { ...base, firmName: 'Cambio' }, { ...options, isReadOnly: true });
    expect(await api.loadDeliverableBranding(companyId, options)).toEqual({ ...base, accountantNotes: 'Octubre' });
    expect(await api.loadDeliverableBranding(companyId)).toEqual(base);
    expect(await api.loadDeliverableBranding('otra')).toEqual(DEFAULT_DELIVERABLE_CONFIG);
  }));
}
