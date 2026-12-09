-- ============================================================================
-- LIBREPAQ PRO — DECLARATIVE SCHEMA: 50_backup_restore.sql
-- Definición canónica ÚNICA vigente de restore_company_backup_atomic(),
-- su implementación interna _restore_company_backup_atomic_impl() y
-- delete_company_cascade().
-- ============================================================================

-- Source: 20261214000001_round2_drop_legacy_delete_and_restore_review_status.sql
--         (renamed via 20261220000001_money_audit_r6_rls_and_restore.sql)
CREATE OR REPLACE FUNCTION public._restore_company_backup_atomic_impl(p_payload JSONB)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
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
    IF pg_catalog.to_regclass('public.' || v_chk.tbl) IS NOT NULL
       AND pg_catalog.jsonb_typeof(p_payload -> v_chk.jkey) = 'array' THEN
      EXECUTE pg_catalog.format(
        'SELECT EXISTS (SELECT 1 FROM public.%I t WHERE t.company_id IS DISTINCT FROM $1 AND t.id IN (SELECT nullif(trim(e ->> %L), '''') FROM pg_catalog.jsonb_array_elements($2) AS e))',
        v_chk.tbl,
        v_chk.idk
      ) INTO v_conflict USING v_company_id, p_payload -> v_chk.jkey;
      IF v_conflict THEN
        RAISE EXCEPTION 'BACKUP_ID_CONFLICT: El respaldo contiene identificadores (%) que pertenecen a otra empresa. Restauración abortada.', v_chk.tbl;
      END IF;
    END IF;
  END LOOP;

  IF pg_catalog.jsonb_typeof(p_payload -> 'polizas') = 'array' THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.poliza_movements m
      JOIN public.polizas p ON p.id = m.poliza_id
      WHERE p.company_id IS DISTINCT FROM v_company_id
        AND m.id IN (
          SELECT nullif(trim(mv ->> 'id'), '')
          FROM pg_catalog.jsonb_array_elements(p_payload -> 'polizas') AS pl,
               pg_catalog.jsonb_array_elements(coalesce(pl -> 'movements', '[]'::jsonb)) AS mv
        )
    ) INTO v_conflict;
    IF v_conflict THEN
      RAISE EXCEPTION 'BACKUP_ID_CONFLICT: El respaldo contiene movimientos (poliza_movements) que pertenecen a otra empresa. Restauración abortada.';
    END IF;
  END IF;

  PERFORM pg_catalog.set_config('librepaq.bypass_period_lock', 'true', true);
  PERFORM pg_catalog.set_config('app.bypass_period_lock', 'true', true);
  IF v_exists OR v_role = 'service_role' OR public.is_platform_superadmin() THEN
    PERFORM pg_catalog.set_config('librepaq.bypass_quotas', 'true', true);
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
    coalesce(nullif(v_comp ->> 'createdAt', '')::timestamptz, pg_catalog.now()),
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
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_tables WHERE schemaname = 'public' AND tablename = 'poliza_pedimentos') THEN
    DELETE FROM public.poliza_pedimentos WHERE poliza_id IN (SELECT id FROM public.polizas WHERE company_id = v_company_id);
  END IF;
  DELETE FROM public.poliza_movements WHERE poliza_id IN (SELECT id FROM public.polizas WHERE company_id = v_company_id);
  DELETE FROM public.polizas WHERE company_id = v_company_id;
  DELETE FROM public.bank_statement_lines WHERE company_id = v_company_id;
  DELETE FROM public.cfdi_documents WHERE company_id = v_company_id;
  IF pg_catalog.to_regclass('public.fixed_asset_depreciation_entries') IS NOT NULL THEN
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

  IF pg_catalog.jsonb_typeof(p_payload -> 'accounts') = 'array' AND pg_catalog.jsonb_array_length(p_payload -> 'accounts') > 0 THEN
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
    FROM pg_catalog.jsonb_array_elements(p_payload -> 'accounts') AS a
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

  IF pg_catalog.jsonb_typeof(p_payload -> 'businessSegments') = 'array' AND pg_catalog.jsonb_array_length(p_payload -> 'businessSegments') > 0 THEN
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
      coalesce(nullif(bs ->> 'createdAt', '')::timestamptz, pg_catalog.now()),
      coalesce(nullif(bs ->> 'updatedAt', '')::timestamptz, pg_catalog.now())
    FROM pg_catalog.jsonb_array_elements(p_payload -> 'businessSegments') AS bs
    ON CONFLICT (company_id, code) DO UPDATE SET
      name = EXCLUDED.name,
      parent_id = EXCLUDED.parent_id,
      is_active = EXCLUDED.is_active,
      updated_at = EXCLUDED.updated_at;
  END IF;

  IF pg_catalog.jsonb_typeof(p_payload -> 'taxParameters') = 'array' AND pg_catalog.jsonb_array_length(p_payload -> 'taxParameters') > 0 THEN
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
    FROM pg_catalog.jsonb_array_elements(p_payload -> 'taxParameters') AS tp
    ON CONFLICT (company_id, ejercicio, periodo) DO UPDATE SET
      coeficiente_utilidad = EXCLUDED.coeficiente_utilidad,
      perdidas_fiscales_pendientes = EXCLUDED.perdidas_fiscales_pendientes,
      pagos_provisionales_anteriores = EXCLUDED.pagos_provisionales_anteriores,
      saldo_favor_iva_anterior = EXCLUDED.saldo_favor_iva_anterior,
      tipo_cambio_dof_cierre = EXCLUDED.tipo_cambio_dof_cierre,
      ptu_pagada_ejercicio = EXCLUDED.ptu_pagada_ejercicio;
  END IF;

  IF pg_catalog.jsonb_typeof(p_payload -> 'polizas') = 'array' AND pg_catalog.jsonb_array_length(p_payload -> 'polizas') > 0 THEN
    INSERT INTO public.polizas (
      id, company_id, tipo, folio, fecha, ejercicio, periodo,
      concepto, cfdi_uuid, origin, reversed_poliza_id, system_job_key,
      review_status, reviewed_by, reviewed_at, approved_by, approved_at, created_at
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
      CASE
        WHEN upper(trim(coalesce(p ->> 'reviewStatus', p ->> 'review_status', ''))) IN ('BORRADOR', 'REVISADA', 'APROBADA')
          THEN upper(trim(coalesce(p ->> 'reviewStatus', p ->> 'review_status', '')))
        ELSE 'APROBADA'
      END,
      nullif(trim(coalesce(p ->> 'reviewedBy', p ->> 'reviewed_by', '')), ''),
      nullif(trim(coalesce(p ->> 'reviewedAt', p ->> 'reviewed_at', '')), '')::timestamptz,
      nullif(trim(coalesce(p ->> 'approvedBy', p ->> 'approved_by', '')), ''),
      nullif(trim(coalesce(p ->> 'approvedAt', p ->> 'approved_at', '')), '')::timestamptz,
      coalesce(nullif(p ->> 'createdAt', '')::timestamptz, pg_catalog.now())
    FROM pg_catalog.jsonb_array_elements(p_payload -> 'polizas') AS p;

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
    FROM pg_catalog.jsonb_array_elements(p_payload -> 'polizas') AS p,
         pg_catalog.jsonb_array_elements(coalesce(p -> 'movements', '[]'::jsonb)) AS m;

    INSERT INTO public.poliza_cfdis (id, company_id, poliza_id, cfdi_uuid)
    SELECT
      'pc_' || substr(md5((p ->> 'id') || ':' || upper(trim(u.val))), 1, 20),
      v_company_id,
      p ->> 'id',
      upper(trim(u.val))
    FROM pg_catalog.jsonb_array_elements(p_payload -> 'polizas') AS p
    CROSS JOIN LATERAL (
      SELECT nullif(p ->> 'cfdiUuid', '') AS val
      UNION
      SELECT nullif(m ->> 'cfdiUuid', '') AS val
      FROM pg_catalog.jsonb_array_elements(coalesce(p -> 'movements', '[]'::jsonb)) AS m
      UNION
      SELECT pg_catalog.jsonb_array_elements_text(coalesce(p -> 'cfdiUuids', '[]'::jsonb)) AS val
    ) AS u
    WHERE u.val IS NOT NULL AND trim(u.val) <> ''
    ON CONFLICT (poliza_id, cfdi_uuid) DO NOTHING;
  END IF;

  IF pg_catalog.to_regclass('public.poliza_pedimentos') IS NOT NULL
     AND pg_catalog.jsonb_typeof(p_payload -> 'polizaPedimentos') = 'array'
     AND pg_catalog.jsonb_array_length(p_payload -> 'polizaPedimentos') > 0 THEN
    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'poliza_pedimentos' AND column_name = 'company_id'
    ) INTO v_ped_has_company;

    SELECT coalesce(pg_catalog.jsonb_agg(
      CASE WHEN v_ped_has_company THEN e || pg_catalog.jsonb_build_object('company_id', v_company_id) ELSE e END
    ), '[]'::jsonb)
    INTO v_ped_rows
    FROM pg_catalog.jsonb_array_elements(p_payload -> 'polizaPedimentos') AS e
    WHERE pg_catalog.jsonb_typeof(e) = 'object'
      AND (e ->> 'poliza_id') IN (SELECT id FROM public.polizas WHERE company_id = v_company_id);

    IF pg_catalog.jsonb_array_length(v_ped_rows) > 0 THEN
      EXECUTE 'INSERT INTO public.poliza_pedimentos SELECT r.* FROM pg_catalog.jsonb_populate_recordset(NULL::public.poliza_pedimentos, $1) AS r ON CONFLICT DO NOTHING'
      USING v_ped_rows;
    END IF;
  END IF;

  IF pg_catalog.jsonb_typeof(p_payload -> 'polizaCfdis') = 'array' AND pg_catalog.jsonb_array_length(p_payload -> 'polizaCfdis') > 0 THEN
    INSERT INTO public.poliza_cfdis (id, company_id, poliza_id, cfdi_uuid, created_at)
    SELECT
      coalesce(nullif(pc ->> 'id', ''), 'pc_' || substr(md5((pc ->> 'polizaId') || ':' || upper(trim(pc ->> 'cfdiUuid'))), 1, 20)),
      v_company_id,
      pc ->> 'polizaId',
      upper(trim(pc ->> 'cfdiUuid')),
      coalesce(nullif(pc ->> 'createdAt', '')::timestamptz, pg_catalog.now())
    FROM pg_catalog.jsonb_array_elements(p_payload -> 'polizaCfdis') AS pc
    WHERE nullif(trim(pc ->> 'polizaId'), '') IS NOT NULL
      AND nullif(trim(pc ->> 'cfdiUuid'), '') IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.polizas p
        WHERE p.id = (pc ->> 'polizaId') AND p.company_id = v_company_id
      )
    ON CONFLICT (poliza_id, cfdi_uuid) DO NOTHING;
  END IF;

  IF pg_catalog.jsonb_typeof(p_payload -> 'cfdis') = 'array' AND pg_catalog.jsonb_array_length(p_payload -> 'cfdis') > 0 THEN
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
      coalesce(nullif(trim(coalesce(c ->> 'createdAt', '')), '')::timestamptz, (c ->> 'fecha')::timestamptz, pg_catalog.now())
    FROM pg_catalog.jsonb_array_elements(p_payload -> 'cfdis') AS c
    ON CONFLICT (company_id, uuid) DO NOTHING;
  END IF;

  IF pg_catalog.jsonb_typeof(p_payload -> 'thirdParties') = 'array' AND pg_catalog.jsonb_array_length(p_payload -> 'thirdParties') > 0 THEN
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
      coalesce(nullif(tp ->> 'updatedAt', '')::timestamptz, pg_catalog.now())
    FROM pg_catalog.jsonb_array_elements(p_payload -> 'thirdParties') AS tp;
  END IF;

  IF pg_catalog.jsonb_typeof(p_payload -> 'fixedAssets') = 'array' AND pg_catalog.jsonb_array_length(p_payload -> 'fixedAssets') > 0 THEN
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
      coalesce(nullif(fa ->> 'createdAt', '')::timestamptz, pg_catalog.now())
    FROM pg_catalog.jsonb_array_elements(p_payload -> 'fixedAssets') AS fa;
  END IF;

  IF pg_catalog.jsonb_typeof(p_payload -> 'accountingRules') = 'array' AND pg_catalog.jsonb_array_length(p_payload -> 'accountingRules') > 0 THEN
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
      coalesce(nullif(r ->> 'createdAt', '')::timestamptz, pg_catalog.now()),
      coalesce(nullif(r ->> 'updatedAt', '')::timestamptz, pg_catalog.now())
    FROM pg_catalog.jsonb_array_elements(p_payload -> 'accountingRules') AS r;
  END IF;

  IF pg_catalog.jsonb_typeof(p_payload -> 'annualTaxSnapshots') = 'array' AND pg_catalog.jsonb_array_length(p_payload -> 'annualTaxSnapshots') > 0 THEN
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
      pg_catalog.now()
    FROM pg_catalog.jsonb_array_elements(p_payload -> 'annualTaxSnapshots') AS s;
  END IF;

  IF pg_catalog.jsonb_typeof(p_payload -> 'inventoryPeriods') = 'array' AND pg_catalog.jsonb_array_length(p_payload -> 'inventoryPeriods') > 0 THEN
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
      pg_catalog.now()
    FROM pg_catalog.jsonb_array_elements(p_payload -> 'inventoryPeriods') AS ip;
  END IF;

  IF pg_catalog.jsonb_typeof(p_payload -> 'payrollPeriodSettings') = 'array' AND pg_catalog.jsonb_array_length(p_payload -> 'payrollPeriodSettings') > 0 THEN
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
      coalesce(nullif(ps ->> 'updatedAt', '')::timestamptz, pg_catalog.now())
    FROM pg_catalog.jsonb_array_elements(p_payload -> 'payrollPeriodSettings') AS ps
    ON CONFLICT (company_id, ejercicio, periodo) DO UPDATE SET
      state_code = EXCLUDED.state_code,
      isn_rate = EXCLUDED.isn_rate,
      imss_patronal = EXCLUDED.imss_patronal,
      rcv = EXCLUDED.rcv,
      infonavit = EXCLUDED.infonavit,
      updated_at = EXCLUDED.updated_at;
  END IF;

  IF pg_catalog.jsonb_typeof(p_payload -> 'polizaTemplates') = 'array' AND pg_catalog.jsonb_array_length(p_payload -> 'polizaTemplates') > 0 THEN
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
      coalesce(nullif(pt ->> 'createdAt', '')::timestamptz, pg_catalog.now()),
      coalesce(nullif(pt ->> 'updatedAt', '')::timestamptz, pg_catalog.now())
    FROM pg_catalog.jsonb_array_elements(p_payload -> 'polizaTemplates') AS pt;
  END IF;

  IF pg_catalog.jsonb_typeof(p_payload -> 'customInpcEntries') = 'array' AND pg_catalog.jsonb_array_length(p_payload -> 'customInpcEntries') > 0 THEN
    INSERT INTO public.custom_inpc_entries (
      company_id, year, month, inpc_value, source, updated_at
    )
    SELECT
      v_company_id,
      (ci ->> 'year')::integer,
      (ci ->> 'month')::integer,
      (ci ->> 'inpcValue')::numeric,
      coalesce(nullif(ci ->> 'source', ''), 'MANUAL'),
      coalesce(nullif(ci ->> 'updatedAt', '')::timestamptz, pg_catalog.now())
    FROM pg_catalog.jsonb_array_elements(p_payload -> 'customInpcEntries') AS ci
    ON CONFLICT (company_id, year, month) DO UPDATE SET
      inpc_value = EXCLUDED.inpc_value,
      source = EXCLUDED.source,
      updated_at = EXCLUDED.updated_at;
  END IF;

  IF pg_catalog.jsonb_typeof(p_payload -> 'fiscalLossCarryforwards') = 'array' AND pg_catalog.jsonb_array_length(p_payload -> 'fiscalLossCarryforwards') > 0 THEN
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
      coalesce(nullif(fl ->> 'updatedAt', '')::timestamptz, pg_catalog.now())
    FROM pg_catalog.jsonb_array_elements(p_payload -> 'fiscalLossCarryforwards') AS fl
    ON CONFLICT (company_id, loss_year) DO UPDATE SET
      original_amount = EXCLUDED.original_amount,
      applied_amount = EXCLUDED.applied_amount,
      remaining_amount = EXCLUDED.remaining_amount,
      inpc_first_update_month = EXCLUDED.inpc_first_update_month,
      inpc_last_applied = EXCLUDED.inpc_last_applied,
      notes = EXCLUDED.notes,
      updated_at = EXCLUDED.updated_at;
  END IF;

  IF pg_catalog.jsonb_typeof(p_payload -> 'bankStatementLines') = 'array' AND pg_catalog.jsonb_array_length(p_payload -> 'bankStatementLines') > 0 THEN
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
    FROM pg_catalog.jsonb_array_elements(p_payload -> 'bankStatementLines') AS b;
  END IF;

  IF pg_catalog.jsonb_typeof(p_payload -> 'bankStatementMatches') = 'array' AND pg_catalog.jsonb_array_length(p_payload -> 'bankStatementMatches') > 0 THEN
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
      coalesce(nullif(bm ->> 'createdAt', '')::timestamptz, pg_catalog.now())
    FROM pg_catalog.jsonb_array_elements(p_payload -> 'bankStatementMatches') AS bm
    ON CONFLICT (bank_line_id, movement_id) DO NOTHING;
  END IF;

  IF pg_catalog.jsonb_typeof(p_payload -> 'bankReconciliationClosures') = 'array' AND pg_catalog.jsonb_array_length(p_payload -> 'bankReconciliationClosures') > 0 THEN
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
      coalesce(nullif(bc ->> 'updatedAt', '')::timestamptz, pg_catalog.now())
    FROM pg_catalog.jsonb_array_elements(p_payload -> 'bankReconciliationClosures') AS bc
    ON CONFLICT (company_id, account_id, ejercicio, periodo) DO UPDATE SET
      saldo_banco_cierre = EXCLUDED.saldo_banco_cierre,
      updated_at = EXCLUDED.updated_at;
  END IF;

  v_branding := coalesce(p_payload -> 'deliverableBranding', p_payload -> 'despachoDeliverableBranding');
  IF pg_catalog.jsonb_typeof(v_branding) = 'object' THEN
    v_branding := pg_catalog.jsonb_build_array(v_branding);
  END IF;
  IF pg_catalog.jsonb_typeof(v_branding) = 'array' AND pg_catalog.jsonb_array_length(v_branding) > 0 THEN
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
      coalesce(nullif(trim(coalesce(b ->> 'updatedAt', b ->> 'updated_at', '')), '')::timestamptz, pg_catalog.now())
    FROM pg_catalog.jsonb_array_elements(v_branding) AS b
    CROSS JOIN LATERAL (
      SELECT coalesce(nullif(trim(coalesce(b ->> 'scopeKey', b ->> 'scope_key', '')), ''), 'comp_' || v_company_id) AS b_scope
    ) AS s
    WHERE pg_catalog.jsonb_typeof(b) = 'object'
      AND (
        s.b_scope = ('comp_' || v_company_id)
        OR s.b_scope ~ ('^comp_' || pg_catalog.regexp_replace(v_company_id, '([^a-zA-Z0-9_-])', '\\\1', 'g') || '_[0-9]{4}_P(0?[1-9]|1[0-3])$')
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

  IF pg_catalog.jsonb_typeof(p_payload -> 'periodLocks') = 'array' AND pg_catalog.jsonb_array_length(p_payload -> 'periodLocks') > 0 THEN
    INSERT INTO public.period_locks (company_id, ejercicio, periodo, is_locked, locked_at, notes)
    SELECT
      v_company_id,
      (pl ->> 'ejercicio')::integer,
      (pl ->> 'periodo')::integer,
      coalesce((pl ->> 'isLocked')::boolean, FALSE),
      nullif(pl ->> 'lockedAt', '')::timestamptz,
      coalesce(pl ->> 'notes', '')
    FROM pg_catalog.jsonb_array_elements(p_payload -> 'periodLocks') AS pl;
  END IF;

  RETURN v_company_id;
END;
$$;

REVOKE ALL ON FUNCTION public._restore_company_backup_atomic_impl(JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._restore_company_backup_atomic_impl(JSONB) TO service_role;

-- Source: 20261220000001_money_audit_r6_rls_and_restore.sql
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

-- Source: 20261215000001_round3_harden_delete_company_cascade.sql
CREATE OR REPLACE FUNCTION public.delete_company_cascade(company_id_param TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT (
    (SELECT auth.role()) = 'service_role'
    OR public.is_platform_superadmin()
    OR public.has_company_role(company_id_param, 'SOCIO')
  ) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Solo el propietario, Socio del despacho o SuperAdmin puede eliminar esta empresa';
  END IF;

  PERFORM pg_catalog.set_config('librepaq.bypass_period_lock', 'true', true);

  IF pg_catalog.to_regclass('public.poliza_cfdis') IS NOT NULL THEN
    DELETE FROM public.poliza_cfdis WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.payroll_period_settings') IS NOT NULL THEN
    DELETE FROM public.payroll_period_settings WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.poliza_pedimentos') IS NOT NULL THEN
    DELETE FROM public.poliza_pedimentos
    WHERE poliza_id IN (SELECT id FROM public.polizas WHERE company_id = company_id_param);
  END IF;

  IF pg_catalog.to_regclass('public.bank_statement_matches') IS NOT NULL THEN
    DELETE FROM public.bank_statement_matches WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.bank_reconciliation_closures') IS NOT NULL THEN
    DELETE FROM public.bank_reconciliation_closures WHERE company_id = company_id_param;
  END IF;

  DELETE FROM public.poliza_movements
  WHERE poliza_id IN (
    SELECT id FROM public.polizas WHERE company_id = company_id_param
  );

  DELETE FROM public.polizas WHERE company_id = company_id_param;

  IF pg_catalog.to_regclass('public.poliza_templates') IS NOT NULL THEN
    DELETE FROM public.poliza_templates WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.business_segments') IS NOT NULL THEN
    DELETE FROM public.business_segments WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.cfdi_documents') IS NOT NULL THEN
    DELETE FROM public.cfdi_documents WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.cfdis') IS NOT NULL THEN
    EXECUTE 'DELETE FROM public.cfdis WHERE company_id = $1' USING company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.bank_statement_lines') IS NOT NULL THEN
    DELETE FROM public.bank_statement_lines WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.fixed_asset_depreciation_entries') IS NOT NULL THEN
    DELETE FROM public.fixed_asset_depreciation_entries WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.fixed_assets') IS NOT NULL THEN
    DELETE FROM public.fixed_assets WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.third_parties') IS NOT NULL THEN
    DELETE FROM public.third_parties WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.accounting_rules') IS NOT NULL THEN
    DELETE FROM public.accounting_rules WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.fiscal_loss_carryforwards') IS NOT NULL THEN
    DELETE FROM public.fiscal_loss_carryforwards WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.annual_tax_snapshots') IS NOT NULL THEN
    DELETE FROM public.annual_tax_snapshots WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.inventory_periods') IS NOT NULL THEN
    DELETE FROM public.inventory_periods WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.custom_inpc_entries') IS NOT NULL THEN
    DELETE FROM public.custom_inpc_entries WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.despacho_deliverable_branding') IS NOT NULL THEN
    DELETE FROM public.despacho_deliverable_branding WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.company_audit_logs') IS NOT NULL THEN
    DELETE FROM public.company_audit_logs WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.period_locks') IS NOT NULL THEN
    DELETE FROM public.period_locks WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.tax_parameters_history') IS NOT NULL THEN
    DELETE FROM public.tax_parameters_history WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.tax_parameters') IS NOT NULL THEN
    DELETE FROM public.tax_parameters WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.fiel_credentials') IS NOT NULL THEN
    DELETE FROM public.fiel_credentials WHERE company_id = company_id_param;
  END IF;

  IF pg_catalog.to_regclass('public.sat_download_requests') IS NOT NULL THEN
    DELETE FROM public.sat_download_requests WHERE company_id = company_id_param;
  END IF;

  DELETE FROM public.accounts WHERE company_id = company_id_param;
  DELETE FROM public.companies WHERE id = company_id_param;

  IF pg_catalog.to_regclass('public.platform_alerts') IS NOT NULL THEN
    UPDATE public.platform_alerts
    SET status = 'resolved',
        resolved_at = pg_catalog.now(),
        resolved_by = 'system_company_deleted'
    WHERE target_type = 'company'
      AND target_id = company_id_param
      AND status IN ('open', 'acknowledged');
  END IF;

  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.delete_company_cascade(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_company_cascade(TEXT) TO authenticated, service_role;
