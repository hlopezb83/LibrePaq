-- ============================================================================
-- LIBREPAQ PRO — DECLARATIVE SCHEMA: 60_summary_and_batch_rpcs.sql
-- Definiciones canónicas de Ola 1 (RPCs transaccionales atómicas y claim SAT),
-- Ola 2 (agregación SQL y batch RPCs), cron jobs SAT, monitor despacho y Admin.
-- ============================================================================

-- Source: 20261223000001_ola1_rpc_security_and_schema_baseline.sql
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

-- Source: 20261223000001_ola1_rpc_security_and_schema_baseline.sql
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

-- Source: 20261223000001_ola1_rpc_security_and_schema_baseline.sql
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

-- Source: 20261223000001_ola1_rpc_security_and_schema_baseline.sql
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

-- Source: 20261223000001_ola1_rpc_security_and_schema_baseline.sql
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

-- Source: 20261223000001_ola1_rpc_security_and_schema_baseline.sql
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

-- Source: 20261224000001_ola2_summary_and_batch_rpcs.sql
CREATE OR REPLACE FUNCTION public.get_company_movement_summary_rpc(
  p_company_id TEXT,
  p_max_ejercicio INTEGER
)
RETURNS TABLE (
  account_id TEXT,
  ejercicio INTEGER,
  periodo INTEGER,
  origin TEXT,
  cargo NUMERIC,
  abono NUMERIC
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_role TEXT := coalesce((SELECT auth.role()), '');
BEGIN
  IF p_company_id IS NULL OR trim(p_company_id) = '' THEN
    RAISE EXCEPTION 'INVALID_COMPANY_ID: El identificador de empresa es obligatorio.';
  END IF;

  IF v_role <> 'service_role' AND NOT public.has_company_role(p_company_id, 'CLIENTE_LECTURA') THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Sin permisos de lectura para consultar balanza de la empresa %.', p_company_id;
  END IF;

  RETURN QUERY
  SELECT
    pm.account_id,
    p.ejercicio,
    p.periodo,
    p.origin,
    coalesce(sum(pm.cargo), 0)::NUMERIC AS cargo,
    coalesce(sum(pm.abono), 0)::NUMERIC AS abono
  FROM public.poliza_movements pm
  INNER JOIN public.polizas p ON p.id = pm.poliza_id
  WHERE p.company_id = p_company_id
    AND p.ejercicio <= p_max_ejercicio
  GROUP BY pm.account_id, p.ejercicio, p.periodo, p.origin;
END;
$$;

REVOKE ALL ON FUNCTION public.get_company_movement_summary_rpc(TEXT, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_company_movement_summary_rpc(TEXT, INTEGER) TO authenticated, service_role;

-- Source: 20261224000001_ola2_summary_and_batch_rpcs.sql
CREATE OR REPLACE FUNCTION public.get_company_monthly_trend_rpc(
  p_company_id TEXT,
  p_ejercicio INTEGER
)
RETURNS TABLE (
  periodo INTEGER,
  account_type TEXT,
  account_code TEXT,
  sat_group_code TEXT,
  cargo NUMERIC,
  abono NUMERIC
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_role TEXT := coalesce((SELECT auth.role()), '');
BEGIN
  IF p_company_id IS NULL OR trim(p_company_id) = '' THEN
    RAISE EXCEPTION 'INVALID_COMPANY_ID: El identificador de empresa es obligatorio.';
  END IF;

  IF v_role <> 'service_role' AND NOT public.has_company_role(p_company_id, 'CLIENTE_LECTURA') THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Sin permisos de lectura para consultar tendencia de la empresa %.', p_company_id;
  END IF;

  RETURN QUERY
  SELECT
    p.periodo,
    a.type AS account_type,
    a.code AS account_code,
    a.sat_group_code,
    coalesce(sum(pm.cargo), 0)::NUMERIC AS cargo,
    coalesce(sum(pm.abono), 0)::NUMERIC AS abono
  FROM public.poliza_movements pm
  INNER JOIN public.polizas p ON p.id = pm.poliza_id
  INNER JOIN public.accounts a ON a.id = pm.account_id
  WHERE p.company_id = p_company_id
    AND p.ejercicio = p_ejercicio
    AND p.periodo BETWEEN 1 AND 12
    AND a.type IN ('INGRESOS', 'COSTOS', 'GASTOS')
  GROUP BY p.periodo, a.type, a.code, a.sat_group_code;
END;
$$;

REVOKE ALL ON FUNCTION public.get_company_monthly_trend_rpc(TEXT, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_company_monthly_trend_rpc(TEXT, INTEGER) TO authenticated, service_role;

-- Source: 20261224000001_ola2_summary_and_batch_rpcs.sql
CREATE OR REPLACE FUNCTION public.get_period_locks_by_year_rpc(
  p_company_id TEXT,
  p_ejercicio INTEGER
)
RETURNS TABLE (
  company_id TEXT,
  ejercicio INTEGER,
  periodo INTEGER,
  is_locked BOOLEAN,
  locked_at TIMESTAMPTZ,
  notes TEXT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_role TEXT := coalesce((SELECT auth.role()), '');
BEGIN
  IF p_company_id IS NULL OR trim(p_company_id) = '' THEN
    RAISE EXCEPTION 'INVALID_COMPANY_ID: El identificador de empresa es obligatorio.';
  END IF;

  IF v_role <> 'service_role' AND NOT public.has_company_role(p_company_id, 'CLIENTE_LECTURA') THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Sin permisos de lectura para consultar candados de la empresa %.', p_company_id;
  END IF;

  RETURN QUERY
  SELECT
    pl.company_id,
    pl.ejercicio,
    pl.periodo,
    pl.is_locked,
    pl.locked_at,
    pl.notes
  FROM public.period_locks pl
  WHERE pl.company_id = p_company_id
    AND pl.ejercicio = p_ejercicio
  ORDER BY pl.periodo ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_period_locks_by_year_rpc(TEXT, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_period_locks_by_year_rpc(TEXT, INTEGER) TO authenticated, service_role;

-- Source: 20261216000001_sat_pg_cron_pg_net.sql
CREATE OR REPLACE FUNCTION public.trigger_sat_sync_cron()
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions', 'vault'
AS $function$
DECLARE
  v_secret TEXT;
  v_request_id BIGINT;
BEGIN
  -- Cero llamadas HTTP cuando no hay solicitudes pendientes listas para verificar
  IF NOT EXISTS (
    SELECT 1
    FROM public.sat_download_requests r
    WHERE r.estado_solicitud IN ('ACEPTADA', 'EN_PROCESO')
      AND (r.sync_locked_until IS NULL OR r.sync_locked_until < now())
      AND (r.next_retry_at IS NULL OR r.next_retry_at <= now())
  ) THEN
    RETURN NULL;
  END IF;

  SELECT ds.decrypted_secret
  INTO v_secret
  FROM vault.decrypted_secrets ds
  WHERE ds.name = 'sat_cron_secret'
  LIMIT 1;

  IF v_secret IS NULL OR length(trim(v_secret)) = 0 THEN
    RETURN NULL;
  END IF;

  SELECT net.http_post(
    url := 'https://utrtmhdoknthuitknfro.supabase.co/functions/v1/sat-soap-sync',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-sat-cron-secret', v_secret
    ),
    body := jsonb_build_object(
      'action', 'cron-sweep',
      'maxCompanies', 5
    ),
    timeout_milliseconds := 10000
  )
  INTO v_request_id;

  RETURN v_request_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.trigger_sat_sync_cron() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trigger_sat_sync_cron() TO postgres, service_role;

-- Source: 20261222000001_sat_auto_sync_schedule.sql + 20261223000001_ola1_rpc_security_and_schema_baseline.sql
CREATE OR REPLACE FUNCTION public.trigger_sat_auto_enqueue_cron()
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions', 'vault'
AS $function$
DECLARE
  v_secret TEXT;
  v_request_id BIGINT;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.fiel_credentials f
    WHERE f.auto_sync_enabled = true
      AND f.has_private_key = true
      AND f.auto_sync_consecutive_errors < 3
      AND f.valid_to IS NOT NULL
      AND f.valid_to::timestamptz > now()
      AND (f.next_auto_sync_at IS NULL OR f.next_auto_sync_at <= now())
  ) THEN
    RETURN NULL;
  END IF;

  SELECT ds.decrypted_secret
  INTO v_secret
  FROM vault.decrypted_secrets ds
  WHERE ds.name = 'sat_cron_secret'
  LIMIT 1;

  IF v_secret IS NULL OR length(trim(v_secret)) = 0 THEN
    RETURN NULL;
  END IF;

  SELECT net.http_post(
    url := 'https://utrtmhdoknthuitknfro.supabase.co/functions/v1/sat-soap-sync',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-sat-cron-secret', v_secret
    ),
    body := jsonb_build_object(
      'action', 'cron-enqueue-auto-sync',
      'maxCompanies', 10
    ),
    timeout_milliseconds := 10000
  )
  INTO v_request_id;

  RETURN v_request_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.trigger_sat_auto_enqueue_cron() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trigger_sat_auto_enqueue_cron() TO postgres, service_role;

-- Source: 20261225000001_user_whatsapp_onboarding.sql
CREATE OR REPLACE FUNCTION public.trigger_onboarding_followup_cron()
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions', 'vault'
AS $function$
DECLARE
  v_secret TEXT;
  v_request_id BIGINT;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.user_profiles up
    WHERE up.onboarding_followup_sent_at IS NULL
      AND up.is_superadmin = false
      AND upper(coalesce(up.status, 'ACTIVO')) = 'ACTIVO'
      AND nullif(trim(coalesce(up.email, '')), '') IS NOT NULL
      AND up.created_at <= now() - interval '2 hours'
      AND up.created_at >= now() - interval '48 hours'
      AND NOT EXISTS (
        SELECT 1 FROM public.companies c WHERE c.user_id = up.id
      )
  ) THEN
    RETURN NULL;
  END IF;

  SELECT ds.decrypted_secret
  INTO v_secret
  FROM vault.decrypted_secrets ds
  WHERE ds.name = 'sat_cron_secret'
  LIMIT 1;

  IF v_secret IS NULL OR length(trim(v_secret)) = 0 THEN
    RETURN NULL;
  END IF;

  SELECT net.http_post(
    url := 'https://utrtmhdoknthuitknfro.supabase.co/functions/v1/onboarding-followup',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-sat-cron-secret', v_secret
    ),
    body := jsonb_build_object(
      'action', 'cron-onboarding-followup',
      'maxUsers', 20
    ),
    timeout_milliseconds := 10000
  )
  INTO v_request_id;

  RETURN v_request_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.trigger_onboarding_followup_cron() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trigger_onboarding_followup_cron() TO postgres, service_role;

-- Source: 20261201000001_ronda18_security_integrity_and_rpcs.sql + 20261209000001_ronda32_security_definer_search_path.sql
CREATE OR REPLACE FUNCTION public.get_despacho_monitor_summary(
  p_ejercicio INTEGER,
  p_periodo INTEGER
)
RETURNS TABLE (
  company_id TEXT,
  pending_cfdis_count BIGINT,
  month_cfdis_count BIGINT,
  last_cfdi_at TIMESTAMPTZ,
  efos_alerts_count BIGINT,
  pending_bank_lines_count BIGINT,
  period_locked BOOLEAN,
  has_saved_tax_params BOOLEAN,
  fiel_valid_to TEXT,
  has_fiel BOOLEAN
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    c.id AS company_id,
    coalesce(cfdi_agg.pending_cfdis_count, 0)::bigint AS pending_cfdis_count,
    coalesce(cfdi_agg.month_cfdis_count, 0)::bigint AS month_cfdis_count,
    cfdi_agg.last_cfdi_at,
    coalesce(cfdi_agg.efos_alerts_count, 0)::bigint AS efos_alerts_count,
    coalesce(bank_agg.pending_bank_lines_count, 0)::bigint AS pending_bank_lines_count,
    coalesce(
      (
        SELECT pl.is_locked
        FROM public.period_locks pl
        WHERE pl.company_id = c.id
          AND pl.ejercicio = p_ejercicio
          AND pl.periodo = p_periodo
        LIMIT 1
      ),
      false
    ) AS period_locked,
    EXISTS (
      SELECT 1
      FROM public.tax_parameters tp
      WHERE tp.company_id = c.id
        AND tp.ejercicio = p_ejercicio
        AND (tp.periodo = p_periodo OR tp.periodo = 0)
    ) AS has_saved_tax_params,
    CASE
      WHEN public.has_company_role(c.id, 'AUXILIAR') THEN fc.valid_to
      ELSE NULL::text
    END AS fiel_valid_to,
    CASE
      WHEN public.has_company_role(c.id, 'AUXILIAR') THEN (fc.company_id IS NOT NULL)
      ELSE FALSE
    END AS has_fiel
  FROM public.companies c
  LEFT JOIN public.fiel_credentials fc
    ON fc.company_id = c.id
  LEFT JOIN LATERAL (
    SELECT
      count(*) FILTER (
        WHERE coalesce(cf.status_sat, 'VIGENTE') <> 'CANCELADO'
          AND coalesce(cf.tipo_comprobante, 'I') <> 'T'
          AND cf.poliza_id IS NULL
          AND coalesce(cf.total, 0) > 0
      ) AS pending_cfdis_count,
      count(*) FILTER (
        WHERE coalesce(cf.status_sat, 'VIGENTE') <> 'CANCELADO'
          AND coalesce(cf.tipo_comprobante, 'I') <> 'T'
          AND EXTRACT(YEAR FROM eff.eff_date)::integer = p_ejercicio
          AND EXTRACT(MONTH FROM eff.eff_date)::integer = p_periodo
      ) AS month_cfdis_count,
      max(cf.created_at) AS last_cfdi_at,
      count(*) FILTER (
        WHERE coalesce(cf.status_sat, 'VIGENTE') <> 'CANCELADO'
          AND (
            upper(coalesce(cf.validacion_efos, '')) LIKE '%PRESUNTO%'
            OR upper(coalesce(cf.validacion_efos, '')) LIKE '%DEFINITIVO%'
          )
      ) AS efos_alerts_count
    FROM public.cfdi_documents cf
    CROSS JOIN LATERAL (
      SELECT
        CASE
          WHEN cf.tipo_comprobante IN ('P', 'N')
               AND nullif(trim(coalesce(cf.fecha_pago, '')), '') IS NOT NULL
               AND trim(cf.fecha_pago) ~ '^\d{4}-\d{2}-\d{2}'
            THEN left(trim(cf.fecha_pago), 10)::date
          WHEN (cf.fecha::timestamptz AT TIME ZONE 'UTC')::time = TIME '00:00:00'
            THEN (cf.fecha::timestamptz AT TIME ZONE 'UTC')::date
          ELSE (cf.fecha::timestamptz AT TIME ZONE 'America/Mexico_City')::date
        END AS eff_date
    ) eff
    WHERE cf.company_id = c.id
  ) cfdi_agg ON true
  LEFT JOIN LATERAL (
    SELECT count(*) AS pending_bank_lines_count
    FROM public.bank_statement_lines bsl
    WHERE bsl.company_id = c.id
      AND bsl.ejercicio = p_ejercicio
      AND bsl.periodo = p_periodo
      AND bsl.matched_movement_id IS NULL
  ) bank_agg ON true
  WHERE public.has_company_role(c.id, 'CLIENTE_LECTURA')
  ORDER BY c.id;
$$;

REVOKE ALL ON FUNCTION public.get_despacho_monitor_summary(INTEGER, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_despacho_monitor_summary(INTEGER, INTEGER) TO authenticated, service_role;

-- Source: 20261123000003_superadmin_bugfixes_audit.sql
CREATE OR REPLACE FUNCTION public.try_timestamptz(p_val TEXT)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_trimmed TEXT := nullif(trim(coalesce(p_val, '')), '');
BEGIN
  IF v_trimmed IS NULL THEN
    RETURN NULL;
  END IF;
  RETURN v_trimmed::timestamptz;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.try_timestamptz(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.try_timestamptz(TEXT) TO authenticated, service_role;

-- Source: 20261123000003_superadmin_bugfixes_audit.sql
CREATE OR REPLACE FUNCTION public.escape_like_pattern(p_input TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT replace(replace(replace(coalesce(p_input, ''), '\', '\\'), '%', '\%'), '_', '\_');
$$;

REVOKE ALL ON FUNCTION public.escape_like_pattern(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.escape_like_pattern(TEXT) TO authenticated, service_role;

-- Source: 20261123000002_superadmin_enterprise_phase5.sql
CREATE OR REPLACE FUNCTION public.admin_get_platform_summary()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_total_users INTEGER := 0;
  v_new_users_7d INTEGER := 0;
  v_new_users_30d INTEGER := 0;
  v_total_companies INTEGER := 0;
  v_active_companies INTEGER := 0;
  v_companies_with_fiel INTEGER := 0;
  v_total_polizas INTEGER := 0;
  v_total_cfdis INTEGER := 0;
  v_sat_errors_7d INTEGER := 0;
BEGIN
  IF NOT public.has_platform_access() THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT
    GREATEST(
      count(*)::int,
      (SELECT count(DISTINCT user_id)::int FROM public.companies WHERE user_id IS NOT NULL AND user_id <> 'demo'),
      1
    ),
    count(*) FILTER (WHERE created_at >= now() - interval '7 days')::int,
    count(*) FILTER (WHERE created_at >= now() - interval '30 days')::int
  INTO v_total_users, v_new_users_7d, v_new_users_30d
  FROM public.user_profiles;

  WITH real_companies AS (
    SELECT id
    FROM public.companies
    WHERE upper(coalesce(rfc, '')) <> 'CEJ2106158A0'
      AND upper(coalesce(name, '')) NOT LIKE '[DEMO]%'
  )
  SELECT
    count(*)::int,
    count(*) FILTER (
      WHERE EXISTS (SELECT 1 FROM public.polizas p WHERE p.company_id = rc.id)
         OR EXISTS (SELECT 1 FROM public.cfdi_documents d WHERE d.company_id = rc.id)
    )::int,
    count(*) FILTER (
      WHERE EXISTS (SELECT 1 FROM public.fiel_credentials f WHERE f.company_id = rc.id)
    )::int
  INTO v_total_companies, v_active_companies, v_companies_with_fiel
  FROM real_companies rc;

  SELECT count(*)::int INTO v_total_polizas
  FROM public.polizas p
  JOIN public.companies c ON c.id = p.company_id
  WHERE upper(coalesce(c.rfc, '')) <> 'CEJ2106158A0'
    AND upper(coalesce(c.name, '')) NOT LIKE '[DEMO]%';

  SELECT count(*)::int INTO v_total_cfdis
  FROM public.cfdi_documents d
  JOIN public.companies c ON c.id = d.company_id
  WHERE upper(coalesce(c.rfc, '')) <> 'CEJ2106158A0'
    AND upper(coalesce(c.name, '')) NOT LIKE '[DEMO]%';

  SELECT count(*)::int INTO v_sat_errors_7d
  FROM public.sat_download_requests r
  WHERE r.created_at >= now() - interval '7 days'
    AND (
      upper(coalesce(r.estado_solicitud, '')) IN ('ERROR', 'RECHAZADA', 'VENCIDA')
      OR coalesce(r.codigo_estado_sat, '') NOT IN ('', '5000')
    );

  RETURN jsonb_build_object(
    'totalUsers', v_total_users,
    'newUsers7d', v_new_users_7d,
    'newUsers30d', v_new_users_30d,
    'totalCompanies', v_total_companies,
    'activeCompaniesCount', v_active_companies,
    'companiesWithFielCount', v_companies_with_fiel,
    'totalPolizas', v_total_polizas,
    'totalCfdis', v_total_cfdis,
    'satErrors7d', v_sat_errors_7d
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_get_platform_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_platform_summary() TO authenticated, service_role;

-- Source: 20261123000003_superadmin_bugfixes_audit.sql
CREATE OR REPLACE FUNCTION public.admin_get_company_detail(p_company_id TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_comp RECORD;
  v_profile RECORD;
  v_fiel RECORD;
  v_accounts_count INTEGER := 0;
  v_polizas_count INTEGER := 0;
  v_cfdis_count INTEGER := 0;
  v_bank_lines_count INTEGER := 0;
  v_is_locked BOOLEAN := false;
  v_last_poliza_at TIMESTAMPTZ;
  v_last_cfdi_date TIMESTAMPTZ;
  v_last_activity TIMESTAMPTZ;
  v_owner_type TEXT := 'user';
  v_is_super BOOLEAN := false;
BEGIN
  IF NOT public.has_platform_access() THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT * INTO v_comp
  FROM public.companies
  WHERE id = p_company_id;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF v_comp.user_id IS NOT NULL AND v_comp.user_id <> 'demo' THEN
    SELECT id, email, full_name, provider, is_superadmin, platform_role, workspace_id
    INTO v_profile
    FROM public.user_profiles
    WHERE id = v_comp.user_id;
  ELSE
    SELECT
      NULL::text AS id,
      NULL::text AS email,
      NULL::text AS full_name,
      NULL::text AS provider,
      false AS is_superadmin,
      'NONE'::text AS platform_role,
      NULL::text AS workspace_id
    INTO v_profile;
  END IF;

  -- Solo metadatos públicos de fiel_credentials
  SELECT company_id, valid_to, numero_serie
  INTO v_fiel
  FROM public.fiel_credentials
  WHERE company_id = p_company_id;

  SELECT count(*)::int INTO v_accounts_count
  FROM public.accounts WHERE company_id = p_company_id;

  SELECT count(*)::int, max(created_at)
  INTO v_polizas_count, v_last_poliza_at
  FROM public.polizas WHERE company_id = p_company_id;

  SELECT count(*)::int, max(fecha)
  INTO v_cfdis_count, v_last_cfdi_date
  FROM public.cfdi_documents WHERE company_id = p_company_id;

  SELECT count(*)::int INTO v_bank_lines_count
  FROM public.bank_statement_lines WHERE company_id = p_company_id;

  SELECT coalesce(is_locked, false) INTO v_is_locked
  FROM public.period_locks
  WHERE company_id = p_company_id
    AND ejercicio = v_comp.current_year
    AND periodo = v_comp.current_period;

  v_is_super := coalesce(v_profile.is_superadmin, false)
    OR coalesce(v_profile.platform_role, 'NONE') = 'SUPERADMIN'
    OR lower(coalesce(v_profile.email, '')) = 'hlopezb@gmail.com';

  IF v_comp.user_id IS NULL
     OR v_comp.user_id = 'demo'
     OR upper(coalesce(v_comp.rfc, '')) = 'CEJ2106158A0'
     OR upper(coalesce(v_comp.name, '')) LIKE '[DEMO]%' THEN
    v_owner_type := 'demo';
  ELSIF v_is_super THEN
    v_owner_type := 'superadmin';
  ELSE
    v_owner_type := 'user';
  END IF;

  v_last_activity := CASE
    WHEN v_last_poliza_at IS NULL THEN v_last_cfdi_date
    WHEN v_last_cfdi_date IS NULL THEN v_last_poliza_at
    ELSE GREATEST(v_last_poliza_at, v_last_cfdi_date)
  END;

  RETURN jsonb_build_object(
    'company', jsonb_build_object(
      'id', v_comp.id,
      'name', v_comp.name,
      'rfc', v_comp.rfc,
      'regimenFiscal', v_comp.regimen_fiscal,
      'codigoPostal', v_comp.codigo_postal,
      'currentYear', v_comp.current_year,
      'currentPeriod', v_comp.current_period,
      'userId', v_comp.user_id,
      'userEmail', v_profile.email,
      'userFullName', v_profile.full_name,
      'userWorkspaceId', v_profile.workspace_id,
      'userProvider', coalesce(v_profile.provider, 'email'),
      'userIsSuperAdmin', v_is_super,
      'ownerType', v_owner_type,
      'createdAt', to_char(v_comp.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'polizasCount', v_polizas_count,
      'cfdisCount', v_cfdis_count,
      'hasFiel', (v_fiel.company_id IS NOT NULL),
      'fielValidTo', v_fiel.valid_to,
      'lastActivityAt', CASE WHEN v_last_activity IS NOT NULL
        THEN to_char(v_last_activity AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        ELSE NULL END
    ),
    'accountsCount', v_accounts_count,
    'polizasCount', v_polizas_count,
    'cfdisCount', v_cfdis_count,
    'bankLinesCount', v_bank_lines_count,
    'hasFiel', (v_fiel.company_id IS NOT NULL),
    'fielValidTo', v_fiel.valid_to,
    'fielNumeroSerie', v_fiel.numero_serie,
    'isCurrentPeriodLocked', coalesce(v_is_locked, false),
    'lastPolizaAt', CASE WHEN v_last_poliza_at IS NOT NULL
      THEN to_char(v_last_poliza_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      ELSE NULL END,
    'lastCfdiDate', CASE WHEN v_last_cfdi_date IS NOT NULL
      THEN to_char(v_last_cfdi_date AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      ELSE NULL END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_get_company_detail(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_company_detail(TEXT) TO authenticated, service_role;

-- Source: 20261123000004_superadmin_audit_wave2_fixes.sql
CREATE OR REPLACE FUNCTION public.admin_get_sat_health()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_total_7d INTEGER := 0;
  v_completed_7d INTEGER := 0;
  v_pending_7d INTEGER := 0;
  v_failed_7d INTEGER := 0;
  v_error_breakdown JSONB := '[]'::jsonb;
  v_recent_requests JSONB := '[]'::jsonb;
  v_expiring_fiels JSONB := '[]'::jsonb;
BEGIN
  IF NOT public.has_platform_access() THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT
    count(*)::int,
    count(*) FILTER (
      WHERE upper(coalesce(estado_solicitud, '')) IN ('TERMINADA', 'COMPLETADA')
    )::int,
    count(*) FILTER (
      WHERE upper(coalesce(estado_solicitud, '')) IN ('ACEPTADA', 'EN_PROCESO', 'SOLICITADA')
    )::int,
    count(*) FILTER (
      WHERE upper(coalesce(estado_solicitud, '')) NOT IN ('TERMINADA', 'COMPLETADA', 'ACEPTADA', 'EN_PROCESO', 'SOLICITADA')
    )::int
  INTO v_total_7d, v_completed_7d, v_pending_7d, v_failed_7d
  FROM public.sat_download_requests
  WHERE created_at >= now() - interval '7 days';

  SELECT coalesce(
    jsonb_agg(jsonb_build_object('code', t.code, 'count', t.cnt) ORDER BY t.cnt DESC),
    '[]'::jsonb
  )
  INTO v_error_breakdown
  FROM (
    SELECT
      coalesce(nullif(trim(codigo_estado_sat), ''), 'UNKNOWN') AS code,
      count(*)::int AS cnt
    FROM public.sat_download_requests
    WHERE created_at >= now() - interval '7 days'
      AND (
        upper(coalesce(estado_solicitud, '')) IN ('ERROR', 'RECHAZADA', 'VENCIDA')
        OR coalesce(codigo_estado_sat, '') NOT IN ('', '5000')
      )
    GROUP BY 1
  ) t;

  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', r.id,
        'companyId', r.company_id,
        'companyName', coalesce(c.name, 'Empresa'),
        'companyRfc', coalesce(c.rfc, ''),
        'tipoSolicitud', r.tipo_solicitud,
        'estadoSolicitud', r.estado_solicitud,
        'codigoEstadoSat', r.codigo_estado_sat,
        'mensajeSat', r.mensaje_sat,
        'cfdisDescargados', r.cfdis_descargados,
        'createdAt', to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      )
      ORDER BY r.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_recent_requests
  FROM (
    SELECT *
    FROM public.sat_download_requests
    ORDER BY created_at DESC
    LIMIT 25
  ) r
  LEFT JOIN public.companies c ON c.id = r.company_id;

  -- Solo metadatos públicos de fiel_credentials (parseo seguro con try_timestamptz)
  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'companyId', f.company_id,
        'companyName', coalesce(c.name, 'Empresa'),
        'companyRfc', coalesce(c.rfc, ''),
        'rfcTitular', f.rfc_titular,
        'numeroSerie', f.numero_serie,
        'validTo', f.valid_to,
        'daysRemaining', ceil(extract(epoch FROM (public.try_timestamptz(f.valid_to) - now())) / 86400)::int
      )
      ORDER BY public.try_timestamptz(f.valid_to) ASC
    ),
    '[]'::jsonb
  )
  INTO v_expiring_fiels
  FROM public.fiel_credentials f
  LEFT JOIN public.companies c ON c.id = f.company_id
  WHERE public.try_timestamptz(f.valid_to) IS NOT NULL
    AND public.try_timestamptz(f.valid_to) <= now() + interval '90 days';

  RETURN jsonb_build_object(
    'totalRequests7d', v_total_7d,
    'completedRequests7d', v_completed_7d,
    'pendingRequests7d', v_pending_7d,
    'failedRequests7d', v_failed_7d,
    'errorCodeBreakdown', v_error_breakdown,
    'recentRequests', v_recent_requests,
    'expiringFiels', v_expiring_fiels,
    'checkedAtIso', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_get_sat_health() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_sat_health() TO authenticated, service_role;

-- Source: 20261123000004_superadmin_audit_wave2_fixes.sql
CREATE OR REPLACE FUNCTION public.admin_list_companies_paginated(
  p_page INT DEFAULT 1,
  p_page_size INT DEFAULT 20,
  p_search TEXT DEFAULT '',
  p_owner_type TEXT DEFAULT 'ALL',
  p_fiel_filter TEXT DEFAULT 'ALL',
  p_sort_by TEXT DEFAULT 'created_at',
  p_sort_dir TEXT DEFAULT 'desc'
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_page INT := GREATEST(coalesce(p_page, 1), 1);
  v_page_size INT := LEAST(GREATEST(coalesce(p_page_size, 20), 1), 100);
  v_raw_search TEXT := lower(trim(coalesce(p_search, '')));
  v_search TEXT := public.escape_like_pattern(v_raw_search);
  v_owner_type TEXT := coalesce(nullif(trim(p_owner_type), ''), 'ALL');
  v_fiel_filter TEXT := upper(coalesce(nullif(trim(p_fiel_filter), ''), 'ALL'));
  v_sort_by TEXT := CASE
    WHEN lower(trim(coalesce(p_sort_by, ''))) IN ('polizascount', 'polizas_count') THEN 'polizasCount'
    WHEN lower(trim(coalesce(p_sort_by, ''))) IN ('cfdiscount', 'cfdis_count') THEN 'cfdisCount'
    ELSE 'created_at'
  END;
  v_sort_dir TEXT := CASE
    WHEN lower(trim(coalesce(p_sort_dir, ''))) = 'asc' THEN 'asc'
    ELSE 'desc'
  END;
  v_total INT := 0;
  v_total_pages INT := 1;
  v_items JSONB := '[]'::jsonb;
BEGIN
  IF NOT public.has_platform_access() THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  WITH base AS (
    SELECT
      c.id,
      c.name,
      c.rfc,
      coalesce(nullif(c.regimen_fiscal, ''), '601 - General de Ley Personas Morales') AS regimen_fiscal,
      coalesce(nullif(c.codigo_postal, ''), '64000') AS codigo_postal,
      coalesce(c.current_year, 2026) AS current_year,
      coalesce(c.current_period, 10) AS current_period,
      c.user_id,
      c.created_at,
      up.email AS user_email,
      up.full_name AS user_full_name,
      up.workspace_id AS user_workspace_id,
      coalesce(nullif(up.provider, ''), 'email') AS user_provider,
      (
        coalesce(up.is_superadmin, false)
        OR coalesce(up.platform_role, 'NONE') = 'SUPERADMIN'
        OR lower(coalesce(up.email, '')) = 'hlopezb@gmail.com'
      ) AS user_is_superadmin,
      CASE
        WHEN c.user_id IS NULL
          OR c.user_id = 'demo'
          OR upper(coalesce(c.rfc, '')) = 'CEJ2106158A0'
          OR upper(coalesce(c.name, '')) LIKE '[DEMO]%'
          THEN 'demo'
        WHEN coalesce(up.is_superadmin, false)
          OR coalesce(up.platform_role, 'NONE') = 'SUPERADMIN'
          OR lower(coalesce(up.email, '')) = 'hlopezb@gmail.com'
          THEN 'superadmin'
        ELSE 'user'
      END AS owner_type,
      (f.company_id IS NOT NULL) AS has_fiel,
      f.valid_to AS fiel_valid_to
    FROM public.companies c
    LEFT JOIN public.user_profiles up
      ON up.id = c.user_id AND c.user_id IS NOT NULL AND c.user_id <> 'demo'
    LEFT JOIN public.fiel_credentials f
      ON f.company_id = c.id
  ),
  filtered AS (
    SELECT *
    FROM base b
    WHERE (
      v_raw_search = ''
      OR lower(coalesce(b.name, '')) LIKE '%' || v_search || '%' ESCAPE '\'
      OR lower(coalesce(b.rfc, '')) LIKE '%' || v_search || '%' ESCAPE '\'
      OR lower(coalesce(b.user_email, '')) LIKE '%' || v_search || '%' ESCAPE '\'
      OR lower(coalesce(b.user_full_name, '')) LIKE '%' || v_search || '%' ESCAPE '\'
    )
      AND (upper(v_owner_type) = 'ALL' OR b.owner_type = lower(v_owner_type))
      AND (
        v_fiel_filter = 'ALL'
        OR (v_fiel_filter = 'WITH_FIEL' AND b.has_fiel = true)
        OR (v_fiel_filter = 'WITHOUT_FIEL' AND b.has_fiel = false)
      )
  )
  SELECT count(*)::int INTO v_total FROM filtered;

  v_total_pages := GREATEST(ceil(v_total::numeric / v_page_size)::int, 1);
  v_page := LEAST(v_page, v_total_pages);

  IF v_sort_by = 'created_at' THEN
    WITH base AS (
      SELECT
        c.id,
        c.name,
        c.rfc,
        coalesce(nullif(c.regimen_fiscal, ''), '601 - General de Ley Personas Morales') AS regimen_fiscal,
        coalesce(nullif(c.codigo_postal, ''), '64000') AS codigo_postal,
        coalesce(c.current_year, 2026) AS current_year,
        coalesce(c.current_period, 10) AS current_period,
        c.user_id,
        c.created_at,
        up.email AS user_email,
        up.full_name AS user_full_name,
        up.workspace_id AS user_workspace_id,
        coalesce(nullif(up.provider, ''), 'email') AS user_provider,
        (
          coalesce(up.is_superadmin, false)
          OR coalesce(up.platform_role, 'NONE') = 'SUPERADMIN'
          OR lower(coalesce(up.email, '')) = 'hlopezb@gmail.com'
        ) AS user_is_superadmin,
        CASE
          WHEN c.user_id IS NULL
            OR c.user_id = 'demo'
            OR upper(coalesce(c.rfc, '')) = 'CEJ2106158A0'
            OR upper(coalesce(c.name, '')) LIKE '[DEMO]%'
            THEN 'demo'
          WHEN coalesce(up.is_superadmin, false)
            OR coalesce(up.platform_role, 'NONE') = 'SUPERADMIN'
            OR lower(coalesce(up.email, '')) = 'hlopezb@gmail.com'
            THEN 'superadmin'
          ELSE 'user'
        END AS owner_type,
        (f.company_id IS NOT NULL) AS has_fiel,
        f.valid_to AS fiel_valid_to
      FROM public.companies c
      LEFT JOIN public.user_profiles up
        ON up.id = c.user_id AND c.user_id IS NOT NULL AND c.user_id <> 'demo'
      LEFT JOIN public.fiel_credentials f
        ON f.company_id = c.id
    ),
    filtered AS (
      SELECT *
      FROM base b
      WHERE (
        v_raw_search = ''
        OR lower(coalesce(b.name, '')) LIKE '%' || v_search || '%' ESCAPE '\'
        OR lower(coalesce(b.rfc, '')) LIKE '%' || v_search || '%' ESCAPE '\'
        OR lower(coalesce(b.user_email, '')) LIKE '%' || v_search || '%' ESCAPE '\'
        OR lower(coalesce(b.user_full_name, '')) LIKE '%' || v_search || '%' ESCAPE '\'
      )
        AND (upper(v_owner_type) = 'ALL' OR b.owner_type = lower(v_owner_type))
        AND (
          v_fiel_filter = 'ALL'
          OR (v_fiel_filter = 'WITH_FIEL' AND b.has_fiel = true)
          OR (v_fiel_filter = 'WITHOUT_FIEL' AND b.has_fiel = false)
        )
    ),
    paged AS (
      SELECT *
      FROM filtered f
      ORDER BY
        CASE WHEN v_sort_dir = 'asc' THEN f.created_at END ASC NULLS LAST,
        CASE WHEN v_sort_dir = 'desc' THEN f.created_at END DESC NULLS LAST,
        f.created_at DESC,
        f.id ASC
      LIMIT v_page_size
      OFFSET (v_page - 1) * v_page_size
    ),
    enriched AS (
      SELECT
        p.*,
        coalesce(po.cnt, 0) AS polizas_count,
        coalesce(cd.cnt, 0) AS cfdis_count
      FROM paged p
      LEFT JOIN LATERAL (
        SELECT count(*)::int AS cnt FROM public.polizas po WHERE po.company_id = p.id
      ) po ON true
      LEFT JOIN LATERAL (
        SELECT count(*)::int AS cnt FROM public.cfdi_documents cd WHERE cd.company_id = p.id
      ) cd ON true
    )
    SELECT coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', p.id,
          'name', p.name,
          'rfc', p.rfc,
          'regimenFiscal', p.regimen_fiscal,
          'codigoPostal', p.codigo_postal,
          'currentYear', p.current_year,
          'currentPeriod', p.current_period,
          'userId', p.user_id,
          'userEmail', p.user_email,
          'userFullName', p.user_full_name,
          'userWorkspaceId', p.user_workspace_id,
          'userProvider', p.user_provider,
          'userIsSuperAdmin', p.user_is_superadmin,
          'ownerType', p.owner_type,
          'createdAt', to_char(p.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
          'polizasCount', p.polizas_count,
          'cfdisCount', p.cfdis_count,
          'hasFiel', p.has_fiel,
          'fielValidTo', p.fiel_valid_to
        )
        ORDER BY
          CASE WHEN v_sort_dir = 'asc' THEN p.created_at END ASC NULLS LAST,
          CASE WHEN v_sort_dir = 'desc' THEN p.created_at END DESC NULLS LAST,
          p.created_at DESC,
          p.id ASC
      ),
      '[]'::jsonb
    )
    INTO v_items
    FROM enriched p;
  ELSE
    WITH base AS (
      SELECT
        c.id,
        c.name,
        c.rfc,
        coalesce(nullif(c.regimen_fiscal, ''), '601 - General de Ley Personas Morales') AS regimen_fiscal,
        coalesce(nullif(c.codigo_postal, ''), '64000') AS codigo_postal,
        coalesce(c.current_year, 2026) AS current_year,
        coalesce(c.current_period, 10) AS current_period,
        c.user_id,
        c.created_at,
        up.email AS user_email,
        up.full_name AS user_full_name,
        up.workspace_id AS user_workspace_id,
        coalesce(nullif(up.provider, ''), 'email') AS user_provider,
        (
          coalesce(up.is_superadmin, false)
          OR coalesce(up.platform_role, 'NONE') = 'SUPERADMIN'
          OR lower(coalesce(up.email, '')) = 'hlopezb@gmail.com'
        ) AS user_is_superadmin,
        CASE
          WHEN c.user_id IS NULL
            OR c.user_id = 'demo'
            OR upper(coalesce(c.rfc, '')) = 'CEJ2106158A0'
            OR upper(coalesce(c.name, '')) LIKE '[DEMO]%'
            THEN 'demo'
          WHEN coalesce(up.is_superadmin, false)
            OR coalesce(up.platform_role, 'NONE') = 'SUPERADMIN'
            OR lower(coalesce(up.email, '')) = 'hlopezb@gmail.com'
            THEN 'superadmin'
          ELSE 'user'
        END AS owner_type,
        (f.company_id IS NOT NULL) AS has_fiel,
        f.valid_to AS fiel_valid_to
      FROM public.companies c
      LEFT JOIN public.user_profiles up
        ON up.id = c.user_id AND c.user_id IS NOT NULL AND c.user_id <> 'demo'
      LEFT JOIN public.fiel_credentials f
        ON f.company_id = c.id
    ),
    filtered AS (
      SELECT *
      FROM base b
      WHERE (
        v_raw_search = ''
        OR lower(coalesce(b.name, '')) LIKE '%' || v_search || '%' ESCAPE '\'
        OR lower(coalesce(b.rfc, '')) LIKE '%' || v_search || '%' ESCAPE '\'
        OR lower(coalesce(b.user_email, '')) LIKE '%' || v_search || '%' ESCAPE '\'
        OR lower(coalesce(b.user_full_name, '')) LIKE '%' || v_search || '%' ESCAPE '\'
      )
        AND (upper(v_owner_type) = 'ALL' OR b.owner_type = lower(v_owner_type))
        AND (
          v_fiel_filter = 'ALL'
          OR (v_fiel_filter = 'WITH_FIEL' AND b.has_fiel = true)
          OR (v_fiel_filter = 'WITHOUT_FIEL' AND b.has_fiel = false)
        )
    ),
    polizas_counts AS (
      SELECT company_id, count(*)::int AS cnt
      FROM public.polizas
      GROUP BY company_id
    ),
    cfdis_counts AS (
      SELECT company_id, count(*)::int AS cnt
      FROM public.cfdi_documents
      GROUP BY company_id
    ),
    enriched AS (
      SELECT
        f.*,
        coalesce(po.cnt, 0) AS polizas_count,
        coalesce(cd.cnt, 0) AS cfdis_count
      FROM filtered f
      LEFT JOIN polizas_counts po ON po.company_id = f.id
      LEFT JOIN cfdis_counts cd ON cd.company_id = f.id
    ),
    paged AS (
      SELECT *
      FROM enriched e
      ORDER BY
        CASE WHEN v_sort_by = 'polizasCount' AND v_sort_dir = 'asc' THEN e.polizas_count END ASC NULLS LAST,
        CASE WHEN v_sort_by = 'polizasCount' AND v_sort_dir = 'desc' THEN e.polizas_count END DESC NULLS LAST,
        CASE WHEN v_sort_by = 'cfdisCount' AND v_sort_dir = 'asc' THEN e.cfdis_count END ASC NULLS LAST,
        CASE WHEN v_sort_by = 'cfdisCount' AND v_sort_dir = 'desc' THEN e.cfdis_count END DESC NULLS LAST,
        e.created_at DESC,
        e.id ASC
      LIMIT v_page_size
      OFFSET (v_page - 1) * v_page_size
    )
    SELECT coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', p.id,
          'name', p.name,
          'rfc', p.rfc,
          'regimenFiscal', p.regimen_fiscal,
          'codigoPostal', p.codigo_postal,
          'currentYear', p.current_year,
          'currentPeriod', p.current_period,
          'userId', p.user_id,
          'userEmail', p.user_email,
          'userFullName', p.user_full_name,
          'userWorkspaceId', p.user_workspace_id,
          'userProvider', p.user_provider,
          'userIsSuperAdmin', p.user_is_superadmin,
          'ownerType', p.owner_type,
          'createdAt', to_char(p.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
          'polizasCount', p.polizas_count,
          'cfdisCount', p.cfdis_count,
          'hasFiel', p.has_fiel,
          'fielValidTo', p.fiel_valid_to
        )
        ORDER BY
          CASE WHEN v_sort_by = 'polizasCount' AND v_sort_dir = 'asc' THEN p.polizas_count END ASC NULLS LAST,
          CASE WHEN v_sort_by = 'polizasCount' AND v_sort_dir = 'desc' THEN p.polizas_count END DESC NULLS LAST,
          CASE WHEN v_sort_by = 'cfdisCount' AND v_sort_dir = 'asc' THEN p.cfdis_count END ASC NULLS LAST,
          CASE WHEN v_sort_by = 'cfdisCount' AND v_sort_dir = 'desc' THEN p.cfdis_count END DESC NULLS LAST,
          p.created_at DESC,
          p.id ASC
      ),
      '[]'::jsonb
    )
    INTO v_items
    FROM paged p;
  END IF;

  RETURN jsonb_build_object(
    'items', v_items,
    'total', v_total,
    'page', v_page,
    'pageSize', v_page_size,
    'totalPages', v_total_pages
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_companies_paginated(INT, INT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_companies_paginated(INT, INT, TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated, service_role;

-- Source: 20261123000004_superadmin_audit_wave2_fixes.sql + 20261225000001_user_whatsapp_onboarding.sql
CREATE OR REPLACE FUNCTION public.admin_list_users_paginated(
  p_page INT DEFAULT 1,
  p_page_size INT DEFAULT 20,
  p_search TEXT DEFAULT '',
  p_status TEXT DEFAULT 'ALL',
  p_role TEXT DEFAULT 'ALL'
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_page INT := GREATEST(coalesce(p_page, 1), 1);
  v_page_size INT := LEAST(GREATEST(coalesce(p_page_size, 20), 1), 100);
  v_raw_search TEXT := lower(trim(coalesce(p_search, '')));
  v_search TEXT := public.escape_like_pattern(v_raw_search);
  v_status TEXT := upper(coalesce(nullif(trim(p_status), ''), 'ALL'));
  v_role TEXT := upper(coalesce(nullif(trim(p_role), ''), 'ALL'));
  v_total INT := 0;
  v_total_pages INT := 1;
  v_items JSONB := '[]'::jsonb;
BEGIN
  IF NOT public.has_platform_access() THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  WITH base AS (
    SELECT
      up.id,
      coalesce(up.email, '') AS email,
      coalesce(nullif(up.full_name, ''), nullif(split_part(coalesce(up.email, ''), '@', 1), ''), 'Contador') AS full_name,
      up.workspace_id,
      up.workspace_name,
      coalesce(nullif(up.provider, ''), 'email') AS provider,
      CASE
        WHEN up.acquisition_source = 'google_ads' OR nullif(up.gclid, '') IS NOT NULL THEN 'google_ads'
        WHEN up.acquisition_source = 'utm' THEN 'utm'
        WHEN nullif(up.acquisition_source, '') IS NOT NULL THEN 'organic_or_direct'
        ELSE NULL
      END AS acquisition_source,
      up.gclid,
      up.utm_campaign,
      up.utm_term,
      up.whatsapp_phone,
      coalesce(up.whatsapp_help_requested, false) AS whatsapp_help_requested,
      coalesce(up.whatsapp_opt_in_sat_alerts, false) AS whatsapp_opt_in_sat_alerts,
      up.whatsapp_captured_at,
      up.onboarding_followup_sent_at,
      CASE
        WHEN lower(coalesce(up.email, '')) = 'hlopezb@gmail.com' THEN 'SUPERADMIN'
        WHEN up.platform_role IN ('SUPERADMIN', 'SUPPORT_READONLY', 'BILLING_OPS') THEN up.platform_role
        WHEN coalesce(up.is_superadmin, false) = true THEN 'SUPERADMIN'
        ELSE 'NONE'
      END AS effective_role,
      upper(coalesce(nullif(up.status, ''), 'ACTIVO')) AS effective_status,
      up.created_at,
      up.last_sign_in_at
    FROM public.user_profiles up
  ),
  filtered AS (
    SELECT *
    FROM base b
    WHERE (
      v_raw_search = ''
      OR lower(b.email) LIKE '%' || v_search || '%' ESCAPE '\'
      OR lower(b.full_name) LIKE '%' || v_search || '%' ESCAPE '\'
      OR lower(coalesce(b.workspace_name, '')) LIKE '%' || v_search || '%' ESCAPE '\'
      OR lower(coalesce(b.workspace_id, '')) LIKE '%' || v_search || '%' ESCAPE '\'
      OR lower(coalesce(b.whatsapp_phone, '')) LIKE '%' || v_search || '%' ESCAPE '\'
    )
      AND (v_status = 'ALL' OR b.effective_status = v_status)
      AND (v_role = 'ALL' OR b.effective_role = v_role)
  )
  SELECT count(*)::int INTO v_total FROM filtered;

  v_total_pages := GREATEST(ceil(v_total::numeric / v_page_size)::int, 1);
  v_page := LEAST(v_page, v_total_pages);

  WITH base AS (
    SELECT
      up.id,
      coalesce(up.email, '') AS email,
      coalesce(nullif(up.full_name, ''), nullif(split_part(coalesce(up.email, ''), '@', 1), ''), 'Contador') AS full_name,
      up.workspace_id,
      up.workspace_name,
      coalesce(nullif(up.provider, ''), 'email') AS provider,
      CASE
        WHEN up.acquisition_source = 'google_ads' OR nullif(up.gclid, '') IS NOT NULL THEN 'google_ads'
        WHEN up.acquisition_source = 'utm' THEN 'utm'
        WHEN nullif(up.acquisition_source, '') IS NOT NULL THEN 'organic_or_direct'
        ELSE NULL
      END AS acquisition_source,
      up.gclid,
      up.utm_campaign,
      up.utm_term,
      up.whatsapp_phone,
      coalesce(up.whatsapp_help_requested, false) AS whatsapp_help_requested,
      coalesce(up.whatsapp_opt_in_sat_alerts, false) AS whatsapp_opt_in_sat_alerts,
      up.whatsapp_captured_at,
      up.onboarding_followup_sent_at,
      CASE
        WHEN lower(coalesce(up.email, '')) = 'hlopezb@gmail.com' THEN 'SUPERADMIN'
        WHEN up.platform_role IN ('SUPERADMIN', 'SUPPORT_READONLY', 'BILLING_OPS') THEN up.platform_role
        WHEN coalesce(up.is_superadmin, false) = true THEN 'SUPERADMIN'
        ELSE 'NONE'
      END AS effective_role,
      upper(coalesce(nullif(up.status, ''), 'ACTIVO')) AS effective_status,
      up.created_at,
      up.last_sign_in_at
    FROM public.user_profiles up
  ),
  filtered AS (
    SELECT *
    FROM base b
    WHERE (
      v_raw_search = ''
      OR lower(b.email) LIKE '%' || v_search || '%' ESCAPE '\'
      OR lower(b.full_name) LIKE '%' || v_search || '%' ESCAPE '\'
      OR lower(coalesce(b.workspace_name, '')) LIKE '%' || v_search || '%' ESCAPE '\'
      OR lower(coalesce(b.workspace_id, '')) LIKE '%' || v_search || '%' ESCAPE '\'
      OR lower(coalesce(b.whatsapp_phone, '')) LIKE '%' || v_search || '%' ESCAPE '\'
    )
      AND (v_status = 'ALL' OR b.effective_status = v_status)
      AND (v_role = 'ALL' OR b.effective_role = v_role)
    ORDER BY b.created_at DESC
    LIMIT v_page_size
    OFFSET (v_page - 1) * v_page_size
  )
  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', u.id,
        'email', u.email,
        'fullName', u.full_name,
        'workspaceId', CASE WHEN u.effective_role = 'SUPERADMIN' THEN NULL ELSE coalesce(nullif(u.workspace_id, ''), 'ws_' || left(u.id, 8)) END,
        'workspaceName', CASE WHEN u.effective_role = 'SUPERADMIN' THEN NULL ELSE coalesce(nullif(u.workspace_name, ''), 'Workspace — ' || u.full_name) END,
        'provider', u.provider,
        'acquisitionSource', u.acquisition_source,
        'gclid', u.gclid,
        'utmCampaign', u.utm_campaign,
        'utmTerm', u.utm_term,
        'whatsappPhone', u.whatsapp_phone,
        'whatsappHelpRequested', u.whatsapp_help_requested,
        'whatsappOptInSatAlerts', u.whatsapp_opt_in_sat_alerts,
        'whatsappCapturedAt', CASE WHEN u.whatsapp_captured_at IS NOT NULL THEN to_char(u.whatsapp_captured_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') ELSE NULL END,
        'onboardingFollowupSentAt', CASE WHEN u.onboarding_followup_sent_at IS NOT NULL THEN to_char(u.onboarding_followup_sent_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') ELSE NULL END,
        'isSuperAdmin', (u.effective_role = 'SUPERADMIN'),
        'platformRole', u.effective_role,
        'createdAt', to_char(u.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'lastSignInAt', CASE WHEN u.last_sign_in_at IS NOT NULL THEN to_char(u.last_sign_in_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') ELSE NULL END,
        'companiesCount', (SELECT count(*)::int FROM public.companies c WHERE c.user_id = u.id),
        'status', u.effective_status
      )
      ORDER BY u.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_items
  FROM filtered u;

  RETURN jsonb_build_object(
    'items', v_items,
    'total', v_total,
    'page', v_page,
    'pageSize', v_page_size,
    'totalPages', v_total_pages
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_users_paginated(INT, INT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_users_paginated(INT, INT, TEXT, TEXT, TEXT) TO authenticated, service_role;

-- Source: 20261123000004_superadmin_audit_wave2_fixes.sql
CREATE OR REPLACE FUNCTION public.admin_list_audit_logs_paginated(
  p_page INT DEFAULT 1,
  p_page_size INT DEFAULT 25,
  p_search TEXT DEFAULT '',
  p_action TEXT DEFAULT '',
  p_target_type TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_page INT := GREATEST(coalesce(p_page, 1), 1);
  v_page_size INT := LEAST(GREATEST(coalesce(p_page_size, 25), 1), 100);
  v_raw_search TEXT := lower(trim(coalesce(p_search, '')));
  v_search TEXT := public.escape_like_pattern(v_raw_search);
  v_action TEXT := upper(trim(coalesce(p_action, '')));
  v_target_type TEXT := lower(trim(coalesce(p_target_type, '')));
  v_total INT := 0;
  v_total_pages INT := 1;
  v_items JSONB := '[]'::jsonb;
BEGIN
  IF NOT public.has_platform_access() THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT count(*)::int
  INTO v_total
  FROM public.admin_audit_logs l
  WHERE (
    v_raw_search = ''
    OR lower(coalesce(l.actor_email, '')) LIKE '%' || v_search || '%' ESCAPE '\'
    OR lower(coalesce(l.action, '')) LIKE '%' || v_search || '%' ESCAPE '\'
    OR lower(coalesce(l.target_type, '')) LIKE '%' || v_search || '%' ESCAPE '\'
    OR lower(coalesce(l.target_id, '')) LIKE '%' || v_search || '%' ESCAPE '\'
  )
    AND (v_action = '' OR v_action = 'ALL' OR upper(coalesce(l.action, '')) = v_action)
    AND (v_target_type = '' OR v_target_type = 'all' OR lower(coalesce(l.target_type, '')) = v_target_type);

  v_total_pages := GREATEST(ceil(v_total::numeric / v_page_size)::int, 1);
  v_page := LEAST(v_page, v_total_pages);

  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', p.id,
        'actorUserId', p.actor_user_id,
        'actorEmail', p.actor_email,
        'action', p.action,
        'targetType', p.target_type,
        'targetId', p.target_id,
        'metadata', p.metadata,
        'createdAt', to_char(p.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      )
      ORDER BY p.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_items
  FROM (
    SELECT *
    FROM public.admin_audit_logs l
    WHERE (
      v_raw_search = ''
      OR lower(coalesce(l.actor_email, '')) LIKE '%' || v_search || '%' ESCAPE '\'
      OR lower(coalesce(l.action, '')) LIKE '%' || v_search || '%' ESCAPE '\'
      OR lower(coalesce(l.target_type, '')) LIKE '%' || v_search || '%' ESCAPE '\'
      OR lower(coalesce(l.target_id, '')) LIKE '%' || v_search || '%' ESCAPE '\'
    )
      AND (v_action = '' OR v_action = 'ALL' OR upper(coalesce(l.action, '')) = v_action)
      AND (v_target_type = '' OR v_target_type = 'all' OR lower(coalesce(l.target_type, '')) = v_target_type)
    ORDER BY l.created_at DESC
    LIMIT v_page_size
    OFFSET (v_page - 1) * v_page_size
  ) p;

  RETURN jsonb_build_object(
    'items', v_items,
    'total', v_total,
    'page', v_page,
    'pageSize', v_page_size,
    'totalPages', v_total_pages
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_audit_logs_paginated(INT, INT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_audit_logs_paginated(INT, INT, TEXT, TEXT, TEXT) TO authenticated, service_role;

-- Source: 20261204000001_ronda24_integrity_and_rls_hardening.sql
CREATE OR REPLACE FUNCTION public.admin_run_health_scan()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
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
    OR public.get_platform_role() IN ('SUPERADMIN', 'BILLING_OPS')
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
        'alert_' || substr(replace(pg_catalog.gen_random_uuid()::text, '-', ''), 1, 12),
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

-- Programación pg_cron vigente
-- Source: 20261216000001_sat_pg_cron_pg_net.sql
SELECT cron.schedule(
  'librepaq-sat-sync-every-5m',
  '*/5 * * * *',
  'SELECT public.trigger_sat_sync_cron();'
);

-- Source: 20261222000001_sat_auto_sync_schedule.sql
SELECT cron.schedule(
  'librepaq-sat-auto-enqueue-daily',
  '0 11 * * *',
  $$SELECT public.trigger_sat_auto_enqueue_cron();$$
);

-- Source: 20261225000001_user_whatsapp_onboarding.sql
SELECT cron.schedule(
  'librepaq-onboarding-followup-30m',
  '*/30 * * * *',
  $$SELECT public.trigger_onboarding_followup_cron();$$
);
