-- ============================================================================
-- LIBREPAQ PRO — ROUND 3: HARDEN delete_company_cascade (search_path = '')
-- ============================================================================
-- Endurece `public.delete_company_cascade(TEXT)` con `SET search_path = ''`,
-- calificando todos los objetos con `public.` / `pg_catalog.` y agregando
-- limpieza explícita de tablas recientes antes de eliminar `public.companies`.

CREATE OR REPLACE FUNCTION public.delete_company_cascade(company_id_param TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT (
    (SELECT auth.role()) = 'service_role'
    OR public.is_platform_superadmin()
    OR public.has_company_role(company_id_param, 'SOCIO')
  ) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Solo el propietario, Socio del despacho o SuperAdmin puede eliminar esta empresa';
  END IF;

  PERFORM pg_catalog.set_config('librepaq.bypass_period_lock', 'true', true);

  IF pg_catalog.to_regclass('public.poliza_cfdis') IS NOT NULL THEN
    DELETE FROM public.poliza_cfdis WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.payroll_period_settings') IS NOT NULL THEN
    DELETE FROM public.payroll_period_settings WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.poliza_pedimentos') IS NOT NULL THEN
    DELETE FROM public.poliza_pedimentos
    WHERE poliza_id IN (SELECT id FROM public.polizas WHERE company_id = company_id_param);
  END IF;

  IF pg_catalog.to_regclass('public.bank_statement_matches') IS NOT NULL THEN
    DELETE FROM public.bank_statement_matches WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.bank_reconciliation_closures') IS NOT NULL THEN
    DELETE FROM public.bank_reconciliation_closures WHERE company_id = company_id_param;
  END IF;

  DELETE FROM public.poliza_movements
  WHERE poliza_id IN (
    SELECT id FROM public.polizas WHERE company_id = company_id_param
  );

  DELETE FROM public.polizas WHERE company_id = company_id_param;

  IF pg_catalog.to_regclass('public.poliza_templates') IS NOT NULL THEN
    DELETE FROM public.poliza_templates WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.business_segments') IS NOT NULL THEN
    DELETE FROM public.business_segments WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.cfdi_documents') IS NOT NULL THEN
    DELETE FROM public.cfdi_documents WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.cfdis') IS NOT NULL THEN
    EXECUTE 'DELETE FROM public.cfdis WHERE company_id = $1' USING company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.bank_statement_lines') IS NOT NULL THEN
    DELETE FROM public.bank_statement_lines WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.fixed_asset_depreciation_entries') IS NOT NULL THEN
    DELETE FROM public.fixed_asset_depreciation_entries WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.fixed_assets') IS NOT NULL THEN
    DELETE FROM public.fixed_assets WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.third_parties') IS NOT NULL THEN
    DELETE FROM public.third_parties WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.accounting_rules') IS NOT NULL THEN
    DELETE FROM public.accounting_rules WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.fiscal_loss_carryforwards') IS NOT NULL THEN
    DELETE FROM public.fiscal_loss_carryforwards WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.annual_tax_snapshots') IS NOT NULL THEN
    DELETE FROM public.annual_tax_snapshots WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.inventory_periods') IS NOT NULL THEN
    DELETE FROM public.inventory_periods WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.custom_inpc_entries') IS NOT NULL THEN
    DELETE FROM public.custom_inpc_entries WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.despacho_deliverable_branding') IS NOT NULL THEN
    DELETE FROM public.despacho_deliverable_branding WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.company_audit_logs') IS NOT NULL THEN
    DELETE FROM public.company_audit_logs WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.period_locks') IS NOT NULL THEN
    DELETE FROM public.period_locks WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.tax_parameters_history') IS NOT NULL THEN
    DELETE FROM public.tax_parameters_history WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.tax_parameters') IS NOT NULL THEN
    DELETE FROM public.tax_parameters WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.fiel_credentials') IS NOT NULL THEN
    DELETE FROM public.fiel_credentials WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.sat_download_requests') IS NOT NULL THEN
    DELETE FROM public.sat_download_requests WHERE company_id = company_id_param;
  END IF;

  DELETE FROM public.accounts WHERE company_id = company_id_param;
  DELETE FROM public.companies WHERE id = company_id_param;

  IF pg_catalog.to_regclass('public.platform_alerts') IS NOT NULL THEN
    UPDATE public.platform_alerts
    SET status = 'resolved',
        resolved_at = pg_catalog.now(),
        resolved_by = 'system_company_deleted'
    WHERE target_type = 'company'
      AND target_id = company_id_param
      AND status IN ('open', 'acknowledged');
  END IF;

  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.delete_company_cascade(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_company_cascade(TEXT) TO authenticated, service_role;
