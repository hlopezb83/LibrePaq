BEGIN;
CREATE FUNCTION pg_temp.batch_error(c text,req uuid,fp text,items jsonb,expected text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM public.lc_review_batch(c,req,fp,items);
  RAISE EXCEPTION 'Faltó bloquear %',expected;
EXCEPTION WHEN raise_exception THEN IF SQLERRM<>expected THEN RAISE; END IF;
END $$;
DO $test$
DECLARE
  actor uuid:=gen_random_uuid(); other_actor uuid:=gen_random_uuid(); org uuid:=gen_random_uuid();
  co text:='batch-'||org; token text:=md5(co)||md5(co); req uuid:=gen_random_uuid();
  seg text:=co||'segment'; shipment uuid:=gen_random_uuid();
  asset text:=co||'asset'; income text:=co||'income'; cost text:=co||'cost'; payable text:=co||'payable';
  vat text:=co||'vat'; data0 jsonb:='{"currency":"MXN","rate":1,"date":"2026-01-20","reference":"QA","state":"active","amount":100}';
  h jsonb:='{"tipo":"DIARIO","fecha":"2026-01-31","periodo":1,"ejercicio":2026,"reviewStatus":"APROBADA"}';
  debit jsonb:='{"cargo":100,"abono":0}'; credit jsonb:='{"cargo":0,"abono":100}';
  evidence jsonb:=jsonb_build_object('shipmentId',shipment,'mode','SEA','reference','ABC','amount',100);
  dist jsonb:=jsonb_build_object('shipmentId',shipment,'businessSegmentId',seg);
  ev uuid; src uuid; ids uuid[]:='{}'; items jsonb:='[]'; lines jsonb; fp text; ack jsonb;
  fiscal text; rule0 jsonb; ref jsonb; xml0 text; payload jsonb; purchase_req uuid:=gen_random_uuid();
  rule1 jsonb; ref1 jsonb; changed jsonb;
BEGIN
  IF has_table_privilege('authenticated','public.lc_batch_receipts','SELECT,INSERT,UPDATE,DELETE')
    OR has_function_privilege('anon','public.lc_batch_fingerprint(text,uuid[])','EXECUTE')
    OR has_function_privilege('service_role','public.lc_review_batch(text,uuid,text,jsonb)','EXECUTE')
    OR has_function_privilege('authenticated','public.lc_batch_catalog(text,text)','EXECUTE')
    OR NOT has_function_privilege('authenticated','public.lc_review_batch(text,uuid,text,jsonb)','EXECUTE')
    THEN RAISE EXCEPTION 'Privilegios del lote'; END IF;
  INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test'),(other_actor,other_actor||'@example.test');
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Lotes',actor);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,actor,co,'Prueba','XAXX010101001','601','64000');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  PERFORM public.lc_set_enabled(co,true);
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash)
    VALUES(co,org,'XAXX010101001','2026-01-01',token);
  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,initial_balance)
    VALUES(asset,co,'105-01-001','Por facturar','ACTIVO','DEUDORA',3,true,'105.01',0),
      (income,co,'401-01-001','Ingreso','INGRESOS','ACREEDORA',3,true,'401.01',0),
      (cost,co,'501-01-001','Costo','COSTOS','DEUDORA',3,true,'501.01',0),
      (vat,co,'119-01-001','IVA pendiente','ACTIVO','DEUDORA',3,true,'119.01',0),
      (payable,co,'201-01-001','Proveedor','PASIVO','ACREEDORA',3,true,'201.01',0);
  INSERT INTO public.business_segments(id,company_id,code,name,is_active) VALUES(seg,co,'M','Marítimo',true);
  INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,'role:accrual_income',asset),
    (co,'role:revenue',income),(co,'role:payable',payable),(co,'role:cost',cost),(co,'role:accrual_cost',payable);
  INSERT INTO public.lc_mappings(company_id,key,segment_id) VALUES(co,'mode:SEA',seg);
  lines:=jsonb_build_array(debit||jsonb_build_object('accountId',asset),credit||dist||jsonb_build_object('accountId',income));
  FOR i IN 1..2 LOOP
    ev:=gen_random_uuid(); src:=gen_random_uuid(); ids:=array_append(ids,ev);
    payload:=data0||jsonb_build_object('support',src,'originalAmount',100,'coveredAmount',0,'allocations',jsonb_build_array(evidence));
    PERFORM public.lc_receive(token,jsonb_build_object('org',org,'source',src,'kind','accrual_income','id',ev,'version',1,'data',payload));
    items:=items||jsonb_build_array(jsonb_build_object('id',ev,'poliza',h,'movements',lines,'cfdi',NULL));
  END LOOP;

  fp:=public.lc_batch_fingerprint(co,ids);
  IF fp IS NULL OR fp IS DISTINCT FROM public.lc_batch_fingerprint(co,ARRAY[ids[2],ids[1]])
    THEN RAISE EXCEPTION 'Huella inestable'; END IF;
  PERFORM pg_temp.batch_error(co,req,fp,jsonb_build_array(items->0),'LC_BATCH_SIZE');
  PERFORM pg_temp.batch_error(co,req,fp,jsonb_build_array(items->0,items->0),'LC_BATCH_DUPLICATE');
  PERFORM pg_temp.batch_error(co,req,fp,jsonb_set(items,'{1,id}',to_jsonb(gen_random_uuid())),'LC_UNKNOWN_EVENT');
  PERFORM pg_temp.batch_error(co,req,fp,jsonb_set(items,'{1,poliza,fecha}','"2026-02-01"'),'LC_BATCH_UNSAFE');
  PERFORM pg_temp.batch_error(co,req,fp,jsonb_set(items,'{1,movements,1,accountId}',to_jsonb(cost)),'LC_BATCH_MIXED');
  PERFORM pg_temp.batch_error(co,req,fp,items#-'{1,movements,1,businessSegmentId}','LC_ACCRUAL_ACCOUNT');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',other_actor,'role','authenticated')::text,true);
  PERFORM pg_temp.batch_error(co,req,fp,items,'LC_FORBIDDEN');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  BEGIN
    UPDATE public.lc_proposals SET status='blocked' WHERE id=ev;
    PERFORM pg_temp.batch_error(co,req,fp,items,'LC_BATCH_UNSAFE');
    RAISE SQLSTATE 'Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL; END;
  BEGIN
    UPDATE public.lc_proposals SET data=data||'{"amount":101}' WHERE id=ev;
    PERFORM pg_temp.batch_error(co,req,fp,items,'LC_BATCH_STALE');
    RAISE SQLSTATE 'Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL; END;
  BEGIN
    UPDATE public.accounts SET name='Cuenta modificada' WHERE id=asset;
    PERFORM pg_temp.batch_error(co,req,fp,items,'LC_BATCH_STALE');
    RAISE SQLSTATE 'Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL; END;
  BEGIN
    INSERT INTO public.period_locks(company_id,ejercicio,periodo,is_locked) VALUES(co,2026,13,true);
    PERFORM pg_temp.batch_error(co,req,fp,items,'LC_PERIOD_LOCKED');
    RAISE SQLSTATE 'Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL; END;
  IF EXISTS (SELECT FROM public.polizas WHERE company_id=co) OR EXISTS (SELECT FROM public.lc_batch_receipts WHERE company_id=co)
    OR EXISTS (SELECT FROM public.lc_proposals WHERE company_id=co AND status<>'pending')
    THEN RAISE EXCEPTION 'La aprobación fallida dejó registros parciales'; END IF;
  ack:=public.lc_review_batch(co,req,fp,items);
  IF ack IS DISTINCT FROM public.lc_review_batch(co,req,fp,items) OR ack->>'count' IS DISTINCT FROM '2'
    OR ack->>'requestId' IS DISTINCT FROM req::text OR (SELECT count(*) FROM public.polizas WHERE company_id=co)<>2
    OR (SELECT count(*) FROM public.lc_proposals WHERE company_id=co AND status='approved' AND reviewed_by=actor)<>2
    OR (SELECT count(*) FROM public.lc_batch_receipts WHERE company_id=co AND request_id=req)<>1
    THEN RAISE EXCEPTION 'Reintento no idempotente'; END IF;
  PERFORM pg_temp.batch_error(co,req,fp,items#-'{1,poliza,periodo}','LC_BATCH_CONFLICT');
  PERFORM pg_temp.batch_error(co,gen_random_uuid(),fp,items,'LC_BATCH_UNSAFE');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',other_actor,'role','authenticated')::text,true);
  PERFORM pg_temp.batch_error(co,req,fp,items,'LC_FORBIDDEN');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);

  -- Compra PPD nacional sencilla, ya en Bóveda. El origen legítimamente omite method.
  ids:='{}'; items:='[]';
  rule0:=public.lc_reclass_rule(co,jsonb_build_object('kind','purchase','concept','Transporte nacional',
    'rfc','CCC010101CC1','category','flete','validFrom','2026-01-01','targetId',cost));
  ref:=jsonb_build_object('id',rule0->>'id','version',1,'targetId',cost);
  FOR i IN 1..2 LOOP
    ev:=gen_random_uuid(); src:=gen_random_uuid(); ids:=array_append(ids,ev);
    fiscal:=upper(gen_random_uuid()::text);
    xml0:='<Comprobante MetodoPago="PPD" TipoDeComprobante="I" Moneda="MXN" SubTotal="100" Total="116">'
      ||'<Conceptos><Concepto ClaveProdServ="78101800" Descripcion="Transporte nacional" Importe="100"/></Conceptos>'
      ||'<Impuestos><Traslados><Traslado Impuesto="002" Importe="16"/></Traslados></Impuestos>'
      ||'<Complemento><TimbreFiscalDigital UUID="'||fiscal||'"/></Complemento></Comprobante>';
    INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,
      receptor_rfc,receptor_nombre,concepto_principal,moneda,tipo_cambio,subtotal,iva_trasladado,total,xml_raw,
      serie,folio,status_sat,metodo_pago,clave_prod_serv)
      VALUES(fiscal,co,fiscal,'2026-01-20T12:00Z','I','RECIBIDO','CCC010101CC1','Proveedor','XAXX010101001',
        'Empresa','Transporte nacional','MXN',1,100,16,116,xml0,'QA',i::text,'VIGENTE','PPD','78101800');
    payload:=data0||jsonb_build_object('uuid',fiscal,'rfc','CCC010101CC1','thirdParty',org,'amount',116,'reference','QA'||i);
    PERFORM public.lc_receive(token,jsonb_build_object('org',org,'source',src,'kind','purchase','id',ev,'version',1,'data',payload));
    lines:=jsonb_build_array(debit||jsonb_build_object('accountId',cost,'reclassRule',ref),
      jsonb_build_object('accountId',vat,'cargo',16,'abono',0),jsonb_build_object('accountId',payable,'cargo',0,'abono',116));
    items:=items||jsonb_build_array(jsonb_build_object('id',ev,'movements',lines,
      'poliza',h||jsonb_build_object('fecha','2026-01-20','cfdiUuid',fiscal,'reclassRules',jsonb_build_array(ref))));
  END LOOP;
  fp:=public.lc_batch_fingerprint(co,ids);
  BEGIN
    PERFORM public.lc_reclass_rule(co,rule0||'{"active":false}');
    PERFORM pg_temp.batch_error(co,purchase_req,fp,items,'LC_BATCH_STALE');
    RAISE SQLSTATE 'Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL; END;
  BEGIN
    UPDATE public.cfdi_documents SET status_sat='CANCELADO' WHERE id=fiscal;
    PERFORM pg_temp.batch_error(co,purchase_req,fp,items,'LC_BATCH_UNSAFE');
    RAISE SQLSTATE 'Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL; END;
  PERFORM pg_temp.batch_error(co,purchase_req,fp,jsonb_set(items,'{1,movements,1,cargo}','15'),'LC_BATCH_UNSAFE');
  PERFORM pg_temp.batch_error(co,purchase_req,fp,items#-'{1,poliza,reclassRules}','LC_BATCH_UNSAFE');
  PERFORM pg_temp.batch_error(co,purchase_req,fp,items#-'{1,movements,0,reclassRule}','LC_BATCH_UNSAFE');
  BEGIN
    -- Mismo RFC, misma cuenta, reglas distintas para conceptos válidos.
    rule1:=public.lc_reclass_rule(co,jsonb_build_object('kind','purchase','concept','Transporte marítimo',
      'rfc','CCC010101CC1','category','flete','validFrom','2026-01-01','targetId',cost));
    ref1:=jsonb_build_object('id',rule1->>'id','version',1,'targetId',cost);
    changed:=jsonb_set(jsonb_set(items,'{1,poliza,reclassRules,0}',ref1),'{1,movements,0,reclassRule}',ref1);
    -- No se puede elegir la regla del otro concepto, aun repitiéndola en cabecera y movimiento.
    PERFORM pg_temp.batch_error(co,purchase_req,public.lc_batch_fingerprint(co,ids),changed,'LC_BATCH_UNSAFE');
    UPDATE public.cfdi_documents SET concepto_principal='Transporte marítimo',
      xml_raw=replace(xml_raw,'Transporte nacional','Transporte marítimo') WHERE id=fiscal;
    PERFORM pg_temp.batch_error(co,purchase_req,public.lc_batch_fingerprint(co,ids),changed,'LC_BATCH_MIXED');
    RAISE SQLSTATE 'Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL; END;
  IF EXISTS (SELECT FROM public.cfdi_documents WHERE company_id=co AND poliza_id IS NOT NULL)
    OR EXISTS (SELECT FROM public.lc_approval_rules WHERE company_id=co)
    THEN RAISE EXCEPTION 'Quedó una asociación fiscal parcial'; END IF;
  ack:=public.lc_review_batch(co,purchase_req,fp,items);
  IF ack IS DISTINCT FROM public.lc_review_batch(co,purchase_req,fp,items)
    OR (SELECT count(DISTINCT poliza_id) FROM public.cfdi_documents WHERE company_id=co)<>2
    OR (SELECT count(*) FROM public.lc_approval_rules WHERE company_id=co)<>2
    OR (SELECT count(*) FROM public.polizas WHERE company_id=co AND approved_by=actor::text)<>4
    OR (SELECT sum(cargo-abono) FROM public.poliza_movements WHERE account_id=vat) IS DISTINCT FROM 32
    OR (SELECT sum(abono-cargo) FROM public.poliza_movements WHERE account_id=payable) IS DISTINCT FROM 232
    THEN RAISE EXCEPTION 'Lote fiscal incorrecto'; END IF;
END $test$;
ROLLBACK;
