-- ============================================================================
-- Round 6 Money Audit: Cloud RLS Parity (CONTADOR+ on 5 tables + N:M RPC)
-- and Double-Entry / Non-Negative Validation in restore_company_backup_atomic.
-- ============================================================================

-- 1. RLS third_parties: require CONTADOR+ for writes
DROP POLICY IF EXISTS "rls_third_parties_member_insert" ON public.third_parties;
CREATE POLICY "rls_third_parties_member_insert"
  ON public.third_parties AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (public.has_company_role(company_id, 'CONTADOR'));

DROP POLICY IF EXISTS "rls_third_parties_member_update" ON public.third_parties;
CREATE POLICY "rls_third_parties_member_update"
  ON public.third_parties AS PERMISSIVE FOR UPDATE TO authenticated
  USING (public.has_company_role(company_id, 'CONTADOR'))
  WITH CHECK (public.has_company_role(company_id, 'CONTADOR'));

DROP POLICY IF EXISTS "rls_third_parties_member_delete" ON public.third_parties;
CREATE POLICY "rls_third_parties_member_delete"
  ON public.third_parties AS PERMISSIVE FOR DELETE TO authenticated
  USING (public.has_company_role(company_id, 'CONTADOR'));

-- 2. RLS cfdi_documents: require CONTADOR+ for writes
DROP POLICY IF EXISTS "rls_cfdi_documents_member_insert" ON public.cfdi_documents;
CREATE POLICY "rls_cfdi_documents_member_insert"
  ON public.cfdi_documents AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (public.has_company_role(company_id, 'CONTADOR'));

DROP POLICY IF EXISTS "rls_cfdi_documents_member_update" ON public.cfdi_documents;
CREATE POLICY "rls_cfdi_documents_member_update"
  ON public.cfdi_documents AS PERMISSIVE FOR UPDATE TO authenticated
  USING (public.has_company_role(company_id, 'CONTADOR'))
  WITH CHECK (public.has_company_role(company_id, 'CONTADOR'));

DROP POLICY IF EXISTS "rls_cfdi_documents_member_delete" ON public.cfdi_documents;
CREATE POLICY "rls_cfdi_documents_member_delete"
  ON public.cfdi_documents AS PERMISSIVE FOR DELETE TO authenticated
  USING (public.has_company_role(company_id, 'CONTADOR'));

-- 3. RLS poliza_templates & business_segments: require CONTADOR+ for writes
DROP POLICY IF EXISTS "rls_poliza_templates_member_write" ON public.poliza_templates;
CREATE POLICY "rls_poliza_templates_member_write"
  ON public.poliza_templates AS PERMISSIVE FOR ALL TO authenticated
  USING (public.has_company_role(company_id, 'CONTADOR'))
  WITH CHECK (public.has_company_role(company_id, 'CONTADOR'));

DROP POLICY IF EXISTS "rls_business_segments_member_write" ON public.business_segments;
CREATE POLICY "rls_business_segments_member_write"
  ON public.business_segments AS PERMISSIVE FOR ALL TO authenticated
  USING (public.has_company_role(company_id, 'CONTADOR'))
  WITH CHECK (public.has_company_role(company_id, 'CONTADOR'));

-- 4. RLS bank_statement_matches: require CONTADOR+ for writes
DROP POLICY IF EXISTS "rls_bank_statement_matches_member_write" ON public.bank_statement_matches;
CREATE POLICY "rls_bank_statement_matches_member_write"
  ON public.bank_statement_matches AS PERMISSIVE FOR ALL TO authenticated
  USING (public.has_company_role(company_id, 'CONTADOR'))
  WITH CHECK (public.has_company_role(company_id, 'CONTADOR'));

-- 5. RLS sat_download_requests: require CONTADOR+ for writes
DROP POLICY IF EXISTS "rls_sat_download_requests_member_insert" ON public.sat_download_requests;
CREATE POLICY "rls_sat_download_requests_member_insert"
  ON public.sat_download_requests AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (public.has_company_role(company_id, 'CONTADOR'));

DROP POLICY IF EXISTS "rls_sat_download_requests_member_update" ON public.sat_download_requests;
CREATE POLICY "rls_sat_download_requests_member_update"
  ON public.sat_download_requests AS PERMISSIVE FOR UPDATE TO authenticated
  USING (public.has_company_role(company_id, 'CONTADOR'))
  WITH CHECK (public.has_company_role(company_id, 'CONTADOR'));

DROP POLICY IF EXISTS "rls_sat_download_requests_member_delete" ON public.sat_download_requests;
CREATE POLICY "rls_sat_download_requests_member_delete"
  ON public.sat_download_requests AS PERMISSIVE FOR DELETE TO authenticated
  USING (public.has_company_role(company_id, 'CONTADOR'));

-- 6. Tighten apply_bank_nm_matches_atomic to CONTADOR+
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

-- 7. Validate double-entry balance and non-negative movements in restore_company_backup_atomic
DO $$
BEGIN
  IF to_regprocedure('public._restore_company_backup_atomic_impl(jsonb)') IS NULL THEN
    ALTER FUNCTION public.restore_company_backup_atomic(JSONB) RENAME TO _restore_company_backup_atomic_impl;
  END IF;
END $$;

REVOKE ALL ON FUNCTION public._restore_company_backup_atomic_impl(JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._restore_company_backup_atomic_impl(JSONB) TO service_role;

CREATE OR REPLACE FUNCTION public.restore_company_backup_atomic(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_pol JSONB;
  v_mov_count INTEGER;
  v_neg_count INTEGER;
  v_both_count INTEGER;
  v_cargos NUMERIC;
  v_abonos NUMERIC;
BEGIN
  IF pg_catalog.jsonb_typeof(p_payload -> 'polizas') = 'array'
     AND pg_catalog.jsonb_array_length(p_payload -> 'polizas') > 0 THEN
    FOR v_pol IN SELECT value FROM pg_catalog.jsonb_array_elements(p_payload -> 'polizas') LOOP
      SELECT
        count(*)::integer,
        count(*) FILTER (
          WHERE coalesce((m ->> 'cargo')::numeric, 0) < 0
             OR coalesce((m ->> 'abono')::numeric, 0) < 0
        )::integer,
        count(*) FILTER (
          WHERE coalesce((m ->> 'cargo')::numeric, 0) > 0
            AND coalesce((m ->> 'abono')::numeric, 0) > 0
        )::integer,
        coalesce(sum(round(coalesce((m ->> 'cargo')::numeric, 0), 2)), 0),
        coalesce(sum(round(coalesce((m ->> 'abono')::numeric, 0), 2)), 0)
      INTO v_mov_count, v_neg_count, v_both_count, v_cargos, v_abonos
      FROM pg_catalog.jsonb_array_elements(coalesce(v_pol -> 'movements', '[]'::jsonb)) AS m;

      IF v_neg_count > 0 THEN
        RAISE EXCEPTION 'INVALID_MOVEMENT_AMOUNT: La póliza % del respaldo contiene importes negativos.', coalesce(v_pol ->> 'id', '?');
      END IF;
      IF v_both_count > 0 THEN
        RAISE EXCEPTION 'INVALID_MOVEMENT_AMOUNT: La póliza % del respaldo tiene cargo y abono simultáneos.', coalesce(v_pol ->> 'id', '?');
      END IF;
      IF v_mov_count > 0 AND (v_mov_count < 2 OR v_cargos <= 0 OR v_cargos <> v_abonos) THEN
        RAISE EXCEPTION 'POLIZA_UNBALANCED: La póliza % del respaldo no cumple partida doble (movs=%, cargos=%, abonos=%).', coalesce(v_pol ->> 'id', '?'), v_mov_count, v_cargos, v_abonos;
      END IF;
    END LOOP;
  END IF;

  RETURN public._restore_company_backup_atomic_impl(p_payload);
END;
$$;

REVOKE ALL ON FUNCTION public.restore_company_backup_atomic(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.restore_company_backup_atomic(JSONB) TO authenticated, service_role;
