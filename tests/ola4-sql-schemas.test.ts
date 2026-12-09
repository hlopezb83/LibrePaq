import { describe, expect, it } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dir, '..');
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

const EXPECTED_SCHEMA_FILES = [
  '00_core_tables.sql',
  '10_fiscal_and_sat_tables.sql',
  '20_rls_and_rbac_helpers.sql',
  '30_period_locks.sql',
  '40_poliza_rpcs.sql',
  '50_backup_restore.sql',
  '60_summary_and_batch_rpcs.sql',
] as const;

function extractFunctionBlock(sql: string, signatureStart: string): string {
  const start = sql.indexOf(signatureStart);
  expect(start).toBeGreaterThan(-1);
  const endMarkers = ['\n$$;', '\n$function$;'];
  let end = -1;
  let markerLen = 0;
  for (const marker of endMarkers) {
    const idx = sql.indexOf(marker, start);
    if (idx > -1 && (end === -1 || idx < end)) {
      end = idx;
      markerLen = marker.length;
    }
  }
  expect(end).toBeGreaterThan(start);
  return sql.slice(start, end + markerLen).trim();
}

function collectFunctionSignatures(sql: string): string[] {
  const results: string[] = [];
  const regex = /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+([a-zA-Z0-9_."]+\s*\([^)]*\))/gi;
  for (const match of sql.matchAll(regex)) {
    if (match[1]) results.push(match[1].replace(/\s+/g, ' ').trim().toLowerCase());
  }
  return results;
}

describe('Ola 4 — Declarative SQL Schemas (supabase/schemas & config.toml)', () => {
  it('contains all 7 ordered declarative schema files with Source annotations', () => {
    const schemaDir = join(ROOT, 'supabase/schemas');
    expect(existsSync(schemaDir)).toBe(true);

    const actualFiles = readdirSync(schemaDir).filter((f) => f.endsWith('.sql')).sort();
    expect(actualFiles).toEqual([...EXPECTED_SCHEMA_FILES]);

    for (const file of EXPECTED_SCHEMA_FILES) {
      const content = read(`supabase/schemas/${file}`);
      expect(content.length).toBeGreaterThan(200);
      expect(content).toContain('-- Source:');
    }
  });

  it('covers all critical RPCs and Ola 1 / Ola 2 functions across supabase/schemas', () => {
    const combinedSql = EXPECTED_SCHEMA_FILES.map((f) => read(`supabase/schemas/${f}`)).join('\n');

    const criticalFunctions = [
      'public.enforce_period_lock(',
      'public.upsert_poliza_atomic(',
      'public.restore_company_backup_atomic(',
      'public._restore_company_backup_atomic_impl(',
      'public.delete_company_cascade(',
      'public.get_company_movement_summary_rpc(',
      'public.get_company_monthly_trend_rpc(',
      'public.get_period_locks_by_year_rpc(',
      'public.create_company_with_seed_atomic(',
      'public.close_year_poliza_atomic(',
      'public.save_inventory_period_with_poliza_atomic(',
      'public.apply_fixed_asset_baja_atomic(',
      'public.apply_depreciation_poliza_atomic(',
      'public.claim_sat_download_requests_atomic(',
      'public.apply_bank_nm_matches_atomic(',
    ];

    for (const fn of criticalFunctions) {
      expect(combinedSql).toContain(`CREATE OR REPLACE FUNCTION ${fn}`);
    }
  });

  it('defines each function signature and name exactly once across supabase/schemas/*.sql (no duplicates)', () => {
    const signatureCounts = new Map<string, string[]>();
    const nameCounts = new Map<string, string[]>();

    for (const file of EXPECTED_SCHEMA_FILES) {
      const content = read(`supabase/schemas/${file}`);
      for (const sig of collectFunctionSignatures(content)) {
        const name = (sig.split('(')[0] ?? sig).trim();
        signatureCounts.set(sig, [...(signatureCounts.get(sig) ?? []), file]);
        nameCounts.set(name, [...(nameCounts.get(name) ?? []), file]);
      }
    }

    expect(signatureCounts.size).toBeGreaterThanOrEqual(50);

    for (const [sig, files] of signatureCounts) {
      expect(files, `Duplicate signature ${sig} in ${files.join(', ')}`).toHaveLength(1);
    }
    for (const [name, files] of nameCounts) {
      expect(files, `Duplicate function ${name} in ${files.join(', ')}`).toHaveLength(1);
    }
  });

  it('defines all 37 tables exactly once across 00_core_tables.sql and 10_fiscal_and_sat_tables.sql', () => {
    const coreSql = read('supabase/schemas/00_core_tables.sql');
    const fiscalSql = read('supabase/schemas/10_fiscal_and_sat_tables.sql');
    const tableRegex = /CREATE\s+TABLE\s+public\.([a-zA-Z0-9_]+)/gi;

    const coreTables = [...coreSql.matchAll(tableRegex)].map((m) => m[1]);
    const fiscalTables = [...fiscalSql.matchAll(tableRegex)].map((m) => m[1]);
    const allTables = [...coreTables, ...fiscalTables];

    expect(new Set(allTables).size).toBe(allTables.length);
    expect(allTables.length).toBe(37);
  });

  it('30_period_locks.sql, 40_poliza_rpcs.sql, and 50_backup_restore.sql match latest migrations exactly', () => {
    const mig30 = read('supabase/migrations/20261208000001_ronda30_rpc_rbac_and_locks.sql');
    const mig19 = read('supabase/migrations/20261219000001_money_audit_r5_rls_and_checks.sql');
    const mig20 = read('supabase/migrations/20261220000001_money_audit_r6_rls_and_restore.sql');

    const schema30 = read('supabase/schemas/30_period_locks.sql');
    const schema40 = read('supabase/schemas/40_poliza_rpcs.sql');
    const schema50 = read('supabase/schemas/50_backup_restore.sql');

    expect(extractFunctionBlock(schema30, 'CREATE OR REPLACE FUNCTION public.enforce_period_lock()')).toBe(
      extractFunctionBlock(mig30, 'CREATE OR REPLACE FUNCTION public.enforce_period_lock()')
    );

    expect(extractFunctionBlock(schema40, 'CREATE OR REPLACE FUNCTION public.upsert_poliza_atomic(')).toBe(
      extractFunctionBlock(mig19, 'CREATE OR REPLACE FUNCTION public.upsert_poliza_atomic(')
    );

    expect(extractFunctionBlock(schema40, 'CREATE OR REPLACE FUNCTION public.apply_bank_nm_matches_atomic(')).toBe(
      extractFunctionBlock(mig20, 'CREATE OR REPLACE FUNCTION public.apply_bank_nm_matches_atomic(')
    );

    expect(extractFunctionBlock(schema50, 'CREATE OR REPLACE FUNCTION public.restore_company_backup_atomic(')).toBe(
      extractFunctionBlock(mig20, 'CREATE OR REPLACE FUNCTION public.restore_company_backup_atomic(')
    );
  });

  it('60_summary_and_batch_rpcs.sql matches Ola 1 (20261223000001) and Ola 2 (20261224000001) definitions exactly', () => {
    const migOla1 = read('supabase/migrations/20261223000001_ola1_rpc_security_and_schema_baseline.sql');
    const migOla2 = read('supabase/migrations/20261224000001_ola2_summary_and_batch_rpcs.sql');
    const schema60 = read('supabase/schemas/60_summary_and_batch_rpcs.sql');

    const ola1Fns = [
      'CREATE OR REPLACE FUNCTION public.claim_sat_download_requests_atomic(',
      'CREATE OR REPLACE FUNCTION public.create_company_with_seed_atomic(',
      'CREATE OR REPLACE FUNCTION public.close_year_poliza_atomic(',
      'CREATE OR REPLACE FUNCTION public.save_inventory_period_with_poliza_atomic(',
      'CREATE OR REPLACE FUNCTION public.apply_fixed_asset_baja_atomic(',
      'CREATE OR REPLACE FUNCTION public.apply_depreciation_poliza_atomic(',
    ];
    for (const sig of ola1Fns) {
      expect(extractFunctionBlock(schema60, sig)).toBe(extractFunctionBlock(migOla1, sig));
    }

    const ola2Fns = [
      'CREATE OR REPLACE FUNCTION public.get_company_movement_summary_rpc(',
      'CREATE OR REPLACE FUNCTION public.get_company_monthly_trend_rpc(',
      'CREATE OR REPLACE FUNCTION public.get_period_locks_by_year_rpc(',
    ];
    for (const sig of ola2Fns) {
      expect(extractFunctionBlock(schema60, sig)).toBe(extractFunctionBlock(migOla2, sig));
    }
  });

  it('supabase/config.toml parses cleanly and configures schema_paths = ["./schemas/*.sql"]', () => {
    const rawConfig = read('supabase/config.toml');
    const parsed = Bun.TOML.parse(rawConfig) as {
      db?: { migrations?: { enabled?: boolean; schema_paths?: string[] } };
    };

    expect(parsed.db?.migrations?.enabled).toBe(true);
    expect(parsed.db?.migrations?.schema_paths).toEqual(['./schemas/*.sql']);
    expect(rawConfig).toContain('schema_paths = ["./schemas/*.sql"]');
    expect(rawConfig).toContain('declarative_schema_path = "./schemas"');
  });
});
