-- El cierre conserva la escritura y la auditoría de cabecera. Reutilizar exclusivamente
-- partidas de un cierre idéntico, sin omitir los controles de guardado ni la fase de CFDI.
DO $idempotent$
DECLARE
  fn oid:=to_regprocedure('public.upsert_poliza_atomic(text,jsonb,jsonb,text[],text[],numeric)');
  legacy oid:=to_regprocedure('public.close_year_poliza_atomic(text,integer,jsonb,jsonb,boolean)');
  closing oid:=to_regprocedure('public.erp_close_year(text,integer,jsonb,jsonb,boolean)');
  ddl text;
BEGIN
  PERFORM set_config('search_path','public',true);
  ddl:=replace(pg_get_functiondef(fn),chr(13),'');
  IF md5(ddl) IS DISTINCT FROM '80897aa07a22ed3a712086e5a48a5f45'
    OR md5(replace(pg_get_functiondef(closing),chr(13),'')) IS DISTINCT FROM '96dac49084eeab1b6c3799abc85aea96'
    OR md5(replace(pg_get_functiondef(legacy),chr(13),'')) IS DISTINCT FROM '5001d7ec43b68c56a81df5bc11cf52cf'
    OR NOT EXISTS (SELECT FROM pg_proc WHERE oid=legacy AND NOT prosecdef AND proowner='postgres'::regrole)
    OR NOT has_function_privilege('authenticated',legacy,'EXECUTE')
    OR (SELECT count(*) FROM pg_proc WHERE oid IN (fn,closing) AND prosecdef AND proowner='postgres'::regrole)<>2
    OR EXISTS (SELECT FROM pg_proc p,aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      WHERE p.oid IN (fn,closing,legacy) AND (a.is_grantable OR
        (a.grantee NOT IN ('postgres'::regrole,'authenticated'::regrole)
          AND NOT (p.oid=fn AND a.grantee='service_role'::regrole))))
    OR NOT has_function_privilege('authenticated',fn,'EXECUTE')
    OR NOT has_function_privilege('authenticated',closing,'EXECUTE')
    OR NOT has_function_privilege('service_role',fn,'EXECUTE') THEN
    RAISE EXCEPTION 'Definición o permisos sin revisar para el cierre idempotente';
  END IF;

  ddl:=replace(ddl,'  v_mov_count INTEGER;', E'  v_mov_count INTEGER;\n  v_keep_closing_rows boolean := false;');
  ddl:=replace(ddl,'  INSERT INTO public.polizas (',$body$  -- Después de validar la autoridad, el periodo, las cuentas, importes y conciliaciones.
  IF v_existing_company=p_company_id AND v_existing_per=13 AND v_existing_ej=v_ejercicio
    AND v_existing_origin='CIERRE_ANUAL' AND v_existing_tipo='DIARIO' AND v_existing_review_status='APROBADA'
    AND p_cfdi_ids IS NULL AND cardinality(p_cfdi_uuids)=0 AND p_deductible_pct IS NULL
    AND cardinality(v_comp_line_ids)=0 AND cardinality(v_comp_mov_ids)=v_mov_count
    AND p_poliza=jsonb_build_object('id',v_poliza_id,'tipo','DIARIO','fecha',v_ejercicio::text||'-12-31',
      'ejercicio',v_ejercicio,'periodo',13,'origin','CIERRE_ANUAL','systemJobKey','CIERRE_ANUAL:'||v_ejercicio,
      'concepto',v_concepto) THEN
    IF EXISTS (SELECT FROM public.polizas p WHERE p.id=v_poliza_id AND p.company_id=p_company_id
      AND p.system_job_key=v_system_job_key AND p.fecha=v_fecha AND p.concepto=v_concepto
      AND p.cfdi_uuid IS NULL AND p.reversed_poliza_id IS NULL)
      AND NOT EXISTS (SELECT FROM public.poliza_cfdis WHERE poliza_id=v_poliza_id)
      AND NOT EXISTS (SELECT FROM public.cfdi_documents WHERE poliza_id=v_poliza_id) THEN
      -- Comparación completa de ambas direcciones. El JSON debe tener exactamente los
      -- cinco campos de la migración 45. Una columna adicional con valor obliga a reescribir.
      SELECT count(*)=v_mov_count AND count(DISTINCT pos)=v_mov_count AND min(pos)=1 AND max(pos)=v_mov_count
        AND bool_and(canonical IS TRUE) AND p_movements=jsonb_agg(payload ORDER BY pos)
      INTO v_keep_closing_rows
      FROM (
        SELECT m.line_position AS pos,
          m.account_code IS NOT DISTINCT FROM a.code AND m.account_name IS NOT DISTINCT FROM a.name
          AND m.referencia='CIERRE-13' AND m.concepto<>'' AND a.is_affectable
          AND jsonb_strip_nulls(to_jsonb(m)-ARRAY['id','poliza_id','account_id','account_code','account_name',
            'referencia','concepto','cargo','abono','line_position'])='{}'::jsonb AS canonical,
          jsonb_build_object('accountId',m.account_id,'referencia',m.referencia,'concepto',m.concepto,
            'cargo',m.cargo,'abono',m.abono) AS payload
        FROM public.poliza_movements m
        JOIN public.accounts a ON a.id=m.account_id AND a.company_id=p_company_id
        WHERE m.poliza_id=v_poliza_id
        FOR SHARE OF m,a
      ) AS previous;
    END IF;
  END IF;

  INSERT INTO public.polizas ($body$);
  ddl:=replace(ddl,'  DELETE FROM public.poliza_movements WHERE poliza_id = v_poliza_id;',
    $body$  IF v_keep_closing_rows IS NOT TRUE THEN
  DELETE FROM public.poliza_movements WHERE poliza_id = v_poliza_id;$body$);
  ddl:=replace(ddl,'  IF p_cfdi_ids IS NOT NULL AND coalesce(array_length(p_cfdi_ids, 1), 0) > 0 THEN',
    $body$  END IF;

  IF p_cfdi_ids IS NOT NULL AND coalesce(array_length(p_cfdi_ids, 1), 0) > 0 THEN$body$);
  EXECUTE ddl;
  IF md5(replace(pg_get_functiondef(fn),chr(13),'')) IS DISTINCT FROM '6514f6e411c87ee02938acabdf9a896d' THEN
    RAISE EXCEPTION 'Definición final del cierre sin verificar';
  END IF;
END $idempotent$;
