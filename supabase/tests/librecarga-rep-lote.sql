-- P2-02. Revisión desde la segunda factura, llegada fuera de orden y entrega repetida.
BEGIN;
DO $test$
DECLARE
  actor uuid:=gen_random_uuid(); org uuid:=gen_random_uuid(); co text:='rep_'||org;
  hash text:=encode(sha256(convert_to(org::text,'UTF8')),'hex'); day0 date:='2026-11-25';
  debit text:=co||':iva'; credit text:=co||':pendiente'; batch text:=gen_random_uuid()::text;
  pay1 text:=gen_random_uuid()::text; pay2 text:=gen_random_uuid()::text;
  inv1 text:=upper(gen_random_uuid()::text); inv2 text:=upper(gen_random_uuid()::text);
  fiscal text:=upper(gen_random_uuid()::text); standalone text:=upper(gen_random_uuid()::text);
  e1 uuid:=gen_random_uuid(); e2 uuid:=gen_random_uuid(); evt jsonb; ev1 jsonb; ev2 jsonb;
  d jsonb; rows jsonb; drs jsonb; hdr jsonb; ack jsonb; pol text; rejected boolean;
BEGIN
  INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test');
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Prueba de REP',actor);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,actor,co,'Empresa de prueba','XAXX010101001','601','64000');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  PERFORM public.lc_set_enabled(co,true);
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash) VALUES(co,org,'XAXX010101001',day0-4,hash);
  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,initial_balance)
    VALUES(debit,co,'118.01','IVA','ACTIVO','DEUDORA',1,true,'118.01',0),
      (credit,co,'119.01','IVA pendiente','ACTIVO','DEUDORA',1,true,'119.01',0);
  drs:=jsonb_build_array(jsonb_build_object('idDocumento',inv1,'numParcialidad',1,'impPagado',80,'monedaDr','MXN','fechaPago',day0),
    jsonb_build_object('idDocumento',inv2,'numParcialidad',1,'impPagado',36,'monedaDr','MXN','fechaPago',day0));
  INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,receptor_rfc,receptor_nombre,
    concepto_principal,moneda,tipo_cambio,total,xml_raw,uuid_relacionado,related_docs)
    VALUES(fiscal,co,fiscal,day0,'P','RECIBIDO','CCC010101CC1','Proveedor','XAXX010101001','Empresa','Pago','MXN',1,116,'<qa-rep/>',inv1,drs),
      (standalone,co,standalone,day0,'P','RECIBIDO','CCC010101CC1','Proveedor','XAXX010101001','Empresa','Pago','MXN',1,80,'<qa-rep/>',inv1,jsonb_build_array((drs->0)||'{"numParcialidad":2}'));
  d:=jsonb_build_object('date',day0,'currency','MXN','rate',1,'state','pending','issue','Vincular el REP del proveedor desde la Bóveda',
    'thirdParty','proveedor','rfc','CCC010101CC1','reference','TP-1','supplierBatch',jsonb_build_object('id',batch,'applications',
      jsonb_build_array(jsonb_build_object('id',pay1,'uuid',inv1,'amount',80,'applied',80,'currency','MXN'),
      jsonb_build_object('id',pay2,'uuid',inv2,'amount',36,'applied',36,'currency','MXN'))));
  evt:=jsonb_build_object('org',org,'kind','rep','version',2);
  ev1:=evt||jsonb_build_object('source','supplier:'||pay1,'id',e1,'data',d||jsonb_build_object('amount',80,'relatedUuid',inv1));
  ev2:=evt||jsonb_build_object('source','supplier:'||pay2,'id',e2,'data',d||jsonb_build_object('amount',36,'relatedUuid',inv2));
  hdr:=jsonb_build_object('tipo','DIARIO','fecha',day0,'concepto','IVA de pago agrupado','repUuid',fiscal,'supplierBatchId',batch);
  rows:=jsonb_build_array(jsonb_build_object('accountId',debit,'cargo',16,'abono',0),jsonb_build_object('accountId',credit,'cargo',0,'abono',16));
  PERFORM public.lc_receive(hash,ev2);
  rejected:=false;
  BEGIN PERFORM public.lc_review(co,e2,'approve',null,hdr,rows);
  EXCEPTION WHEN raise_exception THEN rejected:=SQLERRM='LC_REP_BATCH'; END;
  IF NOT rejected THEN RAISE EXCEPTION 'Se aceptó un lote sin la otra aplicación'; END IF;
  PERFORM public.lc_receive(hash,ev1);
  ack:=public.lc_receive(hash,ev2||jsonb_build_object('id',gen_random_uuid(),'version',1));
  IF ack->>'status' IS DISTINCT FROM 'superseded' THEN RAISE EXCEPTION 'Versión obsoleta activa'; END IF;
  rejected:=false;
  BEGIN PERFORM public.lc_review(co,e2,'approve',null,hdr||'{"supplierBatchId":"otro"}',rows);
  EXCEPTION WHEN raise_exception THEN rejected:=SQLERRM='LC_REP_BATCH'; END;
  IF NOT rejected THEN RAISE EXCEPTION 'Se aceptó otro lote'; END IF;
  -- La variante individual funciona incluso si hay lote. Aislarla con una subtransacción.
  BEGIN
    ack:=public.lc_review(co,e1,'approve',null,(hdr-'supplierBatchId')||jsonb_build_object('repUuid',standalone),rows);
    IF ack->>'status' IS DISTINCT FROM 'approved' OR NOT EXISTS(SELECT FROM public.lc_proposals WHERE id=e2 AND status='blocked')
      THEN RAISE EXCEPTION 'El REP individual consumió el otro pago'; END IF;
    rejected:=false;
    BEGIN PERFORM public.lc_review(co,e2,'approve',null,hdr,rows);
    EXCEPTION WHEN raise_exception THEN rejected:=SQLERRM='LC_REP_BATCH'; END;
    IF NOT rejected THEN RAISE EXCEPTION 'Se aceptó un lote parcialmente aprobado'; END IF;
    RAISE SQLSTATE 'P9001';
  EXCEPTION WHEN SQLSTATE 'P9001' THEN NULL; END;
  ack:=public.lc_review(co,e2,'approve',null,hdr,rows); pol:=ack->>'poliza_id';
  IF ack->>'status' IS DISTINCT FROM 'approved' OR pol IS NULL
    OR NOT EXISTS(SELECT FROM public.lc_proposals WHERE id=e1 AND status='linked' AND poliza_id=pol AND reviewed_by=actor)
    OR NOT EXISTS(SELECT FROM public.lc_changes WHERE event_id=e1 AND status='linked' AND poliza_id=pol)
    OR (public.lc_review(co,e1,'approve',null,hdr,rows)->>'poliza_id') IS DISTINCT FROM pol
    OR (public.lc_receive(hash,ev2)->>'poliza_id') IS DISTINCT FROM pol
    OR (public.lc_receive(hash,ev1||jsonb_build_object('id',gen_random_uuid(),'version',3))->>'poliza_id') IS DISTINCT FROM pol
    OR (SELECT count(*) FROM public.polizas WHERE company_id=co)<>1
    OR (SELECT sum(cargo) FROM public.poliza_movements WHERE poliza_id=pol)<>16
    OR (public.lc_balances(co,day0)->>'banks')::numeric<>0
    THEN RAISE EXCEPTION 'Lote no idempotente o con doble movimiento'; END IF;
  e1:=gen_random_uuid();
  ack:=public.lc_receive(hash,ev1||jsonb_build_object('id',e1,'version',4,'data',
    ((ev1->'data')-ARRAY['issue','supplierBatch'])||jsonb_build_object('state','cancelled','cancelledOn',day0+1)));
  IF ack->>'status' IS DISTINCT FROM 'blocked' OR ack->>'poliza_id' IS NOT NULL
    OR EXISTS(SELECT FROM public.polizas WHERE reversed_poliza_id=pol)
    THEN RAISE EXCEPTION 'Se descartó la baja sin revisar el REP agrupado'; END IF;
  IF strpos(ack->>'reason',fiscal)=0 OR NOT EXISTS(SELECT FROM public.lc_changes WHERE event_id=e1 AND status='blocked')
    THEN RAISE EXCEPTION 'Falta el acuse de revisión con el UUID del REP'; END IF;
  rejected:=false;
  BEGIN PERFORM public.lc_review(co,e1,'approve',null,hdr,rows);
  EXCEPTION WHEN raise_exception THEN rejected:=SQLERRM IN ('LC_REVIEW_BLOCKED','LC_REVIEW_ORIGINAL'); END;
  IF NOT rejected OR (SELECT count(*) FROM public.polizas WHERE company_id=co)<>1
    OR (public.lc_balances(co,day0+1)->>'banks')::numeric<>0
    THEN RAISE EXCEPTION 'La baja de un pago revirtió el lote completo'; END IF;
  ack:=public.lc_receive(hash,ev1||jsonb_build_object('id',gen_random_uuid(),'version',1));
  IF ack->>'status' IS DISTINCT FROM 'superseded' OR NOT EXISTS(SELECT FROM public.lc_proposals WHERE id=e1 AND status='blocked')
    THEN RAISE EXCEPTION 'La entrega tardía ocultó la revisión de la baja'; END IF;
END $test$;
ROLLBACK;
