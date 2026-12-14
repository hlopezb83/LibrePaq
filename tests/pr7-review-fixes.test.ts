import { readPolizaComponent } from './polizas-codigo';
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Database } from 'bun:sqlite';
import {
  buildPolizaMovementInsertRows,
  mapSupabasePoliza,
  sortPolizaMovementRows
} from '../src/lib/supabase/supabase-polizas-mappers';
import { ensureOptionalColumnMigrations } from '../src/server/db-migrations';
import { resolveLocalTaxLiabilityAccount } from '../src/shared/engine/auto-poliza-helpers';
import type { Account } from '../src/shared/types';
import {
  hasPolizasUrlFilterParams,
  stripPolizasUrlFilterParams
} from '../src/views/polizas/filterPolizas';

const ROOT = process.cwd();

function readProjectFile(relPath: string): string {
  return readFileSync(join(ROOT, relPath), 'utf8');
}

function makeTestAccount(overrides: Partial<Account> & Pick<Account, 'id' | 'code' | 'name'>): Account {
  return {
    companyId: 'cmp-pr7',
    parentCode: null,
    type: 'PASIVO',
    nature: 'ACREEDORA',
    level: 3,
    isAffectable: true,
    initialBalance: 0,
    satGroupCode: '213.07',
    currency: 'MXN',
    ...overrides
  };
}

describe('PR #7 review parity fixes', () => {
  it('sorts cloud poliza movements numerically by line_position and legacy _m/_ suffixes instead of lexicographical id order', () => {
    const unorderedWithPositions = [1, 10, 11, 12, 2, 3, 4, 5, 6, 7, 8, 9].map((pos) => ({
      id: `mov_uuid_${pos}`,
      poliza_id: 'pol-1',
      account_id: `acc-${pos}`,
      account_code: `101-01-${String(pos).padStart(3, '0')}`,
      account_name: `Cuenta ${pos}`,
      referencia: `REF-${pos}`,
      concepto: `Linea ${pos}`,
      cargo: pos <= 6 ? 100 : 0,
      abono: pos > 6 ? 100 : 0,
      line_position: pos
    }));

    const mapped = mapSupabasePoliza(
      {
        id: 'pol-1',
        company_id: 'cmp-1',
        tipo: 'DIARIO',
        folio: 12,
        fecha: '2026-03-15',
        ejercicio: 2026,
        periodo: 3,
        concepto: 'Póliza 12 movimientos'
      },
      unorderedWithPositions
    );

    expect(mapped.movements.map((m) => m.concepto)).toEqual(
      Array.from({ length: 12 }, (_, idx) => `Linea ${idx + 1}`)
    );

    const legacyMIds = ['pol1_m1', 'pol1_m10', 'pol1_m11', 'pol1_m2', 'pol1_m3'].map((id) => ({
      id,
      concepto: id
    }));
    expect(sortPolizaMovementRows(legacyMIds).map((r) => r.id)).toEqual([
      'pol1_m1',
      'pol1_m2',
      'pol1_m3',
      'pol1_m10',
      'pol1_m11'
    ]);

    const legacyUnderscoreIds = [
      'mov_pol1_1',
      'mov_pol1_10',
      'mov_pol1_12',
      'mov_pol1_2'
    ].map((id) => ({ id }));
    expect(sortPolizaMovementRows(legacyUnderscoreIds).map((r) => r.id)).toEqual([
      'mov_pol1_1',
      'mov_pol1_2',
      'mov_pol1_10',
      'mov_pol1_12'
    ]);
  });

  it('persists deterministic 1-based line_position in buildPolizaMovementInsertRows', () => {
    const accMap = new Map<string, { code: string; name: string }>([
      ['acc-1', { code: '102-01-001', name: 'Bancos' }],
      ['acc-2', { code: '401-01-001', name: 'Ventas' }]
    ]);

    const rows = buildPolizaMovementInsertRows(
      'pol-pos',
      Array.from({ length: 12 }, (_, i) => ({
        accountId: i % 2 === 0 ? 'acc-1' : 'acc-2',
        concepto: `Mov ${i + 1}`,
        cargo: i % 2 === 0 ? 50 : 0,
        abono: i % 2 === 1 ? 50 : 0
      })),
      accMap,
      'Base',
      null
    );

    expect(rows.map((r) => r.line_position)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });

  it('migrates legacy 213.09 accounts to 213.07 in SQLite and resolves 213.07 in auto-poliza helper', () => {
    const db = new Database(':memory:');
    try {
      db.exec(`
        CREATE TABLE accounts (
          id TEXT PRIMARY KEY,
          company_id TEXT NOT NULL,
          code TEXT NOT NULL,
          sat_group_code TEXT
        );
        INSERT INTO accounts (id, company_id, code, sat_group_code) VALUES
          ('a1', 'cmp1', '213-01-099', '213.09'),
          ('a2', 'cmp1', '213-01-001', '213.01');
      `);

      ensureOptionalColumnMigrations(db);

      const rows = db
        .query('SELECT id, sat_group_code FROM accounts ORDER BY id ASC')
        .all() as Array<{ id: string; sat_group_code: string }>;
      expect(rows).toEqual([
        { id: 'a1', sat_group_code: '213.07' },
        { id: 'a2', sat_group_code: '213.01' }
      ]);
    } finally {
      db.close();
    }

    const chosen = resolveLocalTaxLiabilityAccount([
      makeTestAccount({ id: 'fallback', code: '213-01-001', name: 'IVA por pagar', satGroupCode: '213.01' }),
      makeTestAccount({ id: 'ish', code: '213-01-099', name: 'ISH por pagar', satGroupCode: '213.07' })
    ]);
    expect(chosen.id).toBe('ish');
  });

  it('keeps Cloud migration and declarative schemas aligned for line_position and 213.07 backfill', () => {
    const mig = readProjectFile('supabase/migrations/20261226000001_pr7_review_parity_fixes.sql');
    const core = readProjectFile('supabase/schemas/00_core_tables.sql');
    const rpcs = readProjectFile('supabase/schemas/40_poliza_rpcs.sql');

    expect(mig).toContain('ADD COLUMN IF NOT EXISTS line_position INTEGER');
    expect(mig).toContain("SET sat_group_code = '213.07'");
    expect(mig).toContain("WHERE sat_group_code = '213.09'");
    expect(core).toContain('line_position INTEGER');
    expect(rpcs).toContain('WITH ORDINALITY AS t(m, ord)');
  });

  it('strips linked poliza URL search params while preserving optional companyId and wired in usePolizasManager', () => {
    expect(
      hasPolizasUrlFilterParams({
        companyId: 'cmp-1',
        polizaId: 'pol-9',
        ejercicio: '2025',
        periodo: '6',
        search: 'DIARIO #4'
      })
    ).toBe(true);

    expect(hasPolizasUrlFilterParams({ companyId: 'cmp-1' })).toBe(false);
    expect(hasPolizasUrlFilterParams({})).toBe(false);

    expect(
      stripPolizasUrlFilterParams({
        companyId: 'cmp-1',
        polizaId: 'pol-9',
        ejercicio: '2025',
        periodo: '6',
        search: 'DIARIO #4',
        scope: 'RANGE',
        folio: '4'
      })
    ).toEqual({ companyId: 'cmp-1' });

    expect(
      stripPolizasUrlFilterParams({
        polizaId: 'pol-9',
        ejercicio: '2025'
      })
    ).toEqual({});

    const managerSource = readPolizaComponent('src/views/polizas/usePolizasManager.ts');
    expect(managerSource).toContain('useNavigate');
    expect(managerSource).toContain('stripPolizasUrlFilterParams');
  });
});
