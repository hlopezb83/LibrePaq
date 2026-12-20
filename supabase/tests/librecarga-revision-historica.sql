BEGIN;
DO $test$
DECLARE
  actor uuid:=gen_random_uuid(); org uuid:=gen_random_uuid(); co text:='hist-'||org;
  token text:=md5(co)||md5(co); u text:=upper(gen_random_uuid()::text);
  u2 text:=upper(gen_random_uuid()::text); replaced text:=upper(gen_random_uuid()::text);
  journal text:='p-'||org; report jsonb; initial jsonb; item jsonb; event jsonb; ack jsonb;
  shared text:=upper(gen_random_uuid()::text);
  original uuid:=gen_random_uuid(); guard_id uuid:=gen_random_uuid(); n integer;
BEGIN
  INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test');
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Histórico',actor);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,actor,co,'Prueba','XAXX010101001','601','64000');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  BEGIN
    PERFORM public.lc_history_report(co,2026);
    RAISE EXCEPTION 'No debe consultar sin activar';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_FORBIDDEN' THEN RAISE; END IF; END;
  PERFORM public.lc_set_enabled(co,true);
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash)
    VALUES(co,org,'XAXX010101001','2026-01-01',token);
  INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,cfdi_uuid,origin,review_status)
    VALUES(journal,co,'DIARIO',1,'2026-01-09',2026,1,'Histórica',u,'ADD_AUTO','APROBADA');
  INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,
    receptor_rfc,receptor_nombre,concepto_principal,moneda,tipo_cambio,total,xml_raw,serie,folio,status_sat,metodo_pago,poliza_id)
    VALUES(u,co,u,'2026-01-09','I','EMITIDO','XAXX010101001','A','CCC010101CC1','B','Flete','USD',20,
       22,'<Comprobante MetodoPago="PPD"/>','ABC','001','VIGENTE','PPD',journal),
      (u2,co,u2,'2026-02-08','P','EMITIDO','XAXX010101001','A','CCC010101CC1','B','Pago','MXN',1,
       100,'<Comprobante/>','REP','005','VIGENTE','PUE',null),
      (replaced,co,replaced,'2026-02-07','P','EMITIDO','XAXX010101001','A','CCC010101CC1','B','Pago','MXN',1,
       100,'<Comprobante/>','REP','004','CANCELADO','PUE',null);
  item:=jsonb_build_object('date','2026-01-09','state','active','reference','A-BC 001','amount',22,'rate',20,
    'currency','USD','rfc','CCC010101CC1','method','PPD');
  event:=jsonb_build_object('org',org,'kind','sale','source','sin-uuid','id',original,'data',item,'version',1);
  ack:=public.lc_receive(token,event);
  IF ack->>'status' IS DISTINCT FROM 'blocked' OR ack->>'poliza_id' IS NOT NULL OR public.lc_receive(token,event)<>ack
    THEN RAISE EXCEPTION 'Un folio por sí solo jamás vincula %',ack; END IF;
  report:=public.lc_history_report(co,2026,1,'candidate');
  IF report#>>'{rows,0,candidates,0}' IS DISTINCT FROM u OR report#>>'{counts,vault_only}' IS DISTINCT FROM '1'
    OR report#>>'{rows,0,uuid}' IS NOT NULL THEN RAISE EXCEPTION 'Candidato o inverso incorrecto %',report; END IF;
  IF cardinality(public.lc_history_candidates(co,'XAXX010101001','sale',item||'{"reference":"ABC1"}'))<>0 OR
     cardinality(public.lc_history_candidates(co,'XAXX010101001','sale',item||'{"rfc":"AAA010101AA1"}'))<>0
    THEN RAISE EXCEPTION 'Se perdieron ceros o el RFC'; END IF;

  -- Captura verificada y nueva versión de la misma fuente. El primer evento
  -- desaparece del informe, aunque el UUID ya tuviera una póliza vinculada.
  item:=item||jsonb_build_object('uuid',u,'xml','<Comprobante MetodoPago="PPD"/>');
  event:=event||jsonb_build_object('id',gen_random_uuid(),'version',2,'data',item);
  ack:=public.lc_receive(token,event);
  IF ack->>'status' IS DISTINCT FROM 'linked' OR ack->>'poliza_id' IS DISTINCT FROM journal
    THEN RAISE EXCEPTION 'Faltó el enlace exacto %',ack; END IF;
  report:=public.lc_history_report(co,2026,1,'all',0,lower(u));
  IF report->>'total' IS DISTINCT FROM '1' OR report#>>'{rows,0,category}' IS DISTINCT FROM 'linked'
    OR report#>>'{rows,0,xml}' IS DISTINCT FROM 'same' THEN RAISE EXCEPTION 'Cruce exacto %',report; END IF;
  ack:=public.lc_receive(token,event||jsonb_build_object('source','alterado','id',gen_random_uuid(),
    'data',item||jsonb_build_object('xml','<Comprobante MetodoPago="PPD" otro="1"/>')));
  IF ack->>'status' IS DISTINCT FROM 'blocked' OR public.lc_history_report(co,2026,1,'mismatch')#>>'{rows,0,xml}' IS DISTINCT FROM 'different'
    THEN RAISE EXCEPTION 'Se omitió la diferencia de XML'; END IF;

  -- Eliminar de la operación solo informa de una baja sin confirmar.
  ack:=public.lc_receive(token,event||jsonb_build_object('id',gen_random_uuid(),'version',3,
    'data',item||'{"state":"cancelled"}'));
  IF ack->>'status' IS DISTINCT FROM 'blocked' OR public.lc_history_report(co,2026,1,'cancellation_conflict')#>>'{rows,0,confirmed}' IS DISTINCT FROM 'false'
    THEN RAISE EXCEPTION 'Baja sin confirmación %',ack; END IF;
  item:=jsonb_build_object('date','2026-02-08','state','cancelled','reference','REP005','amount',100,'rate',1,
    'currency','MXN','uuid',u2,'fiscalCancellationConfirmed',true,'cancelledOn','2026-02-09');
  event:=jsonb_build_object('org',org,'kind','rep','source','baja','id',gen_random_uuid(),'data',item,'version',1);
  ack:=public.lc_receive(token,event);
  IF ack->>'status' IS DISTINCT FROM 'blocked' OR public.lc_history_report(co,2026,2,'cancellation_conflict')#>>'{rows,0,confirmed}' IS DISTINCT FROM 'true'
    THEN RAISE EXCEPTION 'REP en contradicción con Bóveda %',ack; END IF;

  -- Una cancelación del anterior no basta sin vínculo 04. El acuse enviado
  -- por /changes debe contener el bloqueo final incluso si el último control
  -- fue el fiscal (anterior aún vigente).
  item:=jsonb_build_object('date','2026-02-09','state','active','reference','REP006','amount',100,'rate',1,
    'currency','MXN','uuid',gen_random_uuid(),'replacesUuid',replaced,'xml','<Comprobante><Addenda/></Comprobante>');
  ack:=public.lc_receive(token,event||jsonb_build_object('source','sustituto','id',gen_random_uuid(),'data',item));
  IF ack->>'status' IS DISTINCT FROM 'blocked' OR coalesce(ack->>'reason','') NOT LIKE '%04%'
    THEN RAISE EXCEPTION 'Faltó exigir prueba 04 %',ack; END IF;
  item:=item||jsonb_build_object('replacesUuid',u2,'xml',format(
    '<Comprobante><CfdiRelacionados TipoRelacion="04"><CfdiRelacionado UUID="%s"/></CfdiRelacionados></Comprobante>',u2));
  ack:=public.lc_receive(token,event||jsonb_build_object('source','vigente','id',guard_id,'data',item));
  IF ack->>'status' IS DISTINCT FROM 'blocked' OR NOT EXISTS(
    SELECT FROM public.lc_changes WHERE company_id=co AND event_id=guard_id AND status='blocked' AND reason=ack->>'reason'
  ) THEN RAISE EXCEPTION 'Acuse final distinto de /changes %',ack; END IF;
  item:=item||jsonb_build_object('replacesUuid',replaced,'xml',replace(item->>'xml',u2,replaced));
  ack:=public.lc_receive(token,event||jsonb_build_object('source','sustituto','version',2,'id',gen_random_uuid(),'data',item));
  IF ack->>'status' IS DISTINCT FROM 'pending' THEN RAISE EXCEPTION 'No se aceptó sustitución demostrada %',ack; END IF;

  SELECT count(*) INTO n FROM public.lc_changes WHERE company_id=co;
  initial:=public.lc_history_report(co,2026);
  IF initial<>public.lc_history_report(co,2026) OR initial->>'total' IS DISTINCT FROM '6'
    OR initial#>>'{counts,cancellation_conflict}' IS DISTINCT FROM '2' OR initial#>>'{counts,missing}' IS DISTINCT FROM '2'
    OR initial#>>'{counts,vault_only}' IS DISTINCT FROM '1'
    OR (SELECT count(*) FROM public.lc_changes WHERE company_id=co)<>n
    OR (SELECT count(*) FROM public.polizas WHERE company_id=co)<>1
    OR (SELECT status_sat FROM public.cfdi_documents WHERE company_id=co AND id=u2)<>'VIGENTE'
    THEN RAISE EXCEPTION 'Relectura o historial inesperado %',initial; END IF;
  -- Tres fuentes de una compra comparten el CFDI. La papelera de dos copias
  -- no revierte, sustituye ni desvincula el gasto que sigue activo.
  INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,cfdi_uuid,origin,review_status)
    VALUES(shared,co,'DIARIO',2,'2026-03-08',2026,3,'Compra',shared,'ADD_AUTO','APROBADA');
  INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,
    receptor_rfc,receptor_nombre,concepto_principal,moneda,tipo_cambio,total,xml_raw,serie,folio,status_sat,metodo_pago,poliza_id)
    VALUES(shared,co,shared,'2026-03-08','I','RECIBIDO','CCC010101CC1','B','XAXX010101001','A','Flete','USD',20,
       22,'<Comprobante MetodoPago="PPD"/>','B','099','VIGENTE','PPD',shared);
  item:=jsonb_build_object('date','2026-03-08','state','active','uuid',shared,'reference','B099',
    'amount',22,'rate',20,'currency','USD','rfc','CCC010101CC1');
  event:=jsonb_build_object('org',org,'kind','purchase','source','activa','id',gen_random_uuid(),'data',item,'version',1);
  ack:=public.lc_receive(token,event);
  IF ack->>'status' IS DISTINCT FROM 'linked' THEN RAISE EXCEPTION 'Faltó enlace de compra %',ack; END IF;
  FOR n IN 1..2 LOOP
    ack:=public.lc_receive(token,event||jsonb_build_object('id',gen_random_uuid(),'source','baja-'||n,
      'data',item||jsonb_build_object('state','cancelled','uuid',lower(shared))));
    IF ack->>'status' IS DISTINCT FROM 'blocked' OR ack->>'poliza_id' IS NOT NULL
      THEN RAISE EXCEPTION 'La baja duplicada debe bloquearse %',ack; END IF;
  END LOOP;
  report:=public.lc_history_report(co,2026,3);
  IF report->>'total' IS DISTINCT FROM '3' OR report->>'uniqueUuids' IS DISTINCT FROM '1'
    OR report#>>'{counts,linked}' IS DISTINCT FROM '1' OR report#>>'{counts,cancellation_conflict}' IS DISTINCT FROM '2'
    OR EXISTS (SELECT FROM jsonb_array_elements(report->'rows') r WHERE r->>'activeUses' IS DISTINCT FROM '1'
      OR r->>'cancelledUses' IS DISTINCT FROM '2')
    OR NOT EXISTS (SELECT FROM public.cfdi_documents WHERE company_id=co AND id=shared AND poliza_id=shared AND status_sat='VIGENTE')
    OR NOT public.lc_posted(co,shared,shared) OR (SELECT count(*) FROM public.polizas WHERE company_id=co)<>2
    THEN RAISE EXCEPTION 'Compra activa o conteos alterados %',report; END IF;
  BEGIN
    PERFORM public.lc_history_report(co,2026,13);
    RAISE EXCEPTION 'Aceptó un mes inválido';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_INVALID_REQUEST' THEN RAISE; END IF; END;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',gen_random_uuid(),'role','authenticated')::text,true);
  BEGIN
    PERFORM public.lc_history_report(co,2026);
    RAISE EXCEPTION 'Se permitió leer otra empresa';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_FORBIDDEN' THEN RAISE; END IF; END;
END $test$;
ROLLBACK;
