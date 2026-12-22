-- Exigir la función revisada en 28 y el contrato de compatibilidad de 44.
DO $guard$
DECLARE
  current_id oid:=to_regprocedure('public.erp_close_year(text,integer,jsonb,jsonb,boolean)');
  old_id oid:=to_regprocedure('public.close_year_poliza_atomic(text,integer,jsonb,jsonb,boolean)');
BEGIN
  PERFORM set_config('search_path','public',true);
  IF (SELECT count(*) FROM pg_proc WHERE pronamespace='public'::regnamespace
      AND proname IN ('erp_close_year','close_year_poliza_atomic'))<>2
    OR NOT EXISTS (SELECT FROM pg_proc WHERE oid=current_id AND proowner='postgres'::regrole
      AND md5(replace(pg_get_functiondef(oid),chr(13),''))='dad21f3b88b63f8cd50bb41f39f50b2b')
    OR NOT EXISTS (SELECT FROM pg_proc WHERE oid=old_id AND proowner='postgres'::regrole
      AND NOT prosecdef AND pronargdefaults=1 AND prorettype='jsonb'::regtype)
    OR EXISTS (SELECT FROM pg_proc p,aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      WHERE p.oid IN (current_id,old_id)
        AND (a.is_grantable OR a.grantee NOT IN ('postgres'::regrole,'authenticated'::regrole)))
    OR NOT has_function_privilege('authenticated',current_id,'EXECUTE')
    OR NOT has_function_privilege('authenticated',old_id,'EXECUTE') THEN
    RAISE EXCEPTION 'Contrato de cierre anual sin revisar';
  END IF;
END $guard$;

CREATE OR REPLACE FUNCTION public.erp_close_year(
  p_company_id text, p_ejercicio integer, p_poliza jsonb, p_movements jsonb, p_switch_to_period_13 boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  prev public.polizas%rowtype;
  job text := 'CIERRE_ANUAL:' || p_ejercicio;
  entry_id text;
  result jsonb;
  calculated jsonb;
  same_entries boolean;
  net numeric;
BEGIN
  IF public.lc_customer_actor() IS NOT TRUE OR public.has_company_role(p_company_id,'CONTADOR') IS NOT TRUE
    OR NOT EXISTS(SELECT FROM public.user_profiles WHERE id=auth.uid()::text AND status='ACTIVO') THEN
    RAISE EXCEPTION 'Se requiere contador de la empresa' USING ERRCODE='42501';
  END IF;
  IF p_ejercicio IS NULL OR p_ejercicio NOT BETWEEN 2000 AND 2100 OR p_switch_to_period_13 IS NULL
    OR jsonb_typeof(p_poliza) IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_movements) IS DISTINCT FROM 'array' OR jsonb_array_length(p_movements) NOT BETWEEN 2 AND 500 THEN
    RAISE EXCEPTION 'Datos de cierre incompletos';
  END IF;
  -- Tomar la misma serie que upsert_poliza_atomic antes de bloquear la FK de empresa.
  LOCK TABLE public.period_locks IN SHARE MODE;
  PERFORM pg_advisory_xact_lock(hashtext(p_company_id||':DIARIO:'||p_ejercicio||':13'));
  PERFORM 1 FROM public.companies WHERE id=p_company_id FOR UPDATE;
  IF NOT FOUND OR public.has_company_role(p_company_id,'CONTADOR') IS NOT TRUE
    OR public.lc_customer_actor() IS NOT TRUE
    OR NOT EXISTS (SELECT FROM public.user_profiles WHERE id=auth.uid()::text AND status='ACTIVO') THEN
    RAISE EXCEPTION 'Empresa sin acceso' USING ERRCODE='42501';
  END IF;
  -- Sólo se escribe P13. Diciembre puede estar cerrado y sus importes siguen en la balanza.
  IF public.is_period_locked(p_company_id,p_ejercicio,13) IS NOT FALSE THEN
    RAISE EXCEPTION 'PERIOD_LOCKED: periodo 13 cerrado';
  END IF;
  IF EXISTS (SELECT FROM jsonb_array_elements(p_movements) m
    WHERE jsonb_typeof(m)<>'object'
      OR (m ? 'accountId' AND m ? 'account_id' AND m->>'accountId' IS DISTINCT FROM m->>'account_id')
      OR upper(trim(m->>'referencia'))='CIERRE-USD-13'
      OR coalesce(m->>'cargoMe',m->>'cargo_me',m->>'abonoMe',m->>'abono_me',
            m->>'tipoCambio',m->>'tipo_cambio',m->>'cfdiUuid',m->>'cfdi_uuid') IS NOT NULL
      OR (m ? 'cargo' AND jsonb_typeof(m->'cargo')<>'number')
      OR (m ? 'abono' AND jsonb_typeof(m->'abono')<>'number')
      OR round(coalesce((m->>'cargo')::numeric,0),2)<>coalesce((m->>'cargo')::numeric,0)
      OR round(coalesce((m->>'abono')::numeric,0),2)<>coalesce((m->>'abono')::numeric,0)
      OR coalesce((m->>'cargo')::numeric,0)<0
      OR coalesce((m->>'abono')::numeric,0)<0
      OR (coalesce((m->>'cargo')::numeric,0)>0) = (coalesce((m->>'abono')::numeric,0)>0))
    OR (SELECT sum(coalesce((m->>'cargo')::numeric,0)-coalesce((m->>'abono')::numeric,0))
        FROM jsonb_array_elements(p_movements) m) IS DISTINCT FROM 0::numeric THEN
    RAISE EXCEPTION 'Partida doble inválida para el cierre';
  END IF;
  -- Una nueva cuenta o póliza necesita la FK de empresa y una nueva partida la de su póliza.
  -- Inmovilizar también cambios de ejercicio, saldos iniciales y ediciones de partidas existentes.
  -- Si ya hay una edición en curso, abortar sin invertir el orden de sus bloqueos.
  BEGIN
    PERFORM 1 FROM public.accounts WHERE company_id=p_company_id FOR SHARE NOWAIT;
    PERFORM 1 FROM public.polizas WHERE company_id=p_company_id FOR UPDATE NOWAIT;
    PERFORM 1 FROM public.poliza_movements m JOIN public.polizas p ON p.id=m.poliza_id
      WHERE p.company_id=p_company_id AND p.ejercicio<=p_ejercicio FOR SHARE OF m NOWAIT;
  EXCEPTION WHEN lock_not_available THEN
    RAISE EXCEPTION 'CIERRE_EN_CURSO: Hay cambios contables en proceso. Actualice la balanza e intente de nuevo.';
  END;
  -- Un cierre anterior debe ser inequívoco. No borrar ajustes de valuación ni pólizas ajenas.
  FOR prev IN SELECT * FROM public.polizas WHERE company_id=p_company_id AND ejercicio=p_ejercicio
    AND periodo=13 AND (system_job_key=job OR upper(origin)='CIERRE_ANUAL'
      OR concepto ILIKE 'Póliza de Cierre Anual%') FOR UPDATE
  LOOP
    IF entry_id IS NOT NULL OR prev.system_job_key IS DISTINCT FROM job OR prev.origin IS DISTINCT FROM 'CIERRE_ANUAL'
      OR prev.tipo<>'DIARIO' OR prev.cfdi_uuid IS NOT NULL OR prev.reversed_poliza_id IS NOT NULL
      OR EXISTS (SELECT FROM public.poliza_movements m WHERE m.poliza_id=prev.id
          AND (upper(trim(m.referencia))='CIERRE-USD-13' OR m.cfdi_uuid IS NOT NULL
            OR m.cargo_me IS NOT NULL OR m.abono_me IS NOT NULL OR m.tipo_cambio IS NOT NULL))
      OR EXISTS (SELECT FROM public.poliza_cfdis WHERE poliza_id=prev.id)
      OR EXISTS (SELECT FROM public.cfdi_documents WHERE poliza_id=prev.id)
      OR EXISTS (SELECT FROM public.bank_statement_matches b WHERE b.poliza_id=prev.id OR b.movement_id IN
        (SELECT id FROM public.poliza_movements WHERE poliza_id=prev.id))
      OR EXISTS (SELECT FROM public.bank_statement_lines WHERE matched_movement_id IN
        (SELECT id FROM public.poliza_movements WHERE poliza_id=prev.id)) THEN
      RAISE EXCEPTION 'Revisar cierre anterior y sus vínculos antes de sustituirlo';
    END IF;
    entry_id := prev.id;
  END LOOP;
  -- financial-reports.engine y year-close.engine. El saldo inicial de resultados
  -- sólo aplica si no hay movimientos de ejercicios anteriores. En positivo se carga.
  WITH prior AS (
    SELECT EXISTS (SELECT FROM public.polizas p JOIN public.poliza_movements m ON m.poliza_id=p.id
      WHERE p.company_id=p_company_id AND p.ejercicio<p_ejercicio) AS has_prior
  ), activity AS (
    SELECT m.account_id,sum(m.abono-m.cargo) AS balance
    FROM public.polizas p JOIN public.poliza_movements m ON m.poliza_id=p.id
    WHERE p.company_id=p_company_id AND p.ejercicio=p_ejercicio AND p.periodo<=13
      AND p.id IS DISTINCT FROM entry_id
    GROUP BY m.account_id
  ), balances AS (
    SELECT a.id, a.code, a.nature, coalesce(t.balance,0) +
      CASE WHEN prior.has_prior THEN 0 WHEN a.nature='ACREEDORA' THEN a.initial_balance
           ELSE -a.initial_balance END AS amount
    FROM public.accounts a CROSS JOIN prior LEFT JOIN activity t ON t.account_id=a.id
    WHERE a.company_id=p_company_id AND a.is_affectable AND a.type IN ('INGRESOS','COSTOS','GASTOS')
  ), total AS (
    SELECT coalesce(sum(amount),0) AS profit FROM balances
  ), capital AS (
    -- Orden del catálogo y prioridades del motor para utilidad, pérdida y catálogos antiguos.
    SELECT a.id FROM public.accounts a CROSS JOIN total
    WHERE a.company_id=p_company_id AND a.is_affectable AND a.type='CAPITAL' AND total.profit<>0
    ORDER BY CASE
      WHEN total.profit<0 AND a.code='305-02-001' THEN 1
      WHEN total.profit<0 AND a.sat_group_code='305.02' THEN 2
      WHEN a.code='305-01-001' THEN 3
      WHEN a.code='301-02-001' THEN 4
      WHEN a.sat_group_code='305.01' THEN 5
      WHEN trim(a.sat_group_code)='305' OR trim(a.sat_group_code) LIKE '305.%' THEN 6
      WHEN (trim(a.sat_group_code)='' OR trim(a.sat_group_code) LIKE '305%')
        AND trim(a.code) ~ '^3050?([-.[:space:]]|$)' THEN 7
      ELSE 8 END, a.code LIMIT 1
  ), expected AS (
    SELECT id, amount, false AS transfer, 'Cancelación anual de cuenta de '||
      CASE WHEN nature='ACREEDORA' THEN 'ingresos ' ELSE 'egresos ' END||code AS description, code
    FROM balances WHERE amount<>0
    UNION ALL
    SELECT capital.id, -total.profit, true, CASE WHEN total.profit<0
      THEN 'Traspaso de Pérdida del Ejercicio ' ELSE 'Traspaso a Resultado del Ejercicio ' END||p_ejercicio, ''
    FROM capital CROSS JOIN total
  ), submitted AS (
    SELECT coalesce(m->>'accountId',m->>'account_id') AS id,
      coalesce((m->>'cargo')::numeric,0)-coalesce((m->>'abono')::numeric,0) AS amount
    FROM jsonb_array_elements(p_movements) m
  )
  SELECT jsonb_agg(jsonb_build_object('accountId',id,'referencia','CIERRE-13','concepto',description,
      'cargo',greatest(amount,0),'abono',greatest(-amount,0)) ORDER BY transfer,code),
    NOT EXISTS (
      (SELECT id,amount FROM submitted EXCEPT ALL SELECT id,amount FROM expected)
      UNION ALL
      (SELECT id,amount FROM expected EXCEPT ALL SELECT id,amount FROM submitted)
    ), (SELECT profit FROM total) INTO calculated,same_entries,net
  FROM expected;
  IF calculated IS NULL OR same_entries IS NOT TRUE THEN
    RAISE EXCEPTION 'CIERRE_DESACTUALIZADO: Las partidas no coinciden con la balanza. Actualícela y revise las cuentas de resultados.';
  END IF;
  entry_id := coalesce(entry_id, 'pol_'||gen_random_uuid()::text);
  result := public.upsert_poliza_atomic(p_company_id, jsonb_build_object(
    'id',entry_id,'tipo','DIARIO','fecha',p_ejercicio::text||'-12-31','ejercicio',p_ejercicio,
    'periodo',13,'origin','CIERRE_ANUAL','systemJobKey',job,
    'concepto',coalesce(nullif(trim(p_poliza->>'concepto'),''),'Cierre anual '||p_ejercicio)),calculated);
  IF NOT EXISTS (SELECT FROM public.polizas WHERE company_id=p_company_id AND id=entry_id
      AND periodo=13 AND ejercicio=p_ejercicio AND system_job_key=job) THEN
    RAISE EXCEPTION 'No se comprobó el cierre anual';
  END IF;
  IF p_switch_to_period_13 THEN
    UPDATE public.companies SET current_year=p_ejercicio,current_period=13 WHERE id=p_company_id;
  END IF;
  RETURN jsonb_build_object('closed',true,'polizaId',entry_id,'companyId',p_company_id,
    'folio',result->'folio','ejercicio',p_ejercicio,'periodo',13,
    'switchedToPeriod13',p_switch_to_period_13,'reviewStatus',result->'reviewStatus','utilidadTraspasada',net);
END;
$$;
REVOKE ALL ON FUNCTION public.erp_close_year(text,integer,jsonb,jsonb,boolean) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.erp_close_year(text,integer,jsonb,jsonb,boolean) TO authenticated;
