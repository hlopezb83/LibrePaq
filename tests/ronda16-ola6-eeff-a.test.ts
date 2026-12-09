import { describe, expect, test } from 'bun:test';
import { getSeedAccountsForPreset } from '../src/shared/catalogs/base-accounts.seed';
import { resolvePolizaYearPeriod } from '../src/shared/date-utils';
import { computeExtendedFinancialStatements } from '../src/shared/engine/extended-statements.engine';
import {
  computeFinancialStatementsData,
  type JoinedPolizaMovementInput
} from '../src/shared/engine/financial-reports.engine';
import { getCodePrefixNumber } from '../src/shared/engine/financial-reports-helpers';
import {
  deserializeClosingMovements,
  serializeClosingMovements
} from '../src/shared/engine/financial-reports-rollup';
import { INTER_SEGMENT_BRIDGE_ACCOUNT_NAME } from '../src/shared/engine/financial-reports-segments';
import type { AccountWithBalance, Company } from '../src/shared/types';
import { parsePolizaImportPeriodo } from '../src/lib/services/poliza-import-formats';
import {
  buildPedimentoDraftMovements,
  buildPedimentoMovementsForAccounts
} from '../src/views/polizas/pedimentoMovements';

const COMPANY: Company = {
  id: 'comp_r16_o6',
  name: 'EMPRESA R16 O6 S.A. DE C.V.',
  rfc: 'ERS200101AB1',
  regimenFiscal: '601 - General de Ley Personas Morales',
  codigoPostal: '64000',
  maskFormat: 'XXX-XX-XXX',
  currentYear: 2026,
  currentPeriod: 13,
  createdAt: '2026-01-01T00:00:00.000Z'
};

const idOf = (code: string) => `${COMPANY.id}_${code}`;

function seedCatalog(overrides: Record<string, number> = {}): AccountWithBalance[] {
  return getSeedAccountsForPreset('SAT_STANDARD').map((a) => ({
    ...a,
    id: idOf(a.code),
    companyId: COMPANY.id,
    initialBalance: overrides[a.code] ?? 0,
    initialBalanceComputed: 0,
    periodCharges: 0,
    periodCredits: 0,
    finalBalance: 0
  }));
}

function mov(
  code: string,
  cargo: number,
  abono: number,
  periodo: number,
  extra: Partial<JoinedPolizaMovementInput> & { origin?: string } = {}
): JoinedPolizaMovementInput {
  const { origin, ...rest } = extra;
  return {
    account_id: idOf(code),
    cargo,
    abono,
    polizas: { company_id: COMPANY.id, ejercicio: 2026, periodo, origin: origin ?? 'MANUAL' },
    ...rest
  };
}

describe('Ronda 16 Ola 6 — P0-24 closingMovementsByAccountId serializable', () => {
  const movs = [
    mov('102-01-001', 100_000, 0, 6),
    mov('401-01-001', 0, 100_000, 6),
    mov('601-01-001', 30_000, 0, 7),
    mov('102-01-001', 0, 30_000, 7),
    // Cierre anual P13: salda P&L contra 305
    mov('401-01-001', 100_000, 0, 13, { origin: 'CIERRE_ANUAL' }),
    mov('601-01-001', 0, 30_000, 13, { origin: 'CIERRE_ANUAL' }),
    mov('305-01-001', 0, 70_000, 13, { origin: 'CIERRE_ANUAL' }),
    // Ajuste manual posterior en P13 (impide la heurística "todo en cero")
    mov('601-01-003', 5_000, 0, 13),
    mov('102-01-001', 0, 5_000, 13)
  ];

  test('la respuesta de P13 incluye el mapa de cierre y sobrevive a JSON', () => {
    const fs = computeFinancialStatementsData(COMPANY, seedCatalog(), movs, 2026, 13);
    expect(fs.closingMovementsByAccountId).toBeDefined();
    expect(fs.closingMovementsByAccountId?.[idOf('401-01-001')]).toEqual({ cargoCents: 10_000_000, abonoCents: 0 });
    expect(fs.incomeStatement.utilidadNeta).toBe(65_000);

    const wire = JSON.parse(JSON.stringify(fs)) as typeof fs;
    expect(wire.closingMovementsByAccountId).toEqual(fs.closingMovementsByAccountId);
  });

  test('el cliente reconstruye saldos pre-cierre con el mapa serializado (sin WeakMap)', () => {
    const fs = computeFinancialStatementsData(COMPANY, seedCatalog(), movs, 2026, 13);
    const wire = JSON.parse(JSON.stringify(fs)) as typeof fs;
    const withMap = computeExtendedFinancialStatements({
      company: COMPANY,
      ejercicio: 2026,
      periodo: 13,
      currentTrialBalance: wire.trialBalance,
      currentClosingMovements: wire.closingMovementsByAccountId
    });
    // Flujo del periodo 13 = solo el ajuste manual (-5,000); sin el mapa el cierre contamina el flujo.
    expect(withMap.cashFlow.utilidadNeta).toBe(-5_000);
    const withoutMap = computeExtendedFinancialStatements({
      company: COMPANY,
      ejercicio: 2026,
      periodo: 13,
      currentTrialBalance: wire.trialBalance
    });
    expect(withoutMap.cashFlow.utilidadNeta).not.toBe(-5_000);
  });

  test('serialize/deserialize son inversos', () => {
    const m = new Map([['a', { cargoCents: 1, abonoCents: 2 }]]);
    const rec = serializeClosingMovements(m);
    expect(rec).toEqual({ a: { cargoCents: 1, abonoCents: 2 } });
    expect(deserializeClosingMovements(rec)?.get('a')).toEqual({ cargoCents: 1, abonoCents: 2 });
    expect(serializeClosingMovements(new Map())).toBeUndefined();
  });
});

describe('Ronda 16 Ola 6 — P0-25 Segmentos: anular saldos iniciales y Cuenta Puente', () => {
  const segMovs = [
    mov('102-01-001', 100, 0, 5, { poliza_id: 'p1', business_segment_id: 'seg_a' }),
    mov('401-01-001', 0, 100, 5, { poliza_id: 'p1', business_segment_id: 'seg_b' }),
    mov('601-01-001', 40, 0, 5, { poliza_id: 'p2', business_segment_id: 'seg_a' }),
    mov('102-01-001', 0, 40, 5, { poliza_id: 'p2', business_segment_id: 'seg_a' })
  ];

  test('póliza mixta descuadrada genera contrapartida técnica y el balance cuadra', () => {
    const fs = computeFinancialStatementsData(
      COMPANY,
      seedCatalog({ '102-01-001': 5_000, '301-01-001': 5_000 }),
      segMovs,
      2026,
      5,
      { businessSegmentId: 'seg_a' }
    );
    const bridge = fs.trialBalance.find((a) => a.name === INTER_SEGMENT_BRIDGE_ACCOUNT_NAME);
    expect(bridge).toBeDefined();
    expect(bridge?.finalBalance).toBe(100);
    // Saldos iniciales anulados (102 con 5,000 no entra)
    expect(fs.balanceSheet.totalActivo).toBe(60);
    expect(fs.incomeStatement.utilidadNeta).toBe(-40);
    expect(fs.balanceSheet.isBalanced).toBe(true);
  });

  test('sin segmento no se agrega cuenta puente', () => {
    const fs = computeFinancialStatementsData(COMPANY, seedCatalog(), segMovs, 2026, 5);
    expect(fs.trialBalance.some((a) => a.name === INTER_SEGMENT_BRIDGE_ACCOUNT_NAME)).toBe(false);
  });
});

describe('Ronda 16 Ola 6 — P1-06 getCodePrefixNumber prioriza satGroupCode', () => {
  test('grupo SAT manda sobre el prefijo del código', () => {
    expect(getCodePrefixNumber({ code: '999-01-001', satGroupCode: '102.01' })).toBe(102);
    expect(getCodePrefixNumber({ code: '601-01-001', satGroupCode: '' })).toBe(601);
    expect(getCodePrefixNumber({ code: 'XYZ', satGroupCode: '' })).toBe(0);
  });
});

describe('Ronda 16 Ola 6 — P1-12 NIF B-2 venta de activos', () => {
  test('la utilidad en venta sale de Operación y se reclasifica a Inversión', () => {
    const custom = (
      id: string,
      code: string,
      name: string,
      type: AccountWithBalance['type'],
      nature: AccountWithBalance['nature'],
      sat: string
    ): AccountWithBalance => ({
      id, companyId: COMPANY.id, code, name, type, nature, satGroupCode: sat, parentCode: null,
      level: 3, isAffectable: true, currency: 'MXN', initialBalance: 0,
      initialBalanceComputed: 0, periodCharges: 0, periodCredits: 0, finalBalance: 0
    });
    const catalog = [
      custom('c_caja', '102-01-001', 'Bancos', 'ACTIVO', 'DEUDORA', '102.01'),
      custom('c_af', '153-01-001', 'Equipo de transporte', 'ACTIVO', 'DEUDORA', '153.01'),
      custom('c_cap', '301-01-001', 'Capital social', 'CAPITAL', 'ACREEDORA', '301.01'),
      custom('c_ut', '403-01-001', 'Utilidad en venta de activo fijo', 'INGRESOS', 'ACREEDORA', '403.01')
    ];
    const pol = (periodo: number) => ({ company_id: COMPANY.id, ejercicio: 2026, periodo, origin: 'MANUAL' });
    const movs: JoinedPolizaMovementInput[] = [
      { account_id: 'c_caja', cargo: 500_000, abono: 0, polizas: pol(1) },
      { account_id: 'c_cap', cargo: 0, abono: 500_000, polizas: pol(1) },
      { account_id: 'c_af', cargo: 100_000, abono: 0, polizas: pol(2) },
      { account_id: 'c_caja', cargo: 0, abono: 100_000, polizas: pol(2) },
      { account_id: 'c_caja', cargo: 120_000, abono: 0, polizas: pol(5) },
      { account_id: 'c_af', cargo: 0, abono: 100_000, polizas: pol(5) },
      { account_id: 'c_ut', cargo: 0, abono: 20_000, polizas: pol(5) }
    ];
    const fs = computeFinancialStatementsData(COMPANY, catalog, movs, 2026, 5);
    const ext = computeExtendedFinancialStatements({
      company: COMPANY, ejercicio: 2026, periodo: 5, currentTrialBalance: fs.trialBalance
    });
    expect(ext.cashFlow.utilidadNeta).toBe(20_000);
    expect(ext.cashFlow.flujoNetoOperacion).toBe(0);
    expect(ext.cashFlow.flujoNetoInversion).toBe(120_000);
    expect(ext.cashFlow.variacionNetaEfectivo).toBe(120_000);
    expect(ext.cashFlow.isReconciled).toBe(true);
  });
});

describe('Ronda 16 Ola 6 — Pólizas / Mes 13 (P1-11, P1-25, P2-10)', () => {
  test('P1-11: Periodo 13 explícito solo se respeta en diciembre', () => {
    expect(resolvePolizaYearPeriod('2026-12-31', 13).periodo).toBe(13);
    expect(resolvePolizaYearPeriod('2026-05-10', 13).periodo).toBe(5);
  });

  test('P2-10: parsePolizaImportPeriodo', () => {
    expect(parsePolizaImportPeriodo('')).toBeUndefined();
    expect(parsePolizaImportPeriodo('13')).toBe(13);
    expect(parsePolizaImportPeriodo('P13')).toBe(13);
    expect(parsePolizaImportPeriodo('Cierre')).toBe(13);
    expect(parsePolizaImportPeriodo('5')).toBe(5);
    expect(parsePolizaImportPeriodo('14')).toBeNull();
    expect(parsePolizaImportPeriodo('abc')).toBeNull();
  });

  test('P1-25: pedimento omite partidas en cero y falla con cuenta inexistente/acumuladora', () => {
    const rows = buildPedimentoDraftMovements({
      pedimentoCompleto: '24 47 3807 4000123',
      ivaPagado: 160, dta: 0, prv: 0,
      cuentaIvaCode: '118-01-001', cuentaGastoCode: '601-01-005', cuentaBancoCode: '102-01-001'
    });
    expect(rows.map((r) => r.accountCode)).toEqual(['118-01-001', '102-01-001']);
    const accounts = [
      { id: 'a1', code: '118-01-001', isAffectable: true },
      { id: 'a2', code: '102-01-001', isAffectable: true },
      { id: 'a3', code: '118-00-000', isAffectable: false }
    ];
    expect(buildPedimentoMovementsForAccounts(rows, accounts).map((r) => r.accountId)).toEqual(['a1', 'a2']);
    expect(() => buildPedimentoMovementsForAccounts(rows, [accounts[0]!])).toThrow();
    expect(() =>
      buildPedimentoMovementsForAccounts([{ accountCode: '118-00-000', concepto: 'x', cargo: 1, abono: 0 }], accounts)
    ).toThrow();
  });
});
