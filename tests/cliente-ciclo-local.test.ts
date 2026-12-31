import { expect, spyOn, test } from 'bun:test';
import { annualTaxClient } from '../src/lib/annual-tax-client';
import { localApiClient as local } from '../src/lib/api-client';
import { inventoryClient } from '../src/lib/inventory-client';
import { guestDemoApi } from '../src/lib/sandbox/guest-demo-api';
import { resetGuestDemoState } from '../src/lib/sandbox/guest-demo-store';
import * as backend from '../src/lib/supabase';
import { localHttp } from './operacion-http';

const companyId = 'A/B';
const base = '/api/companies/A%2FB/';

test('El cliente local envía ejercicio, valores en cero, fecha de corte e identificadores codificados', async () => {
  const active = spyOn(backend, 'isCloudBackendActive').mockReturnValue(false);
  const annual = { companyId, ejercicio: 2026, inpcCierreAnterior: 100, inpcCierreActual: 105,
    cucaInicial: 12, cufinInicial: 100, aportacionesCapital: 0, reduccionesCapital: 0, dividendosPagados: 0,
    ptuPagadaAnterior: 0, noDeduciblesManual: 0, pagosProvisionalesEfectuados: 0 };
  const inventory = { ejercicio: 2026, periodo: 13, initialInventory: 12.33, finalInventory: 0,
    purchasesOverride: 0, method: 'ANALITICO' as const };
  const rule = { companyId, operationAccountCode: '601-01-003', direction: 'RECIBIDO' as const };
  try {
    await localHttp(async log => {
      await local.getAnnualTaxSummary(companyId);
      await annualTaxClient.getAnnualTaxSummary(companyId, 2026);
      await annualTaxClient.saveAnnualTaxInputs(companyId, annual);
      await annualTaxClient.listFiscalLosses(companyId);
      await inventoryClient.saveInventoryPeriod(companyId, inventory);
      await inventoryClient.getInventoryPeriod(companyId, 2026, 13);
      await local.upsertAccountingRule(rule);
      await local.deleteAccountingRule(companyId, 'id/?');
      await local.getCxcCxpAging(companyId, '2026-12-31');
      await local.getCxcCxpAging(companyId);
      expect(log.map(r => [r.method, r.path.slice(base.length), r.query.toString(), r.body])).toEqual([
        ['GET', 'annual-tax', '', undefined], ['GET', 'annual-tax', 'year=2026', undefined],
        ['POST', 'annual-tax', '', annual], ['GET', 'annual-tax/losses', '', undefined],
        ['POST', 'inventory-cost', '', inventory], ['GET', 'inventory-cost', 'year=2026&period=13', undefined],
        ['POST', 'accounting-rules', '', rule], ['DELETE', 'accounting-rules/id%2F%3F', '', undefined],
        ['GET', 'cxc-cxp', 'asOf=2026-12-31', undefined], ['GET', 'cxc-cxp', '', undefined]
      ]);
      expect(log.every(r => r.path.startsWith(base))).toBe(true);
    });
  } finally { active.mockRestore(); }
});

test('Restaurar transmite un solo respaldo y las operaciones simuladas de SAT no llaman al proveedor', async () => {
  resetGuestDemoState();
  try {
    const [company] = await guestDemoApi.getCompanies();
    const bundle = await guestDemoApi.exportCompanyBackup(company!.id);
    await localHttp(async log => {
      const payload = { companyId, enabled: true, frequency: 'BIWEEKLY' as const };
      expect(await local.updateFielAutoSync(payload)).toEqual({ autoSyncEnabled: true, autoSyncFrequency: 'BIWEEKLY' });
      expect(await local.checkRfcsAgainstCloud69B(['AAA010101AAA'], companyId)).toEqual({ checkedCount: 0, matches: [] });
      expect(log).toHaveLength(0);
      expect(await local.restoreCompanyBackup(bundle)).toEqual(company!);
      expect(log).toHaveLength(1);
      expect(log[0]).toMatchObject({ method: 'POST', path: '/api/companies/restore' });
      expect(log[0]?.body).toEqual(JSON.parse(JSON.stringify(bundle)));
    }, () => Response.json(company));
  } finally { resetGuestDemoState(); }
});
