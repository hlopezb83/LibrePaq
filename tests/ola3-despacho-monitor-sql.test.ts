import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dir, '..');
const SQL = readFileSync(
  join(ROOT, 'supabase/migrations/20261130000002_ronda17_despacho_monitor_rpc.sql'),
  'utf8'
).replace(/\r\n/g, '\n');

describe('Ronda 17 / Ola 3 — RPC get_despacho_monitor_summary', () => {
  it('define la función de forma idempotente con SECURITY DEFINER, search_path y permisos estrictos', () => {
    expect(SQL).toContain('CREATE OR REPLACE FUNCTION public.get_despacho_monitor_summary(');
    expect(SQL).toContain('p_ejercicio INTEGER');
    expect(SQL).toContain('p_periodo INTEGER');
    expect(SQL).toContain('SECURITY DEFINER');
    expect(SQL).toContain('SET search_path = public');
    expect(SQL).toContain(
      'REVOKE ALL ON FUNCTION public.get_despacho_monitor_summary(INTEGER, INTEGER) FROM PUBLIC, anon;'
    );
    expect(SQL).toContain(
      'GRANT EXECUTE ON FUNCTION public.get_despacho_monitor_summary(INTEGER, INTEGER) TO authenticated, service_role;'
    );
  });

  it('filtra por has_company_role(c.id, CLIENTE_LECTURA) y expone todas las columnas requeridas', () => {
    expect(SQL).toContain("WHERE public.has_company_role(c.id, 'CLIENTE_LECTURA')");
    for (const col of [
      'company_id',
      'pending_cfdis_count',
      'month_cfdis_count',
      'last_cfdi_at',
      'efos_alerts_count',
      'pending_bank_lines_count',
      'period_locked',
      'has_saved_tax_params',
      'fiel_valid_to',
      'has_fiel'
    ]) {
      expect(SQL).toContain(col);
    }
  });

  it('agrega en SQL CFDIs pendientes, mes efectivo CDMX/fecha_pago, alertas EFOS, bancos, candado, tax_params y FIEL', () => {
    expect(SQL).toContain('FROM public.cfdi_documents cf');
    expect(SQL).toContain("cf.tipo_comprobante IN ('P', 'N')");
    expect(SQL).toContain("AT TIME ZONE 'America/Mexico_City'");
    expect(SQL).toContain("upper(coalesce(cf.validacion_efos, '')) LIKE '%PRESUNTO%'");
    expect(SQL).toContain("upper(coalesce(cf.validacion_efos, '')) LIKE '%DEFINITIVO%'");
    expect(SQL).toContain('FROM public.bank_statement_lines bsl');
    expect(SQL).toContain('bsl.matched_movement_id IS NULL');
    expect(SQL).toContain('FROM public.period_locks pl');
    expect(SQL).toContain('FROM public.tax_parameters tp');
    expect(SQL).toContain('LEFT JOIN public.fiel_credentials fc');
  });
});
