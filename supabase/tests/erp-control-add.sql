-- Sólo datos ficticios y respuestas simuladas, sin credenciales o servicios remotos.
BEGIN;
DO $test$
DECLARE
  actor uuid:=gen_random_uuid(); helper uuid:=gen_random_uuid();
  co text:='exam_'||actor; doc text:=co||'d'; pol text:=co||'p'; u text:=upper(gen_random_uuid()::text);
  token text; receipt jsonb:='{"status":"VIGENTE","code":"S - OK"}';
  owner_claims text:=jsonb_build_object('sub',actor,'role','authenticated')::text;
BEGIN
  INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test'),(helper,helper||'@example.test');
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'QA',actor);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,actor,co,'Prueba ADD','XAXX010101001','601','64000');
  INSERT INTO public.workspace_members(id,workspace_id,user_id,email,role,invited_by,status,access_scope)
    VALUES(co||'aux',co,helper,helper||'@example.test','AUXILIAR',actor,'ACTIVO','ALL_COMPANIES');
  PERFORM set_config('request.jwt.claims',owner_claims,true);
  UPDATE public.sat_throttle SET rollout_all=false;
  INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,origin,review_status)
    VALUES(pol||'legacy',co,'INGRESO',2,'2026-10-07',2026,10,'Flujo anterior','ADD_AUTO','APROBADA');
  INSERT INTO public.erp27_pilot VALUES(co);
  IF NOT EXISTS(SELECT FROM public.polizas p WHERE p.id=pol||'legacy' AND p.review_status='APROBADA'
    AND p.approved_by IS NULL AND p.approved_at IS NULL) THEN RAISE EXCEPTION 'Se alteró el flujo fuera del piloto'; END IF;
  INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,origin,review_status,approved_by,approved_at)
    VALUES(pol,co,'INGRESO',1,'2026-10-08',2026,10,'Prueba','ADD_AUTO','APROBADA','Prueba',now());
  IF NOT EXISTS(SELECT FROM public.polizas p WHERE p.id=pol AND p.review_status='BORRADOR'
    AND p.approved_by IS NULL AND p.approved_at IS NULL) THEN RAISE EXCEPTION 'Propuesta aprobada en alta'; END IF;
  INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,fecha_pago,tipo_comprobante,direction,emisor_rfc,
    emisor_nombre,receptor_rfc,receptor_nombre,concepto_principal,xml_raw,poliza_id)
    VALUES(doc,co,u,'2026-11-03','2026-10-08','P','EMITIDO','XAXX010101001','QA','CCC010101CC1','QA',
    'Cobro','<Comprobante><Pago FechaPago="2026-10-08" MonedaP="MXN" Monto="10"/></Comprobante>',pol);
  IF has_function_privilege('authenticated','public.sat_prepare_manual(text,text,text)','execute')
      OR has_function_privilege('anon','public.sat_confirm_manual(text,text,text,text,jsonb)','execute')
    THEN RAISE EXCEPTION 'Acceso a escritura de evidencia'; END IF;
  PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
  -- Sin ninguno de los dos pilotos, validar el comprobante no crea historial ni vigilancia.
  DELETE FROM public.erp27_pilot WHERE company_id=co;
  token:=public.sat_prepare_manual(co,doc,u);
  IF token<>'manual' OR NOT public.sat_confirm_manual(co,doc,u,token,receipt)
    OR NOT EXISTS(SELECT FROM public.cfdi_documents d WHERE d.id=doc AND d.status_sat='VIGENTE')
    OR EXISTS(SELECT FROM public.sat_watch w WHERE w.company_id=co)
    OR EXISTS(SELECT FROM public.sat_checks s WHERE s.company_id=co) THEN
    RAISE EXCEPTION 'La consulta manual cambió el alcance de una empresa ajena al piloto';
  END IF;
  INSERT INTO public.erp27_pilot VALUES(co);
  token:=public.sat_prepare_manual(co,doc,u);
  IF token<>'manual' OR NOT public.sat_confirm_manual(co,doc,u,token,receipt)
    OR EXISTS(SELECT FROM public.sat_watch w WHERE w.doc=co||'d') THEN RAISE EXCEPTION 'Se habilitó vigilancia fuera de alcance'; END IF;
  INSERT INTO public.sat_pilot VALUES(co);
  token:=public.sat_prepare_manual(co,doc,u);
  BEGIN
    PERFORM public.sat_confirm_manual(co,doc,u,token,receipt||'{"code":"N - 601"}');
    RAISE EXCEPTION 'Código SAT negativo aceptado';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'SAT_RESPONSE' THEN RAISE; END IF; END;
  IF NOT EXISTS(SELECT FROM public.sat_close_pending(co,2026,10)) THEN RAISE EXCEPTION 'Cierre aceptó consulta inconclusa'; END IF;
  IF NOT public.sat_confirm_manual(co,doc,u,token,receipt) THEN RAISE EXCEPTION 'No se guardó la consulta'; END IF;
  IF EXISTS(SELECT FROM public.sat_close_pending(co,2026,10))
    OR (SELECT count(*) FROM public.sat_checks s WHERE s.doc=co||'d' AND s.source='manual')<>2 THEN
    RAISE EXCEPTION 'Falta evidencia'; END IF;
  BEGIN
    PERFORM public.sat_confirm_manual(co,doc,u,token,receipt);
    RAISE EXCEPTION 'Confirmación repetida';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'SAT_ATTEMPT' THEN RAISE; END IF; END;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',helper,'role','authenticated')::text,true);
  PERFORM public.transition_poliza_review_status_atomic(co,pol,'REVISADA');
  BEGIN
    PERFORM public.transition_poliza_review_status_atomic(co,pol,'APROBADA');
    RAISE EXCEPTION 'Auxiliar aprobó';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'UNAUTHORIZED_REVIEW%' THEN RAISE; END IF; END;
  PERFORM set_config('request.jwt.claims',owner_claims,true);
  UPDATE public.sat_watch w SET checked_at=now()-interval '25 hours' WHERE w.doc=co||'d';
  IF NOT EXISTS(SELECT FROM public.sat_close_pending(co,2026,10)) THEN RAISE EXCEPTION 'Cierre omitió vigencia'; END IF;
  BEGIN
    PERFORM public.transition_poliza_review_status_atomic(co,pol,'APROBADA');
    RAISE EXCEPTION 'Vigencia expirada';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'Verifica la vigencia%' THEN RAISE; END IF; END;
  PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
  token:=public.sat_prepare_manual(co,doc,u);
  PERFORM public.sat_confirm_manual(co,doc,u,token,receipt);
  PERFORM set_config('request.jwt.claims',owner_claims,true);
  PERFORM public.transition_poliza_review_status_atomic(co,pol,'APROBADA');
  IF NOT EXISTS(SELECT FROM public.polizas p WHERE p.id=pol AND p.review_status='APROBADA'
    AND p.approved_by=actor::text AND p.approved_at IS NOT NULL) THEN RAISE EXCEPTION 'Falta constancia'; END IF;
  PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
  token:=public.sat_prepare_manual(co,doc,u);
  IF NOT EXISTS(SELECT FROM public.sat_close_pending(co,2026,10)) THEN RAISE EXCEPTION 'Se usó una respuesta anterior'; END IF;
  PERFORM public.sat_confirm_manual(co,doc,u,token,receipt||'{"status":"CANCELADO"}');
  IF NOT EXISTS(SELECT FROM public.cfdi_documents d WHERE d.id=doc AND d.status_sat='CANCELADO'
      AND d.poliza_id=pol) THEN RAISE EXCEPTION 'Cancelación incorrecta'; END IF;
END $test$;
ROLLBACK;
