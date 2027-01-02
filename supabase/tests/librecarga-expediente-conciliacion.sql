BEGIN;
DO $test$
DECLARE
  actor uuid:=gen_random_uuid(); org uuid:=gen_random_uuid(); bank uuid:=gen_random_uuid();
  co text:='dossier-'||actor; acct text:=co||'-bank'; h text:=encode(sha256(convert_to(co,'UTF8')),'hex');
  shipment uuid:=gen_random_uuid(); purchase uuid:=gen_random_uuid(); pay uuid:=gen_random_uuid();
  fiscal text:=upper(gen_random_uuid()::text); pay_event uuid:=gen_random_uuid();
  sid uuid:=gen_random_uuid(); line uuid:=gen_random_uuid(); move uuid:=gen_random_uuid();
  captured timestamptz:=clock_timestamp();
  original jsonb:=jsonb_build_object('org',org,'bankId',bank,'id',sid,'version',1,'status','received',
    'currency','USD','from','2026-10-01','to','2026-10-31','support','sha256:'||repeat('d',64));
  statement_ jsonb:=original||jsonb_build_object('status','verified','version',2,'opening',300,'closing',108.20,
    'lines',jsonb_build_array(jsonb_build_object('id',line,'date','2026-10-04','reference','Lote',
      'description','Cargo agrupado de prueba','amount',-191.8,'page',1)));
  payload jsonb; picture jsonb; result jsonb; path text; credential text; original_count int;
BEGIN
  IF has_function_privilege('authenticated','public.lc_store_reconciliation_dossier(text,uuid,jsonb)','EXECUTE')
    OR has_function_privilege('anon','public.lc_reconciliation_dossier(text,text)','EXECUTE')
    OR has_function_privilege('service_role','public.lc_reconciliation_dossier_read(text,text)','EXECUTE')
    THEN RAISE EXCEPTION 'Permisos indebidos para expedientes'; END IF;

  INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test');
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Despacho de prueba',actor::text);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,actor::text,co,'Cliente de prueba','AAA010101AAA','601','64000');
  INSERT INTO public.user_profiles(id,email,platform_role,status)
    VALUES(actor::text,actor||'@example.test','NONE','ACTIVO')
    ON CONFLICT(id) DO UPDATE SET platform_role='NONE',status='ACTIVO';
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  PERFORM public.lc_set_enabled(co,true);
  INSERT INTO public.fiscal_firms(workspace_id,owner_user_id,verification_ref) VALUES(co,actor,'dossier');
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash,source_paused)
    VALUES(co,org,'AAA010101AAA','2026-01-01',h,true);
  INSERT INTO public.erp27_pilot VALUES(co);

  payload:=jsonb_build_object('org',org,'shipmentId',shipment,'reference','ELIMP00373',
    'capturedAt',to_char(captured AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'documents',jsonb_build_array(
      jsonb_build_object('kind','purchase','sourceId',purchase,'uuid',fiscal,'eventId',NULL,'version',NULL,
        'date','2026-10-13','currency','USD','amount','179.80','reference','FP-TEST'),
      jsonb_build_object('kind','payment','sourceId',pay,'eventId',pay_event,'version',2227,
        'relatedUuid',fiscal,'uuid',NULL,'date','2026-10-04','currency','USD','amount','179.80')),
    'applications',jsonb_build_array(jsonb_build_object(
      'id',gen_random_uuid(),'statementId',sid,'statementVersion',2,'lineId',line,'bankId',bank,
      'movementId',move,'documentUuid',fiscal,'paymentId',pay,'direction','withdrawal',
      'date','2026-10-04','currency','USD','amount','179.80','rate','18.071')));
  original_count:=(SELECT count(*) FROM public.lc_proposals WHERE company_id=co);
  result:=public.lc_store_reconciliation_dossier(h,org,payload);
  IF result->>'shipmentId'<>shipment::text OR result->>'documents'<>'2' OR result->>'applications'<>'1'
     OR public.lc_store_reconciliation_dossier(h,org,payload) IS DISTINCT FROM result
     OR original_count<>(SELECT count(*) FROM public.lc_proposals WHERE company_id=co)
     OR EXISTS(SELECT FROM public.bank_statement_lines WHERE company_id=co)
     OR EXISTS(SELECT FROM public.polizas WHERE company_id=co)
     THEN RAISE EXCEPTION 'La evidencia cambió la contabilidad o no es idempotente'; END IF;
  picture:=public.lc_reconciliation_dossier(co,'ELIMP00373');
  IF picture->>'sourcePaused' IS DISTINCT FROM 'true' OR picture#>>'{applications,0,bank,status}' IS DISTINCT FROM 'missing'
    THEN RAISE EXCEPTION 'Se confundió el pago de origen con la incorporación'; END IF;

  BEGIN
    PERFORM public.lc_store_reconciliation_dossier(h,org,jsonb_set(payload,'{applications,0,documentUuid}',to_jsonb(gen_random_uuid())));
    RAISE EXCEPTION 'La aplicación no corresponde al documento';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_DOSSIER_INPUT' THEN RAISE; END IF; END;
  BEGIN
    PERFORM public.lc_store_reconciliation_dossier(h,org,payload||jsonb_build_object('reference','ALTERADO'));
    RAISE EXCEPTION 'Se aceptó un contenido distinto para la misma captura';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_DOSSIER_STALE' THEN RAISE; END IF; END;

  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,currency)
    VALUES(acct,co,'102.42','Banco en dólares','ACTIVO','DEUDORA',1,true,'102.01','USD');
  PERFORM public.erp27_publish_banks(h,org,jsonb_build_array(jsonb_build_object(
    'bankId',bank,'currency','USD','bank','BASE','last4','0042')));
  INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,'bank:'||bank,acct);
  path:=public.erp27_receive_document(h,original,true)->>'objectName';
  INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('librecarga-bank',path,
    '{"mimetype":"application/pdf","size":512}');
  PERFORM public.erp27_receive_document(h,original,false);
  PERFORM public.erp27_receive_document(h,statement_,false);
  picture:=public.lc_reconciliation_dossier(co,shipment::text);
  IF picture#>>'{applications,0,bank,status}' IS DISTINCT FROM 'not_incorporated'
    OR picture#>>'{applications,0,bank,lineId}' IS NOT NULL THEN RAISE EXCEPTION 'Se confundió recepción con incorporación'; END IF;
  PERFORM public.erp27_import_statement(co,sid,2,original->>'support',acct);
  picture:=public.lc_reconciliation_dossier(co,'ELIMP00373');
  IF picture#>>'{applications,0,bank,status}' IS DISTINCT FROM 'incorporated'
    OR picture#>>'{applications,0,bank,hasLedgerMatch}' IS DISTINCT FROM 'false'
    OR picture#>>'{applications,0,amount}' IS DISTINCT FROM '179.80'
    THEN RAISE EXCEPTION 'El expediente alteró la porción o afirmó un cruce inexistente'; END IF;

  credential:=encode(sha256(convert_to(public.erp27_mcp_user(co,'issue',NULL,NULL,'read')->>'secret','UTF8')),'hex');
  IF public.erp27_mcp_call(credential,'expediente_conciliacion','{"expediente":"ELIMP00373"}') IS DISTINCT FROM picture
    THEN RAISE EXCEPTION 'MCP y la vista autenticada discrepan'; END IF;

  UPDATE public.lc_links SET source_suspended=true WHERE company_id=co;
  BEGIN
    PERFORM public.lc_store_reconciliation_dossier(h,org,payload);
    RAISE EXCEPTION 'Se aceptó evidencia desde un vínculo suspendido';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_SUSPENDED' THEN RAISE; END IF; END;
  IF (SELECT source_paused FROM public.lc_links WHERE company_id=co) IS NOT TRUE
    THEN RAISE EXCEPTION 'El expediente reanudó el vínculo'; END IF;
END $test$;
ROLLBACK;
