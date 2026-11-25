import { describe, expect, test } from 'bun:test';
import { buildDashboardKpisFromTrialBalance, matchesSatGroup } from '../src/shared/engine/dashboard.engine';
import { getCodePrefixNumber } from '../src/shared/engine/financial-reports-helpers';
import { computeExecutiveFinancialRatios } from '../src/shared/engine/financial-ratios.engine';
import {
  buildLedgerAccountFilter,
  collectLedgerDescendants,
  legacyLedgerPrefix
} from '../src/shared/engine/ledger-descendants';
import type { AccountWithBalance, FinancialStatementsResponse } from '../src/shared/types';

function acc(p: Partial<AccountWithBalance> & { id: string; code: string }): AccountWithBalance {
  return {
    name: p.code,
    type: 'ACTIVO',
    nature: 'DEUDORA',
    level: 3,
    parentCode: null,
    isAffectable: true,
    satGroupCode: '',
    initialBalanceComputed: 0,
    periodCharges: 0,
    periodCredits: 0,
    finalBalance: 0,
    ...p
  } as unknown as AccountWithBalance;
}

describe('P1-06 grupo SAT manda sobre prefijo de código', () => {
  test('getCodePrefixNumber prioriza satGroupCode', () => {
    expect(getCodePrefixNumber({ code: '900-01-001', satGroupCode: '115.01' })).toBe(115);
    expect(getCodePrefixNumber({ code: '115-01-001', satGroupCode: '' })).toBe(115);
    expect(getCodePrefixNumber({ code: 'XX', satGroupCode: '' })).toBe(0);
  });

  test('matchesSatGroup: SAT gana al código; sin SAT usa código', () => {
    expect(matchesSatGroup({ code: '999-00-001', satGroupCode: '101.01' }, '101')).toBe(true);
    expect(matchesSatGroup({ code: '101-00-001', satGroupCode: '102.01' }, '101')).toBe(false);
    expect(matchesSatGroup({ code: '208-01-001', satGroupCode: '' }, '208.01')).toBe(true);
  });

  test('dashboard clasifica efectivo por grupo SAT en catálogo personalizado', () => {
    const tb = [
      acc({ id: 'a', code: 'CAJA-1', satGroupCode: '101.01', finalBalance: 100 }),
      acc({ id: 'b', code: 'BCO-1', satGroupCode: '102.01', finalBalance: 250 }),
      acc({ id: 'c', code: '101-00-009', satGroupCode: '105.01', finalBalance: 999 })
    ];
    const { kpis } = buildDashboardKpisFromTrialBalance({
      trialBalance: tb,
      polizas: [],
      cfdis: [],
      year: 2025,
      period: 1
    });
    expect(kpis.efectivoBancos).toBe(350);
  });

  test('ratios: inventarios por grupo SAT 115', () => {
    const reports = {
      balanceSheet: { totalActivo: 1000, totalPasivo: 400, totalCapitalBase: 600, utilidadEjercicio: 0 },
      incomeStatement: { totalIngresos: 0, utilidadBruta: 0, totalGastos: 0, utilidadNeta: 0 },
      trialBalance: [acc({ id: 'i', code: 'INV-1', satGroupCode: '115.01', finalBalance: 300 })]
    } as unknown as Pick<FinancialStatementsResponse, 'balanceSheet' | 'incomeStatement' | 'trialBalance'>;
    expect(computeExecutiveFinancialRatios(reports).inventarios).toBe(300);
  });
});

describe('P1-13 auxiliar por account_id y subcuentas -000', () => {
  const tb = [
    acc({ id: 'p', code: '102-00-000', level: 2, isAffectable: false }),
    acc({ id: 's', code: '102-01-000', level: 3, isAffectable: false, parentCode: '102-00-000' }),
    acc({ id: 'l1', code: '102-01-001', parentCode: '102-01-000' }),
    acc({ id: 'l2', code: '102-02-001' })
  ];

  test('padre agrega descendientes por parentCode (ids y códigos)', () => {
    const r = collectLedgerDescendants(tb, tb[1]!);
    expect([...r.ids]).toEqual(['l1']);
    expect([...r.codes]).toEqual(['102-01-001']);
  });

  test('respaldo por prefijo -000 sin parentCode', () => {
    const r = collectLedgerDescendants(tb, tb[0]!);
    expect([...r.ids]).toEqual(['l1']);
    const legacy = [
      acc({ id: 'x', code: '102-01-000', isAffectable: false }),
      acc({ id: 'y', code: '102-01-005' }),
      acc({ id: 'z', code: '102-02-005' })
    ];
    expect([...collectLedgerDescendants(legacy, legacy[0]!).ids]).toEqual(['y']);
    expect(legacyLedgerPrefix({ code: '102-01-000', level: 3 })).toBe('102-01-');
    expect(legacyLedgerPrefix({ code: '102-00-000', level: 2 })).toBe('102-');
    expect(legacyLedgerPrefix({ code: '100-00-000', level: 1 })).toBe('1');
  });

  test('cuenta afectable solo se agrega a sí misma', () => {
    expect([...collectLedgerDescendants(tb, tb[2]!).ids]).toEqual(['l1']);
  });

  test('filtro PostgREST consulta por account_id y código', () => {
    expect(buildLedgerAccountFilter(['a', 'b'], ['1-1'])).toBe(
      'account_id.in.("a","b"),account_code.in.("1-1")'
    );
    expect(buildLedgerAccountFilter(['a'], [])).toBe('account_id.in.("a")');
  });
});
