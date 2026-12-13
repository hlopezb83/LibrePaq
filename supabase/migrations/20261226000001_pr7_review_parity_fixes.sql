-- ============================================================================
-- LIBREPAQ PRO — Paridad Cloud PR #7:
-- 1) line_position en poliza_movements y upsert_poliza_atomic (Hallazgo #13)
-- 2) Migración de agrupador SAT legado 213.09 -> 213.07 en accounts existentes
-- ============================================================================

SET LOCAL app.bypass_period_lock = 'true';

ALTER TABLE public.poliza_movements
  ADD COLUMN IF NOT EXISTS line_position INTEGER;

-- Evita revalidar 6,000+ constraint triggers de partida doble en backfill que solo asigna line_position.
ALTER TABLE public.poliza_movements DISABLE TRIGGER trg_enforce_poliza_balanced;
ALTER TABLE public.poliza_movements DISABLE TRIGGER trg_enforce_poliza_movements_double_entry;
ALTER TABLE public.poliza_movements DISABLE TRIGGER trg_enforce_same_company_poliza_movements;

UPDATE public.poliza_movements
SET line_position = (pg_catalog.substring(id, '(?:_m|_)([0-9]{1,6})(?:_[a-z0-9]+)?$'))::integer
WHERE line_position IS NULL
  AND id ~ '(?:_m|_)([0-9]{1,6})(?:_[a-z0-9]+)?$';

ALTER TABLE public.poliza_movements ENABLE TRIGGER trg_enforce_same_company_poliza_movements;
ALTER TABLE public.poliza_movements ENABLE TRIGGER trg_enforce_poliza_movements_double_entry;
ALTER TABLE public.poliza_movements ENABLE TRIGGER trg_enforce_poliza_balanced;

UPDATE public.accounts
SET sat_group_code = '213.07'
WHERE sat_group_code = '213.09';

CREATE OR REPLACE FUNCTION public.upsert_poliza_atomic(
  p_company_id TEXT,
  p_poliza JSONB,
  p_movements JSONB,
  p_cfdi_uuids TEXT[] DEFAULT ARRAY[]::text[],
  p_cfdi_ids TEXT[] DEFAULT NULL,
  p_deductible_pct NUMERIC DEFAULT NULL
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
  v_review_status TEXT;
  v_existing_company TEXT;
  v_existing_tipo TEXT;
  v_existing_folio INTEGER;
  v_existing_ej INTEGER;
  v_existing_per INTEGER;
  v_existing_origin TEXT;
  v_existing_review_status TEXT;
  v_deductible_pct INTEGER;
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
  IF pg_catalog.jsonb_typeof(p_poliza) <> 'object' THEN
    RAISE EXCEPTION 'INVALID_POLIZA_PAYLOAD: p_poliza debe ser un objeto JSONB.';
  END IF;
  IF pg_catalog.jsonb_typeof(p_movements) <> 'array' OR pg_catalog.jsonb_array_length(p_movements) = 0 THEN
    RAISE EXCEPTION 'INVALID_MOVEMENTS_PAYLOAD: p_movements debe ser un arreglo JSONB no vacío.';
  END IF;

  v_poliza_id := coalesce(nullif(trim(coalesce(p_poliza ->> 'id', '')), ''), 'pol_' || substr(replace(pg_catalog.gen_random_uuid()::text, '-', ''), 1, 12));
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

  IF v_role <> 'service_role'
     AND (
       upper(coalesce(v_system_job_key, '')) LIKE 'DEPRECIATION:%'
       OR upper(coalesce(v_system_job_key, '')) LIKE 'TAX_PROVISION:%'
       OR upper(coalesce(v_system_job_key, '')) LIKE 'EXCHANGE_FLUCTUATION:%'
     )
     AND NOT public.has_company_role(p_company_id, 'CONTADOR') THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Se requiere rol CONTADOR o superior para pólizas fiscales o de depreciación.';
  END IF;

  IF v_role <> 'service_role' AND NOT public.has_company_role(p_company_id, 'CONTADOR') THEN
    v_review_status := CASE
      WHEN upper(trim(coalesce(p_poliza ->> 'reviewStatus', p_poliza ->> 'review_status', ''))) = 'REVISADA' THEN 'REVISADA'
      ELSE 'BORRADOR'
    END;
  ELSE
    v_review_status := upper(trim(coalesce(p_poliza ->> 'reviewStatus', p_poliza ->> 'review_status', '')));
    IF v_review_status NOT IN ('BORRADOR', 'REVISADA', 'APROBADA') THEN
      v_review_status := 'APROBADA';
    END IF;
  END IF;

  v_deductible_pct := CASE WHEN p_deductible_pct IS NOT NULL THEN least(100, greatest(0, round(p_deductible_pct)))::integer ELSE NULL END;

  SELECT p.company_id, p.tipo, p.folio, p.ejercicio, p.periodo, p.origin, p.review_status
  INTO v_existing_company, v_existing_tipo, v_existing_folio, v_existing_ej, v_existing_per, v_existing_origin, v_existing_review_status
  FROM public.polizas p WHERE p.id = v_poliza_id FOR UPDATE;

  IF v_role <> 'service_role'
     AND (upper(coalesce(v_origin, '')) = 'CIERRE_ANUAL' OR v_periodo = 13 OR upper(coalesce(v_existing_origin, '')) = 'CIERRE_ANUAL' OR v_existing_per = 13)
     AND NOT public.has_company_role(p_company_id, 'CONTADOR') THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Se requiere rol CONTADOR o superior para pólizas de cierre anual o periodo 13.';
  END IF;

  IF v_existing_company IS NOT NULL THEN
    IF v_existing_company IS DISTINCT FROM p_company_id THEN
      RAISE EXCEPTION 'COMPANY_MISMATCH: La póliza % pertenece a otra empresa.', v_poliza_id;
    END IF;
    IF coalesce(v_existing_review_status, 'APROBADA') = 'APROBADA'
       AND v_role <> 'service_role'
       AND NOT public.has_company_role(p_company_id, 'CONTADOR') THEN
      RAISE EXCEPTION 'POLIZA_APPROVED_LOCKED: Una póliza APROBADA no puede ser editada por un Auxiliar.';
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
    coalesce(sum(round(coalesce((m ->> 'cargo')::numeric, 0), 2)), 0),
    coalesce(sum(round(coalesce((m ->> 'abono')::numeric, 0), 2)), 0)
  INTO v_mov_count, v_cargos, v_abonos
  FROM pg_catalog.jsonb_array_elements(p_movements) AS m;

  IF v_mov_count < 2 OR v_cargos <= 0 OR v_cargos <> v_abonos THEN
    RAISE EXCEPTION 'POLIZA_UNBALANCED: Los movimientos no cumplen partida doble (movs=%, cargos=%, abonos=%).', v_mov_count, v_cargos, v_abonos;
  END IF;

  SELECT count(*)::integer INTO v_invalid_acc_count
  FROM pg_catalog.jsonb_array_elements(p_movements) AS m
  LEFT JOIN public.accounts a ON a.id = coalesce(m ->> 'accountId', m ->> 'account_id') AND a.company_id = p_company_id
  WHERE a.id IS NULL OR a.is_affectable IS DISTINCT FROM true;

  IF v_invalid_acc_count > 0 THEN
    RAISE EXCEPTION 'INVALID_ACCOUNT: % movimiento(s) referencian una cuenta inexistente, de otra empresa o no afectable.', v_invalid_acc_count;
  END IF;

  IF v_existing_company IS NOT NULL THEN
    SELECT coalesce(array_agg(DISTINCT m_id), ARRAY[]::text[]) INTO v_comp_mov_ids
    FROM (
      SELECT pm.id AS m_id FROM public.poliza_movements pm WHERE pm.poliza_id = v_poliza_id
      UNION
      SELECT bsm.movement_id AS m_id FROM public.bank_statement_matches bsm WHERE bsm.company_id = p_company_id AND bsm.poliza_id = v_poliza_id AND bsm.movement_id IS NOT NULL
    ) seed_m;

    SELECT coalesce(array_agg(DISTINCT l_id), ARRAY[]::text[]) INTO v_comp_line_ids
    FROM (
      SELECT bsl.id AS l_id FROM public.bank_statement_lines bsl WHERE bsl.company_id = p_company_id AND coalesce(array_length(v_comp_mov_ids, 1), 0) > 0 AND bsl.matched_movement_id = ANY(v_comp_mov_ids)
      UNION
      SELECT bsm.bank_line_id AS l_id FROM public.bank_statement_matches bsm WHERE bsm.company_id = p_company_id AND (bsm.poliza_id = v_poliza_id OR (coalesce(array_length(v_comp_mov_ids, 1), 0) > 0 AND bsm.movement_id = ANY(v_comp_mov_ids)))
    ) seed_l WHERE l_id IS NOT NULL;

    LOOP
      SELECT coalesce(array_agg(DISTINCT m_id), ARRAY[]::text[]) INTO v_new_mov_ids
      FROM (
        SELECT bsl.matched_movement_id AS m_id FROM public.bank_statement_lines bsl WHERE bsl.company_id = p_company_id AND coalesce(array_length(v_comp_line_ids, 1), 0) > 0 AND bsl.id = ANY(v_comp_line_ids) AND bsl.matched_movement_id IS NOT NULL
        UNION
        SELECT bsm.movement_id AS m_id FROM public.bank_statement_matches bsm WHERE bsm.company_id = p_company_id AND coalesce(array_length(v_comp_line_ids, 1), 0) > 0 AND bsm.bank_line_id = ANY(v_comp_line_ids) AND bsm.movement_id IS NOT NULL
      ) sub_m WHERE NOT (m_id = ANY(v_comp_mov_ids));

      IF coalesce(array_length(v_new_mov_ids, 1), 0) > 0 THEN
        v_comp_mov_ids := v_comp_mov_ids || v_new_mov_ids;
      END IF;

      SELECT coalesce(array_agg(DISTINCT l_id), ARRAY[]::text[]) INTO v_new_line_ids
      FROM (
        SELECT bsl.id AS l_id FROM public.bank_statement_lines bsl WHERE bsl.company_id = p_company_id AND coalesce(array_length(v_comp_mov_ids, 1), 0) > 0 AND bsl.matched_movement_id = ANY(v_comp_mov_ids)
        UNION
        SELECT bsm.bank_line_id AS l_id FROM public.bank_statement_matches bsm WHERE bsm.company_id = p_company_id AND coalesce(array_length(v_comp_mov_ids, 1), 0) > 0 AND bsm.movement_id = ANY(v_comp_mov_ids)
      ) sub_l WHERE l_id IS NOT NULL AND NOT (l_id = ANY(v_comp_line_ids));

      EXIT WHEN coalesce(array_length(v_new_mov_ids, 1), 0) = 0 AND coalesce(array_length(v_new_line_ids, 1), 0) = 0;

      IF coalesce(array_length(v_new_line_ids, 1), 0) > 0 THEN
        v_comp_line_ids := v_comp_line_ids || v_new_line_ids;
      END IF;
    END LOOP;

    IF coalesce(array_length(v_comp_line_ids, 1), 0) > 0 THEN
      FOR v_lock_rec IN
        SELECT bsl.id, bsl.ejercicio, bsl.periodo FROM public.bank_statement_lines bsl
        WHERE bsl.company_id = p_company_id AND bsl.id = ANY(v_comp_line_ids) ORDER BY bsl.id FOR UPDATE
      LOOP
        IF v_role <> 'service_role' AND public.is_period_locked(p_company_id, v_lock_rec.ejercicio, v_lock_rec.periodo) THEN
          RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% de la línea bancaria % está cerrado ante el SAT.', v_lock_rec.periodo, v_lock_rec.ejercicio, v_lock_rec.id;
        END IF;
      END LOOP;
    END IF;

    IF coalesce(array_length(v_comp_mov_ids, 1), 0) > 0 OR coalesce(array_length(v_comp_line_ids, 1), 0) > 0 THEN
      FOR v_lock_rec IN
        SELECT p.id, p.ejercicio, p.periodo FROM public.polizas p
        WHERE p.company_id = p_company_id
          AND (
            (coalesce(array_length(v_comp_mov_ids, 1), 0) > 0 AND p.id IN (SELECT pm.poliza_id FROM public.poliza_movements pm WHERE pm.id = ANY(v_comp_mov_ids)))
            OR (coalesce(array_length(v_comp_line_ids, 1), 0) > 0 AND p.id IN (SELECT bsm.poliza_id FROM public.bank_statement_matches bsm WHERE bsm.company_id = p_company_id AND bsm.bank_line_id = ANY(v_comp_line_ids)))
          )
        ORDER BY p.id FOR UPDATE
      LOOP
        IF v_role <> 'service_role' AND public.is_period_locked(p_company_id, v_lock_rec.ejercicio, v_lock_rec.periodo) THEN
          RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% de la póliza conciliada % está cerrado ante el SAT.', v_lock_rec.periodo, v_lock_rec.ejercicio, v_lock_rec.id;
        END IF;
      END LOOP;
    END IF;
  END IF;

  IF v_folio IS NULL AND v_existing_company IS NOT NULL AND v_existing_tipo = v_tipo AND v_existing_ej = v_ejercicio AND v_existing_per = v_periodo THEN
    v_folio := v_existing_folio;
  END IF;

  IF v_folio IS NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(p_company_id || ':' || v_tipo || ':' || v_ejercicio || ':' || v_periodo));
    SELECT coalesce(max(folio), 0) + 1 INTO v_folio FROM public.polizas WHERE company_id = p_company_id AND tipo = v_tipo AND ejercicio = v_ejercicio AND periodo = v_periodo;
  END IF;

  INSERT INTO public.polizas (
    id, company_id, tipo, folio, fecha, ejercicio, periodo,
    concepto, cfdi_uuid, origin, reversed_poliza_id, system_job_key, review_status, created_at
  )
  VALUES (
    v_poliza_id, p_company_id, v_tipo, v_folio, v_fecha, v_ejercicio, v_periodo,
    v_concepto, v_cfdi_uuid, v_origin, v_reversed_poliza_id, v_system_job_key, v_review_status,
    coalesce(nullif(trim(coalesce(p_poliza ->> 'createdAt', p_poliza ->> 'created_at', '')), '')::timestamptz, pg_catalog.now())
  )
  ON CONFLICT (id) DO UPDATE SET
    tipo = EXCLUDED.tipo, folio = EXCLUDED.folio, fecha = EXCLUDED.fecha, ejercicio = EXCLUDED.ejercicio,
    periodo = EXCLUDED.periodo, concepto = EXCLUDED.concepto, cfdi_uuid = EXCLUDED.cfdi_uuid,
    origin = CASE WHEN p_poliza ? 'origin' THEN EXCLUDED.origin ELSE polizas.origin END,
    reversed_poliza_id = CASE WHEN p_poliza ? 'reversedPolizaId' OR p_poliza ? 'reversed_poliza_id' THEN EXCLUDED.reversed_poliza_id ELSE polizas.reversed_poliza_id END,
    system_job_key = CASE WHEN p_poliza ? 'systemJobKey' OR p_poliza ? 'system_job_key' THEN EXCLUDED.system_job_key ELSE polizas.system_job_key END;

  IF v_existing_company IS NOT NULL THEN
    DELETE FROM public.bank_statement_matches bsm
    WHERE bsm.company_id = p_company_id
      AND (bsm.poliza_id = v_poliza_id OR (coalesce(array_length(v_comp_line_ids, 1), 0) > 0 AND bsm.bank_line_id = ANY(v_comp_line_ids)) OR (coalesce(array_length(v_comp_mov_ids, 1), 0) > 0 AND bsm.movement_id = ANY(v_comp_mov_ids)));
    IF coalesce(array_length(v_comp_line_ids, 1), 0) > 0 THEN
      UPDATE public.bank_statement_lines bsl SET matched_movement_id = NULL WHERE bsl.company_id = p_company_id AND bsl.id = ANY(v_comp_line_ids);
    END IF;
    IF coalesce(array_length(v_comp_mov_ids, 1), 0) > 0 THEN
      UPDATE public.bank_statement_lines bsl SET matched_movement_id = NULL WHERE bsl.company_id = p_company_id AND bsl.matched_movement_id = ANY(v_comp_mov_ids);
    END IF;
  END IF;

  DELETE FROM public.poliza_movements WHERE poliza_id = v_poliza_id;

  INSERT INTO public.poliza_movements (
    id, poliza_id, account_id, account_code, account_name,
    referencia, concepto, cargo, abono, cfdi_uuid,
    payment_method_sat, bank_code_ori, account_ori, bank_code_dest,
    account_dest, beneficiary_name, beneficiary_rfc, cheque_num, business_segment_id,
    cargo_me, abono_me, tipo_cambio, line_position
  )
  SELECT
    coalesce(nullif(trim(coalesce(t.m ->> 'id', '')), ''), 'mov_' || substr(replace(pg_catalog.gen_random_uuid()::text, '-', ''), 1, 12)),
    v_poliza_id, coalesce(t.m ->> 'accountId', t.m ->> 'account_id'),
    coalesce(nullif(t.m ->> 'accountCode', ''), nullif(t.m ->> 'account_code', ''), a.code, ''),
    coalesce(nullif(t.m ->> 'accountName', ''), nullif(t.m ->> 'account_name', ''), a.name, ''),
    coalesce(t.m ->> 'referencia', ''), coalesce(nullif(t.m ->> 'concepto', ''), v_concepto),
    round(coalesce((t.m ->> 'cargo')::numeric, 0), 2), round(coalesce((t.m ->> 'abono')::numeric, 0), 2),
    nullif(upper(trim(coalesce(t.m ->> 'cfdiUuid', t.m ->> 'cfdi_uuid', ''))), ''),
    nullif(trim(coalesce(t.m ->> 'paymentMethodSat', t.m ->> 'payment_method_sat', '')), ''),
    nullif(trim(coalesce(t.m ->> 'bankCodeOri', t.m ->> 'bank_code_ori', '')), ''),
    nullif(trim(coalesce(t.m ->> 'accountOri', t.m ->> 'account_ori', '')), ''),
    nullif(trim(coalesce(t.m ->> 'bankCodeDest', t.m ->> 'bank_code_dest', '')), ''),
    nullif(trim(coalesce(t.m ->> 'accountDest', t.m ->> 'account_dest', '')), ''),
    nullif(trim(coalesce(t.m ->> 'beneficiaryName', t.m ->> 'beneficiary_name', '')), ''),
    nullif(trim(coalesce(t.m ->> 'beneficiaryRfc', t.m ->> 'beneficiary_rfc', '')), ''),
    nullif(trim(coalesce(t.m ->> 'chequeNum', t.m ->> 'cheque_num', '')), ''),
    nullif(trim(coalesce(t.m ->> 'businessSegmentId', t.m ->> 'business_segment_id', '')), ''),
    nullif(trim(coalesce(t.m ->> 'cargoMe', t.m ->> 'cargo_me', '')), '')::numeric,
    nullif(trim(coalesce(t.m ->> 'abonoMe', t.m ->> 'abono_me', '')), '')::numeric,
    nullif(trim(coalesce(t.m ->> 'tipoCambio', t.m ->> 'tipo_cambio', '')), '')::numeric,
    coalesce(nullif(trim(coalesce(t.m ->> 'linePosition', t.m ->> 'line_position', '')), '')::integer, t.ord::integer)
  FROM pg_catalog.jsonb_array_elements(p_movements) WITH ORDINALITY AS t(m, ord)
  LEFT JOIN public.accounts a ON a.id = coalesce(t.m ->> 'accountId', t.m ->> 'account_id') AND a.company_id = p_company_id;

  IF p_cfdi_ids IS NOT NULL AND coalesce(array_length(p_cfdi_ids, 1), 0) > 0 THEN
    WITH clean_ids AS (SELECT DISTINCT trim(x) AS id FROM unnest(p_cfdi_ids) AS x WHERE nullif(trim(x), '') IS NOT NULL),
    claimed AS (
      UPDATE public.cfdi_documents d
      SET poliza_id = v_poliza_id,
          deductible_pct = CASE WHEN v_deductible_pct IS NOT NULL AND d.tipo_comprobante <> 'P' THEN v_deductible_pct ELSE d.deductible_pct END
      FROM clean_ids c WHERE d.id = c.id AND d.company_id = p_company_id AND (d.poliza_id IS NULL OR d.poliza_id = v_poliza_id)
      RETURNING d.id, upper(trim(d.uuid)) AS uuid
    )
    SELECT count(*)::integer, coalesce(array_agg(DISTINCT uuid) FILTER (WHERE uuid IS NOT NULL AND uuid <> ''), ARRAY[]::text[])
    INTO v_claimed_count, v_claimed_uuids FROM claimed;

    SELECT count(DISTINCT trim(x))::integer INTO v_expected_cfdi_count FROM unnest(p_cfdi_ids) AS x WHERE nullif(trim(x), '') IS NOT NULL;
    IF v_claimed_count <> v_expected_cfdi_count THEN
      RAISE EXCEPTION 'CFDI_ALREADY_LINKED: Uno o más CFDIs ya fueron contabilizados concurrentemente o no existen.';
    END IF;
  END IF;

  SELECT coalesce(array_agg(DISTINCT u), ARRAY[]::text[]) INTO v_all_uuids
  FROM (
    SELECT upper(trim(x)) AS u FROM unnest(coalesce(p_cfdi_uuids, ARRAY[]::text[])) AS x WHERE nullif(trim(x), '') IS NOT NULL
    UNION SELECT upper(trim(x)) AS u FROM unnest(coalesce(v_claimed_uuids, ARRAY[]::text[])) AS x WHERE nullif(trim(x), '') IS NOT NULL
    UNION SELECT v_cfdi_uuid AS u WHERE v_cfdi_uuid IS NOT NULL
    UNION SELECT upper(trim(coalesce(m ->> 'cfdiUuid', m ->> 'cfdi_uuid', ''))) AS u FROM pg_catalog.jsonb_array_elements(p_movements) AS m WHERE nullif(trim(coalesce(m ->> 'cfdiUuid', m ->> 'cfdi_uuid', '')), '') IS NOT NULL
  ) s;

  SELECT coalesce(array_agg(pc.cfdi_uuid), ARRAY[]::text[]) INTO v_removed_uuids
  FROM public.poliza_cfdis pc WHERE pc.poliza_id = v_poliza_id AND NOT (upper(pc.cfdi_uuid) = ANY(v_all_uuids));

  DELETE FROM public.poliza_cfdis WHERE poliza_id = v_poliza_id AND NOT (upper(cfdi_uuid) = ANY(v_all_uuids));

  IF coalesce(array_length(v_all_uuids, 1), 0) > 0 THEN
    INSERT INTO public.poliza_cfdis (id, company_id, poliza_id, cfdi_uuid)
    SELECT 'pc_' || substr(md5(v_poliza_id || ':' || u), 1, 20), p_company_id, v_poliza_id, u
    FROM unnest(v_all_uuids) AS u ON CONFLICT (poliza_id, cfdi_uuid) DO NOTHING;

    UPDATE public.cfdi_documents
    SET poliza_id = v_poliza_id,
        deductible_pct = CASE WHEN v_deductible_pct IS NOT NULL AND tipo_comprobante <> 'P' THEN v_deductible_pct ELSE deductible_pct END
    WHERE company_id = p_company_id AND upper(uuid) = ANY(v_all_uuids) AND (poliza_id IS NULL OR poliza_id = v_poliza_id);
  END IF;

  IF coalesce(array_length(v_removed_uuids, 1), 0) > 0 THEN
    FOREACH v_u IN ARRAY v_removed_uuids LOOP
      SELECT pc.poliza_id INTO v_repl_poliza FROM public.poliza_cfdis pc WHERE pc.company_id = p_company_id AND upper(pc.cfdi_uuid) = upper(v_u) LIMIT 1;
      UPDATE public.cfdi_documents SET poliza_id = v_repl_poliza WHERE company_id = p_company_id AND upper(uuid) = upper(v_u) AND poliza_id = v_poliza_id;
    END LOOP;
  END IF;

  RETURN pg_catalog.jsonb_build_object('id', v_poliza_id, 'companyId', p_company_id, 'folio', v_folio, 'movementCount', v_mov_count, 'reviewStatus', v_review_status);
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_poliza_atomic(TEXT, JSONB, JSONB, TEXT[], TEXT[], NUMERIC) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_poliza_atomic(TEXT, JSONB, JSONB, TEXT[], TEXT[], NUMERIC) TO authenticated, service_role;
