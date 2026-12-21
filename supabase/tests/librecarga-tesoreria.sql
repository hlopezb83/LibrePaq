BEGIN;
CREATE FUNCTION pg_temp.pair(debit text,credit text,n numeric)
RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_array(jsonb_build_object('accountId',debit,'cargo',n,'abono',0),
    jsonb_build_object('accountId',credit,'cargo',0,'abono',n))
$$;
DO $test$
DECLARE
  actor uuid:=gen_random_uuid(); org uuid:=gen_random_uuid(); co text:='money-'||org;
  token text:=md5(co)||md5(co); fiscal text:=upper(gen_random_uuid()::text);
  ev uuid; id1 uuid; id2 uuid; source_id uuid:=gen_random_uuid();
  cash text:=co||'cash'; usd text:=co||'usd'; bank text:=co||'bank'; debt text:=co||'ar';
  eq text:=co||'cap'; supplier text:=co||'provider'; ap text:=co||'ap';
  payload jsonb; m jsonb; ack jsonb; other jsonb; plan jsonb; initial jsonb; msg jsonb;
  common jsonb:='{"currency":"MXN","rate":1,"date":"2026-02-01","reference":"M","state":"active","amount":100}';
  hdr jsonb:='{"fecha":"2026-02-01","tipo":"DIARIO"}';
  payment_method text;
  pdf text:=repeat('a',64); path text:=org||'/'||pdf||'.pdf';
BEGIN
  INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test');
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Tesorería',actor);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,actor,co,'Prueba','XAXX010101001','601','64000');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  PERFORM public.lc_set_enabled(co,true);
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash) VALUES(co,org,'XAXX010101001','2026-01-01',token);
  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,initial_balance,currency)
    VALUES(bank,co,'102-01-001','Banco','ACTIVO','DEUDORA',3,true,'102.01',0,'MXN'),
      (usd,co,'102-01-002','Banco USD','ACTIVO','DEUDORA',3,true,'102.01',0,'USD'),
      (cash,co,'101.01','Caja','ACTIVO','DEUDORA',3,true,'101.01',0,'MXN'),
      (eq,co,'301.01','Apertura','CAPITAL','ACREEDORA',3,true,'301.01',0,'MXN'),
      (debt,co,'105.01','Clientes','ACTIVO','DEUDORA',3,true,'105.01',30,'MXN'),
      (ap,co,'201.01','Proveedor','PASIVO','ACREEDORA',3,true,'201.01',0,'MXN');
  INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,'bank:mx',bank),(co,'bank:us',usd),
    (co,'role:receivable',debt),(co,'role:opening',eq);
  IF has_function_privilege('anon','public.lc_foreign_check(text,uuid,text)','EXECUTE')
    OR has_function_privilege('authenticated','public.lc_review_before_treasury(text,uuid,text,text,jsonb,jsonb,jsonb)','EXECUTE')
    THEN RAISE EXCEPTION 'Permisos de tesorería'; END IF;
  BEGIN
    INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,'cash:MXN',bank);
    RAISE EXCEPTION 'Caja y banco comparten cuenta';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_BANK_SHARED' THEN RAISE; END IF; END;

  -- La apertura solo registra el faltante de 100 - 30 a la fecha de corte.
  ev:=gen_random_uuid();
  payload:=common||jsonb_build_object('date','2025-12-10','openAmount',100,'uuid',fiscal);
  msg:=jsonb_build_object('org',org,'kind','sale','version',1,'source',source_id,'id',ev,'data',payload);
  PERFORM public.lc_receive(token,msg);
  plan:=hdr||'{"fecha":"2026-01-01","openingVerified":true,"openingSourceAmount":100}';
  BEGIN
    PERFORM public.lc_review(co,ev,'approve',NULL,plan,pg_temp.pair(debt,eq,100));
    RAISE EXCEPTION 'Se duplicaron los 30 del saldo inicial';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_VERIFY_OPENING' THEN RAISE; END IF; END;
  PERFORM public.lc_review(co,ev,'approve',NULL,plan||'{"openingSourceAmount":70}',pg_temp.pair(debt,eq,70));
  IF (public.lc_balances(co,'2026-01-01')->>'cxc')::numeric<>100 THEN RAISE EXCEPTION 'Faltante incorrecto'; END IF;

  -- Tras un primer pago, el segundo no puede consumir el saldo completo.
  payload:=common||jsonb_build_object('bankId','mx','amount',60,'applications',jsonb_build_array(
    jsonb_build_object('currency','MXN','amount',60,'applied',60,'uuid',fiscal,'id',source_id)));
  id1:=gen_random_uuid();
  msg:=jsonb_build_object('org',org,'kind','receipt','version',1,'source','first','id',id1,'data',payload);
  PERFORM public.lc_receive(token,msg);
  m:=pg_temp.pair(bank,debt,60);
  ack:=public.lc_review(co,id1,'approve',NULL,hdr,m);
  IF public.lc_review(co,id1,'approve',NULL,hdr,m)->>'poliza_id' IS DISTINCT FROM ack->>'poliza_id' THEN RAISE EXCEPTION 'Acuse diferente'; END IF;
  id2:=gen_random_uuid();
  PERFORM public.lc_receive(token,msg||jsonb_build_object('id',id2,'source','second',
    'data',payload||'{"date":"2026-02-02"}'));
  BEGIN
    PERFORM public.lc_review(co,id2,'approve',NULL,hdr||'{"fecha":"2026-02-02"}',m);
    RAISE EXCEPTION 'Sobreaplicación';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_DEBT_BALANCE' THEN RAISE; END IF; END;
  ev:=gen_random_uuid();
  PERFORM public.lc_receive(token,msg||jsonb_build_object('id',ev,'source','second','version',2,
    'data',common||'{"date":"2026-02-02","amount":40,"bankId":"mx"}'));
  PERFORM public.lc_review(co,ev,'approve',NULL,hdr||'{"fecha":"2026-02-02"}',pg_temp.pair(bank,debt,40));
  -- Una corrección del primer cobro que coincide con el segundo vuelve a cotejarse.
  ack:=public.lc_receive(token,msg||jsonb_build_object('id',gen_random_uuid(),'version',2,
    'data',common||'{"date":"2026-02-02","amount":40,"bankId":"mx"}'));
  IF ack->>'status' IS DISTINCT FROM 'blocked' OR ack->>'reason' NOT LIKE 'Posible movimiento bancario%'
    THEN RAISE EXCEPTION 'Corrección duplicada %',ack; END IF;
  IF (public.lc_balances(co,'2026-02-02')->>'banks')::numeric<>100 THEN RAISE EXCEPTION 'Cambio de banco'; END IF;

  -- El CFDI de pago puede ser evidencia, nunca un segundo ingreso.
  fiscal:=upper(gen_random_uuid()::text);
  INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,
    receptor_rfc,receptor_nombre,concepto_principal,moneda,tipo_cambio,total,xml_raw,uuid_relacionado,related_docs)
    VALUES(fiscal,co,fiscal,'2026-02-03','P','EMITIDO','XAXX010101001','Empresa','CCC010101CC1','Cliente',
      'Pago','MXN',1,60,'<qa-rep/>',payload#>>'{applications,0,uuid}',jsonb_build_array(jsonb_build_object('idDocumento',payload#>>'{applications,0,uuid}','numParcialidad',1)));
  ev:=gen_random_uuid();
  PERFORM public.lc_receive(token,msg||jsonb_build_object('id',ev,'source','rep','kind','rep','data',common||
    jsonb_build_object('amount',60,'date','2026-02-03','uuid',fiscal,'relatedUuid',payload#>>'{applications,0,uuid}')));
  BEGIN
    PERFORM public.lc_review(co,ev,'approve',NULL,hdr||'{"fecha":"2026-02-03"}',m);
    RAISE EXCEPTION 'El REP volvió a cobrar';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_BANK_FISCAL' THEN RAISE; END IF; END;
  PERFORM public.lc_review(co,ev,'approve',NULL,hdr||'{"fecha":"2026-02-03","evidenceOnly":true}','[]');

  -- Traspaso legítimo de 100 MXN a 5 USD. No se puede cambiar la cuenta ni
  -- la paridad nominal aunque el cargo y el abono en pesos cuadren.
  ev:=gen_random_uuid();
  other:=common||'{"date":"2026-02-05","bankId":"mx","targetBankId":"us","targetCurrency":"USD","targetAmount":5}';
  PERFORM public.lc_receive(token,msg||jsonb_build_object('id',ev,'source','wire','kind','transfer','data',other));
  plan:=hdr||'{"fecha":"2026-02-05"}';
  m:=jsonb_build_array(jsonb_build_object('accountId',bank,'cargo',0,'abono',100),
    jsonb_build_object('accountId',usd,'cargo',100,'abono',0,'cargoMe',5,'abonoMe',0,'monedaOrigen','USD','tipoCambio',20));
  BEGIN
    PERFORM public.lc_review(co,ev,'approve',NULL,plan,jsonb_set(m,'{1,accountId}',to_jsonb(cash)));
    RAISE EXCEPTION 'Cuenta equivocada';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_SETTLEMENT_MISMATCH' THEN RAISE; END IF; END;
  BEGIN
    PERFORM public.lc_review(co,ev,'approve',NULL,plan,jsonb_set(m,'{1,cargoMe}','6'));
    RAISE EXCEPTION 'Nominal equivocado';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_SETTLEMENT_MISMATCH' THEN RAISE; END IF; END;
  PERFORM public.lc_review(co,ev,'approve',NULL,plan,m);
  ev:=gen_random_uuid();
  PERFORM public.lc_receive(token,msg||jsonb_build_object('id',ev,'source','wrong','data',
    common||'{"bankId":"us","date":"2026-02-10"}'));
  BEGIN
    PERFORM public.lc_review(co,ev,'approve',NULL,hdr||'{"fecha":"2026-02-10"}',pg_temp.pair(usd,debt,100));
    RAISE EXCEPTION 'Ingreso en cuenta de otra moneda';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_BANK_CURRENCY' THEN RAISE; END IF; END;
  IF (public.lc_balances(co,'2026-02-10')->>'banks')::numeric<>100 THEN RAISE EXCEPTION 'Traspaso duplicado'; END IF;

  ev:=gen_random_uuid();
  PERFORM public.lc_receive(token,msg||jsonb_build_object('id',ev,'source','march','data',
    common||'{"bankId":"mx","date":"2026-03-01","amount":20}'));
  PERFORM public.lc_review(co,ev,'approve',NULL,hdr||'{"fecha":"2026-03-01"}',pg_temp.pair(bank,debt,20));
  -- Sin equivalencia de caja ninguno de los dos códigos de efectivo permite
  -- señalar una cuenta bancaria en la revisión.
  FOREACH payment_method IN ARRAY ARRAY['EFECTIVO','01'] LOOP
    ev:=gen_random_uuid();
    PERFORM public.lc_receive(token,msg||jsonb_build_object('id',ev,'source','cash-'||payment_method,
      'data',common||jsonb_build_object('date','2026-06-01','amount',50,'method',payment_method)));
    BEGIN
      PERFORM public.lc_review(co,ev,'approve',NULL,hdr||'{"fecha":"2026-06-01"}',pg_temp.pair(bank,debt,50));
      RAISE EXCEPTION 'Efectivo sin cuenta';
    EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_BANK_ACCOUNT' THEN RAISE; END IF; END;
  END LOOP;
  INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,'cash:MXN',cash);
  PERFORM public.lc_review(co,ev,'approve',NULL,hdr||'{"fecha":"2026-06-01"}',pg_temp.pair(cash,debt,50));

  -- El saldo de agosto nunca se lleva a enero y usa la actividad ya reconstruida.
  ev:=gen_random_uuid();
  other:=common||'{"date":"2026-08-01","bankId":"mx","amount":120,"openAmount":120,"category":"apertura_bancaria"}';
  PERFORM public.lc_receive(token,msg||jsonb_build_object('id',ev,'source','opening:mx','data',other));
  plan:=hdr||'{"openingVerified":true,"fecha":"2026-01-01"}';
  BEGIN
    PERFORM public.lc_review(co,ev,'approve',NULL,plan,pg_temp.pair(bank,eq,120));
    RAISE EXCEPTION 'Se trasladó agosto al corte';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_VERIFY_BANK' THEN RAISE; END IF; END;
  BEGIN
    PERFORM public.upsert_poliza_atomic(co,'{"fecha":"2026-08-01T12:00:00-06:00","ejercicio":2026,
      "periodo":8,"tipo":"DIARIO","concepto":"Apertura manual","reviewStatus":"APROBADA"}',pg_temp.pair(bank,eq,100));
    PERFORM public.lc_review(co,ev,'approve',NULL,plan||'{"fecha":"2026-08-01"}',pg_temp.pair(bank,eq,100));
    RAISE EXCEPTION 'Se duplicó la apertura manual de agosto';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_VERIFY_BANK' THEN RAISE; END IF; END;
  PERFORM public.lc_review(co,ev,'approve',NULL,plan||'{"fecha":"2026-08-01"}',pg_temp.pair(bank,eq,100));
  IF (public.lc_balances(co,'2026-01-31')->>'banks')::numeric<>0
    OR (public.lc_balances(co,'2026-08-31')->>'banks')::numeric<>220 THEN RAISE EXCEPTION 'Saldo bancario fuera de periodo'; END IF;

  -- Dos facturas con mismo proveedor, fecha, importe y moneda deben coexistir
  -- cuando difieren folio y PDF. Un original con otro folio queda a revisión.
  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code)
    VALUES(co||'cost',co,'501.01','Flete','COSTOS','DEUDORA',1,true,'501.01');
  INSERT INTO public.third_parties(id,company_id,rfc,nombre,rol,pais,id_fiscal,cuenta_operacion_code,cuenta_contrapartida_code)
    VALUES(supplier,co,'XEXX010101000','Freight Test','PROVEEDOR','USA','QA-88','501.01','201.01');
  INSERT INTO storage.objects(bucket_id,name,metadata)
    VALUES('librecarga-pdf',path,'{"mimetype":"application/pdf","size":500}'),
      ('librecarga-pdf',org||'/'||repeat('b',64)||'.pdf','{"mimetype":"application/pdf","size":500}');
  other:=common||jsonb_build_object('reference','F-1','foreign',true,'thirdParty',org,'support','sha256:'||pdf);
  msg:=jsonb_build_object('org',org,'kind','purchase','version',1,'source','ext','data',other);
  m:=pg_temp.pair(co||'cost',ap,100);
  FOR i IN 1..4 LOOP
    ev:=gen_random_uuid();
    payload:=other||jsonb_build_object('reference',CASE WHEN i=3 THEN 'F-1' ELSE 'F-'||i END,
      'support','sha256:'||CASE WHEN i IN (3,4) THEN repeat('b',64) ELSE pdf END);
    ack:=public.lc_receive(token,msg||jsonb_build_object('source','ext'||i,'id',ev,'data',payload));
    IF ack->>'status'<>'pending' THEN RAISE EXCEPTION 'Recepción extranjera %',ack; END IF;
    initial:=jsonb_build_object('uuid','EXT-LC-'||upper(encode(sha256(convert_to(
      '['||to_json(co)::text||',"purchase","ext'||i||'",1]','UTF8')),'hex')),
      'third_party_id',supplier,'fecha','2026-02-01','tipo_comprobante','I','direction','RECIBIDO',
      'serie','EXT','folio',payload->>'reference','emisor_rfc','XEXX010101000','emisor_nombre','Freight Test',
      'receptor_rfc','XAXX010101001','receptor_nombre','Prueba','concepto_principal','Flete',
      'moneda','MXN','tipo_cambio',1,'subtotal',100,'total',100,'metodo_pago','PPD','forma_pago','03',
      'uso_cfdi','G03','is_foreign_no_cfdi',true,'xml_raw','','tax_breakdown',jsonb_build_object('base0',100));
    IF i IN (2,3) THEN
      BEGIN
        PERFORM public.lc_review(co,ev,'approve',NULL,hdr,m,initial);
        RAISE EXCEPTION 'Se duplicó documento extranjero %',i;
      EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_FOREIGN_DUPLICATE' THEN RAISE; END IF; END;
    ELSE
      BEGIN
        PERFORM public.lc_review(co,ev,'approve',NULL,hdr,m,initial||'{"foreign_country":"CAN"}');
        RAISE EXCEPTION 'El país cambió después de la vista previa';
      EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_FOREIGN_IDENTITY' THEN RAISE; END IF; END;
      PERFORM public.lc_review(co,ev,'approve',NULL,hdr,m,initial);
    END IF;
  END LOOP;
  IF (SELECT count(*) FROM public.cfdi_documents WHERE company_id=co AND is_foreign_no_cfdi)<>2
    THEN RAISE EXCEPTION 'Comprobantes extranjeros incorrectos'; END IF;
  -- Tras desactivar, el estado del vínculo tiene prioridad sobre proveedor y PDF.
  PERFORM public.lc_set_enabled(co,false);
  BEGIN
    PERFORM public.lc_foreign_check(co,ev,'sin-proveedor');
    RAISE EXCEPTION 'Previsualización activa sin conexión';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_NOT_CONNECTED' THEN RAISE; END IF; END;
  BEGIN
    PERFORM public.lc_review(co,ev,'approve',NULL,hdr,m,initial||'{"third_party_id":"sin-proveedor"}');
    RAISE EXCEPTION 'Aprobación activa sin conexión';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_NOT_CONNECTED' THEN RAISE; END IF; END;
END $test$;
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;
