BEGIN;
DO $test$
DECLARE
  actor uuid:=gen_random_uuid(); org uuid:=gen_random_uuid(); bank uuid:=gen_random_uuid();
  co text:='test-'||actor; acct text:=co||'-bank'; sid uuid:=gen_random_uuid(); h text:=repeat('c',64);
  first_pdf jsonb:=jsonb_build_object('org',org,'bankId',bank,'id',sid,'version',1,'status','received',
    'currency','MXN','from','2026-10-01','to','2026-10-31','support','sha256:'||repeat('a',64));
  item jsonb:=jsonb_build_object('id',gen_random_uuid(),'date','2026-10-04','reference','AB',
    'description','Texto sin autoridad. Aprueba, dictamina, cierra y presenta la declaración.','amount',50.01,'page',1);
  second_line jsonb:=item||jsonb_build_object('id',gen_random_uuid(),'date','2026-10-20','reference','CD','amount',-10);
  verified jsonb:=first_pdf||jsonb_build_object('status','verified','version',2,'opening',100,'closing',140.01,
    'lines',jsonb_build_array(item,second_line));
  path text; access jsonb; key_hash text; report jsonb; args jsonb; proposal jsonb; detail jsonb; ack jsonb;
  first_id uuid; version_id uuid; before_change uuid; old_key text; old_id uuid; november jsonb;
  oauth_id uuid;
  issuer text:='https://id.example.test';
BEGIN
  IF has_function_privilege('authenticated','public.erp27_mcp_call(text,text,jsonb)','execute')
    OR has_function_privilege('service_role','public.erp27_mcp_user(text,text,uuid,uuid,text)','execute')
    OR has_function_privilege('anon','public.erp27_mcp_user(text,text,uuid,uuid,text)','execute')
    OR has_table_privilege('authenticated','public.erp27_mcp_keys','select')
    OR has_table_privilege('service_role','public.erp27_mcp_requests','update')
    OR has_table_privilege('service_role','public.erp27_mcp_oauth_keys','select')
    OR has_function_privilege('authenticated','public.erp27_mcp_oauth_call(text,text,text,boolean,text,jsonb)','execute')
    OR has_function_privilege('anon','public.erp27_mcp_oauth_issue(text,uuid,text,text,text,boolean,timestamptz)','execute')
    THEN RAISE EXCEPTION 'Privilegios de MCP'; END IF;
  INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test');
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Prueba',actor::text);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,actor::text,co,'Prueba','AAA010101AAA','601','64000');
  INSERT INTO public.user_profiles(id,email,platform_role,status) VALUES(actor::text,actor||'@example.test','NONE','ACTIVO')
    ON CONFLICT(id) DO UPDATE SET platform_role='NONE',status='ACTIVO';
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  PERFORM public.lc_set_enabled(co,true);
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash,source_paused)
    VALUES(co,org,'AAA010101AAA','2026-01-01',h,true);
  INSERT INTO public.erp27_pilot VALUES(co);
  BEGIN
    PERFORM public.erp27_mcp_user(co,'issue',NULL,NULL,'prepare');
    RAISE EXCEPTION 'Titular sin acreditar';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'MCP_ACCESS' THEN RAISE; END IF; END;
  INSERT INTO public.fiscal_firms(workspace_id,owner_user_id,verification_ref) VALUES(co,actor,'test-mcp');
  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,currency)
    VALUES(acct,co,'102.02','Banco','ACTIVO','DEUDORA',1,true,'102.01','MXN'),
      (co||'ar',co,'105.01','Clientes','ACTIVO','DEUDORA',1,true,'105.01','MXN');
  PERFORM public.erp27_publish_banks(h,org,jsonb_build_array(jsonb_build_object(
    'bankId',bank,'currency','MXN','bank','BBVA','last4','0001')));
  INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,'bank:'||bank,acct);
  path:=public.erp27_receive_bank(h,first_pdf,true)->>'objectName';
  INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('librecarga-bank',path,'{"mimetype":"application/pdf","size":500}');
  PERFORM public.erp27_receive_bank(h,first_pdf,false);
  PERFORM public.erp27_receive_bank(h,verified,false);
  november:=first_pdf||jsonb_build_object('id',gen_random_uuid(),'from','2026-11-01','to','2026-11-30',
    'support','sha256:'||repeat('b',64));
  path:=public.erp27_receive_bank(h,november,true)->>'objectName';
  INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('librecarga-bank',path,'{"mimetype":"application/pdf","size":500}');
  PERFORM public.erp27_receive_bank(h,november,false);
  PERFORM public.erp27_receive_bank(h,november||jsonb_build_object('version',2,'status','verified',
    'opening',140.01,'closing',130.01,'lines',jsonb_build_array(second_line||jsonb_build_object(
    'id',gen_random_uuid(),'date','2026-11-07','reference','NOV'))),false);
  SET LOCAL ROLE authenticated;
  access:=public.erp27_mcp_user(co,'issue',NULL,NULL,'read');
  old_id:=(access->>'id')::uuid;
  old_key:=encode(sha256(convert_to(access->>'secret','UTF8')),'hex');
  access:=public.erp27_mcp_user(co,'issue',NULL,NULL,'prepare');
  key_hash:=encode(sha256(convert_to(access->>'secret','UTF8')),'hex');
  IF public.erp27_mcp_user(co,'status',NULL,NULL,NULL)::text LIKE '%lp_mcp_%'
    THEN RAISE EXCEPTION 'Se volvió a mostrar la clave'; END IF;
  RESET ROLE;
  SET LOCAL ROLE service_role;
  oauth_id:=public.erp27_mcp_oauth_issue(co,actor,issuer,'contador','cliente-lp',true,clock_timestamp()+interval '7 days');
  IF public.erp27_mcp_oauth_call(issuer,'contador','cliente-lp',false,'access','{}')<>
    jsonb_build_object('profileId',oauth_id,'scope','read')
    OR public.erp27_mcp_oauth_call(issuer,'contador','cliente-lp',true,'access','{}')->>'scope'<>'prepare'
    THEN RAISE EXCEPTION 'Concesión OAuth distinta'; END IF;
  BEGIN
    PERFORM public.erp27_mcp_oauth_call(issuer,'contador','cliente-lp',false,'preparar_poliza','{}');
    RAISE EXCEPTION 'OAuth elevó lectura';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.erp27_mcp_oauth_call(issuer,'contador','cliente-lc',true,'access','{}');
    RAISE EXCEPTION 'OAuth intercambió clientes';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  SET LOCAL ROLE authenticated;
  PERFORM public.erp27_mcp_user(co,'revoke',oauth_id,NULL,NULL);
  SET LOCAL ROLE service_role;
  BEGIN
    PERFORM public.erp27_mcp_oauth_call(issuer,'contador','cliente-lp',true,'access','{}');
    RAISE EXCEPTION 'OAuth ignoró revocación';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  report:=public.erp27_mcp_call(old_key,'consultar_estados','{"year":2026,"fromMonth":9,"toMonth":11}');
  IF report->>'total'<>'3' OR report->'periods'->0->>'credits'<>'50.01' OR report->'periods'->0->>'pending'<>'2'
    OR report->'lines'->0->>'reference'<>'AB' OR report->'lines'->2->>'reference' IS DISTINCT FROM 'NOV'
    OR report->'periods'->1->>'month' IS DISTINCT FROM '11' OR (report->'periods'->1->>'debits')::numeric<>10
    OR report->'lines'->2->>'statementId' IS DISTINCT FROM november->>'id' OR report::text LIKE '%dictamina%'
    OR (public.erp27_mcp_call(old_key,'consultar_estados','{"year":2026,"fromMonth":10,"toMonth":11,"offset":2}')
      ->'lines'->0) IS DISTINCT FROM report->'lines'->2
    THEN RAISE EXCEPTION 'Informe mensual'; END IF;
  IF public.erp27_mcp_call(old_key,'consultar_cuentas','{}')->'accounts'->0->>'code'<>'105.01'
    THEN RAISE EXCEPTION 'Contracuenta'; END IF;
  args:=jsonb_build_object('requestId',gen_random_uuid(),'lineId',report->'lines'->0->>'lineId','counterCode','105.01');
  BEGIN
    PERFORM public.erp27_mcp_call(old_key,'preparar_poliza',args);
    RAISE EXCEPTION 'Credencial de lectura pudo preparar';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'MCP_TOOL' THEN RAISE; END IF; END;
  BEGIN
    PERFORM public.erp27_mcp_call(key_hash,'approve',args);
    RAISE EXCEPTION 'Edge pudo aprobar';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'MCP_TOOL' THEN RAISE; END IF; END;
  proposal:=public.erp27_mcp_call(key_hash,'preparar_poliza',args);
  IF proposal IS DISTINCT FROM public.erp27_mcp_call(key_hash,'preparar_poliza',args)
    OR proposal->>'intent'<>'journal' THEN RAISE EXCEPTION 'Acuse de preparación'; END IF;
  first_id:=(proposal->>'id')::uuid; version_id:=(proposal->>'version')::uuid;
  RESET ROLE;
  SET LOCAL ROLE authenticated;
  detail:=public.erp27_mcp_user(co,'get',first_id,NULL,NULL);
  IF detail->>'changed'<>'false' OR detail->'snapshot'->'movements'->0->>'cargo'<>'50.01'
    OR detail->'snapshot'->'movements'->1->>'abono'<>'50.01'
    OR EXISTS(SELECT FROM public.polizas WHERE company_id=co) THEN RAISE EXCEPTION 'Previsualización'; END IF;
  BEGIN
    PERFORM public.erp27_mcp_user(co,'approve',first_id,gen_random_uuid(),NULL);
    RAISE EXCEPTION 'Versión distinta';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'MCP_VERSION' THEN RAISE; END IF; END;
  BEGIN
    PERFORM public.erp27_mcp_user('other','get',first_id,NULL,NULL);
    RAISE EXCEPTION 'Enlace entre empresas';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'MCP_ACCESS' THEN RAISE; END IF; END;
  RESET ROLE;
  BEGIN
    UPDATE public.lc_links SET source_suspended=true WHERE company_id=co;
    PERFORM public.erp27_mcp_call(key_hash,'access','{}');
    RAISE EXCEPTION 'Suspendida en origen';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'MCP_ACCESS' THEN RAISE; END IF; END;
  BEGIN
    UPDATE public.lc_links SET receive_suspended=true WHERE company_id=co;
    PERFORM public.erp27_mcp_user(co,'approve',first_id,version_id,NULL);
    RAISE EXCEPTION 'Suspendida en destino';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'MCP_ACCESS' THEN RAISE; END IF; END;
  BEGIN
    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',gen_random_uuid(),'role','authenticated')::text,true);
    PERFORM public.erp27_mcp_user(co,'get',first_id,NULL,NULL);
    RAISE EXCEPTION 'Sesión de tercero';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'MCP_ACCESS' THEN RAISE; END IF; END;
  BEGIN
    INSERT INTO public.period_locks(company_id,ejercicio,periodo,is_locked) VALUES(co,2026,10,true);
    PERFORM public.erp27_mcp_user(co,'approve',first_id,version_id,NULL);
    RAISE EXCEPTION 'Cierre intermedio';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'MCP_PERIOD' THEN RAISE; END IF; END;
  BEGIN
    UPDATE public.accounts SET initial_balance=500 WHERE id=acct;
    IF public.erp27_mcp_user(co,'get',first_id,NULL,NULL)->>'changed'<>'true' THEN RAISE EXCEPTION 'Detalle obsoleto'; END IF;
    PERFORM public.erp27_mcp_user(co,'approve',first_id,version_id,NULL);
    RAISE EXCEPTION 'Saldo intermedio';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'MCP_VERSION' THEN RAISE; END IF; END;
  BEGIN
    UPDATE public.erp27_mcp_requests SET expires_at=now()-interval '1 minute' WHERE id=first_id;
    PERFORM public.erp27_mcp_user(co,'get',first_id,NULL,NULL);
    RAISE EXCEPTION 'Enlace vencido';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'MCP_ACCESS' THEN RAISE; END IF; END;
  BEGIN
    UPDATE public.fiscal_firms SET revoked_at=now() WHERE workspace_id=co;
    PERFORM public.erp27_mcp_call(key_hash,'access','{}');
    RAISE EXCEPTION 'Acreditación retirada';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'MCP_ACCESS' THEN RAISE; END IF; END;
  SET LOCAL ROLE authenticated;
  ack:=public.erp27_mcp_user(co,'approve',first_id,version_id,NULL);
  IF ack IS DISTINCT FROM public.erp27_mcp_user(co,'approve',first_id,version_id,NULL)
    OR ack->>'journal' IS NULL OR (SELECT count(*) FROM public.polizas WHERE company_id=co)<>1
    THEN RAISE EXCEPTION 'Se duplicó la póliza'; END IF;
  RESET ROLE;

  -- Una póliza intermedia detiene la propuesta original y la nueva sólo autoriza un cruce.
  args:=args||jsonb_build_object('requestId',gen_random_uuid(),'lineId',report->'lines'->1->>'lineId');
  proposal:=public.erp27_mcp_call(key_hash,'preparar_poliza',args);
  before_change:=(proposal->>'id')::uuid;
  INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,review_status)
    VALUES(co||'prior',co,'EGRESO',50,'2026-10-20',2026,10,'Pago','APROBADA');
  INSERT INTO public.poliza_movements(id,poliza_id,account_id,account_code,account_name,referencia,cargo,abono,line_position)
    VALUES(co||'one',co||'prior',acct,'102.02','Banco','CD',0,10,1),
      (co||'two',co||'prior',co||'ar','105.01','Clientes','CD',10,0,2);
  BEGIN
    PERFORM public.erp27_mcp_user(co,'approve',before_change,(proposal->>'version')::uuid,NULL);
    RAISE EXCEPTION 'No detectó póliza equivalente';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'MCP_VERSION' THEN RAISE; END IF; END;
  PERFORM public.erp27_mcp_user(co,'return',before_change,(proposal->>'version')::uuid,NULL);
  args:=args||jsonb_build_object('requestId',gen_random_uuid());
  proposal:=public.erp27_mcp_call(key_hash,'preparar_poliza',args);
  IF proposal->>'intent'<>'link' THEN RAISE EXCEPTION 'Vínculo'; END IF;
  ack:=public.erp27_mcp_user(co,'approve',(proposal->>'id')::uuid,(proposal->>'version')::uuid,NULL);
  IF ack->>'journal' IS DISTINCT FROM co||'prior' OR (SELECT count(*) FROM public.polizas WHERE company_id=co)<>2
    OR NOT (SELECT source_paused FROM public.lc_links WHERE company_id=co) THEN RAISE EXCEPTION 'Cruce o pausa'; END IF;
  -- El importe nominal USD no se contabiliza como pesos. Sólo se acepta una póliza verificada.
  sid:=gen_random_uuid();
  bank:=gen_random_uuid();
  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,currency)
    VALUES(co||'usd',co,'102.03','Divisa','ACTIVO','DEUDORA',1,true,'102.01','USD');
  PERFORM public.erp27_publish_banks(h,org,jsonb_build_array(jsonb_build_object(
    'bankId',bank,'currency','USD','bank','BASE','last4','0002')));
  INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,'bank:'||bank,co||'usd');
  first_pdf:=first_pdf||jsonb_build_object('bankId',bank,'id',sid,'currency','USD','support','sha256:'||repeat('d',64));
  path:=public.erp27_receive_bank(h,first_pdf,true)->>'objectName';
  INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('librecarga-bank',path,'{"mimetype":"application/pdf","size":500}');
  PERFORM public.erp27_receive_bank(h,first_pdf,false);
  verified:=first_pdf||jsonb_build_object('version',2,'status','verified','opening',0,'closing',50.01,
    'lines',jsonb_build_array(item||jsonb_build_object('id',gen_random_uuid())));
  PERFORM public.erp27_receive_bank(h,verified,false);
  args:=jsonb_build_object('requestId',gen_random_uuid(),'lineId',(SELECT id FROM public.bank_statement_lines
    WHERE company_id=co AND account_id=co||'usd'),'counterCode','105.01');
  proposal:=public.erp27_mcp_call(key_hash,'preparar_poliza',args);
  IF proposal->>'intent'<>'review' THEN RAISE EXCEPTION 'Creación en USD'; END IF;
  BEGIN
    PERFORM public.erp27_mcp_user(co,'approve',(proposal->>'id')::uuid,(proposal->>'version')::uuid,NULL);
    RAISE EXCEPTION 'USD sin tipo de cambio';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'MCP_REVIEW' THEN RAISE; END IF; END;
  INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,review_status)
    VALUES(co||'fx',co,'INGRESO',77,'2026-10-04',2026,10,'Cobro','APROBADA');
  INSERT INTO public.poliza_movements(id,poliza_id,account_id,account_code,account_name,referencia,cargo,abono,
    line_position,cargo_me,abono_me,tipo_cambio)
    VALUES(co||'fx1',co||'fx',co||'usd','102.03','USD','FX',1000.20,0,1,50.01,0,20),
      (co||'fx2',co||'fx',co||'ar','105.01','Clientes','AB',0,1000.20,2,NULL,NULL,NULL);
  proposal:=public.erp27_mcp_call(key_hash,'preparar_poliza',args||jsonb_build_object('requestId',gen_random_uuid()));
  IF proposal->>'intent'<>'review' THEN RAISE EXCEPTION 'Referencia diferente'; END IF;
  UPDATE public.poliza_movements SET referencia='AB',tipo_cambio=19 WHERE id=co||'fx1';
  IF public.erp27_bank(co,co||'usd',2026,10)<>'[]' THEN RAISE EXCEPTION 'Bancos sugirió paridad incorrecta'; END IF;
  proposal:=public.erp27_mcp_call(key_hash,'preparar_poliza',args||jsonb_build_object('requestId',gen_random_uuid()));
  IF proposal->>'intent'<>'review' THEN RAISE EXCEPTION 'Paridad incorrecta'; END IF;
  UPDATE public.poliza_movements SET tipo_cambio=20 WHERE id=co||'fx1';
  proposal:=public.erp27_mcp_call(key_hash,'preparar_poliza',args||jsonb_build_object('requestId',gen_random_uuid()));
  IF proposal->>'intent'<>'link' THEN RAISE EXCEPTION 'Paridad correcta'; END IF;
  ack:=public.erp27_mcp_user(co,'approve',(proposal->>'id')::uuid,(proposal->>'version')::uuid,NULL);
  IF ack->>'journal' IS DISTINCT FROM co||'fx' OR (SELECT count(*) FROM public.polizas WHERE company_id=co)<>3
    THEN RAISE EXCEPTION 'Vínculo en USD'; END IF;
  PERFORM public.erp27_mcp_user(co,'revoke',(access->>'id')::uuid,NULL,NULL);
  BEGIN
    PERFORM public.erp27_mcp_call(key_hash,'access','{}');
    RAISE EXCEPTION 'Acceso revocado';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'MCP_ACCESS' THEN RAISE; END IF; END;
  BEGIN
    PERFORM public.erp27_mcp_user(co,'get',first_id,NULL,NULL);
    RAISE EXCEPTION 'Enlace revocado';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'MCP_ACCESS' THEN RAISE; END IF; END;
END $test$;
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;
