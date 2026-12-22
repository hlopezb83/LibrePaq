-- Contrato sin sobrecargas. Las versiones anteriores siguen disponibles para clientes históricos.
CREATE FUNCTION public.erp_close_year(
  p_company_id text, p_ejercicio integer, p_poliza jsonb, p_movements jsonb, p_switch_to_period_13 boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  prev public.polizas%rowtype;
  job text := 'CIERRE_ANUAL:' || p_ejercicio;
  entry_id text;
  result jsonb;
BEGIN
  IF public.lc_customer_actor() IS NOT TRUE OR public.has_company_role(p_company_id,'CONTADOR') IS NOT TRUE
    OR NOT EXISTS(SELECT FROM public.user_profiles WHERE id=auth.uid()::text AND status='ACTIVO') THEN
    RAISE EXCEPTION 'Se requiere contador de la empresa' USING ERRCODE='42501';
  END IF;
  IF p_ejercicio IS NULL OR p_ejercicio NOT BETWEEN 2000 AND 2100 OR p_switch_to_period_13 IS NULL
    OR jsonb_typeof(p_poliza) IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_movements) IS DISTINCT FROM 'array' OR jsonb_array_length(p_movements)<2 THEN
    RAISE EXCEPTION 'Datos de cierre incompletos';
  END IF;
  -- El mismo orden en todos los cierres. También cubre el alta inicial del candado.
  LOCK TABLE public.period_locks IN SHARE MODE;
  PERFORM 1 FROM public.companies WHERE id=p_company_id FOR UPDATE;
  IF NOT FOUND OR public.has_company_role(p_company_id,'CONTADOR') IS NOT TRUE
    OR public.lc_customer_actor() IS NOT TRUE THEN
    RAISE EXCEPTION 'Empresa sin acceso' USING ERRCODE='42501';
  END IF;
  IF public.is_period_locked(p_company_id,p_ejercicio,13) IS NOT FALSE THEN
    RAISE EXCEPTION 'PERIOD_LOCKED: periodo 13 cerrado';
  END IF;
  IF EXISTS (SELECT FROM jsonb_array_elements(p_movements) m
    WHERE jsonb_typeof(m)<>'object'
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
  -- Un cierre anterior debe ser inequívoco. No borrar ajustes de valuación ni pólizas ajenas.
  FOR prev IN SELECT * FROM public.polizas WHERE company_id=p_company_id AND ejercicio=p_ejercicio
    AND periodo=13 AND (system_job_key=job OR upper(origin)='CIERRE_ANUAL'
      OR concepto ILIKE 'Póliza de Cierre Anual%') FOR UPDATE
  LOOP
    IF entry_id IS NOT NULL OR prev.system_job_key IS DISTINCT FROM job OR prev.origin IS DISTINCT FROM 'CIERRE_ANUAL'
      OR prev.tipo<>'DIARIO' OR prev.cfdi_uuid IS NOT NULL OR prev.reversed_poliza_id IS NOT NULL
      OR EXISTS (SELECT FROM public.poliza_movements m WHERE m.poliza_id=prev.id AND m.referencia='CIERRE-USD-13')
      OR EXISTS (SELECT FROM public.bank_statement_matches b WHERE b.poliza_id=prev.id OR b.movement_id IN
        (SELECT id FROM public.poliza_movements WHERE poliza_id=prev.id))
      OR EXISTS (SELECT FROM public.bank_statement_lines WHERE matched_movement_id IN
        (SELECT id FROM public.poliza_movements WHERE poliza_id=prev.id)) THEN
      RAISE EXCEPTION 'Revisar cierre anterior y sus vínculos antes de sustituirlo';
    END IF;
    entry_id := prev.id;
  END LOOP;
  entry_id := coalesce(entry_id, 'pol_'||gen_random_uuid()::text);
  result := public.upsert_poliza_atomic(p_company_id, jsonb_build_object(
    'id',entry_id,'tipo','DIARIO','fecha',p_ejercicio::text||'-12-31','ejercicio',p_ejercicio,
    'periodo',13,'origin','CIERRE_ANUAL','systemJobKey',job,
    'concepto',coalesce(nullif(trim(p_poliza->>'concepto'),''),'Cierre anual '||p_ejercicio)),p_movements);
  IF NOT EXISTS (SELECT FROM public.polizas WHERE company_id=p_company_id AND id=entry_id
      AND periodo=13 AND ejercicio=p_ejercicio AND system_job_key=job) THEN
    RAISE EXCEPTION 'No se comprobó el cierre anual';
  END IF;
  IF p_switch_to_period_13 THEN
    UPDATE public.companies SET current_year=p_ejercicio,current_period=13 WHERE id=p_company_id;
  END IF;
  RETURN jsonb_build_object('closed',true,'polizaId',entry_id,'companyId',p_company_id,
    'folio',result->'folio','ejercicio',p_ejercicio,'periodo',13,
    'switchedToPeriod13',p_switch_to_period_13,'reviewStatus',result->'reviewStatus');
END;
$$;
REVOKE ALL ON FUNCTION public.erp_close_year(text,integer,jsonb,jsonb,boolean) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.erp_close_year(text,integer,jsonb,jsonb,boolean) TO authenticated;
