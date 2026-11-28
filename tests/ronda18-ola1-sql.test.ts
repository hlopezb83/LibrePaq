import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dir, '..');
const SQL = readFileSync(
  join(ROOT, 'supabase/migrations/20261201000001_ronda18_security_integrity_and_rpcs.sql'),
  'utf8'
).replace(/\r\n/g, '\n');

function fnBody(name: string): string {
  const start = SQL.lastIndexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
  expect(start).toBeGreaterThan(-1);
  const end = SQL.indexOf('\n$$;', start);
  expect(end).toBeGreaterThan(start);
  return SQL.slice(start, end);
}

describe('Ronda 18 / Ola 1 — migración SQL', () => {
  it('1. CR-07 & AL-16: enforce_period_lock actualiza fixed_assets lifecycle, polizas fecha, bank_statement_lines y tax_parameters', () => {
    const lock = fnBody('enforce_period_lock');

    // fixed_assets: lifecycle-only UPDATE checks only OLD/NEW fecha_baja
    expect(lock).toContain("IF TG_TABLE_NAME = 'fixed_assets' THEN");
    expect(lock).toContain("'meses_depreciados_previos'");
    expect(lock).toContain("'estatus'");
    expect(lock).toContain("'fecha_baja'");
    expect(lock).toContain("'precio_venta'");
    expect(lock).toContain("'baja_poliza_id'");
    expect(lock).toContain("'updated_at'");
    expect(lock).toContain('to_jsonb(OLD) - ARRAY[');

    // polizas: periodo 1..12 fecha match
    expect(lock).toContain('NEW.periodo BETWEEN 1 AND 12');
    expect(lock).toContain('EXTRACT(YEAR FROM v_ref_date)::integer <> NEW.ejercicio');
    expect(lock).toContain('EXTRACT(MONTH FROM v_ref_date)::integer <> NEW.periodo');
    expect(lock).toContain('PERIOD_DATE_MISMATCH');

    // bank_statement_lines: matched_movement_id checks movement's poliza period
    expect(lock).toContain('NEW.matched_movement_id IS DISTINCT FROM OLD.matched_movement_id');
    expect(lock).toContain('NEW.matched_movement_id IS NOT NULL');
    expect(lock).toContain('FROM public.poliza_movements pm');
    expect(lock).toContain('JOIN public.polizas p ON p.id = pm.poliza_id');

    // tax_parameters: periodo = 0 checks months 1..12 + trigger attached
    expect(lock).toContain("IF TG_TABLE_NAME = 'tax_parameters' THEN");
    expect(lock).toContain('pl.periodo BETWEEN 1 AND 12');
    expect(SQL).toContain('CREATE TRIGGER trg_enforce_period_lock_tax_parameters');
    expect(SQL).toContain('ON public.tax_parameters');
  });

  it('2. CR-08: restore_company_backup_atomic restringe bypass_quotas y rechaza CLIENTE_LECTURA exclusivo', () => {
    const restore = fnBody('restore_company_backup_atomic');
    expect(restore).toContain("IF v_exists OR v_role = 'service_role' OR public.is_platform_superadmin() THEN");
    expect(restore).toContain("PERFORM set_config('librepaq.bypass_quotas', 'true', true);");
    expect(restore).toContain("wm.role <> 'CLIENTE_LECTURA'");
    expect(restore).toContain('CLIENTE_LECTURA');
  });

  it('3. CR-09: integridad contable, triggers same-company, índices parciales y trg_enforce_poliza_balanced', () => {
    // CHECK constraint on poliza_movements
    expect(SQL).toContain('chk_poliza_movements_nonneg_xor');
    expect(SQL).toContain('CHECK (cargo >= 0 AND abono >= 0 AND NOT (cargo > 0 AND abono > 0)) NOT VALID');

    // Same-company triggers
    const sameComp = fnBody('enforce_same_company_integrity');
    for (const tbl of ['poliza_movements', 'bank_statement_lines', 'poliza_cfdis', 'bank_statement_matches']) {
      expect(sameComp).toContain(`'${tbl}'`);
      expect(SQL).toContain(`'${tbl}'`);
    }
    expect(SQL).toContain('BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.enforce_same_company_integrity()');

    // polizas columns & partial unique indexes
    expect(SQL).toContain('ADD COLUMN IF NOT EXISTS reversed_poliza_id TEXT NULL');
    expect(SQL).toContain('ADD COLUMN IF NOT EXISTS system_job_key TEXT NULL');
    expect(SQL).toContain('CREATE UNIQUE INDEX IF NOT EXISTS uq_polizas_auto_company_cfdi');
    expect(SQL).toContain('CREATE UNIQUE INDEX IF NOT EXISTS uq_polizas_reversed_poliza');
    expect(SQL).toContain('CREATE UNIQUE INDEX IF NOT EXISTS uq_polizas_system_job');

    // Deferred balance constraint trigger
    const bal = fnBody('enforce_poliza_balanced');
    expect(bal).toContain('abs(v_cargos - v_abonos) >= 0.005');
    expect(bal).toContain('librepaq.bypass_period_lock');
    expect(SQL).toContain('CREATE CONSTRAINT TRIGGER trg_enforce_poliza_balanced');
    expect(SQL).toContain('AFTER INSERT OR UPDATE OR DELETE ON public.poliza_movements');
    expect(SQL).toContain('DEFERRABLE INITIALLY DEFERRED');
  });

  it('4. CR-09/11/12: RPCs atómicas con has_company_role, search_path y grants correctos', () => {
    for (const [fn, sig] of [
      ['upsert_poliza_atomic', 'upsert_poliza_atomic(TEXT, JSONB, JSONB, TEXT[])'],
      ['unlink_reversed_cancelled_cfdis_atomic', 'unlink_reversed_cancelled_cfdis_atomic(TEXT, TEXT[], TEXT)'],
      ['apply_bank_nm_matches_atomic', 'apply_bank_nm_matches_atomic(TEXT, JSONB)']
    ] as const) {
      const body = fnBody(fn);
      expect(body).toContain('SET search_path = public');
      expect(body).toContain("public.has_company_role(p_company_id, 'AUXILIAR')");
      expect(SQL).toContain(`REVOKE ALL ON FUNCTION public.${sig} FROM PUBLIC, anon;`);
      expect(SQL).toContain(`GRANT EXECUTE ON FUNCTION public.${sig} TO authenticated, service_role;`);
    }
  });

  it('5. AL-16 & ME-06: 12 políticas platform_support_select sin BILLING_OPS y FIEL enmascarado en monitor', () => {
    const tables = [
      'companies',
      'accounts',
      'polizas',
      'poliza_movements',
      'cfdi_documents',
      'bank_statement_lines',
      'period_locks',
      'fixed_assets',
      'third_parties',
      'fiel_credentials',
      'sat_download_requests',
      'user_profiles'
    ];
    for (const t of tables) {
      expect(SQL).toContain(`'${t}'`);
    }
    const policyBlock = SQL.slice(SQL.indexOf("support_tables TEXT[] := ARRAY["));
    expect(policyBlock).toContain("public.get_platform_role()) IN (''SUPERADMIN'', ''SUPPORT_READONLY'')");
    expect(policyBlock).not.toContain('BILLING_OPS');

    const monitor = fnBody('get_despacho_monitor_summary');
    expect(monitor).toContain("WHEN public.has_company_role(c.id, 'AUXILIAR') THEN fc.valid_to");
    expect(monitor).toContain("WHEN public.has_company_role(c.id, 'AUXILIAR') THEN (fc.company_id IS NOT NULL)");
    expect(monitor).toContain('ELSE NULL::text');
    expect(monitor).toContain('ELSE FALSE');
  });
});
