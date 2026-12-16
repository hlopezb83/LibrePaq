-- Ocho REP emitidos el 2 de diciembre. Siete cobros del 27 de noviembre y uno del 2.
-- En CI se usan UUID e importes sintéticos. Ninguna conexión externa.
BEGIN;
DO $test$
DECLARE
  actor uuid:=gen_random_uuid(); org uuid:=gen_random_uuid(); co text:='watch_'||org;
  h text:=encode(sha256(convert_to(org::text,'UTF8')),'hex');
  fiscal text; payment_day date; pos int; journal text; event_id uuid; receipt jsonb;
  job uuid:=gen_random_uuid(); token uuid:=gen_random_uuid(); claimed record;
  statuses jsonb; original numeric; changed boolean;
BEGIN
  INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test');
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Prueba',actor);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,actor,co,'Prueba SAT','XEXX010101001','601','64000');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  PERFORM public.lc_set_enabled(co,true);
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash) VALUES(co,org,'XEXX010101001','2026-01-01',h);
  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,initial_balance)
    VALUES(co||'ar',co,'105-01','Clientes','ACTIVO','DEUDORA',1,true,'105.01',0),
      (co||'bank',co,'102-01-001','Banco','ACTIVO','DEUDORA',1,true,'102.01',0);
  INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,'role:receivable',co||'ar'),(co,'bank:test',co||'bank');
  FOR pos IN 137..144 LOOP
    fiscal:=upper(gen_random_uuid()::text);
    payment_day:=CASE WHEN pos=141 THEN '2026-12-02'::date ELSE '2026-11-27'::date END;
    event_id:=gen_random_uuid();
    receipt:=jsonb_build_object('org',org,'id',event_id,'kind','receipt','source','payment'||pos,'version',1,
      'data',jsonb_build_object('date',payment_day,'amount',pos,'currency','MXN','rate',1,'reference','Pago '||pos,'state','active','bankId','test'));
    PERFORM public.lc_receive(h,receipt);
    journal:=public.lc_review(co,event_id,'approve',NULL,jsonb_build_object('fecha',payment_day,'tipo','INGRESO'),
      jsonb_build_array(jsonb_build_object('accountId',co||'bank','cargo',pos,'abono',0),
        jsonb_build_object('accountId',co||'ar','cargo',0,'abono',pos)))->>'poliza_id';
    IF journal IS NULL THEN RAISE EXCEPTION 'Falta póliza %',pos; END IF;
    INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,
      receptor_rfc,receptor_nombre,concepto_principal,moneda,tipo_cambio,total,xml_raw,fecha_pago,poliza_id,status_sat)
    VALUES(co||pos,co,fiscal,'2026-12-02','P','EMITIDO','XEXX010101001','Prueba','CCC010101CC1',
      'Cliente','REP '||pos,'MXN',1,pos,'<qa/>',payment_day::text,journal,'VIGENTE');
    INSERT INTO public.lc_proposals(id,company_id,kind,source,version,digest,data,status)
      VALUES(gen_random_uuid(),co,'rep','rep'||pos,1,'test',jsonb_build_object('state','cancelled','uuid',fiscal),'pending');
    IF NOT EXISTS(SELECT FROM public.lc_proposals WHERE company_id=co AND source='rep'||pos AND status='blocked'
        AND reason LIKE 'La baja fiscal afecta%') THEN RAISE EXCEPTION 'Baja sin protección bancaria %',pos; END IF;
  END LOOP;
  DELETE FROM public.lc_mappings WHERE company_id=co AND key='bank:test';
  IF public.lc_receive(h,receipt||jsonb_build_object('id',gen_random_uuid(),'source','duplicate'))->>'status' IS DISTINCT FROM 'blocked'
    THEN RAISE EXCEPTION 'Depósito duplicado sin mapeo'; END IF;
  SELECT sum(cargo) INTO original FROM public.poliza_movements m JOIN public.polizas p ON m.poliza_id=p.id
    WHERE p.company_id=co AND m.account_code='102-01-001';
  IF original IS DISTINCT FROM 1124 THEN RAISE EXCEPTION 'Saldo inicial incorrecto'; END IF;
  -- La vigilancia debe funcionar incluso con el puente desactivado.
  UPDATE public.lc_links SET active=false WHERE company_id=co;
  PERFORM public.lc_set_enabled(co,false);
  PERFORM public.sat_enroll();
  INSERT INTO public.sat_meta_jobs(id,company_id,direction,year,lease,started_at) VALUES(job,co,'EMITIDOS',2026,token,now());
  SELECT jsonb_agg(jsonb_build_object('uuid',uuid,'status','CANCELADO')) INTO statuses FROM public.cfdi_documents WHERE company_id=co;
  PERFORM public.sat_apply_metadata(job,token,statuses);
  IF (SELECT count(*) FROM public.sat_watch WHERE company_id=co AND priority=2)<>8 OR
    EXISTS(SELECT FROM public.cfdi_documents WHERE company_id=co AND status_sat<>'VIGENTE') THEN RAISE EXCEPTION 'Cambio sin confirmar'; END IF;
  BEGIN
    INSERT INTO public.period_locks(company_id,ejercicio,periodo,is_locked) VALUES(co,2026,11,true);
    RAISE EXCEPTION 'Cierre prematuro';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'Falta verificar CFDI%' THEN RAISE; END IF; END;
  IF public.sat_prepare_close(co,2026,11)<>7 OR public.sat_prepare_close(co,2026,12)<>1 THEN
    RAISE EXCEPTION 'Periodo incorrecto para el REP'; END IF;
  PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
  FOR pos IN 1..8 LOOP
    UPDATE public.sat_throttle SET next_slot=now();
    SELECT * INTO STRICT claimed FROM public.sat_claim_check();
    IF EXISTS(SELECT FROM public.sat_claim_check()) THEN RAISE EXCEPTION 'Sin límite global'; END IF;
    IF public.sat_finish_check(claimed.doc,'otra',claimed.lease,'{"status":"CANCELADO"}') THEN RAISE EXCEPTION 'Cruce'; END IF;
    changed:=public.sat_finish_check(claimed.doc,co,claimed.lease,'{"status":"CANCELADO","cancellation":"Cancelado sin aceptación"}');
    IF NOT changed OR public.sat_finish_check(claimed.doc,co,claimed.lease,'{"status":"VIGENTE"}') THEN RAISE EXCEPTION 'Acuse duplicado'; END IF;
  END LOOP;
  PERFORM public.sat_apply_metadata(job,token,statuses);
  IF (SELECT count(*) FROM public.sat_checks WHERE company_id=co AND status='CANCELADO' AND poliza_id IS NOT NULL)<>8
    OR (SELECT count(*) FROM public.cfdi_documents WHERE company_id=co AND status_sat='CANCELADO' AND poliza_id IS NOT NULL)<>8
    OR (SELECT count(*) FROM public.polizas WHERE company_id=co AND review_status='APROBADA')<>8
    OR (SELECT sum(cargo) FROM public.poliza_movements m JOIN public.polizas p ON m.poliza_id=p.id
        WHERE p.company_id=co AND m.account_code='102-01-001') IS DISTINCT FROM original
    THEN RAISE EXCEPTION 'Impacto en la contabilidad'; END IF;
  -- La verificación es obligatoria aun cuando el contador ya conoce el estado.
  IF EXISTS (SELECT FROM public.sat_close_pending(co,2026,11)) THEN RAISE EXCEPTION 'No registró la verificación'; END IF;
END $test$;
ROLLBACK;
