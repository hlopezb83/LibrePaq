-- Ensayo con dos operadores reales del catálogo local y contenido inventado en memoria.
BEGIN;
CREATE FUNCTION pg_temp.fix_user(who uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',who,'role','authenticated')::text,true);
END $$;
CREATE FUNCTION pg_temp.fix_pdf(label text,prev text DEFAULT '') RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE pdf bytea:=convert_to('%PDF-1.5 '||label||' %%EOF','UTF8'); reply jsonb;
BEGIN
  reply:=public.fiscal_dossier('fix-lab',202601,jsonb_build_object('action','upload','pdf',encode(pdf,'base64'),
    'data',jsonb_build_object('kind','support','rfc','AAA010101AAA','name',label||'.pdf','folio','LAB001',
      'reason','Respaldo generado en laboratorio','replaces',prev,'reference','','paidOn','','update',0,'surcharge',0,'concepts','[]'::jsonb)));
  RETURN reply||jsonb_build_object('evidence','sha256:'||encode(sha256(pdf),'hex'));
END $$;
CREATE FUNCTION pg_temp.fix_call(act text,base jsonb,extra jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.rectify_exercise('fix-lab',2026,act,base||extra)
$$;
CREATE FUNCTION pg_temp.fix_error(act text,base jsonb,expect_code text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    PERFORM pg_temp.fix_call(act,base);
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE<>expect_code THEN RAISE; END IF;
    RETURN;
  END;
  RAISE EXCEPTION 'Se permitió % con estado esperado %',act,expect_code;
END $$;

DO $ensayo$
DECLARE
  co text:='fix-lab'; owner_id uuid:=gen_random_uuid(); prep uuid:=gen_random_uuid();
  org uuid:=gen_random_uuid(); bank uuid:=gen_random_uuid(); token text:=repeat('e',64);
  sid uuid:=gen_random_uuid(); first_id uuid:=gen_random_uuid(); second_id uuid:=gen_random_uuid();
  acct uuid; book uuid; proposal uuid; record_id uuid; req uuid; run_id uuid;
  prior jsonb; replacement jsonb; later jsonb; base jsonb; w jsonb; data jsonb; result jsonb;
  prepare_data jsonb; approval jsonb; made jsonb; before_source jsonb; rows_data jsonb;
  path text; role_name text; h text:='sha256:'||repeat('9',64); reason text:='Revisión del comprobante de prueba';
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon','service_role','authenticated','authenticator'] LOOP
    IF has_table_privilege(role_name,'public.rebuild_rectifications','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      OR has_function_privilege(role_name,'public.rectify_exercise(text,integer,text,jsonb)','EXECUTE')<>(role_name='authenticated')
      THEN RAISE EXCEPTION 'Permisos inesperados %',role_name; END IF;
  END LOOP;
  INSERT INTO auth.users(id,email) VALUES(owner_id,owner_id||'@example.test'),(prep,prep||'@example.test');
  INSERT INTO public.user_profiles(id,email,platform_role,status)
    VALUES(owner_id,owner_id||'@example.test','NONE','ACTIVO'),(prep,prep||'@example.test','NONE','ACTIVO')
    ON CONFLICT(id) DO UPDATE SET platform_role='NONE',status='ACTIVO';
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Laboratorio',owner_id);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,owner_id,co,'Prueba','AAA010101AAA','601','64000');
  INSERT INTO public.workspace_members(id,workspace_id,user_id,email,role,invited_by,status,access_scope)
    VALUES('prep-fix',co,prep,prep||'@example.test','AUXILIAR',owner_id,'ACTIVO','ALL_COMPANIES');
  PERFORM pg_temp.fix_user(owner_id);
  PERFORM public.lc_set_enabled(co,true);
  INSERT INTO public.fiscal_firms(workspace_id,owner_user_id,verification_ref) VALUES(co,owner_id,'ensayo');
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash,source_paused)
    VALUES(co,org,'AAA010101AAA','2026-01-01',token,true);
  INSERT INTO public.erp27_pilot VALUES(co);
  PERFORM public.erp27_publish_banks(token,org,jsonb_build_array(
    jsonb_build_object('bankId',bank,'currency','MXN','bank','BASE','last4','0500')));
  PERFORM public.fiscal_manage_staff(co,'prep-fix',prep::text,true);
  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,currency,parent_code)
    VALUES('fix-root',co,'102-01-000','Bancos','ACTIVO','DEUDORA',2,false,'102.01','MXN',NULL),
          ('fix-bank',co,'102-01-001','Anterior','ACTIVO','DEUDORA',3,true,'102.01','MXN','102-01-000'),
          ('fix-in',co,'401-01-001','Ingreso','INGRESOS','ACREEDORA',3,true,'401.01','MXN',NULL);
  INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,'bank:'||bank,'fix-bank');
  INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,origin,review_status)
    VALUES('fix-j',co,'INGRESO',1,'2026-10-08',2026,10,'Póliza de ensayo','ADD_AUTO','APROBADA');
  INSERT INTO public.poliza_movements(id,poliza_id,account_id,account_code,account_name,cargo,abono)
    SELECT 'line-'||id,'fix-j',id,code,name,CASE WHEN id='fix-bank' THEN 20 ELSE 0 END,
      CASE WHEN id='fix-bank' THEN 0 ELSE 20 END FROM public.accounts WHERE id IN ('fix-in','fix-bank');
  INSERT INTO public.rebuild_access VALUES(co,2026,owner_id,'review'),(co,2026,prep,'prepare');
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.fix_user(prep);
  prior:=pg_temp.fix_pdf('Inicial');
  w:=public.rebuild_exercise(co,2026,'start',jsonb_build_object('request',gen_random_uuid()));
  book:=(w#>>'{books,draft,id}')::uuid;
  run_id:=(w->>'run')::uuid;
  PERFORM pg_temp.fix_user(owner_id);
  w:=public.rebuild_exercise(co,2026,'bank',jsonb_build_object('run',run_id,'revision',0,'request',gen_random_uuid(),
    'bankId',bank,'code','102-01-001','validFrom','2026-01-01','evidence',prior->>'evidence'));
  SELECT (item->>'id')::uuid INTO STRICT acct FROM jsonb_array_elements(w#>'{books,draft,accounts}') item
    WHERE item->>'bankId'=bank::text;
  PERFORM pg_temp.fix_user(prep);
  proposal:=gen_random_uuid();
  w:=public.rebuild_exercise(co,2026,'opening',jsonb_build_object('run',run_id,'revision',1,'request',proposal,
    'accountId',acct,'evidence',prior->>'evidence','date','2026-01-01','currency','MXN','bankBalance','0.00',
    'nominal','0.00','mxn','0.00','rate','1','transit','[]'::jsonb));
  PERFORM pg_temp.fix_user(owner_id);
  w:=public.rebuild_exercise(co,2026,'reviewOpening',jsonb_build_object('run',run_id,'revision',2,'request',gen_random_uuid(),
    'accountId',acct,'proposal',proposal,'decision','approve','evidence',prior->>'evidence'));

  -- Tres referencias se resuelven juntas, sin retocar ninguna fila histórica.
  replacement:=pg_temp.fix_pdf('Segundo',prior->>'id');
  base:=jsonb_build_object('run',run_id,'revision',3);
  result:=pg_temp.fix_call('list',base);
  IF result#>'{options,0,revisions}' IS DISTINCT FROM '[1,2,3]'::jsonb OR result#>'{options,0,replacement}' IS DISTINCT FROM replacement->'id'
    THEN RAISE EXCEPTION 'No se detectó la cadena documental'; END IF;
  proposal:=gen_random_uuid();
  prepare_data:=base||jsonb_build_object('request',proposal,'signature',result#>>'{options,0,signature}','reason',reason);
  PERFORM pg_temp.fix_error('prepare',prepare_data,'42501');
  PERFORM pg_temp.fix_user(prep);
  PERFORM pg_temp.fix_error('prepare',prepare_data||'{"signature":"inventada"}','40001');
  PERFORM pg_temp.fix_error('prepare',prepare_data||'{"importe":"20"}','22023');
  PERFORM pg_temp.fix_error('list',base||jsonb_build_object('run',gen_random_uuid()),'40001');
  made:=pg_temp.fix_call('prepare',prepare_data);
  IF made IS DISTINCT FROM pg_temp.fix_call('prepare',prepare_data) OR made->>'revision' IS DISTINCT FROM '4'
    THEN RAISE EXCEPTION 'Preparación duplicada'; END IF;
  approval:=jsonb_build_object('run',run_id,'revision',4,'request',gen_random_uuid(),'proposal',proposal,'reason',reason);
  PERFORM pg_temp.fix_error('approve',approval,'42501');
  PERFORM pg_temp.fix_user(owner_id);
  PERFORM pg_temp.fix_error('approve',approval||'{"revision":3}','40001');
  -- Otra sustitución entre la propuesta y la firma obliga a devolverla.
  later:=pg_temp.fix_pdf('Tercero',replacement->>'id');
  PERFORM pg_temp.fix_error('approve',approval,'40001');
  result:=pg_temp.fix_call('reject',approval);
  IF result#>>'{history,0,status}' IS DISTINCT FROM 'rejected' THEN RAISE EXCEPTION 'Falta rechazo'; END IF;
  PERFORM pg_temp.fix_user(prep);
  prepare_data:=base||jsonb_build_object('request',gen_random_uuid(),'signature',result#>>'{options,0,signature}',
    'reason',reason,'revision',5);
  result:=pg_temp.fix_call('prepare',prepare_data);
  PERFORM pg_temp.fix_user(owner_id);
  approval:=approval||jsonb_build_object('proposal',prepare_data->'request','request',gen_random_uuid(),'revision',6);
  result:=pg_temp.fix_call('approve',approval);
  w:=public.rebuild_exercise(co,2026,'workspace');
  IF result IS DISTINCT FROM pg_temp.fix_call('approve',approval) OR w->>'revision' IS DISTINCT FROM '7'
    OR w#>>'{workspace,blocked}' IS DISTINCT FROM 'false' OR jsonb_array_length(w#>'{workspace,links}')<>3
    OR EXISTS(SELECT FROM jsonb_array_elements(w#>'{workspace,links}') item WHERE item->'documentId' IS DISTINCT FROM later->'id')
    THEN RAISE EXCEPTION 'No se resolvieron los respaldos sustituidos'; END IF;
  RESET ROLE;
  IF (SELECT count(*) FROM public.rebuild_supports WHERE document_id=(prior->>'id')::uuid)<>3
    THEN RAISE EXCEPTION 'Se sobrescribió la evidencia inicial'; END IF;
  -- La operación de recepción crea su propia vista bancaria. El ensayo sólo modifica B.
  data:=jsonb_build_object('org',org,'bankId',bank,'id',sid,'version',1,'status','received',
    'currency','MXN','from','2026-10-01','to','2026-10-31','support',h);
  path:=public.erp27_receive_bank(token,data,true)->>'objectName';
  INSERT INTO storage.objects(bucket_id,name,metadata)
    VALUES('librecarga-bank',path,'{"mimetype":"application/pdf","size":500}');
  PERFORM public.erp27_receive_bank(token,data,false);
  rows_data:=jsonb_build_array(
    jsonb_build_object('id',first_id,'date','2026-10-08','amount',10,'description','Prueba','reference','ABC','page',1),
    jsonb_build_object('id',second_id,'date','2026-10-08','amount',10,'description','Prueba','reference','ABC','page',1));
  data:=data||jsonb_build_object('version',2,'status','verified','lines',rows_data,'opening',0,'closing',20);
  PERFORM public.erp27_receive_bank(token,data,false);
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.fix_user(prep);
  w:=public.rebuild_exercise(co,2026,'importBridge',base||jsonb_build_object('request',gen_random_uuid(),'revision',7,
    'statement',sid,'version',2,'accountId',acct,'evidence',h,'lines',jsonb_build_array(first_id,second_id)));
  RESET ROLE;
  data:=jsonb_set(data||'{"version":3}','{lines}',jsonb_build_array(rows_data->0||'{"amount":20}'));
  PERFORM public.erp27_receive_bank(token,data,false);
  SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) INTO before_source FROM public.bank_statement_lines x WHERE x.company_id=co;
  SET LOCAL ROLE authenticated;
  base:=base||'{"revision":8}';
  result:=pg_temp.fix_call('list',base);
  IF result#>>'{options,0,kind}' IS DISTINCT FROM 'statement' OR jsonb_array_length(result#>'{options,0,lines}')<>2
    THEN RAISE EXCEPTION 'La lectura corregida no se propuso'; END IF;
  prepare_data:=base||jsonb_build_object('request',gen_random_uuid(),'signature',result#>>'{options,0,signature}','reason',reason);
  result:=pg_temp.fix_call('prepare',prepare_data);
  approval:=approval||jsonb_build_object('request',gen_random_uuid(),'proposal',prepare_data->'request','revision',9);
  PERFORM pg_temp.fix_user(owner_id);
  result:=pg_temp.fix_call('approve',approval);
  IF result IS DISTINCT FROM pg_temp.fix_call('approve',approval) OR result->>'receiptRevision' IS DISTINCT FROM '10'
    OR result#>>'{history,0,status}' IS DISTINCT FROM 'approved' OR result->'options' IS DISTINCT FROM '[]'::jsonb
    THEN RAISE EXCEPTION 'Corrección no idempotente'; END IF;
  w:=public.rebuild_exercise(co,2026,'workspace');
  IF w#>>'{workspace,blocked}' IS DISTINCT FROM 'false' OR w#>>'{cash,lines,0,amount}' IS DISTINCT FROM '20.00'
    OR jsonb_array_length(w#>'{cash,lines}')<>1 OR w#>>'{workspace,statements,0,version}' IS DISTINCT FROM '3'
    THEN RAISE EXCEPTION 'La lectura corregida no se reflejó en B'; END IF;
  record_id:=(w#>>'{cash,lines,0,id}')::uuid;
  PERFORM pg_temp.fix_user(prep);
  w:=public.rebuild_exercise(co,2026,'allocate',base||jsonb_build_object('request',gen_random_uuid(),'revision',10,
    'reason',reason,'evidence',later->>'evidence','parts',jsonb_build_array(jsonb_build_object(
      'line',record_id,'movement','line-fix-bank','nominal','20.00','rate','1','mxn','20.00'))));
  RESET ROLE;
  IF (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM public.bank_statement_lines x WHERE x.company_id=co)
      IS DISTINCT FROM before_source OR (SELECT count(*) FROM public.rebuild_journals WHERE book_id=book)<>0
      OR NOT (SELECT source_paused FROM public.lc_links WHERE company_id=co)
    THEN RAISE EXCEPTION 'Se modificó la fuente o se publicó una póliza'; END IF;
  data:=jsonb_set(data||'{"version":4,"closing":30}','{lines,0,amount}','30');
  PERFORM public.erp27_receive_bank(token,data,false);
  SET LOCAL ROLE authenticated;
  base:=base||'{"revision":11}';
  result:=pg_temp.fix_call('list',base);
  IF result#>>'{options,0,reserved}' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Reserva ignorada'; END IF;
  PERFORM pg_temp.fix_error('prepare',base||jsonb_build_object('request',gen_random_uuid(),
    'signature',result#>>'{options,0,signature}','reason',reason),'22023');
  RESET ROLE;
  UPDATE public.fiscal_company_grants SET revoked_at=clock_timestamp() WHERE company_id=co AND user_id=prep::text;
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.fix_error('list',base,'42501');
  RESET ROLE;
END $ensayo$;
ROLLBACK;
