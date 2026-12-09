-- ============================================================================
-- LIBREPAQ PRO — OLA 1: RPC SECURITY, SCHEMA BASELINE & ATOMIC TRANSACTIONAL RPCs
-- Fecha: 2026-12-23
-- Contenido:
--   1. Idempotent baseline guards for out-of-band objects:
--      - public.user_profiles
--      - public.organizations
--      - public.poliza_pedimentos
--      - public.fiel_credentials.has_private_key (+ SELECT grants for auto-sync cols)
--      - public.sat_download_requests (backoff_minutes, last_attempt_at)
--      - public.annual_tax_snapshots (sueldos_605_inputs)
--   2. Harden cron & SAT atomic claim privileges:
--      - REVOKE/GRANT on public.trigger_sat_auto_enqueue_cron()
--      - Drop & recreate public.claim_sat_download_requests_atomic(text, integer, boolean)
--        adding tipo_solicitud, fecha_inicial, fecha_final + REVOKE/GRANT
--   3. Atomic transactional RPCs (SECURITY DEFINER, SET search_path TO 'public'):
--      - public.create_company_with_seed_atomic
--      - public.close_year_poliza_atomic
--      - public.save_inventory_period_with_poliza_atomic
--      - public.apply_fixed_asset_baja_atomic
--      - public.apply_depreciation_poliza_atomic
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Idempotent baseline guards for out-of-band tables & columns
-- ----------------------------------------------------------------------------

-- 1a. public.user_profiles
CREATE TABLE IF NOT EXISTS public.user_profiles (
  id TEXT PRIMARY KEY,
  email TEXT,
  full_name TEXT,
  provider TEXT DEFAULT 'email',
  is_superadmin BOOLEAN NOT NULL DEFAULT false,
  platform_role TEXT NOT NULL DEFAULT 'NONE',
  status TEXT NOT NULL DEFAULT 'ACTIVO',
  workspace_id TEXT,
  workspace_name TEXT,
  acquisition_source TEXT,
  gclid TEXT,
  utm_campaign TEXT,
  utm_term TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  last_sign_in_at TIMESTAMPTZ
);

ALTER TABLE public.user_profiles
  ADD COLUMN IF NOT EXISTS email TEXT,
  ADD COLUMN IF NOT EXISTS full_name TEXT,
  ADD COLUMN IF NOT EXISTS provider TEXT DEFAULT 'email',
  ADD COLUMN IF NOT EXISTS is_superadmin BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS platform_role TEXT NOT NULL DEFAULT 'NONE',
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'ACTIVO',
  ADD COLUMN IF NOT EXISTS workspace_id TEXT,
  ADD COLUMN IF NOT EXISTS workspace_name TEXT,
  ADD COLUMN IF NOT EXISTS acquisition_source TEXT,
  ADD COLUMN IF NOT EXISTS gclid TEXT,
  ADD COLUMN IF NOT EXISTS utm_campaign TEXT,
  ADD COLUMN IF NOT EXISTS utm_term TEXT,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  ADD COLUMN IF NOT EXISTS last_sign_in_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.user_profiles'::regclass
      AND conname = 'chk_user_profiles_platform_role'
  ) THEN
    ALTER TABLE public.user_profiles
      ADD CONSTRAINT chk_user_profiles_platform_role
      CHECK (platform_role IN ('SUPERADMIN', 'SUPPORT_READONLY', 'BILLING_OPS', 'NONE'));
  END IF;
END $$;

ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.user_profiles FROM anon;
GRANT SELECT, INSERT, UPDATE ON TABLE public.user_profiles TO authenticated;
REVOKE UPDATE (is_superadmin, platform_role, status, email) ON public.user_profiles FROM authenticated;
GRANT ALL ON TABLE public.user_profiles TO service_role;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'user_profiles'
      AND policyname = 'SuperAdmin y propio usuario leen user_profiles'
  ) THEN
    CREATE POLICY "SuperAdmin y propio usuario leen user_profiles"
      ON public.user_profiles FOR SELECT TO authenticated
      USING (
        id = (SELECT auth.uid())::text
        OR public.has_platform_access()
      );
  END IF;
END $$;

-- 1b. public.organizations
CREATE TABLE IF NOT EXISTS public.organizations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT 'Despacho Contable',
  owner_user_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);

ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS name TEXT NOT NULL DEFAULT 'Despacho Contable',
  ADD COLUMN IF NOT EXISTS owner_user_id TEXT,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now();

ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.organizations FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.organizations TO authenticated;
GRANT ALL ON TABLE public.organizations TO service_role;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'organizations'
      AND policyname = 'rls_organizations_select'
  ) THEN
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
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'organizations'
      AND policyname = 'rls_organizations_insert'
  ) THEN
    CREATE POLICY "rls_organizations_insert"
      ON public.organizations AS PERMISSIVE FOR INSERT TO authenticated
      WITH CHECK (
        NOT public.is_user_suspended()
        AND (
          owner_user_id = (SELECT auth.uid())::text
          OR public.is_platform_superadmin()
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'organizations'
      AND policyname = 'rls_organizations_update'
  ) THEN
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
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'organizations'
      AND policyname = 'rls_organizations_delete'
  ) THEN
    CREATE POLICY "rls_organizations_delete"
      ON public.organizations AS PERMISSIVE FOR DELETE TO authenticated
      USING (
        NOT public.is_user_suspended()
        AND (
          owner_user_id = (SELECT auth.uid())::text
          OR public.is_platform_superadmin()
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'organizations'
      AND policyname = 'rls_organizations_not_suspended'
  ) THEN
    CREATE POLICY "rls_organizations_not_suspended"
      ON public.organizations AS RESTRICTIVE FOR ALL TO authenticated
      USING (NOT public.is_user_suspended())
      WITH CHECK (NOT public.is_user_suspended());
  END IF;
END $$;

-- 1c. public.poliza_pedimentos
CREATE TABLE IF NOT EXISTS public.poliza_pedimentos (
  id TEXT PRIMARY KEY,
  poliza_id TEXT NOT NULL REFERENCES public.polizas(id) ON DELETE CASCADE,
  num_pedimento TEXT NOT NULL DEFAULT '',
  aduana TEXT NOT NULL DEFAULT '',
  patente TEXT NOT NULL DEFAULT '',
  ejercicio INTEGER,
  fecha_pedimento TEXT,
  rfc_agente_aduanal TEXT,
  valor_aduanal NUMERIC(14, 2) NOT NULL DEFAULT 0,
  igi NUMERIC(14, 2) NOT NULL DEFAULT 0,
  dta NUMERIC(14, 2) NOT NULL DEFAULT 0,
  iva_importacion NUMERIC(14, 2) NOT NULL DEFAULT 0,
  moneda TEXT DEFAULT 'MXN',
  tipo_cambio NUMERIC(14, 6) DEFAULT 1,
  pais_origen TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);

ALTER TABLE public.poliza_pedimentos
  ADD COLUMN IF NOT EXISTS num_pedimento TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS aduana TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS patente TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS ejercicio INTEGER,
  ADD COLUMN IF NOT EXISTS fecha_pedimento TEXT,
  ADD COLUMN IF NOT EXISTS rfc_agente_aduanal TEXT,
  ADD COLUMN IF NOT EXISTS valor_aduanal NUMERIC(14, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS igi NUMERIC(14, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS dta NUMERIC(14, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS iva_importacion NUMERIC(14, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS moneda TEXT DEFAULT 'MXN',
  ADD COLUMN IF NOT EXISTS tipo_cambio NUMERIC(14, 6) DEFAULT 1,
  ADD COLUMN IF NOT EXISTS pais_origen TEXT,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now();

CREATE INDEX IF NOT EXISTS idx_poliza_pedimentos_poliza_id
  ON public.poliza_pedimentos (poliza_id);

ALTER TABLE public.poliza_pedimentos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.poliza_pedimentos FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.poliza_pedimentos TO authenticated;
GRANT ALL ON TABLE public.poliza_pedimentos TO service_role;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'poliza_pedimentos'
      AND policyname = 'rls_poliza_pedimentos_member_select'
  ) THEN
    CREATE POLICY "rls_poliza_pedimentos_member_select"
      ON public.poliza_pedimentos AS PERMISSIVE FOR SELECT TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.polizas p
          WHERE p.id = poliza_id
            AND public.has_company_role(p.company_id, 'CLIENTE_LECTURA')
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'poliza_pedimentos'
      AND policyname = 'rls_poliza_pedimentos_member_write'
  ) THEN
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
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'poliza_pedimentos'
      AND policyname = 'rls_poliza_pedimentos_not_suspended'
  ) THEN
    CREATE POLICY "rls_poliza_pedimentos_not_suspended"
      ON public.poliza_pedimentos AS RESTRICTIVE FOR ALL TO authenticated
      USING (NOT public.is_user_suspended())
      WITH CHECK (NOT public.is_user_suspended());
  END IF;
END $$;

-- 1d. public.fiel_credentials.has_private_key + column-level SELECT grants
-- Note: 20261022000000_init_librepaq.sql defines (company_id, rfc_titular, nombre_titular,
-- numero_serie, valid_from, valid_to, sha1_fingerprint, cer_base64, key_base64, private_key_pem, updated_at).
-- 20261112000001_fix_fiel_grant_and_rls_cleanup.sql restricted SELECT to those non-secret columns.
-- Here we ensure has_private_key exists and grant SELECT on safe metadata/auto-sync columns only.
ALTER TABLE public.fiel_credentials
  ADD COLUMN IF NOT EXISTS encryption_version TEXT,
  ADD COLUMN IF NOT EXISTS has_private_key BOOLEAN NOT NULL DEFAULT false;

UPDATE public.fiel_credentials
SET has_private_key = true
WHERE has_private_key IS DISTINCT FROM true
  AND coalesce(length(trim(private_key_pem)), 0) > 0;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'fiel_credentials'
  ) THEN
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
  END IF;
END $$;

-- 1e. public.sat_download_requests (backoff_minutes, last_attempt_at)
ALTER TABLE public.sat_download_requests
  ADD COLUMN IF NOT EXISTS backoff_minutes INTEGER DEFAULT 2,
  ADD COLUMN IF NOT EXISTS last_attempt_at TIMESTAMPTZ;

-- 1f. public.annual_tax_snapshots (sueldos_605_inputs)
ALTER TABLE public.annual_tax_snapshots
  ADD COLUMN IF NOT EXISTS sueldos_605_inputs JSONB DEFAULT NULL;

-- ----------------------------------------------------------------------------
-- 2. Harden cron & SAT atomic claim privileges
-- ----------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.trigger_sat_auto_enqueue_cron() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trigger_sat_auto_enqueue_cron() TO postgres, service_role;

REVOKE ALL ON FUNCTION public.claim_sat_download_requests_atomic(text, integer, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_sat_download_requests_atomic(text, integer, boolean) TO postgres, service_role;

DROP FUNCTION IF EXISTS public.claim_sat_download_requests_atomic(text, integer, boolean);

CREATE OR REPLACE FUNCTION public.claim_sat_download_requests_atomic(
  p_company_id text,
  p_limit integer DEFAULT 10,
  p_ignore_backoff boolean DEFAULT false
)
RETURNS TABLE(
  id text,
  id_solicitud_sat text,
  cfdis_descargados integer,
  retry_count integer,
  completed_package_ids text[],
  backoff_minutes integer,
  tipo_solicitud text,
  fecha_inicial text,
  fecha_final text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_limit INTEGER := GREATEST(1, LEAST(COALESCE(p_limit, 10), 50));
BEGIN
  RETURN QUERY
  WITH candidates AS (
    SELECT r.id
    FROM public.sat_download_requests r
    WHERE r.company_id = p_company_id
      AND r.estado_solicitud IN ('ACEPTADA', 'EN_PROCESO')
      AND (r.sync_locked_until IS NULL OR r.sync_locked_until < pg_catalog.now())
      AND (p_ignore_backoff OR r.next_retry_at IS NULL OR r.next_retry_at <= pg_catalog.now())
    ORDER BY r.created_at DESC
    LIMIT v_limit
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.sat_download_requests t
  SET sync_locked_until = pg_catalog.now() + interval '2 minutes'
  FROM candidates c
  WHERE t.id = c.id
  RETURNING
    t.id,
    t.id_solicitud_sat,
    t.cfdis_descargados,
    COALESCE(t.retry_count, 0),
    COALESCE(t.completed_package_ids, '{}'::TEXT[]),
    COALESCE(t.backoff_minutes, 2),
    t.tipo_solicitud,
    t.fecha_inicial,
    t.fecha_final;
END;
$function$;

REVOKE ALL ON FUNCTION public.claim_sat_download_requests_atomic(text, integer, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_sat_download_requests_atomic(text, integer, boolean) TO postgres, service_role;

-- ----------------------------------------------------------------------------
-- 3. Atomic transactional RPCs
-- ----------------------------------------------------------------------------

-- 3a. public.create_company_with_seed_atomic
CREATE OR REPLACE FUNCTION public.create_company_with_seed_atomic(
  p_company JSONB,
  p_accounts JSONB,
  p_polizas JSONB DEFAULT '[]'::jsonb,
  p_movements JSONB DEFAULT '[]'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid TEXT := (SELECT auth.uid())::text;
  v_email TEXT := lower(coalesce((SELECT auth.jwt()) ->> 'email', ''));
  v_role TEXT := coalesce((SELECT auth.role()), '');
  v_is_super BOOLEAN := false;
  v_company_id TEXT;
  v_name TEXT;
  v_rfc TEXT;
  v_regimen TEXT;
  v_cp TEXT;
  v_mask TEXT;
  v_year INTEGER;
  v_period INTEGER;
  v_owner_id TEXT;
  v_org_id TEXT;
  v_created_at TIMESTAMPTZ;
  v_company_row public.companies%ROWTYPE;
  v_polizas JSONB := coalesce(p_polizas, '[]'::jsonb);
  v_movements JSONB := coalesce(p_movements, '[]'::jsonb);
  v_accounts_count INTEGER := 0;
  v_polizas_count INTEGER := 0;
  v_movements_count INTEGER := 0;
  v_single_poliza_id TEXT := NULL;
  v_bad_poliza_count INTEGER := 0;
  v_invalid_acc_count INTEGER := 0;
  v_invalid_mov_amount_count INTEGER := 0;
  v_orphan_mov_count INTEGER := 0;
  v_unbalanced_poliza TEXT;
BEGIN
  IF v_role <> 'service_role' THEN
    IF v_uid IS NULL OR trim(v_uid) = '' THEN
      RAISE EXCEPTION 'UNAUTHORIZED: Debes iniciar sesión para registrar una empresa.';
    END IF;
    IF public.is_user_suspended() THEN
      RAISE EXCEPTION 'USER_SUSPENDED: Tu cuenta está suspendida.';
    END IF;
    v_is_super := public.is_platform_superadmin();
    IF NOT v_is_super AND (
      public.get_platform_role() = 'SUPPORT_READONLY'
      OR public.has_only_readonly_memberships()
    ) THEN
      RAISE EXCEPTION 'UNAUTHORIZED: Tu cuenta tiene acceso de solo lectura.';
    END IF;
  END IF;

  IF pg_catalog.jsonb_typeof(p_company) <> 'object' THEN
    RAISE EXCEPTION 'INVALID_COMPANY_PAYLOAD: p_company debe ser un objeto JSONB.';
  END IF;

  IF pg_catalog.jsonb_typeof(p_accounts) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_ACCOUNTS_PAYLOAD: p_accounts debe ser un arreglo JSONB.';
  END IF;

  IF pg_catalog.jsonb_typeof(v_polizas) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_POLIZAS_PAYLOAD: p_polizas debe ser un arreglo JSONB.';
  END IF;

  IF pg_catalog.jsonb_typeof(v_movements) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_MOVEMENTS_PAYLOAD: p_movements debe ser un arreglo JSONB.';
  END IF;

  v_name := trim(coalesce(p_company ->> 'name', ''));
  v_rfc := upper(regexp_replace(trim(coalesce(p_company ->> 'rfc', '')), '[^A-Za-z0-9&Ñ]', '', 'g'));
  IF v_name = '' OR v_rfc = '' THEN
    RAISE EXCEPTION 'INVALID_COMPANY_PAYLOAD: name y rfc son obligatorios.';
  END IF;

  v_company_id := coalesce(
    nullif(trim(coalesce(p_company ->> 'id', '')), ''),
    'comp_' || lower(v_rfc) || '_' || substr(replace(pg_catalog.gen_random_uuid()::text, '-', ''), 1, 8)
  );
  v_regimen := coalesce(
    nullif(trim(coalesce(p_company ->> 'regimenFiscal', p_company ->> 'regimen_fiscal', '')), ''),
    '601 - General de Ley Personas Morales'
  );
  v_cp := coalesce(
    nullif(trim(coalesce(p_company ->> 'codigoPostal', p_company ->> 'codigo_postal', '')), ''),
    '06600'
  );
  v_mask := coalesce(
    nullif(trim(coalesce(p_company ->> 'maskFormat', p_company ->> 'mask_format', '')), ''),
    'XXX-XX-XXX'
  );
  v_year := coalesce(nullif(trim(coalesce(p_company ->> 'currentYear', p_company ->> 'current_year', '')), '')::integer, 2026);
  v_period := coalesce(nullif(trim(coalesce(p_company ->> 'currentPeriod', p_company ->> 'current_period', '')), '')::integer, 10);
  IF v_period < 1 OR v_period > 13 THEN
    RAISE EXCEPTION 'INVALID_PERIOD: currentPeriod (%) debe estar entre 1 y 13.', v_period;
  END IF;

  v_created_at := coalesce(
    nullif(trim(coalesce(p_company ->> 'createdAt', p_company ->> 'created_at', '')), '')::timestamptz,
    pg_catalog.now()
  );

  IF v_role = 'service_role' OR v_is_super THEN
    v_owner_id := coalesce(
      nullif(trim(coalesce(p_company ->> 'userId', p_company ->> 'user_id', '')), ''),
      v_uid
    );
  ELSE
    v_owner_id := v_uid;
  END IF;

  v_org_id := nullif(trim(coalesce(p_company ->> 'organizationId', p_company ->> 'organization_id', '')), '');
  IF v_org_id IS NULL AND v_owner_id IS NOT NULL AND v_owner_id <> 'demo' THEN
    v_org_id := 'ws_' || left(v_owner_id, 8);
  END IF;

  IF v_role <> 'service_role' AND NOT v_is_super AND v_org_id IS NOT NULL THEN
    IF NOT (
      v_org_id = v_uid
      OR v_org_id = ('ws_' || left(v_uid, 8))
      OR EXISTS (
        SELECT 1 FROM public.organizations o
        WHERE o.id = v_org_id AND o.owner_user_id = v_uid
      )
      OR EXISTS (
        SELECT 1
        FROM public.workspace_members wm
        WHERE wm.workspace_id = v_org_id
          AND wm.status = 'ACTIVO'
          AND wm.role IN ('SOCIO', 'CONTADOR')
          AND (
            wm.user_id = v_uid
            OR (wm.user_id IS NULL AND v_email <> '' AND lower(wm.email) = v_email)
          )
      )
    ) THEN
      RAISE EXCEPTION 'UNAUTHORIZED: La organización % no pertenece al usuario.', v_org_id;
    END IF;
  END IF;

  IF v_org_id IS NOT NULL AND v_owner_id IS NOT NULL AND v_owner_id <> 'demo' THEN
    INSERT INTO public.organizations (id, name, owner_user_id)
    VALUES (v_org_id, 'Despacho Contable', v_owner_id)
    ON CONFLICT (id) DO NOTHING;
  END IF;

  INSERT INTO public.companies (
    id, name, rfc, regimen_fiscal, codigo_postal, mask_format,
    current_year, current_period, created_at, user_id, organization_id
  )
  VALUES (
    v_company_id, v_name, v_rfc, v_regimen, v_cp, v_mask,
    v_year, v_period, v_created_at, v_owner_id, v_org_id
  )
  RETURNING * INTO v_company_row;

  IF pg_catalog.jsonb_array_length(p_accounts) > 0 THEN
    INSERT INTO public.accounts (
      id, company_id, code, name, parent_code, type, nature, level,
      is_affectable, sat_group_code, currency, initial_balance
    )
    SELECT
      coalesce(
        nullif(trim(coalesce(a ->> 'id', '')), ''),
        v_company_id || '_' || trim(a ->> 'code')
      ),
      v_company_id,
      trim(a ->> 'code'),
      coalesce(a ->> 'name', ''),
      nullif(trim(coalesce(a ->> 'parentCode', a ->> 'parent_code', '')), ''),
      coalesce(nullif(trim(coalesce(a ->> 'type', '')), ''), 'ACTIVO'),
      coalesce(nullif(trim(coalesce(a ->> 'nature', '')), ''), 'DEUDORA'),
      coalesce(nullif(trim(coalesce(a ->> 'level', '')), '')::integer, 3),
      coalesce((a ->> 'isAffectable')::boolean, (a ->> 'is_affectable')::boolean, true),
      coalesce(nullif(trim(coalesce(a ->> 'satGroupCode', a ->> 'sat_group_code', '')), ''), '100'),
      coalesce(nullif(trim(coalesce(a ->> 'currency', '')), ''), 'MXN'),
      round(coalesce((a ->> 'initialBalance')::numeric, (a ->> 'initial_balance')::numeric, 0), 2)
    FROM pg_catalog.jsonb_array_elements(p_accounts) AS a
    WHERE nullif(trim(coalesce(a ->> 'code', '')), '') IS NOT NULL;

    GET DIAGNOSTICS v_accounts_count = ROW_COUNT;
  END IF;

  IF pg_catalog.jsonb_array_length(v_polizas) > 0 THEN
    SELECT count(*)::integer INTO v_bad_poliza_count
    FROM pg_catalog.jsonb_array_elements(v_polizas) AS p
    WHERE coalesce(nullif(trim(coalesce(p ->> 'periodo', '')), '')::integer, v_period) NOT BETWEEN 1 AND 13;

    IF v_bad_poliza_count > 0 THEN
      RAISE EXCEPTION 'INVALID_PERIOD: Una o más pólizas semilla tienen un periodo inválido.';
    END IF;

    INSERT INTO public.polizas (
      id, company_id, tipo, folio, fecha, ejercicio, periodo,
      concepto, cfdi_uuid, origin, reversed_poliza_id, system_job_key, review_status, created_at
    )
    SELECT
      coalesce(
        nullif(trim(coalesce(p ->> 'id', '')), ''),
        'pol_' || substr(replace(pg_catalog.gen_random_uuid()::text, '-', ''), 1, 12)
      ),
      v_company_id,
      upper(trim(coalesce(nullif(p ->> 'tipo', ''), 'DIARIO'))),
      coalesce(nullif(trim(coalesce(p ->> 'folio', '')), '')::integer, row_number() OVER ()::integer),
      coalesce(nullif(trim(coalesce(p ->> 'fecha', '')), '')::timestamptz, v_created_at),
      coalesce(nullif(trim(coalesce(p ->> 'ejercicio', '')), '')::integer, v_year),
      coalesce(nullif(trim(coalesce(p ->> 'periodo', '')), '')::integer, v_period),
      coalesce(p ->> 'concepto', ''),
      nullif(upper(trim(coalesce(p ->> 'cfdiUuid', p ->> 'cfdi_uuid', ''))), ''),
      coalesce(nullif(trim(coalesce(p ->> 'origin', '')), ''), 'MANUAL'),
      nullif(trim(coalesce(p ->> 'reversedPolizaId', p ->> 'reversed_poliza_id', '')), ''),
      nullif(trim(coalesce(p ->> 'systemJobKey', p ->> 'system_job_key', '')), ''),
      CASE
        WHEN upper(trim(coalesce(p ->> 'reviewStatus', p ->> 'review_status', ''))) IN ('BORRADOR', 'REVISADA', 'APROBADA')
          THEN upper(trim(coalesce(p ->> 'reviewStatus', p ->> 'review_status', '')))
        ELSE 'APROBADA'
      END,
      coalesce(nullif(trim(coalesce(p ->> 'createdAt', p ->> 'created_at', '')), '')::timestamptz, v_created_at)
    FROM pg_catalog.jsonb_array_elements(v_polizas) AS p;

    GET DIAGNOSTICS v_polizas_count = ROW_COUNT;

    IF v_polizas_count = 1 THEN
      SELECT p.id INTO v_single_poliza_id
      FROM public.polizas p
      WHERE p.company_id = v_company_id
      LIMIT 1;
    END IF;

    IF pg_catalog.jsonb_array_length(v_movements) = 0 THEN
      RAISE EXCEPTION 'POLIZA_UNBALANCED: Las pólizas semilla requieren movimientos contables balanceados.';
    END IF;

    WITH resolved_movs AS (
      SELECT
        coalesce(
          nullif(trim(coalesce(m ->> 'id', '')), ''),
          'mov_' || substr(replace(pg_catalog.gen_random_uuid()::text, '-', ''), 1, 12)
        ) AS mov_id,
        coalesce(nullif(trim(coalesce(m ->> 'polizaId', m ->> 'poliza_id', '')), ''), v_single_poliza_id) AS poliza_id,
        a.id AS acc_id,
        coalesce(nullif(m ->> 'accountCode', ''), nullif(m ->> 'account_code', ''), a.code, '') AS acc_code,
        coalesce(nullif(m ->> 'accountName', ''), nullif(m ->> 'account_name', ''), a.name, '') AS acc_name,
        a.is_affectable AS acc_affectable,
        coalesce(m ->> 'referencia', '') AS referencia,
        coalesce(m ->> 'concepto', '') AS concepto,
        round(coalesce((m ->> 'cargo')::numeric, 0), 2) AS cargo,
        round(coalesce((m ->> 'abono')::numeric, 0), 2) AS abono,
        nullif(upper(trim(coalesce(m ->> 'cfdiUuid', m ->> 'cfdi_uuid', ''))), '') AS cfdi_uuid,
        nullif(trim(coalesce(m ->> 'paymentMethodSat', m ->> 'payment_method_sat', '')), '') AS payment_method_sat,
        nullif(trim(coalesce(m ->> 'bankCodeOri', m ->> 'bank_code_ori', '')), '') AS bank_code_ori,
        nullif(trim(coalesce(m ->> 'accountOri', m ->> 'account_ori', '')), '') AS account_ori,
        nullif(trim(coalesce(m ->> 'bankCodeDest', m ->> 'bank_code_dest', '')), '') AS bank_code_dest,
        nullif(trim(coalesce(m ->> 'accountDest', m ->> 'account_dest', '')), '') AS account_dest,
        nullif(trim(coalesce(m ->> 'beneficiaryName', m ->> 'beneficiary_name', '')), '') AS beneficiary_name,
        nullif(trim(coalesce(m ->> 'beneficiaryRfc', m ->> 'beneficiary_rfc', '')), '') AS beneficiary_rfc,
        nullif(trim(coalesce(m ->> 'chequeNum', m ->> 'cheque_num', '')), '') AS cheque_num,
        nullif(trim(coalesce(m ->> 'businessSegmentId', m ->> 'business_segment_id', '')), '') AS business_segment_id,
        nullif(trim(coalesce(m ->> 'cargoMe', m ->> 'cargo_me', '')), '')::numeric AS cargo_me,
        nullif(trim(coalesce(m ->> 'abonoMe', m ->> 'abono_me', '')), '')::numeric AS abono_me,
        nullif(trim(coalesce(m ->> 'tipoCambio', m ->> 'tipo_cambio', '')), '')::numeric AS tipo_cambio
      FROM pg_catalog.jsonb_array_elements(v_movements) AS m
      LEFT JOIN public.accounts a
        ON a.company_id = v_company_id
       AND (
         a.id = coalesce(m ->> 'accountId', m ->> 'account_id')
         OR (
           nullif(trim(coalesce(m ->> 'accountId', m ->> 'account_id', '')), '') IS NULL
           AND a.code = coalesce(m ->> 'accountCode', m ->> 'account_code')
         )
       )
    )
    SELECT
      count(*) FILTER (WHERE poliza_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.polizas p WHERE p.id = resolved_movs.poliza_id AND p.company_id = v_company_id
      ))::integer,
      count(*) FILTER (WHERE acc_id IS NULL OR acc_affectable IS DISTINCT FROM true)::integer,
      count(*) FILTER (WHERE cargo < 0 OR abono < 0 OR (cargo > 0 AND abono > 0))::integer
    INTO v_orphan_mov_count, v_invalid_acc_count, v_invalid_mov_amount_count
    FROM resolved_movs;

    IF v_orphan_mov_count > 0 THEN
      RAISE EXCEPTION 'INVALID_POLIZA_MOVEMENT: % movimiento(s) no referencian una póliza válida de la empresa.', v_orphan_mov_count;
    END IF;
    IF v_invalid_acc_count > 0 THEN
      RAISE EXCEPTION 'INVALID_ACCOUNT: % movimiento(s) referencian una cuenta inexistente o no afectable.', v_invalid_acc_count;
    END IF;
    IF v_invalid_mov_amount_count > 0 THEN
      RAISE EXCEPTION 'INVALID_MOVEMENT_AMOUNT: % movimiento(s) tienen importes negativos o cargo y abono simultáneos.', v_invalid_mov_amount_count;
    END IF;

    INSERT INTO public.poliza_movements (
      id, poliza_id, account_id, account_code, account_name,
      referencia, concepto, cargo, abono, cfdi_uuid,
      payment_method_sat, bank_code_ori, account_ori, bank_code_dest,
      account_dest, beneficiary_name, beneficiary_rfc, cheque_num, business_segment_id,
      cargo_me, abono_me, tipo_cambio
    )
    SELECT
      coalesce(
        nullif(trim(coalesce(m ->> 'id', '')), ''),
        'mov_' || substr(replace(pg_catalog.gen_random_uuid()::text, '-', ''), 1, 12)
      ),
      coalesce(nullif(trim(coalesce(m ->> 'polizaId', m ->> 'poliza_id', '')), ''), v_single_poliza_id),
      a.id,
      coalesce(nullif(m ->> 'accountCode', ''), nullif(m ->> 'account_code', ''), a.code, ''),
      coalesce(nullif(m ->> 'accountName', ''), nullif(m ->> 'account_name', ''), a.name, ''),
      coalesce(m ->> 'referencia', ''),
      coalesce(m ->> 'concepto', ''),
      round(coalesce((m ->> 'cargo')::numeric, 0), 2),
      round(coalesce((m ->> 'abono')::numeric, 0), 2),
      nullif(upper(trim(coalesce(m ->> 'cfdiUuid', m ->> 'cfdi_uuid', ''))), ''),
      nullif(trim(coalesce(m ->> 'paymentMethodSat', m ->> 'payment_method_sat', '')), ''),
      nullif(trim(coalesce(m ->> 'bankCodeOri', m ->> 'bank_code_ori', '')), ''),
      nullif(trim(coalesce(m ->> 'accountOri', m ->> 'account_ori', '')), ''),
      nullif(trim(coalesce(m ->> 'bankCodeDest', m ->> 'bank_code_dest', '')), ''),
      nullif(trim(coalesce(m ->> 'accountDest', m ->> 'account_dest', '')), ''),
      nullif(trim(coalesce(m ->> 'beneficiaryName', m ->> 'beneficiary_name', '')), ''),
      nullif(trim(coalesce(m ->> 'beneficiaryRfc', m ->> 'beneficiary_rfc', '')), ''),
      nullif(trim(coalesce(m ->> 'chequeNum', m ->> 'cheque_num', '')), ''),
      nullif(trim(coalesce(m ->> 'businessSegmentId', m ->> 'business_segment_id', '')), ''),
      nullif(trim(coalesce(m ->> 'cargoMe', m ->> 'cargo_me', '')), '')::numeric,
      nullif(trim(coalesce(m ->> 'abonoMe', m ->> 'abono_me', '')), '')::numeric,
      nullif(trim(coalesce(m ->> 'tipoCambio', m ->> 'tipo_cambio', '')), '')::numeric
    FROM pg_catalog.jsonb_array_elements(v_movements) AS m
    JOIN public.accounts a
      ON a.company_id = v_company_id
     AND (
       a.id = coalesce(m ->> 'accountId', m ->> 'account_id')
       OR (
         nullif(trim(coalesce(m ->> 'accountId', m ->> 'account_id', '')), '') IS NULL
         AND a.code = coalesce(m ->> 'accountCode', m ->> 'account_code')
       )
     );

    GET DIAGNOSTICS v_movements_count = ROW_COUNT;

    SELECT p.id INTO v_unbalanced_poliza
    FROM public.polizas p
    LEFT JOIN public.poliza_movements pm ON pm.poliza_id = p.id
    WHERE p.company_id = v_company_id
    GROUP BY p.id
    HAVING count(pm.id) < 2
       OR coalesce(sum(pm.cargo), 0) <= 0
       OR coalesce(sum(pm.cargo), 0) <> coalesce(sum(pm.abono), 0)
    LIMIT 1;

    IF v_unbalanced_poliza IS NOT NULL THEN
      RAISE EXCEPTION 'POLIZA_UNBALANCED: La póliza semilla % no cumple partida doble.', v_unbalanced_poliza;
    END IF;
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'id', v_company_id,
    'company', pg_catalog.to_jsonb(v_company_row),
    'accountsCount', v_accounts_count,
    'polizasCount', v_polizas_count,
    'movementsCount', v_movements_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_company_with_seed_atomic(JSONB, JSONB, JSONB, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_company_with_seed_atomic(JSONB, JSONB, JSONB, JSONB) TO authenticated, service_role;

-- 3b. public.close_year_poliza_atomic
CREATE OR REPLACE FUNCTION public.close_year_poliza_atomic(
  p_company_id TEXT,
  p_ejercicio INTEGER,
  p_poliza JSONB,
  p_movements JSONB,
  p_switch_to_period_13 BOOLEAN DEFAULT true
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_role TEXT := coalesce((SELECT auth.role()), '');
  v_comp_exists TEXT;
  v_old_id TEXT;
  v_poliza_norm JSONB;
  v_res JSONB;
  v_switch BOOLEAN := coalesce(p_switch_to_period_13, true);
BEGIN
  IF p_company_id IS NULL OR trim(p_company_id) = '' THEN
    RAISE EXCEPTION 'INVALID_COMPANY_ID: El identificador de empresa es obligatorio.';
  END IF;

  IF p_ejercicio IS NULL OR p_ejercicio < 2000 OR p_ejercicio > 2100 THEN
    RAISE EXCEPTION 'INVALID_YEAR: El ejercicio fiscal (%) debe estar entre 2000 y 2100.', p_ejercicio;
  END IF;

  IF v_role <> 'service_role' AND NOT public.has_company_role(p_company_id, 'CONTADOR') THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Se requiere rol CONTADOR o superior para ejecutar el cierre anual.';
  END IF;

  IF pg_catalog.jsonb_typeof(p_poliza) <> 'object' THEN
    RAISE EXCEPTION 'INVALID_POLIZA_PAYLOAD: p_poliza debe ser un objeto JSONB.';
  END IF;

  IF pg_catalog.jsonb_typeof(p_movements) <> 'array' OR pg_catalog.jsonb_array_length(p_movements) = 0 THEN
    RAISE EXCEPTION 'INVALID_MOVEMENTS_PAYLOAD: p_movements debe ser un arreglo JSONB no vacío.';
  END IF;

  SELECT c.id INTO v_comp_exists
  FROM public.companies c
  WHERE c.id = p_company_id
  FOR UPDATE;

  IF v_comp_exists IS NULL THEN
    RAISE EXCEPTION 'COMPANY_NOT_FOUND: Empresa % no encontrada.', p_company_id;
  END IF;

  IF v_role <> 'service_role' AND public.is_period_locked(p_company_id, p_ejercicio, 13) THEN
    RAISE EXCEPTION 'PERIOD_LOCKED: El periodo 13/% está cerrado ante el SAT.', p_ejercicio;
  END IF;

  FOR v_old_id IN
    SELECT p.id
    FROM public.polizas p
    WHERE p.company_id = p_company_id
      AND p.ejercicio = p_ejercicio
      AND p.periodo = 13
      AND (
        upper(coalesce(p.origin, '')) = 'CIERRE_ANUAL'
        OR p.system_job_key = ('CIERRE_ANUAL:' || p_ejercicio::text)
      )
    ORDER BY p.id
    FOR UPDATE
  LOOP
    PERFORM public.delete_poliza_atomic(p_company_id, v_old_id);
  END LOOP;

  v_poliza_norm := p_poliza || pg_catalog.jsonb_build_object(
    'tipo', coalesce(nullif(upper(trim(coalesce(p_poliza ->> 'tipo', ''))), ''), 'DIARIO'),
    'fecha', coalesce(nullif(trim(coalesce(p_poliza ->> 'fecha', '')), ''), p_ejercicio::text || '-12-31'),
    'ejercicio', p_ejercicio,
    'periodo', 13,
    'origin', 'CIERRE_ANUAL',
    'systemJobKey', coalesce(
      nullif(trim(coalesce(p_poliza ->> 'systemJobKey', p_poliza ->> 'system_job_key', '')), ''),
      'CIERRE_ANUAL:' || p_ejercicio::text
    )
  );

  v_res := public.upsert_poliza_atomic(p_company_id, v_poliza_norm, p_movements);

  IF v_switch THEN
    UPDATE public.companies
    SET current_year = p_ejercicio,
        current_period = 13
    WHERE id = p_company_id;
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'closed', true,
    'polizaId', v_res ->> 'id',
    'companyId', p_company_id,
    'folio', (v_res ->> 'folio')::integer,
    'ejercicio', p_ejercicio,
    'periodo', 13,
    'switchedToPeriod13', v_switch,
    'reviewStatus', v_res ->> 'reviewStatus'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.close_year_poliza_atomic(TEXT, INTEGER, JSONB, JSONB, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.close_year_poliza_atomic(TEXT, INTEGER, JSONB, JSONB, BOOLEAN) TO authenticated, service_role;

-- 3c. public.save_inventory_period_with_poliza_atomic
CREATE OR REPLACE FUNCTION public.save_inventory_period_with_poliza_atomic(
  p_company_id TEXT,
  p_inventory JSONB,
  p_poliza JSONB DEFAULT NULL,
  p_movements JSONB DEFAULT NULL,
  p_previous_poliza_id TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_role TEXT := coalesce((SELECT auth.role()), '');
  v_ejercicio INTEGER;
  v_periodo INTEGER;
  v_initial NUMERIC;
  v_purchases_override NUMERIC;
  v_final NUMERIC;
  v_method TEXT;
  v_inv_id TEXT;
  v_explicit_poliza_id TEXT;
  v_has_explicit_poliza_key BOOLEAN;
  v_prev_poliza_id TEXT := nullif(trim(coalesce(p_previous_poliza_id, '')), '');
  v_target_poliza_id TEXT;
  v_prev_in_same_period BOOLEAN := false;
  v_poliza_norm JSONB;
  v_poliza_res JSONB;
  v_poliza_id TEXT := NULL;
  v_poliza_folio INTEGER := NULL;
  v_inv_row public.inventory_periods%ROWTYPE;
BEGIN
  IF p_company_id IS NULL OR trim(p_company_id) = '' THEN
    RAISE EXCEPTION 'INVALID_COMPANY_ID: El identificador de empresa es obligatorio.';
  END IF;

  IF v_role <> 'service_role' AND NOT public.has_company_role(p_company_id, 'CONTADOR') THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Se requiere rol CONTADOR o superior para guardar inventarios o póliza de costo de ventas.';
  END IF;

  IF pg_catalog.jsonb_typeof(p_inventory) <> 'object' THEN
    RAISE EXCEPTION 'INVALID_INVENTORY_PAYLOAD: p_inventory debe ser un objeto JSONB.';
  END IF;

  v_ejercicio := (p_inventory ->> 'ejercicio')::integer;
  v_periodo := (p_inventory ->> 'periodo')::integer;

  IF v_ejercicio IS NULL OR v_ejercicio < 2000 OR v_ejercicio > 2100 THEN
    RAISE EXCEPTION 'INVALID_YEAR: El ejercicio debe estar entre 2000 y 2100.';
  END IF;
  IF v_periodo IS NULL OR v_periodo < 1 OR v_periodo > 13 THEN
    RAISE EXCEPTION 'INVALID_PERIOD: El periodo debe estar entre 1 y 13.';
  END IF;

  IF v_role <> 'service_role' AND public.is_period_locked(p_company_id, v_ejercicio, v_periodo) THEN
    RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT.', v_periodo, v_ejercicio;
  END IF;

  v_initial := round(greatest(0, coalesce((p_inventory ->> 'initialInventory')::numeric, (p_inventory ->> 'initial_inventory')::numeric, 0)), 2);
  v_purchases_override := CASE
    WHEN (p_inventory ? 'purchasesOverride' AND nullif(trim(coalesce(p_inventory ->> 'purchasesOverride', '')), '') IS NOT NULL)
      THEN round(greatest(0, (p_inventory ->> 'purchasesOverride')::numeric), 2)
    WHEN (p_inventory ? 'purchases_override' AND nullif(trim(coalesce(p_inventory ->> 'purchases_override', '')), '') IS NOT NULL)
      THEN round(greatest(0, (p_inventory ->> 'purchases_override')::numeric), 2)
    ELSE NULL
  END;
  v_final := round(greatest(0, coalesce((p_inventory ->> 'finalInventory')::numeric, (p_inventory ->> 'final_inventory')::numeric, 0)), 2);
  v_method := upper(coalesce(nullif(trim(coalesce(p_inventory ->> 'method', '')), ''), 'ANALITICO'));
  IF v_method NOT IN ('ANALITICO', 'PERPETUO') THEN
    RAISE EXCEPTION 'INVALID_INVENTORY_METHOD: Método de inventario inválido (%).', v_method;
  END IF;

  v_inv_id := coalesce(
    nullif(trim(coalesce(p_inventory ->> 'id', '')), ''),
    'inv_' || p_company_id || '_' || v_ejercicio::text || '_' || v_periodo::text
  );

  v_has_explicit_poliza_key := (p_inventory ? 'polizaId') OR (p_inventory ? 'poliza_id');
  v_explicit_poliza_id := nullif(trim(coalesce(p_inventory ->> 'polizaId', p_inventory ->> 'poliza_id', '')), '');

  IF p_poliza IS NOT NULL AND pg_catalog.jsonb_typeof(p_poliza) <> 'null' THEN
    IF pg_catalog.jsonb_typeof(p_poliza) <> 'object' THEN
      RAISE EXCEPTION 'INVALID_POLIZA_PAYLOAD: p_poliza debe ser un objeto JSONB.';
    END IF;
    IF p_movements IS NULL OR pg_catalog.jsonb_typeof(p_movements) <> 'array' OR pg_catalog.jsonb_array_length(p_movements) = 0 THEN
      RAISE EXCEPTION 'INVALID_MOVEMENTS_PAYLOAD: p_movements debe ser un arreglo JSONB no vacío.';
    END IF;

    v_target_poliza_id := nullif(trim(coalesce(p_poliza ->> 'id', '')), '');
    IF v_prev_poliza_id IS NOT NULL THEN
      SELECT EXISTS (
        SELECT 1 FROM public.polizas p
        WHERE p.id = v_prev_poliza_id
          AND p.company_id = p_company_id
          AND p.ejercicio = v_ejercicio
          AND p.periodo = v_periodo
      ) INTO v_prev_in_same_period;

      IF v_target_poliza_id IS NULL AND v_prev_in_same_period THEN
        v_target_poliza_id := v_prev_poliza_id;
      END IF;
    END IF;

    v_poliza_norm := p_poliza || pg_catalog.jsonb_build_object(
      'ejercicio', v_ejercicio,
      'periodo', v_periodo,
      'systemJobKey', coalesce(
        nullif(trim(coalesce(p_poliza ->> 'systemJobKey', p_poliza ->> 'system_job_key', '')), ''),
        'COSTO_VENTAS:' || v_ejercicio::text || ':' || v_periodo::text
      )
    );
    IF v_target_poliza_id IS NOT NULL THEN
      v_poliza_norm := v_poliza_norm || pg_catalog.jsonb_build_object('id', v_target_poliza_id);
    END IF;

    v_poliza_res := public.upsert_poliza_atomic(p_company_id, v_poliza_norm, p_movements);
    v_poliza_id := v_poliza_res ->> 'id';
    v_poliza_folio := (v_poliza_res ->> 'folio')::integer;
  ELSE
    v_poliza_id := v_explicit_poliza_id;
  END IF;

  INSERT INTO public.inventory_periods (
    id, company_id, ejercicio, periodo, initial_inventory,
    purchases_override, final_inventory, method, poliza_id, updated_at
  )
  VALUES (
    v_inv_id, p_company_id, v_ejercicio, v_periodo, v_initial,
    v_purchases_override, v_final, v_method, v_poliza_id, pg_catalog.now()
  )
  ON CONFLICT (company_id, ejercicio, periodo) DO UPDATE SET
    initial_inventory = EXCLUDED.initial_inventory,
    purchases_override = EXCLUDED.purchases_override,
    final_inventory = EXCLUDED.final_inventory,
    method = EXCLUDED.method,
    poliza_id = CASE
      WHEN v_poliza_id IS NOT NULL THEN v_poliza_id
      WHEN v_has_explicit_poliza_key THEN EXCLUDED.poliza_id
      ELSE public.inventory_periods.poliza_id
    END,
    updated_at = EXCLUDED.updated_at
  RETURNING * INTO v_inv_row;

  IF p_poliza IS NOT NULL
     AND pg_catalog.jsonb_typeof(p_poliza) <> 'null'
     AND v_prev_poliza_id IS NOT NULL
     AND v_prev_poliza_id IS DISTINCT FROM v_poliza_id
     AND EXISTS (
       SELECT 1 FROM public.polizas p
       WHERE p.id = v_prev_poliza_id AND p.company_id = p_company_id
     ) THEN
    PERFORM public.delete_poliza_atomic(p_company_id, v_prev_poliza_id);
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'inventory', pg_catalog.to_jsonb(v_inv_row),
    'polizaId', v_inv_row.poliza_id,
    'folio', v_poliza_folio
  );
END;
$$;

REVOKE ALL ON FUNCTION public.save_inventory_period_with_poliza_atomic(TEXT, JSONB, JSONB, JSONB, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_inventory_period_with_poliza_atomic(TEXT, JSONB, JSONB, JSONB, TEXT) TO authenticated, service_role;

-- 3d. public.apply_fixed_asset_baja_atomic
CREATE OR REPLACE FUNCTION public.apply_fixed_asset_baja_atomic(
  p_company_id TEXT,
  p_asset_id TEXT,
  p_fecha_baja TEXT,
  p_precio_venta NUMERIC,
  p_poliza JSONB DEFAULT NULL,
  p_movements JSONB DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_role TEXT := coalesce((SELECT auth.role()), '');
  v_baja_date DATE;
  v_baja_year INTEGER;
  v_baja_month INTEGER;
  v_precio_venta NUMERIC;
  v_asset public.fixed_assets%ROWTYPE;
  v_poliza_norm JSONB;
  v_poliza_res JSONB;
  v_poliza_id TEXT := NULL;
  v_folio INTEGER := NULL;
BEGIN
  IF p_company_id IS NULL OR trim(p_company_id) = '' THEN
    RAISE EXCEPTION 'INVALID_COMPANY_ID: El identificador de empresa es obligatorio.';
  END IF;
  IF p_asset_id IS NULL OR trim(p_asset_id) = '' THEN
    RAISE EXCEPTION 'INVALID_ASSET_ID: El identificador del activo fijo es obligatorio.';
  END IF;

  IF v_role <> 'service_role' AND NOT public.has_company_role(p_company_id, 'CONTADOR') THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Se requiere rol CONTADOR o superior para dar de baja activos fijos.';
  END IF;

  IF p_fecha_baja IS NULL OR trim(p_fecha_baja) !~ '^\d{4}-\d{2}-\d{2}' THEN
    RAISE EXCEPTION 'INVALID_BAJA_DATE: La fecha de baja (%) debe tener formato YYYY-MM-DD.', coalesce(p_fecha_baja, '');
  END IF;

  v_baja_date := left(trim(p_fecha_baja), 10)::date;
  v_baja_year := EXTRACT(YEAR FROM v_baja_date)::integer;
  v_baja_month := EXTRACT(MONTH FROM v_baja_date)::integer;
  v_precio_venta := round(coalesce(p_precio_venta, 0), 2);
  IF v_precio_venta < 0 THEN
    RAISE EXCEPTION 'INVALID_SALE_PRICE: El precio de venta no puede ser negativo.';
  END IF;

  IF v_role <> 'service_role' AND public.is_period_locked(p_company_id, v_baja_year, v_baja_month) THEN
    RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT y no permite bajas de activos.', v_baja_month, v_baja_year;
  END IF;

  SELECT * INTO v_asset
  FROM public.fixed_assets fa
  WHERE fa.id = p_asset_id
    AND fa.company_id = p_company_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ASSET_NOT_FOUND: Activo fijo no encontrado en la empresa.';
  END IF;

  IF v_asset.estatus = 'BAJA' THEN
    RAISE EXCEPTION 'ASSET_ALREADY_RETIRED: El activo ya se encuentra dado de baja.';
  END IF;

  IF p_poliza IS NOT NULL AND pg_catalog.jsonb_typeof(p_poliza) <> 'null' THEN
    IF pg_catalog.jsonb_typeof(p_poliza) <> 'object' THEN
      RAISE EXCEPTION 'INVALID_POLIZA_PAYLOAD: p_poliza debe ser un objeto JSONB.';
    END IF;
    IF p_movements IS NULL OR pg_catalog.jsonb_typeof(p_movements) <> 'array' OR pg_catalog.jsonb_array_length(p_movements) = 0 THEN
      RAISE EXCEPTION 'INVALID_MOVEMENTS_PAYLOAD: p_movements debe ser un arreglo JSONB no vacío.';
    END IF;

    v_poliza_norm := p_poliza || pg_catalog.jsonb_build_object(
      'fecha', coalesce(nullif(trim(coalesce(p_poliza ->> 'fecha', '')), ''), v_baja_date::text),
      'ejercicio', v_baja_year,
      'periodo', v_baja_month
    );

    v_poliza_res := public.upsert_poliza_atomic(p_company_id, v_poliza_norm, p_movements);
    v_poliza_id := v_poliza_res ->> 'id';
    v_folio := (v_poliza_res ->> 'folio')::integer;
  END IF;

  UPDATE public.fixed_assets
  SET estatus = 'BAJA',
      fecha_baja = v_baja_date,
      precio_venta = v_precio_venta,
      baja_poliza_id = v_poliza_id
  WHERE id = p_asset_id
    AND company_id = p_company_id
    AND estatus <> 'BAJA';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ASSET_ALREADY_RETIRED: No se pudo actualizar el activo fijo a estatus BAJA (posible baja concurrente).';
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'assetId', p_asset_id,
    'companyId', p_company_id,
    'estatus', 'BAJA',
    'fechaBaja', v_baja_date::text,
    'precioVenta', v_precio_venta,
    'bajaPolizaId', v_poliza_id,
    'polizaId', v_poliza_id,
    'folio', v_folio
  );
END;
$$;

REVOKE ALL ON FUNCTION public.apply_fixed_asset_baja_atomic(TEXT, TEXT, TEXT, NUMERIC, JSONB, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apply_fixed_asset_baja_atomic(TEXT, TEXT, TEXT, NUMERIC, JSONB, JSONB) TO authenticated, service_role;

-- 3e. public.apply_depreciation_poliza_atomic
CREATE OR REPLACE FUNCTION public.apply_depreciation_poliza_atomic(
  p_company_id TEXT,
  p_ejercicio INTEGER,
  p_periodo INTEGER,
  p_poliza JSONB,
  p_movements JSONB,
  p_asset_updates JSONB,
  p_depreciation_entries JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_role TEXT := coalesce((SELECT auth.role()), '');
  v_job_key TEXT;
  v_poliza_norm JSONB;
  v_poliza_res JSONB;
  v_poliza_id TEXT;
  v_folio INTEGER;
  v_review_status TEXT;
  v_upd_elem JSONB;
  v_upd_asset_id TEXT;
  v_upd_months INTEGER;
  v_upd_status TEXT;
  v_updated_assets_count INTEGER := 0;
  v_invalid_entry_assets INTEGER := 0;
  v_entries_count INTEGER := 0;
  v_prev_bypass TEXT := pg_catalog.current_setting('librepaq.bypass_period_lock', true);
BEGIN
  IF p_company_id IS NULL OR trim(p_company_id) = '' THEN
    RAISE EXCEPTION 'INVALID_COMPANY_ID: El identificador de empresa es obligatorio.';
  END IF;

  IF p_ejercicio IS NULL OR p_ejercicio < 2000 OR p_ejercicio > 2100 THEN
    RAISE EXCEPTION 'INVALID_YEAR: El ejercicio debe estar entre 2000 y 2100.';
  END IF;
  IF p_periodo IS NULL OR p_periodo < 1 OR p_periodo > 13 THEN
    RAISE EXCEPTION 'INVALID_PERIOD: El periodo debe estar entre 1 y 13.';
  END IF;

  IF v_role <> 'service_role' AND NOT public.has_company_role(p_company_id, 'CONTADOR') THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Se requiere rol CONTADOR o superior para registrar depreciación de activos fijos.';
  END IF;

  IF v_role <> 'service_role' AND public.is_period_locked(p_company_id, p_ejercicio, p_periodo) THEN
    RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT.', p_periodo, p_ejercicio;
  END IF;

  IF pg_catalog.jsonb_typeof(p_poliza) <> 'object' THEN
    RAISE EXCEPTION 'INVALID_POLIZA_PAYLOAD: p_poliza debe ser un objeto JSONB.';
  END IF;
  IF pg_catalog.jsonb_typeof(p_movements) <> 'array' OR pg_catalog.jsonb_array_length(p_movements) = 0 THEN
    RAISE EXCEPTION 'INVALID_MOVEMENTS_PAYLOAD: p_movements debe ser un arreglo JSONB no vacío.';
  END IF;
  IF pg_catalog.jsonb_typeof(p_asset_updates) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_ASSET_UPDATES_PAYLOAD: p_asset_updates debe ser un arreglo JSONB.';
  END IF;
  IF pg_catalog.jsonb_typeof(p_depreciation_entries) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_DEPRECIATION_ENTRIES_PAYLOAD: p_depreciation_entries debe ser un arreglo JSONB.';
  END IF;

  v_job_key := coalesce(
    nullif(trim(coalesce(p_poliza ->> 'systemJobKey', p_poliza ->> 'system_job_key', '')), ''),
    'DEPRECIATION:' || p_ejercicio::text || '-' || lpad(p_periodo::text, 2, '0')
  );

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(p_company_id || ':' || v_job_key)
  );

  IF EXISTS (
    SELECT 1 FROM public.polizas p
    WHERE p.company_id = p_company_id
      AND p.ejercicio = p_ejercicio
      AND p.periodo = p_periodo
      AND (
        p.system_job_key = v_job_key
        OR upper(coalesce(p.origin, '')) = 'DEPRECIACION'
      )
      AND p.id IS DISTINCT FROM nullif(trim(coalesce(p_poliza ->> 'id', '')), '')
  ) OR EXISTS (
    SELECT 1 FROM public.fixed_asset_depreciation_entries e
    WHERE e.company_id = p_company_id
      AND e.ejercicio = p_ejercicio
      AND e.periodo = p_periodo
      AND e.poliza_id IS DISTINCT FROM nullif(trim(coalesce(p_poliza ->> 'id', '')), '')
  ) THEN
    RAISE EXCEPTION 'DEPRECIATION_ALREADY_EXISTS: Ya existe una póliza de depreciación registrada para %-%', p_ejercicio, lpad(p_periodo::text, 2, '0');
  END IF;

  v_poliza_norm := p_poliza || pg_catalog.jsonb_build_object(
    'ejercicio', p_ejercicio,
    'periodo', p_periodo,
    'systemJobKey', v_job_key
  );

  v_poliza_res := public.upsert_poliza_atomic(p_company_id, v_poliza_norm, p_movements);
  v_poliza_id := v_poliza_res ->> 'id';
  v_folio := (v_poliza_res ->> 'folio')::integer;
  v_review_status := v_poliza_res ->> 'reviewStatus';

  IF pg_catalog.jsonb_array_length(p_asset_updates) > 0 THEN
    -- Period lock for (p_ejercicio, p_periodo) was already verified above; bypass
    -- fixed_assets.update fallback on companies.current_period so open-period
    -- depreciation works even if companies.current_period points to another closed month.
    PERFORM pg_catalog.set_config('librepaq.bypass_period_lock', 'true', true);

    FOR v_upd_elem IN SELECT value FROM pg_catalog.jsonb_array_elements(p_asset_updates) LOOP
      v_upd_asset_id := nullif(trim(coalesce(v_upd_elem ->> 'assetId', v_upd_elem ->> 'asset_id', v_upd_elem ->> 'id', '')), '');
      v_upd_months := greatest(0, coalesce((v_upd_elem ->> 'mesesDepreciadosPrevios')::integer, (v_upd_elem ->> 'meses_depreciados_previos')::integer, 0));
      v_upd_status := upper(coalesce(nullif(trim(coalesce(v_upd_elem ->> 'estatus', '')), ''), 'ACTIVO'));

      IF v_upd_asset_id IS NULL THEN
        RAISE EXCEPTION 'INVALID_ASSET_UPDATE: Cada elemento de p_asset_updates debe incluir id o assetId.';
      END IF;
      IF v_upd_status NOT IN ('ACTIVO', 'TOTALMENTE_DEPRECIADO') THEN
        RAISE EXCEPTION 'INVALID_ASSET_STATUS: Estatus de depreciación inválido (%).', v_upd_status;
      END IF;

      UPDATE public.fixed_assets fa
      SET meses_depreciados_previos = v_upd_months,
          estatus = v_upd_status
      WHERE fa.id = v_upd_asset_id
        AND fa.company_id = p_company_id
        AND fa.estatus <> 'BAJA';

      IF NOT FOUND THEN
        RAISE EXCEPTION 'ASSET_NOT_FOUND: Activo fijo % no encontrado o ya dado de baja.', v_upd_asset_id;
      END IF;
      v_updated_assets_count := v_updated_assets_count + 1;
    END LOOP;

    PERFORM pg_catalog.set_config('librepaq.bypass_period_lock', coalesce(v_prev_bypass, ''), true);
  END IF;

  IF pg_catalog.jsonb_array_length(p_depreciation_entries) > 0 THEN
    SELECT count(*)::integer INTO v_invalid_entry_assets
    FROM pg_catalog.jsonb_array_elements(p_depreciation_entries) AS e
    LEFT JOIN public.fixed_assets fa
      ON fa.id = coalesce(e ->> 'assetId', e ->> 'asset_id')
     AND fa.company_id = p_company_id
    WHERE fa.id IS NULL;

    IF v_invalid_entry_assets > 0 THEN
      RAISE EXCEPTION 'ASSET_NOT_FOUND: % entrada(s) de depreciación referencian activos inexistentes en la empresa.', v_invalid_entry_assets;
    END IF;

    INSERT INTO public.fixed_asset_depreciation_entries (
      id, company_id, asset_id, ejercicio, periodo,
      dep_contable, dep_fiscal_actualizada, factor_inpc, poliza_id
    )
    SELECT
      coalesce(
        nullif(trim(coalesce(e ->> 'id', '')), ''),
        'fade_' || coalesce(e ->> 'assetId', e ->> 'asset_id') || '_' || p_ejercicio::text || '_' || p_periodo::text
      ),
      p_company_id,
      coalesce(e ->> 'assetId', e ->> 'asset_id'),
      p_ejercicio,
      p_periodo,
      round(coalesce((e ->> 'depContable')::numeric, (e ->> 'dep_contable')::numeric, 0), 2),
      round(coalesce((e ->> 'depFiscalActualizada')::numeric, (e ->> 'dep_fiscal_actualizada')::numeric, 0), 2),
      coalesce((e ->> 'factorInpc')::numeric, (e ->> 'factor_inpc')::numeric, 1),
      v_poliza_id
    FROM pg_catalog.jsonb_array_elements(p_depreciation_entries) AS e
    ON CONFLICT (asset_id, ejercicio, periodo) DO UPDATE SET
      dep_contable = EXCLUDED.dep_contable,
      dep_fiscal_actualizada = EXCLUDED.dep_fiscal_actualizada,
      factor_inpc = EXCLUDED.factor_inpc,
      poliza_id = EXCLUDED.poliza_id;

    GET DIAGNOSTICS v_entries_count = ROW_COUNT;
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'polizaId', v_poliza_id,
    'companyId', p_company_id,
    'folio', v_folio,
    'ejercicio', p_ejercicio,
    'periodo', p_periodo,
    'updatedAssetsCount', v_updated_assets_count,
    'entriesCount', v_entries_count,
    'reviewStatus', v_review_status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.apply_depreciation_poliza_atomic(TEXT, INTEGER, INTEGER, JSONB, JSONB, JSONB, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apply_depreciation_poliza_atomic(TEXT, INTEGER, INTEGER, JSONB, JSONB, JSONB, JSONB) TO authenticated, service_role;
