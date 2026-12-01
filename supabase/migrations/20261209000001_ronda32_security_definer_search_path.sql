-- ============================================================================
-- LIBREPAQ PRO — RONDA 32: HARDENING SECURITY DEFINER (SET search_path = '')
-- Fecha: 2026-12-09
-- Propósito:
--   Estandarizar SET search_path = '' en las 27 funciones SECURITY DEFINER
--   operativas, de RLS, triggers y membresía cuyo cuerpo ya está 100%
--   calificado (public.*, pg_catalog.*, auth.*), cerrando cualquier vector
--   de object shadowing sobre search_path = public.
-- ============================================================================

DO $$
DECLARE
  v_sig TEXT;
  v_sigs TEXT[] := ARRAY[
    'public.accept_organization_invitation(text)',
    'public.assign_company_access_atomic(text, text, text[], text)',
    'public.claim_sat_download_requests_atomic(text, integer)',
    'public.company_has_locked_period(text)',
    'public.create_organization_for_company(text, text, text, text, text)',
    'public.enforce_poliza_balanced()',
    'public.enforce_same_company_integrity()',
    'public.enforce_workspace_cfdi_quota()',
    'public.enforce_workspace_company_quota()',
    'public.ensure_company_organization_exists()',
    'public.fn_audit_log_row()',
    'public.get_company_despacho_name(text)',
    'public.get_despacho_monitor_summary(integer, integer)',
    'public.get_platform_role()',
    'public.handle_new_user_profile()',
    'public.has_company_role(text, text)',
    'public.has_platform_access()',
    'public.is_org_member(text, text)',
    'public.is_period_locked(text, integer, integer)',
    'public.is_platform_superadmin()',
    'public.is_user_suspended()',
    'public.is_workspace_socio(text)',
    'public.protect_company_ownership_cols()',
    'public.protect_user_profiles_privileged_cols()',
    'public.unmatch_bank_group_atomic(text, text)',
    'public.user_can_write_company(text, boolean)',
    'public.user_has_company_access(text, text)'
  ];
BEGIN
  FOREACH v_sig IN ARRAY v_sigs LOOP
    IF to_regprocedure(v_sig) IS NOT NULL THEN
      EXECUTE format('ALTER FUNCTION %s SET search_path = %L', v_sig, '');
    END IF;
  END LOOP;
END
$$;
