-- ============================================================================
-- LIBREPAQ PRO — RONDA 29 / OLA 1: HOTFIXES SQL, RLS Y MULTIMONEDA REAL
-- Fecha: 2026-12-07
-- Contenido:
--   1. [CR-01] despacho_deliverable_branding.chk_despacho_branding_scope_key
--              (permite comp_<company_id>_<YYYY>_P<1..13>) + restore_company_backup_atomic
--   2. [CR-04] poliza_movements (cargo_me, abono_me, tipo_cambio) + upsert_poliza_atomic
--   3. [AL-02] fixed_asset_depreciation_entries FK -> companies, REVOKE anon,
--              RLS INSERT/UPDATE estricto + enforce_period_lock(accounts.currency & movs)
--   4. [AL-14] rls_sat_download_requests_member_select -> AUXILIAR
--   5. [CR-03] enforce_period_lock + unlink_reversed_cancelled_cfdis_atomic (REVERSE_PARTIAL)
--   6. [CR-02] delete_poliza_atomic fallback legacy para depreciación sin entries
--   7. [AL-13] delete_bank_statement_line_atomic(p_company_id, p_bank_line_id)
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. [CR-01] CHECK scope_key en despacho_deliverable_branding (notas por periodo)
-- ----------------------------------------------------------------------------

DO $$
BEGIN
  IF to_regclass('public.despacho_deliverable_branding') IS NOT NULL THEN
    ALTER TABLE public.despacho_deliverable_branding
      DROP CONSTRAINT IF EXISTS chk_despacho_branding_scope_key;

    DELETE FROM public.despacho_deliverable_branding b
    WHERE NOT (
      (
        b.company_id IS NOT NULL
        AND (
          b.scope_key = 'comp_' || b.company_id
          OR b.scope_key ~ ('^comp_' || regexp_replace(b.company_id, '([^a-zA-Z0-9_-])', '\\\1', 'g') || '_[0-9]{4}_P(0?[1-9]|1[0-3])$')
        )
      )
      OR (
        b.company_id IS NULL
        AND b.organization_id IS NOT NULL
        AND b.scope_key = 'org_' || b.organization_id
      )
    );

    ALTER TABLE public.despacho_deliverable_branding
      ADD CONSTRAINT chk_despacho_branding_scope_key CHECK (
        (
          company_id IS NOT NULL
          AND (
            scope_key = 'comp_' || company_id
            OR scope_key ~ ('^comp_' || regexp_replace(company_id, '([^a-zA-Z0-9_-])', '\\\1', 'g') || '_[0-9]{4}_P(0?[1-9]|1[0-3])$')
          )
        )
        OR (
          company_id IS NULL
          AND organization_id IS NOT NULL
          AND scope_key = 'org_' || organization_id
        )
      );
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 2. [CR-04] Columnas de moneda extranjera en public.poliza_movements
-- ----------------------------------------------------------------------------

ALTER TABLE IF EXISTS public.poliza_movements
  ADD COLUMN IF NOT EXISTS cargo_me numeric(18,2),
  ADD COLUMN IF NOT EXISTS abono_me numeric(18,2),
  ADD COLUMN IF NOT EXISTS tipo_cambio numeric(12,6);

-- ----------------------------------------------------------------------------
-- 3. [AL-02] FK, REVOKE anon y RLS estricto en fixed_asset_depreciation_entries
-- ----------------------------------------------------------------------------

DO $$
BEGIN
  IF to_regclass('public.fixed_asset_depreciation_entries') IS NOT NULL THEN
    IF to_regclass('public.companies') IS NOT NULL
       AND NOT EXISTS (
         SELECT 1
         FROM pg_constraint c
         WHERE c.conrelid = 'public.fixed_asset_depreciation_entries'::regclass
           AND c.contype = 'f'
           AND c.confrelid = 'public.companies'::regclass
       ) THEN
      ALTER TABLE public.fixed_asset_depreciation_entries
        ADD CONSTRAINT fk_fixed_asset_depreciation_entries_company
        FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;
    END IF;

    REVOKE ALL ON TABLE public.fixed_asset_depreciation_entries FROM anon;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.fixed_asset_depreciation_entries TO authenticated;
    GRANT ALL ON TABLE public.fixed_asset_depreciation_entries TO service_role;

    DROP POLICY IF EXISTS "rls_fixed_asset_depreciation_entries_member_insert" ON public.fixed_asset_depreciation_entries;
    CREATE POLICY "rls_fixed_asset_depreciation_entries_member_insert"
      ON public.fixed_asset_depreciation_entries AS PERMISSIVE FOR INSERT TO authenticated
      WITH CHECK (
        public.has_company_role(company_id, 'AUXILIAR')
        AND EXISTS (
          SELECT 1
          FROM public.fixed_assets fa
          WHERE fa.id = fixed_asset_depreciation_entries.asset_id
            AND fa.company_id = fixed_asset_depreciation_entries.company_id
        )
        AND (
          fixed_asset_depreciation_entries.poliza_id IS NULL
          OR EXISTS (
            SELECT 1
            FROM public.polizas p
            WHERE p.id = fixed_asset_depreciation_entries.poliza_id
              AND p.company_id = fixed_asset_depreciation_entries.company_id
          )
        )
      );

    DROP POLICY IF EXISTS "rls_fixed_asset_depreciation_entries_member_update" ON public.fixed_asset_depreciation_entries;
    CREATE POLICY "rls_fixed_asset_depreciation_entries_member_update"
      ON public.fixed_asset_depreciation_entries AS PERMISSIVE FOR UPDATE TO authenticated
      USING (public.has_company_role(company_id, 'AUXILIAR'))
      WITH CHECK (
        public.has_company_role(company_id, 'AUXILIAR')
        AND EXISTS (
          SELECT 1
          FROM public.fixed_assets fa
          WHERE fa.id = fixed_asset_depreciation_entries.asset_id
            AND fa.company_id = fixed_asset_depreciation_entries.company_id
        )
        AND (
          fixed_asset_depreciation_entries.poliza_id IS NULL
          OR EXISTS (
            SELECT 1
            FROM public.polizas p
            WHERE p.id = fixed_asset_depreciation_entries.poliza_id
              AND p.company_id = fixed_asset_depreciation_entries.company_id
          )
        )
      );
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 4. [AL-14] RLS SELECT en sat_download_requests restringido a AUXILIAR+
-- ----------------------------------------------------------------------------

DO $$
BEGIN
  IF to_regclass('public.sat_download_requests') IS NOT NULL THEN
    DROP POLICY IF EXISTS "rls_sat_download_requests_member_select" ON public.sat_download_requests;
    CREATE POLICY "rls_sat_download_requests_member_select"
      ON public.sat_download_requests AS PERMISSIVE FOR SELECT TO authenticated
      USING (public.has_company_role(company_id, 'AUXILIAR'));
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 5. [CR-01] restore_company_backup_atomic: respalda/restaura notas por periodo
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.restore_company_backup_atomic(p_payload JSONB)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid TEXT := (SELECT auth.uid())::text;
  v_email TEXT := lower(coalesce((SELECT auth.jwt()) ->> 'email', ''));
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
    IF v_role <> 'service_role' AND NOT public.is_platform_superadmin() THEN
      IF EXISTS (
        SELECT 1
        FROM public.workspace_members wm
        WHERE wm.status = 'ACTIVO'
          AND (
            wm.user_id = v_uid
            OR (wm.user_id IS NULL AND v_email <> '' AND lower(wm.email) = v_email)
          )
      ) AND NOT EXISTS (
        SELECT 1
        FROM public.workspace_members wm
        WHERE wm.status = 'ACTIVO'
          AND wm.role <> 'CLIENTE_LECTURA'
          AND (
            wm.user_id = v_uid
            OR (wm.user_id IS NULL AND v_email <> '' AND lower(wm.email) = v_email)
          )
      ) THEN
        RAISE EXCEPTION 'UNAUTHORIZED: Los usuarios con membresía exclusiva CLIENTE_LECTURA no pueden crear o restaurar empresas.';
      END IF;
    END IF;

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
        RAISE EXCEPTION 'BACKUP_ID_CONFLICT: El respaldo contiene identificadores (%) que pertenecen a otra empresa. Restauración abortada.', v_chk.tbl;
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
      RAISE EXCEPTION 'BACKUP_ID_CONFLICT: El respaldo contiene movimientos (poliza_movements) que pertenecen a otra empresa. Restauración abortada.';
    END IF;
  END IF;

  PERFORM set_config('librepaq.bypass_period_lock', 'true', true);
  PERFORM set_config('app.bypass_period_lock', 'true', true);
  IF v_exists OR v_role = 'service_role' OR public.is_platform_superadmin() THEN
    PERFORM set_config('librepaq.bypass_quotas', 'true', true);
  END IF;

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
  IF to_regclass('public.fixed_asset_depreciation_entries') IS NOT NULL THEN
    DELETE FROM public.fixed_asset_depreciation_entries WHERE company_id = v_company_id;
  END IF;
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
      concepto, cfdi_uuid, origin, reversed_poliza_id, system_job_key, created_at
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
      nullif(trim(coalesce(p ->> 'reversedPolizaId', p ->> 'reversed_poliza_id', '')), ''),
      nullif(trim(coalesce(p ->> 'systemJobKey', p ->> 'system_job_key', '')), ''),
      coalesce(nullif(p ->> 'createdAt', '')::timestamptz, now())
    FROM jsonb_array_elements(p_payload -> 'polizas') AS p;

    INSERT INTO public.poliza_movements (
      id, poliza_id, account_id, account_code, account_name,
      referencia, concepto, cargo, abono, cfdi_uuid,
      payment_method_sat, bank_code_ori, account_ori, bank_code_dest,
      account_dest, beneficiary_name, beneficiary_rfc, cheque_num, business_segment_id,
      cargo_me, abono_me, tipo_cambio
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
      nullif(m ->> 'businessSegmentId', ''),
      nullif(trim(coalesce(m ->> 'cargoMe', m ->> 'cargo_me', '')), '')::numeric,
      nullif(trim(coalesce(m ->> 'abonoMe', m ->> 'abono_me', '')), '')::numeric,
      nullif(trim(coalesce(m ->> 'tipoCambio', m ->> 'tipo_cambio', '')), '')::numeric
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
  IF jsonb_typeof(v_branding) = 'object' THEN
    v_branding := jsonb_build_array(v_branding);
  END IF;
  IF jsonb_typeof(v_branding) = 'array' AND jsonb_array_length(v_branding) > 0 THEN
    INSERT INTO public.despacho_deliverable_branding (
      id, scope_key, company_id, organization_id,
      firm_name, auditor_name, auditor_cedula, preparer_name,
      issuance_city, logo_data_url, notes_text,
      legal_rep_name, legal_rep_title, updated_at
    )
    SELECT
      CASE
        WHEN s.b_scope = ('comp_' || v_company_id) THEN 'brand_' || v_company_id
        ELSE coalesce(nullif(trim(coalesce(b ->> 'id', '')), ''), 'brand_' || substr(s.b_scope, 6))
      END,
      s.b_scope,
      v_company_id,
      CASE WHEN s.b_scope = ('comp_' || v_company_id) THEN v_org_id ELSE NULL END,
      coalesce(b ->> 'firmName', b ->> 'firm_name', ''),
      coalesce(b ->> 'auditorName', b ->> 'auditor_name', ''),
      coalesce(b ->> 'auditorCedula', b ->> 'auditor_cedula', ''),
      coalesce(nullif(coalesce(b ->> 'preparerName', b ->> 'preparer_name'), ''), 'Auxiliar Contable'),
      coalesce(nullif(coalesce(b ->> 'issuanceCity', b ->> 'issuance_city'), ''), 'Ciudad de México'),
      nullif(coalesce(b ->> 'logoDataUrl', b ->> 'logo_data_url'), ''),
      coalesce(b ->> 'accountantNotes', b ->> 'notesText', b ->> 'notes_text', ''),
      coalesce(b ->> 'legalRepName', b ->> 'legal_rep_name', ''),
      coalesce(nullif(coalesce(b ->> 'legalRepTitle', b ->> 'legal_rep_title'), ''), 'Representante Legal'),
      coalesce(nullif(trim(coalesce(b ->> 'updatedAt', b ->> 'updated_at', '')), '')::timestamptz, now())
    FROM jsonb_array_elements(v_branding) AS b
    CROSS JOIN LATERAL (
      SELECT coalesce(nullif(trim(coalesce(b ->> 'scopeKey', b ->> 'scope_key', '')), ''), 'comp_' || v_company_id) AS b_scope
    ) AS s
    WHERE jsonb_typeof(b) = 'object'
      AND (
        s.b_scope = ('comp_' || v_company_id)
        OR s.b_scope ~ ('^comp_' || regexp_replace(v_company_id, '([^a-zA-Z0-9_-])', '\\\1', 'g') || '_[0-9]{4}_P(0?[1-9]|1[0-3])$')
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
-- 6. [CR-03 & AL-02] enforce_period_lock() (REVERSE_PARTIAL + accounts.currency/movs)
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
              AND (
                rp.reversed_poliza_id = OLD.poliza_id
                OR rp.system_job_key LIKE ('REVERSE_PARTIAL:' || OLD.poliza_id || ':%')
              )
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
       AND current_setting('app.allow_sat_status_sync', true) = 'on'
       AND (to_jsonb(OLD) - ARRAY['status_sat', 'validacion_efos', 'es_cancelable', 'estatus_cancelacion'])
           IS NOT DISTINCT FROM
           (to_jsonb(NEW) - ARRAY['status_sat', 'validacion_efos', 'es_cancelable', 'estatus_cancelacion']) THEN
      RETURN NEW;
    END IF;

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
                AND (
                  rp.reversed_poliza_id = OLD.poliza_id
                  OR rp.system_job_key LIKE ('REVERSE_PARTIAL:' || OLD.poliza_id || ':%')
                )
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
       AND TG_OP IN ('UPDATE', 'DELETE')
       AND OLD.matched_movement_id IS NOT NULL THEN
      IF TG_OP = 'DELETE' THEN
        v_company_id := NULL;
        SELECT p.company_id, p.ejercicio, p.periodo
        INTO v_company_id, v_ejercicio, v_periodo
        FROM public.poliza_movements pm
        JOIN public.polizas p ON p.id = pm.poliza_id
        WHERE pm.id = OLD.matched_movement_id
        LIMIT 1;
        IF v_company_id IS NOT NULL AND public.is_period_locked(v_company_id, v_ejercicio, v_periodo) THEN
          RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% de la póliza del movimiento conciliado está cerrado ante el SAT.', v_periodo, v_ejercicio;
        END IF;
      ELSIF NEW.matched_movement_id IS DISTINCT FROM OLD.matched_movement_id THEN
        v_company_id := NULL;
        SELECT p.company_id, p.ejercicio, p.periodo
        INTO v_company_id, v_ejercicio, v_periodo
        FROM public.poliza_movements pm
        JOIN public.polizas p ON p.id = pm.poliza_id
        WHERE pm.id = OLD.matched_movement_id
        LIMIT 1;
        IF v_company_id IS NOT NULL AND public.is_period_locked(v_company_id, v_ejercicio, v_periodo) THEN
          RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% de la póliza del movimiento conciliado está cerrado ante el SAT.', v_periodo, v_ejercicio;
        END IF;
      END IF;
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
      IF OLD.fecha_baja IS NULL AND NEW.fecha_baja IS NULL THEN
        v_ejercicio := NULL;
        v_periodo := NULL;
        SELECT c.current_year, c.current_period
        INTO v_ejercicio, v_periodo
        FROM public.companies c
        WHERE c.id = NEW.company_id
        LIMIT 1;
        IF v_ejercicio IS NOT NULL AND v_periodo IS NOT NULL
           AND public.is_period_locked(NEW.company_id, v_ejercicio, v_periodo) THEN
          RAISE EXCEPTION 'PERIOD_LOCKED: El periodo actual %/% está cerrado ante el SAT y no permite modificar depreciación previa del activo fijo.', v_periodo, v_ejercicio;
        END IF;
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
      IF NOT (TG_OP = 'INSERT' AND coalesce(NEW.meses_depreciados_previos, 0) > 0) THEN
        v_ref_date := nullif(left(trim(coalesce(NEW.fecha_adquisicion::text, '')), 10), '')::date;
        IF v_ref_date IS NOT NULL AND public.is_period_locked(
          NEW.company_id, EXTRACT(YEAR FROM v_ref_date)::integer, EXTRACT(MONTH FROM v_ref_date)::integer
        ) THEN
          RAISE EXCEPTION 'PERIOD_LOCKED: El periodo de adquisición del activo fijo está cerrado ante el SAT y no permite cambios.';
        END IF;
      ELSIF TG_OP = 'INSERT' THEN
        v_ejercicio := NULL;
        v_periodo := NULL;
        SELECT c.current_year, c.current_period
        INTO v_ejercicio, v_periodo
        FROM public.companies c
        WHERE c.id = NEW.company_id
        LIMIT 1;
        IF v_ejercicio IS NOT NULL AND v_periodo IS NOT NULL
           AND public.is_period_locked(NEW.company_id, v_ejercicio, v_periodo) THEN
          RAISE EXCEPTION 'PERIOD_LOCKED: El periodo actual %/% está cerrado ante el SAT y no permite registrar activos fijos.', v_periodo, v_ejercicio;
        END IF;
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

  IF TG_TABLE_NAME = 'fixed_asset_depreciation_entries' THEN
    IF TG_OP IN ('UPDATE', 'DELETE') AND public.is_period_locked(OLD.company_id, OLD.ejercicio, OLD.periodo) THEN
      RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT y no permite cambios en depreciación de activos.', OLD.periodo, OLD.ejercicio;
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') AND public.is_period_locked(NEW.company_id, NEW.ejercicio, NEW.periodo) THEN
      RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT y no permite cambios en depreciación de activos.', NEW.periodo, NEW.ejercicio;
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
        OLD.currency IS DISTINCT FROM NEW.currency
        OR OLD.nature IS DISTINCT FROM NEW.nature
        OR OLD.type IS DISTINCT FROM NEW.type
      ) AND EXISTS (
        SELECT 1 FROM public.poliza_movements pm
        WHERE pm.account_id = NEW.id
      ) THEN
        RAISE EXCEPTION 'ACCOUNT_HAS_MOVEMENTS: No se permite alterar moneda, naturaleza o tipo de una cuenta con movimientos contables.';
      END IF;
      IF (
        OLD.initial_balance IS DISTINCT FROM NEW.initial_balance
        OR OLD.nature IS DISTINCT FROM NEW.nature
        OR OLD.code IS DISTINCT FROM NEW.code
        OR OLD.type IS DISTINCT FROM NEW.type
        OR OLD.currency IS DISTINCT FROM NEW.currency
      ) AND EXISTS (
        SELECT 1 FROM public.period_locks pl
        WHERE pl.company_id = NEW.company_id AND pl.is_locked IS TRUE
      ) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: Existen periodos cerrados y no se permite alterar saldo inicial, moneda, naturaleza, código o tipo de cuentas.';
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

-- ----------------------------------------------------------------------------
-- 7. [CR-03] unlink_reversed_cancelled_cfdis_atomic: acepta REVERSE_PARTIAL
-- ----------------------------------------------------------------------------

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

-- ----------------------------------------------------------------------------
-- 8. [CR-04] upsert_poliza_atomic: persiste cargo_me, abono_me, tipo_cambio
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
  v_existing_tipo TEXT;
  v_existing_folio INTEGER;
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

  SELECT p.company_id, p.tipo, p.folio, p.ejercicio, p.periodo
  INTO v_existing_company, v_existing_tipo, v_existing_folio, v_existing_ej, v_existing_per
  FROM public.polizas p
  WHERE p.id = v_poliza_id
  FOR UPDATE;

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
  END IF;

  IF v_folio IS NULL
     AND v_existing_company IS NOT NULL
     AND v_existing_tipo = v_tipo
     AND v_existing_ej = v_ejercicio
     AND v_existing_per = v_periodo THEN
    v_folio := v_existing_folio;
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
    account_dest, beneficiary_name, beneficiary_rfc, cheque_num, business_segment_id,
    cargo_me, abono_me, tipo_cambio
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
-- 9. [CR-02] delete_poliza_atomic: fallback legacy si no hubo filas en entries
-- ----------------------------------------------------------------------------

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

  SELECT p.id, p.company_id, p.ejercicio, p.periodo, p.concepto, p.origin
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
    SELECT pm.id AS m_id
    FROM public.poliza_movements pm
    WHERE pm.poliza_id = p_poliza_id
    UNION
    SELECT bsm.movement_id AS m_id
    FROM public.bank_statement_matches bsm
    WHERE bsm.company_id = p_company_id
      AND bsm.poliza_id = p_poliza_id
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
        bsm.poliza_id = p_poliza_id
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
      bsm.poliza_id = p_poliza_id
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

  SELECT coalesce(array_agg(DISTINCT upper(trim(d.uuid))) FILTER (WHERE nullif(trim(d.uuid), '') IS NOT NULL), ARRAY[]::text[])
  INTO v_linked_uuids
  FROM public.cfdi_documents d
  WHERE d.company_id = p_company_id
    AND d.poliza_id = p_poliza_id;

  DELETE FROM public.poliza_cfdis
  WHERE poliza_id = p_poliza_id;

  IF coalesce(array_length(v_linked_uuids, 1), 0) > 0 THEN
    FOREACH v_u IN ARRAY v_linked_uuids LOOP
      v_repl_poliza := NULL;
      SELECT pc.poliza_id INTO v_repl_poliza
      FROM public.poliza_cfdis pc
      WHERE pc.company_id = p_company_id
        AND upper(pc.cfdi_uuid) = v_u
        AND pc.poliza_id <> p_poliza_id
      LIMIT 1;

      IF v_repl_poliza IS NULL THEN
        SELECT p2.id INTO v_repl_poliza
        FROM public.polizas p2
        WHERE p2.company_id = p_company_id
          AND upper(p2.cfdi_uuid) = v_u
          AND p2.id <> p_poliza_id
        LIMIT 1;
      END IF;

      UPDATE public.cfdi_documents
      SET poliza_id = v_repl_poliza
      WHERE company_id = p_company_id
        AND poliza_id = p_poliza_id
        AND upper(uuid) = v_u;
    END LOOP;
  END IF;

  IF to_regclass('public.fixed_assets') IS NOT NULL THEN
    UPDATE public.fixed_assets
    SET baja_poliza_id = NULL,
        estatus = 'ACTIVO',
        fecha_baja = NULL,
        precio_venta = NULL
    WHERE company_id = p_company_id
      AND baja_poliza_id = p_poliza_id;
  END IF;

  IF to_regclass('public.fixed_asset_depreciation_entries') IS NOT NULL THEN
    WITH deleted_entries AS (
      DELETE FROM public.fixed_asset_depreciation_entries
      WHERE company_id = p_company_id
        AND poliza_id = p_poliza_id
      RETURNING asset_id
    ),
    counts AS (
      SELECT asset_id, count(*)::integer AS cnt
      FROM deleted_entries
      GROUP BY asset_id
    ),
    upd AS (
      UPDATE public.fixed_assets fa
      SET meses_depreciados_previos = greatest(0, coalesce(fa.meses_depreciados_previos, 0) - c.cnt),
          estatus = CASE
            WHEN fa.estatus = 'TOTALMENTE_DEPRECIADO' THEN 'ACTIVO'
            ELSE fa.estatus
          END
      FROM counts c
      WHERE fa.id = c.asset_id
        AND fa.company_id = p_company_id
        AND fa.estatus <> 'BAJA'
      RETURNING fa.id
    )
    SELECT
      coalesce((SELECT count(*)::integer FROM deleted_entries), 0),
      coalesce((SELECT count(*)::integer FROM upd), 0)
    INTO v_deleted_entries_cnt, v_updated_assets_cnt;
  END IF;

  IF v_deleted_entries_cnt = 0
     AND v_is_dep_poliza
     AND coalesce(array_length(v_dep_codes, 1), 0) > 0
     AND to_regclass('public.fixed_assets') IS NOT NULL THEN
    UPDATE public.fixed_assets fa
    SET meses_depreciados_previos = greatest(0, coalesce(fa.meses_depreciados_previos, 0) - 1),
        estatus = CASE
          WHEN fa.estatus = 'TOTALMENTE_DEPRECIADO' THEN 'ACTIVO'
          ELSE fa.estatus
        END
    WHERE fa.company_id = p_company_id
      AND fa.codigo = ANY(v_dep_codes)
      AND fa.estatus <> 'BAJA';
  END IF;

  IF to_regclass('public.inventory_periods') IS NOT NULL THEN
    UPDATE public.inventory_periods
    SET poliza_id = NULL
    WHERE company_id = p_company_id
      AND poliza_id = p_poliza_id;
  END IF;

  DELETE FROM public.polizas
  WHERE id = p_poliza_id
    AND company_id = p_company_id;

  RETURN jsonb_build_object(
    'deleted', true,
    'id', p_poliza_id,
    'companyId', p_company_id,
    'ejercicio', v_pol.ejercicio,
    'periodo', v_pol.periodo
  );
END;
$$;

REVOKE ALL ON FUNCTION public.delete_poliza_atomic(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_poliza_atomic(TEXT, TEXT) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 10. [AL-13] delete_bank_statement_line_atomic(p_company_id, p_bank_line_id)
-- ----------------------------------------------------------------------------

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
