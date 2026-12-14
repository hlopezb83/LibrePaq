import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mapSupabaseCfdi } from '../src/lib/supabase/supabase-cfdi-mappers';

const ROOT = join(import.meta.dir, '..');
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const SQL = read('supabase/migrations/20261130000001_ronda16_security_period_locks_and_backup.sql');

function fnBody(name: string): string {
  const start = SQL.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
  expect(start).toBeGreaterThan(-1);
  const end = SQL.indexOf('\n$$;', start);
  return SQL.slice(start, end);
}

describe('Ronda 16 / Ola 1 — migración SQL', () => {
  it('P0-01: limpia anomalías, agrega CHECK de scope_key y filtra get_company_despacho_name', () => {
    expect(SQL).toContain('chk_despacho_branding_scope_key');
    expect(SQL).toContain("scope_key = 'comp_' || company_id");
    expect(SQL).toContain("scope_key = 'org_' || organization_id");
    const body = fnBody('get_company_despacho_name');
    expect(body).toContain('AND b.company_id = p_company_id');
    expect(body).toContain('AND b.organization_id = v_org_id');
    expect(body).toContain('AND b.company_id IS NULL');
  });

  it('P0-04/P1-21: SUPPORT_READONLY y workspace_id en has_company_role / is_workspace_socio', () => {
    const role = fnBody('has_company_role');
    expect(role).toContain('RETURN (v_min_rank <= 1)');
    expect(role).toContain('AND wm.workspace_id = v_company_org_id');
    expect(role).toContain("WHEN wm.role = 'CLIENTE_LECTURA' THEN 'CLIENTE_LECTURA'");
    expect(fnBody('is_workspace_socio')).toContain("get_platform_role() = 'SUPPORT_READONLY'");
    expect(SQL).toContain("public.get_platform_role() IS DISTINCT FROM 'SUPPORT_READONLY'");
    for (const op of ['select', 'insert', 'update', 'delete']) {
      expect(SQL).toContain(`"rls_company_member_access_${op}"`);
    }
    expect(SQL).toContain('wm.workspace_id = c.organization_id');
  });

  it('P0-05: enforce_period_lock cubre tablas nuevas, cfdi poliza_id y tax_parameters 1..13', () => {
    const lock = fnBody('enforce_period_lock');
    for (const t of [
      'bank_statement_lines',
      'bank_statement_matches',
      'bank_reconciliation_closures',
      'fixed_assets',
      'fiscal_loss_carryforwards',
      'accounts'
    ]) {
      expect(lock).toContain(`'${t}'`);
      expect(SQL).toContain(`'${t}'`);
    }
    expect(lock).toContain('v_company_id IS DISTINCT FROM NEW.company_id');
    expect(lock).toContain('pl.periodo BETWEEN 1 AND 13');
    expect(lock).not.toContain('pl.periodo BETWEEN 1 AND 12');
    expect(SQL).toContain('BEFORE INSERT OR UPDATE OR DELETE ON public.%I');
    expect(fnBody('replace_company_catalog_atomic')).toContain('company_has_locked_period(p_company_id)');
  });

  it('P2-01/P2-11 y P1-22: RPCs nuevas con permisos correctos', () => {
    const seg = fnBody('delete_business_segment_atomic');
    expect(seg).toContain('SECURITY INVOKER');
    expect(seg).toContain('is_period_locked');
    expect(SQL).toContain('REVOKE ALL ON FUNCTION public.assign_company_access_atomic(TEXT, TEXT, TEXT[], TEXT) FROM PUBLIC, anon, authenticated;');
    expect(SQL).toContain('GRANT EXECUTE ON FUNCTION public.assign_company_access_atomic(TEXT, TEXT, TEXT[], TEXT) TO service_role;');
    expect(fnBody('assign_company_access_atomic')).toContain("v_member.role = 'CLIENTE_LECTURA'");
  });

  it('P1-20: restore aborta con BACKUP_ID_CONFLICT y restaura poliza_pedimentos', () => {
    const restore = fnBody('restore_company_backup_atomic');
    expect(restore).toContain('BACKUP_ID_CONFLICT');
    expect(restore).toContain('polizaPedimentos');
    expect(restore).toContain('jsonb_populate_recordset');
    expect(restore).toContain("coalesce(nullif(trim(coalesce(c ->> 'createdAt', '')), '')::timestamptz");
  });

  it('P1-23: health scan por organization_id y RLS de workspace_quotas', () => {
    expect(fnBody('admin_run_health_scan')).toContain('c.organization_id = wq.workspace_id');
    const idx = SQL.indexOf('CREATE POLICY "rls_workspace_quotas_select"');
    expect(idx).toBeGreaterThan(-1);
    expect(SQL.slice(idx, idx + 1200)).toContain('public.is_workspace_socio(workspace_id)');
    expect(SQL.slice(idx, idx + 1200)).toContain("wm.status = 'ACTIVO'");
  });
});

describe('Ronda 16 / Ola 1 — cliente TypeScript', () => {
  it('mapSupabaseCfdi serializa createdAt', () => {
    const cfdi = mapSupabaseCfdi({
      id: 'c1',
      company_id: 'co',
      uuid: 'U1',
      fecha: '2026-01-02T00:00:00Z',
      created_at: '2026-01-05T10:00:00Z',
      xml_raw: ''
    });
    expect(cfdi.createdAt).toBe('2026-01-05T10:00:00Z');
  });

  it('deleteBusinessSegment usa delete_business_segment_atomic', () => {
    const helpers = read('src/lib/supabase/supabase-segments-templates-helpers.ts');
    expect(helpers).toContain("rpc('delete_business_segment_atomic'");
    expect(read('src/lib/supabase/supabase-segments-templates.ts')).toContain("from './supabase-segment-operations'");
    expect(read('src/lib/supabase/supabase-segment-operations.ts')).toContain('deleteBusinessSegmentInCloud(id, companyId)');
  });

  it('backup Cloud y SQLite incluyen polizaPedimentos y created_at de CFDIs', () => {
    expect(read('src/lib/supabase/supabase-backup-restore.ts')).toContain("from './supabase-backup-export'");
    expect(read('src/lib/supabase/supabase-backup-export.ts')).toContain('polizaPedimentos');
    expect(read('src/lib/supabase/supabase-backup-mappers.ts')).toContain('await restoreFiscalRecords(client, companyId, bundle)');
    expect(read('src/lib/supabase/supabase-restore-documents.ts')).toContain('created_at: c.createdAt');
    expect(read('src/server/repositories/backup-restore.repo.ts')).toContain("from './backup-export'");
    expect(read('src/server/repositories/backup-export.ts')).toContain('polizaPedimentos: exportSqlitePolizaPedimentos(company.id)');
    expect(read('src/server/repositories/backup-restore-documents.ts')).toContain('c.createdAt || c.fecha');
    expect(read('src/server/repositories/backup-restore-helpers.repo.ts')).toContain('ADD COLUMN created_at TEXT');
  });

  it('branding filtra por company_id', () => {
    expect(read('src/lib/supabase/supabase-deliverables-branding.ts')).toContain(".eq('company_id', companyId)");
  });
});
