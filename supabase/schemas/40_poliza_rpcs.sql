-- ============================================================================
-- LIBREPAQ PRO — DECLARATIVE SCHEMA: 40_poliza_rpcs.sql
-- Definición canónica ÚNICA vigente de upsert_poliza_atomic() y RPCs/triggers
-- de pólizas, catálogo, conciliación bancaria N:M y unlink/sync de CFDIs.
-- ============================================================================

-- Source: 20261201000001_ronda18_security_integrity_and_rpcs.sql + 20261209000001_ronda32_security_definer_search_path.sql
CREATE OR REPLACE FUNCTION public.enforce_same_company_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_poliza_company TEXT;
  v_account_company TEXT;
  v_line_company TEXT;
  v_mov_company TEXT;
BEGIN
  IF TG_TABLE_NAME = 'poliza_movements' THEN
    SELECT p.company_id INTO v_poliza_company
    FROM public.polizas p
    WHERE p.id = NEW.poliza_id
    LIMIT 1;

    SELECT a.company_id INTO v_account_company
    FROM public.accounts a
    WHERE a.id = NEW.account_id
    LIMIT 1;

    IF v_poliza_company IS NULL OR v_account_company IS NULL OR v_account_company IS DISTINCT FROM v_poliza_company THEN
      RAISE EXCEPTION 'COMPANY_MISMATCH: La cuenta (%) y la póliza (%) deben pertenecer a la misma empresa.', NEW.account_id, NEW.poliza_id;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'bank_statement_lines' THEN
    SELECT a.company_id INTO v_account_company
    FROM public.accounts a
    WHERE a.id = NEW.account_id
    LIMIT 1;

    IF v_account_company IS NULL OR v_account_company IS DISTINCT FROM NEW.company_id THEN
      RAISE EXCEPTION 'COMPANY_MISMATCH: La cuenta bancaria (%) no pertenece a la empresa %.', NEW.account_id, NEW.company_id;
    END IF;

    IF NEW.matched_movement_id IS NOT NULL THEN
      SELECT p.company_id INTO v_mov_company
      FROM public.poliza_movements pm
      JOIN public.polizas p ON p.id = pm.poliza_id
      WHERE pm.id = NEW.matched_movement_id
      LIMIT 1;

      IF v_mov_company IS NULL OR v_mov_company IS DISTINCT FROM NEW.company_id THEN
        RAISE EXCEPTION 'COMPANY_MISMATCH: El movimiento conciliado (%) no pertenece a la empresa %.', NEW.matched_movement_id, NEW.company_id;
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'poliza_cfdis' THEN
    SELECT p.company_id INTO v_poliza_company
    FROM public.polizas p
    WHERE p.id = NEW.poliza_id
    LIMIT 1;

    IF v_poliza_company IS NULL OR v_poliza_company IS DISTINCT FROM NEW.company_id THEN
      RAISE EXCEPTION 'COMPANY_MISMATCH: La póliza (%) en poliza_cfdis no pertenece a la empresa %.', NEW.poliza_id, NEW.company_id;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'bank_statement_matches' THEN
    SELECT l.company_id INTO v_line_company
    FROM public.bank_statement_lines l
    WHERE l.id = NEW.bank_line_id
    LIMIT 1;

    IF v_line_company IS NULL OR v_line_company IS DISTINCT FROM NEW.company_id THEN
      RAISE EXCEPTION 'COMPANY_MISMATCH: La línea bancaria (%) no pertenece a la empresa %.', NEW.bank_line_id, NEW.company_id;
    END IF;

    SELECT p.company_id INTO v_poliza_company
    FROM public.polizas p
    WHERE p.id = NEW.poliza_id
    LIMIT 1;

    IF v_poliza_company IS NULL OR v_poliza_company IS DISTINCT FROM NEW.company_id THEN
      RAISE EXCEPTION 'COMPANY_MISMATCH: La póliza (%) no pertenece a la empresa %.', NEW.poliza_id, NEW.company_id;
    END IF;

    SELECT p.company_id INTO v_mov_company
    FROM public.poliza_movements pm
    JOIN public.polizas p ON p.id = pm.poliza_id
    WHERE pm.id = NEW.movement_id
    LIMIT 1;

    IF v_mov_company IS NULL OR v_mov_company IS DISTINCT FROM NEW.company_id THEN
      RAISE EXCEPTION 'COMPANY_MISMATCH: El movimiento (%) no pertenece a la empresa %.', NEW.movement_id, NEW.company_id;
    END IF;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_same_company_integrity() FROM PUBLIC, anon;

-- Source: 20261201000001_ronda18_security_integrity_and_rpcs.sql + 20261209000001_ronda32_security_definer_search_path.sql
CREATE OR REPLACE FUNCTION public.enforce_poliza_balanced()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_bypass TEXT := coalesce(
    nullif(current_setting('librepaq.bypass_poliza_balance', true), ''),
    nullif(current_setting('librepaq.bypass_period_lock', true), ''),
    nullif(current_setting('app.bypass_period_lock', true), ''),
    ''
  );
  v_pid TEXT;
  v_cnt BIGINT;
  v_cargos NUMERIC;
  v_abonos NUMERIC;
BEGIN
  IF v_bypass = 'true' THEN
    RETURN NULL;
  END IF;

  FOR v_pid IN
    SELECT DISTINCT pid
    FROM (
      SELECT CASE WHEN TG_OP IN ('INSERT', 'UPDATE') THEN NEW.poliza_id ELSE NULL END AS pid
      UNION ALL
      SELECT CASE WHEN TG_OP IN ('DELETE', 'UPDATE') THEN OLD.poliza_id ELSE NULL END AS pid
    ) s
    WHERE pid IS NOT NULL
  LOOP
    IF EXISTS (SELECT 1 FROM public.polizas p WHERE p.id = v_pid) THEN
      SELECT count(*), coalesce(sum(cargo), 0), coalesce(sum(abono), 0)
      INTO v_cnt, v_cargos, v_abonos
      FROM public.poliza_movements
      WHERE poliza_id = v_pid;

      IF v_cnt > 0 AND abs(v_cargos - v_abonos) >= 0.005 THEN
        RAISE EXCEPTION 'POLIZA_UNBALANCED: La póliza % está descuadrada (cargos=%, abonos=%).', v_pid, v_cargos, v_abonos;
      END IF;
    END IF;
  END LOOP;

  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_poliza_balanced() FROM PUBLIC, anon;

-- Source: 20261204000001_ronda24_integrity_and_rls_hardening.sql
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

-- Source: 20261226000001_pr7_review_parity_fixes.sql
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

-- Source: 20261213000001_hotfix_poliza_approval_and_nm_loop.sql
CREATE OR REPLACE FUNCTION public.delete_poliza_atomic(
  p_company_id TEXT,
  p_poliza_id TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role TEXT := coalesce((SELECT auth.role()), '');
  v_pol RECORD;
  v_comp_line_ids TEXT[] := ARRAY[]::text[];
  v_comp_mov_ids TEXT[] := ARRAY[]::text[];
  v_new_line_ids TEXT[];
  v_new_mov_ids TEXT[];
  v_lock_rec RECORD;
  v_linked_uuids TEXT[] := ARRAY[]::text[];
  v_u TEXT;
  v_repl_poliza TEXT;
  v_is_dep_poliza BOOLEAN := FALSE;
  v_dep_codes TEXT[] := ARRAY[]::text[];
  v_deleted_entries_cnt INTEGER := 0;
  v_updated_assets_cnt INTEGER := 0;
BEGIN
  IF p_company_id IS NULL OR trim(p_company_id) = '' THEN
    RAISE EXCEPTION 'INVALID_COMPANY_ID: El identificador de empresa es obligatorio.';
  END IF;
  IF p_poliza_id IS NULL OR trim(p_poliza_id) = '' THEN
    RAISE EXCEPTION 'INVALID_POLIZA_ID: El identificador de póliza es obligatorio.';
  END IF;

  IF v_role <> 'service_role' AND NOT public.has_company_role(p_company_id, 'AUXILIAR') THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Se requiere rol AUXILIAR o superior para eliminar pólizas.';
  END IF;

  SELECT p.id, p.company_id, p.ejercicio, p.periodo, p.concepto, p.origin, p.review_status
  INTO v_pol
  FROM public.polizas p
  WHERE p.id = p_poliza_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'POLIZA_NOT_FOUND: Póliza no encontrada.';
  END IF;

  IF v_pol.company_id IS DISTINCT FROM p_company_id THEN
    RAISE EXCEPTION 'COMPANY_MISMATCH: La póliza % pertenece a otra empresa.', p_poliza_id;
  END IF;

  IF coalesce(v_pol.review_status, 'APROBADA') = 'APROBADA'
     AND v_role <> 'service_role'
     AND NOT public.has_company_role(p_company_id, 'CONTADOR') THEN
    RAISE EXCEPTION 'POLIZA_APPROVED_LOCKED: Una póliza APROBADA no puede ser eliminada por un Auxiliar.';
  END IF;

  IF v_role <> 'service_role' AND public.is_period_locked(p_company_id, v_pol.ejercicio, v_pol.periodo) THEN
    RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT.', v_pol.periodo, v_pol.ejercicio;
  END IF;

  v_is_dep_poliza := (
    coalesce(v_pol.origin, '') = 'DEPRECIACION'
    OR lower(trim(coalesce(v_pol.concepto, ''))) LIKE 'depreciación contable mensual de activos fijos%'
    OR lower(trim(coalesce(v_pol.concepto, ''))) LIKE 'depreciacion contable mensual de activos fijos%'
    OR lower(trim(coalesce(v_pol.concepto, ''))) LIKE 'depreciación mensual activos fijos%'
    OR lower(trim(coalesce(v_pol.concepto, ''))) LIKE 'depreciacion mensual activos fijos%'
  );

  IF v_is_dep_poliza THEN
    SELECT coalesce(array_agg(DISTINCT substr(pm.referencia, 5)), ARRAY[]::text[])
    INTO v_dep_codes
    FROM public.poliza_movements pm
    WHERE pm.poliza_id = p_poliza_id
      AND pm.referencia LIKE 'DEP-%';
  END IF;

  SELECT coalesce(array_agg(DISTINCT m_id), ARRAY[]::text[])
  INTO v_comp_mov_ids
  FROM (
    SELECT pm.id AS m_id FROM public.poliza_movements pm WHERE pm.poliza_id = p_poliza_id
    UNION
    SELECT bsm.movement_id AS m_id FROM public.bank_statement_matches bsm
    WHERE bsm.company_id = p_company_id AND bsm.poliza_id = p_poliza_id AND bsm.movement_id IS NOT NULL
  ) seed_m;

  SELECT coalesce(array_agg(DISTINCT l_id), ARRAY[]::text[])
  INTO v_comp_line_ids
  FROM (
    SELECT bsl.id AS l_id FROM public.bank_statement_lines bsl
    WHERE bsl.company_id = p_company_id AND coalesce(array_length(v_comp_mov_ids, 1), 0) > 0 AND bsl.matched_movement_id = ANY(v_comp_mov_ids)
    UNION
    SELECT bsm.bank_line_id AS l_id FROM public.bank_statement_matches bsm
    WHERE bsm.company_id = p_company_id
      AND (bsm.poliza_id = p_poliza_id OR (coalesce(array_length(v_comp_mov_ids, 1), 0) > 0 AND bsm.movement_id = ANY(v_comp_mov_ids)))
  ) seed_l
  WHERE l_id IS NOT NULL;

  LOOP
    SELECT coalesce(array_agg(DISTINCT m_id), ARRAY[]::text[])
    INTO v_new_mov_ids
    FROM (
      SELECT bsl.matched_movement_id AS m_id FROM public.bank_statement_lines bsl
      WHERE bsl.company_id = p_company_id AND coalesce(array_length(v_comp_line_ids, 1), 0) > 0 AND bsl.id = ANY(v_comp_line_ids) AND bsl.matched_movement_id IS NOT NULL
      UNION
      SELECT bsm.movement_id AS m_id FROM public.bank_statement_matches bsm
      WHERE bsm.company_id = p_company_id AND coalesce(array_length(v_comp_line_ids, 1), 0) > 0 AND bsm.bank_line_id = ANY(v_comp_line_ids) AND bsm.movement_id IS NOT NULL
    ) sub_m
    WHERE NOT (m_id = ANY(v_comp_mov_ids));

    IF coalesce(array_length(v_new_mov_ids, 1), 0) > 0 THEN
      v_comp_mov_ids := v_comp_mov_ids || v_new_mov_ids;
    END IF;

    SELECT coalesce(array_agg(DISTINCT l_id), ARRAY[]::text[])
    INTO v_new_line_ids
    FROM (
      SELECT bsl.id AS l_id FROM public.bank_statement_lines bsl
      WHERE bsl.company_id = p_company_id AND coalesce(array_length(v_comp_mov_ids, 1), 0) > 0 AND bsl.matched_movement_id = ANY(v_comp_mov_ids)
      UNION
      SELECT bsm.bank_line_id AS l_id FROM public.bank_statement_matches bsm
      WHERE bsm.company_id = p_company_id AND coalesce(array_length(v_comp_mov_ids, 1), 0) > 0 AND bsm.movement_id = ANY(v_comp_mov_ids)
    ) sub_l
    WHERE l_id IS NOT NULL AND NOT (l_id = ANY(v_comp_line_ids));

    EXIT WHEN coalesce(array_length(v_new_mov_ids, 1), 0) = 0 AND coalesce(array_length(v_new_line_ids, 1), 0) = 0;

    IF coalesce(array_length(v_new_line_ids, 1), 0) > 0 THEN
      v_comp_line_ids := v_comp_line_ids || v_new_line_ids;
    END IF;
  END LOOP;

  IF coalesce(array_length(v_comp_line_ids, 1), 0) > 0 THEN
    FOR v_lock_rec IN
      SELECT bsl.id, bsl.ejercicio, bsl.periodo FROM public.bank_statement_lines bsl
      WHERE bsl.company_id = p_company_id AND bsl.id = ANY(v_comp_line_ids)
      ORDER BY bsl.id FOR UPDATE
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

  DELETE FROM public.bank_statement_matches bsm
  WHERE bsm.company_id = p_company_id
    AND (bsm.poliza_id = p_poliza_id OR (coalesce(array_length(v_comp_line_ids, 1), 0) > 0 AND bsm.bank_line_id = ANY(v_comp_line_ids)) OR (coalesce(array_length(v_comp_mov_ids, 1), 0) > 0 AND bsm.movement_id = ANY(v_comp_mov_ids)));

  IF coalesce(array_length(v_comp_line_ids, 1), 0) > 0 THEN
    UPDATE public.bank_statement_lines bsl SET matched_movement_id = NULL WHERE bsl.company_id = p_company_id AND bsl.id = ANY(v_comp_line_ids);
  END IF;
  IF coalesce(array_length(v_comp_mov_ids, 1), 0) > 0 THEN
    UPDATE public.bank_statement_lines bsl SET matched_movement_id = NULL WHERE bsl.company_id = p_company_id AND bsl.matched_movement_id = ANY(v_comp_mov_ids);
  END IF;

  SELECT coalesce(array_agg(DISTINCT upper(trim(d.uuid))) FILTER (WHERE nullif(trim(d.uuid), '') IS NOT NULL), ARRAY[]::text[])
  INTO v_linked_uuids FROM public.cfdi_documents d WHERE d.company_id = p_company_id AND d.poliza_id = p_poliza_id;

  DELETE FROM public.poliza_cfdis WHERE poliza_id = p_poliza_id;

  IF coalesce(array_length(v_linked_uuids, 1), 0) > 0 THEN
    FOREACH v_u IN ARRAY v_linked_uuids LOOP
      v_repl_poliza := NULL;
      SELECT pc.poliza_id INTO v_repl_poliza FROM public.poliza_cfdis pc WHERE pc.company_id = p_company_id AND upper(pc.cfdi_uuid) = v_u AND pc.poliza_id <> p_poliza_id LIMIT 1;
      IF v_repl_poliza IS NULL THEN
        SELECT p2.id INTO v_repl_poliza FROM public.polizas p2 WHERE p2.company_id = p_company_id AND upper(p2.cfdi_uuid) = v_u AND p2.id <> p_poliza_id LIMIT 1;
      END IF;
      UPDATE public.cfdi_documents SET poliza_id = v_repl_poliza WHERE company_id = p_company_id AND poliza_id = p_poliza_id AND upper(uuid) = v_u;
    END LOOP;
  END IF;

  IF to_regclass('public.fixed_assets') IS NOT NULL THEN
    UPDATE public.fixed_assets SET baja_poliza_id = NULL, estatus = 'ACTIVO', fecha_baja = NULL, precio_venta = NULL
    WHERE company_id = p_company_id AND baja_poliza_id = p_poliza_id;
  END IF;

  IF to_regclass('public.fixed_asset_depreciation_entries') IS NOT NULL THEN
    WITH deleted_entries AS (
      DELETE FROM public.fixed_asset_depreciation_entries WHERE company_id = p_company_id AND poliza_id = p_poliza_id RETURNING asset_id
    ),
    counts AS (SELECT asset_id, count(*)::integer AS cnt FROM deleted_entries GROUP BY asset_id),
    upd AS (
      UPDATE public.fixed_assets fa
      SET meses_depreciados_previos = greatest(0, coalesce(fa.meses_depreciados_previos, 0) - c.cnt),
          estatus = CASE WHEN fa.estatus = 'TOTALMENTE_DEPRECIADO' THEN 'ACTIVO' ELSE fa.estatus END
      FROM counts c WHERE fa.id = c.asset_id AND fa.company_id = p_company_id AND fa.estatus <> 'BAJA'
      RETURNING fa.id
    )
    SELECT coalesce((SELECT count(*)::integer FROM deleted_entries), 0), coalesce((SELECT count(*)::integer FROM upd), 0)
    INTO v_deleted_entries_cnt, v_updated_assets_cnt;
  END IF;

  IF v_deleted_entries_cnt = 0 AND v_is_dep_poliza AND coalesce(array_length(v_dep_codes, 1), 0) > 0 AND to_regclass('public.fixed_assets') IS NOT NULL THEN
    UPDATE public.fixed_assets fa
    SET meses_depreciados_previos = greatest(0, coalesce(fa.meses_depreciados_previos, 0) - 1),
        estatus = CASE WHEN fa.estatus = 'TOTALMENTE_DEPRECIADO' THEN 'ACTIVO' ELSE fa.estatus END
    WHERE fa.company_id = p_company_id AND fa.codigo = ANY(v_dep_codes) AND fa.estatus <> 'BAJA';
  END IF;

  IF to_regclass('public.inventory_periods') IS NOT NULL THEN
    UPDATE public.inventory_periods SET poliza_id = NULL WHERE company_id = p_company_id AND poliza_id = p_poliza_id;
  END IF;

  DELETE FROM public.polizas WHERE id = p_poliza_id AND company_id = p_company_id;
  RETURN pg_catalog.jsonb_build_object('deleted', true, 'id', p_poliza_id);
END;
$$;

REVOKE ALL ON FUNCTION public.delete_poliza_atomic(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_poliza_atomic(TEXT, TEXT) TO authenticated, service_role;

-- Source: 20261218000001_money_audit_r2_rbac_and_checks.sql
CREATE OR REPLACE FUNCTION public.transition_poliza_review_status_atomic(
  p_company_id TEXT,
  p_poliza_id TEXT,
  p_target_status TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role TEXT := coalesce((SELECT auth.role()), '');
  v_actor TEXT := coalesce(nullif(trim((SELECT auth.jwt()) ->> 'email'), ''), (SELECT auth.uid())::text, 'sistema');
  v_target TEXT := upper(trim(coalesce(p_target_status, '')));
  v_ej INTEGER;
  v_per INTEGER;
  v_cur TEXT;
  v_now TIMESTAMPTZ := pg_catalog.now();
BEGIN
  IF v_target NOT IN ('BORRADOR', 'REVISADA', 'APROBADA') THEN
    RAISE EXCEPTION 'INVALID_REVIEW_STATUS: Estatus de revisión inválido.';
  END IF;

  IF v_role <> 'service_role' AND NOT public.has_company_role(p_company_id, 'AUXILIAR') THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Se requiere rol AUXILIAR o superior.';
  END IF;

  SELECT p.ejercicio, p.periodo, coalesce(p.review_status, 'APROBADA')
  INTO v_ej, v_per, v_cur
  FROM public.polizas p
  WHERE p.id = p_poliza_id AND p.company_id = p_company_id
  FOR UPDATE;

  IF v_ej IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: Póliza no encontrada.';
  END IF;

  IF v_role <> 'service_role' AND public.is_period_locked(p_company_id, v_ej, v_per) THEN
    RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT.', v_per, v_ej;
  END IF;

  IF (v_target = 'APROBADA' OR v_cur = 'APROBADA' OR (v_target = 'BORRADOR' AND v_cur <> 'BORRADOR'))
     AND v_role <> 'service_role'
     AND NOT public.has_company_role(p_company_id, 'CONTADOR') THEN
    RAISE EXCEPTION 'UNAUTHORIZED_REVIEW: Se requiere rol CONTADOR o superior para aprobar, modificar o devolver pólizas aprobadas.';
  END IF;

  IF v_target = 'REVISADA' THEN
    UPDATE public.polizas SET review_status = 'REVISADA', reviewed_by = v_actor, reviewed_at = v_now
    WHERE id = p_poliza_id AND company_id = p_company_id;
  ELSIF v_target = 'APROBADA' THEN
    UPDATE public.polizas SET review_status = 'APROBADA', approved_by = v_actor, approved_at = v_now
    WHERE id = p_poliza_id AND company_id = p_company_id;
  ELSE
    UPDATE public.polizas SET review_status = 'BORRADOR', approved_by = NULL, approved_at = NULL
    WHERE id = p_poliza_id AND company_id = p_company_id;
  END IF;

  RETURN pg_catalog.jsonb_build_object('id', p_poliza_id, 'companyId', p_company_id, 'reviewStatus', v_target);
END;
$$;

REVOKE ALL ON FUNCTION public.transition_poliza_review_status_atomic(TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transition_poliza_review_status_atomic(TEXT, TEXT, TEXT) TO authenticated, service_role;

-- Source: 20261207000001_ronda29_hotfixes_rls_multimoneda.sql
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

  SELECT p.id, p.company_id, p.ejercicio, p.periodo, p.reversed_poliza_id, p.system_job_key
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
      IF NOT (
        v_rev_pol.reversed_poliza_id = v_pol_rec.id
        OR coalesce(v_rev_pol.system_job_key, '') LIKE ('REVERSE_PARTIAL:' || v_pol_rec.id || ':%')
      ) THEN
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
      AND upper(coalesce(status_sat, '')) = 'CANCELADO'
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

-- Source: 20261205000001_ronda27_critical_integrity_and_security.sql
CREATE OR REPLACE FUNCTION public.reclassify_account_movements_atomic(
  p_company_id TEXT,
  p_from_account_id TEXT,
  p_to_account_id TEXT,
  p_ejercicio INTEGER,
  p_period_from INTEGER DEFAULT 1,
  p_period_to INTEGER DEFAULT 13
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role TEXT := coalesce((SELECT auth.role()), '');
  v_from_acc RECORD;
  v_to_acc RECORD;
  v_p_from INTEGER;
  v_p_to INTEGER;
  v_matching_mov_ids TEXT[] := ARRAY[]::text[];
  v_poliza_ids TEXT[] := ARRAY[]::text[];
  v_periods INTEGER[] := ARRAY[]::integer[];
  v_per INTEGER;
  v_comp_mov_ids TEXT[] := ARRAY[]::text[];
  v_comp_line_ids TEXT[] := ARRAY[]::text[];
  v_new_mov_ids TEXT[];
  v_new_line_ids TEXT[];
  v_lock_rec RECORD;
BEGIN
  IF p_company_id IS NULL OR trim(p_company_id) = ''
     OR p_from_account_id IS NULL OR trim(p_from_account_id) = ''
     OR p_to_account_id IS NULL OR trim(p_to_account_id) = '' THEN
    RAISE EXCEPTION 'INVALID_RECLASSIFY_PAYLOAD: Debes seleccionar la empresa, cuenta origen y cuenta destino.';
  END IF;

  IF p_from_account_id = p_to_account_id THEN
    RAISE EXCEPTION 'SAME_ACCOUNT_RECLASSIFY: La cuenta origen y la cuenta destino deben ser distintas.';
  END IF;

  IF v_role <> 'service_role' AND NOT public.has_company_role(p_company_id, 'CONTADOR') THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Se requiere rol CONTADOR o superior para reclasificar movimientos.';
  END IF;

  SELECT a.id, a.code, a.name, a.is_affectable
  INTO v_from_acc
  FROM public.accounts a
  WHERE a.company_id = p_company_id AND a.id = p_from_account_id
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ACCOUNT_NOT_FOUND: La cuenta origen no existe en el catálogo de esta empresa.';
  END IF;

  SELECT a.id, a.code, a.name, a.is_affectable
  INTO v_to_acc
  FROM public.accounts a
  WHERE a.company_id = p_company_id AND a.id = p_to_account_id
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ACCOUNT_NOT_FOUND: La cuenta destino no existe en el catálogo de esta empresa.';
  END IF;

  IF v_from_acc.is_affectable IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'NON_AFFECTABLE_ACCOUNT: La cuenta origen % es acumuladora y no afectable.', v_from_acc.code;
  END IF;

  IF v_to_acc.is_affectable IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'NON_AFFECTABLE_ACCOUNT: La cuenta destino % es acumuladora y no afectable.', v_to_acc.code;
  END IF;

  v_p_from := greatest(1, least(13, coalesce(p_period_from, 1)));
  v_p_to := greatest(v_p_from, least(13, coalesce(p_period_to, 13)));

  FOR v_lock_rec IN
    SELECT pm.id AS mov_id, pm.poliza_id, p.periodo
    FROM public.poliza_movements pm
    JOIN public.polizas p ON p.id = pm.poliza_id
    WHERE p.company_id = p_company_id
      AND p.ejercicio = p_ejercicio
      AND p.periodo BETWEEN v_p_from AND v_p_to
      AND pm.account_id = p_from_account_id
    ORDER BY pm.id
    FOR UPDATE OF pm
  LOOP
    v_matching_mov_ids := array_append(v_matching_mov_ids, v_lock_rec.mov_id);
    IF NOT (v_lock_rec.poliza_id = ANY(v_poliza_ids)) THEN
      v_poliza_ids := array_append(v_poliza_ids, v_lock_rec.poliza_id);
    END IF;
    IF NOT (v_lock_rec.periodo = ANY(v_periods)) THEN
      v_periods := array_append(v_periods, v_lock_rec.periodo);
    END IF;
  END LOOP;

  IF coalesce(array_length(v_matching_mov_ids, 1), 0) = 0 THEN
    IF p_period_from IS NOT NULL AND p_period_to IS NOT NULL AND v_p_from = v_p_to
       AND v_role <> 'service_role' AND public.is_period_locked(p_company_id, p_ejercicio, v_p_from) THEN
      RAISE EXCEPTION 'PERIOD_LOCKED: El periodo contable %/% está CERRADO con candado fiscal.', v_p_from, p_ejercicio;
    END IF;
    RETURN jsonb_build_object('updatedMovementsCount', 0, 'affectedPolizasCount', 0);
  END IF;

  FOREACH v_per IN ARRAY v_periods LOOP
    IF v_role <> 'service_role' AND public.is_period_locked(p_company_id, p_ejercicio, v_per) THEN
      RAISE EXCEPTION 'PERIOD_LOCKED: El periodo contable %/% está CERRADO con candado fiscal.', v_per, p_ejercicio;
    END IF;
  END LOOP;

  v_comp_mov_ids := v_matching_mov_ids;

  SELECT coalesce(array_agg(DISTINCT l_id), ARRAY[]::text[])
  INTO v_comp_line_ids
  FROM (
    SELECT bsl.id AS l_id
    FROM public.bank_statement_lines bsl
    WHERE bsl.company_id = p_company_id
      AND bsl.matched_movement_id = ANY(v_comp_mov_ids)
    UNION
    SELECT bsm.bank_line_id AS l_id
    FROM public.bank_statement_matches bsm
    WHERE bsm.company_id = p_company_id
      AND bsm.movement_id = ANY(v_comp_mov_ids)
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
      SELECT p.id, p.ejercicio, p.periodo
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
      ORDER BY p.id
      FOR UPDATE
    LOOP
      IF v_role <> 'service_role' AND public.is_period_locked(p_company_id, v_lock_rec.ejercicio, v_lock_rec.periodo) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% de la póliza conciliada % está cerrado ante el SAT.', v_lock_rec.periodo, v_lock_rec.ejercicio, v_lock_rec.id;
      END IF;
    END LOOP;
  END IF;

  DELETE FROM public.bank_statement_matches bsm
  WHERE bsm.company_id = p_company_id
    AND (
      (coalesce(array_length(v_comp_line_ids, 1), 0) > 0 AND bsm.bank_line_id = ANY(v_comp_line_ids))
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

  UPDATE public.poliza_movements
  SET
    account_id = v_to_acc.id,
    account_code = v_to_acc.code,
    account_name = v_to_acc.name
  WHERE id = ANY(v_matching_mov_ids);

  RETURN jsonb_build_object(
    'updatedMovementsCount', coalesce(array_length(v_matching_mov_ids, 1), 0),
    'affectedPolizasCount', coalesce(array_length(v_poliza_ids, 1), 0)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.reclassify_account_movements_atomic(TEXT, TEXT, TEXT, INTEGER, INTEGER, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reclassify_account_movements_atomic(TEXT, TEXT, TEXT, INTEGER, INTEGER, INTEGER) TO authenticated, service_role;

-- Source: 20261206000001_ronda28_integrity_usd_and_assets.sql
CREATE OR REPLACE FUNCTION public.replace_company_catalog_atomic(
  p_company_id TEXT,
  p_accounts JSONB
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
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

  IF to_regclass('public.accounting_rules') IS NOT NULL THEN
    UPDATE public.accounting_rules r
    SET is_active = false,
        updated_at = now()
    WHERE r.company_id = p_company_id
      AND r.is_active IS TRUE
      AND (
        NOT EXISTS (
          SELECT 1
          FROM public.accounts a
          WHERE a.company_id = p_company_id
            AND a.code = r.operation_account_code
            AND a.is_affectable IS TRUE
        )
        OR (
          r.counter_account_code IS NOT NULL
          AND trim(r.counter_account_code) <> ''
          AND NOT EXISTS (
            SELECT 1
            FROM public.accounts a
            WHERE a.company_id = p_company_id
              AND a.code = r.counter_account_code
              AND a.is_affectable IS TRUE
          )
        )
      );
  END IF;

  RETURN v_inserted_count;
END;
$$;

REVOKE ALL ON FUNCTION public.replace_company_catalog_atomic(TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.replace_company_catalog_atomic(TEXT, JSONB) TO authenticated, service_role;

-- Source: 20261220000001_money_audit_r6_rls_and_restore.sql
CREATE OR REPLACE FUNCTION public.apply_bank_nm_matches_atomic(
  p_company_id TEXT,
  p_pairs JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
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

  IF v_role <> 'service_role' AND NOT public.has_company_role(p_company_id, 'CONTADOR') THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Se requiere rol CONTADOR o superior para conciliar movimientos bancarios N:M.';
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
      ) OR EXISTS (
        SELECT 1 FROM public.bank_statement_lines bsl
        WHERE bsl.company_id = p_company_id AND bsl.matched_movement_id = v_mov.id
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
        'bsm_' || substr(replace(pg_catalog.gen_random_uuid()::text, '-', ''), 1, 12),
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
        'bsm_' || substr(replace(pg_catalog.gen_random_uuid()::text, '-', ''), 1, 12),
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
        'bsm_' || substr(replace(pg_catalog.gen_random_uuid()::text, '-', ''), 1, 12),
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

-- Source: 20261202000001_ronda20_rpc_hardening.sql + 20261209000001_ronda32_security_definer_search_path.sql
CREATE OR REPLACE FUNCTION public.unmatch_bank_group_atomic(
  p_company_id TEXT,
  p_bank_line_id TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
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

-- Source: 20261207000001_ronda29_hotfixes_rls_multimoneda.sql
CREATE OR REPLACE FUNCTION public.delete_bank_statement_line_atomic(
  p_company_id TEXT,
  p_bank_line_id TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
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
BEGIN
  IF p_company_id IS NULL OR trim(p_company_id) = '' THEN
    RAISE EXCEPTION 'INVALID_COMPANY_ID: El identificador de empresa es obligatorio.';
  END IF;
  IF p_bank_line_id IS NULL OR trim(p_bank_line_id) = '' THEN
    RAISE EXCEPTION 'INVALID_BANK_LINE_ID: El identificador de línea bancaria es obligatorio.';
  END IF;

  IF v_role <> 'service_role' AND NOT public.has_company_role(p_company_id, 'AUXILIAR') THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Se requiere rol AUXILIAR o superior para eliminar movimientos bancarios.';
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
        AND coalesce(array_length(v_mov_ids, 1), 0) > 0
        AND bsl.matched_movement_id = ANY(v_mov_ids)
      UNION
      SELECT bsm.bank_line_id AS l_id
      FROM public.bank_statement_matches bsm
      WHERE bsm.company_id = p_company_id
        AND coalesce(array_length(v_mov_ids, 1), 0) > 0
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
      SELECT p.id, p.ejercicio, p.periodo
      FROM public.polizas p
      WHERE p.company_id = p_company_id
        AND p.id IN (
          SELECT pm.poliza_id FROM public.poliza_movements pm WHERE pm.id = ANY(v_mov_ids)
        )
      ORDER BY p.id
      FOR UPDATE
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

  DELETE FROM public.bank_statement_lines bsl
  WHERE bsl.company_id = p_company_id
    AND bsl.id = p_bank_line_id;

  RETURN jsonb_build_object(
    'deleted', true,
    'id', p_bank_line_id,
    'companyId', p_company_id,
    'accountId', v_account_id,
    'ejercicio', v_ejercicio,
    'periodo', v_periodo
  );
END;
$$;

REVOKE ALL ON FUNCTION public.delete_bank_statement_line_atomic(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_bank_statement_line_atomic(TEXT, TEXT) TO authenticated, service_role;

-- Source: 20261130000001_ronda16_security_period_locks_and_backup.sql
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

-- Source: 20261205000001_ronda27_critical_integrity_and_security.sql
CREATE OR REPLACE FUNCTION public.sync_cfdi_sat_external_status(
  p_company_id TEXT,
  p_cfdi_id TEXT,
  p_status_sat TEXT,
  p_validacion_efos TEXT,
  p_es_cancelable TEXT,
  p_estatus_cancelacion TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role TEXT := coalesce((SELECT auth.role()), '');
  v_updated_id TEXT;
BEGIN
  IF v_role <> 'service_role' THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Solo service_role puede ejecutar sync_cfdi_sat_external_status.';
  END IF;
  IF p_company_id IS NULL OR trim(p_company_id) = '' THEN
    RAISE EXCEPTION 'INVALID_COMPANY_ID: El identificador de empresa es obligatorio.';
  END IF;
  IF p_cfdi_id IS NULL OR trim(p_cfdi_id) = '' THEN
    RAISE EXCEPTION 'INVALID_CFDI_ID: El identificador del CFDI es obligatorio.';
  END IF;

  PERFORM pg_catalog.set_config('app.allow_sat_status_sync', 'on', true);

  UPDATE public.cfdi_documents
  SET
    status_sat = coalesce(nullif(upper(trim(coalesce(p_status_sat, ''))), ''), status_sat),
    validacion_efos = p_validacion_efos,
    es_cancelable = p_es_cancelable,
    estatus_cancelacion = p_estatus_cancelacion
  WHERE id = p_cfdi_id
    AND company_id = p_company_id
  RETURNING id INTO v_updated_id;

  PERFORM pg_catalog.set_config('app.allow_sat_status_sync', '', true);

  IF v_updated_id IS NULL THEN
    RAISE EXCEPTION 'CFDI_NOT_FOUND: No se encontró el CFDI % en la empresa %.', p_cfdi_id, p_company_id;
  END IF;

  RETURN jsonb_build_object('updated', true, 'id', v_updated_id);
END;
$$;

REVOKE ALL ON FUNCTION public.sync_cfdi_sat_external_status(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_cfdi_sat_external_status(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO service_role;

-- Triggers de integridad contable de pólizas
-- Source: 20261201000001_ronda18_security_integrity_and_rpcs.sql
CREATE TRIGGER trg_enforce_same_company_poliza_movements
  BEFORE INSERT OR UPDATE ON public.poliza_movements
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_company_integrity();

CREATE TRIGGER trg_enforce_same_company_bank_statement_lines
  BEFORE INSERT OR UPDATE ON public.bank_statement_lines
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_company_integrity();

CREATE TRIGGER trg_enforce_same_company_poliza_cfdis
  BEFORE INSERT OR UPDATE ON public.poliza_cfdis
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_company_integrity();

CREATE TRIGGER trg_enforce_same_company_bank_statement_matches
  BEFORE INSERT OR UPDATE ON public.bank_statement_matches
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_company_integrity();

CREATE CONSTRAINT TRIGGER trg_enforce_poliza_balanced
  AFTER INSERT OR UPDATE OR DELETE ON public.poliza_movements
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.enforce_poliza_balanced();

-- Source: 20261204000001_ronda24_integrity_and_rls_hardening.sql
CREATE TRIGGER trg_cleanup_poliza_inventory_periods
  BEFORE DELETE ON public.polizas
  FOR EACH ROW
  EXECUTE FUNCTION public.cleanup_poliza_inventory_periods();
