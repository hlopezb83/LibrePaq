import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dir, '..');
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

const CONFIG_TOML = read('supabase/config.toml');
const MIGRATION_SQL = read('supabase/migrations/20261223000001_ola1_rpc_security_and_schema_baseline.sql');

function fnBlock(signatureStart: string): string {
  const start = MIGRATION_SQL.indexOf(signatureStart);
  expect(start).toBeGreaterThan(-1);
  const end = MIGRATION_SQL.indexOf('\n$$;', start);
  const fnEnd = end > -1 ? end : MIGRATION_SQL.indexOf('\n$function$;', start);
  expect(fnEnd).toBeGreaterThan(start);
  return MIGRATION_SQL.slice(start, fnEnd);
}

describe('Ola 1 — supabase/config.toml & migration 20261223000001', () => {
  it('config.toml disables nonexistent seed.sql and sets verify_jwt = false for all 8 Edge Functions', () => {
    const seedSectionStart = CONFIG_TOML.indexOf('[db.seed]');
    expect(seedSectionStart).toBeGreaterThan(-1);
    const seedSection = CONFIG_TOML.slice(seedSectionStart, seedSectionStart + 320);
    expect(seedSection).toContain('enabled = false');
    expect(seedSection).not.toContain('./seed.sql');

    const expectedFunctions = [
      'admin-delete-workspace',
      'workspace-invites',
      'sat-soap-sync',
      'sat-status-verify',
      'admin-ops',
      'admin-health-monitor',
      'extract-bank-statement',
      'extract-csf'
    ];

    for (const slug of expectedFunctions) {
      const header = `[functions.${slug}]`;
      const idx = CONFIG_TOML.indexOf(header);
      expect(idx).toBeGreaterThan(-1);
      const block = CONFIG_TOML.slice(idx, idx + 80);
      expect(block).toContain('verify_jwt = false');
    }
  });

  it('revokes public/anon/authenticated and grants postgres, service_role on cron & claim RPCs', () => {
    expect(MIGRATION_SQL).toContain(
      'REVOKE ALL ON FUNCTION public.trigger_sat_auto_enqueue_cron() FROM PUBLIC, anon, authenticated;'
    );
    expect(MIGRATION_SQL).toContain(
      'GRANT EXECUTE ON FUNCTION public.trigger_sat_auto_enqueue_cron() TO postgres, service_role;'
    );
    expect(MIGRATION_SQL).toContain(
      'REVOKE ALL ON FUNCTION public.claim_sat_download_requests_atomic(text, integer, boolean) FROM PUBLIC, anon, authenticated;'
    );
    expect(MIGRATION_SQL).toContain(
      'GRANT EXECUTE ON FUNCTION public.claim_sat_download_requests_atomic(text, integer, boolean) TO postgres, service_role;'
    );
  });

  it('recreates claim_sat_download_requests_atomic with all 9 return columns including tipo_solicitud, fecha_inicial, fecha_final', () => {
    expect(MIGRATION_SQL).toContain(
      'DROP FUNCTION IF EXISTS public.claim_sat_download_requests_atomic(text, integer, boolean);'
    );
    const block = fnBlock('CREATE OR REPLACE FUNCTION public.claim_sat_download_requests_atomic(');
    for (const col of [
      'id text',
      'id_solicitud_sat text',
      'cfdis_descargados integer',
      'retry_count integer',
      'completed_package_ids text[]',
      'backoff_minutes integer',
      'tipo_solicitud text',
      'fecha_inicial text',
      'fecha_final text'
    ]) {
      expect(block).toContain(col);
    }
    expect(block).toContain('t.tipo_solicitud');
    expect(block).toContain('t.fecha_inicial');
    expect(block).toContain('t.fecha_final');
  });

  it('adds idempotent baseline guards for out-of-band objects, sueldos_605_inputs, and safe fiel_credentials grants', () => {
    expect(MIGRATION_SQL).toContain('CREATE TABLE IF NOT EXISTS public.user_profiles');
    expect(MIGRATION_SQL).toContain('CREATE TABLE IF NOT EXISTS public.organizations');
    expect(MIGRATION_SQL).toContain('CREATE TABLE IF NOT EXISTS public.poliza_pedimentos');
    expect(MIGRATION_SQL).toContain('ALTER TABLE public.fiel_credentials');
    expect(MIGRATION_SQL).toContain('ADD COLUMN IF NOT EXISTS has_private_key');
    expect(MIGRATION_SQL).toContain('ALTER TABLE public.sat_download_requests');
    expect(MIGRATION_SQL).toContain('ADD COLUMN IF NOT EXISTS backoff_minutes');
    expect(MIGRATION_SQL).toContain('ADD COLUMN IF NOT EXISTS last_attempt_at');
    expect(MIGRATION_SQL).toContain('ALTER TABLE public.annual_tax_snapshots');
    expect(MIGRATION_SQL).toContain('ADD COLUMN IF NOT EXISTS sueldos_605_inputs JSONB DEFAULT NULL');

    // Never expose key_base64 or private_key_pem to authenticated/anon
    const fielGrantBlockStart = MIGRATION_SQL.indexOf('REVOKE SELECT ON TABLE public.fiel_credentials FROM anon, authenticated;');
    expect(fielGrantBlockStart).toBeGreaterThan(-1);
    const fielGrantBlockEnd = MIGRATION_SQL.indexOf('ON TABLE public.fiel_credentials TO authenticated;', fielGrantBlockStart);
    expect(fielGrantBlockEnd).toBeGreaterThan(fielGrantBlockStart);
    const fielSection = MIGRATION_SQL.slice(fielGrantBlockStart, fielGrantBlockEnd + 50);
    expect(fielSection).toContain('REVOKE SELECT ON TABLE public.fiel_credentials FROM anon, authenticated;');
    expect(fielSection).toContain('REVOKE INSERT, UPDATE, DELETE ON TABLE public.fiel_credentials FROM anon, authenticated;');
    expect(fielSection).toContain('has_private_key');
    expect(fielSection).not.toContain('key_base64');
    expect(fielSection).not.toContain('private_key_pem');
  });

  it('defines all 5 atomic transactional RPCs with SECURITY DEFINER, search_path, RBAC, period locks, and grants', () => {
    const rpcs: Array<{
      name: string;
      sig: string;
      grantsSig: string;
      requiredPatterns: string[];
    }> = [
      {
        name: 'create_company_with_seed_atomic',
        sig: 'CREATE OR REPLACE FUNCTION public.create_company_with_seed_atomic(',
        grantsSig: 'public.create_company_with_seed_atomic(JSONB, JSONB, JSONB, JSONB)',
        requiredPatterns: [
          'p_company JSONB',
          'p_accounts JSONB',
          "p_polizas JSONB DEFAULT '[]'::jsonb",
          "p_movements JSONB DEFAULT '[]'::jsonb",
          'SECURITY DEFINER',
          "SET search_path TO 'public'",
          'auth.uid()',
          'is_user_suspended()',
          'POLIZA_UNBALANCED'
        ]
      },
      {
        name: 'close_year_poliza_atomic',
        sig: 'CREATE OR REPLACE FUNCTION public.close_year_poliza_atomic(',
        grantsSig: 'public.close_year_poliza_atomic(TEXT, INTEGER, JSONB, JSONB, BOOLEAN)',
        requiredPatterns: [
          'p_company_id TEXT',
          'p_ejercicio INTEGER',
          'p_poliza JSONB',
          'p_movements JSONB',
          'p_switch_to_period_13 BOOLEAN DEFAULT true',
          'SECURITY DEFINER',
          "SET search_path TO 'public'",
          "public.has_company_role(p_company_id, 'CONTADOR')",
          'public.is_period_locked(p_company_id, p_ejercicio, 13)',
          'CIERRE_ANUAL',
          'public.upsert_poliza_atomic'
        ]
      },
      {
        name: 'save_inventory_period_with_poliza_atomic',
        sig: 'CREATE OR REPLACE FUNCTION public.save_inventory_period_with_poliza_atomic(',
        grantsSig: 'public.save_inventory_period_with_poliza_atomic(TEXT, JSONB, JSONB, JSONB, TEXT)',
        requiredPatterns: [
          'p_company_id TEXT',
          'p_inventory JSONB',
          'p_poliza JSONB DEFAULT NULL',
          'p_movements JSONB DEFAULT NULL',
          'p_previous_poliza_id TEXT DEFAULT NULL',
          'SECURITY DEFINER',
          "SET search_path TO 'public'",
          "public.has_company_role(p_company_id, 'CONTADOR')",
          'public.is_period_locked(p_company_id, v_ejercicio, v_periodo)',
          'public.upsert_poliza_atomic',
          'public.delete_poliza_atomic'
        ]
      },
      {
        name: 'apply_fixed_asset_baja_atomic',
        sig: 'CREATE OR REPLACE FUNCTION public.apply_fixed_asset_baja_atomic(',
        grantsSig: 'public.apply_fixed_asset_baja_atomic(TEXT, TEXT, TEXT, NUMERIC, JSONB, JSONB)',
        requiredPatterns: [
          'p_company_id TEXT',
          'p_asset_id TEXT',
          'p_fecha_baja TEXT',
          'p_precio_venta NUMERIC',
          'p_poliza JSONB DEFAULT NULL',
          'p_movements JSONB DEFAULT NULL',
          'SECURITY DEFINER',
          "SET search_path TO 'public'",
          "public.has_company_role(p_company_id, 'CONTADOR')",
          'public.is_period_locked(p_company_id, v_baja_year, v_baja_month)',
          'public.upsert_poliza_atomic',
          "estatus = 'BAJA'"
        ]
      },
      {
        name: 'apply_depreciation_poliza_atomic',
        sig: 'CREATE OR REPLACE FUNCTION public.apply_depreciation_poliza_atomic(',
        grantsSig: 'public.apply_depreciation_poliza_atomic(TEXT, INTEGER, INTEGER, JSONB, JSONB, JSONB, JSONB)',
        requiredPatterns: [
          'p_company_id TEXT',
          'p_ejercicio INTEGER',
          'p_periodo INTEGER',
          'p_poliza JSONB',
          'p_movements JSONB',
          'p_asset_updates JSONB',
          'p_depreciation_entries JSONB',
          'SECURITY DEFINER',
          "SET search_path TO 'public'",
          "public.has_company_role(p_company_id, 'CONTADOR')",
          'public.is_period_locked(p_company_id, p_ejercicio, p_periodo)',
          'public.upsert_poliza_atomic',
          'public.fixed_asset_depreciation_entries'
        ]
      }
    ];

    for (const rpc of rpcs) {
      const body = fnBlock(rpc.sig);
      for (const pat of rpc.requiredPatterns) {
        expect(body).toContain(pat);
      }
      expect(MIGRATION_SQL).toContain(`REVOKE ALL ON FUNCTION ${rpc.grantsSig} FROM PUBLIC, anon;`);
      expect(MIGRATION_SQL).toContain(`GRANT EXECUTE ON FUNCTION ${rpc.grantsSig} TO authenticated, service_role;`);
    }
  });
});
