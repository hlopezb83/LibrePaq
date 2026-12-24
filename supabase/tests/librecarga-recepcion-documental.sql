BEGIN;
DO $test$
DECLARE
  who uuid:=gen_random_uuid(); org uuid:=gen_random_uuid(); bank uuid:=gen_random_uuid();
  co text:='document-'||who; acct text:=co||'-bank'; sid uuid:=gen_random_uuid(); h text:=repeat('e',64);
  original jsonb:=jsonb_build_object('org',org,'bankId',bank,'id',sid,'version',1,'status','received',
    'currency','USD','from','2026-10-01','to','2026-10-31','support','sha256:'||repeat('b',64));
  line jsonb:=jsonb_build_object('id',gen_random_uuid(),'date','2026-10-04','reference','AB',
    'description','Cobro de prueba','amount',50.01,'page',1);
  verified jsonb:=original||jsonb_build_object('status','verified','version',2,'opening',100,'closing',150.01,
    'lines',jsonb_build_array(line));
  corrected jsonb:=verified||'{"version":3}';
  storage_path text; ack jsonb; listing jsonb; posted jsonb; prior_line text;
  preparer uuid:=gen_random_uuid(); draft_account uuid:=gen_random_uuid(); draft uuid;
  state jsonb; import_command jsonb;
  pending_reason constant text:='En LibrePaq, abre Integraciones → LibreCarga → Estados bancarios. Un contador debe elegir «Incorporar a conciliación».';
  link_reason constant text:='Revisa la vinculación y la equivalencia bancaria del estado.';
BEGIN
  IF has_function_privilege('authenticated','public.erp27_receive_document(text,jsonb,boolean)','execute')
     OR has_function_privilege('service_role','public.erp27_import_statement(text,uuid,int,text,text)','execute')
     OR has_function_privilege('anon','public.erp27_inbox_statements(text,int,int,uuid,int)','execute')
     OR has_function_privilege('authenticated','public.erp27_project_document(text,uuid,text,jsonb)','execute')
     THEN RAISE EXCEPTION 'Permisos inesperados'; END IF;

  INSERT INTO auth.users(id,email) VALUES(who,who||'@example.test');
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Despacho de prueba',who::text);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,who::text,co,'Cliente de prueba','AAA010101AAA','601','64000');
  INSERT INTO public.user_profiles(id,email,platform_role,status)
    VALUES(who::text,who||'@example.test','NONE','ACTIVO')
    ON CONFLICT(id) DO UPDATE SET platform_role='NONE',status='ACTIVO';
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',who,'role','authenticated')::text,true);
  PERFORM public.lc_set_enabled(co,true);
  INSERT INTO public.fiscal_firms(workspace_id,owner_user_id,verification_ref) VALUES(co,who,'documental');
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash,source_paused)
    VALUES(co,org,'AAA010101AAA','2026-01-01',h,true);
  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,currency)
    VALUES(acct,co,'102.42','Banco en dólares','ACTIVO','DEUDORA',1,true,'102.01','USD');
  INSERT INTO public.erp27_pilot VALUES(co);
  PERFORM public.erp27_publish_banks(h,org,jsonb_build_array(jsonb_build_object(
    'bankId',bank,'currency','USD','bank','BASE','last4','0042')));
  INSERT INTO public.period_locks(company_id,ejercicio,periodo,is_locked) VALUES(co,2026,10,true);

  IF public.erp27_document_preflight(h,org,bank,'BASE','0042','USD','2026-10-01','2026-10-31')
    ->>'documentOnly' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Se exigió un auxiliar'; END IF;
  BEGIN
    PERFORM public.erp27_document_preflight(h,org,bank,'BASE','9910','USD','2026-10-01','2026-10-31');
    RAISE EXCEPTION 'Se aceptó una identidad distinta';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_BANK_CATALOG' THEN RAISE; END IF; END;

  storage_path:=public.erp27_receive_document(h,original,true)->>'objectName';
  INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('librecarga-bank',storage_path,
    '{"mimetype":"application/pdf","size":512}');
  ack:=public.erp27_receive_document(h,original,false);
  IF public.erp27_receive_document(h,original,true) IS DISTINCT FROM ack
    OR public.erp27_receive_document(h,original,false) IS DISTINCT FROM ack
    THEN RAISE EXCEPTION 'No conservó acuse original'; END IF;
  BEGIN
    PERFORM public.erp27_receive_document(h,original||jsonb_build_object('id',gen_random_uuid()),true);
    RAISE EXCEPTION 'Se aceptó un PDF duplicado';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_BANK_DUPLICATE' THEN RAISE; END IF; END;
  BEGIN
    PERFORM public.erp27_receive_document(h,verified||'{"closing":0}',false);
    RAISE EXCEPTION 'Se aceptó un saldo incorrecto';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_BANK_BALANCE' THEN RAISE; END IF; END;
  PERFORM public.erp27_receive_document(h,verified,false);
  listing:=public.erp27_inbox_statements(co,2026,10,sid,2)->0;
  IF listing->'accountId'<>'null'::jsonb OR listing->>'canImport'<>'false'
     OR listing->'lines'<>jsonb_build_array(line) OR listing->>'integrated'<>'false'
     OR NOT public.erp27_read_pdf(storage_path)
     OR EXISTS(SELECT FROM public.bank_statement_lines WHERE company_id=co)
     OR EXISTS(SELECT FROM public.polizas WHERE company_id=co)
     THEN RAISE EXCEPTION 'Falló custodia sin equivalencia'; END IF;

  BEGIN
    PERFORM public.erp27_import_statement(co,sid,2,original->>'support',acct);
    RAISE EXCEPTION 'Se incorporó sin equivalencia';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_BANK_ACCOUNT' THEN RAISE; END IF; END;
  INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,'bank:'||bank,acct);
  IF EXISTS(SELECT FROM public.bank_statement_lines WHERE company_id=co)
    OR public.erp27_inbox_statements(co,2026,10,sid,2)->0->>'canImport' IS DISTINCT FROM 'true'
    THEN RAISE EXCEPTION 'La equivalencia incorporó líneas automáticamente'; END IF;
  BEGIN
    PERFORM public.erp27_import_statement(co,sid,2,original->>'support',acct);
    RAISE EXCEPTION 'Se incorporó en un periodo cerrado';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_BANK_LOCKED' THEN RAISE; END IF; END;
  DELETE FROM public.period_locks WHERE company_id=co AND ejercicio=2026 AND periodo=10;

  -- Separar custodia, equivalencia e incorporación con los permisos del ERP.
  BEGIN
    INSERT INTO auth.users(id,email) VALUES(preparer,preparer||'@example.test');
    INSERT INTO public.user_profiles(id,email,platform_role,status)
      VALUES(preparer::text,preparer||'@example.test','NONE','ACTIVO')
      ON CONFLICT(id) DO UPDATE SET platform_role='NONE',status='ACTIVO';
    INSERT INTO public.workspace_members(id,workspace_id,user_id,email,role,invited_by,status,access_scope)
      VALUES(co||'-prepare',co,preparer,preparer||'@example.test','AUXILIAR',who,'ACTIVO','ALL_COMPANIES');
    PERFORM public.fiscal_manage_staff(co,co||'-prepare',preparer::text,true);
    INSERT INTO public.rebuild_access VALUES(co,2026,preparer,'prepare');
    SET LOCAL ROLE authenticated;
    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',preparer,'role','authenticated')::text,true);
    state:=public.rebuild_exercise(co,2026,'start',jsonb_build_object('request',gen_random_uuid()));
    RESET ROLE;
    draft:=(state#>>'{books,draft,id}')::uuid;
    INSERT INTO public.rebuild_accounts(id,book_id,code,name,currency,nature,sat_group,postable,is_bank,bank_id,bank_source,valid_from,opening)
      VALUES(draft_account,draft,'102-01-001','Cuenta de ensayo en borrador','USD','DEUDORA','102.01',true,true,bank,
        jsonb_build_object('bankId',bank,'currency','USD','bank','BASE','last4','0042'),'2026-01-01',2000);
    INSERT INTO public.rebuild_openings(book_id,account_id,proposal,opening_date,currency,nominal,bank_balance,mxn,rate,
      transit,evidence,proposed_by,status,decided_by,decided_at,decision_evidence)
      VALUES(draft,draft_account,gen_random_uuid(),'2026-01-01','USD',100,100,2000,20,'[]',original->>'support',preparer,
        'approved',who,clock_timestamp(),original->>'support');
    import_command:=jsonb_build_object('request',gen_random_uuid(),'run',state->'run','revision',state->'revision',
      'statement',sid,'version',2,'evidence',original->>'support','accountId',draft_account,'lines',jsonb_build_array(line->'id'));

    SET LOCAL ROLE authenticated;
    listing:=public.rebuild_exercise(co,2026,'workspace')#>'{workspace,statements,0}';
    IF listing->>'reason' IS DISTINCT FROM pending_reason OR listing->>'canImport' IS DISTINCT FROM 'false'
      OR NOT EXISTS(SELECT FROM jsonb_array_elements(listing->'lines') item WHERE item->'imported'='false'::jsonb)
      THEN RAISE EXCEPTION 'El borrador no explicó la incorporación pendiente'; END IF;
    BEGIN
      PERFORM public.rebuild_exercise(co,2026,'importBridge',import_command);
      RAISE EXCEPTION 'Se omitió la incorporación autorizada al auxiliar';
    EXCEPTION WHEN invalid_parameter_value THEN
      IF SQLERRM<>'Actualiza el estado y revisa la verificación, versión y cuenta.' THEN RAISE; END IF;
    END;
    BEGIN
      PERFORM public.erp27_import_statement(co,sid,2,original->>'support',acct);
      RAISE EXCEPTION 'El preparador incorporó el documento al auxiliar tradicional';
    EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_BANK_STAFF' THEN RAISE; END IF; END;

    BEGIN
      RESET ROLE;
      PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',who,'role','authenticated')::text,true);
      DELETE FROM public.lc_mappings m WHERE m.company_id=co AND m.key='bank:'||bank;
      SET LOCAL ROLE authenticated;
      PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',preparer,'role','authenticated')::text,true);
      listing:=public.rebuild_exercise(co,2026,'workspace')#>'{workspace,statements,0}';
      IF listing->>'reason' IS DISTINCT FROM link_reason OR listing->>'canImport' IS DISTINCT FROM 'false'
        THEN RAISE EXCEPTION 'Se ocultó la equivalencia faltante'; END IF;
      RAISE SQLSTATE 'Z0092';
    EXCEPTION WHEN SQLSTATE 'Z0092' THEN NULL; END;
    BEGIN
      RESET ROLE;
      PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',who,'role','authenticated')::text,true);
      UPDATE public.lc_links l SET receive_suspended=true WHERE l.company_id=co;
      SET LOCAL ROLE authenticated;
      PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',preparer,'role','authenticated')::text,true);
      listing:=public.rebuild_exercise(co,2026,'workspace')#>'{workspace,statements,0}';
      IF listing->>'reason' IS DISTINCT FROM link_reason THEN RAISE EXCEPTION 'Se ocultó la suspensión'; END IF;
      RAISE SQLSTATE 'Z0092';
    EXCEPTION WHEN SQLSTATE 'Z0092' THEN NULL; END;

    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',who,'role','authenticated')::text,true);
    posted:=public.erp27_import_statement(co,sid,2,original->>'support',acct);
    IF posted->>'count' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'El contador no incorporó el renglón'; END IF;
    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',preparer,'role','authenticated')::text,true);
    listing:=public.rebuild_exercise(co,2026,'workspace')#>'{workspace,statements,0}';
    IF listing->>'reason' IS NOT NULL OR listing->>'canImport' IS DISTINCT FROM 'true'
      THEN RAISE EXCEPTION 'El borrador mantuvo un requisito satisfecho'; END IF;
    PERFORM public.rebuild_exercise(co,2026,'importBridge',import_command);
    RESET ROLE;
    IF (SELECT count(*) FROM public.rebuild_bridge_origins o WHERE o.book_id=draft AND o.statement_id=sid)<>1
      OR NOT EXISTS(SELECT FROM public.lc_links WHERE company_id=co AND source_paused)
      OR EXISTS(SELECT FROM public.polizas WHERE company_id=co)
      THEN RAISE EXCEPTION 'La incorporación al borrador cambió la pausa o produjo una póliza'; END IF;
    RAISE SQLSTATE 'Z0091';
  EXCEPTION WHEN SQLSTATE 'Z0091' THEN NULL; END;

  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',gen_random_uuid(),'role','authenticated')::text,true);
  BEGIN
    PERFORM public.erp27_inbox_statements(co,2026,10,sid,2);
    RAISE EXCEPTION 'Se leyó la evidencia sin permiso';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'BANK_ACCESS' THEN RAISE; END IF; END;
  IF public.erp27_read_pdf(storage_path) THEN RAISE EXCEPTION 'PDF de acceso público'; END IF;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',who,'role','authenticated')::text,true);

  posted:=public.erp27_import_statement(co,sid,2,original->>'support',acct);
  IF posted->>'count' IS DISTINCT FROM '1'
    OR public.erp27_import_statement(co,sid,2,original->>'support',acct) IS DISTINCT FROM posted
    THEN RAISE EXCEPTION 'Incorporación no idempotente'; END IF;
  SELECT id INTO STRICT prior_line FROM public.bank_statement_lines WHERE company_id=co AND account_id=acct;
  IF EXISTS(SELECT FROM public.polizas WHERE company_id=co)
    OR NOT EXISTS(SELECT FROM public.lc_links WHERE company_id=co AND source_paused)
    THEN RAISE EXCEPTION 'Efecto contable no autorizado'; END IF;

  UPDATE public.lc_links SET receive_suspended=true WHERE company_id=co;
  BEGIN
    PERFORM public.erp27_receive_document(h,corrected,false);
    RAISE EXCEPTION 'Se recibió evidencia con el enlace suspendido';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_SUSPENDED' THEN RAISE; END IF; END;
  UPDATE public.lc_links SET receive_suspended=false WHERE company_id=co;

  PERFORM public.erp27_receive_document(h,corrected,false);
  IF (SELECT id FROM public.bank_statement_lines WHERE company_id=co) IS DISTINCT FROM prior_line THEN
    RAISE EXCEPTION 'La recepción nueva cambió líneas incorporadas';
  END IF;
  BEGIN
    UPDATE public.bank_statement_lines SET matched_movement_id=gen_random_uuid()::text WHERE id=prior_line;
    RAISE EXCEPTION 'Se confirmó un cruce de una versión anterior';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'BANK_REVIEW_CHANGED' THEN RAISE; END IF; END;
  BEGIN
    PERFORM public.erp27_import_statement(co,sid,2,original->>'support',acct);
    RAISE EXCEPTION 'Se incorporó una versión anterior';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_BANK_CONFLICT' THEN RAISE; END IF; END;
  PERFORM public.erp27_import_statement(co,sid,3,original->>'support',acct);
  IF (SELECT id FROM public.bank_statement_lines WHERE company_id=co) IS DISTINCT FROM prior_line
    OR (SELECT count(*) FROM public.erp27_bank_imports WHERE company_id=co)<>2
    OR EXISTS(SELECT FROM public.polizas WHERE company_id=co)
    THEN RAISE EXCEPTION 'Cambió el renglón o se duplicó el asiento'; END IF;

  -- Una póliza aprobada parcialmente ligada no acredita todo el renglón.
  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,currency)
    VALUES(co||'-ar',co,'105.42','Cartera','ACTIVO','DEUDORA',1,true,'105.01','USD');
  INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,review_status)
    VALUES(co||'-voucher',co,'INGRESO',1,'2026-10-04 12:00Z',2026,10,'Cobro ficticio','APROBADA');
  INSERT INTO public.poliza_movements(id,poliza_id,account_id,account_code,account_name,cargo,abono,
    cargo_me,abono_me,tipo_cambio,line_position) VALUES
      (co||'-credit',co||'-voucher',acct,'102.42','Banco en dólares',1000.20,0,50.01,0,20,1),
      (co||'-offset',co||'-voucher',co||'-ar','105.42','Cartera',0,1000.20,0,50.01,20,2);
  INSERT INTO public.bank_statement_matches(id,company_id,bank_line_id,movement_id,poliza_id,matched_amount)
    VALUES(co||'-match',co,prior_line,co||'-credit',co||'-voucher',25);
  IF public.erp27_inbox_statements(co,2026,10,sid,3)->0->>'posted' IS DISTINCT FROM '0'
    THEN RAISE EXCEPTION 'Un cruce parcial apareció como contabilizado'; END IF;
  UPDATE public.bank_statement_matches SET matched_amount=50.01 WHERE id=co||'-match';
  IF public.erp27_inbox_statements(co,2026,10,sid,3)->0->>'posted' IS DISTINCT FROM '1'
    THEN RAISE EXCEPTION 'No se identificó el importe nominal completo'; END IF;
END $test$;
ROLLBACK;
