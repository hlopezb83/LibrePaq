import { afterAll, describe, expect, test } from 'bun:test';
import { setClientReadOnlyMode } from '../src/lib/support-impersonation';
import {
  customInpcClient,
  deleteCustomInpcEntry,
  upsertCustomInpcEntry
} from '../src/lib/supabase/supabase-custom-inpc';
import { segmentsTemplatesClient } from '../src/lib/supabase/supabase-segments-templates';
import { getAccounts } from '../src/server/repositories/accounts.repo';
import { createCompanyRecord, deleteCompanyRecord } from '../src/server/repositories/companies.repo';
import { setPeriodLock } from '../src/server/repositories/period-locks.repo';
import { getPolizas } from '../src/server/repositories/polizas.repo';
import { createPolizaTransaction } from '../src/server/repositories/polizas-write.repo';
import {
  createBusinessSegmentRepo,
  deleteBusinessSegmentRepo,
  listBusinessSegmentsRepo
} from '../src/server/repositories/segments-templates.repo';
import { BASE_ACCOUNTS_PASIVO_CAPITAL } from '../src/shared/catalogs/base-accounts-pasivo-capital.seed';
import {
  resolveFiscalAccount,
  resolveNonDeductibleAccount
} from '../src/shared/engine/auto-poliza-account-resolver';
import { FISCAL_ACCOUNT_ROLES } from '../src/shared/sat-constants';
import type { Account } from '../src/shared/types';

function mkAcc(
  code: string,
  name: string,
  satGroupCode: string,
  type: Account['type'] = 'ACTIVO',
  nature: Account['nature'] = 'DEUDORA'
): Account {
  return {
    id: `acc_${code}`,
    companyId: 'comp_mock',
    code,
    name,
    satGroupCode,
    type,
    nature,
    level: 3,
    isAffectable: true,
    parentCode: `${code.slice(0, 3)}-00-000`,
    currency: 'MXN',
    initialBalance: 0
  };
}

describe('Ronda 12 Fase 1 — Seeds, Resolver, Period Lock y Read-Only Guards', () => {
  const createdCompanies: string[] = [];

  afterAll(() => {
    setClientReadOnlyMode(false);
    for (const id of createdCompanies) {
      deleteCompanyRecord(id);
    }
  });

  test('1. Semilla 211-01-002 y rol CUOTAS_PATRONALES_SUA_POR_PAGAR', () => {
    const seed = BASE_ACCOUNTS_PASIVO_CAPITAL.find((a) => a.code === '211-01-002');
    expect(seed).toBeDefined();
    expect(seed?.parentCode).toBe('211-00-000');
    expect(seed?.satGroupCode).toBe('211.01');
    expect(seed?.nature).toBe('ACREEDORA');
    expect(seed?.type).toBe('PASIVO');

    expect(FISCAL_ACCOUNT_ROLES.CUOTAS_PATRONALES_SUA_POR_PAGAR.code).toBe('211-01-002');
    expect(FISCAL_ACCOUNT_ROLES.SUBSIDIO_EMPLEO_POR_APLICAR.noGenericAssetFallback).toBe(true);
    expect(FISCAL_ACCOUNT_ROLES.IMPUESTOS_LOCALES_RETENIDOS_ACREDITABLES.noGenericAssetFallback).toBe(
      true
    );
  });

  test('2. resolveFiscalAccount nunca cae a Caja/Bancos (101/102) para Subsidio 110 ni Impuestos Locales 113', () => {
    const baseCashOnly: Account[] = [
      mkAcc('101-01-001', 'Caja General', '101.01'),
      mkAcc('102-01-001', 'Bancos Nacionales', '102.01')
    ];

    expect(() => resolveFiscalAccount(baseCashOnly, 'SUBSIDIO_EMPLEO_POR_APLICAR')).toThrow(
      /No se encontró cuenta contable específica/
    );
    expect(() =>
      resolveFiscalAccount(baseCashOnly, 'IMPUESTOS_LOCALES_RETENIDOS_ACREDITABLES')
    ).toThrow(/No se encontró cuenta contable específica/);

    const withAlias113 = [...baseCashOnly, mkAcc('113-02-001', 'ISR a Favor', '113.02')];
    expect(resolveFiscalAccount(withAlias113, 'SUBSIDIO_EMPLEO_POR_APLICAR').code).toBe('113-02-001');
    expect(resolveFiscalAccount(withAlias113, 'IMPUESTOS_LOCALES_RETENIDOS_ACREDITABLES').code).toBe(
      '113-02-001'
    );

    const withPrimaries = [
      ...withAlias113,
      mkAcc('110-01-001', 'Subsidio al Empleo por Aplicar', '110.01'),
      mkAcc('113-03-001', 'Impuestos Locales Retenidos Acreditables', '113.03')
    ];
    expect(resolveFiscalAccount(withPrimaries, 'SUBSIDIO_EMPLEO_POR_APLICAR').code).toBe(
      '110-01-001'
    );
    expect(
      resolveFiscalAccount(withPrimaries, 'IMPUESTOS_LOCALES_RETENIDOS_ACREDITABLES').code
    ).toBe('113-03-001');
  });

  test('3. resolveNonDeductibleAccount prioriza 801-01-002 / 801-* sobre 601-01-012 (satGroupCode 601.84)', () => {
    const catalogWithBoth: Account[] = [
      mkAcc('601-01-012', 'Otros Gastos Generales', '601.84', 'GASTOS'),
      mkAcc('801-01-002', 'Gastos No Deducibles (Sin Requisitos Fiscales)', '601.84', 'GASTOS'),
      mkAcc('801-01-001', 'Gasto por Impuestos No Deducible', '601.84', 'GASTOS')
    ];
    expect(resolveNonDeductibleAccount(catalogWithBoth)?.code).toBe('801-01-002');

    const catalogOnly801Tax: Account[] = [
      mkAcc('601-01-012', 'Otros Gastos Generales', '601.84', 'GASTOS'),
      mkAcc('801-01-001', 'Gasto por Impuestos No Deducible', '601.84', 'GASTOS')
    ];
    expect(resolveNonDeductibleAccount(catalogOnly801Tax)?.code).toBe('801-01-001');

    const catalogCustom801: Account[] = [
      mkAcc('601-01-012', 'Otros Gastos Generales', '601.84', 'GASTOS'),
      mkAcc('801-02-001', 'Multas No Deducibles', '601.84', 'GASTOS')
    ];
    expect(resolveNonDeductibleAccount(catalogCustom801)?.code).toBe('801-02-001');
  });

  test('4. deleteBusinessSegmentRepo respeta period_locks y limpia poliza_movements con scope tenant', () => {
    const co = createCompanyRecord({
      name: 'Segment Lock Test SA de CV',
      rfc: 'SLT260101AA1',
      regimenFiscal: '601 - General de Ley Personas Morales',
      codigoPostal: '06600',
      currentYear: 2026,
      currentPeriod: 10
    });
    createdCompanies.push(co.id);

    const accs = getAccounts(co.id);
    const expAcc = accs.find((a) => a.code === '601-01-001')!;
    const bankAcc = accs.find((a) => a.code === '102-01-001')!;

    const seg = createBusinessSegmentRepo({
      companyId: co.id,
      code: 'SEG-LOCK',
      name: 'Sucursal Centro'
    });

    createPolizaTransaction({
      companyId: co.id,
      ejercicio: 2026,
      periodo: 10,
      tipo: 'EGRESO',
      fecha: '2026-10-15',
      concepto: 'Gasto Segmento',
      cfdiUuid: null,
      origin: 'MANUAL',
      movements: [
        {
          accountId: expAcc.id,
          referencia: 'FAC-1',
          concepto: 'Gasto',
          cargo: 500,
          abono: 0,
          businessSegmentId: seg.id
        },
        {
          accountId: bankAcc.id,
          referencia: 'SPEI-1',
          concepto: 'Pago',
          cargo: 0,
          abono: 500,
          businessSegmentId: seg.id
        }
      ]
    });

    expect(deleteBusinessSegmentRepo(seg.id, 'comp_other_tenant')).toBe(false);

    setPeriodLock(co.id, 2026, 10, true);
    expect(() => deleteBusinessSegmentRepo(seg.id, co.id)).toThrow();
    expect(listBusinessSegmentsRepo(co.id).some((s) => s.id === seg.id)).toBe(true);

    setPeriodLock(co.id, 2026, 10, false);
    expect(deleteBusinessSegmentRepo(seg.id, co.id)).toBe(true);
    expect(listBusinessSegmentsRepo(co.id).some((s) => s.id === seg.id)).toBe(false);

    const polizasAfter = getPolizas(co.id, 2026, 10);
    expect(polizasAfter).toHaveLength(1);
    expect(polizasAfter[0]!.movements.every((m) => !m.businessSegmentId)).toBe(true);
  });

  test('5. segmentsTemplatesClient y customInpcClient bloquean mutaciones en SUPPORT_READONLY', () => {
    setClientReadOnlyMode(true);
    try {
      expect(() =>
        segmentsTemplatesClient.createPolizaTemplate({
          companyId: 'comp_1',
          name: 'Tpl',
          tipo: 'DIARIO',
          conceptoDefault: 'C',
          movementsJson: []
        })
      ).toThrow(/solo lectura/i);
      expect(() =>
        segmentsTemplatesClient.updatePolizaTemplate('tpl_1', {
          companyId: 'comp_1',
          name: 'Tpl2',
          tipo: 'DIARIO',
          conceptoDefault: 'C2',
          movementsJson: []
        })
      ).toThrow(/solo lectura/i);
      expect(() => segmentsTemplatesClient.deletePolizaTemplate('tpl_1', 'comp_1')).toThrow(/solo lectura/i);
      expect(() =>
        segmentsTemplatesClient.createBusinessSegment({ companyId: 'comp_1', code: 'S1', name: 'Seg' })
      ).toThrow(/solo lectura/i);
      expect(() =>
        segmentsTemplatesClient.updateBusinessSegment('seg_1', {
          companyId: 'comp_1',
          code: 'S1',
          name: 'Seg2'
        })
      ).toThrow(/solo lectura/i);
      expect(() => segmentsTemplatesClient.deleteBusinessSegment('seg_1', 'comp_1')).toThrow(/solo lectura/i);

      expect(() =>
        customInpcClient.upsertCustomInpcEntry({
          companyId: 'comp_1',
          year: 2026,
          month: 10,
          inpcValue: 136.5
        })
      ).toThrow(/solo lectura/i);
      expect(() => customInpcClient.deleteCustomInpcEntry('comp_1', 2026, 10)).toThrow(
        /solo lectura/i
      );
      expect(() =>
        upsertCustomInpcEntry({
          companyId: 'comp_1',
          year: 2026,
          month: 10,
          inpcValue: 136.5
        })
      ).toThrow(/solo lectura/i);
      expect(() => deleteCustomInpcEntry('comp_1', 2026, 10)).toThrow(/solo lectura/i);
    } finally {
      setClientReadOnlyMode(false);
    }
  });
});
