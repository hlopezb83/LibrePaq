-- ============================================================================
-- LIBREPAQ PRO — RONDA 20: ENDURECIMIENTO DE RPCs CONTABLES Y BANCARIAS
-- Fecha: 2026-12-02
-- Contenido:
--   1. Endurecimiento de upsert_poliza_atomic:
--      - pg_advisory_xact_lock antes de max(folio)+1
--      - v_mov_count >= 2 AND v_cargos > 0
--      - Validación de cuentas existentes y afectables (is_affectable = true)
--      - Limpieza atómica de bank_statement_matches y matched_movement_id al actualizar
--      - Parámetro opcional p_cfdi_ids TEXT[] DEFAULT NULL para enlazar CFDIs atómicamente
--   2. Endurecimiento de apply_bank_nm_matches_atomic:
--      - Validación de sentido único en líneas bancarias (solo depósito o solo retiro)
--      - Validación de sentido inverso compatible en movimientos contables
--   3. Nueva RPC unmatch_bank_group_atomic(p_company_id, p_bank_line_id):
--      - Valida has_company_role(p_company_id, 'AUXILIAR')
--      - Valida candados de periodo de todo el componente conexo y libera el grupo
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. upsert_poliza_atomic (5 parámetros con p_cfdi_ids DEFAULT NULL)
-- ----------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.upsert_poliza_atomic(TEXT, JSONB, JSONB, TEXT[]);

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
SET search_path = public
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
    'pol_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)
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

  IF v_folio IS NULL THEN
    PERFORM pg_advisory_xact_lock(
      hashtext(p_company_id || ':' || v_tipo || ':' || v_ejercicio || ':' || v_periodo)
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
    origin = EXCLUDED.origin,
    reversed_poliza_id = EXCLUDED.reversed_poliza_id,
    system_job_key = EXCLUDED.system_job_key;

  IF v_existing_company IS NOT NULL THEN
    UPDATE public.bank_statement_lines bsl
    SET matched_movement_id = NULL
    WHERE bsl.company_id = p_company_id
      AND (
        bsl.matched_movement_id IN (
          SELECT pm.id FROM public.poliza_movements pm WHERE pm.poliza_id = v_poliza_id
        )
        OR bsl.id IN (
          SELECT bsm.bank_line_id
          FROM public.bank_statement_matches bsm
          WHERE bsm.company_id = p_company_id
            AND (
              bsm.poliza_id = v_poliza_id
              OR bsm.movement_id IN (
                SELECT pm.id FROM public.poliza_movements pm WHERE pm.poliza_id = v_poliza_id
              )
            )
        )
      );

    DELETE FROM public.bank_statement_matches bsm
    WHERE bsm.company_id = p_company_id
      AND (
        bsm.poliza_id = v_poliza_id
        OR bsm.movement_id IN (
          SELECT pm.id FROM public.poliza_movements pm WHERE pm.poliza_id = v_poliza_id
        )
      );
  END IF;

  DELETE FROM public.poliza_movements WHERE poliza_id = v_poliza_id;

  INSERT INTO public.poliza_movements (
    id, poliza_id, account_id, account_code, account_name,
    referencia, concepto, cargo, abono, cfdi_uuid,
    payment_method_sat, bank_code_ori, account_ori, bank_code_dest,
    account_dest, beneficiary_name, beneficiary_rfc, cheque_num, business_segment_id
  )
  SELECT
    coalesce(nullif(trim(coalesce(m ->> 'id', '')), ''), 'mov_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)),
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
-- 2. apply_bank_nm_matches_atomic (validación de sentido bancario/contable)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.apply_bank_nm_matches_atomic(
  p_company_id TEXT,
  p_pairs JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT := coalesce((SELECT auth.role()), '');
  v_pair JSONB;
  v_line_ids TEXT[];
  v_mov_ids TEXT[];
  v_line RECORD;
  v_mov RECORD;
  v_account_id TEXT;
  v_direction TEXT;
  v_line_dir TEXT;
  v_primary_mov_id TEXT;
  v_primary_poliza_id TEXT;
  v_primary_line_id TEXT;
  v_total_bank NUMERIC;
  v_total_mov NUMERIC;
  v_matched_line_ids TEXT[] := ARRAY[]::text[];
  v_line_count INTEGER;
  v_mov_count INTEGER;
  v_locked_count INTEGER;
BEGIN
  IF p_company_id IS NULL OR trim(p_company_id) = '' THEN
    RAISE EXCEPTION 'INVALID_COMPANY_ID: El identificador de empresa es obligatorio.';
  END IF;

  IF v_role <> 'service_role' AND NOT public.has_company_role(p_company_id, 'AUXILIAR') THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Se requiere rol AUXILIAR o superior para conciliar movimientos bancarios.';
  END IF;

  IF jsonb_typeof(p_pairs) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_PAIRS_PAYLOAD: p_pairs debe ser un arreglo JSONB.';
  END IF;

  FOR v_pair IN SELECT value FROM jsonb_array_elements(p_pairs) LOOP
    SELECT coalesce(array_agg(DISTINCT x), ARRAY[]::text[])
    INTO v_line_ids
    FROM jsonb_array_elements_text(coalesce(v_pair -> 'bankLineIds', v_pair -> 'bank_line_ids', '[]'::jsonb)) AS x
    WHERE nullif(trim(x), '') IS NOT NULL;

    SELECT coalesce(array_agg(DISTINCT x), ARRAY[]::text[])
    INTO v_mov_ids
    FROM jsonb_array_elements_text(coalesce(v_pair -> 'movementIds', v_pair -> 'movement_ids', '[]'::jsonb)) AS x
    WHERE nullif(trim(x), '') IS NOT NULL;

    IF coalesce(array_length(v_line_ids, 1), 0) = 0 OR coalesce(array_length(v_mov_ids, 1), 0) = 0 THEN
      RAISE EXCEPTION 'INVALID_PAIR: Cada par debe incluir bankLineIds y movementIds.';
    END IF;

    v_account_id := NULL;
    v_direction := NULL;
    v_total_bank := 0;
    v_line_count := 0;
    v_primary_line_id := v_line_ids[1];

    FOR v_line IN
      SELECT id, account_id, ejercicio, periodo, cargo_banco, abono_banco, matched_movement_id
      FROM public.bank_statement_lines
      WHERE company_id = p_company_id AND id = ANY(v_line_ids)
      ORDER BY id
      FOR UPDATE
    LOOP
      v_line_count := v_line_count + 1;
      IF v_line.matched_movement_id IS NOT NULL THEN
        RAISE EXCEPTION 'ALREADY_MATCHED: La línea bancaria % ya se encuentra conciliada.', v_line.id;
      END IF;
      IF v_role <> 'service_role' AND public.is_period_locked(p_company_id, v_line.ejercicio, v_line.periodo) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% de la línea bancaria está cerrado ante el SAT.', v_line.periodo, v_line.ejercicio;
      END IF;
      IF v_account_id IS NULL THEN
        v_account_id := v_line.account_id;
      ELSIF v_account_id IS DISTINCT FROM v_line.account_id THEN
        RAISE EXCEPTION 'ACCOUNT_MISMATCH: Todas las líneas bancarias del grupo deben pertenecer a la misma cuenta.';
      END IF;

      IF (coalesce(v_line.abono_banco, 0) > 0 AND coalesce(v_line.cargo_banco, 0) > 0)
         OR (coalesce(v_line.abono_banco, 0) <= 0 AND coalesce(v_line.cargo_banco, 0) <= 0) THEN
        RAISE EXCEPTION 'INVALID_BANK_AMOUNT: La línea bancaria % no tiene un importe válido en un solo sentido.', v_line.id;
      END IF;

      v_line_dir := CASE WHEN coalesce(v_line.abono_banco, 0) > 0 THEN 'DEPOSIT' ELSE 'WITHDRAWAL' END;
      IF v_direction IS NULL THEN
        v_direction := v_line_dir;
      ELSIF v_direction <> v_line_dir THEN
        RAISE EXCEPTION 'DIRECTION_MISMATCH: Todas las líneas bancarias del grupo deben tener el mismo sentido (solo depósito o solo retiro).';
      END IF;

      v_total_bank := v_total_bank + CASE WHEN v_direction = 'DEPOSIT' THEN coalesce(v_line.abono_banco, 0) ELSE coalesce(v_line.cargo_banco, 0) END;
    END LOOP;

    IF v_line_count <> array_length(v_line_ids, 1) THEN
      RAISE EXCEPTION 'LINE_NOT_FOUND: Una o más líneas bancarias no existen en la empresa.';
    END IF;

    v_total_mov := 0;
    v_mov_count := 0;
    v_primary_mov_id := NULL;
    v_primary_poliza_id := NULL;

    FOR v_mov IN
      SELECT pm.id, pm.poliza_id, pm.account_id, pm.cargo, pm.abono, p.ejercicio, p.periodo
      FROM public.poliza_movements pm
      JOIN public.polizas p ON p.id = pm.poliza_id
      WHERE p.company_id = p_company_id AND pm.id = ANY(v_mov_ids)
      ORDER BY pm.id
      FOR UPDATE OF pm
    LOOP
      v_mov_count := v_mov_count + 1;
      IF v_mov.account_id IS DISTINCT FROM v_account_id THEN
        RAISE EXCEPTION 'ACCOUNT_MISMATCH: El movimiento % no corresponde a la cuenta bancaria.', v_mov.id;
      END IF;
      IF v_role <> 'service_role' AND public.is_period_locked(p_company_id, v_mov.ejercicio, v_mov.periodo) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% de la póliza del movimiento está cerrado ante el SAT.', v_mov.periodo, v_mov.ejercicio;
      END IF;
      IF EXISTS (
        SELECT 1 FROM public.bank_statement_matches bsm
        WHERE bsm.company_id = p_company_id AND bsm.movement_id = v_mov.id
      ) THEN
        RAISE EXCEPTION 'ALREADY_MATCHED: El movimiento % ya está conciliado.', v_mov.id;
      END IF;

      IF v_direction = 'DEPOSIT' THEN
        IF coalesce(v_mov.cargo, 0) <= 0 OR coalesce(v_mov.abono, 0) > 0 THEN
          RAISE EXCEPTION 'SIGN_MISMATCH: El movimiento contable % no es compatible con un depósito bancario (requiere cargo > 0 y abono = 0).', v_mov.id;
        END IF;
        v_total_mov := v_total_mov + coalesce(v_mov.cargo, 0);
      ELSE
        IF coalesce(v_mov.abono, 0) <= 0 OR coalesce(v_mov.cargo, 0) > 0 THEN
          RAISE EXCEPTION 'SIGN_MISMATCH: El movimiento contable % no es compatible con un retiro bancario (requiere abono > 0 y cargo = 0).', v_mov.id;
        END IF;
        v_total_mov := v_total_mov + coalesce(v_mov.abono, 0);
      END IF;

      IF v_primary_mov_id IS NULL THEN
        v_primary_mov_id := v_mov.id;
        v_primary_poliza_id := v_mov.poliza_id;
      END IF;
    END LOOP;

    IF v_mov_count <> array_length(v_mov_ids, 1) THEN
      RAISE EXCEPTION 'MOVEMENT_NOT_FOUND: Uno o más movimientos contables no existen en la empresa.';
    END IF;

    IF abs(v_total_mov - v_total_bank) > 0.05 THEN
      RAISE EXCEPTION 'AMOUNT_MISMATCH: La diferencia entre banco (%) y contabilidad (%) excede la tolerancia de $0.05.', v_total_bank, v_total_mov;
    END IF;

    UPDATE public.bank_statement_lines
    SET matched_movement_id = v_primary_mov_id
    WHERE company_id = p_company_id
      AND id = ANY(v_line_ids)
      AND matched_movement_id IS NULL;

    GET DIAGNOSTICS v_locked_count = ROW_COUNT;
    IF v_locked_count <> array_length(v_line_ids, 1) THEN
      RAISE EXCEPTION 'CONCURRENT_MATCH_CONFLICT: Alguna línea bancaria fue conciliada concurrentemente.';
    END IF;

    IF array_length(v_line_ids, 1) = 1 THEN
      INSERT INTO public.bank_statement_matches (id, company_id, bank_line_id, movement_id, poliza_id, matched_amount)
      SELECT
        'bsm_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12),
        p_company_id,
        v_primary_line_id,
        pm.id,
        pm.poliza_id,
        greatest(coalesce(pm.cargo, 0), coalesce(pm.abono, 0))
      FROM public.poliza_movements pm
      WHERE pm.id = ANY(v_mov_ids)
      ON CONFLICT (bank_line_id, movement_id) DO NOTHING;
    ELSE
      INSERT INTO public.bank_statement_matches (id, company_id, bank_line_id, movement_id, poliza_id, matched_amount)
      SELECT
        'bsm_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12),
        p_company_id,
        l.id,
        v_primary_mov_id,
        v_primary_poliza_id,
        greatest(coalesce(l.cargo_banco, 0), coalesce(l.abono_banco, 0))
      FROM public.bank_statement_lines l
      WHERE l.company_id = p_company_id AND l.id = ANY(v_line_ids)
      ON CONFLICT (bank_line_id, movement_id) DO NOTHING;

      INSERT INTO public.bank_statement_matches (id, company_id, bank_line_id, movement_id, poliza_id, matched_amount)
      SELECT
        'bsm_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12),
        p_company_id,
        v_primary_line_id,
        pm.id,
        pm.poliza_id,
        0
      FROM public.poliza_movements pm
      WHERE pm.id = ANY(v_mov_ids)
        AND pm.id <> v_primary_mov_id
      ON CONFLICT (bank_line_id, movement_id) DO NOTHING;
    END IF;

    v_matched_line_ids := v_matched_line_ids || v_line_ids;
  END LOOP;

  RETURN jsonb_build_object(
    'appliedCount', coalesce(array_length(v_matched_line_ids, 1), 0),
    'matchedLineIds', to_jsonb(v_matched_line_ids)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.apply_bank_nm_matches_atomic(TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apply_bank_nm_matches_atomic(TEXT, JSONB) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 3. unmatch_bank_group_atomic
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.unmatch_bank_group_atomic(
  p_company_id TEXT,
  p_bank_line_id TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT := coalesce((SELECT auth.role()), '');
  v_account_id TEXT;
  v_ejercicio INTEGER;
  v_periodo INTEGER;
  v_line_ids TEXT[] := ARRAY[]::text[];
  v_mov_ids TEXT[] := ARRAY[]::text[];
  v_new_line_ids TEXT[];
  v_new_mov_ids TEXT[];
  v_rec RECORD;
  v_unmatched_count INTEGER := 0;
BEGIN
  IF p_company_id IS NULL OR trim(p_company_id) = '' THEN
    RAISE EXCEPTION 'INVALID_COMPANY_ID: El identificador de empresa es obligatorio.';
  END IF;
  IF p_bank_line_id IS NULL OR trim(p_bank_line_id) = '' THEN
    RAISE EXCEPTION 'INVALID_BANK_LINE_ID: El identificador de línea bancaria es obligatorio.';
  END IF;

  IF v_role <> 'service_role' AND NOT public.has_company_role(p_company_id, 'AUXILIAR') THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Se requiere rol AUXILIAR o superior para deshacer conciliaciones bancarias.';
  END IF;

  SELECT bsl.account_id, bsl.ejercicio, bsl.periodo
  INTO v_account_id, v_ejercicio, v_periodo
  FROM public.bank_statement_lines bsl
  WHERE bsl.id = p_bank_line_id
    AND bsl.company_id = p_company_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'LINE_NOT_FOUND: Movimiento bancario no encontrado.';
  END IF;

  v_line_ids := ARRAY[p_bank_line_id];

  LOOP
    SELECT coalesce(array_agg(DISTINCT m_id), ARRAY[]::text[])
    INTO v_new_mov_ids
    FROM (
      SELECT bsl.matched_movement_id AS m_id
      FROM public.bank_statement_lines bsl
      WHERE bsl.company_id = p_company_id
        AND bsl.id = ANY(v_line_ids)
        AND bsl.matched_movement_id IS NOT NULL
      UNION
      SELECT bsm.movement_id AS m_id
      FROM public.bank_statement_matches bsm
      WHERE bsm.company_id = p_company_id
        AND bsm.bank_line_id = ANY(v_line_ids)
        AND bsm.movement_id IS NOT NULL
    ) sub
    WHERE NOT (m_id = ANY(v_mov_ids));

    IF coalesce(array_length(v_new_mov_ids, 1), 0) > 0 THEN
      v_mov_ids := v_mov_ids || v_new_mov_ids;
    END IF;

    SELECT coalesce(array_agg(DISTINCT l_id), ARRAY[]::text[])
    INTO v_new_line_ids
    FROM (
      SELECT bsl.id AS l_id
      FROM public.bank_statement_lines bsl
      WHERE bsl.company_id = p_company_id
        AND bsl.matched_movement_id = ANY(v_mov_ids)
      UNION
      SELECT bsm.bank_line_id AS l_id
      FROM public.bank_statement_matches bsm
      WHERE bsm.company_id = p_company_id
        AND bsm.movement_id = ANY(v_mov_ids)
    ) sub
    WHERE l_id IS NOT NULL
      AND NOT (l_id = ANY(v_line_ids));

    EXIT WHEN coalesce(array_length(v_new_mov_ids, 1), 0) = 0
          AND coalesce(array_length(v_new_line_ids, 1), 0) = 0;

    IF coalesce(array_length(v_new_line_ids, 1), 0) > 0 THEN
      v_line_ids := v_line_ids || v_new_line_ids;
    END IF;
  END LOOP;

  FOR v_rec IN
    SELECT bsl.id, bsl.ejercicio, bsl.periodo
    FROM public.bank_statement_lines bsl
    WHERE bsl.company_id = p_company_id
      AND bsl.id = ANY(v_line_ids)
    ORDER BY bsl.id
    FOR UPDATE
  LOOP
    IF v_role <> 'service_role' AND public.is_period_locked(p_company_id, v_rec.ejercicio, v_rec.periodo) THEN
      RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% de la línea bancaria % está cerrado ante el SAT.', v_rec.periodo, v_rec.ejercicio, v_rec.id;
    END IF;
  END LOOP;

  IF coalesce(array_length(v_mov_ids, 1), 0) > 0 THEN
    FOR v_rec IN
      SELECT DISTINCT p.ejercicio, p.periodo
      FROM public.poliza_movements pm
      JOIN public.polizas p ON p.id = pm.poliza_id
      WHERE p.company_id = p_company_id
        AND pm.id = ANY(v_mov_ids)
    LOOP
      IF v_role <> 'service_role' AND public.is_period_locked(p_company_id, v_rec.ejercicio, v_rec.periodo) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% de la póliza conciliada está cerrado ante el SAT.', v_rec.periodo, v_rec.ejercicio;
      END IF;
    END LOOP;
  END IF;

  DELETE FROM public.bank_statement_matches bsm
  WHERE bsm.company_id = p_company_id
    AND (
      bsm.bank_line_id = ANY(v_line_ids)
      OR (coalesce(array_length(v_mov_ids, 1), 0) > 0 AND bsm.movement_id = ANY(v_mov_ids))
    );

  UPDATE public.bank_statement_lines bsl
  SET matched_movement_id = NULL
  WHERE bsl.company_id = p_company_id
    AND bsl.id = ANY(v_line_ids);

  GET DIAGNOSTICS v_unmatched_count = ROW_COUNT;

  RETURN jsonb_build_object(
    'unmatchedCount', v_unmatched_count,
    'unmatchedLineIds', to_jsonb(v_line_ids),
    'accountId', v_account_id,
    'ejercicio', v_ejercicio,
    'periodo', v_periodo
  );
END;
$$;

REVOKE ALL ON FUNCTION public.unmatch_bank_group_atomic(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.unmatch_bank_group_atomic(TEXT, TEXT) TO authenticated, service_role;
