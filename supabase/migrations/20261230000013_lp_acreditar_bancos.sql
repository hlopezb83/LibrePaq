-- RPC autenticada. No aceptar empresa, moneda, estado, actor ni marcas de tiempo en el cuerpo.
CREATE FUNCTION public.bank_registry_accredit(p_company text,p_id text,p_data jsonb)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  a public.accounts; old_entry public.bank_registry_entries;
  institution text:=upper(regexp_replace(btrim(p_data->>'bank'),' +',' ','g'));
  ending text:=p_data->>'last4'; source_id uuid;
  first_day date; last_day date; catalog jsonb;
BEGIN
  IF p_data-ARRAY['version','reason','accountId','bank','last4','bankId','validFrom','validTo']<>'{}'
    OR jsonb_typeof(p_data->'bank') IS DISTINCT FROM 'string'
    OR length(institution) NOT BETWEEN 2 AND 60 OR institution !~ '^[[:alpha:]][[:alpha:] .&-]+$'
    OR jsonb_typeof(p_data->'last4') IS DISTINCT FROM 'string' OR ending !~ '^[0-9]{4}$'
    THEN RAISE EXCEPTION 'Indica el nombre del banco y solo los cuatro dígitos de terminación.'; END IF;
  IF coalesce(p_data->>'validFrom','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
     OR (p_data->>'validTo') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    THEN RAISE EXCEPTION 'Indica la vigencia en formato AAAA-MM-DD.'; END IF;
  BEGIN
    first_day:=(p_data->>'validFrom')::date;
    last_day:=(p_data->>'validTo')::date;
  EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
    RAISE EXCEPTION 'Fecha de vigencia inválida.';
  END;
  IF last_day<first_day THEN RAISE EXCEPTION 'La vigencia final debe ser igual o posterior al inicio.'; END IF;

  SELECT * INTO a FROM public.accounts WHERE company_id=p_company AND id=p_id FOR UPDATE;
  IF NOT FOUND OR NOT public.bank_registry_is_bank(a) OR public.bank_registry_generic(a.code)
    OR NOT a.is_affectable OR a.type<>'ACTIVO' OR a.nature<>'DEUDORA' OR a.currency NOT IN ('USD','MXN')
    THEN RAISE EXCEPTION 'Selecciona un auxiliar bancario real, deudor y afectable de la empresa. Los genéricos 001 y 002 quedan reservados.'; END IF;
  IF p_data->>'bankId' IS NOT NULL THEN
    IF a.code !~ '^102([.-]|$)' OR p_data->>'bankId' !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
      THEN RAISE EXCEPTION 'LibreCarga requiere un origen del catálogo y un código bancario 102.'; END IF;
    source_id:=(p_data->>'bankId')::uuid;
    catalog:=public.bank_registry_sources(p_company);
    IF NOT EXISTS(SELECT FROM jsonb_array_elements(catalog) b WHERE b->>'bankId'=source_id::text
         AND b->>'bank'=institution AND b->>'last4'=ending AND b->>'currency'=a.currency)
      OR EXISTS(SELECT FROM jsonb_array_elements(catalog) b WHERE b->>'bankId'<>source_id::text
         AND b->>'bank'=institution AND b->>'last4'=ending AND b->>'currency'=a.currency)
      THEN RAISE EXCEPTION 'Comprueba el origen, banco, terminación y moneda en el catálogo vigente de LibreCarga.'; END IF;
  END IF;
  IF EXISTS(SELECT FROM public.lc_mappings m WHERE m.company_id=p_company AND m.account_id=p_id
      AND m.key IS DISTINCT FROM 'bank:'||source_id)
    OR EXISTS(SELECT FROM public.erp27_bank_evidence e WHERE e.company_id=p_company AND e.account_id=p_id
      AND (e.payload->>'bankId' IS DISTINCT FROM source_id::text OR e.starts<first_day OR e.ends>last_day))
    THEN RAISE EXCEPTION 'La acreditación es incompatible con la equivalencia o evidencia previa del auxiliar.'; END IF;
  SELECT * INTO old_entry FROM public.bank_registry_entries WHERE company_id=p_company AND account_id=p_id;
  IF FOUND THEN
    IF (old_entry.bank,old_entry.last4,old_entry.currency) IS DISTINCT FROM (institution,ending,a.currency)
      OR (old_entry.bank_id IS NOT NULL AND old_entry.bank_id IS DISTINCT FROM source_id)
      THEN RAISE EXCEPTION 'El auxiliar tiene una identidad bancaria previa. No se puede reemplazar su historia.'; END IF;
    IF NOT old_entry.suspended AND old_entry.valid_from=first_day
      AND old_entry.valid_to IS NOT DISTINCT FROM last_day AND old_entry.bank_id IS NOT DISTINCT FROM source_id
      THEN RAISE EXCEPTION 'El auxiliar ya tiene esa acreditación.'; END IF;
    IF first_day>old_entry.valid_from OR (last_day IS NOT NULL AND
       (old_entry.valid_to IS NULL OR last_day<old_entry.valid_to)) THEN
      IF EXISTS(SELECT FROM public.poliza_movements m JOIN public.polizas j ON j.id=m.poliza_id
          WHERE j.company_id=p_company AND m.account_id=p_id AND
           (public.lc_posting_day(j.fecha,j.ejercicio,j.periodo)<first_day
            OR public.lc_posting_day(j.fecha,j.ejercicio,j.periodo)>last_day))
        OR EXISTS(SELECT FROM public.bank_statement_lines b WHERE b.company_id=p_company AND b.account_id=p_id
          AND ((b.fecha AT TIME ZONE 'UTC')::date<first_day OR (b.fecha AT TIME ZONE 'UTC')::date>last_day))
        THEN RAISE EXCEPTION 'No reduzcas la vigencia sobre partidas existentes. Revisa su historial.'; END IF;
    END IF;
  END IF;
  INSERT INTO public.bank_registry_entries(company_id,account_id,bank,last4,currency,bank_id,valid_from,valid_to)
    VALUES(p_company,p_id,institution,ending,a.currency,source_id,first_day,last_day)
    ON CONFLICT(company_id,account_id) DO UPDATE SET bank_id=excluded.bank_id,
      valid_from=excluded.valid_from,valid_to=excluded.valid_to,suspended=false;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'Ya existe un auxiliar para ese origen o para el mismo banco, terminación y moneda.';
END $$;
REVOKE ALL ON FUNCTION public.bank_registry_accredit(text,text,jsonb)
  FROM PUBLIC,anon,authenticated,service_role,authenticator;

CREATE FUNCTION public.bank_registry(p_company text,p_action text DEFAULT 'list',p_payload jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  note text:=btrim(p_payload->>'reason'); acct text:=p_payload->>'accountId';
  previous jsonb; current_entry jsonb; revision integer;
BEGIN
  IF auth.uid() IS NULL OR public.has_company_role(p_company,'CLIENTE_LECTURA') IS NOT TRUE
    THEN RAISE EXCEPTION 'No tienes acceso a esta empresa.' USING ERRCODE='42501'; END IF;
  IF p_action='list' THEN
    RETURN public.bank_registry_snapshot(p_company,public.bank_registry_manager(p_company));
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('activate','accredit','suspend')
    OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_payload->'version') IS DISTINCT FROM 'number'
    OR p_payload->>'version' !~ '^[0-9]{1,10}$'
    THEN RAISE EXCEPTION 'Actualiza el padrón antes de confirmar la acción.'; END IF;
  IF jsonb_typeof(p_payload->'reason') IS DISTINCT FROM 'string' OR length(note) NOT BETWEEN 8 AND 300
    OR note ~ '[[:cntrl:]]' OR regexp_replace(note,'[^0-9]','','g') ~ '[0-9]{10}'
    THEN RAISE EXCEPTION 'Indica un motivo de 8 a 300 caracteres sin números de cuenta completos.'; END IF;
  IF p_action<>'activate' AND (jsonb_typeof(p_payload->'accountId') IS DISTINCT FROM 'string' OR btrim(acct)='')
    THEN RAISE EXCEPTION 'Selecciona el auxiliar bancario.'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('bank_registry:'||p_company,0));
  IF public.bank_registry_manager(p_company) IS NOT TRUE
    THEN RAISE EXCEPTION 'Se requiere un contador autorizado de esta empresa.' USING ERRCODE='42501'; END IF;
  INSERT INTO public.bank_registry_settings(company_id) VALUES(p_company) ON CONFLICT DO NOTHING;
  UPDATE public.bank_registry_settings SET version=version+1
    WHERE company_id=p_company AND version::text=p_payload->>'version' RETURNING version INTO revision;
  IF NOT FOUND THEN RAISE EXCEPTION 'El padrón cambió. Actualiza y vuelve a confirmar.'; END IF;
  SELECT to_jsonb(e) INTO previous FROM public.bank_registry_entries e
    WHERE e.company_id=p_company AND e.account_id=acct;
  CASE p_action
    WHEN 'activate' THEN
      IF p_payload-ARRAY['version','reason']<>'{}' THEN RAISE EXCEPTION 'Revisa los datos de activación.'; END IF;
      UPDATE public.bank_registry_settings SET active=true WHERE company_id=p_company AND NOT active;
      IF NOT FOUND THEN RAISE EXCEPTION 'El padrón ya está activo.'; END IF;
    WHEN 'suspend' THEN
      IF p_payload-ARRAY['version','reason','accountId']<>'{}' THEN RAISE EXCEPTION 'Revisa los datos de suspensión.'; END IF;
      UPDATE public.bank_registry_entries SET suspended=true
        WHERE company_id=p_company AND account_id=acct AND NOT suspended;
      IF NOT FOUND THEN RAISE EXCEPTION 'Selecciona un auxiliar acreditado de esta empresa.'; END IF;
    WHEN 'accredit' THEN PERFORM public.bank_registry_accredit(p_company,acct,p_payload);
  END CASE;
  SELECT to_jsonb(e) INTO current_entry FROM public.bank_registry_entries e
    WHERE e.company_id=p_company AND e.account_id=acct;
  INSERT INTO public.bank_registry_history(company_id,version,actor,action,reason,account_id,previous_entry,next_entry)
    VALUES(p_company,revision,auth.uid(),p_action,note,acct,previous,current_entry);
  RETURN public.bank_registry_snapshot(p_company,true);
END $$;
REVOKE ALL ON FUNCTION public.bank_registry(text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role,authenticator;
GRANT EXECUTE ON FUNCTION public.bank_registry(text,text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
