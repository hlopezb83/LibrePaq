-- ============================================================================
-- LIBREPAQ PRO — DECLARATIVE SCHEMA: 20_rls_and_rbac_helpers.sql
-- Funciones helper RBAC, triggers de seguridad/cuotas y políticas RLS activas.
-- ============================================================================

-- Source: 20261123000004_superadmin_audit_wave2_fixes.sql + 20261209000001_ronda32_security_definer_search_path.sql
CREATE OR REPLACE FUNCTION public.get_platform_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN lower(coalesce((SELECT auth.jwt()) ->> 'email', '')) = 'hlopezb@gmail.com'
      THEN 'SUPERADMIN'
    ELSE coalesce(
      (
        SELECT CASE
          WHEN upper(coalesce(status, 'ACTIVO')) = 'SUSPENDIDO' THEN 'NONE'
          WHEN platform_role IN ('SUPERADMIN', 'SUPPORT_READONLY', 'BILLING_OPS') THEN platform_role
          WHEN coalesce(is_superadmin, false) = true THEN 'SUPERADMIN'
          ELSE 'NONE'
        END
        FROM public.user_profiles
        WHERE id = (SELECT auth.uid())::text
        LIMIT 1
      ),
      'NONE'
    )
  END;
$$;

REVOKE ALL ON FUNCTION public.get_platform_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_platform_role() TO authenticated, service_role;

-- Source: 20261123000002_superadmin_enterprise_phase5.sql + 20261209000001_ronda32_security_definer_search_path.sql
CREATE OR REPLACE FUNCTION public.has_platform_access()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.get_platform_role() IN ('SUPERADMIN', 'SUPPORT_READONLY', 'BILLING_OPS');
$$;

-- Source: 20261123000002_superadmin_enterprise_phase5.sql + 20261209000001_ronda32_security_definer_search_path.sql
CREATE OR REPLACE FUNCTION public.is_platform_superadmin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.get_platform_role() = 'SUPERADMIN';
$$;

-- Source: 20261126000001_ronda7_security_rls_and_fiscal_integrity.sql + 20261209000001_ronda32_security_definer_search_path.sql
CREATE OR REPLACE FUNCTION public.is_user_suspended()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_profiles up
    WHERE up.id = (SELECT auth.uid())::text
      AND upper(coalesce(up.status, 'ACTIVO')) = 'SUSPENDIDO'
  );
$$;

REVOKE ALL ON FUNCTION public.is_user_suspended() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_user_suspended() TO authenticated, service_role;

-- Source: 20261130000001_ronda16_security_period_locks_and_backup.sql + 20261209000001_ronda32_security_definer_search_path.sql
CREATE OR REPLACE FUNCTION public.is_workspace_socio(p_workspace_id TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid TEXT := (SELECT auth.uid())::text;
  v_email TEXT := lower(coalesce((SELECT auth.jwt()) ->> 'email', ''));
  v_status TEXT;
BEGIN
  IF v_uid IS NULL OR p_workspace_id IS NULL OR trim(p_workspace_id) = '' THEN
    RETURN FALSE;
  END IF;

  SELECT upper(coalesce(status, 'ACTIVO')) INTO v_status
  FROM public.user_profiles
  WHERE id = v_uid
  LIMIT 1;

  IF v_status = 'SUSPENDIDO' THEN
    RETURN FALSE;
  END IF;

  IF public.get_platform_role() = 'SUPPORT_READONLY' THEN
    RETURN FALSE;
  END IF;

  IF public.get_platform_role() = 'SUPERADMIN' THEN
    RETURN TRUE;
  END IF;

  IF p_workspace_id = v_uid OR p_workspace_id = ('ws_' || left(v_uid, 8)) THEN
    RETURN TRUE;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.workspace_members wm
    WHERE wm.workspace_id = p_workspace_id
      AND wm.status = 'ACTIVO'
      AND wm.role = 'SOCIO'
      AND wm.access_scope = 'ALL_COMPANIES'
      AND (
        wm.user_id = v_uid
        OR (wm.user_id IS NULL AND v_email <> '' AND lower(wm.email) = v_email)
      )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.is_workspace_socio(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_workspace_socio(TEXT) TO authenticated, service_role;

-- Source: 20261130000001_ronda16_security_period_locks_and_backup.sql + 20261209000001_ronda32_security_definer_search_path.sql
CREATE OR REPLACE FUNCTION public.has_company_role(
  p_company_id TEXT,
  p_min_role TEXT DEFAULT 'CLIENTE_LECTURA'
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid TEXT := (SELECT auth.uid())::text;
  v_email TEXT := lower(coalesce((SELECT auth.jwt()) ->> 'email', ''));
  v_platform_role TEXT;
  v_company_owner_id TEXT;
  v_company_org_id TEXT;
  v_min_rank INT;
  v_eff_role TEXT;
  v_eff_rank INT;
BEGIN
  IF v_uid IS NULL OR p_company_id IS NULL OR trim(p_company_id) = '' THEN
    RETURN FALSE;
  END IF;

  IF public.is_user_suspended() THEN
    RETURN FALSE;
  END IF;

  v_min_rank := CASE upper(coalesce(p_min_role, 'CLIENTE_LECTURA'))
    WHEN 'SOCIO' THEN 4
    WHEN 'CONTADOR' THEN 3
    WHEN 'AUXILIAR' THEN 2
    ELSE 1
  END;

  v_platform_role := public.get_platform_role();
  IF v_platform_role = 'SUPERADMIN' THEN
    RETURN TRUE;
  END IF;
  IF v_platform_role = 'SUPPORT_READONLY' THEN
    RETURN (v_min_rank <= 1);
  END IF;

  SELECT c.user_id, c.organization_id
  INTO v_company_owner_id, v_company_org_id
  FROM public.companies c
  WHERE c.id = p_company_id
  LIMIT 1;

  IF v_company_owner_id IS NULL AND v_company_org_id IS NULL THEN
    RETURN FALSE;
  END IF;

  IF v_company_owner_id = v_uid THEN
    RETURN TRUE;
  END IF;

  -- 3a. Dueño / Socio sin restricciones de la organización en companies.organization_id
  IF v_company_org_id IS NOT NULL AND (
    v_company_org_id = v_uid
    OR v_company_org_id = ('ws_' || left(v_uid, 8))
    OR public.is_workspace_socio(v_company_org_id)
  ) THEN
    RETURN TRUE;
  END IF;

  -- 3b. Membresía explícita por empresa en company_member_access
  SELECT (CASE WHEN wm.role = 'CLIENTE_LECTURA' THEN 'CLIENTE_LECTURA' ELSE coalesce(cma.role_override, wm.role) END) INTO v_eff_role
  FROM public.company_member_access cma
  JOIN public.workspace_members wm ON wm.id = cma.member_id
  WHERE cma.company_id = p_company_id
    AND wm.workspace_id = v_company_org_id
    AND wm.status = 'ACTIVO'
    AND (
      wm.user_id = v_uid
      OR (wm.user_id IS NULL AND v_email <> '' AND lower(wm.email) = v_email)
    )
  ORDER BY CASE (CASE WHEN wm.role = 'CLIENTE_LECTURA' THEN 'CLIENTE_LECTURA' ELSE coalesce(cma.role_override, wm.role) END)
    WHEN 'SOCIO' THEN 4
    WHEN 'CONTADOR' THEN 3
    WHEN 'AUXILIAR' THEN 2
    ELSE 1
  END DESC
  LIMIT 1;

  -- 3c. Membresía general de despacho sin restricciones:
  --     Solo aplica cuando wm.access_scope = 'ALL_COMPANIES' AND wm.role <> 'CLIENTE_LECTURA'.
  IF v_eff_role IS NULL AND v_company_org_id IS NOT NULL THEN
    SELECT wm.role INTO v_eff_role
    FROM public.workspace_members wm
    WHERE wm.status = 'ACTIVO'
      AND wm.workspace_id = v_company_org_id
      AND wm.access_scope = 'ALL_COMPANIES'
      AND wm.role <> 'CLIENTE_LECTURA'
      AND (
        wm.user_id = v_uid
        OR (wm.user_id IS NULL AND v_email <> '' AND lower(wm.email) = v_email)
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.company_member_access cma_any
        WHERE cma_any.member_id = wm.id
      )
    ORDER BY CASE wm.role
      WHEN 'SOCIO' THEN 4
      WHEN 'CONTADOR' THEN 3
      WHEN 'AUXILIAR' THEN 2
      ELSE 1
    END DESC
    LIMIT 1;
  END IF;

  IF v_eff_role IS NULL THEN
    RETURN FALSE;
  END IF;

  v_eff_rank := CASE v_eff_role
    WHEN 'SOCIO' THEN 4
    WHEN 'CONTADOR' THEN 3
    WHEN 'AUXILIAR' THEN 2
    ELSE 1
  END;

  RETURN v_eff_rank >= v_min_rank;
END;
$$;

REVOKE ALL ON FUNCTION public.has_company_role(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_company_role(TEXT, TEXT) TO authenticated, service_role;

-- Source: 20261204000001_ronda24_integrity_and_rls_hardening.sql
CREATE OR REPLACE FUNCTION public.has_only_readonly_memberships()
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid TEXT := (SELECT auth.uid())::text;
  v_email TEXT := lower(coalesce((SELECT auth.jwt()) ->> 'email', ''));
  v_has_any BOOLEAN := FALSE;
  v_has_non_readonly BOOLEAN := FALSE;
BEGIN
  IF v_uid IS NULL THEN
    RETURN FALSE;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.workspace_members wm
    WHERE wm.status = 'ACTIVO'
      AND (
        wm.user_id = v_uid
        OR (wm.user_id IS NULL AND v_email <> '' AND lower(wm.email) = v_email)
      )
  ) INTO v_has_any;

  IF NOT v_has_any THEN
    RETURN FALSE;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.workspace_members wm
    WHERE wm.status = 'ACTIVO'
      AND wm.role <> 'CLIENTE_LECTURA'
      AND (
        wm.user_id = v_uid
        OR (wm.user_id IS NULL AND v_email <> '' AND lower(wm.email) = v_email)
      )
  ) INTO v_has_non_readonly;

  RETURN NOT v_has_non_readonly;
END;
$$;

REVOKE ALL ON FUNCTION public.has_only_readonly_memberships() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_only_readonly_memberships() TO authenticated, service_role;

-- Source: 20261130000001_ronda16_security_period_locks_and_backup.sql + 20261209000001_ronda32_security_definer_search_path.sql
CREATE OR REPLACE FUNCTION public.get_company_despacho_name(p_company_id TEXT)
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role TEXT := coalesce((SELECT auth.role()), '');
  v_default_firm CONSTANT TEXT := 'Despacho Contable y Fiscal Integral S.C.';
  v_org_id TEXT;
  v_comp_firm TEXT;
  v_org_firm TEXT;
  v_org_name TEXT;
BEGIN
  IF p_company_id IS NULL OR trim(p_company_id) = '' THEN
    RETURN NULL;
  END IF;

  IF v_role <> 'service_role' AND NOT public.has_company_role(p_company_id, 'CLIENTE_LECTURA') THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Sin acceso a la empresa solicitada.';
  END IF;

  SELECT c.organization_id
  INTO v_org_id
  FROM public.companies c
  WHERE c.id = p_company_id
  LIMIT 1;

  SELECT nullif(trim(b.firm_name), '')
  INTO v_comp_firm
  FROM public.despacho_deliverable_branding b
  WHERE b.scope_key = 'comp_' || p_company_id
    AND b.company_id = p_company_id
  LIMIT 1;

  IF v_comp_firm IS NOT NULL AND v_comp_firm <> v_default_firm THEN
    RETURN v_comp_firm;
  END IF;

  IF v_org_id IS NOT NULL THEN
    SELECT nullif(trim(b.firm_name), '')
    INTO v_org_firm
    FROM public.despacho_deliverable_branding b
    WHERE b.scope_key = 'org_' || v_org_id
      AND b.organization_id = v_org_id
      AND b.company_id IS NULL
    LIMIT 1;

    IF v_org_firm IS NOT NULL AND v_org_firm <> v_default_firm THEN
      RETURN v_org_firm;
    END IF;

    SELECT nullif(trim(o.name), '')
    INTO v_org_name
    FROM public.organizations o
    WHERE o.id = v_org_id
    LIMIT 1;

    IF v_org_name IS NOT NULL THEN
      RETURN v_org_name;
    END IF;
  END IF;

  RETURN coalesce(v_comp_firm, v_org_firm);
END;
$$;

REVOKE ALL ON FUNCTION public.get_company_despacho_name(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_company_despacho_name(TEXT) TO authenticated, service_role;

-- Source: 20261124000006_ronda3_security_rbac_hardening.sql + 20261209000001_ronda32_security_definer_search_path.sql
CREATE OR REPLACE FUNCTION public.protect_user_profiles_privileged_cols()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role TEXT := coalesce((SELECT auth.role()), '');
BEGIN
  IF v_role = 'service_role' OR public.is_platform_superadmin() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.is_superadmin := FALSE;
    NEW.platform_role := 'NONE';
    NEW.status := 'ACTIVO';

    IF NEW.workspace_id IS NOT NULL
       AND NEW.workspace_id IS DISTINCT FROM ('ws_' || left(NEW.id, 8))
       AND NEW.workspace_id IS DISTINCT FROM NEW.id THEN
      NEW.workspace_id := 'ws_' || left(NEW.id, 8);
    END IF;

    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.is_superadmin IS TRUE AND OLD.is_superadmin IS DISTINCT FROM TRUE THEN
      RAISE EXCEPTION 'UNAUTHORIZED: Privileged user_profiles columns cannot be modified by client';
    END IF;

    IF NEW.platform_role IS DISTINCT FROM OLD.platform_role
       AND coalesce(NEW.platform_role, 'NONE') <> 'NONE' THEN
      RAISE EXCEPTION 'UNAUTHORIZED: Privileged user_profiles columns cannot be modified by client';
    END IF;

    NEW.is_superadmin := OLD.is_superadmin;
    NEW.platform_role := OLD.platform_role;
    NEW.status := OLD.status;
    NEW.email := OLD.email;

    -- Permitir únicamente asignación inicial de workspace_id al propio workspace del usuario
    IF OLD.workspace_id IS NULL
       AND NEW.workspace_id IN (OLD.id, 'ws_' || left(OLD.id, 8)) THEN
      NEW.workspace_id := NEW.workspace_id;
    ELSE
      NEW.workspace_id := OLD.workspace_id;
    END IF;

    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.protect_user_profiles_privileged_cols() FROM PUBLIC, anon;

-- Source: 20261127000001_ronda9_security_rbac_and_backup_hardening.sql + 20261209000001_ronda32_security_definer_search_path.sql
CREATE OR REPLACE FUNCTION public.protect_company_ownership_cols()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role TEXT := coalesce((SELECT auth.role()), '');
  v_uid TEXT := (SELECT auth.uid())::text;
BEGIN
  IF v_role = 'service_role' THEN
    RETURN NEW;
  END IF;

  IF NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN
    IF v_uid IS NULL OR OLD.user_id IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'UNAUTHORIZED: Only the existing owner can modify company user_id or organization_id';
    END IF;

    IF NEW.organization_id IS DISTINCT FROM OLD.organization_id AND NEW.organization_id IS NOT NULL THEN
      IF NOT (
        NEW.organization_id = v_uid
        OR NEW.organization_id = ('ws_' || left(v_uid, 8))
        OR public.is_workspace_socio(NEW.organization_id)
        OR EXISTS (
          SELECT 1 FROM public.organizations o
          WHERE o.id = NEW.organization_id
            AND o.owner_user_id = v_uid
        )
      ) THEN
        RAISE EXCEPTION 'UNAUTHORIZED: Target organization_id does not belong to caller';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.protect_company_ownership_cols() FROM PUBLIC, anon;

-- Source: 20261126000002_auto_provision_workspace_organizations.sql + 20261209000001_ronda32_security_definer_search_path.sql
CREATE OR REPLACE FUNCTION public.ensure_company_organization_exists()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org_name TEXT;
BEGIN
  IF NEW.organization_id IS NULL OR trim(NEW.organization_id) = '' THEN
    RETURN NEW;
  END IF;

  IF EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = NEW.organization_id) THEN
    RETURN NEW;
  END IF;

  IF NEW.user_id IS NOT NULL AND NEW.user_id <> 'demo' AND (
    NEW.organization_id = NEW.user_id
    OR NEW.organization_id = ('ws_' || left(NEW.user_id, 8))
    OR EXISTS (
      SELECT 1
      FROM public.user_profiles up
      WHERE up.id = NEW.user_id
        AND up.workspace_id = NEW.organization_id
    )
    OR EXISTS (
      SELECT 1
      FROM public.workspace_members wm
      WHERE wm.workspace_id = NEW.organization_id
        AND wm.status = 'ACTIVO'
        AND wm.role IN ('SOCIO', 'CONTADOR')
        AND wm.user_id = NEW.user_id
    )
  ) THEN
    SELECT COALESCE(
      NULLIF(trim(up.workspace_name), ''),
      'Despacho ' || COALESCE(NULLIF(trim(up.full_name), ''), NULLIF(split_part(coalesce(up.email, ''), '@', 1), ''), 'Contable')
    )
    INTO v_org_name
    FROM public.user_profiles up
    WHERE up.id = NEW.user_id
    LIMIT 1;

    INSERT INTO public.organizations (id, name, owner_user_id)
    VALUES (
      NEW.organization_id,
      COALESCE(v_org_name, 'Despacho Contable'),
      NEW.user_id
    )
    ON CONFLICT (id) DO NOTHING;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.ensure_company_organization_exists() FROM PUBLIC, anon;

-- Source: 20261127000001_ronda9_security_rbac_and_backup_hardening.sql + 20261209000001_ronda32_security_definer_search_path.sql
CREATE OR REPLACE FUNCTION public.enforce_workspace_company_quota()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role TEXT := coalesce((SELECT auth.role()), '');
  v_ws_id TEXT;
  v_max_companies INT;
  v_current_count INT;
BEGIN
  IF v_role = 'service_role'
     OR public.is_platform_superadmin()
     OR coalesce(current_setting('librepaq.bypass_quotas', true), '') = 'true' THEN
    RETURN NEW;
  END IF;

  IF NEW.id IS NOT NULL AND EXISTS (SELECT 1 FROM public.companies c WHERE c.id = NEW.id) THEN
    RETURN NEW;
  END IF;

  IF upper(coalesce(NEW.rfc, '')) = 'CEJ2106158A0'
     OR upper(coalesce(NEW.name, '')) LIKE '[DEMO]%'
     OR coalesce(NEW.user_id, '') = 'demo' THEN
    RETURN NEW;
  END IF;

  v_ws_id := COALESCE(
    NULLIF(trim(NEW.organization_id), ''),
    CASE
      WHEN NEW.user_id IS NOT NULL AND NEW.user_id <> 'demo' THEN 'ws_' || left(NEW.user_id, 8)
      ELSE NULL
    END
  );

  IF v_ws_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT wq.max_companies
  INTO v_max_companies
  FROM public.workspace_quotas wq
  WHERE wq.workspace_id = v_ws_id
     OR (NEW.user_id IS NOT NULL AND wq.user_id = NEW.user_id)
  ORDER BY (wq.workspace_id = v_ws_id) DESC
  LIMIT 1;

  IF NOT FOUND OR v_max_companies IS NULL OR v_max_companies < 0 THEN
    RETURN NEW;
  END IF;

  SELECT count(*)::int
  INTO v_current_count
  FROM public.companies c
  WHERE upper(coalesce(c.rfc, '')) <> 'CEJ2106158A0'
    AND upper(coalesce(c.name, '')) NOT LIKE '[DEMO]%'
    AND (
      c.organization_id = v_ws_id
      OR (c.organization_id IS NULL AND NEW.user_id IS NOT NULL AND c.user_id = NEW.user_id)
    );

  IF v_current_count >= v_max_companies THEN
    RAISE EXCEPTION 'QUOTA_EXCEEDED: El workspace % alcanzó su límite máximo de % empresas.', v_ws_id, v_max_companies;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_workspace_company_quota() FROM PUBLIC, anon;

-- Source: 20261127000001_ronda9_security_rbac_and_backup_hardening.sql + 20261209000001_ronda32_security_definer_search_path.sql
CREATE OR REPLACE FUNCTION public.enforce_workspace_cfdi_quota()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role TEXT := coalesce((SELECT auth.role()), '');
  v_org_id TEXT;
  v_owner_id TEXT;
  v_ws_id TEXT;
  v_max_cfdis INT;
  v_month_count INT;
  v_month_start TIMESTAMPTZ := date_trunc('month', now());
  v_month_end TIMESTAMPTZ := date_trunc('month', now()) + interval '1 month';
BEGIN
  IF v_role = 'service_role'
     OR public.is_platform_superadmin()
     OR coalesce(current_setting('librepaq.bypass_quotas', true), '') = 'true' THEN
    RETURN NEW;
  END IF;

  IF NEW.company_id IS NOT NULL AND NEW.uuid IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.cfdi_documents d
    WHERE d.company_id = NEW.company_id AND d.uuid = NEW.uuid
  ) THEN
    RETURN NEW;
  END IF;

  SELECT c.organization_id, c.user_id
  INTO v_org_id, v_owner_id
  FROM public.companies c
  WHERE c.id = NEW.company_id
  LIMIT 1;

  v_ws_id := COALESCE(
    NULLIF(trim(v_org_id), ''),
    CASE
      WHEN v_owner_id IS NOT NULL AND v_owner_id <> 'demo' THEN 'ws_' || left(v_owner_id, 8)
      ELSE NULL
    END
  );

  IF v_ws_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT wq.max_cfdis_per_month
  INTO v_max_cfdis
  FROM public.workspace_quotas wq
  WHERE wq.workspace_id = v_ws_id
     OR (v_owner_id IS NOT NULL AND wq.user_id = v_owner_id)
  ORDER BY (wq.workspace_id = v_ws_id) DESC
  LIMIT 1;

  IF NOT FOUND OR v_max_cfdis IS NULL OR v_max_cfdis < 0 THEN
    RETURN NEW;
  END IF;

  SELECT count(*)::int
  INTO v_month_count
  FROM public.cfdi_documents d
  JOIN public.companies c ON c.id = d.company_id
  WHERE coalesce(d.created_at, d.fecha) >= v_month_start
    AND coalesce(d.created_at, d.fecha) < v_month_end
    AND (
      c.organization_id = v_ws_id
      OR (c.organization_id IS NULL AND v_owner_id IS NOT NULL AND c.user_id = v_owner_id)
    );

  IF v_month_count >= v_max_cfdis THEN
    RAISE EXCEPTION 'QUOTA_EXCEEDED: El workspace % alcanzó su límite mensual de % CFDIs.', v_ws_id, v_max_cfdis;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_workspace_cfdi_quota() FROM PUBLIC, anon;

-- Source: 20261127000001_ronda9_security_rbac_and_backup_hardening.sql + 20261209000001_ronda32_security_definer_search_path.sql
CREATE OR REPLACE FUNCTION public.handle_new_user_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
  v_full_name TEXT := COALESCE(
    NEW.raw_user_meta_data->>'full_name',
    NEW.raw_user_meta_data->>'name',
    split_part(coalesce(NEW.email, ''), '@', 1)
  );
  v_default_ws_id TEXT := 'ws_' || left(NEW.id::text, 8);
  v_ws_id TEXT := CASE
    WHEN v_jwt_role = 'service_role'
      THEN COALESCE(NULLIF(trim(NEW.raw_user_meta_data->>'workspace_id'), ''), v_default_ws_id)
    ELSE v_default_ws_id
  END;
  v_ws_name TEXT := COALESCE(
    NULLIF(trim(NEW.raw_user_meta_data->>'workspace_name'), ''),
    'Despacho ' || COALESCE(NULLIF(trim(v_full_name), ''), 'Contable')
  );
BEGIN
  INSERT INTO public.user_profiles (
    id, email, full_name, provider, is_superadmin, workspace_id, created_at, last_sign_in_at
  )
  VALUES (
    NEW.id::text,
    NEW.email,
    v_full_name,
    COALESCE(NEW.raw_app_meta_data->>'provider', 'email'),
    (NEW.email = 'hlopezb@gmail.com'),
    v_ws_id,
    NEW.created_at,
    NEW.last_sign_in_at
  )
  ON CONFLICT (id) DO UPDATE SET
    last_sign_in_at = EXCLUDED.last_sign_in_at,
    workspace_id = COALESCE(NULLIF(trim(public.user_profiles.workspace_id), ''), EXCLUDED.workspace_id);

  INSERT INTO public.organizations (id, name, owner_user_id)
  VALUES (v_ws_id, v_ws_name, NEW.id::text)
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$function$;

-- Source: 20261130000001_ronda16_security_period_locks_and_backup.sql + 20261209000001_ronda32_security_definer_search_path.sql
CREATE OR REPLACE FUNCTION public.assign_company_access_atomic(
  p_workspace_id TEXT,
  p_member_id TEXT,
  p_company_ids TEXT[],
  p_role_override TEXT DEFAULT NULL
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member RECORD;
  v_role_override TEXT := nullif(upper(trim(coalesce(p_role_override, ''))), '');
  v_ids TEXT[];
  v_invalid INTEGER;
  v_inserted INTEGER := 0;
BEGIN
  IF coalesce((SELECT auth.role()), '') <> 'service_role' THEN
    RAISE EXCEPTION 'FORBIDDEN: assign_company_access_atomic solo puede ejecutarse con service_role.';
  END IF;

  IF p_workspace_id IS NULL OR trim(p_workspace_id) = '' OR p_member_id IS NULL OR trim(p_member_id) = '' THEN
    RAISE EXCEPTION 'INVALID_ARGUMENTS: workspace_id y member_id son obligatorios.';
  END IF;

  IF v_role_override IS NOT NULL AND v_role_override NOT IN ('SOCIO', 'CONTADOR', 'AUXILIAR', 'CLIENTE_LECTURA') THEN
    RAISE EXCEPTION 'INVALID_ROLE_OVERRIDE: Rol no v\u00E1lido (%).', v_role_override;
  END IF;

  SELECT wm.id, wm.workspace_id, wm.user_id, wm.role, wm.status
  INTO v_member
  FROM public.workspace_members wm
  WHERE wm.id = p_member_id AND wm.workspace_id = p_workspace_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MEMBER_NOT_FOUND: El miembro no pertenece al workspace indicado.';
  END IF;

  IF v_member.role = 'CLIENTE_LECTURA' THEN
    v_role_override := NULL;
  END IF;

  SELECT coalesce(array_agg(DISTINCT trim(x)) FILTER (WHERE nullif(trim(x), '') IS NOT NULL), ARRAY[]::TEXT[])
  INTO v_ids
  FROM unnest(coalesce(p_company_ids, ARRAY[]::TEXT[])) AS x;

  SELECT count(*) INTO v_invalid
  FROM unnest(v_ids) AS cid
  WHERE NOT EXISTS (
    SELECT 1 FROM public.companies c
    WHERE c.id = cid AND c.organization_id = p_workspace_id
  );
  IF v_invalid > 0 THEN
    RAISE EXCEPTION 'COMPANY_WORKSPACE_MISMATCH: % empresa(s) no pertenecen al workspace indicado.', v_invalid;
  END IF;

  DELETE FROM public.company_member_access WHERE member_id = p_member_id;

  IF array_length(v_ids, 1) IS NOT NULL THEN
    INSERT INTO public.company_member_access (id, company_id, member_id, user_id, role_override, created_at)
    SELECT
      'cma_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12),
      cid,
      p_member_id,
      v_member.user_id,
      v_role_override,
      now()
    FROM unnest(v_ids) AS cid;
    GET DIAGNOSTICS v_inserted = ROW_COUNT;
  END IF;

  RETURN v_inserted;
END;
$$;

REVOKE ALL ON FUNCTION public.assign_company_access_atomic(TEXT, TEXT, TEXT[], TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assign_company_access_atomic(TEXT, TEXT, TEXT[], TEXT) TO service_role;

-- Triggers RBAC, protección de columnas y cuotas
-- Source: 20261124000006_ronda3_security_rbac_hardening.sql
CREATE TRIGGER trg_protect_user_profiles_privileged_cols
  BEFORE INSERT OR UPDATE ON public.user_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_user_profiles_privileged_cols();

-- Source: 20261130000001_ronda16_security_period_locks_and_backup.sql
CREATE TRIGGER trg_protect_company_ownership_cols
  BEFORE UPDATE ON public.companies
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_company_ownership_cols();

-- Source: 20261126000002_auto_provision_workspace_organizations.sql
CREATE TRIGGER trg_ensure_company_organization_exists
  BEFORE INSERT OR UPDATE OF organization_id ON public.companies
  FOR EACH ROW EXECUTE FUNCTION public.ensure_company_organization_exists();

-- Source: 20261127000001_ronda9_security_rbac_and_backup_hardening.sql
CREATE TRIGGER trg_enforce_workspace_company_quota
  BEFORE INSERT ON public.companies
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_workspace_company_quota();

CREATE TRIGGER trg_enforce_workspace_cfdi_quota
  BEFORE INSERT ON public.cfdi_documents
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_workspace_cfdi_quota();

-- ============================================================================
-- Políticas RLS activas y privilegios por tabla
-- ============================================================================

-- Table: public.user_profiles
ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.user_profiles FROM anon;
GRANT SELECT, INSERT, UPDATE ON TABLE public.user_profiles TO authenticated;
REVOKE UPDATE (is_superadmin, platform_role, status, email) ON public.user_profiles FROM authenticated;
GRANT ALL ON TABLE public.user_profiles TO service_role;
-- Source: 20261030000001_user_profiles_ads_attribution.sql
CREATE POLICY "Propio usuario actualiza su perfil y atribucion"
  ON public.user_profiles FOR UPDATE
TO authenticated
USING (id = auth.uid()::text)
WITH CHECK (id = auth.uid()::text);
-- Source: 20261106000001_ronda6_security_and_rls.sql
CREATE POLICY "rls_user_profiles_insert"
  ON public.user_profiles FOR INSERT
    TO authenticated
    WITH CHECK (
      id = auth.uid()::text
      OR (auth.jwt() -> 'app_metadata' ->> 'role') = 'superadmin'
      OR lower(auth.jwt() ->> 'email') = 'hlopezb@gmail.com'
    );
-- Source: 20261201000001_ronda18_security_integrity_and_rpcs.sql
CREATE POLICY "rls_user_profiles_platform_support_select"
  ON public.user_profiles FOR SELECT TO authenticated
  USING ((SELECT public.get_platform_role()) IN ('SUPERADMIN', 'SUPPORT_READONLY'));
-- Source: 20261123000001_superadmin_platform_ops.sql
CREATE POLICY "rls_user_profiles_superadmin_update"
  ON public.user_profiles FOR UPDATE
    TO authenticated
    USING ((SELECT public.is_platform_superadmin()))
    WITH CHECK ((SELECT public.is_platform_superadmin()));
-- Source: 20261106000001_ronda6_security_and_rls.sql
CREATE POLICY "rls_user_profiles_update"
  ON public.user_profiles FOR UPDATE
    TO authenticated
    USING (
      id = auth.uid()::text
      OR (auth.jwt() -> 'app_metadata' ->> 'role') = 'superadmin'
      OR lower(auth.jwt() ->> 'email') = 'hlopezb@gmail.com'
    )
    WITH CHECK (
      id = auth.uid()::text
      OR (auth.jwt() -> 'app_metadata' ->> 'role') = 'superadmin'
      OR lower(auth.jwt() ->> 'email') = 'hlopezb@gmail.com'
    );
-- Source: 20261223000001_ola1_rpc_security_and_schema_baseline.sql
CREATE POLICY "SuperAdmin y propio usuario leen user_profiles"
  ON public.user_profiles FOR SELECT TO authenticated
      USING (
        id = (SELECT auth.uid())::text
        OR public.has_platform_access()
      );

-- Table: public.organizations
ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.organizations FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.organizations TO authenticated;
GRANT ALL ON TABLE public.organizations TO service_role;
-- Source: 20261223000001_ola1_rpc_security_and_schema_baseline.sql
CREATE POLICY "rls_organizations_delete"
  ON public.organizations AS PERMISSIVE FOR DELETE TO authenticated
      USING (
        NOT public.is_user_suspended()
        AND (
          owner_user_id = (SELECT auth.uid())::text
          OR public.is_platform_superadmin()
        )
      );
-- Source: 20261223000001_ola1_rpc_security_and_schema_baseline.sql
CREATE POLICY "rls_organizations_insert"
  ON public.organizations AS PERMISSIVE FOR INSERT TO authenticated
      WITH CHECK (
        NOT public.is_user_suspended()
        AND (
          owner_user_id = (SELECT auth.uid())::text
          OR public.is_platform_superadmin()
        )
      );
-- Source: 20261223000001_ola1_rpc_security_and_schema_baseline.sql
CREATE POLICY "rls_organizations_not_suspended"
  ON public.organizations AS RESTRICTIVE FOR ALL TO authenticated
      USING (NOT public.is_user_suspended())
      WITH CHECK (NOT public.is_user_suspended());
-- Source: 20261223000001_ola1_rpc_security_and_schema_baseline.sql
CREATE POLICY "rls_organizations_select"
  ON public.organizations AS PERMISSIVE FOR SELECT TO authenticated
      USING (
        owner_user_id = (SELECT auth.uid())::text
        OR public.is_workspace_socio(id)
        OR public.has_platform_access()
        OR EXISTS (
          SELECT 1
          FROM public.workspace_members wm
          WHERE wm.workspace_id = id
            AND wm.status = 'ACTIVO'
            AND (
              wm.user_id = (SELECT auth.uid())::text
              OR (
                wm.user_id IS NULL
                AND lower(coalesce((SELECT auth.jwt()) ->> 'email', '')) <> ''
                AND lower(wm.email) = lower(coalesce((SELECT auth.jwt()) ->> 'email', ''))
              )
            )
        )
      );
-- Source: 20261223000001_ola1_rpc_security_and_schema_baseline.sql
CREATE POLICY "rls_organizations_update"
  ON public.organizations AS PERMISSIVE FOR UPDATE TO authenticated
      USING (
        NOT public.is_user_suspended()
        AND (
          owner_user_id = (SELECT auth.uid())::text
          OR public.is_platform_superadmin()
        )
      )
      WITH CHECK (
        NOT public.is_user_suspended()
        AND (
          owner_user_id = (SELECT auth.uid())::text
          OR public.is_platform_superadmin()
        )
      );

-- Table: public.workspace_members
ALTER TABLE public.workspace_members ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.workspace_members FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.workspace_members TO authenticated;
GRANT ALL ON TABLE public.workspace_members TO service_role;
-- Source: 20261124000002_ola2_despacho_rbac_audit.sql
CREATE POLICY "rls_workspace_members_delete"
  ON public.workspace_members AS PERMISSIVE FOR DELETE TO authenticated
  USING (public.is_workspace_socio(workspace_id));
-- Source: 20261124000002_ola2_despacho_rbac_audit.sql
CREATE POLICY "rls_workspace_members_insert"
  ON public.workspace_members AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (public.is_workspace_socio(workspace_id));
-- Source: 20261126000001_ronda7_security_rls_and_fiscal_integrity.sql
CREATE POLICY "rls_workspace_members_not_suspended"
  ON public.workspace_members AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.is_user_suspended())
  WITH CHECK (NOT public.is_user_suspended());
-- Source: 20261124000002_ola2_despacho_rbac_audit.sql
CREATE POLICY "rls_workspace_members_select"
  ON public.workspace_members AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    user_id = (SELECT auth.uid())::text
    OR lower(email) = lower(coalesce((SELECT auth.jwt()) ->> 'email', ''))
    OR public.is_workspace_socio(workspace_id)
    OR public.get_platform_role() IN ('SUPERADMIN', 'SUPPORT_READONLY')
  );
-- Source: 20261124000002_ola2_despacho_rbac_audit.sql
CREATE POLICY "rls_workspace_members_update"
  ON public.workspace_members AS PERMISSIVE FOR UPDATE TO authenticated
  USING (public.is_workspace_socio(workspace_id))
  WITH CHECK (public.is_workspace_socio(workspace_id));

-- Table: public.companies
ALTER TABLE public.companies ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.companies FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.companies TO authenticated;
GRANT ALL ON TABLE public.companies TO service_role;
-- Source: 20261126000001_ronda7_security_rls_and_fiscal_integrity.sql
CREATE POLICY "rls_companies_delete"
  ON public.companies AS PERMISSIVE FOR DELETE TO authenticated
      USING (public.has_company_role(id, 'SOCIO'));
-- Source: 20261204000001_ronda24_integrity_and_rls_hardening.sql
CREATE POLICY "rls_companies_insert"
  ON public.companies AS PERMISSIVE FOR INSERT TO authenticated
      WITH CHECK (
        NOT public.is_user_suspended()
        AND public.get_platform_role() IS DISTINCT FROM 'SUPPORT_READONLY'
        AND NOT public.has_only_readonly_memberships()
        AND (
          public.is_platform_superadmin()
          OR (
            user_id = (SELECT auth.uid())::text
            AND (
              organization_id IS NULL
              OR organization_id = ('ws_' || left((SELECT auth.uid())::text, 8))
              OR EXISTS (
                SELECT 1
                FROM public.organizations o
                WHERE o.id = organization_id
                  AND o.owner_user_id = (SELECT auth.uid())::text
              )
              OR EXISTS (
                SELECT 1
                FROM public.workspace_members wm
                WHERE wm.workspace_id = organization_id
                  AND wm.status = 'ACTIVO'
                  AND wm.role = 'SOCIO'
                  AND wm.access_scope = 'ALL_COMPANIES'
                  AND (
                    wm.user_id = (SELECT auth.uid())::text
                    OR (
                      wm.user_id IS NULL
                      AND lower(coalesce((SELECT auth.jwt()) ->> 'email', '')) <> ''
                      AND lower(wm.email) = lower(coalesce((SELECT auth.jwt()) ->> 'email', ''))
                    )
                  )
              )
            )
          )
        )
      );
-- Source: 20261124000002_ola2_despacho_rbac_audit.sql
CREATE POLICY "rls_companies_member_select"
  ON public.companies AS PERMISSIVE FOR SELECT TO authenticated
      USING (public.has_company_role(id, 'CLIENTE_LECTURA'));
-- Source: 20261126000001_ronda7_security_rls_and_fiscal_integrity.sql
CREATE POLICY "rls_companies_not_suspended"
  ON public.companies AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.is_user_suspended())
  WITH CHECK (NOT public.is_user_suspended());
-- Source: 20261201000001_ronda18_security_integrity_and_rpcs.sql
CREATE POLICY "rls_companies_platform_support_select"
  ON public.companies FOR SELECT TO authenticated
  USING ((SELECT public.get_platform_role()) IN ('SUPERADMIN', 'SUPPORT_READONLY'));
-- Source: 20261124000007_ronda4_pyme_parity_and_integrity.sql
CREATE POLICY "rls_companies_update_team"
  ON public.companies AS PERMISSIVE FOR UPDATE TO authenticated
      USING (public.has_company_role(id, 'CONTADOR'))
      WITH CHECK (public.has_company_role(id, 'CONTADOR'));
-- Source: 20261125000008_ronda5_sat_resico_and_integrity.sql
CREATE POLICY "rls_companies_workspace_owner_select"
  ON public.companies AS PERMISSIVE FOR SELECT TO authenticated
      USING (public.has_company_role(id, 'CLIENTE_LECTURA'));

-- Table: public.company_member_access
ALTER TABLE public.company_member_access ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.company_member_access FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.company_member_access TO authenticated;
GRANT ALL ON TABLE public.company_member_access TO service_role;
-- Source: 20261130000001_ronda16_security_period_locks_and_backup.sql
CREATE POLICY "rls_company_member_access_delete"
  ON public.company_member_access AS PERMISSIVE FOR DELETE TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.companies c
          WHERE c.id = company_member_access.company_id
            AND c.organization_id IS NOT NULL
            AND public.is_workspace_socio(c.organization_id)
        )
      );
-- Source: 20261130000001_ronda16_security_period_locks_and_backup.sql
CREATE POLICY "rls_company_member_access_insert"
  ON public.company_member_access AS PERMISSIVE FOR INSERT TO authenticated
      WITH CHECK (
        EXISTS (
          SELECT 1
          FROM public.companies c
          JOIN public.workspace_members wm ON wm.id = company_member_access.member_id
          WHERE c.id = company_member_access.company_id
            AND c.organization_id IS NOT NULL
            AND wm.workspace_id = c.organization_id
            AND public.is_workspace_socio(c.organization_id)
        )
      );
-- Source: 20261126000001_ronda7_security_rls_and_fiscal_integrity.sql
CREATE POLICY "rls_company_member_access_not_suspended"
  ON public.company_member_access AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.is_user_suspended())
  WITH CHECK (NOT public.is_user_suspended());
-- Source: 20261130000001_ronda16_security_period_locks_and_backup.sql
CREATE POLICY "rls_company_member_access_select"
  ON public.company_member_access AS PERMISSIVE FOR SELECT TO authenticated
      USING (
        user_id = (SELECT auth.uid())::text
        OR public.get_platform_role() IN ('SUPERADMIN', 'SUPPORT_READONLY')
        OR EXISTS (
          SELECT 1
          FROM public.companies c
          JOIN public.workspace_members wm ON wm.id = company_member_access.member_id
          WHERE c.id = company_member_access.company_id
            AND c.organization_id IS NOT NULL
            AND wm.workspace_id = c.organization_id
            AND public.is_workspace_socio(c.organization_id)
        )
      );
-- Source: 20261130000001_ronda16_security_period_locks_and_backup.sql
CREATE POLICY "rls_company_member_access_update"
  ON public.company_member_access AS PERMISSIVE FOR UPDATE TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.companies c
          WHERE c.id = company_member_access.company_id
            AND c.organization_id IS NOT NULL
            AND public.is_workspace_socio(c.organization_id)
        )
      )
      WITH CHECK (
        EXISTS (
          SELECT 1
          FROM public.companies c
          JOIN public.workspace_members wm ON wm.id = company_member_access.member_id
          WHERE c.id = company_member_access.company_id
            AND c.organization_id IS NOT NULL
            AND wm.workspace_id = c.organization_id
            AND public.is_workspace_socio(c.organization_id)
        )
      );

-- Table: public.accounts
ALTER TABLE public.accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.accounts FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.accounts TO authenticated;
GRANT ALL ON TABLE public.accounts TO service_role;
-- Source: 20261124000006_ronda3_security_rbac_hardening.sql
CREATE POLICY "rls_accounts_member_delete"
  ON public.accounts AS PERMISSIVE FOR DELETE TO authenticated
      USING (public.has_company_role(company_id, 'CONTADOR'));
-- Source: 20261219000001_money_audit_r5_rls_and_checks.sql
CREATE POLICY "rls_accounts_member_insert"
  ON public.accounts AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (public.has_company_role(company_id, 'CONTADOR'));
-- Source: 20261124000002_ola2_despacho_rbac_audit.sql
CREATE POLICY "rls_accounts_member_select"
  ON public.accounts AS PERMISSIVE FOR SELECT TO authenticated
      USING (public.has_company_role(company_id, 'CLIENTE_LECTURA'));
-- Source: 20261219000001_money_audit_r5_rls_and_checks.sql
CREATE POLICY "rls_accounts_member_update"
  ON public.accounts AS PERMISSIVE FOR UPDATE TO authenticated
  USING (public.has_company_role(company_id, 'CONTADOR'))
  WITH CHECK (public.has_company_role(company_id, 'CONTADOR'));
-- Source: 20261126000001_ronda7_security_rls_and_fiscal_integrity.sql
CREATE POLICY "rls_accounts_not_suspended"
  ON public.accounts AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.is_user_suspended())
  WITH CHECK (NOT public.is_user_suspended());
-- Source: 20261201000001_ronda18_security_integrity_and_rpcs.sql
CREATE POLICY "rls_accounts_platform_support_select"
  ON public.accounts FOR SELECT TO authenticated
  USING ((SELECT public.get_platform_role()) IN ('SUPERADMIN', 'SUPPORT_READONLY'));

-- Table: public.business_segments
ALTER TABLE public.business_segments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.business_segments FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.business_segments TO authenticated;
GRANT ALL ON TABLE public.business_segments TO service_role;
-- Source: 20261128000001_ronda11_sat_parity_and_contpaqi.sql
CREATE POLICY "rls_business_segments_member_select"
  ON public.business_segments AS PERMISSIVE FOR SELECT TO authenticated
  USING (public.has_company_role(company_id, 'CLIENTE_LECTURA'));
-- Source: 20261220000001_money_audit_r6_rls_and_restore.sql
CREATE POLICY "rls_business_segments_member_write"
  ON public.business_segments AS PERMISSIVE FOR ALL TO authenticated
  USING (public.has_company_role(company_id, 'CONTADOR'))
  WITH CHECK (public.has_company_role(company_id, 'CONTADOR'));
-- Source: 20261128000001_ronda11_sat_parity_and_contpaqi.sql
CREATE POLICY "rls_business_segments_not_suspended"
  ON public.business_segments AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.is_user_suspended())
  WITH CHECK (NOT public.is_user_suspended());

-- Table: public.polizas
ALTER TABLE public.polizas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.polizas FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.polizas TO authenticated;
GRANT ALL ON TABLE public.polizas TO service_role;
-- Source: 20261124000006_ronda3_security_rbac_hardening.sql
CREATE POLICY "rls_polizas_member_delete"
  ON public.polizas AS PERMISSIVE FOR DELETE TO authenticated
      USING (public.has_company_role(company_id, 'AUXILIAR'));
-- Source: 20261124000002_ola2_despacho_rbac_audit.sql
CREATE POLICY "rls_polizas_member_insert"
  ON public.polizas AS PERMISSIVE FOR INSERT TO authenticated
      WITH CHECK (public.has_company_role(company_id, 'AUXILIAR'));
-- Source: 20261124000002_ola2_despacho_rbac_audit.sql
CREATE POLICY "rls_polizas_member_select"
  ON public.polizas AS PERMISSIVE FOR SELECT TO authenticated
      USING (public.has_company_role(company_id, 'CLIENTE_LECTURA'));
-- Source: 20261124000002_ola2_despacho_rbac_audit.sql
CREATE POLICY "rls_polizas_member_update"
  ON public.polizas AS PERMISSIVE FOR UPDATE TO authenticated
      USING (public.has_company_role(company_id, 'AUXILIAR'))
      WITH CHECK (public.has_company_role(company_id, 'AUXILIAR'));
-- Source: 20261126000001_ronda7_security_rls_and_fiscal_integrity.sql
CREATE POLICY "rls_polizas_not_suspended"
  ON public.polizas AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.is_user_suspended())
  WITH CHECK (NOT public.is_user_suspended());
-- Source: 20261201000001_ronda18_security_integrity_and_rpcs.sql
CREATE POLICY "rls_polizas_platform_support_select"
  ON public.polizas FOR SELECT TO authenticated
  USING ((SELECT public.get_platform_role()) IN ('SUPERADMIN', 'SUPPORT_READONLY'));

-- Table: public.poliza_movements
ALTER TABLE public.poliza_movements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.poliza_movements FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.poliza_movements TO authenticated;
GRANT ALL ON TABLE public.poliza_movements TO service_role;
-- Source: 20261124000006_ronda3_security_rbac_hardening.sql
CREATE POLICY "rls_poliza_movements_member_delete"
  ON public.poliza_movements AS PERMISSIVE FOR DELETE TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.polizas p
          WHERE p.id = poliza_id
            AND public.has_company_role(p.company_id, 'AUXILIAR')
        )
      );
-- Source: 20261124000002_ola2_despacho_rbac_audit.sql
CREATE POLICY "rls_poliza_movements_member_insert"
  ON public.poliza_movements AS PERMISSIVE FOR INSERT TO authenticated
      WITH CHECK (
        EXISTS (
          SELECT 1 FROM public.polizas p
          WHERE p.id = poliza_id
            AND public.has_company_role(p.company_id, 'AUXILIAR')
        )
      );
-- Source: 20261124000002_ola2_despacho_rbac_audit.sql
CREATE POLICY "rls_poliza_movements_member_select"
  ON public.poliza_movements AS PERMISSIVE FOR SELECT TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.polizas p
          WHERE p.id = poliza_id
            AND public.has_company_role(p.company_id, 'CLIENTE_LECTURA')
        )
      );
-- Source: 20261124000002_ola2_despacho_rbac_audit.sql
CREATE POLICY "rls_poliza_movements_member_update"
  ON public.poliza_movements AS PERMISSIVE FOR UPDATE TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.polizas p
          WHERE p.id = poliza_id
            AND public.has_company_role(p.company_id, 'AUXILIAR')
        )
      )
      WITH CHECK (
        EXISTS (
          SELECT 1 FROM public.polizas p
          WHERE p.id = poliza_id
            AND public.has_company_role(p.company_id, 'AUXILIAR')
        )
      );
-- Source: 20261126000001_ronda7_security_rls_and_fiscal_integrity.sql
CREATE POLICY "rls_poliza_movements_not_suspended"
  ON public.poliza_movements AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.is_user_suspended())
  WITH CHECK (NOT public.is_user_suspended());
-- Source: 20261201000001_ronda18_security_integrity_and_rpcs.sql
CREATE POLICY "rls_poliza_movements_platform_support_select"
  ON public.poliza_movements FOR SELECT TO authenticated
  USING ((SELECT public.get_platform_role()) IN ('SUPERADMIN', 'SUPPORT_READONLY'));

-- Table: public.poliza_cfdis
ALTER TABLE public.poliza_cfdis ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.poliza_cfdis FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.poliza_cfdis TO authenticated;
GRANT ALL ON TABLE public.poliza_cfdis TO service_role;
-- Source: 20261124000007_ronda4_pyme_parity_and_integrity.sql
CREATE POLICY "rls_poliza_cfdis_member_select"
  ON public.poliza_cfdis AS PERMISSIVE FOR SELECT TO authenticated
      USING (public.has_company_role(company_id, 'CLIENTE_LECTURA'));
-- Source: 20261124000007_ronda4_pyme_parity_and_integrity.sql
CREATE POLICY "rls_poliza_cfdis_member_write"
  ON public.poliza_cfdis AS PERMISSIVE FOR ALL TO authenticated
      USING (public.has_company_role(company_id, 'AUXILIAR'))
      WITH CHECK (public.has_company_role(company_id, 'AUXILIAR'));
-- Source: 20261126000001_ronda7_security_rls_and_fiscal_integrity.sql
CREATE POLICY "rls_poliza_cfdis_not_suspended"
  ON public.poliza_cfdis AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.is_user_suspended())
  WITH CHECK (NOT public.is_user_suspended());

-- Table: public.poliza_pedimentos
ALTER TABLE public.poliza_pedimentos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.poliza_pedimentos FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.poliza_pedimentos TO authenticated;
GRANT ALL ON TABLE public.poliza_pedimentos TO service_role;
-- Source: 20261223000001_ola1_rpc_security_and_schema_baseline.sql
CREATE POLICY "rls_poliza_pedimentos_member_select"
  ON public.poliza_pedimentos AS PERMISSIVE FOR SELECT TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.polizas p
          WHERE p.id = poliza_id
            AND public.has_company_role(p.company_id, 'CLIENTE_LECTURA')
        )
      );
-- Source: 20261223000001_ola1_rpc_security_and_schema_baseline.sql
CREATE POLICY "rls_poliza_pedimentos_member_write"
  ON public.poliza_pedimentos AS PERMISSIVE FOR ALL TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.polizas p
          WHERE p.id = poliza_id
            AND public.has_company_role(p.company_id, 'AUXILIAR')
        )
      )
      WITH CHECK (
        EXISTS (
          SELECT 1 FROM public.polizas p
          WHERE p.id = poliza_id
            AND public.has_company_role(p.company_id, 'AUXILIAR')
        )
      );
-- Source: 20261223000001_ola1_rpc_security_and_schema_baseline.sql
CREATE POLICY "rls_poliza_pedimentos_not_suspended"
  ON public.poliza_pedimentos AS RESTRICTIVE FOR ALL TO authenticated
      USING (NOT public.is_user_suspended())
      WITH CHECK (NOT public.is_user_suspended());

-- Table: public.poliza_templates
ALTER TABLE public.poliza_templates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.poliza_templates FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.poliza_templates TO authenticated;
GRANT ALL ON TABLE public.poliza_templates TO service_role;
-- Source: 20261128000001_ronda11_sat_parity_and_contpaqi.sql
CREATE POLICY "rls_poliza_templates_member_select"
  ON public.poliza_templates AS PERMISSIVE FOR SELECT TO authenticated
  USING (public.has_company_role(company_id, 'CLIENTE_LECTURA'));
-- Source: 20261220000001_money_audit_r6_rls_and_restore.sql
CREATE POLICY "rls_poliza_templates_member_write"
  ON public.poliza_templates AS PERMISSIVE FOR ALL TO authenticated
  USING (public.has_company_role(company_id, 'CONTADOR'))
  WITH CHECK (public.has_company_role(company_id, 'CONTADOR'));
-- Source: 20261128000001_ronda11_sat_parity_and_contpaqi.sql
CREATE POLICY "rls_poliza_templates_not_suspended"
  ON public.poliza_templates AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.is_user_suspended())
  WITH CHECK (NOT public.is_user_suspended());

-- Table: public.accounting_rules
ALTER TABLE public.accounting_rules ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.accounting_rules FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.accounting_rules TO authenticated;
GRANT ALL ON TABLE public.accounting_rules TO service_role;
-- Source: 20261124000003_ola2_accounting_rules.sql
CREATE POLICY "rls_accounting_rules_member_select"
  ON public.accounting_rules AS PERMISSIVE FOR SELECT TO authenticated
      USING (public.has_company_role(company_id, 'CLIENTE_LECTURA'));
-- Source: 20261219000001_money_audit_r5_rls_and_checks.sql
CREATE POLICY "rls_accounting_rules_member_write"
  ON public.accounting_rules AS PERMISSIVE FOR ALL TO authenticated
  USING (public.has_company_role(company_id, 'CONTADOR'))
  WITH CHECK (public.has_company_role(company_id, 'CONTADOR'));
-- Source: 20261126000001_ronda7_security_rls_and_fiscal_integrity.sql
CREATE POLICY "rls_accounting_rules_not_suspended"
  ON public.accounting_rules AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.is_user_suspended())
  WITH CHECK (NOT public.is_user_suspended());

-- Table: public.third_parties
ALTER TABLE public.third_parties ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.third_parties FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.third_parties TO authenticated;
GRANT ALL ON TABLE public.third_parties TO service_role;
-- Source: 20261220000001_money_audit_r6_rls_and_restore.sql
CREATE POLICY "rls_third_parties_member_delete"
  ON public.third_parties AS PERMISSIVE FOR DELETE TO authenticated
  USING (public.has_company_role(company_id, 'CONTADOR'));
-- Source: 20261220000001_money_audit_r6_rls_and_restore.sql
CREATE POLICY "rls_third_parties_member_insert"
  ON public.third_parties AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (public.has_company_role(company_id, 'CONTADOR'));
-- Source: 20261124000006_ronda3_security_rbac_hardening.sql
CREATE POLICY "rls_third_parties_member_select"
  ON public.third_parties AS PERMISSIVE FOR SELECT TO authenticated
  USING (public.has_company_role(company_id, 'CLIENTE_LECTURA'));
-- Source: 20261220000001_money_audit_r6_rls_and_restore.sql
CREATE POLICY "rls_third_parties_member_update"
  ON public.third_parties AS PERMISSIVE FOR UPDATE TO authenticated
  USING (public.has_company_role(company_id, 'CONTADOR'))
  WITH CHECK (public.has_company_role(company_id, 'CONTADOR'));
-- Source: 20261126000001_ronda7_security_rls_and_fiscal_integrity.sql
CREATE POLICY "rls_third_parties_not_suspended"
  ON public.third_parties AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.is_user_suspended())
  WITH CHECK (NOT public.is_user_suspended());
-- Source: 20261201000001_ronda18_security_integrity_and_rpcs.sql
CREATE POLICY "rls_third_parties_platform_support_select"
  ON public.third_parties FOR SELECT TO authenticated
  USING ((SELECT public.get_platform_role()) IN ('SUPERADMIN', 'SUPPORT_READONLY'));

-- Table: public.bank_statement_lines
ALTER TABLE public.bank_statement_lines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.bank_statement_lines FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.bank_statement_lines TO authenticated;
GRANT ALL ON TABLE public.bank_statement_lines TO service_role;
-- Source: 20261124000006_ronda3_security_rbac_hardening.sql
CREATE POLICY "rls_bank_statement_lines_member_delete"
  ON public.bank_statement_lines AS PERMISSIVE FOR DELETE TO authenticated
  USING (public.has_company_role(company_id, 'AUXILIAR'));
-- Source: 20261124000006_ronda3_security_rbac_hardening.sql
CREATE POLICY "rls_bank_statement_lines_member_insert"
  ON public.bank_statement_lines AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (public.has_company_role(company_id, 'AUXILIAR'));
-- Source: 20261124000006_ronda3_security_rbac_hardening.sql
CREATE POLICY "rls_bank_statement_lines_member_select"
  ON public.bank_statement_lines AS PERMISSIVE FOR SELECT TO authenticated
  USING (public.has_company_role(company_id, 'CLIENTE_LECTURA'));
-- Source: 20261124000006_ronda3_security_rbac_hardening.sql
CREATE POLICY "rls_bank_statement_lines_member_update"
  ON public.bank_statement_lines AS PERMISSIVE FOR UPDATE TO authenticated
  USING (public.has_company_role(company_id, 'AUXILIAR'))
  WITH CHECK (public.has_company_role(company_id, 'AUXILIAR'));
-- Source: 20261126000001_ronda7_security_rls_and_fiscal_integrity.sql
CREATE POLICY "rls_bank_statement_lines_not_suspended"
  ON public.bank_statement_lines AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.is_user_suspended())
  WITH CHECK (NOT public.is_user_suspended());
-- Source: 20261201000001_ronda18_security_integrity_and_rpcs.sql
CREATE POLICY "rls_bank_statement_lines_platform_support_select"
  ON public.bank_statement_lines FOR SELECT TO authenticated
  USING ((SELECT public.get_platform_role()) IN ('SUPERADMIN', 'SUPPORT_READONLY'));

-- Table: public.bank_statement_matches
ALTER TABLE public.bank_statement_matches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.bank_statement_matches FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.bank_statement_matches TO authenticated;
GRANT ALL ON TABLE public.bank_statement_matches TO service_role;
-- Source: 20261124000004_ola2_bank_n1_matches.sql
CREATE POLICY "rls_bank_statement_matches_member_select"
  ON public.bank_statement_matches AS PERMISSIVE FOR SELECT TO authenticated
      USING (public.has_company_role(company_id, 'CLIENTE_LECTURA'));
-- Source: 20261220000001_money_audit_r6_rls_and_restore.sql
CREATE POLICY "rls_bank_statement_matches_member_write"
  ON public.bank_statement_matches AS PERMISSIVE FOR ALL TO authenticated
  USING (public.has_company_role(company_id, 'CONTADOR'))
  WITH CHECK (public.has_company_role(company_id, 'CONTADOR'));
-- Source: 20261126000001_ronda7_security_rls_and_fiscal_integrity.sql
CREATE POLICY "rls_bank_statement_matches_not_suspended"
  ON public.bank_statement_matches AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.is_user_suspended())
  WITH CHECK (NOT public.is_user_suspended());

-- Table: public.bank_reconciliation_closures
ALTER TABLE public.bank_reconciliation_closures ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.bank_reconciliation_closures FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.bank_reconciliation_closures TO authenticated;
GRANT ALL ON TABLE public.bank_reconciliation_closures TO service_role;
-- Source: 20261126000001_ronda7_security_rls_and_fiscal_integrity.sql
CREATE POLICY "rls_bank_reconciliation_closures_member_select"
  ON public.bank_reconciliation_closures AS PERMISSIVE FOR SELECT TO authenticated
  USING (public.has_company_role(company_id, 'CLIENTE_LECTURA'));
-- Source: 20261126000001_ronda7_security_rls_and_fiscal_integrity.sql
CREATE POLICY "rls_bank_reconciliation_closures_member_write"
  ON public.bank_reconciliation_closures AS PERMISSIVE FOR ALL TO authenticated
  USING (public.has_company_role(company_id, 'AUXILIAR'))
  WITH CHECK (public.has_company_role(company_id, 'AUXILIAR'));
-- Source: 20261126000001_ronda7_security_rls_and_fiscal_integrity.sql
CREATE POLICY "rls_bank_reconciliation_closures_not_suspended"
  ON public.bank_reconciliation_closures AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.is_user_suspended())
  WITH CHECK (NOT public.is_user_suspended());

-- Table: public.fixed_assets
ALTER TABLE public.fixed_assets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.fixed_assets FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.fixed_assets TO authenticated;
GRANT ALL ON TABLE public.fixed_assets TO service_role;
-- Source: 20261218000001_money_audit_r2_rbac_and_checks.sql
CREATE POLICY "rls_fixed_assets_member_delete"
  ON public.fixed_assets AS PERMISSIVE FOR DELETE TO authenticated
  USING (public.has_company_role(company_id, 'CONTADOR'));
-- Source: 20261218000001_money_audit_r2_rbac_and_checks.sql
CREATE POLICY "rls_fixed_assets_member_insert"
  ON public.fixed_assets AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (public.has_company_role(company_id, 'CONTADOR'));
-- Source: 20261124000006_ronda3_security_rbac_hardening.sql
CREATE POLICY "rls_fixed_assets_member_select"
  ON public.fixed_assets AS PERMISSIVE FOR SELECT TO authenticated
  USING (public.has_company_role(company_id, 'CLIENTE_LECTURA'));
-- Source: 20261218000001_money_audit_r2_rbac_and_checks.sql
CREATE POLICY "rls_fixed_assets_member_update"
  ON public.fixed_assets AS PERMISSIVE FOR UPDATE TO authenticated
  USING (public.has_company_role(company_id, 'CONTADOR'))
  WITH CHECK (public.has_company_role(company_id, 'CONTADOR'));
-- Source: 20261126000001_ronda7_security_rls_and_fiscal_integrity.sql
CREATE POLICY "rls_fixed_assets_not_suspended"
  ON public.fixed_assets AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.is_user_suspended())
  WITH CHECK (NOT public.is_user_suspended());
-- Source: 20261201000001_ronda18_security_integrity_and_rpcs.sql
CREATE POLICY "rls_fixed_assets_platform_support_select"
  ON public.fixed_assets FOR SELECT TO authenticated
  USING ((SELECT public.get_platform_role()) IN ('SUPERADMIN', 'SUPPORT_READONLY'));

-- Table: public.fixed_asset_depreciation_entries
ALTER TABLE public.fixed_asset_depreciation_entries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.fixed_asset_depreciation_entries FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.fixed_asset_depreciation_entries TO authenticated;
GRANT ALL ON TABLE public.fixed_asset_depreciation_entries TO service_role;
-- Source: 20261218000001_money_audit_r2_rbac_and_checks.sql
CREATE POLICY "rls_fixed_asset_depreciation_entries_member_delete"
  ON public.fixed_asset_depreciation_entries AS PERMISSIVE FOR DELETE TO authenticated
      USING (public.has_company_role(company_id, 'CONTADOR'));
-- Source: 20261218000001_money_audit_r2_rbac_and_checks.sql
CREATE POLICY "rls_fixed_asset_depreciation_entries_member_insert"
  ON public.fixed_asset_depreciation_entries AS PERMISSIVE FOR INSERT TO authenticated
      WITH CHECK (
        public.has_company_role(company_id, 'CONTADOR')
        AND EXISTS (
          SELECT 1 FROM public.fixed_assets fa
          WHERE fa.id = fixed_asset_depreciation_entries.asset_id
            AND fa.company_id = fixed_asset_depreciation_entries.company_id
        )
        AND (
          fixed_asset_depreciation_entries.poliza_id IS NULL
          OR EXISTS (
            SELECT 1 FROM public.polizas p
            WHERE p.id = fixed_asset_depreciation_entries.poliza_id
              AND p.company_id = fixed_asset_depreciation_entries.company_id
          )
        )
      );
-- Source: 20261206000001_ronda28_integrity_usd_and_assets.sql
CREATE POLICY "rls_fixed_asset_depreciation_entries_member_select"
  ON public.fixed_asset_depreciation_entries AS PERMISSIVE FOR SELECT TO authenticated
    USING (public.has_company_role(company_id, 'CLIENTE_LECTURA'));
-- Source: 20261218000001_money_audit_r2_rbac_and_checks.sql
CREATE POLICY "rls_fixed_asset_depreciation_entries_member_update"
  ON public.fixed_asset_depreciation_entries AS PERMISSIVE FOR UPDATE TO authenticated
      USING (public.has_company_role(company_id, 'CONTADOR'))
      WITH CHECK (
        public.has_company_role(company_id, 'CONTADOR')
        AND EXISTS (
          SELECT 1 FROM public.fixed_assets fa
          WHERE fa.id = fixed_asset_depreciation_entries.asset_id
            AND fa.company_id = fixed_asset_depreciation_entries.company_id
        )
        AND (
          fixed_asset_depreciation_entries.poliza_id IS NULL
          OR EXISTS (
            SELECT 1 FROM public.polizas p
            WHERE p.id = fixed_asset_depreciation_entries.poliza_id
              AND p.company_id = fixed_asset_depreciation_entries.company_id
          )
        )
      );
-- Source: 20261206000001_ronda28_integrity_usd_and_assets.sql
CREATE POLICY "rls_fixed_asset_depreciation_entries_not_suspended"
  ON public.fixed_asset_depreciation_entries AS RESTRICTIVE FOR ALL TO authenticated
    USING (NOT public.is_user_suspended())
    WITH CHECK (NOT public.is_user_suspended());
-- Source: 20261206000001_ronda28_integrity_usd_and_assets.sql
CREATE POLICY "rls_fixed_asset_depreciation_entries_platform_support_select"
  ON public.fixed_asset_depreciation_entries AS PERMISSIVE FOR SELECT TO authenticated
    USING ((SELECT public.get_platform_role()) IN ('SUPERADMIN', 'SUPPORT_READONLY'));

-- Table: public.period_locks
ALTER TABLE public.period_locks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.period_locks FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.period_locks TO authenticated;
GRANT ALL ON TABLE public.period_locks TO service_role;
-- Source: 20261124000006_ronda3_security_rbac_hardening.sql
CREATE POLICY "rls_period_locks_member_delete"
  ON public.period_locks AS PERMISSIVE FOR DELETE TO authenticated
  USING (public.has_company_role(company_id, 'CONTADOR'));
-- Source: 20261124000006_ronda3_security_rbac_hardening.sql
CREATE POLICY "rls_period_locks_member_insert"
  ON public.period_locks AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (public.has_company_role(company_id, 'CONTADOR'));
-- Source: 20261124000006_ronda3_security_rbac_hardening.sql
CREATE POLICY "rls_period_locks_member_select"
  ON public.period_locks AS PERMISSIVE FOR SELECT TO authenticated
  USING (public.has_company_role(company_id, 'CLIENTE_LECTURA'));
-- Source: 20261124000006_ronda3_security_rbac_hardening.sql
CREATE POLICY "rls_period_locks_member_update"
  ON public.period_locks AS PERMISSIVE FOR UPDATE TO authenticated
  USING (public.has_company_role(company_id, 'CONTADOR'))
  WITH CHECK (public.has_company_role(company_id, 'CONTADOR'));
-- Source: 20261126000001_ronda7_security_rls_and_fiscal_integrity.sql
CREATE POLICY "rls_period_locks_not_suspended"
  ON public.period_locks AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.is_user_suspended())
  WITH CHECK (NOT public.is_user_suspended());
-- Source: 20261201000001_ronda18_security_integrity_and_rpcs.sql
CREATE POLICY "rls_period_locks_platform_support_select"
  ON public.period_locks FOR SELECT TO authenticated
  USING ((SELECT public.get_platform_role()) IN ('SUPERADMIN', 'SUPPORT_READONLY'));

-- Table: public.cfdi_documents
ALTER TABLE public.cfdi_documents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.cfdi_documents FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.cfdi_documents TO authenticated;
GRANT ALL ON TABLE public.cfdi_documents TO service_role;
-- Source: 20261220000001_money_audit_r6_rls_and_restore.sql
CREATE POLICY "rls_cfdi_documents_member_delete"
  ON public.cfdi_documents AS PERMISSIVE FOR DELETE TO authenticated
  USING (public.has_company_role(company_id, 'CONTADOR'));
-- Source: 20261220000001_money_audit_r6_rls_and_restore.sql
CREATE POLICY "rls_cfdi_documents_member_insert"
  ON public.cfdi_documents AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (public.has_company_role(company_id, 'CONTADOR'));
-- Source: 20261124000002_ola2_despacho_rbac_audit.sql
CREATE POLICY "rls_cfdi_documents_member_select"
  ON public.cfdi_documents AS PERMISSIVE FOR SELECT TO authenticated
      USING (public.has_company_role(company_id, 'CLIENTE_LECTURA'));
-- Source: 20261220000001_money_audit_r6_rls_and_restore.sql
CREATE POLICY "rls_cfdi_documents_member_update"
  ON public.cfdi_documents AS PERMISSIVE FOR UPDATE TO authenticated
  USING (public.has_company_role(company_id, 'CONTADOR'))
  WITH CHECK (public.has_company_role(company_id, 'CONTADOR'));
-- Source: 20261126000001_ronda7_security_rls_and_fiscal_integrity.sql
CREATE POLICY "rls_cfdi_documents_not_suspended"
  ON public.cfdi_documents AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.is_user_suspended())
  WITH CHECK (NOT public.is_user_suspended());
-- Source: 20261201000001_ronda18_security_integrity_and_rpcs.sql
CREATE POLICY "rls_cfdi_documents_platform_support_select"
  ON public.cfdi_documents FOR SELECT TO authenticated
  USING ((SELECT public.get_platform_role()) IN ('SUPERADMIN', 'SUPPORT_READONLY'));

-- Table: public.fiel_credentials
ALTER TABLE public.fiel_credentials ENABLE ROW LEVEL SECURITY;
REVOKE SELECT ON TABLE public.fiel_credentials FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.fiel_credentials FROM anon, authenticated;
GRANT SELECT (
  company_id,
  rfc_titular,
  nombre_titular,
  numero_serie,
  valid_from,
  valid_to,
  sha1_fingerprint,
  cer_base64,
  updated_at,
  has_private_key,
  auto_sync_enabled,
  auto_sync_frequency,
  last_auto_sync_end_date,
  last_auto_sync_at,
  next_auto_sync_at,
  auto_sync_consecutive_errors,
  auto_sync_paused_reason
) ON TABLE public.fiel_credentials TO authenticated;
GRANT ALL ON TABLE public.fiel_credentials TO service_role;
-- Source: 20261124000006_ronda3_security_rbac_hardening.sql
CREATE POLICY "rls_fiel_credentials_member_select"
  ON public.fiel_credentials AS PERMISSIVE FOR SELECT TO authenticated
      USING (public.has_company_role(company_id, 'AUXILIAR'));
-- Source: 20261126000001_ronda7_security_rls_and_fiscal_integrity.sql
CREATE POLICY "rls_fiel_credentials_not_suspended"
  ON public.fiel_credentials AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.is_user_suspended())
  WITH CHECK (NOT public.is_user_suspended());
-- Source: 20261201000001_ronda18_security_integrity_and_rpcs.sql
CREATE POLICY "rls_fiel_credentials_platform_support_select"
  ON public.fiel_credentials FOR SELECT TO authenticated
  USING ((SELECT public.get_platform_role()) IN ('SUPERADMIN', 'SUPPORT_READONLY'));

-- Table: public.sat_download_requests
ALTER TABLE public.sat_download_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sat_download_requests FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sat_download_requests TO authenticated;
GRANT ALL ON TABLE public.sat_download_requests TO service_role;
-- Source: 20261220000001_money_audit_r6_rls_and_restore.sql
CREATE POLICY "rls_sat_download_requests_member_delete"
  ON public.sat_download_requests AS PERMISSIVE FOR DELETE TO authenticated
  USING (public.has_company_role(company_id, 'CONTADOR'));
-- Source: 20261220000001_money_audit_r6_rls_and_restore.sql
CREATE POLICY "rls_sat_download_requests_member_insert"
  ON public.sat_download_requests AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (public.has_company_role(company_id, 'CONTADOR'));
-- Source: 20261207000001_ronda29_hotfixes_rls_multimoneda.sql
CREATE POLICY "rls_sat_download_requests_member_select"
  ON public.sat_download_requests AS PERMISSIVE FOR SELECT TO authenticated
      USING (public.has_company_role(company_id, 'AUXILIAR'));
-- Source: 20261220000001_money_audit_r6_rls_and_restore.sql
CREATE POLICY "rls_sat_download_requests_member_update"
  ON public.sat_download_requests AS PERMISSIVE FOR UPDATE TO authenticated
  USING (public.has_company_role(company_id, 'CONTADOR'))
  WITH CHECK (public.has_company_role(company_id, 'CONTADOR'));
-- Source: 20261126000001_ronda7_security_rls_and_fiscal_integrity.sql
CREATE POLICY "rls_sat_download_requests_not_suspended"
  ON public.sat_download_requests AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.is_user_suspended())
  WITH CHECK (NOT public.is_user_suspended());
-- Source: 20261201000001_ronda18_security_integrity_and_rpcs.sql
CREATE POLICY "rls_sat_download_requests_platform_support_select"
  ON public.sat_download_requests FOR SELECT TO authenticated
  USING ((SELECT public.get_platform_role()) IN ('SUPERADMIN', 'SUPPORT_READONLY'));

-- Table: public.sat_efos_69b
ALTER TABLE public.sat_efos_69b ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.sat_efos_69b FROM anon, authenticated;
GRANT SELECT ON TABLE public.sat_efos_69b TO authenticated;
GRANT ALL ON TABLE public.sat_efos_69b TO service_role;
-- Source: 20261124000001_ola1_fiscal_multitasa_efos.sql
CREATE POLICY "sat_efos_69b_select_authenticated"
  ON public.sat_efos_69b
  FOR SELECT
  TO authenticated
  USING (true);

-- Table: public.tax_parameters
ALTER TABLE public.tax_parameters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.tax_parameters FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tax_parameters TO authenticated;
GRANT ALL ON TABLE public.tax_parameters TO service_role;
-- Source: 20261124000006_ronda3_security_rbac_hardening.sql
CREATE POLICY "rls_tax_parameters_member_delete"
  ON public.tax_parameters AS PERMISSIVE FOR DELETE TO authenticated
  USING (public.has_company_role(company_id, 'CONTADOR'));
-- Source: 20261124000006_ronda3_security_rbac_hardening.sql
CREATE POLICY "rls_tax_parameters_member_insert"
  ON public.tax_parameters AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (public.has_company_role(company_id, 'CONTADOR'));
-- Source: 20261124000006_ronda3_security_rbac_hardening.sql
CREATE POLICY "rls_tax_parameters_member_select"
  ON public.tax_parameters AS PERMISSIVE FOR SELECT TO authenticated
  USING (public.has_company_role(company_id, 'CLIENTE_LECTURA'));
-- Source: 20261124000006_ronda3_security_rbac_hardening.sql
CREATE POLICY "rls_tax_parameters_member_update"
  ON public.tax_parameters AS PERMISSIVE FOR UPDATE TO authenticated
  USING (public.has_company_role(company_id, 'CONTADOR'))
  WITH CHECK (public.has_company_role(company_id, 'CONTADOR'));
-- Source: 20261126000001_ronda7_security_rls_and_fiscal_integrity.sql
CREATE POLICY "rls_tax_parameters_not_suspended"
  ON public.tax_parameters AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.is_user_suspended())
  WITH CHECK (NOT public.is_user_suspended());

-- Table: public.annual_tax_snapshots
ALTER TABLE public.annual_tax_snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.annual_tax_snapshots FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.annual_tax_snapshots TO authenticated;
GRANT ALL ON TABLE public.annual_tax_snapshots TO service_role;
-- Source: 20261124000005_ola3_annual_inventory.sql
CREATE POLICY "rls_annual_tax_snapshots_member_select"
  ON public.annual_tax_snapshots AS PERMISSIVE FOR SELECT TO authenticated
      USING (public.has_company_role(company_id, 'CLIENTE_LECTURA'));
-- Source: 20261124000005_ola3_annual_inventory.sql
CREATE POLICY "rls_annual_tax_snapshots_member_write"
  ON public.annual_tax_snapshots AS PERMISSIVE FOR ALL TO authenticated
      USING (public.has_company_role(company_id, 'CONTADOR'))
      WITH CHECK (public.has_company_role(company_id, 'CONTADOR'));
-- Source: 20261126000001_ronda7_security_rls_and_fiscal_integrity.sql
CREATE POLICY "rls_annual_tax_snapshots_not_suspended"
  ON public.annual_tax_snapshots AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.is_user_suspended())
  WITH CHECK (NOT public.is_user_suspended());

-- Table: public.inventory_periods
ALTER TABLE public.inventory_periods ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.inventory_periods FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.inventory_periods TO authenticated;
GRANT ALL ON TABLE public.inventory_periods TO service_role;
-- Source: 20261124000005_ola3_annual_inventory.sql
CREATE POLICY "rls_inventory_periods_member_select"
  ON public.inventory_periods AS PERMISSIVE FOR SELECT TO authenticated
      USING (public.has_company_role(company_id, 'CLIENTE_LECTURA'));
-- Source: 20261219000001_money_audit_r5_rls_and_checks.sql
CREATE POLICY "rls_inventory_periods_member_write"
  ON public.inventory_periods AS PERMISSIVE FOR ALL TO authenticated
  USING (public.has_company_role(company_id, 'CONTADOR'))
  WITH CHECK (public.has_company_role(company_id, 'CONTADOR'));
-- Source: 20261126000001_ronda7_security_rls_and_fiscal_integrity.sql
CREATE POLICY "rls_inventory_periods_not_suspended"
  ON public.inventory_periods AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.is_user_suspended())
  WITH CHECK (NOT public.is_user_suspended());

-- Table: public.payroll_period_settings
ALTER TABLE public.payroll_period_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.payroll_period_settings FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.payroll_period_settings TO authenticated;
GRANT ALL ON TABLE public.payroll_period_settings TO service_role;
-- Source: 20261126000001_ronda7_security_rls_and_fiscal_integrity.sql
CREATE POLICY "rls_payroll_period_settings_not_suspended"
  ON public.payroll_period_settings AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.is_user_suspended())
  WITH CHECK (NOT public.is_user_suspended());
-- Source: 20261124000007_ronda4_pyme_parity_and_integrity.sql
CREATE POLICY "rls_payroll_period_settings_select"
  ON public.payroll_period_settings AS PERMISSIVE FOR SELECT TO authenticated
      USING (public.has_company_role(company_id, 'CLIENTE_LECTURA'));
-- Source: 20261124000007_ronda4_pyme_parity_and_integrity.sql
CREATE POLICY "rls_payroll_period_settings_write"
  ON public.payroll_period_settings AS PERMISSIVE FOR ALL TO authenticated
      USING (public.has_company_role(company_id, 'AUXILIAR'))
      WITH CHECK (public.has_company_role(company_id, 'AUXILIAR'));

-- Table: public.custom_inpc_entries
ALTER TABLE public.custom_inpc_entries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.custom_inpc_entries FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.custom_inpc_entries TO authenticated;
GRANT ALL ON TABLE public.custom_inpc_entries TO service_role;
-- Source: 20261128000001_ronda11_sat_parity_and_contpaqi.sql
CREATE POLICY "rls_custom_inpc_entries_member_select"
  ON public.custom_inpc_entries AS PERMISSIVE FOR SELECT TO authenticated
  USING (public.has_company_role(company_id, 'CLIENTE_LECTURA'));
-- Source: 20261128000001_ronda11_sat_parity_and_contpaqi.sql
CREATE POLICY "rls_custom_inpc_entries_member_write"
  ON public.custom_inpc_entries AS PERMISSIVE FOR ALL TO authenticated
  USING (public.has_company_role(company_id, 'CONTADOR'))
  WITH CHECK (public.has_company_role(company_id, 'CONTADOR'));
-- Source: 20261128000001_ronda11_sat_parity_and_contpaqi.sql
CREATE POLICY "rls_custom_inpc_entries_not_suspended"
  ON public.custom_inpc_entries AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.is_user_suspended())
  WITH CHECK (NOT public.is_user_suspended());

-- Table: public.fiscal_loss_carryforwards
ALTER TABLE public.fiscal_loss_carryforwards ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.fiscal_loss_carryforwards FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.fiscal_loss_carryforwards TO authenticated;
GRANT ALL ON TABLE public.fiscal_loss_carryforwards TO service_role;
-- Source: 20261128000001_ronda11_sat_parity_and_contpaqi.sql
CREATE POLICY "rls_fiscal_loss_carryforwards_member_select"
  ON public.fiscal_loss_carryforwards AS PERMISSIVE FOR SELECT TO authenticated
  USING (public.has_company_role(company_id, 'CLIENTE_LECTURA'));
-- Source: 20261128000001_ronda11_sat_parity_and_contpaqi.sql
CREATE POLICY "rls_fiscal_loss_carryforwards_member_write"
  ON public.fiscal_loss_carryforwards AS PERMISSIVE FOR ALL TO authenticated
  USING (public.has_company_role(company_id, 'CONTADOR'))
  WITH CHECK (public.has_company_role(company_id, 'CONTADOR'));
-- Source: 20261128000001_ronda11_sat_parity_and_contpaqi.sql
CREATE POLICY "rls_fiscal_loss_carryforwards_not_suspended"
  ON public.fiscal_loss_carryforwards AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.is_user_suspended())
  WITH CHECK (NOT public.is_user_suspended());

-- Table: public.dof_exchange_rates
ALTER TABLE public.dof_exchange_rates ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.dof_exchange_rates FROM anon, authenticated;
GRANT SELECT ON TABLE public.dof_exchange_rates TO authenticated;
GRANT ALL ON TABLE public.dof_exchange_rates TO service_role;
-- Source: 20261217000001_dof_exchange_rates.sql
CREATE POLICY "dof_exchange_rates_select_authenticated"
  ON public.dof_exchange_rates
  FOR SELECT
  TO authenticated
  USING (true);

-- Table: public.despacho_deliverable_branding
ALTER TABLE public.despacho_deliverable_branding ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.despacho_deliverable_branding FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.despacho_deliverable_branding TO authenticated;
GRANT ALL ON TABLE public.despacho_deliverable_branding TO service_role;
-- Source: 20261126000001_ronda7_security_rls_and_fiscal_integrity.sql
CREATE POLICY "rls_despacho_deliverable_branding_not_suspended"
  ON public.despacho_deliverable_branding AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.is_user_suspended())
  WITH CHECK (NOT public.is_user_suspended());
-- Source: 20261126000001_ronda7_security_rls_and_fiscal_integrity.sql
CREATE POLICY "rls_despacho_deliverable_branding_select"
  ON public.despacho_deliverable_branding AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    (company_id IS NOT NULL AND public.has_company_role(company_id, 'CLIENTE_LECTURA'))
    OR (
      company_id IS NULL
      AND organization_id IS NOT NULL
      AND (
        organization_id = (SELECT auth.uid())::text
        OR organization_id = ('ws_' || left((SELECT auth.uid())::text, 8))
        OR public.is_workspace_socio(organization_id)
        OR EXISTS (
          SELECT 1
          FROM public.workspace_members wm
          WHERE wm.workspace_id = organization_id
            AND wm.status = 'ACTIVO'
            AND (
              wm.user_id = (SELECT auth.uid())::text
              OR (
                wm.user_id IS NULL
                AND lower(coalesce((SELECT auth.jwt()) ->> 'email', '')) <> ''
                AND lower(wm.email) = lower(coalesce((SELECT auth.jwt()) ->> 'email', ''))
              )
            )
        )
        OR public.has_platform_access()
      )
    )
  );
-- Source: 20261127000001_ronda9_security_rbac_and_backup_hardening.sql
CREATE POLICY "rls_despacho_deliverable_branding_write"
  ON public.despacho_deliverable_branding AS PERMISSIVE FOR ALL TO authenticated
      USING (
        (company_id IS NOT NULL AND public.has_company_role(company_id, 'AUXILIAR'))
        OR (
          company_id IS NULL
          AND organization_id IS NOT NULL
          AND (
            organization_id = (SELECT auth.uid())::text
            OR organization_id = ('ws_' || left((SELECT auth.uid())::text, 8))
            OR public.is_workspace_socio(organization_id)
            OR EXISTS (
              SELECT 1
              FROM public.workspace_members wm
              WHERE wm.workspace_id = organization_id
                AND wm.status = 'ACTIVO'
                AND wm.role IN ('SOCIO', 'CONTADOR')
                AND wm.access_scope = 'ALL_COMPANIES'
                AND (
                  wm.user_id = (SELECT auth.uid())::text
                  OR (
                    wm.user_id IS NULL
                    AND lower(coalesce((SELECT auth.jwt()) ->> 'email', '')) <> ''
                    AND lower(wm.email) = lower(coalesce((SELECT auth.jwt()) ->> 'email', ''))
                  )
                )
            )
            OR public.is_platform_superadmin()
          )
        )
      )
      WITH CHECK (
        (company_id IS NOT NULL AND public.has_company_role(company_id, 'AUXILIAR'))
        OR (
          company_id IS NULL
          AND organization_id IS NOT NULL
          AND (
            organization_id = (SELECT auth.uid())::text
            OR organization_id = ('ws_' || left((SELECT auth.uid())::text, 8))
            OR public.is_workspace_socio(organization_id)
            OR EXISTS (
              SELECT 1
              FROM public.workspace_members wm
              WHERE wm.workspace_id = organization_id
                AND wm.status = 'ACTIVO'
                AND wm.role IN ('SOCIO', 'CONTADOR')
                AND wm.access_scope = 'ALL_COMPANIES'
                AND (
                  wm.user_id = (SELECT auth.uid())::text
                  OR (
                    wm.user_id IS NULL
                    AND lower(coalesce((SELECT auth.jwt()) ->> 'email', '')) <> ''
                    AND lower(wm.email) = lower(coalesce((SELECT auth.jwt()) ->> 'email', ''))
                  )
                )
            )
            OR public.is_platform_superadmin()
          )
        )
      );

-- Table: public.company_audit_logs
ALTER TABLE public.company_audit_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.company_audit_logs FROM anon;
GRANT SELECT, INSERT ON TABLE public.company_audit_logs TO authenticated;
GRANT ALL ON TABLE public.company_audit_logs TO service_role;
-- Source: 20261124000006_ronda3_security_rbac_hardening.sql
CREATE POLICY "rls_company_audit_logs_insert"
  ON public.company_audit_logs AS PERMISSIVE FOR INSERT TO authenticated
      WITH CHECK (
        public.has_company_role(company_id, 'AUXILIAR')
        AND actor_user_id = (SELECT auth.uid())::text
        AND lower(coalesce(actor_email, '')) = lower(coalesce((SELECT auth.jwt()) ->> 'email', ''))
      );
-- Source: 20261126000001_ronda7_security_rls_and_fiscal_integrity.sql
CREATE POLICY "rls_company_audit_logs_not_suspended"
  ON public.company_audit_logs AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.is_user_suspended())
  WITH CHECK (NOT public.is_user_suspended());
-- Source: 20261124000002_ola2_despacho_rbac_audit.sql
CREATE POLICY "rls_company_audit_logs_select"
  ON public.company_audit_logs AS PERMISSIVE FOR SELECT TO authenticated
  USING (public.has_company_role(company_id, 'CLIENTE_LECTURA'));

-- Table: public.admin_audit_logs
ALTER TABLE public.admin_audit_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.admin_audit_logs FROM anon;
GRANT SELECT, INSERT ON TABLE public.admin_audit_logs TO authenticated;
GRANT ALL ON TABLE public.admin_audit_logs TO service_role;
-- Source: 20261123000003_superadmin_bugfixes_audit.sql
CREATE POLICY "rls_admin_audit_logs_insert"
  ON public.admin_audit_logs FOR INSERT
TO authenticated
WITH CHECK (
  (SELECT public.has_platform_access())
  AND actor_user_id = (SELECT auth.uid())::text
  AND lower(coalesce(actor_email, '')) = lower(coalesce((SELECT auth.jwt()) ->> 'email', ''))
);
-- Source: 20261123000002_superadmin_enterprise_phase5.sql
CREATE POLICY "rls_admin_audit_logs_select"
  ON public.admin_audit_logs FOR SELECT
TO authenticated
USING ((SELECT public.has_platform_access()));

-- Table: public.platform_broadcasts
ALTER TABLE public.platform_broadcasts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.platform_broadcasts FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.platform_broadcasts TO authenticated;
GRANT ALL ON TABLE public.platform_broadcasts TO service_role;
-- Source: 20261123000001_superadmin_platform_ops.sql
CREATE POLICY "rls_platform_broadcasts_delete"
  ON public.platform_broadcasts FOR DELETE
TO authenticated
USING ((SELECT public.is_platform_superadmin()));
-- Source: 20261123000001_superadmin_platform_ops.sql
CREATE POLICY "rls_platform_broadcasts_insert"
  ON public.platform_broadcasts FOR INSERT
TO authenticated
WITH CHECK ((SELECT public.is_platform_superadmin()));
-- Source: 20261123000001_superadmin_platform_ops.sql
CREATE POLICY "rls_platform_broadcasts_select"
  ON public.platform_broadcasts FOR SELECT
TO authenticated
USING (
  (active = true AND (expires_at IS NULL OR expires_at > now()))
  OR (SELECT public.is_platform_superadmin())
);
-- Source: 20261123000001_superadmin_platform_ops.sql
CREATE POLICY "rls_platform_broadcasts_update"
  ON public.platform_broadcasts FOR UPDATE
TO authenticated
USING ((SELECT public.is_platform_superadmin()))
WITH CHECK ((SELECT public.is_platform_superadmin()));

-- Table: public.platform_alerts
ALTER TABLE public.platform_alerts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.platform_alerts FROM anon;
GRANT SELECT, INSERT, UPDATE ON TABLE public.platform_alerts TO authenticated;
GRANT ALL ON TABLE public.platform_alerts TO service_role;
-- Source: 20261123000002_superadmin_enterprise_phase5.sql
CREATE POLICY "rls_platform_alerts_insert"
  ON public.platform_alerts FOR INSERT
TO authenticated
WITH CHECK ((SELECT public.has_platform_access()));
-- Source: 20261123000002_superadmin_enterprise_phase5.sql
CREATE POLICY "rls_platform_alerts_select"
  ON public.platform_alerts FOR SELECT
TO authenticated
USING ((SELECT public.has_platform_access()));
-- Source: 20261123000002_superadmin_enterprise_phase5.sql
CREATE POLICY "rls_platform_alerts_update"
  ON public.platform_alerts FOR UPDATE
TO authenticated
USING ((SELECT public.has_platform_access()))
WITH CHECK ((SELECT public.has_platform_access()));

-- Table: public.workspace_quotas
ALTER TABLE public.workspace_quotas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.workspace_quotas FROM anon;
GRANT SELECT, INSERT, UPDATE ON TABLE public.workspace_quotas TO authenticated;
GRANT ALL ON TABLE public.workspace_quotas TO service_role;
-- Source: 20261123000002_superadmin_enterprise_phase5.sql
CREATE POLICY "rls_workspace_quotas_insert"
  ON public.workspace_quotas FOR INSERT
TO authenticated
WITH CHECK ((SELECT public.get_platform_role()) IN ('SUPERADMIN', 'BILLING_OPS'));
-- Source: 20261130000001_ronda16_security_period_locks_and_backup.sql
CREATE POLICY "rls_workspace_quotas_select"
  ON public.workspace_quotas FOR SELECT
      TO authenticated
      USING (
        (SELECT public.has_platform_access())
        OR user_id = (SELECT auth.uid())::text
        OR public.is_workspace_socio(workspace_id)
        OR EXISTS (
          SELECT 1
          FROM public.workspace_members wm
          WHERE wm.workspace_id = workspace_quotas.workspace_id
            AND wm.status = 'ACTIVO'
            AND (
              wm.user_id = (SELECT auth.uid())::text
              OR (
                wm.user_id IS NULL
                AND lower(coalesce((SELECT auth.jwt()) ->> 'email', '')) <> ''
                AND lower(wm.email) = lower(coalesce((SELECT auth.jwt()) ->> 'email', ''))
              )
            )
        )
      );
-- Source: 20261123000002_superadmin_enterprise_phase5.sql
CREATE POLICY "rls_workspace_quotas_update"
  ON public.workspace_quotas FOR UPDATE
TO authenticated
USING ((SELECT public.get_platform_role()) IN ('SUPERADMIN', 'BILLING_OPS'))
WITH CHECK ((SELECT public.get_platform_role()) IN ('SUPERADMIN', 'BILLING_OPS'));
