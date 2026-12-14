import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { apiClient } from '../src/lib/api-client';
import { localApiClient } from '../src/lib/api/local-client-facade';
import { resolveCloseYearPolizaArgs } from '../src/lib/close-year-args';
import type { LibrePaqDataClient } from '../src/lib/data-client.types';
import { guestDemoApi } from '../src/lib/sandbox/guest-demo-api';
import { resetGuestDemoState } from '../src/lib/sandbox/guest-demo-store';
import { setGuestDemoMode } from '../src/lib/sandbox/guest-demo-mode';
import { supabaseCloudApi } from '../src/lib/supabase/supabase-client-facade';
import {
  listCustomInpcEntries as listSupabaseCustomInpcEntries,
  upsertCustomInpcEntry as upsertSupabaseCustomInpcEntry
} from '../src/lib/supabase/supabase-custom-inpc';
import {
  createReadOnlyGuardedClient,
  isReadOnlyBlockedMethod,
  setClientReadOnlyMode
} from '../src/lib/support-impersonation';

const ROOT = process.cwd();
const readSrc = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8');

// Verificación en tiempo de compilación de paridad estricta con LibrePaqDataClient.
const _parityLocal: LibrePaqDataClient = localApiClient;
const _parityCloud: LibrePaqDataClient = supabaseCloudApi;
const _parityDemo: LibrePaqDataClient = guestDemoApi;
const _parityUnified: LibrePaqDataClient = apiClient;
void [_parityLocal, _parityCloud, _parityDemo, _parityUnified];

const REQUIRED_UNIFIED_METHODS: ReadonlyArray<keyof LibrePaqDataClient> = [
  'getCfdis',
  'getPeriodLocksByYear',
  'deleteBankClosureBalance',
  'fetchCloudCfdiXmlBatch',
  'checkRfcsAgainstCloud69B',
  'upsert69BBatchToCloud',
  'getSegmentFinancialStatements',
  'replaceCompanyCatalog',
  'checkCatalogReplaceEligibility',
  'listFiscalLosses',
  'upsertFiscalLoss',
  'deleteFiscalLoss',
  'applyBankNmMatches',
  'updateFielAutoSync',
  'updateUserProfileWorkspace',
  'closeYearPoliza',
  'getPayrollPeriodSettings',
  'savePayrollPeriodSettings',
  'loadDeliverableBranding',
  'saveDeliverableBranding',
  'fetchDespachoMonitorRows',
  'fetchDofUsdRateForDate',
  'listCustomInpcEntries',
  'upsertCustomInpcEntry',
  'deleteCustomInpcEntry'
];

describe('Ola 2 Data Contract: LibrePaqDataClient, retiro de shims y paridad Local/Cloud/Demo', () => {
  afterEach(() => {
    setClientReadOnlyMode(false);
    setGuestDemoMode(false);
    resetGuestDemoState();
  });

  it('Todos los clientes (apiClient, localApiClient, supabaseCloudApi, guestDemoApi) implementan los métodos unificados', () => {
    const clients: Array<[string, Record<string, unknown>]> = [
      ['apiClient', apiClient as unknown as Record<string, unknown>],
      ['localApiClient', localApiClient as unknown as Record<string, unknown>],
      ['supabaseCloudApi', supabaseCloudApi as unknown as Record<string, unknown>],
      ['guestDemoApi', guestDemoApi as unknown as Record<string, unknown>]
    ];

    for (const [label, client] of clients) {
      for (const method of REQUIRED_UNIFIED_METHODS) {
        expect(typeof client[method], `${label}.${String(method)}`).toBe('function');
      }
    }
  });

  it('Retira los 6 shims redundantes y deja src/lib/clients/ sin supabase.from ni bypass directo', () => {
    const retired = [
      'src/lib/clients/sat-69b.client.ts',
      'src/lib/clients/bank-closure.client.ts',
      'src/lib/clients/deliverables-branding.client.ts',
      'src/lib/clients/despacho-monitor.client.ts',
      'src/lib/clients/dof-inpc.client.ts',
      'src/lib/clients/payroll-settings.client.ts'
    ];
    for (const rel of retired) {
      expect(existsSync(resolve(ROOT, rel))).toBe(false);
    }

    const dir = resolve(ROOT, 'src/lib/clients');
    const remainingClients = existsSync(dir) ? readdirSync(dir) : [];
    for (const file of remainingClients) {
      const src = readSrc(`src/lib/clients/${file}`);
      expect(src).not.toContain('supabase.from');
      expect(src).not.toContain('../supabase');
    }

    const fiscalLocalSrc = readSrc('src/lib/api/fiscal-local-ops.api.ts');
    expect(fiscalLocalSrc).not.toContain('supabase-custom-inpc');

    const customInpcSrc = readSrc('src/lib/supabase/supabase-custom-inpc.ts');
    expect(customInpcSrc).not.toContain('demoCustomInpcStore');

    const bankN1Src = readSrc('src/lib/bank-n1-client.ts');
    expect(bankN1Src).not.toContain('const inner = new Proxy');
  });

  it('Elimina casts `apiClient as unknown as` en archivos asignados a ola2-data-contract', () => {
    const castFreeFiles = [
      'src/views/fiscal-bancos/useBankClosureBalance.ts',
      'src/views/fiscal-bancos/useConciliacionTabActions.ts',
      'src/views/cfdi/sat-soap/satSoapHelpers.ts',
      'src/views/fiscal-bancos/useActivosFijos.ts',
      'src/views/fiscal-bancos/CxcCxpTab.tsx',
      'src/lib/services/catalogo-csv-export.ts'
    ];
    for (const rel of castFreeFiles) {
      expect(readSrc(rel)).not.toContain('apiClient as unknown as');
    }
  });

  it('resolveCloseYearPolizaArgs resuelve uniformemente año numérico, boolean+año y objeto de opciones', () => {
    expect(resolveCloseYearPolizaArgs(2025)).toEqual({
      ejercicio: 2025,
      switchToPeriod13: true,
      hasExplicitSwitch: false
    });
    expect(resolveCloseYearPolizaArgs(false, 2024)).toEqual({
      ejercicio: 2024,
      switchToPeriod13: false,
      hasExplicitSwitch: true
    });
    expect(resolveCloseYearPolizaArgs({ ejercicio: 2026, switchToPeriod13: false })).toEqual({
      ejercicio: 2026,
      switchToPeriod13: false,
      hasExplicitSwitch: true
    });
  });

  it('guestDemoApi soporta los métodos absorbidos (cierres, pérdidas, segmentos reales, INPC compartido, locks por año y catálogos)', async () => {
    setGuestDemoMode(true);
    resetGuestDemoState();

    const companies = await guestDemoApi.getCompanies();
    expect(companies.length).toBeGreaterThan(0);
    const demoCompany = companies[0]!;
    const companyId = demoCompany.id;

    // Pérdidas fiscales CRUD en Demo
    const beforeLosses = await guestDemoApi.listFiscalLosses(companyId);
    const afterUpsert = await guestDemoApi.upsertFiscalLoss(companyId, {
      lossYear: demoCompany.currentYear - 1,
      originalAmount: 120000,
      appliedAmount: 30000,
      remainingAmount: 90000,
      notes: 'Prueba Ola 2'
    });
    expect(afterUpsert.length).toBe(beforeLosses.length + 1);
    const createdLoss = afterUpsert.find((row) => row.notes === 'Prueba Ola 2');
    expect(createdLoss).toBeDefined();
    const afterDelete = await guestDemoApi.deleteFiscalLoss(companyId, createdLoss!.id);
    expect(afterDelete.length).toBe(beforeLosses.length);

    // INPC personalizado compartido entre supabase-custom-inpc y guestDemoApi en Demo
    await upsertSupabaseCustomInpcEntry({ companyId, year: 2026, month: 9, inpcValue: 138.45, source: 'TEST' });
    const viaDemo = await guestDemoApi.listCustomInpcEntries(companyId);
    const viaSupabaseFn = await listSupabaseCustomInpcEntries(companyId);
    expect(viaDemo.some((e) => e.year === 2026 && e.month === 9 && Math.abs(e.inpcValue - 138.45) < 0.001)).toBe(true);
    expect(viaSupabaseFn.some((e) => e.year === 2026 && e.month === 9)).toBe(true);

    // Locks por año en Demo
    await guestDemoApi.setPeriodLock({ companyId, ejercicio: demoCompany.currentYear, periodo: 2, isLocked: true, notes: 'Lock test' });
    const yearLocks = await guestDemoApi.getPeriodLocksByYear(companyId, demoCompany.currentYear);
    expect(yearLocks.some((l) => l.periodo === 2 && l.isLocked)).toBe(true);

    // Segmentos con estados financieros reales en Demo
    const seg = await guestDemoApi.createBusinessSegment({
      companyId,
      code: 'SUC-OLA2',
      name: 'Sucursal Ola 2',
      isActive: true
    });
    const accounts = await guestDemoApi.getAccounts(companyId, demoCompany.currentYear, demoCompany.currentPeriod);
    const affectable = accounts.filter((a) => a.isAffectable);
    expect(affectable.length).toBeGreaterThanOrEqual(2);
    const fecha = `${demoCompany.currentYear}-${String(demoCompany.currentPeriod).padStart(2, '0')}-15`;
    await guestDemoApi.createPoliza({
      companyId,
      tipo: 'DIARIO',
      fecha,
      concepto: 'Poliza segmentada Ola 2',
      movements: [
        { accountId: affectable[0]!.id, cargo: 1500, abono: 0, businessSegmentId: seg.id },
        { accountId: affectable[1]!.id, cargo: 0, abono: 1500, businessSegmentId: seg.id }
      ]
    });
    const segReports = await guestDemoApi.getSegmentFinancialStatements(companyId, demoCompany.currentYear, demoCompany.currentPeriod, seg.id);
    expect(segReports.trialBalance.length).toBeGreaterThan(0);

    // Cierre anual unificado en Demo
    const closed = await guestDemoApi.closeYearPoliza(companyId, {
      ejercicio: demoCompany.currentYear,
      switchToPeriod13: false
    });
    expect(closed.closed).toBe(true);
    expect(Boolean(closed.polizaId)).toBe(true);

    // deleteBankClosureBalance en Demo (no debe fallar en periodo abierto)
    const bankAcc = accounts.find((a) => a.code.startsWith('102'));
    if (bankAcc) {
      await guestDemoApi.saveBankClosureBalance(companyId, bankAcc.id, demoCompany.currentYear, 1, 50000);
      await guestDemoApi.deleteBankClosureBalance(companyId, bankAcc.id, demoCompany.currentYear, 1);
      const recon = await guestDemoApi.getBankReconciliation(companyId, bankAcc.id, demoCompany.currentYear, 1);
      expect(recon.summary.saldoBancoCierre ?? null).toBeNull();
    }
  });

  it('El guard de soporte solo-lectura permite lecturas nuevas y bloquea mutaciones absorbidas', async () => {
    expect(isReadOnlyBlockedMethod('loadDeliverableBranding')).toBe(false);
    expect(isReadOnlyBlockedMethod('proposeBankN1Matches')).toBe(false);
    expect(isReadOnlyBlockedMethod('deleteBankClosureBalance')).toBe(true);
    expect(isReadOnlyBlockedMethod('saveDeliverableBranding')).toBe(true);

    setClientReadOnlyMode(true);
    const calls: string[] = [];
    const base = {
      loadDeliverableBranding: async () => {
        calls.push('loadDeliverableBranding');
        return {};
      },
      deleteBankClosureBalance: async () => {
        calls.push('deleteBankClosureBalance');
      },
      saveDeliverableBranding: async () => {
        calls.push('saveDeliverableBranding');
        return { savedToCloud: false };
      }
    };
    const guarded = createReadOnlyGuardedClient(
      base,
      new Set(['deleteBankClosureBalance', 'saveDeliverableBranding'])
    );
    await guarded.loadDeliverableBranding();
    expect(calls).toEqual(['loadDeliverableBranding']);
    expect(() => guarded.deleteBankClosureBalance()).toThrow();
    expect(() => guarded.saveDeliverableBranding()).toThrow();
  });
});
