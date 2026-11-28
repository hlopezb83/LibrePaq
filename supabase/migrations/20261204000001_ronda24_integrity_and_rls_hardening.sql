-- ============================================================================
-- LIBREPAQ PRO — RONDA 24 / OLA 1: INTEGRIDAD CONTABLE, CONCILIACIÓN Y RLS
-- Fecha: 2026-12-04
-- Contenido:
--   1. [INT-01 / INT-10] upsert_poliza_atomic:
--      - Preserva origin, reversed_poliza_id y system_job_key en UPDATE cuando no vienen en p_poliza
--      - Recorrido de componente conexa completa (bank_statement_lines + bank_statement_matches)
--        validando candados is_period_locked de todas las líneas y pólizas tocadas antes de limpiar
--   2. [INT-09] enforce_period_lock + unlink_reversed_cancelled_cfdis_atomic:
--      - Exige p_reverse_poliza_id no nulo/vacío, existente en company_id y periodo abierto
--      - Exige status_sat = 'CANCELADO' AND poliza_id IS NOT NULL sin mutar status_sat
--      - Permite desvinculación cross-period controlada cuando existe póliza inversa en periodo abierto
--        con reversed_poliza_id = OLD.poliza_id
--   3. [INT-14] Seguridad plataforma & RLS:
--      - admin_run_health_scan() restringido a service_role | SUPERADMIN | BILLING_OPS
--      - has_only_readonly_memberships() (SECURITY DEFINER, SET search_path = '')
--      - rls_companies_insert exige AND NOT public.has_only_readonly_memberships()
--      - REVOKE INSERT, UPDATE, DELETE ON public.fiel_credentials FROM authenticated
--   4. [INT-06] tax_parameters:
--      - Columnas override_pagos_anteriores y override_saldo_favor_iva
--   5. [INT-11] inventory_periods:
--      - Trigger BEFORE DELETE en public.polizas para limpiar inventory_periods.poliza_id = NULL
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. [INT-01 & INT-10] public.upsert_poliza_atomic
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.upsert_poliza_atomic(
  p_company_id TEXT,
  p_poliza JSONB,
  p_movements JSONB,
  p_cfdi_uuids TEXT[] DEFAULT ARRAY[]::text[],
  p_cfdi_ids TEXT[] DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role TEXT := coalesce((SELECT auth.role()), '');
  v_poliza_id TEXT;
  v_tipo TEXT;
  v_folio INTEGER;
  v_fecha TIMESTAMPTZ;
  v_ejercicio INTEGER;
  v_periodo INTEGER;
  v_concepto TEXT;
  v_cfdi_uuid TEXT;
  v_origin TEXT;
  v_reversed_poliza_id TEXT;
  v_system_job_key TEXT;
  v_existing_company TEXT;
  v_existing_ej INTEGER;
  v_existing_per INTEGER;
  v_cargos NUMERIC;
  v_abonos NUMERIC;
  v_mov_count INTEGER;
  v_invalid_acc_count INTEGER;
  v_expected_cfdi_count INTEGER;
  v_claimed_count INTEGER;
  v_claimed_uuids TEXT[] := ARRAY[]::text[];
  v_all_uuids TEXT[];
  v_removed_uuids TEXT[];
  v_u TEXT;
  v_repl_poliza TEXT;
  v_comp_line_ids TEXT[] := ARRAY[]::text[];
  v_comp_mov_ids TEXT[] := ARRAY[]::text[];
  v_new_line_ids TEXT[];
  v_new_mov_ids TEXT[];
  v_lock_rec RECORD;
BEGIN
  IF p_company_id IS NULL OR trim(p_company_id) = '' THEN
    RAISE EXCEPTION 'INVALID_COMPANY_ID: El identificador de empresa es obligatorio.';
  END IF;

  IF v_role <> 'service_role' AND NOT public.has_company_role(p_company_id, 'AUXILIAR') THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Se requiere rol AUXILIAR o superior para registrar o editar pólizas.';
  END IF;

  IF jsonb_typeof(p_poliza) <> 'object' THEN
    RAISE EXCEPTION 'INVALID_POLIZA_PAYLOAD: p_poliza debe ser un objeto JSONB.';
  END IF;

  IF jsonb_typeof(p_movements) <> 'array' OR jsonb_array_length(p_movements) = 0 THEN
    RAISE EXCEPTION 'INVALID_MOVEMENTS_PAYLOAD: p_movements debe ser un arreglo JSONB no vacío.';
  END IF;

  v_poliza_id := coalesce(
    nullif(trim(coalesce(p_poliza ->> 'id', '')), ''),
    'pol_' || substr(replace(pg_catalog.gen_random_uuid()::text, '-', ''), 1, 12)
  );
  v_tipo := upper(trim(coalesce(p_poliza ->> 'tipo', 'DIARIO')));
  v_fecha := (p_poliza ->> 'fecha')::timestamptz;
  v_ejercicio := (p_poliza ->> 'ejercicio')::integer;
  v_periodo := (p_poliza ->> 'periodo')::integer;
  v_concepto := coalesce(p_poliza ->> 'concepto', '');
  v_cfdi_uuid := nullif(upper(trim(coalesce(p_poliza ->> 'cfdiUuid', p_poliza ->> 'cfdi_uuid', ''))), '');
  v_origin := coalesce(nullif(trim(coalesce(p_poliza ->> 'origin', '')), ''), 'MANUAL');
  v_reversed_poliza_id := nullif(trim(coalesce(p_poliza ->> 'reversedPolizaId', p_poliza ->> 'reversed_poliza_id', '')), '');
  v_system_job_key := nullif(trim(coalesce(p_poliza ->> 'systemJobKey', p_poliza ->> 'system_job_key', '')), '');
  v_folio := nullif(trim(coalesce(p_poliza ->> 'folio', '')), '')::integer;

  SELECT p.company_id, p.ejercicio, p.periodo
  INTO v_existing_company, v_existing_ej, v_existing_per
  FROM public.polizas p
  WHERE p.id = v_poliza_id
  LIMIT 1;

  IF v_existing_company IS NOT NULL THEN
    IF v_existing_company IS DISTINCT FROM p_company_id THEN
      RAISE EXCEPTION 'COMPANY_MISMATCH: La póliza % pertenece a otra empresa.', v_poliza_id;
    END IF;
    IF v_role <> 'service_role' AND public.is_period_locked(p_company_id, v_existing_ej, v_existing_per) THEN
      RAISE EXCEPTION 'PERIOD_LOCKED: El periodo origen %/% está cerrado ante el SAT.', v_existing_per, v_existing_ej;
    END IF;
  END IF;

  IF v_role <> 'service_role' AND public.is_period_locked(p_company_id, v_ejercicio, v_periodo) THEN
    RAISE EXCEPTION 'PERIOD_LOCKED: El periodo destino %/% está cerrado ante el SAT.', v_periodo, v_ejercicio;
  END IF;

  SELECT
    count(*)::integer,
    coalesce(sum(coalesce((m ->> 'cargo')::numeric, 0)), 0),
    coalesce(sum(coalesce((m ->> 'abono')::numeric, 0)), 0)
  INTO v_mov_count, v_cargos, v_abonos
  FROM jsonb_array_elements(p_movements) AS m;

  IF v_mov_count < 2 OR v_cargos <= 0 OR abs(v_cargos - v_abonos) >= 0.005 THEN
    RAISE EXCEPTION 'POLIZA_UNBALANCED: Los movimientos no cumplen partida doble (movs=%, cargos=%, abonos=%).', v_mov_count, v_cargos, v_abonos;
  END IF;

  SELECT count(*)::integer
  INTO v_invalid_acc_count
  FROM jsonb_array_elements(p_movements) AS m
  LEFT JOIN public.accounts a
    ON a.id = coalesce(m ->> 'accountId', m ->> 'account_id')
   AND a.company_id = p_company_id
  WHERE a.id IS NULL OR a.is_affectable IS DISTINCT FROM true;

  IF v_invalid_acc_count > 0 THEN
    RAISE EXCEPTION 'INVALID_ACCOUNT: % movimiento(s) referencian una cuenta inexistente, de otra empresa o no afectable.', v_invalid_acc_count;
  END IF;

  IF v_existing_company IS NOT NULL THEN
    SELECT coalesce(array_agg(DISTINCT m_id), ARRAY[]::text[])
    INTO v_comp_mov_ids
    FROM (
      SELECT pm.id AS m_id
      FROM public.poliza_movements pm
      WHERE pm.poliza_id = v_poliza_id
      UNION
      SELECT bsm.movement_id AS m_id
      FROM public.bank_statement_matches bsm
      WHERE bsm.company_id = p_company_id
        AND bsm.poliza_id = v_poliza_id
        AND bsm.movement_id IS NOT NULL
    ) seed_m;

    SELECT coalesce(array_agg(DISTINCT l_id), ARRAY[]::text[])
    INTO v_comp_line_ids
    FROM (
      SELECT bsl.id AS l_id
      FROM public.bank_statement_lines bsl
      WHERE bsl.company_id = p_company_id
        AND coalesce(array_length(v_comp_mov_ids, 1), 0) > 0
        AND bsl.matched_movement_id = ANY(v_comp_mov_ids)
      UNION
      SELECT bsm.bank_line_id AS l_id
      FROM public.bank_statement_matches bsm
      WHERE bsm.company_id = p_company_id
        AND (
          bsm.poliza_id = v_poliza_id
          OR (coalesce(array_length(v_comp_mov_ids, 1), 0) > 0 AND bsm.movement_id = ANY(v_comp_mov_ids))
        )
    ) seed_l
    WHERE l_id IS NOT NULL;

    LOOP
      SELECT coalesce(array_agg(DISTINCT m_id), ARRAY[]::text[])
      INTO v_new_mov_ids
      FROM (
        SELECT bsl.matched_movement_id AS m_id
        FROM public.bank_statement_lines bsl
        WHERE bsl.company_id = p_company_id
          AND coalesce(array_length(v_comp_line_ids, 1), 0) > 0
          AND bsl.id = ANY(v_comp_line_ids)
          AND bsl.matched_movement_id IS NOT NULL
        UNION
        SELECT bsm.movement_id AS m_id
        FROM public.bank_statement_matches bsm
        WHERE bsm.company_id = p_company_id
          AND coalesce(array_length(v_comp_line_ids, 1), 0) > 0
          AND bsm.bank_line_id = ANY(v_comp_line_ids)
          AND bsm.movement_id IS NOT NULL
      ) sub_m
      WHERE NOT (m_id = ANY(v_comp_mov_ids));

      IF coalesce(array_length(v_new_mov_ids, 1), 0) > 0 THEN
        v_comp_mov_ids := v_comp_mov_ids || v_new_mov_ids;
      END IF;

      SELECT coalesce(array_agg(DISTINCT l_id), ARRAY[]::text[])
      INTO v_new_line_ids
      FROM (
        SELECT bsl.id AS l_id
        FROM public.bank_statement_lines bsl
        WHERE bsl.company_id = p_company_id
          AND coalesce(array_length(v_comp_mov_ids, 1), 0) > 0
          AND bsl.matched_movement_id = ANY(v_comp_mov_ids)
        UNION
        SELECT bsm.bank_line_id AS l_id
        FROM public.bank_statement_matches bsm
        WHERE bsm.company_id = p_company_id
          AND coalesce(array_length(v_comp_mov_ids, 1), 0) > 0
          AND bsm.movement_id = ANY(v_comp_mov_ids)
      ) sub_l
      WHERE l_id IS NOT NULL
        AND NOT (l_id = ANY(v_comp_line_ids));

      EXIT WHEN coalesce(array_length(v_new_mov_ids, 1), 0) = 0
            AND coalesce(array_length(v_new_line_ids, 1), 0) = 0;

      IF coalesce(array_length(v_new_line_ids, 1), 0) > 0 THEN
        v_comp_line_ids := v_comp_line_ids || v_new_line_ids;
      END IF;
    END LOOP;

    IF coalesce(array_length(v_comp_line_ids, 1), 0) > 0 THEN
      FOR v_lock_rec IN
        SELECT bsl.id, bsl.ejercicio, bsl.periodo
        FROM public.bank_statement_lines bsl
        WHERE bsl.company_id = p_company_id
          AND bsl.id = ANY(v_comp_line_ids)
        ORDER BY bsl.id
        FOR UPDATE
      LOOP
        IF v_role <> 'service_role' AND public.is_period_locked(p_company_id, v_lock_rec.ejercicio, v_lock_rec.periodo) THEN
          RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% de la línea bancaria % está cerrado ante el SAT.', v_lock_rec.periodo, v_lock_rec.ejercicio, v_lock_rec.id;
        END IF;
      END LOOP;
    END IF;

    IF coalesce(array_length(v_comp_mov_ids, 1), 0) > 0 OR coalesce(array_length(v_comp_line_ids, 1), 0) > 0 THEN
      FOR v_lock_rec IN
        SELECT DISTINCT p.id, p.ejercicio, p.periodo
        FROM public.polizas p
        WHERE p.company_id = p_company_id
          AND (
            (
              coalesce(array_length(v_comp_mov_ids, 1), 0) > 0
              AND p.id IN (
                SELECT pm.poliza_id FROM public.poliza_movements pm WHERE pm.id = ANY(v_comp_mov_ids)
              )
            )
            OR (
              coalesce(array_length(v_comp_line_ids, 1), 0) > 0
              AND p.id IN (
                SELECT bsm.poliza_id FROM public.bank_statement_matches bsm
                WHERE bsm.company_id = p_company_id AND bsm.bank_line_id = ANY(v_comp_line_ids)
              )
            )
          )
      LOOP
        IF v_role <> 'service_role' AND public.is_period_locked(p_company_id, v_lock_rec.ejercicio, v_lock_rec.periodo) THEN
          RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% de la póliza conciliada % está cerrado ante el SAT.', v_lock_rec.periodo, v_lock_rec.ejercicio, v_lock_rec.id;
        END IF;
      END LOOP;
    END IF;
  END IF;

  IF v_folio IS NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtext(p_company_id || ':' || v_tipo || ':' || v_ejercicio || ':' || v_periodo)
    );

    SELECT coalesce(max(folio), 0) + 1
    INTO v_folio
    FROM public.polizas
    WHERE company_id = p_company_id
      AND tipo = v_tipo
      AND ejercicio = v_ejercicio
      AND periodo = v_periodo;
  END IF;

  INSERT INTO public.polizas (
    id, company_id, tipo, folio, fecha, ejercicio, periodo,
    concepto, cfdi_uuid, origin, reversed_poliza_id, system_job_key, created_at
  )
  VALUES (
    v_poliza_id, p_company_id, v_tipo, v_folio, v_fecha, v_ejercicio, v_periodo,
    v_concepto, v_cfdi_uuid, v_origin, v_reversed_poliza_id, v_system_job_key,
    coalesce(nullif(trim(coalesce(p_poliza ->> 'createdAt', p_poliza ->> 'created_at', '')), '')::timestamptz, now())
  )
  ON CONFLICT (id) DO UPDATE SET
    tipo = EXCLUDED.tipo,
    folio = EXCLUDED.folio,
    fecha = EXCLUDED.fecha,
    ejercicio = EXCLUDED.ejercicio,
    periodo = EXCLUDED.periodo,
    concepto = EXCLUDED.concepto,
    cfdi_uuid = EXCLUDED.cfdi_uuid,
    origin = CASE
      WHEN p_poliza ? 'origin' THEN EXCLUDED.origin
      ELSE polizas.origin
    END,
    reversed_poliza_id = CASE
      WHEN p_poliza ? 'reversedPolizaId' OR p_poliza ? 'reversed_poliza_id' THEN EXCLUDED.reversed_poliza_id
      ELSE polizas.reversed_poliza_id
    END,
    system_job_key = CASE
      WHEN p_poliza ? 'systemJobKey' OR p_poliza ? 'system_job_key' THEN EXCLUDED.system_job_key
      ELSE polizas.system_job_key
    END;

  IF v_existing_company IS NOT NULL THEN
    DELETE FROM public.bank_statement_matches bsm
    WHERE bsm.company_id = p_company_id
      AND (
        bsm.poliza_id = v_poliza_id
        OR (coalesce(array_length(v_comp_line_ids, 1), 0) > 0 AND bsm.bank_line_id = ANY(v_comp_line_ids))
        OR (coalesce(array_length(v_comp_mov_ids, 1), 0) > 0 AND bsm.movement_id = ANY(v_comp_mov_ids))
      );

    IF coalesce(array_length(v_comp_line_ids, 1), 0) > 0 THEN
      UPDATE public.bank_statement_lines bsl
      SET matched_movement_id = NULL
      WHERE bsl.company_id = p_company_id
        AND bsl.id = ANY(v_comp_line_ids);
    END IF;

    IF coalesce(array_length(v_comp_mov_ids, 1), 0) > 0 THEN
      UPDATE public.bank_statement_lines bsl
      SET matched_movement_id = NULL
      WHERE bsl.company_id = p_company_id
        AND bsl.matched_movement_id = ANY(v_comp_mov_ids);
    END IF;
  END IF;

  DELETE FROM public.poliza_movements WHERE poliza_id = v_poliza_id;

  INSERT INTO public.poliza_movements (
    id, poliza_id, account_id, account_code, account_name,
    referencia, concepto, cargo, abono, cfdi_uuid,
    payment_method_sat, bank_code_ori, account_ori, bank_code_dest,
    account_dest, beneficiary_name, beneficiary_rfc, cheque_num, business_segment_id
  )
  SELECT
    coalesce(nullif(trim(coalesce(m ->> 'id', '')), ''), 'mov_' || substr(replace(pg_catalog.gen_random_uuid()::text, '-', ''), 1, 12)),
    v_poliza_id,
    coalesce(m ->> 'accountId', m ->> 'account_id'),
    coalesce(nullif(m ->> 'accountCode', ''), nullif(m ->> 'account_code', ''), a.code, ''),
    coalesce(nullif(m ->> 'accountName', ''), nullif(m ->> 'account_name', ''), a.name, ''),
    coalesce(m ->> 'referencia', ''),
    coalesce(nullif(m ->> 'concepto', ''), v_concepto),
    coalesce((m ->> 'cargo')::numeric, 0),
    coalesce((m ->> 'abono')::numeric, 0),
    nullif(upper(trim(coalesce(m ->> 'cfdiUuid', m ->> 'cfdi_uuid', ''))), ''),
    nullif(m ->> 'paymentMethodSat', m ->> 'payment_method_sat'),
    nullif(m ->> 'bankCodeOri', m ->> 'bank_code_ori'),
    nullif(m ->> 'accountOri', m ->> 'account_ori'),
    nullif(m ->> 'bankCodeDest', m ->> 'bank_code_dest'),
    nullif(m ->> 'accountDest', m ->> 'account_dest'),
    nullif(m ->> 'beneficiaryName', m ->> 'beneficiary_name'),
    nullif(m ->> 'beneficiaryRfc', m ->> 'beneficiary_rfc'),
    nullif(m ->> 'chequeNum', m ->> 'cheque_num'),
    nullif(m ->> 'businessSegmentId', m ->> 'business_segment_id')
  FROM jsonb_array_elements(p_movements) AS m
  LEFT JOIN public.accounts a
    ON a.id = coalesce(m ->> 'accountId', m ->> 'account_id')
   AND a.company_id = p_company_id;

  IF p_cfdi_ids IS NOT NULL AND coalesce(array_length(p_cfdi_ids, 1), 0) > 0 THEN
    WITH clean_ids AS (
      SELECT DISTINCT trim(x) AS id
      FROM unnest(p_cfdi_ids) AS x
      WHERE nullif(trim(x), '') IS NOT NULL
    ),
    claimed AS (
      UPDATE public.cfdi_documents d
      SET poliza_id = v_poliza_id
      FROM clean_ids c
      WHERE d.id = c.id
        AND d.company_id = p_company_id
        AND (d.poliza_id IS NULL OR d.poliza_id = v_poliza_id)
      RETURNING d.id, upper(trim(d.uuid)) AS uuid
    )
    SELECT
      count(*)::integer,
      coalesce(array_agg(DISTINCT uuid) FILTER (WHERE uuid IS NOT NULL AND uuid <> ''), ARRAY[]::text[])
    INTO v_claimed_count, v_claimed_uuids
    FROM claimed;

    SELECT count(DISTINCT trim(x))::integer
    INTO v_expected_cfdi_count
    FROM unnest(p_cfdi_ids) AS x
    WHERE nullif(trim(x), '') IS NOT NULL;

    IF v_claimed_count <> v_expected_cfdi_count THEN
      RAISE EXCEPTION 'CFDI_ALREADY_LINKED: Uno o más CFDIs ya fueron contabilizados concurrentemente o no existen.';
    END IF;
  END IF;

  SELECT coalesce(array_agg(DISTINCT u), ARRAY[]::text[])
  INTO v_all_uuids
  FROM (
    SELECT upper(trim(x)) AS u
    FROM unnest(coalesce(p_cfdi_uuids, ARRAY[]::text[])) AS x
    WHERE nullif(trim(x), '') IS NOT NULL
    UNION
    SELECT upper(trim(x)) AS u
    FROM unnest(coalesce(v_claimed_uuids, ARRAY[]::text[])) AS x
    WHERE nullif(trim(x), '') IS NOT NULL
    UNION
    SELECT v_cfdi_uuid AS u WHERE v_cfdi_uuid IS NOT NULL
    UNION
    SELECT upper(trim(coalesce(m ->> 'cfdiUuid', m ->> 'cfdi_uuid', ''))) AS u
    FROM jsonb_array_elements(p_movements) AS m
    WHERE nullif(trim(coalesce(m ->> 'cfdiUuid', m ->> 'cfdi_uuid', '')), '') IS NOT NULL
  ) s;

  SELECT coalesce(array_agg(pc.cfdi_uuid), ARRAY[]::text[])
  INTO v_removed_uuids
  FROM public.poliza_cfdis pc
  WHERE pc.poliza_id = v_poliza_id
    AND NOT (upper(pc.cfdi_uuid) = ANY(v_all_uuids));

  DELETE FROM public.poliza_cfdis
  WHERE poliza_id = v_poliza_id
    AND NOT (upper(cfdi_uuid) = ANY(v_all_uuids));

  IF coalesce(array_length(v_all_uuids, 1), 0) > 0 THEN
    INSERT INTO public.poliza_cfdis (id, company_id, poliza_id, cfdi_uuid)
    SELECT
      'pc_' || substr(md5(v_poliza_id || ':' || u), 1, 20),
      p_company_id,
      v_poliza_id,
      u
    FROM unnest(v_all_uuids) AS u
    ON CONFLICT (poliza_id, cfdi_uuid) DO NOTHING;

    UPDATE public.cfdi_documents
    SET poliza_id = v_poliza_id
    WHERE company_id = p_company_id
      AND upper(uuid) = ANY(v_all_uuids)
      AND (poliza_id IS NULL OR poliza_id = v_poliza_id);
  END IF;

  IF coalesce(array_length(v_removed_uuids, 1), 0) > 0 THEN
    FOREACH v_u IN ARRAY v_removed_uuids LOOP
      SELECT pc.poliza_id INTO v_repl_poliza
      FROM public.poliza_cfdis pc
      WHERE pc.company_id = p_company_id
        AND upper(pc.cfdi_uuid) = upper(v_u)
      LIMIT 1;

      UPDATE public.cfdi_documents
      SET poliza_id = v_repl_poliza
      WHERE company_id = p_company_id
        AND upper(uuid) = upper(v_u)
        AND poliza_id = v_poliza_id;
    END LOOP;
  END IF;

  RETURN jsonb_build_object(
    'id', v_poliza_id,
    'companyId', p_company_id,
    'folio', v_folio,
    'movementCount', v_mov_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_poliza_atomic(TEXT, JSONB, JSONB, TEXT[], TEXT[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_poliza_atomic(TEXT, JSONB, JSONB, TEXT[], TEXT[]) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 2. [INT-09] enforce_period_lock + unlink_reversed_cancelled_cfdis_atomic
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.enforce_period_lock()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role TEXT := coalesce((SELECT auth.role()), '');
  v_bypass TEXT := coalesce(
    nullif(current_setting('app.bypass_period_lock', true), ''),
    nullif(current_setting('librepaq.bypass_period_lock', true), ''),
    ''
  );
  v_rev_pol_ctx TEXT := nullif(current_setting('librepaq.reverse_poliza_id', true), '');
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
    IF TG_OP IN ('INSERT', 'UPDATE') AND NEW.periodo BETWEEN 1 AND 12 THEN
      v_ref_date := CASE
        WHEN (NEW.fecha AT TIME ZONE 'UTC')::time = TIME '00:00:00'
          THEN (NEW.fecha AT TIME ZONE 'UTC')::date
        ELSE (NEW.fecha AT TIME ZONE 'America/Mexico_City')::date
      END;
      IF EXTRACT(YEAR FROM v_ref_date)::integer <> NEW.ejercicio
         OR EXTRACT(MONTH FROM v_ref_date)::integer <> NEW.periodo THEN
        RAISE EXCEPTION 'PERIOD_DATE_MISMATCH: La fecha de la póliza (%) no corresponde al periodo %/%.', v_ref_date, NEW.periodo, NEW.ejercicio;
      END IF;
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
        IF NOT (
          TG_TABLE_NAME = 'poliza_cfdis'
          AND TG_OP = 'DELETE'
          AND EXISTS (
            SELECT 1
            FROM public.polizas rp
            WHERE rp.company_id = v_company_id
              AND rp.reversed_poliza_id = OLD.poliza_id
              AND NOT public.is_period_locked(rp.company_id, rp.ejercicio, rp.periodo)
              AND (v_rev_pol_ctx IS NULL OR rp.id = v_rev_pol_ctx)
          )
          AND EXISTS (
            SELECT 1
            FROM public.cfdi_documents c
            WHERE c.company_id = v_company_id
              AND upper(c.uuid) = upper(OLD.cfdi_uuid)
              AND upper(coalesce(c.status_sat, '')) = 'CANCELADO'
              AND c.poliza_id IS NULL
          )
        ) THEN
          RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT y no permite cambios en pólizas vinculadas.', v_periodo, v_ejercicio;
        END IF;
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
          IF NOT (
            NEW.poliza_id IS NULL
            AND upper(coalesce(OLD.status_sat, '')) = 'CANCELADO'
            AND EXISTS (
              SELECT 1
              FROM public.polizas rp
              WHERE rp.company_id = OLD.company_id
                AND rp.reversed_poliza_id = OLD.poliza_id
                AND NOT public.is_period_locked(rp.company_id, rp.ejercicio, rp.periodo)
                AND (v_rev_pol_ctx IS NULL OR rp.id = v_rev_pol_ctx)
            )
          ) THEN
            RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% de la póliza origen está cerrado ante el SAT y no permite desvincular CFDIs.', v_periodo, v_ejercicio;
          END IF;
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
      RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT y no permite cambios en conciliación bancaria.', OLD.periodo, OLD.ejercicio;
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') AND public.is_period_locked(NEW.company_id, NEW.ejercicio, NEW.periodo) THEN
      RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT y no permite cambios en conciliación bancaria.', NEW.periodo, NEW.ejercicio;
    END IF;
    IF TG_TABLE_NAME = 'bank_statement_lines'
       AND TG_OP IN ('INSERT', 'UPDATE')
       AND NEW.matched_movement_id IS NOT NULL THEN
      IF TG_OP = 'INSERT' OR NEW.matched_movement_id IS DISTINCT FROM OLD.matched_movement_id THEN
        v_company_id := NULL;
        SELECT p.company_id, p.ejercicio, p.periodo
        INTO v_company_id, v_ejercicio, v_periodo
        FROM public.poliza_movements pm
        JOIN public.polizas p ON p.id = pm.poliza_id
        WHERE pm.id = NEW.matched_movement_id
        LIMIT 1;
        IF v_company_id IS NOT NULL AND public.is_period_locked(v_company_id, v_ejercicio, v_periodo) THEN
          RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% de la póliza del movimiento conciliado está cerrado ante el SAT.', v_periodo, v_ejercicio;
        END IF;
      END IF;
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
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT y no permite cambios en conciliaciones.', v_periodo, v_ejercicio;
      END IF;
      v_ejercicio := NULL;
      SELECT p.ejercicio, p.periodo INTO v_ejercicio, v_periodo
      FROM public.polizas p
      WHERE p.id = OLD.poliza_id AND p.company_id = OLD.company_id
      LIMIT 1;
      IF v_ejercicio IS NOT NULL AND public.is_period_locked(OLD.company_id, v_ejercicio, v_periodo) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% de la póliza conciliada está cerrado ante el SAT.', v_periodo, v_ejercicio;
      END IF;
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') THEN
      v_ejercicio := NULL;
      SELECT l.ejercicio, l.periodo INTO v_ejercicio, v_periodo
      FROM public.bank_statement_lines l
      WHERE l.id = NEW.bank_line_id AND l.company_id = NEW.company_id
      LIMIT 1;
      IF v_ejercicio IS NOT NULL AND public.is_period_locked(NEW.company_id, v_ejercicio, v_periodo) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT y no permite cambios en conciliaciones.', v_periodo, v_ejercicio;
      END IF;
      v_ejercicio := NULL;
      SELECT p.ejercicio, p.periodo INTO v_ejercicio, v_periodo
      FROM public.polizas p
      WHERE p.id = NEW.poliza_id AND p.company_id = NEW.company_id
      LIMIT 1;
      IF v_ejercicio IS NOT NULL AND public.is_period_locked(NEW.company_id, v_ejercicio, v_periodo) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% de la póliza conciliada está cerrado ante el SAT.', v_periodo, v_ejercicio;
      END IF;
    END IF;
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_TABLE_NAME = 'fixed_assets' THEN
    IF TG_OP = 'UPDATE'
       AND (to_jsonb(OLD) - ARRAY['meses_depreciados_previos', 'estatus', 'fecha_baja', 'precio_venta', 'baja_poliza_id', 'updated_at'])
           IS NOT DISTINCT FROM
           (to_jsonb(NEW) - ARRAY['meses_depreciados_previos', 'estatus', 'fecha_baja', 'precio_venta', 'baja_poliza_id', 'updated_at']) THEN
      v_ref_date := nullif(left(trim(coalesce(OLD.fecha_baja::text, '')), 10), '')::date;
      IF v_ref_date IS NOT NULL AND public.is_period_locked(
        OLD.company_id, EXTRACT(YEAR FROM v_ref_date)::integer, EXTRACT(MONTH FROM v_ref_date)::integer
      ) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo de baja del activo fijo está cerrado ante el SAT y no permite cambios.';
      END IF;
      v_ref_date := nullif(left(trim(coalesce(NEW.fecha_baja::text, '')), 10), '')::date;
      IF v_ref_date IS NOT NULL AND public.is_period_locked(
        NEW.company_id, EXTRACT(YEAR FROM v_ref_date)::integer, EXTRACT(MONTH FROM v_ref_date)::integer
      ) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo de baja del activo fijo está cerrado ante el SAT y no permite cambios.';
      END IF;
      RETURN NEW;
    END IF;

    IF TG_OP IN ('UPDATE', 'DELETE') THEN
      v_ref_date := nullif(left(trim(coalesce(OLD.fecha_adquisicion::text, '')), 10), '')::date;
      IF v_ref_date IS NOT NULL AND public.is_period_locked(
        OLD.company_id, EXTRACT(YEAR FROM v_ref_date)::integer, EXTRACT(MONTH FROM v_ref_date)::integer
      ) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo de adquisición del activo fijo está cerrado ante el SAT y no permite cambios.';
      END IF;
      v_ref_date := nullif(left(trim(coalesce(OLD.fecha_baja::text, '')), 10), '')::date;
      IF v_ref_date IS NOT NULL AND public.is_period_locked(
        OLD.company_id, EXTRACT(YEAR FROM v_ref_date)::integer, EXTRACT(MONTH FROM v_ref_date)::integer
      ) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo de baja del activo fijo está cerrado ante el SAT y no permite cambios.';
      END IF;
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') THEN
      v_ref_date := nullif(left(trim(coalesce(NEW.fecha_adquisicion::text, '')), 10), '')::date;
      IF v_ref_date IS NOT NULL AND public.is_period_locked(
        NEW.company_id, EXTRACT(YEAR FROM v_ref_date)::integer, EXTRACT(MONTH FROM v_ref_date)::integer
      ) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo de adquisición del activo fijo está cerrado ante el SAT y no permite cambios.';
      END IF;
      v_ref_date := nullif(left(trim(coalesce(NEW.fecha_baja::text, '')), 10), '')::date;
      IF v_ref_date IS NOT NULL AND public.is_period_locked(
        NEW.company_id, EXTRACT(YEAR FROM v_ref_date)::integer, EXTRACT(MONTH FROM v_ref_date)::integer
      ) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo de baja del activo fijo está cerrado ante el SAT y no permite cambios.';
      END IF;
    END IF;
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_TABLE_NAME = 'fiscal_loss_carryforwards' THEN
    IF TG_OP IN ('DELETE')
       OR (TG_OP = 'UPDATE' AND (
         OLD.loss_year IS DISTINCT FROM NEW.loss_year
         OR OLD.original_amount IS DISTINCT FROM NEW.original_amount
       )) THEN
      IF public.is_period_locked(OLD.company_id, OLD.loss_year, 12)
         OR public.is_period_locked(OLD.company_id, OLD.loss_year, 13) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El ejercicio % está cerrado ante el SAT y no permite alterar pérdidas fiscales de ese año.', OLD.loss_year;
      END IF;
    END IF;
    IF TG_OP = 'INSERT'
       OR (TG_OP = 'UPDATE' AND (
         OLD.loss_year IS DISTINCT FROM NEW.loss_year
         OR OLD.original_amount IS DISTINCT FROM NEW.original_amount
       )) THEN
      IF public.is_period_locked(NEW.company_id, NEW.loss_year, 12)
         OR public.is_period_locked(NEW.company_id, NEW.loss_year, 13) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El ejercicio % está cerrado ante el SAT y no permite alterar pérdidas fiscales de ese año.', NEW.loss_year;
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
        RAISE EXCEPTION 'PERIOD_LOCKED: Existen periodos cerrados y no se permiten saldos iniciales nuevos en el catálogo.';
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
        RAISE EXCEPTION 'PERIOD_LOCKED: Existen periodos cerrados y no se permite alterar saldo inicial, naturaleza, código o tipo de cuentas.';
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

CREATE OR REPLACE FUNCTION public.unlink_reversed_cancelled_cfdis_atomic(
  p_company_id TEXT,
  p_cfdi_ids TEXT[],
  p_reverse_poliza_id TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role TEXT := coalesce((SELECT auth.role()), '');
  v_rev_pol_id TEXT := nullif(trim(coalesce(p_reverse_poliza_id, '')), '');
  v_unlinked_count INTEGER := 0;
  v_uuids TEXT[] := ARRAY[]::text[];
  v_rev_pol RECORD;
  v_pol_rec RECORD;
BEGIN
  IF p_company_id IS NULL OR trim(p_company_id) = '' THEN
    RAISE EXCEPTION 'INVALID_COMPANY_ID: El identificador de empresa es obligatorio.';
  END IF;

  IF v_role <> 'service_role' AND NOT public.has_company_role(p_company_id, 'AUXILIAR') THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Se requiere rol AUXILIAR o superior para desvincular CFDIs cancelados.';
  END IF;

  IF v_rev_pol_id IS NULL THEN
    RAISE EXCEPTION 'REVERSE_POLIZA_REQUIRED: Se requiere p_reverse_poliza_id para desvincular CFDIs cancelados.';
  END IF;

  SELECT p.id, p.company_id, p.ejercicio, p.periodo, p.reversed_poliza_id
  INTO v_rev_pol
  FROM public.polizas p
  WHERE p.id = v_rev_pol_id
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'REVERSE_POLIZA_NOT_FOUND: La póliza de reversa % no existe.', v_rev_pol_id;
  END IF;

  IF v_rev_pol.company_id IS DISTINCT FROM p_company_id THEN
    RAISE EXCEPTION 'COMPANY_MISMATCH: La póliza de reversa % pertenece a otra empresa.', v_rev_pol_id;
  END IF;

  IF v_role <> 'service_role'
     AND public.is_period_locked(p_company_id, v_rev_pol.ejercicio, v_rev_pol.periodo) THEN
    RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% de la póliza de reversa está cerrado ante el SAT.', v_rev_pol.periodo, v_rev_pol.ejercicio;
  END IF;

  IF coalesce(array_length(p_cfdi_ids, 1), 0) = 0 THEN
    RETURN jsonb_build_object('unlinkedCount', 0, 'reversePolizaId', v_rev_pol_id);
  END IF;

  FOR v_pol_rec IN
    SELECT DISTINCT p.id, p.ejercicio, p.periodo
    FROM public.cfdi_documents c
    JOIN public.polizas p ON p.id = c.poliza_id
    WHERE c.company_id = p_company_id
      AND c.id = ANY(p_cfdi_ids)
      AND upper(coalesce(c.status_sat, '')) = 'CANCELADO'
      AND c.poliza_id IS NOT NULL
  LOOP
    IF v_role <> 'service_role' AND public.is_period_locked(p_company_id, v_pol_rec.ejercicio, v_pol_rec.periodo) THEN
      IF v_rev_pol.reversed_poliza_id IS DISTINCT FROM v_pol_rec.id THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% de la póliza vinculada está cerrado ante el SAT.', v_pol_rec.periodo, v_pol_rec.ejercicio;
      END IF;
    END IF;
  END LOOP;

  PERFORM pg_catalog.set_config('librepaq.reverse_poliza_id', v_rev_pol_id, true);

  WITH updated AS (
    UPDATE public.cfdi_documents
    SET poliza_id = NULL
    WHERE company_id = p_company_id
      AND id = ANY(p_cfdi_ids)
      AND status_sat = 'CANCELADO'
      AND poliza_id IS NOT NULL
    RETURNING upper(uuid) AS u
  )
  SELECT
    count(*)::integer,
    coalesce(array_agg(DISTINCT u) FILTER (WHERE u IS NOT NULL AND u <> ''), ARRAY[]::text[])
  INTO v_unlinked_count, v_uuids
  FROM updated;

  IF coalesce(array_length(v_uuids, 1), 0) > 0 THEN
    DELETE FROM public.poliza_cfdis
    WHERE company_id = p_company_id
      AND upper(cfdi_uuid) = ANY(v_uuids)
      AND poliza_id <> v_rev_pol_id;
  END IF;

  PERFORM pg_catalog.set_config('librepaq.reverse_poliza_id', '', true);

  RETURN jsonb_build_object(
    'unlinkedCount', v_unlinked_count,
    'reversePolizaId', v_rev_pol_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.unlink_reversed_cancelled_cfdis_atomic(TEXT, TEXT[], TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.unlink_reversed_cancelled_cfdis_atomic(TEXT, TEXT[], TEXT) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 3. [INT-14] admin_run_health_scan + has_only_readonly_memberships + rls_companies_insert + fiel_credentials
-- ----------------------------------------------------------------------------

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

DO $$
BEGIN
  IF to_regclass('public.companies') IS NOT NULL THEN
    DROP POLICY IF EXISTS "rls_companies_insert" ON public.companies;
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
  END IF;

  IF to_regclass('public.fiel_credentials') IS NOT NULL THEN
    REVOKE INSERT, UPDATE, DELETE ON TABLE public.fiel_credentials FROM authenticated;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 4. [INT-06] Columnas override en public.tax_parameters
-- ----------------------------------------------------------------------------

ALTER TABLE IF EXISTS public.tax_parameters
  ADD COLUMN IF NOT EXISTS override_pagos_anteriores boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS override_saldo_favor_iva boolean NOT NULL DEFAULT false;

-- ----------------------------------------------------------------------------
-- 5. [INT-11] Limpieza de inventory_periods.poliza_id al borrar una póliza
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.cleanup_poliza_inventory_periods()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF to_regclass('public.inventory_periods') IS NOT NULL THEN
    UPDATE public.inventory_periods
    SET poliza_id = NULL
    WHERE company_id = OLD.company_id
      AND poliza_id = OLD.id;
  END IF;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_poliza_inventory_periods() FROM PUBLIC, anon;

DO $$
BEGIN
  IF to_regclass('public.polizas') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_cleanup_poliza_inventory_periods ON public.polizas;
    CREATE TRIGGER trg_cleanup_poliza_inventory_periods
      BEFORE DELETE ON public.polizas
      FOR EACH ROW
      EXECUTE FUNCTION public.cleanup_poliza_inventory_periods();
  END IF;
END $$;
