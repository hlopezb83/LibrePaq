-- ============================================================================
-- LIBREPAQ PRO \u2014 RONDA 16 / OLA 1: SEGURIDAD MULTI-TENANT, PERIOD LOCKS Y BACKUP v2.1
-- 100% IDEMPOTENTE
--   P0-01  despacho_deliverable_branding: CHECK scope_key + get_company_despacho_name
--   P0-04 / P1-21  has_company_role, is_workspace_socio, rls_companies_insert, company_member_access
--   P0-05  enforce_period_lock() extendido + replace_company_catalog_atomic
--   P2-01 / P2-11  delete_business_segment_atomic
--   P1-22  assign_company_access_atomic (solo service_role)
--   P1-20  restore_company_backup_atomic (poliza_pedimentos + BACKUP_ID_CONFLICT)
--   P1-23  admin_run_health_scan + rls_workspace_quotas_select
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. P0-01: despacho_deliverable_branding — limpieza de filas anómalas + CHECK scope_key
-- ----------------------------------------------------------------------------

DO $$
BEGIN
  IF to_regclass('public.despacho_deliverable_branding') IS NOT NULL THEN
    DELETE FROM public.despacho_deliverable_branding b
    WHERE NOT (
      (b.company_id IS NOT NULL AND b.scope_key = 'comp_' || b.company_id)
      OR (b.company_id IS NULL AND b.organization_id IS NOT NULL AND b.scope_key = 'org_' || b.organization_id)
    );

    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'chk_despacho_branding_scope_key'
        AND conrelid = 'public.despacho_deliverable_branding'::regclass
    ) THEN
      ALTER TABLE public.despacho_deliverable_branding
        ADD CONSTRAINT chk_despacho_branding_scope_key CHECK (
          (company_id IS NOT NULL AND scope_key = 'comp_' || company_id)
          OR (company_id IS NULL AND organization_id IS NOT NULL AND scope_key = 'org_' || organization_id)
        );
    END IF;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.get_company_despacho_name(p_company_id TEXT)
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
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

-- ----------------------------------------------------------------------------
-- 2. P0-04 / P1-21: is_workspace_socio + has_company_role + rls_companies_insert
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.is_workspace_socio(p_workspace_id TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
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

CREATE OR REPLACE FUNCTION public.has_company_role(
  p_company_id TEXT,
  p_min_role TEXT DEFAULT 'CLIENTE_LECTURA'
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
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

DO $$ BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'companies'
  ) THEN
    DROP TRIGGER IF EXISTS trg_protect_company_ownership_cols ON public.companies;
    CREATE TRIGGER trg_protect_company_ownership_cols
      BEFORE UPDATE ON public.companies
      FOR EACH ROW
      EXECUTE FUNCTION public.protect_company_ownership_cols();

    DROP POLICY IF EXISTS "rls_companies_insert" ON public.companies;
    CREATE POLICY "rls_companies_insert"
      ON public.companies AS PERMISSIVE FOR INSERT TO authenticated
      WITH CHECK (
        NOT public.is_user_suspended()
        AND public.get_platform_role() IS DISTINCT FROM 'SUPPORT_READONLY'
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
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 3. P0-04 / P1-21: rls_company_member_access_* (mismo workspace + is_workspace_socio)
-- ----------------------------------------------------------------------------

DO $$
BEGIN
  IF to_regclass('public.company_member_access') IS NOT NULL THEN
    DROP POLICY IF EXISTS "rls_company_member_access_select" ON public.company_member_access;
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

    DROP POLICY IF EXISTS "rls_company_member_access_insert" ON public.company_member_access;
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

    DROP POLICY IF EXISTS "rls_company_member_access_update" ON public.company_member_access;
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

    DROP POLICY IF EXISTS "rls_company_member_access_delete" ON public.company_member_access;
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
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 4. P0-05: enforce_period_lock() extendido + triggers en tablas adicionales
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.enforce_period_lock()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT := coalesce((SELECT auth.role()), '');
  v_bypass TEXT := coalesce(
    nullif(current_setting('app.bypass_period_lock', true), ''),
    nullif(current_setting('librepaq.bypass_period_lock', true), ''),
    ''
  );
  v_company_id TEXT;
  v_ejercicio INTEGER;
  v_periodo INTEGER;
  v_eff_date DATE;
  v_ref_date DATE;
BEGIN
  IF v_role = 'service_role' OR v_bypass = 'true' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_TABLE_NAME = 'polizas' THEN
    IF TG_OP IN ('UPDATE', 'DELETE') AND public.is_period_locked(OLD.company_id, OLD.ejercicio, OLD.periodo) THEN
      RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT y no permite cambios.', OLD.periodo, OLD.ejercicio;
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') AND public.is_period_locked(NEW.company_id, NEW.ejercicio, NEW.periodo) THEN
      RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT y no permite cambios.', NEW.periodo, NEW.ejercicio;
    END IF;
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_TABLE_NAME IN ('poliza_movements', 'poliza_cfdis') THEN
    IF TG_OP IN ('UPDATE', 'DELETE') THEN
      SELECT p.company_id, p.ejercicio, p.periodo
      INTO v_company_id, v_ejercicio, v_periodo
      FROM public.polizas p
      WHERE p.id = OLD.poliza_id
      LIMIT 1;
      IF v_company_id IS NOT NULL AND public.is_period_locked(v_company_id, v_ejercicio, v_periodo) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT y no permite cambios en pólizas vinculadas.', v_periodo, v_ejercicio;
      END IF;
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') THEN
      SELECT p.company_id, p.ejercicio, p.periodo
      INTO v_company_id, v_ejercicio, v_periodo
      FROM public.polizas p
      WHERE p.id = NEW.poliza_id
      LIMIT 1;
      IF v_company_id IS NOT NULL AND public.is_period_locked(v_company_id, v_ejercicio, v_periodo) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT y no permite cambios en pólizas vinculadas.', v_periodo, v_ejercicio;
      END IF;
    END IF;
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_TABLE_NAME = 'cfdi_documents' THEN
    IF TG_OP = 'UPDATE'
       AND OLD.poliza_id IS DISTINCT FROM NEW.poliza_id
       AND (to_jsonb(OLD) - 'poliza_id') IS NOT DISTINCT FROM (to_jsonb(NEW) - 'poliza_id') THEN
      IF OLD.poliza_id IS NOT NULL THEN
        SELECT p.company_id, p.ejercicio, p.periodo
        INTO v_company_id, v_ejercicio, v_periodo
        FROM public.polizas p
        WHERE p.id = OLD.poliza_id
        LIMIT 1;
        IF v_company_id IS NOT NULL AND public.is_period_locked(v_company_id, v_ejercicio, v_periodo) THEN
          RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% de la póliza origen está cerrado ante el SAT y no permite desvincular CFDIs.', v_periodo, v_ejercicio;
        END IF;
      END IF;
      IF NEW.poliza_id IS NOT NULL THEN
        v_company_id := NULL;
        SELECT p.company_id, p.ejercicio, p.periodo
        INTO v_company_id, v_ejercicio, v_periodo
        FROM public.polizas p
        WHERE p.id = NEW.poliza_id
        LIMIT 1;
        IF v_company_id IS NULL OR v_company_id IS DISTINCT FROM NEW.company_id THEN
          RAISE EXCEPTION 'POLIZA_COMPANY_MISMATCH: La póliza destino no existe en la empresa del CFDI.';
        END IF;
        IF v_company_id IS NOT NULL AND public.is_period_locked(v_company_id, v_ejercicio, v_periodo) THEN
          RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% de la póliza destino está cerrado ante el SAT y no permite vincular CFDIs.', v_periodo, v_ejercicio;
        END IF;
      END IF;
      RETURN NEW;
    END IF;

    IF TG_OP IN ('UPDATE', 'DELETE') THEN
      v_eff_date := CASE
        WHEN OLD.tipo_comprobante IN ('P', 'N')
             AND nullif(trim(coalesce(OLD.fecha_pago, '')), '') IS NOT NULL
             AND trim(OLD.fecha_pago) ~ '^\d{4}-\d{2}-\d{2}'
          THEN left(trim(OLD.fecha_pago), 10)::date
        WHEN (OLD.fecha AT TIME ZONE 'UTC')::time = TIME '00:00:00'
          THEN (OLD.fecha AT TIME ZONE 'UTC')::date
        ELSE (OLD.fecha AT TIME ZONE 'America/Mexico_City')::date
      END;
      v_ejercicio := EXTRACT(YEAR FROM v_eff_date)::integer;
      v_periodo := EXTRACT(MONTH FROM v_eff_date)::integer;
      IF public.is_period_locked(OLD.company_id, v_ejercicio, v_periodo) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT y no permite cambios en CFDIs.', v_periodo, v_ejercicio;
      END IF;
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE')
       AND NEW.poliza_id IS NOT NULL
       AND (TG_OP = 'INSERT' OR OLD.poliza_id IS DISTINCT FROM NEW.poliza_id)
       AND EXISTS (
         SELECT 1 FROM public.polizas p
         WHERE p.id = NEW.poliza_id AND p.company_id IS DISTINCT FROM NEW.company_id
       ) THEN
      RAISE EXCEPTION 'POLIZA_COMPANY_MISMATCH: La póliza vinculada pertenece a otra empresa.';
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') THEN
      v_eff_date := CASE
        WHEN NEW.tipo_comprobante IN ('P', 'N')
             AND nullif(trim(coalesce(NEW.fecha_pago, '')), '') IS NOT NULL
             AND trim(NEW.fecha_pago) ~ '^\d{4}-\d{2}-\d{2}'
          THEN left(trim(NEW.fecha_pago), 10)::date
        WHEN (NEW.fecha AT TIME ZONE 'UTC')::time = TIME '00:00:00'
          THEN (NEW.fecha AT TIME ZONE 'UTC')::date
        ELSE (NEW.fecha AT TIME ZONE 'America/Mexico_City')::date
      END;
      v_ejercicio := EXTRACT(YEAR FROM v_eff_date)::integer;
      v_periodo := EXTRACT(MONTH FROM v_eff_date)::integer;
      IF public.is_period_locked(NEW.company_id, v_ejercicio, v_periodo) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT y no permite cambios en CFDIs.', v_periodo, v_ejercicio;
      END IF;
    END IF;
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_TABLE_NAME = 'inventory_periods' THEN
    IF TG_OP IN ('UPDATE', 'DELETE') AND public.is_period_locked(OLD.company_id, OLD.ejercicio, OLD.periodo) THEN
      RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT y no permite cambios en inventarios.', OLD.periodo, OLD.ejercicio;
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') AND public.is_period_locked(NEW.company_id, NEW.ejercicio, NEW.periodo) THEN
      RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT y no permite cambios en inventarios.', NEW.periodo, NEW.ejercicio;
    END IF;
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_TABLE_NAME = 'tax_parameters' THEN
    IF TG_OP IN ('UPDATE', 'DELETE') THEN
      IF COALESCE(OLD.periodo, 0) = 0 THEN
        IF EXISTS (
          SELECT 1 FROM public.period_locks pl
          WHERE pl.company_id = OLD.company_id
            AND pl.ejercicio = OLD.ejercicio
            AND pl.periodo BETWEEN 1 AND 13
            AND pl.is_locked IS TRUE
        ) THEN
          RAISE EXCEPTION 'PERIOD_LOCKED: Existen periodos cerrados (1..13) en el ejercicio % y no permite cambios en parámetros fiscales.', OLD.ejercicio;
        END IF;
      ELSIF public.is_period_locked(OLD.company_id, OLD.ejercicio, OLD.periodo) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT y no permite cambios en parámetros fiscales.', OLD.periodo, OLD.ejercicio;
      END IF;
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') THEN
      IF COALESCE(NEW.periodo, 0) = 0 THEN
        IF EXISTS (
          SELECT 1 FROM public.period_locks pl
          WHERE pl.company_id = NEW.company_id
            AND pl.ejercicio = NEW.ejercicio
            AND pl.periodo BETWEEN 1 AND 13
            AND pl.is_locked IS TRUE
        ) THEN
          RAISE EXCEPTION 'PERIOD_LOCKED: Existen periodos cerrados (1..13) en el ejercicio % y no permite cambios en parámetros fiscales.', NEW.ejercicio;
        END IF;
      ELSIF public.is_period_locked(NEW.company_id, NEW.ejercicio, NEW.periodo) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT y no permite cambios en parámetros fiscales.', NEW.periodo, NEW.ejercicio;
      END IF;
    END IF;
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_TABLE_NAME = 'payroll_period_settings' THEN
    IF TG_OP IN ('UPDATE', 'DELETE') AND public.is_period_locked(OLD.company_id, OLD.ejercicio, COALESCE(OLD.periodo, 12)) THEN
      RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT y no permite cambios en nómina.', COALESCE(OLD.periodo, 12), OLD.ejercicio;
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') AND public.is_period_locked(NEW.company_id, NEW.ejercicio, COALESCE(NEW.periodo, 12)) THEN
      RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT y no permite cambios en nómina.', COALESCE(NEW.periodo, 12), NEW.ejercicio;
    END IF;
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_TABLE_NAME = 'annual_tax_snapshots' THEN
    IF TG_OP IN ('UPDATE', 'DELETE') AND (
      public.is_period_locked(OLD.company_id, OLD.ejercicio, 12)
      OR public.is_period_locked(OLD.company_id, OLD.ejercicio, 13)
    ) THEN
      RAISE EXCEPTION 'PERIOD_LOCKED: El cierre del ejercicio % (periodo 12/13) está cerrado ante el SAT y no permite cambios anuales.', OLD.ejercicio;
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') AND (
      public.is_period_locked(NEW.company_id, NEW.ejercicio, 12)
      OR public.is_period_locked(NEW.company_id, NEW.ejercicio, 13)
    ) THEN
      RAISE EXCEPTION 'PERIOD_LOCKED: El cierre del ejercicio % (periodo 12/13) está cerrado ante el SAT y no permite cambios anuales.', NEW.ejercicio;
    END IF;
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_TABLE_NAME IN ('bank_statement_lines', 'bank_reconciliation_closures') THEN
    IF TG_OP IN ('UPDATE', 'DELETE') AND public.is_period_locked(OLD.company_id, OLD.ejercicio, OLD.periodo) THEN
      RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% est\u00E1 cerrado ante el SAT y no permite cambios en conciliaci\u00F3n bancaria.', OLD.periodo, OLD.ejercicio;
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') AND public.is_period_locked(NEW.company_id, NEW.ejercicio, NEW.periodo) THEN
      RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% est\u00E1 cerrado ante el SAT y no permite cambios en conciliaci\u00F3n bancaria.', NEW.periodo, NEW.ejercicio;
    END IF;
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_TABLE_NAME = 'bank_statement_matches' THEN
    IF TG_OP IN ('UPDATE', 'DELETE') THEN
      v_ejercicio := NULL;
      SELECT l.ejercicio, l.periodo INTO v_ejercicio, v_periodo
      FROM public.bank_statement_lines l
      WHERE l.id = OLD.bank_line_id AND l.company_id = OLD.company_id
      LIMIT 1;
      IF v_ejercicio IS NOT NULL AND public.is_period_locked(OLD.company_id, v_ejercicio, v_periodo) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% est\u00E1 cerrado ante el SAT y no permite cambios en conciliaciones.', v_periodo, v_ejercicio;
      END IF;
      v_ejercicio := NULL;
      SELECT p.ejercicio, p.periodo INTO v_ejercicio, v_periodo
      FROM public.polizas p
      WHERE p.id = OLD.poliza_id AND p.company_id = OLD.company_id
      LIMIT 1;
      IF v_ejercicio IS NOT NULL AND public.is_period_locked(OLD.company_id, v_ejercicio, v_periodo) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% de la p\u00F3liza conciliada est\u00E1 cerrado ante el SAT.', v_periodo, v_ejercicio;
      END IF;
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') THEN
      v_ejercicio := NULL;
      SELECT l.ejercicio, l.periodo INTO v_ejercicio, v_periodo
      FROM public.bank_statement_lines l
      WHERE l.id = NEW.bank_line_id AND l.company_id = NEW.company_id
      LIMIT 1;
      IF v_ejercicio IS NOT NULL AND public.is_period_locked(NEW.company_id, v_ejercicio, v_periodo) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% est\u00E1 cerrado ante el SAT y no permite cambios en conciliaciones.', v_periodo, v_ejercicio;
      END IF;
      v_ejercicio := NULL;
      SELECT p.ejercicio, p.periodo INTO v_ejercicio, v_periodo
      FROM public.polizas p
      WHERE p.id = NEW.poliza_id AND p.company_id = NEW.company_id
      LIMIT 1;
      IF v_ejercicio IS NOT NULL AND public.is_period_locked(NEW.company_id, v_ejercicio, v_periodo) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% de la p\u00F3liza conciliada est\u00E1 cerrado ante el SAT.', v_periodo, v_ejercicio;
      END IF;
    END IF;
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_TABLE_NAME = 'fixed_assets' THEN
    IF TG_OP IN ('UPDATE', 'DELETE') THEN
      v_ref_date := nullif(left(trim(coalesce(OLD.fecha_adquisicion::text, '')), 10), '')::date;
      IF v_ref_date IS NOT NULL AND public.is_period_locked(
        OLD.company_id, EXTRACT(YEAR FROM v_ref_date)::integer, EXTRACT(MONTH FROM v_ref_date)::integer
      ) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo de adquisici\u00F3n del activo fijo est\u00E1 cerrado ante el SAT y no permite cambios.';
      END IF;
      v_ref_date := nullif(left(trim(coalesce(OLD.fecha_baja::text, '')), 10), '')::date;
      IF v_ref_date IS NOT NULL AND public.is_period_locked(
        OLD.company_id, EXTRACT(YEAR FROM v_ref_date)::integer, EXTRACT(MONTH FROM v_ref_date)::integer
      ) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo de baja del activo fijo est\u00E1 cerrado ante el SAT y no permite cambios.';
      END IF;
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') THEN
      v_ref_date := nullif(left(trim(coalesce(NEW.fecha_adquisicion::text, '')), 10), '')::date;
      IF v_ref_date IS NOT NULL AND public.is_period_locked(
        NEW.company_id, EXTRACT(YEAR FROM v_ref_date)::integer, EXTRACT(MONTH FROM v_ref_date)::integer
      ) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo de adquisici\u00F3n del activo fijo est\u00E1 cerrado ante el SAT y no permite cambios.';
      END IF;
      v_ref_date := nullif(left(trim(coalesce(NEW.fecha_baja::text, '')), 10), '')::date;
      IF v_ref_date IS NOT NULL AND public.is_period_locked(
        NEW.company_id, EXTRACT(YEAR FROM v_ref_date)::integer, EXTRACT(MONTH FROM v_ref_date)::integer
      ) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo de baja del activo fijo est\u00E1 cerrado ante el SAT y no permite cambios.';
      END IF;
    END IF;
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_TABLE_NAME = 'fiscal_loss_carryforwards' THEN
    -- INSERT/DELETE o cambio del a\u00F1o/monto original: el cierre anual (12/13) del a\u00F1o de origen congela la p\u00E9rdida.
    IF TG_OP IN ('DELETE')
       OR (TG_OP = 'UPDATE' AND (
         OLD.loss_year IS DISTINCT FROM NEW.loss_year
         OR OLD.original_amount IS DISTINCT FROM NEW.original_amount
       )) THEN
      IF public.is_period_locked(OLD.company_id, OLD.loss_year, 12)
         OR public.is_period_locked(OLD.company_id, OLD.loss_year, 13) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El ejercicio % est\u00E1 cerrado ante el SAT y no permite alterar p\u00E9rdidas fiscales de ese a\u00F1o.', OLD.loss_year;
      END IF;
    END IF;
    IF TG_OP = 'INSERT'
       OR (TG_OP = 'UPDATE' AND (
         OLD.loss_year IS DISTINCT FROM NEW.loss_year
         OR OLD.original_amount IS DISTINCT FROM NEW.original_amount
       )) THEN
      IF public.is_period_locked(NEW.company_id, NEW.loss_year, 12)
         OR public.is_period_locked(NEW.company_id, NEW.loss_year, 13) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El ejercicio % est\u00E1 cerrado ante el SAT y no permite alterar p\u00E9rdidas fiscales de ese a\u00F1o.', NEW.loss_year;
      END IF;
    END IF;
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_TABLE_NAME = 'accounts' THEN
    IF TG_OP = 'INSERT' THEN
      IF coalesce(NEW.initial_balance, 0) <> 0 AND EXISTS (
        SELECT 1 FROM public.period_locks pl
        WHERE pl.company_id = NEW.company_id AND pl.is_locked IS TRUE
      ) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: Existen periodos cerrados y no se permiten saldos iniciales nuevos en el cat\u00E1logo.';
      END IF;
    ELSIF TG_OP = 'UPDATE' THEN
      IF (
        OLD.initial_balance IS DISTINCT FROM NEW.initial_balance
        OR OLD.nature IS DISTINCT FROM NEW.nature
        OR OLD.code IS DISTINCT FROM NEW.code
        OR OLD.type IS DISTINCT FROM NEW.type
      ) AND EXISTS (
        SELECT 1 FROM public.period_locks pl
        WHERE pl.company_id = NEW.company_id AND pl.is_locked IS TRUE
      ) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: Existen periodos cerrados y no se permite alterar saldo inicial, naturaleza, c\u00F3digo o tipo de cuentas.';
      END IF;
    ELSIF TG_OP = 'DELETE' THEN
      IF EXISTS (
        SELECT 1 FROM public.period_locks pl
        WHERE pl.company_id = OLD.company_id AND pl.is_locked IS TRUE
      ) AND (
        coalesce(OLD.initial_balance, 0) <> 0
        OR EXISTS (
          SELECT 1
          FROM public.poliza_movements m
          JOIN public.polizas p ON p.id = m.poliza_id
          JOIN public.period_locks pl2
            ON pl2.company_id = p.company_id
           AND pl2.ejercicio = p.ejercicio
           AND pl2.periodo = p.periodo
           AND pl2.is_locked IS TRUE
          WHERE p.company_id = OLD.company_id
            AND m.account_id = OLD.id
        )
      ) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: Existen periodos cerrados y la cuenta tiene saldo inicial o movimientos en periodos cerrados.';
      END IF;
    END IF;
    RETURN COALESCE(NEW, OLD);
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_period_lock() FROM PUBLIC, anon;

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'bank_statement_lines',
    'bank_statement_matches',
    'bank_reconciliation_closures',
    'fixed_assets',
    'fiscal_loss_carryforwards',
    'accounts'
  ] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', 'trg_enforce_period_lock_' || t, t);
      EXECUTE format(
        'CREATE TRIGGER %I BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.enforce_period_lock()',
        'trg_enforce_period_lock_' || t,
        t
      );
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.company_has_locked_period(p_company_id TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $fn$
BEGIN
  IF p_company_id IS NULL OR trim(p_company_id) = '' THEN
    RETURN FALSE;
  END IF;
  IF coalesce((SELECT auth.role()), '') <> 'service_role'
     AND NOT public.has_company_role(p_company_id, 'CLIENTE_LECTURA') THEN
    RETURN FALSE;
  END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.period_locks pl
    WHERE pl.company_id = p_company_id AND pl.is_locked IS TRUE
  );
END;
$fn$;

REVOKE ALL ON FUNCTION public.company_has_locked_period(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.company_has_locked_period(TEXT) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.replace_company_catalog_atomic(
  p_company_id TEXT,
  p_accounts JSONB
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_role TEXT := coalesce((SELECT auth.role()), '');
  v_inserted_count INTEGER := 0;
BEGIN
  IF p_company_id IS NULL OR trim(p_company_id) = '' THEN
    RAISE EXCEPTION 'INVALID_COMPANY_ID: El identificador de empresa es obligatorio.';
  END IF;

  IF jsonb_typeof(p_accounts) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_CATALOG_PAYLOAD: p_accounts debe ser un arreglo JSONB.';
  END IF;

  IF v_role <> 'service_role' AND NOT public.has_company_role(p_company_id, 'CONTADOR') THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Se requiere rol CONTADOR o superior para reemplazar el catálogo.';
  END IF;

  IF v_role <> 'service_role' AND public.company_has_locked_period(p_company_id) THEN
    RAISE EXCEPTION 'PERIOD_LOCKED: Existen periodos cerrados ante el SAT; no se puede reemplazar el catálogo de cuentas.';
  END IF;

  IF EXISTS (SELECT 1 FROM public.polizas WHERE company_id = p_company_id) THEN
    RAISE EXCEPTION 'CATALOG_REPLACE_BLOCKED: No se puede reemplazar el catálogo porque existen pólizas registradas.';
  END IF;

  IF EXISTS (SELECT 1 FROM public.bank_statement_lines WHERE company_id = p_company_id) THEN
    RAISE EXCEPTION 'CATALOG_REPLACE_BLOCKED: No se puede reemplazar el catálogo porque existen estados de cuenta bancarios registrados.';
  END IF;

  DELETE FROM public.accounts WHERE company_id = p_company_id;

  IF jsonb_array_length(p_accounts) > 0 THEN
    INSERT INTO public.accounts (
      id, company_id, code, name, parent_code, type, nature, level,
      is_affectable, sat_group_code, currency, initial_balance
    )
    SELECT
      coalesce(nullif(trim(coalesce(a ->> 'id', '')), ''), p_company_id || '_' || trim(a ->> 'code')),
      p_company_id,
      trim(a ->> 'code'),
      coalesce(a ->> 'name', ''),
      nullif(trim(coalesce(a ->> 'parentCode', '')), ''),
      coalesce(nullif(trim(coalesce(a ->> 'type', '')), ''), 'ACTIVO'),
      coalesce(nullif(trim(coalesce(a ->> 'nature', '')), ''), 'DEUDORA'),
      coalesce(nullif(trim(coalesce(a ->> 'level', '')), '')::integer, 3),
      coalesce((a ->> 'isAffectable')::boolean, TRUE),
      coalesce(nullif(trim(coalesce(a ->> 'satGroupCode', '')), ''), '100'),
      coalesce(nullif(trim(coalesce(a ->> 'currency', '')), ''), 'MXN'),
      coalesce(nullif(trim(coalesce(a ->> 'initialBalance', '')), '')::numeric, 0)
    FROM jsonb_array_elements(p_accounts) AS a
    WHERE nullif(trim(coalesce(a ->> 'code', '')), '') IS NOT NULL;

    GET DIAGNOSTICS v_inserted_count = ROW_COUNT;
  END IF;

  RETURN v_inserted_count;
END;
$$;

REVOKE ALL ON FUNCTION public.replace_company_catalog_atomic(TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.replace_company_catalog_atomic(TEXT, JSONB) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 5. P2-01 / P2-11: delete_business_segment_atomic (SECURITY INVOKER)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.delete_business_segment_atomic(
  p_company_id TEXT,
  p_segment_id TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_role TEXT := coalesce((SELECT auth.role()), '');
  v_deleted INTEGER := 0;
BEGIN
  IF p_company_id IS NULL OR trim(p_company_id) = '' THEN
    RAISE EXCEPTION 'INVALID_COMPANY_ID: El identificador de empresa es obligatorio.';
  END IF;
  IF p_segment_id IS NULL OR trim(p_segment_id) = '' THEN
    RAISE EXCEPTION 'INVALID_SEGMENT_ID: El identificador del segmento es obligatorio.';
  END IF;

  IF v_role <> 'service_role' AND NOT public.has_company_role(p_company_id, 'AUXILIAR') THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Se requiere rol AUXILIAR o superior para eliminar segmentos.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (
      SELECT DISTINCT p.ejercicio, p.periodo
      FROM public.poliza_movements m
      JOIN public.polizas p ON p.id = m.poliza_id
      WHERE p.company_id = p_company_id
        AND m.business_segment_id = p_segment_id
    ) x
    WHERE public.is_period_locked(p_company_id, x.ejercicio, x.periodo)
  ) THEN
    RAISE EXCEPTION 'PERIOD_LOCKED: El segmento tiene movimientos en periodos cerrados ante el SAT y no puede eliminarse.';
  END IF;

  UPDATE public.poliza_movements m
  SET business_segment_id = NULL
  WHERE m.business_segment_id = p_segment_id
    AND m.poliza_id IN (SELECT p.id FROM public.polizas p WHERE p.company_id = p_company_id);

  DELETE FROM public.business_segments
  WHERE id = p_segment_id AND company_id = p_company_id;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;

  RETURN v_deleted > 0;
END;
$$;

REVOKE ALL ON FUNCTION public.delete_business_segment_atomic(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_business_segment_atomic(TEXT, TEXT) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 6. P1-22: assign_company_access_atomic (solo service_role)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.assign_company_access_atomic(
  p_workspace_id TEXT,
  p_member_id TEXT,
  p_company_ids TEXT[],
  p_role_override TEXT DEFAULT NULL
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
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

-- ----------------------------------------------------------------------------
-- 7. P1-20: restore_company_backup_atomic (poliza_pedimentos + BACKUP_ID_CONFLICT)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.restore_company_backup_atomic(p_payload JSONB)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid TEXT := (SELECT auth.uid())::text;
  v_role TEXT := coalesce((SELECT auth.role()), '');
  v_comp JSONB := coalesce(p_payload -> 'company', '{}'::jsonb);
  v_company_id TEXT := trim(coalesce(v_comp ->> 'id', ''));
  v_rfc TEXT := upper(trim(coalesce(v_comp ->> 'rfc', '')));
  v_exists BOOLEAN := FALSE;
  v_owner_id TEXT;
  v_org_id TEXT;
  v_req_org_id TEXT := nullif(trim(coalesce(v_comp ->> 'organizationId', '')), '');
  v_branding JSONB;
  v_chk RECORD;
  v_conflict BOOLEAN := FALSE;
  v_ped_has_company BOOLEAN := FALSE;
  v_ped_rows JSONB;
BEGIN
  IF v_role <> 'service_role' AND v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Debes iniciar sesión para restaurar una empresa.';
  END IF;

  IF v_role <> 'service_role' AND public.is_user_suspended() THEN
    RAISE EXCEPTION 'USER_SUSPENDED';
  END IF;

  IF v_role <> 'service_role' AND public.get_platform_role() = 'SUPPORT_READONLY' THEN
    RAISE EXCEPTION 'FORBIDDEN_READONLY: El rol de soporte de solo lectura no puede restaurar respaldos.';
  END IF;

  IF v_company_id = '' OR v_rfc = '' THEN
    RAISE EXCEPTION 'INVALID_BACKUP_BUNDLE: El respaldo carece de id o rfc de empresa.';
  END IF;

  SELECT EXISTS (SELECT 1 FROM public.companies WHERE id = v_company_id) INTO v_exists;

  IF v_exists THEN
    IF NOT (
      v_role = 'service_role'
      OR public.is_platform_superadmin()
      OR public.has_company_role(v_company_id, 'SOCIO')
    ) THEN
      RAISE EXCEPTION 'UNAUTHORIZED: Solo el propietario o Socio puede restaurar esta empresa.';
    END IF;
    SELECT user_id, organization_id INTO v_owner_id, v_org_id
    FROM public.companies
    WHERE id = v_company_id;

    IF v_org_id IS NULL AND v_req_org_id IS NOT NULL THEN
      IF v_role = 'service_role' OR public.is_platform_superadmin()
         OR v_req_org_id = ('ws_' || left(v_uid, 8))
         OR public.is_workspace_socio(v_req_org_id)
         OR EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = v_req_org_id AND o.owner_user_id = v_uid) THEN
        v_org_id := v_req_org_id;
      END IF;
    END IF;
    IF v_org_id IS NULL AND v_owner_id IS NOT NULL AND v_owner_id <> 'demo' THEN
      v_org_id := 'ws_' || left(v_owner_id, 8);
    END IF;
  ELSE
    v_owner_id := coalesce(nullif(trim(v_comp ->> 'userId'), ''), v_uid);
    IF v_role <> 'service_role' AND NOT public.is_platform_superadmin() AND v_owner_id <> v_uid THEN
      v_owner_id := v_uid;
    END IF;

    v_org_id := coalesce(v_req_org_id, CASE WHEN v_uid IS NOT NULL THEN 'ws_' || left(v_uid, 8) ELSE NULL END);
    IF v_role <> 'service_role' AND NOT public.is_platform_superadmin() AND v_org_id IS NOT NULL THEN
      IF NOT (
        v_org_id = v_uid
        OR v_org_id = ('ws_' || left(v_uid, 8))
        OR public.is_workspace_socio(v_org_id)
        OR EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = v_org_id AND o.owner_user_id = v_uid)
      ) THEN
        v_org_id := 'ws_' || left(v_uid, 8);
      END IF;
    END IF;
  END IF;

  -- P1-20: abortar si alg\u00FAn ID entrante ya pertenece a otra empresa (sin sobrescribir ni filtrar datos ajenos)
  FOR v_chk IN
    SELECT x.tbl, x.jkey, x.idk
    FROM (VALUES
      ('accounts', 'accounts', 'id'),
      ('polizas', 'polizas', 'id'),
      ('cfdi_documents', 'cfdis', 'id'),
      ('third_parties', 'thirdParties', 'id'),
      ('fixed_assets', 'fixedAssets', 'id'),
      ('accounting_rules', 'accountingRules', 'id'),
      ('annual_tax_snapshots', 'annualTaxSnapshots', 'id'),
      ('inventory_periods', 'inventoryPeriods', 'id'),
      ('poliza_templates', 'polizaTemplates', 'id'),
      ('business_segments', 'businessSegments', 'id'),
      ('fiscal_loss_carryforwards', 'fiscalLossCarryforwards', 'id'),
      ('bank_statement_lines', 'bankStatementLines', 'id'),
      ('bank_statement_matches', 'bankStatementMatches', 'id'),
      ('bank_reconciliation_closures', 'bankReconciliationClosures', 'id'),
      ('poliza_cfdis', 'polizaCfdis', 'id')
    ) AS x(tbl, jkey, idk)
  LOOP
    IF to_regclass('public.' || v_chk.tbl) IS NOT NULL
       AND jsonb_typeof(p_payload -> v_chk.jkey) = 'array' THEN
      EXECUTE format(
        'SELECT EXISTS (SELECT 1 FROM public.%I t WHERE t.company_id IS DISTINCT FROM $1 AND t.id IN (SELECT nullif(trim(e ->> %L), '''') FROM jsonb_array_elements($2) AS e))',
        v_chk.tbl,
        v_chk.idk
      ) INTO v_conflict USING v_company_id, p_payload -> v_chk.jkey;
      IF v_conflict THEN
        RAISE EXCEPTION 'BACKUP_ID_CONFLICT: El respaldo contiene identificadores (%) que pertenecen a otra empresa. Restauraci\u00F3n abortada.', v_chk.tbl;
      END IF;
    END IF;
  END LOOP;

  IF jsonb_typeof(p_payload -> 'polizas') = 'array' THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.poliza_movements m
      JOIN public.polizas p ON p.id = m.poliza_id
      WHERE p.company_id IS DISTINCT FROM v_company_id
        AND m.id IN (
          SELECT nullif(trim(mv ->> 'id'), '')
          FROM jsonb_array_elements(p_payload -> 'polizas') AS pl,
               jsonb_array_elements(coalesce(pl -> 'movements', '[]'::jsonb)) AS mv
        )
    ) INTO v_conflict;
    IF v_conflict THEN
      RAISE EXCEPTION 'BACKUP_ID_CONFLICT: El respaldo contiene movimientos (poliza_movements) que pertenecen a otra empresa. Restauraci\u00F3n abortada.';
    END IF;
  END IF;

  PERFORM set_config('librepaq.bypass_period_lock', 'true', true);
  PERFORM set_config('app.bypass_period_lock', 'true', true);
  PERFORM set_config('librepaq.bypass_quotas', 'true', true);

  INSERT INTO public.companies (
    id, name, rfc, regimen_fiscal, codigo_postal, mask_format,
    current_year, current_period, created_at, user_id, organization_id
  )
  VALUES (
    v_company_id,
    coalesce(nullif(v_comp ->> 'name', ''), 'Empresa Restaurada'),
    v_rfc,
    coalesce(nullif(v_comp ->> 'regimenFiscal', ''), '601 - General de Ley Personas Morales'),
    coalesce(nullif(v_comp ->> 'codigoPostal', ''), '06600'),
    coalesce(nullif(v_comp ->> 'maskFormat', ''), 'XXX-XX-XXX'),
    coalesce((v_comp ->> 'currentYear')::integer, 2026),
    coalesce((v_comp ->> 'currentPeriod')::integer, 1),
    coalesce(nullif(v_comp ->> 'createdAt', '')::timestamptz, now()),
    v_owner_id,
    v_org_id
  )
  ON CONFLICT (id) DO UPDATE SET
    name = EXCLUDED.name,
    rfc = EXCLUDED.rfc,
    regimen_fiscal = EXCLUDED.regimen_fiscal,
    codigo_postal = EXCLUDED.codigo_postal,
    mask_format = EXCLUDED.mask_format,
    current_year = EXCLUDED.current_year,
    current_period = EXCLUDED.current_period;

  DELETE FROM public.bank_reconciliation_closures WHERE company_id = v_company_id;
  DELETE FROM public.despacho_deliverable_branding WHERE company_id = v_company_id;
  DELETE FROM public.bank_statement_matches WHERE company_id = v_company_id;
  DELETE FROM public.poliza_cfdis WHERE company_id = v_company_id;
  IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'poliza_pedimentos') THEN
    DELETE FROM public.poliza_pedimentos WHERE poliza_id IN (SELECT id FROM public.polizas WHERE company_id = v_company_id);
  END IF;
  DELETE FROM public.poliza_movements WHERE poliza_id IN (SELECT id FROM public.polizas WHERE company_id = v_company_id);
  DELETE FROM public.polizas WHERE company_id = v_company_id;
  DELETE FROM public.bank_statement_lines WHERE company_id = v_company_id;
  DELETE FROM public.cfdi_documents WHERE company_id = v_company_id;
  DELETE FROM public.fixed_assets WHERE company_id = v_company_id;
  DELETE FROM public.third_parties WHERE company_id = v_company_id;
  DELETE FROM public.period_locks WHERE company_id = v_company_id;
  DELETE FROM public.tax_parameters WHERE company_id = v_company_id;
  DELETE FROM public.accounting_rules WHERE company_id = v_company_id;
  DELETE FROM public.annual_tax_snapshots WHERE company_id = v_company_id;
  DELETE FROM public.inventory_periods WHERE company_id = v_company_id;
  DELETE FROM public.payroll_period_settings WHERE company_id = v_company_id;
  DELETE FROM public.poliza_templates WHERE company_id = v_company_id;
  DELETE FROM public.business_segments WHERE company_id = v_company_id;
  DELETE FROM public.custom_inpc_entries WHERE company_id = v_company_id;
  DELETE FROM public.fiscal_loss_carryforwards WHERE company_id = v_company_id;
  DELETE FROM public.accounts WHERE company_id = v_company_id;

  IF jsonb_typeof(p_payload -> 'accounts') = 'array' AND jsonb_array_length(p_payload -> 'accounts') > 0 THEN
    INSERT INTO public.accounts (
      id, company_id, code, name, parent_code, type, nature, level,
      is_affectable, sat_group_code, currency, initial_balance
    )
    SELECT
      coalesce(nullif(a ->> 'id', ''), 'acc_' || substr(md5(v_company_id || ':' || (a ->> 'code')), 1, 16)),
      v_company_id,
      a ->> 'code',
      coalesce(a ->> 'name', ''),
      nullif(a ->> 'parentCode', ''),
      coalesce(a ->> 'type', 'ACTIVO'),
      coalesce(a ->> 'nature', 'DEUDORA'),
      coalesce((a ->> 'level')::integer, 3),
      coalesce((a ->> 'isAffectable')::boolean, TRUE),
      coalesce(nullif(a ->> 'satGroupCode', ''), '100'),
      coalesce(nullif(a ->> 'currency', ''), 'MXN'),
      coalesce((a ->> 'initialBalance')::numeric, 0)
    FROM jsonb_array_elements(p_payload -> 'accounts') AS a
    ON CONFLICT (company_id, code) DO UPDATE SET
      name = EXCLUDED.name,
      parent_code = EXCLUDED.parent_code,
      type = EXCLUDED.type,
      nature = EXCLUDED.nature,
      level = EXCLUDED.level,
      is_affectable = EXCLUDED.is_affectable,
      sat_group_code = EXCLUDED.sat_group_code,
      currency = EXCLUDED.currency,
      initial_balance = EXCLUDED.initial_balance;
  END IF;

  IF jsonb_typeof(p_payload -> 'businessSegments') = 'array' AND jsonb_array_length(p_payload -> 'businessSegments') > 0 THEN
    INSERT INTO public.business_segments (
      id, company_id, code, name, parent_id, is_active, created_at, updated_at
    )
    SELECT
      bs ->> 'id',
      v_company_id,
      bs ->> 'code',
      coalesce(bs ->> 'name', ''),
      nullif(bs ->> 'parentId', ''),
      coalesce((bs ->> 'isActive')::boolean, TRUE),
      coalesce(nullif(bs ->> 'createdAt', '')::timestamptz, now()),
      coalesce(nullif(bs ->> 'updatedAt', '')::timestamptz, now())
    FROM jsonb_array_elements(p_payload -> 'businessSegments') AS bs
    ON CONFLICT (company_id, code) DO UPDATE SET
      name = EXCLUDED.name,
      parent_id = EXCLUDED.parent_id,
      is_active = EXCLUDED.is_active,
      updated_at = EXCLUDED.updated_at;
  END IF;

  IF jsonb_typeof(p_payload -> 'taxParameters') = 'array' AND jsonb_array_length(p_payload -> 'taxParameters') > 0 THEN
    INSERT INTO public.tax_parameters (
      company_id, ejercicio, periodo, coeficiente_utilidad,
      perdidas_fiscales_pendientes, pagos_provisionales_anteriores,
      saldo_favor_iva_anterior, tipo_cambio_dof_cierre, ptu_pagada_ejercicio
    )
    SELECT
      v_company_id,
      coalesce((tp ->> 'ejercicio')::integer, coalesce((v_comp ->> 'currentYear')::integer, 2026)),
      coalesce((tp ->> 'periodo')::integer, 0),
      coalesce((tp ->> 'coeficienteUtilidad')::numeric, 0),
      coalesce((tp ->> 'perdidasFiscalesPendientes')::numeric, 0),
      coalesce((tp ->> 'pagosProvisionalesAnteriores')::numeric, 0),
      coalesce((tp ->> 'saldoFavorIvaAnterior')::numeric, 0),
      coalesce((tp ->> 'tipoCambioDofCierre')::numeric, 0),
      coalesce((tp ->> 'ptuPagadaEjercicio')::numeric, 0)
    FROM jsonb_array_elements(p_payload -> 'taxParameters') AS tp
    ON CONFLICT (company_id, ejercicio, periodo) DO UPDATE SET
      coeficiente_utilidad = EXCLUDED.coeficiente_utilidad,
      perdidas_fiscales_pendientes = EXCLUDED.perdidas_fiscales_pendientes,
      pagos_provisionales_anteriores = EXCLUDED.pagos_provisionales_anteriores,
      saldo_favor_iva_anterior = EXCLUDED.saldo_favor_iva_anterior,
      tipo_cambio_dof_cierre = EXCLUDED.tipo_cambio_dof_cierre,
      ptu_pagada_ejercicio = EXCLUDED.ptu_pagada_ejercicio;
  END IF;

  IF jsonb_typeof(p_payload -> 'polizas') = 'array' AND jsonb_array_length(p_payload -> 'polizas') > 0 THEN
    INSERT INTO public.polizas (
      id, company_id, tipo, folio, fecha, ejercicio, periodo,
      concepto, cfdi_uuid, origin, created_at
    )
    SELECT
      p ->> 'id',
      v_company_id,
      p ->> 'tipo',
      (p ->> 'folio')::integer,
      (p ->> 'fecha')::timestamptz,
      (p ->> 'ejercicio')::integer,
      (p ->> 'periodo')::integer,
      coalesce(p ->> 'concepto', ''),
      nullif(p ->> 'cfdiUuid', ''),
      coalesce(nullif(p ->> 'origin', ''), 'MANUAL'),
      coalesce(nullif(p ->> 'createdAt', '')::timestamptz, now())
    FROM jsonb_array_elements(p_payload -> 'polizas') AS p;

    INSERT INTO public.poliza_movements (
      id, poliza_id, account_id, account_code, account_name,
      referencia, concepto, cargo, abono, cfdi_uuid,
      payment_method_sat, bank_code_ori, account_ori, bank_code_dest,
      account_dest, beneficiary_name, beneficiary_rfc, cheque_num, business_segment_id
    )
    SELECT
      m ->> 'id',
      p ->> 'id',
      m ->> 'accountId',
      coalesce(m ->> 'accountCode', ''),
      coalesce(m ->> 'accountName', ''),
      coalesce(m ->> 'referencia', ''),
      coalesce(m ->> 'concepto', ''),
      coalesce((m ->> 'cargo')::numeric, 0),
      coalesce((m ->> 'abono')::numeric, 0),
      nullif(m ->> 'cfdiUuid', ''),
      nullif(m ->> 'paymentMethodSat', ''),
      nullif(m ->> 'bankCodeOri', ''),
      nullif(m ->> 'accountOri', ''),
      nullif(m ->> 'bankCodeDest', ''),
      nullif(m ->> 'accountDest', ''),
      nullif(m ->> 'beneficiaryName', ''),
      nullif(m ->> 'beneficiaryRfc', ''),
      nullif(m ->> 'chequeNum', ''),
      nullif(m ->> 'businessSegmentId', '')
    FROM jsonb_array_elements(p_payload -> 'polizas') AS p,
         jsonb_array_elements(coalesce(p -> 'movements', '[]'::jsonb)) AS m;

    INSERT INTO public.poliza_cfdis (id, company_id, poliza_id, cfdi_uuid)
    SELECT
      'pc_' || substr(md5((p ->> 'id') || ':' || upper(trim(u.val))), 1, 20),
      v_company_id,
      p ->> 'id',
      upper(trim(u.val))
    FROM jsonb_array_elements(p_payload -> 'polizas') AS p
    CROSS JOIN LATERAL (
      SELECT nullif(p ->> 'cfdiUuid', '') AS val
      UNION
      SELECT nullif(m ->> 'cfdiUuid', '') AS val
      FROM jsonb_array_elements(coalesce(p -> 'movements', '[]'::jsonb)) AS m
      UNION
      SELECT jsonb_array_elements_text(coalesce(p -> 'cfdiUuids', '[]'::jsonb)) AS val
    ) AS u
    WHERE u.val IS NOT NULL AND trim(u.val) <> ''
    ON CONFLICT (poliza_id, cfdi_uuid) DO NOTHING;
  END IF;

  -- P1-20: poliza_pedimentos (solo si la tabla existe; esquema agn\u00F3stico por nombres de columna snake_case)
  IF to_regclass('public.poliza_pedimentos') IS NOT NULL
     AND jsonb_typeof(p_payload -> 'polizaPedimentos') = 'array'
     AND jsonb_array_length(p_payload -> 'polizaPedimentos') > 0 THEN
    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'poliza_pedimentos' AND column_name = 'company_id'
    ) INTO v_ped_has_company;

    SELECT coalesce(jsonb_agg(
      CASE WHEN v_ped_has_company THEN e || jsonb_build_object('company_id', v_company_id) ELSE e END
    ), '[]'::jsonb)
    INTO v_ped_rows
    FROM jsonb_array_elements(p_payload -> 'polizaPedimentos') AS e
    WHERE jsonb_typeof(e) = 'object'
      AND (e ->> 'poliza_id') IN (SELECT id FROM public.polizas WHERE company_id = v_company_id);

    IF jsonb_array_length(v_ped_rows) > 0 THEN
      EXECUTE 'INSERT INTO public.poliza_pedimentos SELECT r.* FROM jsonb_populate_recordset(NULL::public.poliza_pedimentos, $1) AS r ON CONFLICT DO NOTHING'
      USING v_ped_rows;
    END IF;
  END IF;

  IF jsonb_typeof(p_payload -> 'polizaCfdis') = 'array' AND jsonb_array_length(p_payload -> 'polizaCfdis') > 0 THEN
    INSERT INTO public.poliza_cfdis (id, company_id, poliza_id, cfdi_uuid, created_at)
    SELECT
      coalesce(nullif(pc ->> 'id', ''), 'pc_' || substr(md5((pc ->> 'polizaId') || ':' || upper(trim(pc ->> 'cfdiUuid'))), 1, 20)),
      v_company_id,
      pc ->> 'polizaId',
      upper(trim(pc ->> 'cfdiUuid')),
      coalesce(nullif(pc ->> 'createdAt', '')::timestamptz, now())
    FROM jsonb_array_elements(p_payload -> 'polizaCfdis') AS pc
    WHERE nullif(trim(pc ->> 'polizaId'), '') IS NOT NULL
      AND nullif(trim(pc ->> 'cfdiUuid'), '') IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.polizas p
        WHERE p.id = (pc ->> 'polizaId') AND p.company_id = v_company_id
      )
    ON CONFLICT (poliza_id, cfdi_uuid) DO NOTHING;
  END IF;

  IF jsonb_typeof(p_payload -> 'cfdis') = 'array' AND jsonb_array_length(p_payload -> 'cfdis') > 0 THEN
    INSERT INTO public.cfdi_documents (
      id, company_id, uuid, fecha, fecha_pago, tipo_comprobante, direction, serie, folio,
      emisor_rfc, emisor_nombre, receptor_rfc, receptor_nombre, concepto_principal,
      clave_prod_serv, moneda, tipo_cambio, subtotal, descuento, iva_trasladado,
      isr_retenido, iva_retenido, total, metodo_pago, forma_pago, uso_cfdi,
      uuid_relacionado, status_sat, validacion_efos, es_cancelable, estatus_cancelacion,
      poliza_id, deductible_pct, is_foreign_no_cfdi, tax_breakdown, related_docs, xml_raw, created_at
    )
    SELECT
      c ->> 'id',
      v_company_id,
      c ->> 'uuid',
      (c ->> 'fecha')::timestamptz,
      nullif(c ->> 'fechaPago', ''),
      c ->> 'tipoComprobante',
      c ->> 'direction',
      coalesce(c ->> 'serie', ''),
      coalesce(c ->> 'folio', ''),
      c ->> 'emisorRfc',
      c ->> 'emisorNombre',
      c ->> 'receptorRfc',
      c ->> 'receptorNombre',
      coalesce(c ->> 'conceptoPrincipal', ''),
      coalesce(nullif(c ->> 'claveProdServ', ''), '01010101'),
      coalesce(nullif(c ->> 'moneda', ''), 'MXN'),
      coalesce((c ->> 'tipoCambio')::numeric, 1),
      coalesce((c ->> 'subtotal')::numeric, 0),
      coalesce((c ->> 'descuento')::numeric, 0),
      coalesce((c ->> 'ivaTrasladado')::numeric, 0),
      coalesce((c ->> 'isrRetenido')::numeric, 0),
      coalesce((c ->> 'ivaRetenido')::numeric, 0),
      coalesce((c ->> 'total')::numeric, 0),
      coalesce(nullif(c ->> 'metodoPago', ''), 'PUE'),
      coalesce(nullif(c ->> 'formaPago', ''), '03'),
      coalesce(nullif(c ->> 'usoCfdi', ''), 'G03'),
      nullif(c ->> 'uuidRelacionado', ''),
      coalesce(nullif(c ->> 'statusSat', ''), 'VIGENTE'),
      nullif(c ->> 'validacionEfos', ''),
      nullif(c ->> 'esCancelable', ''),
      nullif(c ->> 'estatusCancelacion', ''),
      nullif(c ->> 'polizaId', ''),
      round(coalesce((c ->> 'deductiblePct')::numeric, 100))::integer,
      coalesce((c ->> 'isForeignNoCfdi')::boolean, FALSE),
      c -> 'taxBreakdown',
      c -> 'relatedDocs',
      coalesce(c ->> 'xmlRaw', ''),
      coalesce(nullif(trim(coalesce(c ->> 'createdAt', '')), '')::timestamptz, (c ->> 'fecha')::timestamptz, now())
    FROM jsonb_array_elements(p_payload -> 'cfdis') AS c
    ON CONFLICT (company_id, uuid) DO NOTHING;
  END IF;

  IF jsonb_typeof(p_payload -> 'thirdParties') = 'array' AND jsonb_array_length(p_payload -> 'thirdParties') > 0 THEN
    INSERT INTO public.third_parties (
      id, company_id, rfc, nombre, rol, cuenta_operacion_code, cuenta_contrapartida_code,
      tipo_tercero_diot, tipo_operacion_diot, tasa_iva_default, deductible_pct, estatus_69b,
      id_fiscal, pais, jurisdiccion_fiscal, region_fronteriza, updated_at
    )
    SELECT
      tp ->> 'id',
      v_company_id,
      tp ->> 'rfc',
      tp ->> 'nombre',
      coalesce(nullif(tp ->> 'rol', ''), 'PROVEEDOR'),
      coalesce(tp ->> 'cuentaOperacionCode', '601-01-001'),
      coalesce(tp ->> 'cuentaContrapartidaCode', '201-01-001'),
      coalesce(nullif(tp ->> 'tipoTerceroDiot', ''), '04'),
      CASE
        WHEN nullif(tp ->> 'tipoOperacionDiot', '') IN ('02', '03', '06', '07', '08', '85', '87')
          THEN tp ->> 'tipoOperacionDiot'
        ELSE '85'
      END,
      coalesce((tp ->> 'tasaIvaDefault')::integer, 16),
      round(coalesce((tp ->> 'deductiblePct')::numeric, 100))::integer,
      coalesce(nullif(tp ->> 'estatus69B', ''), nullif(tp ->> 'estatus69b', ''), 'LIMPIO'),
      nullif(tp ->> 'idFiscal', ''),
      nullif(tp ->> 'pais', ''),
      nullif(tp ->> 'jurisdiccionFiscal', ''),
      CASE
        WHEN upper(coalesce(tp ->> 'regionFronteriza', '')) = 'SUR' THEN 'SUR'
        ELSE 'NORTE'
      END,
      coalesce(nullif(tp ->> 'updatedAt', '')::timestamptz, now())
    FROM jsonb_array_elements(p_payload -> 'thirdParties') AS tp;
  END IF;

  IF jsonb_typeof(p_payload -> 'fixedAssets') = 'array' AND jsonb_array_length(p_payload -> 'fixedAssets') > 0 THEN
    INSERT INTO public.fixed_assets (
      id, company_id, codigo, nombre, categoria, fecha_adquisicion, cfdi_uuid,
      monto_original_inversion, tasa_anual_pct, meses_depreciados_previos,
      inpc_adquisicion, inpc_medio_periodo, cuenta_activo_code,
      cuenta_dep_acum_code, cuenta_gasto_dep_code, estatus,
      fecha_baja, precio_venta, baja_poliza_id, vehicle_cap_type, created_at
    )
    SELECT
      fa ->> 'id',
      v_company_id,
      fa ->> 'codigo',
      fa ->> 'nombre',
      fa ->> 'categoria',
      (fa ->> 'fechaAdquisicion')::date,
      nullif(fa ->> 'cfdiUuid', ''),
      (fa ->> 'montoOriginalInversion')::numeric,
      (fa ->> 'tasaAnualPct')::numeric,
      coalesce((fa ->> 'mesesDepreciadosPrevios')::integer, 0),
      coalesce((fa ->> 'inpcAdquisicion')::numeric, 132.54),
      coalesce((fa ->> 'inpcMedioPeriodo')::numeric, 136.82),
      coalesce(nullif(fa ->> 'cuentaActivoCode', ''), '156-01-001'),
      coalesce(nullif(fa ->> 'cuentaDepAcumCode', ''), '171-01-001'),
      coalesce(nullif(fa ->> 'cuentaGastoDepCode', ''), '601-01-006'),
      coalesce(nullif(fa ->> 'estatus', ''), 'ACTIVO'),
      nullif(trim(coalesce(fa ->> 'fechaBaja', '')), '')::date,
      nullif(trim(coalesce(fa ->> 'precioVenta', '')), '')::numeric,
      nullif(fa ->> 'bajaPolizaId', ''),
      nullif(fa ->> 'vehicleCapType', ''),
      coalesce(nullif(fa ->> 'createdAt', '')::timestamptz, now())
    FROM jsonb_array_elements(p_payload -> 'fixedAssets') AS fa;
  END IF;

  IF jsonb_typeof(p_payload -> 'accountingRules') = 'array' AND jsonb_array_length(p_payload -> 'accountingRules') > 0 THEN
    INSERT INTO public.accounting_rules (
      id, company_id, name, match_rfc, match_clave_prod_serv, match_uso_cfdi,
      direction, operation_account_code, counter_account_code, deductible_pct,
      priority, auto_learned, created_at, updated_at
    )
    SELECT
      r ->> 'id',
      v_company_id,
      coalesce(r ->> 'name', ''),
      nullif(r ->> 'matchRfc', ''),
      nullif(r ->> 'matchClaveProdServ', ''),
      nullif(r ->> 'matchUsoCfdi', ''),
      coalesce(nullif(r ->> 'direction', ''), 'RECIBIDO'),
      r ->> 'operationAccountCode',
      nullif(r ->> 'counterAccountCode', ''),
      coalesce((r ->> 'deductiblePct')::numeric, 100),
      coalesce((r ->> 'priority')::integer, 10),
      coalesce((r ->> 'autoLearned')::boolean, FALSE),
      coalesce(nullif(r ->> 'createdAt', '')::timestamptz, now()),
      coalesce(nullif(r ->> 'updatedAt', '')::timestamptz, now())
    FROM jsonb_array_elements(p_payload -> 'accountingRules') AS r;
  END IF;

  IF jsonb_typeof(p_payload -> 'annualTaxSnapshots') = 'array' AND jsonb_array_length(p_payload -> 'annualTaxSnapshots') > 0 THEN
    INSERT INTO public.annual_tax_snapshots (
      id, company_id, ejercicio, inpc_cierre_anterior, inpc_cierre_actual,
      cuca_inicial, aportaciones_capital, reducciones_capital, cufin_inicial,
      dividendos_pagados, ptu_pagada_anterior, no_deducibles_manual,
      deducciones_personales, updated_at
    )
    SELECT
      'ats_' || v_company_id || '_' || (s ->> 'ejercicio'),
      v_company_id,
      (s ->> 'ejercicio')::integer,
      coalesce((s ->> 'inpcCierreAnterior')::numeric, 139.38),
      coalesce((s ->> 'inpcCierreActual')::numeric, 145.4),
      coalesce((s ->> 'cucaInicial')::numeric, 0),
      coalesce((s ->> 'aportacionesCapital')::numeric, 0),
      coalesce((s ->> 'reduccionesCapital')::numeric, 0),
      coalesce((s ->> 'cufinInicial')::numeric, 0),
      coalesce((s ->> 'dividendosPagados')::numeric, 0),
      coalesce((s ->> 'ptuPagadaAnterior')::numeric, 0),
      coalesce((s ->> 'noDeduciblesManual')::numeric, 0),
      coalesce((s ->> 'deduccionesPersonales')::numeric, 0),
      now()
    FROM jsonb_array_elements(p_payload -> 'annualTaxSnapshots') AS s;
  END IF;

  IF jsonb_typeof(p_payload -> 'inventoryPeriods') = 'array' AND jsonb_array_length(p_payload -> 'inventoryPeriods') > 0 THEN
    INSERT INTO public.inventory_periods (
      id, company_id, ejercicio, periodo, initial_inventory,
      purchases_override, final_inventory, method, poliza_id, updated_at
    )
    SELECT
      coalesce(nullif(ip ->> 'id', ''), 'inv_' || v_company_id || '_' || (ip ->> 'ejercicio') || '_' || (ip ->> 'periodo')),
      v_company_id,
      (ip ->> 'ejercicio')::integer,
      (ip ->> 'periodo')::integer,
      coalesce((ip ->> 'initialInventory')::numeric, 0),
      nullif(trim(coalesce(ip ->> 'purchasesOverride', '')), '')::numeric,
      coalesce((ip ->> 'finalInventory')::numeric, 0),
      coalesce(nullif(ip ->> 'method', ''), 'ANALITICO'),
      nullif(ip ->> 'polizaId', ''),
      now()
    FROM jsonb_array_elements(p_payload -> 'inventoryPeriods') AS ip;
  END IF;

  IF jsonb_typeof(p_payload -> 'payrollPeriodSettings') = 'array' AND jsonb_array_length(p_payload -> 'payrollPeriodSettings') > 0 THEN
    INSERT INTO public.payroll_period_settings (
      company_id, ejercicio, periodo, state_code, isn_rate,
      imss_patronal, rcv, infonavit, updated_at
    )
    SELECT
      v_company_id,
      (ps ->> 'ejercicio')::integer,
      (ps ->> 'periodo')::integer,
      coalesce(nullif(ps ->> 'stateCode', ''), 'CMX'),
      coalesce((ps ->> 'isnRate')::numeric, 4.0),
      coalesce((ps ->> 'imssPatronal')::numeric, 0),
      coalesce((ps ->> 'rcv')::numeric, 0),
      coalesce((ps ->> 'infonavit')::numeric, 0),
      coalesce(nullif(ps ->> 'updatedAt', '')::timestamptz, now())
    FROM jsonb_array_elements(p_payload -> 'payrollPeriodSettings') AS ps
    ON CONFLICT (company_id, ejercicio, periodo) DO UPDATE SET
      state_code = EXCLUDED.state_code,
      isn_rate = EXCLUDED.isn_rate,
      imss_patronal = EXCLUDED.imss_patronal,
      rcv = EXCLUDED.rcv,
      infonavit = EXCLUDED.infonavit,
      updated_at = EXCLUDED.updated_at;
  END IF;

  IF jsonb_typeof(p_payload -> 'polizaTemplates') = 'array' AND jsonb_array_length(p_payload -> 'polizaTemplates') > 0 THEN
    INSERT INTO public.poliza_templates (
      id, company_id, name, tipo, concepto_default, movements_json, is_active, created_at, updated_at
    )
    SELECT
      pt ->> 'id',
      v_company_id,
      coalesce(pt ->> 'name', ''),
      coalesce(nullif(pt ->> 'tipo', ''), 'DIARIO'),
      coalesce(pt ->> 'conceptoDefault', ''),
      coalesce(pt -> 'movementsJson', '[]'::jsonb),
      coalesce((pt ->> 'isActive')::boolean, TRUE),
      coalesce(nullif(pt ->> 'createdAt', '')::timestamptz, now()),
      coalesce(nullif(pt ->> 'updatedAt', '')::timestamptz, now())
    FROM jsonb_array_elements(p_payload -> 'polizaTemplates') AS pt;
  END IF;

  IF jsonb_typeof(p_payload -> 'customInpcEntries') = 'array' AND jsonb_array_length(p_payload -> 'customInpcEntries') > 0 THEN
    INSERT INTO public.custom_inpc_entries (
      company_id, year, month, inpc_value, source, updated_at
    )
    SELECT
      v_company_id,
      (ci ->> 'year')::integer,
      (ci ->> 'month')::integer,
      (ci ->> 'inpcValue')::numeric,
      coalesce(nullif(ci ->> 'source', ''), 'MANUAL'),
      coalesce(nullif(ci ->> 'updatedAt', '')::timestamptz, now())
    FROM jsonb_array_elements(p_payload -> 'customInpcEntries') AS ci
    ON CONFLICT (company_id, year, month) DO UPDATE SET
      inpc_value = EXCLUDED.inpc_value,
      source = EXCLUDED.source,
      updated_at = EXCLUDED.updated_at;
  END IF;

  IF jsonb_typeof(p_payload -> 'fiscalLossCarryforwards') = 'array' AND jsonb_array_length(p_payload -> 'fiscalLossCarryforwards') > 0 THEN
    INSERT INTO public.fiscal_loss_carryforwards (
      id, company_id, loss_year, original_amount, applied_amount, remaining_amount,
      inpc_first_update_month, inpc_last_applied, notes, updated_at
    )
    SELECT
      coalesce(nullif(fl ->> 'id', ''), 'flc_' || v_company_id || '_' || (fl ->> 'lossYear')),
      v_company_id,
      (fl ->> 'lossYear')::integer,
      coalesce((fl ->> 'originalAmount')::numeric, 0),
      coalesce((fl ->> 'appliedAmount')::numeric, 0),
      coalesce((fl ->> 'remainingAmount')::numeric, 0),
      nullif(trim(coalesce(fl ->> 'inpcFirstUpdateMonth', '')), '')::integer,
      nullif(trim(coalesce(fl ->> 'inpcLastApplied', '')), '')::numeric,
      coalesce(fl ->> 'notes', ''),
      coalesce(nullif(fl ->> 'updatedAt', '')::timestamptz, now())
    FROM jsonb_array_elements(p_payload -> 'fiscalLossCarryforwards') AS fl
    ON CONFLICT (company_id, loss_year) DO UPDATE SET
      original_amount = EXCLUDED.original_amount,
      applied_amount = EXCLUDED.applied_amount,
      remaining_amount = EXCLUDED.remaining_amount,
      inpc_first_update_month = EXCLUDED.inpc_first_update_month,
      inpc_last_applied = EXCLUDED.inpc_last_applied,
      notes = EXCLUDED.notes,
      updated_at = EXCLUDED.updated_at;
  END IF;

  IF jsonb_typeof(p_payload -> 'bankStatementLines') = 'array' AND jsonb_array_length(p_payload -> 'bankStatementLines') > 0 THEN
    INSERT INTO public.bank_statement_lines (
      id, company_id, account_id, fecha, ejercicio, periodo,
      referencia, descripcion, cargo_banco, abono_banco, matched_movement_id
    )
    SELECT
      b ->> 'id',
      v_company_id,
      b ->> 'accountId',
      (b ->> 'fecha')::timestamptz,
      (b ->> 'ejercicio')::integer,
      (b ->> 'periodo')::integer,
      coalesce(b ->> 'referencia', ''),
      coalesce(b ->> 'descripcion', ''),
      coalesce((b ->> 'cargoBanco')::numeric, 0),
      coalesce((b ->> 'abonoBanco')::numeric, 0),
      nullif(b ->> 'matchedMovementId', '')
    FROM jsonb_array_elements(p_payload -> 'bankStatementLines') AS b;
  END IF;

  IF jsonb_typeof(p_payload -> 'bankStatementMatches') = 'array' AND jsonb_array_length(p_payload -> 'bankStatementMatches') > 0 THEN
    INSERT INTO public.bank_statement_matches (
      id, company_id, bank_line_id, movement_id, poliza_id, matched_amount, created_at
    )
    SELECT
      bm ->> 'id',
      v_company_id,
      bm ->> 'bankLineId',
      bm ->> 'movementId',
      coalesce(bm ->> 'polizaId', ''),
      coalesce((bm ->> 'matchedAmount')::numeric, 0),
      coalesce(nullif(bm ->> 'createdAt', '')::timestamptz, now())
    FROM jsonb_array_elements(p_payload -> 'bankStatementMatches') AS bm
    ON CONFLICT (bank_line_id, movement_id) DO NOTHING;
  END IF;

  IF jsonb_typeof(p_payload -> 'bankReconciliationClosures') = 'array' AND jsonb_array_length(p_payload -> 'bankReconciliationClosures') > 0 THEN
    INSERT INTO public.bank_reconciliation_closures (
      id, company_id, account_id, ejercicio, periodo, saldo_banco_cierre, updated_at
    )
    SELECT
      coalesce(nullif(bc ->> 'id', ''), 'brc_' || substr(md5(v_company_id || ':' || (bc ->> 'accountId') || ':' || (bc ->> 'ejercicio') || ':' || (bc ->> 'periodo')), 1, 16)),
      v_company_id,
      bc ->> 'accountId',
      (bc ->> 'ejercicio')::integer,
      (bc ->> 'periodo')::integer,
      coalesce((bc ->> 'saldoBancoCierre')::numeric, 0),
      coalesce(nullif(bc ->> 'updatedAt', '')::timestamptz, now())
    FROM jsonb_array_elements(p_payload -> 'bankReconciliationClosures') AS bc
    ON CONFLICT (company_id, account_id, ejercicio, periodo) DO UPDATE SET
      saldo_banco_cierre = EXCLUDED.saldo_banco_cierre,
      updated_at = EXCLUDED.updated_at;
  END IF;

  v_branding := coalesce(p_payload -> 'deliverableBranding', p_payload -> 'despachoDeliverableBranding');
  IF jsonb_typeof(v_branding) = 'array' AND jsonb_array_length(v_branding) > 0 THEN
    v_branding := v_branding -> 0;
  END IF;
  IF jsonb_typeof(v_branding) = 'object' THEN
    INSERT INTO public.despacho_deliverable_branding (
      id, scope_key, company_id, organization_id,
      firm_name, auditor_name, auditor_cedula, preparer_name,
      issuance_city, logo_data_url, notes_text,
      legal_rep_name, legal_rep_title, updated_at
    )
    VALUES (
      'brand_' || v_company_id,
      'comp_' || v_company_id,
      v_company_id,
      v_org_id,
      coalesce(v_branding ->> 'firmName', v_branding ->> 'firm_name', ''),
      coalesce(v_branding ->> 'auditorName', v_branding ->> 'auditor_name', ''),
      coalesce(v_branding ->> 'auditorCedula', v_branding ->> 'auditor_cedula', ''),
      coalesce(nullif(coalesce(v_branding ->> 'preparerName', v_branding ->> 'preparer_name'), ''), 'Auxiliar Contable'),
      coalesce(nullif(coalesce(v_branding ->> 'issuanceCity', v_branding ->> 'issuance_city'), ''), 'Ciudad de México'),
      nullif(coalesce(v_branding ->> 'logoDataUrl', v_branding ->> 'logo_data_url'), ''),
      coalesce(v_branding ->> 'accountantNotes', v_branding ->> 'notesText', v_branding ->> 'notes_text', ''),
      coalesce(v_branding ->> 'legalRepName', v_branding ->> 'legal_rep_name', ''),
      coalesce(nullif(coalesce(v_branding ->> 'legalRepTitle', v_branding ->> 'legal_rep_title'), ''), 'Representante Legal'),
      now()
    )
    ON CONFLICT (scope_key) DO UPDATE SET
      company_id = EXCLUDED.company_id,
      organization_id = EXCLUDED.organization_id,
      firm_name = EXCLUDED.firm_name,
      auditor_name = EXCLUDED.auditor_name,
      auditor_cedula = EXCLUDED.auditor_cedula,
      preparer_name = EXCLUDED.preparer_name,
      issuance_city = EXCLUDED.issuance_city,
      logo_data_url = EXCLUDED.logo_data_url,
      notes_text = EXCLUDED.notes_text,
      legal_rep_name = EXCLUDED.legal_rep_name,
      legal_rep_title = EXCLUDED.legal_rep_title,
      updated_at = EXCLUDED.updated_at;
  END IF;

  IF jsonb_typeof(p_payload -> 'periodLocks') = 'array' AND jsonb_array_length(p_payload -> 'periodLocks') > 0 THEN
    INSERT INTO public.period_locks (company_id, ejercicio, periodo, is_locked, locked_at, notes)
    SELECT
      v_company_id,
      (pl ->> 'ejercicio')::integer,
      (pl ->> 'periodo')::integer,
      coalesce((pl ->> 'isLocked')::boolean, FALSE),
      nullif(pl ->> 'lockedAt', '')::timestamptz,
      coalesce(pl ->> 'notes', '')
    FROM jsonb_array_elements(p_payload -> 'periodLocks') AS pl;
  END IF;

  RETURN v_company_id;
END;
$$;

REVOKE ALL ON FUNCTION public.restore_company_backup_atomic(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.restore_company_backup_atomic(JSONB) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 8. P1-23: admin_run_health_scan alineado a organization_id + rls_workspace_quotas_select
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_run_health_scan()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sat_total INT := 0;
  v_sat_errors INT := 0;
  v_error_rate NUMERIC := 0;
  v_alerts_created INT := 0;
  v_open_alerts_count INT := 0;
  v_existing_id TEXT;
  r RECORD;
BEGIN
  IF NOT (
    (SELECT auth.role()) = 'service_role'
    OR public.has_platform_access()
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  CREATE TEMP TABLE IF NOT EXISTS _detected_alerts (
    code TEXT NOT NULL,
    severity TEXT NOT NULL,
    category TEXT NOT NULL,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb
  ) ON COMMIT DROP;
  DELETE FROM _detected_alerts;

  -- A) e.firmas vencidas o por vencer en <= 30 días (usando try_timestamptz + ceil)
  INSERT INTO _detected_alerts (code, severity, category, title, message, target_type, target_id, metadata)
  SELECT
    CASE
      WHEN f_calc.days_remaining < 0 THEN 'FIEL_EXPIRED'
      ELSE 'FIEL_EXPIRY_SOON'
    END,
    CASE
      WHEN f_calc.days_remaining <= 7 THEN 'critical'
      ELSE 'warning'
    END,
    'fiel_expiry',
    CASE
      WHEN f_calc.days_remaining < 0 THEN 'e.firma vencida (' || coalesce(f_calc.company_rfc, f_calc.rfc_titular) || ')'
      ELSE 'e.firma próxima a vencer (' || coalesce(f_calc.company_rfc, f_calc.rfc_titular) || ')'
    END,
    CASE
      WHEN f_calc.days_remaining < 0
        THEN 'La e.firma de ' || coalesce(f_calc.company_name, f_calc.rfc_titular) || ' venció hace ' || abs(f_calc.days_remaining) || ' días.'
      ELSE 'La e.firma de ' || coalesce(f_calc.company_name, f_calc.rfc_titular) || ' vence en ' || f_calc.days_remaining || ' días.'
    END,
    'company',
    f_calc.company_id,
    jsonb_build_object(
      'companyName', coalesce(f_calc.company_name, 'Empresa'),
      'rfc', coalesce(f_calc.company_rfc, f_calc.rfc_titular),
      'validTo', f_calc.valid_to,
      'daysRemaining', f_calc.days_remaining
    )
  FROM (
    SELECT
      f.company_id,
      f.rfc_titular,
      f.valid_to,
      c.name AS company_name,
      c.rfc AS company_rfc,
      ceil(extract(epoch FROM (public.try_timestamptz(f.valid_to) - now())) / 86400)::int AS days_remaining
    FROM public.fiel_credentials f
    LEFT JOIN public.companies c ON c.id = f.company_id
    WHERE public.try_timestamptz(f.valid_to) IS NOT NULL
      AND public.try_timestamptz(f.valid_to) <= now() + interval '30 days'
  ) f_calc;

  -- B) Pico de errores SAT últimas 24h (>= 3 solicitudes y tasa > 20%)
  SELECT
    count(*)::int,
    count(*) FILTER (
      WHERE upper(coalesce(estado_solicitud, '')) IN ('ERROR', 'RECHAZADA', 'VENCIDA')
         OR coalesce(codigo_estado_sat, '') NOT IN ('', '5000')
    )::int
  INTO v_sat_total, v_sat_errors
  FROM public.sat_download_requests
  WHERE created_at >= now() - interval '24 hours';

  IF v_sat_total >= 3 THEN
    v_error_rate := (v_sat_errors::numeric / v_sat_total::numeric);
    IF v_error_rate > 0.20 THEN
      INSERT INTO _detected_alerts (code, severity, category, title, message, target_type, target_id, metadata)
      VALUES (
        'SAT_ERROR_SPIKE_24H',
        CASE WHEN v_error_rate >= 0.50 THEN 'critical' ELSE 'warning' END,
        'sat_error_spike',
        'Pico de errores en descargas SAT (24h)',
        format('%s de %s solicitudes SAT fallaron en las últimas 24h (%s%%).', v_sat_errors, v_sat_total, round(v_error_rate * 100)),
        'platform',
        'sat_soap',
        jsonb_build_object(
          'total24h', v_sat_total,
          'errors24h', v_sat_errors,
          'errorRatePct', round(v_error_rate * 100, 1)
        )
      );
    END IF;
  END IF;

  -- C) Cuotas de workspace alcanzadas o excedidas (>= max_companies con max_companies > 0)
  INSERT INTO _detected_alerts (code, severity, category, title, message, target_type, target_id, metadata)
  SELECT
    'WORKSPACE_QUOTA_REACHED',
    CASE WHEN q_usage.companies_used > wq.max_companies THEN 'critical' ELSE 'warning' END,
    'quota_limit',
    'Límite de empresas alcanzado en workspace ' || wq.workspace_id,
    format('El workspace usa %s de %s empresas permitidas (plan %s).', q_usage.companies_used, wq.max_companies, wq.plan_tier),
    'workspace',
    wq.workspace_id,
    jsonb_build_object(
      'workspaceId', wq.workspace_id,
      'planTier', wq.plan_tier,
      'companiesUsed', q_usage.companies_used,
      'maxCompanies', wq.max_companies
    )
  FROM public.workspace_quotas wq
  CROSS JOIN LATERAL (
    SELECT count(*)::int AS companies_used
    FROM public.companies c
    WHERE upper(coalesce(c.rfc, '')) <> 'CEJ2106158A0'
      AND upper(coalesce(c.name, '')) NOT LIKE '[DEMO]%'
      AND (
        c.organization_id = wq.workspace_id
        OR (
          c.organization_id IS NULL
          AND (
            (wq.user_id IS NOT NULL AND c.user_id = wq.user_id)
            OR c.user_id IN (
              SELECT up.id FROM public.user_profiles up WHERE up.workspace_id = wq.workspace_id
            )
          )
        )
      )
  ) q_usage
  WHERE wq.max_companies > 0
    AND q_usage.companies_used >= wq.max_companies;

  -- Deduplicar / insertar nuevas alertas abiertas (preservando detected_at original en existentes)
  FOR r IN SELECT * FROM _detected_alerts LOOP
    SELECT pa.id INTO v_existing_id
    FROM public.platform_alerts pa
    WHERE pa.status IN ('open', 'acknowledged')
      AND pa.code = r.code
      AND pa.target_type = r.target_type
      AND coalesce(pa.target_id, '') = coalesce(r.target_id, '')
    LIMIT 1;

    IF FOUND THEN
      UPDATE public.platform_alerts
      SET severity = r.severity,
          title = r.title,
          message = r.message,
          metadata = r.metadata
      WHERE id = v_existing_id;
    ELSE
      INSERT INTO public.platform_alerts (
        id, code, severity, category, title, message,
        target_type, target_id, status, metadata, detected_at
      )
      VALUES (
        'alert_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12),
        r.code,
        r.severity,
        r.category,
        r.title,
        r.message,
        r.target_type,
        r.target_id,
        'open',
        r.metadata,
        now()
      );
      v_alerts_created := v_alerts_created + 1;
    END IF;
  END LOOP;

  -- Autoresolver alertas automáticas cuya condición ya desapareció
  UPDATE public.platform_alerts pa
  SET status = 'resolved',
      resolved_at = now(),
      resolved_by = 'system_health_scan'
  WHERE pa.status IN ('open', 'acknowledged')
    AND pa.category IN ('fiel_expiry', 'sat_error_spike', 'quota_limit')
    AND NOT EXISTS (
      SELECT 1 FROM _detected_alerts da
      WHERE da.code = pa.code
        AND da.target_type = pa.target_type
        AND coalesce(da.target_id, '') = coalesce(pa.target_id, '')
    );

  SELECT count(*)::int INTO v_open_alerts_count
  FROM public.platform_alerts
  WHERE status = 'open';

  RETURN jsonb_build_object(
    'scannedAtIso', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'alertsCreated', v_alerts_created,
    'openAlertsCount', v_open_alerts_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_run_health_scan() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_run_health_scan() TO authenticated, service_role;

DO $$
BEGIN
  IF to_regclass('public.workspace_quotas') IS NOT NULL THEN
    DROP POLICY IF EXISTS "rls_workspace_quotas_select" ON public.workspace_quotas;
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
  END IF;
END $$;
