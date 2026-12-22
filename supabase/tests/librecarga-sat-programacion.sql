-- Sin conexión al puente ni certificado utilizable. Nunca ejecutar tareas de red.
BEGIN;
DO $qa$
DECLARE
  actor uuid:=gen_random_uuid(); co text:='qa_'||actor;
  other_co text:='otra_'||actor;
  cfdi text:=upper(gen_random_uuid()::text); ticket public.sat_meta_jobs;
  stamp timestamptz:=now()-interval '10 minutes'; claimed record;
  yr int:=extract(year from now() AT TIME ZONE 'America/Mexico_City');
  service text:='{"role":"service_role"}'; batch jsonb;
BEGIN
  INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test');
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Prueba',actor);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,actor,co,'Prueba','XEXX010101001','601','64000'),
          (other_co,actor,co,'Otra empresa','AAA010101AAA','601','64000');
  INSERT INTO public.fiel_credentials(company_id,rfc_titular,nombre_titular,numero_serie,valid_from,valid_to,
    sha1_fingerprint,cer_base64,key_base64,private_key_pem,has_private_key,auto_sync_enabled,encryption_version)
    VALUES(co,'XEXX010101001','QA','0000','2020-01-01','2099-01-01','qa','qa','qa','ENC:v1:AAAAAAAAAAAAAAAA:AAAA',true,true,'aes-256-gcm-v1');
  INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,
    receptor_rfc,receptor_nombre,concepto_principal,moneda,tipo_cambio,total,xml_raw,status_sat)
    VALUES(co,co,cfdi,make_date(yr,1,1),'I','RECIBIDO','CCC010101CC1','Prueba','XEXX010101001',
      'Cliente','Prueba','MXN',1,10,'<qa/>','VIGENTE'),
      (other_co,other_co,upper(gen_random_uuid()::text),make_date(yr,1,1),'I','RECIBIDO','CCC010101CC1','Prueba','AAA010101AAA',
       'Otro cliente','Prueba','MXN',1,20,'<qa/>','VIGENTE');
  UPDATE public.sat_throttle SET rollout_all=false;
  PERFORM public.sat_enroll();
  IF EXISTS(SELECT FROM public.sat_watch) OR EXISTS(SELECT FROM public.sat_meta_jobs)
     OR EXISTS(SELECT FROM public.sat_close_pending(co,yr,1)) THEN RAISE EXCEPTION 'Alta antes del piloto'; END IF;
  IF has_table_privilege('authenticated','public.sat_pilot','INSERT') OR has_table_privilege('anon','public.sat_pilot','SELECT')
    THEN RAISE EXCEPTION 'Acceso al piloto'; END IF;
  INSERT INTO public.sat_pilot(company_id) VALUES(co);
  PERFORM public.sat_enroll();
  IF EXISTS(SELECT FROM public.sat_watch WHERE company_id=other_co)
     OR EXISTS(SELECT FROM public.sat_close_pending(other_co,yr,1))
     OR NOT EXISTS(SELECT FROM public.sat_close_pending(co,yr,1)) THEN RAISE EXCEPTION 'Alcance del piloto'; END IF;
  UPDATE public.sat_throttle SET rollout_all=true;
  PERFORM public.sat_enroll();
  PERFORM public.sat_enroll();
  SELECT * INTO STRICT ticket FROM public.sat_claim_meta();
  IF ticket.company_id<>co OR ticket.direction<>'RECIBIDOS' OR EXISTS(SELECT FROM public.sat_claim_meta())
    THEN RAISE EXCEPTION 'Reclamo duplicado'; END IF;
  UPDATE public.sat_meta_jobs SET started_at=stamp WHERE id=ticket.id;
  batch:=jsonb_build_array(jsonb_build_object('uuid',cfdi,'status','VIGENTE'));
  IF public.sat_apply_metadata(ticket.id,ticket.lease,batch)<>1 THEN RAISE EXCEPTION 'Falta coincidencia'; END IF;
  IF public.sat_apply_metadata(ticket.id,ticket.lease,batch)<>0 THEN RAISE EXCEPTION 'Metadatos repetidos'; END IF;
  IF EXISTS(SELECT FROM public.sat_close_pending(co,yr,1)) THEN RAISE EXCEPTION 'Evidencia incompleta'; END IF;
  IF has_function_privilege('authenticated','public.sat_claim_check()','EXECUTE')
     OR has_table_privilege('authenticated','public.sat_watch','UPDATE')
     OR has_table_privilege('anon','public.sat_checks','SELECT') THEN RAISE EXCEPTION 'Rol inapropiado'; END IF;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  INSERT INTO public.period_locks(company_id,ejercicio,periodo,is_locked) VALUES(co,yr,1,true);
  PERFORM set_config('request.jwt.claims',service,true);
  -- La cola es global. Adelantar solo el caso de prueba frente a otros CFDI vencidos en este lote.
  UPDATE public.sat_watch SET due=stamp WHERE doc=co;
  SELECT * INTO STRICT claimed FROM public.sat_claim_check();
  IF claimed.doc<>co OR claimed.company_id<>co THEN RAISE EXCEPTION 'Se reclamó otro CFDI'; END IF;
  PERFORM public.sat_finish_check(co,co,claimed.lease,'{"error":"saturated"}');
  IF NOT EXISTS(SELECT FROM public.sat_watch WHERE doc=co AND attempts=1 AND due>now()
      AND verified='VIGENTE' AND checked_at=stamp) OR
     NOT EXISTS(SELECT FROM public.sat_throttle WHERE next_slot>=now()+interval '15 minutes')
    THEN RAISE EXCEPTION 'Se perdió el último estado confirmado'; END IF;
  UPDATE public.sat_throttle SET next_slot=now();
  UPDATE public.sat_watch SET due=stamp WHERE doc=co;
  SELECT * INTO STRICT claimed FROM public.sat_claim_check();
  IF claimed.doc<>co OR claimed.company_id<>co THEN RAISE EXCEPTION 'Se reclamó otro CFDI'; END IF;
  PERFORM public.sat_finish_check(co,co,claimed.lease,'{"status":"VIGENTE","cancellation":"En proceso"}');
  IF NOT EXISTS(SELECT FROM public.sat_watch WHERE doc=co AND due=now()+interval '6 hours')
    THEN RAISE EXCEPTION 'Cancelación pendiente sin seguimiento'; END IF;
  UPDATE public.sat_throttle SET next_slot=now();
  UPDATE public.sat_watch SET due=stamp WHERE doc=co;
  SELECT * INTO STRICT claimed FROM public.sat_claim_check();
  IF claimed.doc<>co OR claimed.company_id<>co THEN RAISE EXCEPTION 'Se reclamó otro CFDI'; END IF;
  PERFORM public.sat_finish_check(co,co,claimed.lease,'{"status":"CANCELADO"}');
  IF NOT EXISTS (SELECT FROM public.cfdi_documents WHERE id=co AND status_sat='CANCELADO' AND total=10) OR
     NOT EXISTS (SELECT FROM public.period_locks WHERE company_id=co AND is_locked)
    THEN RAISE EXCEPTION 'No se conservó el cierre'; END IF;
  IF NOT EXISTS (SELECT FROM public.sat_watch WHERE company_id=other_co AND doc=other_co
      AND lease IS NULL AND checked_at IS NULL AND attempts=0 AND due=now())
    THEN RAISE EXCEPTION 'Se alteró la cola de la otra empresa'; END IF;
  UPDATE public.sat_watch SET checked_at=now()-interval '25 hours' WHERE doc=co;
  IF NOT EXISTS(SELECT FROM public.sat_close_pending(co,yr,13)) THEN RAISE EXCEPTION 'Verificación caducada'; END IF;
END $qa$;
ROLLBACK;
