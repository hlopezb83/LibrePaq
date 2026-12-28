-- Expedientes sintéticos. Primero las aplicaciones, después la evidencia contable.
BEGIN;
DO $test$
DECLARE
  actor uuid:=gen_random_uuid(); org uuid:=gen_random_uuid(); bank uuid:=gen_random_uuid();
  co text:='test-'||actor; acct text:=co||'-bank'; sid uuid:=gen_random_uuid(); h text:=encode(sha256(convert_to(co,'UTF8')),'hex');
  first_pdf jsonb:=jsonb_build_object('org',org,'bankId',bank,'id',sid,'version',1,'status','received',
    'currency','MXN','from','2026-08-01','to','2026-08-31','support','sha256:'||repeat('a',64));
  item jsonb:=jsonb_build_object('id',gen_random_uuid(),'date','2026-08-31','reference','AB',
    'description','Comision banco','amount',-4,'page',1);
  second_line jsonb:=item||jsonb_build_object('id',gen_random_uuid(),'date','2026-08-31','reference','CD','amount',-0.64);
  verified jsonb:=first_pdf||jsonb_build_object('status','verified','version',2,'opening',100,'closing',95.36,
    'lines',jsonb_build_array(item,second_line));
  path text; access jsonb; key_hash text; report jsonb; args jsonb; proposal jsonb; detail jsonb; ack jsonb;
  pair_id text; first_id uuid; version_id uuid; before_change uuid; old_key text; old_id uuid; november jsonb;
  oauth_id uuid;
  doc text:=upper(gen_random_uuid()::text); event record; phase int;
  issuer text:='https://id.example.test';
BEGIN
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

  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,currency)
    VALUES(co||'exp',co,'701.01','Comisiones','GASTOS','DEUDORA',1,true,'701.01','MXN'),
      (co||'iva',co,'118.01','IVA','ACTIVO','DEUDORA',1,true,'118.01','MXN');
  INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,
    receptor_rfc,receptor_nombre,concepto_principal,moneda,tipo_cambio,total,xml_raw,serie,folio,status_sat,metodo_pago)
    VALUES(doc,co,doc,'2026-09-02','I','RECIBIDO','CCC010101CC1','Banco','AAA010101AAA','Empresa',
        'Comisiones','MXN',1,4.64,'<prueba/>','F','9001','VIGENTE','PUE');
  SET LOCAL ROLE authenticated;

  access:=public.erp27_mcp_user(co,'issue',NULL,NULL,'read');
  old_id:=(access->>'id')::uuid;
  old_key:=encode(sha256(convert_to(access->>'secret','UTF8')),'hex');
  access:=public.erp27_mcp_user(co,'issue',NULL,NULL,'prepare');
  key_hash:=encode(sha256(convert_to(access->>'secret','UTF8')),'hex');
  SET LOCAL ROLE postgres;
  IF (public.erp27_mcp_call(old_key,'estado_recepcion','{"year":2026,"month":8}')->>'sourcePaused')::boolean IS NOT TRUE
    THEN RAISE EXCEPTION 'Pausa omitida'; END IF;
  FOR phase IN 1..3 LOOP
    IF phase=1 THEN
      report:=public.erp27_mcp_call(old_key,'expediente_poliza',jsonb_build_object('sourceId',item->>'id'));
      IF jsonb_array_length(report#>'{candidates,0,groupWith}') IS DISTINCT FROM 1
        OR jsonb_array_length(report->'journals')<>0 THEN RAISE EXCEPTION 'Falta candidato agrupado'; END IF;
    END IF;
    IF phase=2 THEN

      INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,cfdi_uuid,origin,review_status)
        VALUES(co||'_eg',co,'EGRESO',51,'2026-09-02',2026,9,'Prueba comisiones',doc,'ADD_AUTO','APROBADA');
      INSERT INTO public.poliza_movements(id,poliza_id,account_id,account_code,account_name,cargo,abono,line_position,cfdi_uuid)
        SELECT co||'_eg'||seq,co||'_eg',id,acc,acc,dr,cr,seq,doc
        FROM (VALUES(1,co||'exp','701.01',4,0),(2,co||'iva','118.01',0.64,0),
          (3,acct,'102.02',0,4),(4,acct,'102.02',0,0.64)) AS lines(seq,id,acc,dr,cr);
      UPDATE public.cfdi_documents SET poliza_id=co||'_eg' WHERE uuid=doc;
      INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,currency)
        VALUES(co||'target',co,'701.02','Comisiones financieras','GASTOS','DEUDORA',1,true,'701.01','MXN');
      INSERT INTO public.sat_watch(doc,company_id,uuid,checked_at,verified,priority) VALUES(doc,co,doc,now(),'VIGENTE',0)
        ON CONFLICT ON CONSTRAINT sat_watch_pkey DO UPDATE SET checked_at=now(),verified='VIGENTE',priority=0;
      args:=jsonb_build_object('journalId',co||'_eg','requestId',gen_random_uuid(),'reason','Comisión documentada',
        'changes',jsonb_build_array(jsonb_build_object('movementId',co||'_eg1','targetCode','701.02')));
      SET LOCAL ROLE service_role;
      BEGIN
        PERFORM public.erp27_mcp_call(old_key,'preparar_reclasificacion',args);
        RAISE EXCEPTION 'Preparación en lectura';
      EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'MCP_TOOL' THEN RAISE; END IF; END;
      proposal:=public.erp27_mcp_call(key_hash,'preparar_reclasificacion',args);
      IF proposal IS DISTINCT FROM public.erp27_mcp_call(key_hash,'preparar_reclasificacion',args)
        THEN RAISE EXCEPTION 'Propuesta repetida'; END IF;
      SET LOCAL ROLE postgres;
      IF (SELECT account_code FROM public.poliza_movements WHERE id=co||'_eg1')<>'701.01'
        THEN RAISE EXCEPTION 'Cambio antes de aprobar'; END IF;
      UPDATE public.accounts SET name='Nueva etiqueta' WHERE id=co||'target';
      SET LOCAL ROLE authenticated;
      BEGIN
        PERFORM public.erp27_mcp_user(co,'approve',(proposal->>'id')::uuid,(proposal->>'version')::uuid,NULL);
        RAISE EXCEPTION 'Aprobación vencida';
      EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'MCP_VERSION' THEN RAISE; END IF; END;
      SET LOCAL ROLE service_role;
      proposal:=public.erp27_mcp_call(key_hash,'preparar_reclasificacion',args||jsonb_build_object('requestId',gen_random_uuid()));
      SET LOCAL ROLE authenticated;
      ack:=public.erp27_mcp_user(co,'approve',(proposal->>'id')::uuid,(proposal->>'version')::uuid,NULL);
      IF ack IS DISTINCT FROM public.erp27_mcp_user(co,'approve',(proposal->>'id')::uuid,(proposal->>'version')::uuid,NULL)
        THEN RAISE EXCEPTION 'Acuse inestable'; END IF;
      SET LOCAL ROLE postgres;
      IF (SELECT count(*) FROM public.company_audit_logs WHERE company_id=co AND action='MCP_RECLASSIFY')<>1
        OR (SELECT account_code FROM public.poliza_movements WHERE id=co||'_eg1')<>'701.02'
        THEN RAISE EXCEPTION 'No aplicó exactamente una vez'; END IF;
      detail:=args;
    ELSIF phase=3 THEN
      UPDATE public.bank_statement_lines SET matched_movement_id=co||'_eg'||(case when cargo_banco=4 then '3' else '4' end) WHERE company_id=co;
      report:=public.erp27_mcp_call(old_key,'expediente_poliza',jsonb_build_object('sourceId',item->>'id'));
      IF jsonb_array_length(report#>'{journals,0,matches}') IS DISTINCT FROM 2
        OR report#>>'{journals,0,month}' IS DISTINCT FROM '9' OR report#>>'{journals,0,foreignReview}' IS DISTINCT FROM 'not_applicable'
        THEN RAISE EXCEPTION 'Cruce de dos líneas entre meses %',report; END IF;
      BEGIN
        PERFORM public.erp27_mcp_call(key_hash,'preparar_reclasificacion',detail||jsonb_build_object('requestId',gen_random_uuid()));
        RAISE EXCEPTION 'Reclasificación con cruces';
      EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'MCP_LINE' THEN RAISE; END IF; END;
    END IF;
    IF (SELECT count(*) FROM public.bank_statement_lines WHERE company_id=co)<>2 THEN RAISE EXCEPTION 'Faltan lineas'; END IF;
    FOR event IN SELECT id,cargo_banco FROM public.bank_statement_lines WHERE company_id=co ORDER BY cargo_banco DESC LOOP
      args:=jsonb_build_object('requestId',gen_random_uuid(),'lineId',event.id,'counterCode',case when event.cargo_banco=4 then '701.01' else '118.01' end);
      BEGIN
        SET LOCAL ROLE service_role;
        proposal:=public.erp27_mcp_call(key_hash,'preparar_poliza',args);
        IF proposal IS DISTINCT FROM public.erp27_mcp_call(key_hash,'preparar_poliza',args) THEN RAISE EXCEPTION 'Reintento inestable'; END IF;
        SET LOCAL ROLE postgres;
        report:=public.erp27_mcp_plan(co,args);
        IF proposal->>'intent' IS DISTINCT FROM report->>'intent' THEN RAISE EXCEPTION 'Plan distinto'; END IF;
        IF report->>'intent' IS DISTINCT FROM 'review' OR (phase=1 AND jsonb_array_length(report#>'{documents,0,groupWith}') IS DISTINCT FROM 1)
          THEN RAISE EXCEPTION 'No agrupó la comisión y el IVA %',report; END IF;
        IF jsonb_array_length(proposal->'groupLines') IS DISTINCT FROM 2 OR
          (proposal#>>'{groupLines,0,amount}')::numeric IS DISTINCT FROM -4::numeric OR
          (proposal#>>'{groupLines,1,amount}')::numeric IS DISTINCT FROM -0.64::numeric
          THEN RAISE EXCEPTION 'Falta una línea de la pareja'; END IF;
        IF event.cargo_banco=4 THEN
          pair_id:=proposal->>'id';
        ELSIF pair_id IS DISTINCT FROM proposal->>'id' THEN
          RAISE EXCEPTION 'Se duplicó la revisión por el segundo cargo';
        ELSE
          BEGIN
            PERFORM public.erp27_mcp_call(key_hash,'preparar_poliza',args||'{"counterCode":"701.02"}');
            RAISE EXCEPTION 'Aceptó otros argumentos para el mismo reintento';
          EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'MCP_VERSION' THEN RAISE; END IF; END;
        END IF;
        IF phase=3 THEN RAISE EXCEPTION 'Acepto ya conciliada'; END IF;
      EXCEPTION WHEN OTHERS THEN IF phase<>3 OR SQLERRM<>'MCP_LINE' THEN RAISE; END IF;

      END;
    END LOOP;
  END LOOP;

END $test$;
ROLLBACK;

BEGIN;
DO $test$
DECLARE
  actor uuid:=gen_random_uuid(); org uuid:=gen_random_uuid(); bank uuid:=gen_random_uuid();
  co text:='test-'||actor; acct text:=co||'-bank'; sid uuid:=gen_random_uuid(); h text:=encode(sha256(convert_to(co,'UTF8')),'hex');
  first_pdf jsonb:=jsonb_build_object('org',org,'bankId',bank,'id',sid,'version',1,'status','received',
    'currency','MXN','from','2026-08-01','to','2026-08-31','support','sha256:'||repeat('a',64));
  item jsonb:=jsonb_build_object('id',gen_random_uuid(),'date','2026-08-28','reference','AB',
    'description','Pago','amount',-580,'page',1);
  second_line jsonb:=item||jsonb_build_object('id',gen_random_uuid(),'date','2026-08-12','reference','CD','amount',1160);
  verified jsonb:=first_pdf||jsonb_build_object('status','verified','version',2,'opening',100,'closing',680,
    'lines',jsonb_build_array(item,second_line));
  path text; access jsonb; key_hash text; report jsonb; args jsonb; proposal jsonb; detail jsonb; ack jsonb;
  first_id uuid; version_id uuid; before_change uuid; old_key text; old_id uuid; november jsonb;
  oauth_id uuid;
  doc text:=gen_random_uuid()::text; event record; phase int;
  issuer text:='https://id.example.test';
BEGIN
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

  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,currency)
    VALUES(co||'exp',co,'701.01','Comisiones','GASTOS','DEUDORA',1,true,'701.01','MXN'),
      (co||'iva',co,'118.01','IVA','ACTIVO','DEUDORA',1,true,'118.01','MXN');
  INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,
    receptor_rfc,receptor_nombre,concepto_principal,moneda,tipo_cambio,total,xml_raw,serie,folio,status_sat,metodo_pago)
    VALUES(doc,co,doc,'2026-08-28','I','RECIBIDO','CCC010101CC1','Banco','AAA010101AAA','Empresa',
        'Honorarios','MXN',1,580,'<prueba/>','','1001','VIGENTE','PUE');
  doc:=gen_random_uuid()::text;
  INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,
    receptor_rfc,receptor_nombre,concepto_principal,moneda,tipo_cambio,total,xml_raw,serie,folio,status_sat,metodo_pago)
    VALUES(doc,co,doc,'2026-08-13','I','EMITIDO','AAA010101AAA','Empresa','CCC010101CC1','Cliente',
      'Prueba','MXN',1,1160,'<factura/>','F','1002','VIGENTE','PPD');
  INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,
    receptor_rfc,receptor_nombre,concepto_principal,moneda,tipo_cambio,total,xml_raw,serie,folio,status_sat,metodo_pago,uuid_relacionado)
    SELECT u,co,u,'2026-08-13','P','EMITIDO','AAA010101AAA','Empresa','CCC010101CC1','Cliente',
      'Prueba','MXN',1,1160,'<Comprobante><Complemento><Pagos><Pago FechaPago="2026-08-12T10:00:00"><DoctoRelacionado IdDocumento="'||doc||'" ImpPagado="1160" ImpSaldoInsoluto="0" NumParcialidad="1" MonedaDR="MXN"/></Pago></Pagos></Complemento></Comprobante>','P','15','VIGENTE','PUE',doc FROM (SELECT gen_random_uuid()::text u) x;
  SET LOCAL ROLE authenticated;

  access:=public.erp27_mcp_user(co,'issue',NULL,NULL,'read');
  old_id:=(access->>'id')::uuid;
  old_key:=encode(sha256(convert_to(access->>'secret','UTF8')),'hex');
  access:=public.erp27_mcp_user(co,'issue',NULL,NULL,'prepare');
  key_hash:=encode(sha256(convert_to(access->>'secret','UTF8')),'hex');
  SET LOCAL ROLE postgres;

  IF (SELECT count(*) FROM public.cfdi_documents WHERE company_id=co)<>3 THEN RAISE EXCEPTION 'fixture'; END IF;
  FOR event IN SELECT id,cargo_banco,abono_banco FROM public.bank_statement_lines WHERE company_id=co ORDER BY cargo_banco DESC LOOP
    args:=jsonb_build_object('requestId',gen_random_uuid(),'lineId',event.id,'counterCode',case when event.cargo_banco>0 then '701.01' else '105.01' end);
    SET LOCAL ROLE service_role;
    proposal:=public.erp27_mcp_call(key_hash,'preparar_poliza',args);
    IF proposal IS DISTINCT FROM public.erp27_mcp_call(key_hash,'preparar_poliza',args) THEN RAISE EXCEPTION 'Reintento inestable'; END IF;
    SET LOCAL ROLE postgres;
    IF proposal->>'intent' IS DISTINCT FROM 'review' OR (proposal->>'documentCount')::int IS DISTINCT FROM
      (CASE WHEN event.cargo_banco>0 THEN 1 ELSE 2 END) THEN RAISE EXCEPTION 'Antecedente omitido %',proposal; END IF;
  END LOOP;
  report:=public.erp27_mcp_call(old_key,'expediente_poliza',jsonb_build_object('uuid',doc));
  IF report#>>'{documents,1,payments,0,paymentDate}' IS DISTINCT FROM '2026-08-12'
     OR report#>>'{documents,1,payments,0,balance}' IS DISTINCT FROM '0' THEN
    IF report#>>'{documents,0,payments,0,paymentDate}' IS DISTINCT FROM '2026-08-12'
      OR report#>>'{documents,0,payments,0,balance}' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'Faltó REP %',report; END IF;
  END IF;
  UPDATE public.cfdi_documents SET fecha='2026-08-23' WHERE company_id=co;
  report:=public.erp27_mcp_plan(co,args);
  IF report#>>'{documents,0,paymentDateMatch}' IS DISTINCT FROM 'true' OR report->>'intent'<>'review'
    THEN RAISE EXCEPTION 'Usó fecha de emisión del complemento'; END IF;
END $test$;
ROLLBACK;
