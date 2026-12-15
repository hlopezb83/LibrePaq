BEGIN;
DO $suite$
DECLARE
  actor uuid:=gen_random_uuid();
  org uuid:=gen_random_uuid();
  co text:='hist_'||org;
  h text:=repeat('d',64);
  id1 uuid:=gen_random_uuid();
  id2 uuid:=gen_random_uuid();
  fiscal uuid:=gen_random_uuid();
  invoice uuid:=gen_random_uuid();
  day0 date:='2026-11-27';
  data0 jsonb:=jsonb_build_object('date',day0,'amount',500,'currency','MXN','rate',1,'reference','P-1','state','active','bankId','test');
  msg jsonb:=jsonb_build_object('org',org,'kind','receipt','version',1,'data',data0);
  rows0 jsonb:=jsonb_build_array(jsonb_build_object('accountId',co||'bank','cargo',500,'abono',0),
    jsonb_build_object('accountId',co||'ar','cargo',0,'abono',500));
  hdr jsonb:=jsonb_build_object('fecha',day0,'tipo','INGRESO');
  ack jsonb;
  journal text;
  datum jsonb;
BEGIN
  INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test');
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Prueba',actor);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,actor,co,'Banco histórico','XEXX010101001','601','64000');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  PERFORM public.lc_set_enabled(co,true);
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash) VALUES(co,org,'XEXX010101001','2026-01-01',h);
  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,initial_balance)
    VALUES(co||'ar',co,'105.01','Clientes','ACTIVO','DEUDORA',1,true,'105.01',0),
      (co||'bank',co,'102.01','Banco','ACTIVO','DEUDORA',1,true,'102.01',0);
  INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,'role:receivable',co||'ar'),(co,'bank:test',co||'bank');
  PERFORM public.lc_receive(h,msg||jsonb_build_object('source','A','id',id1));
  PERFORM public.lc_receive(h,msg||jsonb_build_object('source','B','id',id2));
  ack:=public.lc_review(co,id1,'approve',NULL,hdr,rows0);
  journal:=ack->>'poliza_id';
  IF journal IS NULL THEN RAISE EXCEPTION 'No se generó la póliza inicial'; END IF;
  BEGIN
    PERFORM public.lc_review(co,id2,'approve',NULL,hdr,rows0);
    RAISE EXCEPTION 'Aprobación duplicada';
  EXCEPTION WHEN OTHERS THEN
    IF sqlerrm NOT LIKE 'Posible movimiento bancario%' THEN RAISE; END IF;
  END;
  datum:=msg||jsonb_build_object('source','C','id',gen_random_uuid());
  ack:=public.lc_receive(h,datum);
  IF ack->>'status' IS DISTINCT FROM 'blocked' OR ack<>public.lc_receive(h,datum)
    THEN RAISE EXCEPTION 'Falta bloqueo idempotente de depósito'; END IF;
  -- Permitir la revisión de la cartola sin aceptar dos depósitos antes del reverso.
  datum:=msg||jsonb_build_object('source','bank:'||invoice,'id',gen_random_uuid(),
    'data',data0||jsonb_build_object('category','banco_sin_aplicacion','support',invoice,'reclassifiedOn','2026-11-28'));
  ack:=public.lc_receive(h,datum);
  IF ack->>'status' IS DISTINCT FROM 'pending' THEN RAISE EXCEPTION 'Cartola sin revisión: %',ack; END IF;
  BEGIN
    UPDATE public.lc_proposals SET status='approved' WHERE id=(datum->>'id')::uuid;
    RAISE EXCEPTION 'Se aprobó la cartola antes del reverso';
  EXCEPTION WHEN OTHERS THEN
    IF sqlerrm NOT LIKE 'Posible movimiento bancario%' THEN RAISE; END IF;
  END;
  INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,receptor_rfc,receptor_nombre,
    concepto_principal,moneda,tipo_cambio,total,xml_raw,related_docs,poliza_id)
    VALUES(fiscal::text,co,upper(fiscal::text),'2026-12-02','P','EMITIDO','XEXX010101001','Empresa','CCC010101CC1','Cliente',
      'Pago agrupado','MXN',1,500,'<qa/>',jsonb_build_array(jsonb_build_object('idDocumento',invoice,'fechaPago',day0)),journal);
  ack:=public.lc_receive(h,msg||jsonb_build_object('source','D','id',gen_random_uuid(),'data',
       data0||jsonb_build_object('amount',120,'relatedUuid',invoice)));
  IF ack->>'reason' NOT LIKE 'Posible movimiento bancario%' OR ack->>'status' IS DISTINCT FROM 'blocked'
    THEN RAISE EXCEPTION 'REP timbrado después del pago no detectado'; END IF;
  INSERT INTO public.lc_proposals(id,company_id,kind,source,version,digest,data,status)
  VALUES(gen_random_uuid(),co,'rep','fiscal',1,'test',jsonb_build_object('state','cancelled','uuid',fiscal),'pending'),
    (gen_random_uuid(),co,'rep','sustituto',1,'test',jsonb_build_object('state','active','uuid',gen_random_uuid(),'replacesUuid',fiscal),'pending');
  IF (SELECT count(*) FROM public.lc_proposals WHERE company_id=co AND kind='rep' AND status='blocked')<>2
    OR (SELECT count(*) FROM public.polizas WHERE company_id=co)<>1 THEN RAISE EXCEPTION 'Revisar baja y sustitución sin duplicar'; END IF;

  -- REP 149: el movimiento real fue MXN, la aplicación fue USD.
  day0:='2026-12-07';
  id1:=gen_random_uuid();
  data0:=data0||jsonb_build_object('date',day0,'amount',11901.13,'reference','REP-149');
  PERFORM public.lc_receive(h,msg||jsonb_build_object('source','rep-149','id',id1,'data',data0));
  ack:=public.lc_review(co,id1,'approve',NULL,hdr||jsonb_build_object('fecha',day0),
    jsonb_build_array(jsonb_build_object('accountId',co||'bank','cargo',11901.13,'abono',0),
                      jsonb_build_object('accountId',co||'ar','cargo',0,'abono',11901.13)));
  IF ack->>'poliza_id' IS NULL THEN RAISE EXCEPTION 'Falta ingreso MXN'; END IF;
  ack:=public.lc_receive(h,msg||jsonb_build_object('id',gen_random_uuid(),'source','receipt-149','data',
    data0||jsonb_build_object('applications',jsonb_build_array(jsonb_build_object(
      'id',gen_random_uuid(),'amount',11901.13,'currency','USD','applied',603.20,'uuid',gen_random_uuid())))));
  IF ack->>'status' IS DISTINCT FROM 'blocked' OR coalesce(ack->>'reason','') NOT LIKE 'Posible movimiento bancario%'
    THEN RAISE EXCEPTION 'REP 149 debe cotejar el banco en MXN y no el importe aplicado en USD: %',ack; END IF;
END $suite$;
ROLLBACK;
