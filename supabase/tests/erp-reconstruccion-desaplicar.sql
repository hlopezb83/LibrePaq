-- Ensayo con dos operadores reales del catálogo local y contenido inventado en memoria.
BEGIN;
CREATE FUNCTION pg_temp.fix_user(who uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',who,'role','authenticated')::text,true);
END $$;
CREATE FUNCTION pg_temp.fix_pdf(label text,prev text DEFAULT '') RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE pdf bytea:=convert_to('%PDF-1.5 '||label||' %%EOF','UTF8'); reply jsonb;
BEGIN
  reply:=public.fiscal_dossier('undo-lab',202601,jsonb_build_object('action','upload','pdf',encode(pdf,'base64'),
    'data',jsonb_build_object('kind','support','rfc','AAA010101AAA','name',label||'.pdf','folio','LAB001',
      'reason','Respaldo generado en laboratorio','replaces',prev,'reference','','paidOn','','update',0,'surcharge',0,'concepts','[]'::jsonb)));
  RETURN reply||jsonb_build_object('evidence','sha256:'||encode(sha256(pdf),'hex'));
END $$;
CREATE FUNCTION pg_temp.act(who uuid,w jsonb,act text,args jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_temp.fix_user(who);
  RETURN public.rebuild_exercise('undo-lab',2026,act,args||jsonb_build_object('request',gen_random_uuid(),
    'run',w->'run','revision',w->'revision','evidence',w#>'{workspace,documents,0,digest}'));
END $$;
CREATE FUNCTION pg_temp.undo(act text,args jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.unapply_exercise('undo-lab',2026,act,args)
$$;
CREATE FUNCTION pg_temp.denied(act text,args jsonb,expected text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    PERFORM pg_temp.undo(act,args);
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE<>expected THEN RAISE; END IF;
    RETURN;
  END;
  RAISE EXCEPTION 'Se permitió %',act;
END $$;
DO $ensayo$
DECLARE
  co text:='undo-lab'; owner_id uuid:=gen_random_uuid(); prep uuid:=gen_random_uuid();
  org uuid:=gen_random_uuid(); bank uuid:=gen_random_uuid(); token text:=repeat('e',64);
  sid uuid:=gen_random_uuid(); item jsonb; i int; line_id uuid; approved uuid; incoming jsonb; initial jsonb;
  acct uuid; book uuid; proposal uuid; run_id uuid;
  prior jsonb; base jsonb; w jsonb; data jsonb; result jsonb;
  prepare_data jsonb; approval jsonb; made jsonb; before_source jsonb; rows_data jsonb;
  path text; role_name text; h text:='sha256:'||repeat('9',64); reason text:='Revisión del comprobante de prueba';
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon','service_role','authenticated','authenticator'] LOOP
    IF has_table_privilege(role_name,'public.rebuild_unapply_log','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      OR has_function_privilege(role_name,'public.unapply_exercise(text,integer,text,jsonb)','EXECUTE')<>(role_name='authenticated')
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
  INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,origin,review_status)
    VALUES('fix-k',co,'INGRESO',2,'2026-10-08',2026,10,'Póliza secundaria','ADD_AUTO','APROBADA');
  INSERT INTO public.poliza_movements(id,poliza_id,account_id,account_code,account_name,cargo,abono)
    SELECT 'aux-'||id,'fix-k',id,code,name,CASE WHEN id='fix-bank' THEN 10 ELSE 0 END,
      CASE WHEN id='fix-bank' THEN 0 ELSE 10 END FROM public.accounts WHERE id IN ('fix-in','fix-bank');
  initial:=public.rebuild_source(co,2026);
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
  SELECT (x->>'id')::uuid INTO STRICT acct FROM jsonb_array_elements(w#>'{books,draft,accounts}') x
    WHERE x->>'bankId'=bank::text;
  PERFORM pg_temp.fix_user(prep);
  proposal:=gen_random_uuid();
  w:=public.rebuild_exercise(co,2026,'opening',jsonb_build_object('run',run_id,'revision',1,'request',proposal,
    'accountId',acct,'evidence',prior->>'evidence','date','2026-01-01','currency','MXN','bankBalance','-6.00',
    'nominal','0.00','mxn','0.00','rate','1','transit',jsonb_build_array(
      jsonb_build_object('id','tt4','amount','3.00','evidence',prior->>'evidence'),
      jsonb_build_object('id','tt5','amount','3.00','evidence',prior->>'evidence'))));
  PERFORM pg_temp.fix_user(owner_id);
  w:=public.rebuild_exercise(co,2026,'reviewOpening',jsonb_build_object('run',run_id,'revision',2,'request',gen_random_uuid(),
    'accountId',acct,'proposal',proposal,'decision','approve','evidence',prior->>'evidence'));

  RESET ROLE;
  data:=jsonb_build_object('org',org,'bankId',bank,'id',sid,'version',1,'status','received',
    'currency','MXN','from','2026-10-01','to','2026-10-31','support',h);
  path:=public.erp27_receive_bank(token,data,true)->>'objectName';
  INSERT INTO storage.objects(bucket_id,name,metadata)
    VALUES('librecarga-bank',path,'{"mimetype":"application/pdf","size":500}');
  PERFORM public.erp27_receive_bank(token,data,false);
  SELECT jsonb_agg(jsonb_build_object('date','2026-10-08','amount',x,'id',gen_random_uuid(),
    'description','Prueba','reference','ABC'||n,'page',1) ORDER BY n)
    INTO rows_data FROM unnest(ARRAY[10,10,2,3,3,1]) WITH ORDINALITY amounts(x,n);
  data:=data||jsonb_build_object('version',2,'status','verified','lines',rows_data,'opening',0,'closing',29);
  PERFORM public.erp27_receive_bank(token,data,false);
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.fix_user(prep);
  w:=public.rebuild_exercise(co,2026,'importBridge',jsonb_build_object('run',run_id,'request',gen_random_uuid(),'revision',3,
    'statement',sid,'version',2,'accountId',acct,'evidence',h,'lines',(SELECT jsonb_agg(x->'id') FROM jsonb_array_elements(rows_data) x)));
  FOR i IN 1..6 LOOP
    item:=rows_data->(i-1);
    SELECT (l->>'id')::uuid INTO STRICT line_id FROM jsonb_array_elements(w#>'{cash,lines}') l
      WHERE l->>'sourceKey'='LC:'||sid||':'||(item->>'id');
    IF i IN (4,5) THEN
      w:=pg_temp.act(prep,w,'clearTransit',jsonb_build_object('opening',proposal,'transitId','tt'||i,'line',line_id,'reason',reason));
      IF i=4 THEN
        w:=pg_temp.act(owner_id,w,'reviewTransit',jsonb_build_object('proposal',w->'request','decision','approve'));
      END IF;
    ELSE
      w:=pg_temp.act(prep,w,'allocate',jsonb_build_object('reason',reason,'parts',jsonb_build_array(jsonb_build_object(
        'line',line_id,'movement',CASE WHEN i<=2 THEN 'line-fix-bank' ELSE 'aux-fix-bank' END,
        'nominal',item->>'amount','rate','1','mxn',item->>'amount'))));
      IF i=1 THEN approved:=(w->>'request')::uuid; END IF;
      IF i<>3 THEN
        w:=pg_temp.act(owner_id,w,'reviewGroup',jsonb_build_object('proposal',w->'request','reason',reason,
          'decision',CASE WHEN i=6 THEN 'reject' ELSE 'approve' END));
      END IF;
    END IF;
  END LOOP;
  base:=jsonb_build_object('run',run_id,'revision',w->'revision');
  IF w#>>'{books,draft,journals}' IS DISTINCT FROM '1' OR pg_temp.undo('list',base)->'options' IS DISTINCT FROM '[]'::jsonb
    THEN RAISE EXCEPTION 'La operación normal no permite reversiones arbitrarias'; END IF;
  RESET ROLE;
  incoming:=jsonb_build_array(rows_data->0,rows_data->1||'{"amount":11}',rows_data->2||'{"amount":1}',
    rows_data->3||'{"amount":5}',rows_data->4||'{"date":"2026-10-09"}');
  data:=data||jsonb_build_object('version',3,'lines',incoming,'closing',30);
  PERFORM public.erp27_receive_bank(token,data,false);
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.fix_user(prep);
  -- UNAPPLY_READY
  result:=pg_temp.undo('list',base);
  IF jsonb_array_length(result#>'{options,0,changes}') IS DISTINCT FROM 5
    OR jsonb_array_length(result#>'{options,0,parts}') IS DISTINCT FROM 3
    OR jsonb_array_length(result#>'{options,0,transit}') IS DISTINCT FROM 2
    OR result#>'{options,0,journals}' IS DISTINCT FROM '["fix-j"]'::jsonb THEN RAISE EXCEPTION 'Plan incorrecto %',result; END IF;
  prepare_data:=base||jsonb_build_object('request',gen_random_uuid(),'signature',result#>>'{options,0,signature}',
    'reason',reason,'evidence',prior->>'evidence');
  PERFORM pg_temp.denied('prepare',prepare_data||'{"amount":"10.00"}','22023');
  PERFORM pg_temp.denied('prepare',prepare_data||'{"evidence":"inventada"}','22023');
  PERFORM pg_temp.denied('prepare',prepare_data||'{"signature":"inventada"}','40001');
  PERFORM pg_temp.denied('list',base||jsonb_build_object('run',gen_random_uuid()),'40001');
  PERFORM pg_temp.fix_user(owner_id);
  PERFORM pg_temp.denied('prepare',prepare_data,'42501');
  PERFORM pg_temp.fix_user(prep);
  made:=pg_temp.undo('prepare',prepare_data);
  IF made IS DISTINCT FROM pg_temp.undo('prepare',prepare_data) THEN RAISE EXCEPTION 'Alta duplicada'; END IF;
  PERFORM pg_temp.denied('prepare',prepare_data||'{"reason":"Otro motivo"}','22023');
  approval:=jsonb_build_object('run',run_id,'revision',made->'revision','request',gen_random_uuid(),
    'proposal',made->'proposal','signature',made->'signature','reason',reason);
  PERFORM pg_temp.denied('approve',approval,'42501');
  RESET ROLE;
  data:=jsonb_set(data||'{"version":4,"closing":31}','{lines,1,amount}','12');
  PERFORM public.erp27_receive_bank(token,data,false);
  SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) INTO before_source FROM public.bank_statement_lines x WHERE x.company_id=co;
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.fix_user(owner_id);
  PERFORM pg_temp.denied('approve',approval,'40001');
  result:=pg_temp.undo('reject',approval);
  IF result IS DISTINCT FROM pg_temp.undo('reject',approval) THEN RAISE EXCEPTION 'Rechazo duplicado'; END IF;
  PERFORM pg_temp.fix_user(prep);
  base:=base||jsonb_build_object('revision',result->'revision');
  result:=pg_temp.undo('list',base);
  IF result#>>'{history,0,status}' IS DISTINCT FROM 'rejected'
    OR result#>>'{options,0,version}' IS DISTINCT FROM '4' THEN RAISE EXCEPTION 'Falta devolución'; END IF;
  prepare_data:=prepare_data||base||jsonb_build_object('request',gen_random_uuid(),'signature',result#>'{options,0,signature}');
  made:=pg_temp.undo('prepare',prepare_data);
  approval:=approval||jsonb_build_object('revision',made->'revision','request',gen_random_uuid(),
    'proposal',made->'proposal','signature',made->'signature');
  PERFORM pg_temp.fix_user(owner_id);
  BEGIN
    RESET ROLE;
    INSERT INTO public.period_locks(company_id,ejercicio,periodo,is_locked) VALUES(co,2026,10,true);
    SET LOCAL ROLE authenticated;
    PERFORM pg_temp.denied('approve',approval,'40001');
    RAISE EXCEPTION USING ERRCODE='Z0004';
  EXCEPTION WHEN SQLSTATE 'Z0004' THEN NULL; END;
  BEGIN
    RESET ROLE;
    INSERT INTO public.rebuild_years(run_id,owner_id,active_book,enabled,generation) VALUES(run_id,owner_id,book,true,1);
    SET LOCAL ROLE authenticated;
    PERFORM pg_temp.denied('approve',approval,'40001');
    RAISE EXCEPTION USING ERRCODE='Z0004';
  EXCEPTION WHEN SQLSTATE 'Z0004' THEN NULL; END;
  PERFORM pg_temp.denied('approve',approval||'{"revision":0}','40001');
  PERFORM pg_temp.denied('approve',approval||'{"signature":"invalida"}','40001');
  result:=pg_temp.undo('approve',approval);
  IF result IS DISTINCT FROM pg_temp.undo('approve',approval) THEN RAISE EXCEPTION 'Reversión duplicada'; END IF;
  base:=base||jsonb_build_object('revision',result->'revision');
  w:=public.rebuild_exercise(co,2026,'workspace');
  IF w#>>'{books,draft,journals}' IS DISTINCT FROM '0' OR jsonb_array_length(w#>'{cash,groups}')<>1
    OR w#>>'{cash,groups,0,proposal}' IS DISTINCT FROM approved::text OR w#>'{cash,clearances}' IS DISTINCT FROM '[]'::jsonb
    OR w#>>'{workspace,blocked}' IS DISTINCT FROM 'true' OR w#>'{workspace,links}' @> '[{"valid":false}]'
    THEN RAISE EXCEPTION 'La reversión afectó una reserva independiente o habilitó el corte antes de rectificar'; END IF;
  PERFORM pg_temp.fix_user(prep);
  IF made IS DISTINCT FROM pg_temp.undo('prepare',prepare_data) THEN RAISE EXCEPTION 'Reintento sin acuse'; END IF;
  result:=public.rectify_exercise(co,2026,'list',base);
  IF result#>>'{options,0,reserved}' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'Persiste la reserva'; END IF;
  made:=public.rectify_exercise(co,2026,'prepare',base||jsonb_build_object('request',gen_random_uuid(),
    'signature',result#>'{options,0,signature}','reason',reason));
  PERFORM pg_temp.fix_user(owner_id);
  PERFORM public.rectify_exercise(co,2026,'approve',jsonb_build_object('request',gen_random_uuid(),
    'run',run_id,'revision',made->'revision','proposal',made->'request','reason',reason));
  w:=public.rebuild_exercise(co,2026,'workspace');
  IF w#>>'{workspace,blocked}' IS DISTINCT FROM 'false' OR jsonb_array_length(w#>'{cash,lines}')<>5
    THEN RAISE EXCEPTION 'No se liberó la rectificación'; END IF;
  SELECT (l->>'id')::uuid INTO STRICT line_id FROM jsonb_array_elements(w#>'{cash,lines}') l
    WHERE l->>'sourceKey'='LC:'||sid||':'||(rows_data#>>'{1,id}');
  w:=pg_temp.act(prep,w,'allocate',jsonb_build_object('reason',reason,'parts',jsonb_build_array(jsonb_build_object(
    'line',line_id,'movement','line-fix-bank','nominal','10.00','rate','1','mxn','10.00'))));
  w:=pg_temp.act(owner_id,w,'reviewGroup',jsonb_build_object('proposal',w->'request','decision','approve'));
  RESET ROLE;
  IF (SELECT count(*) FROM public.rebuild_unapply_log)<>4
    OR NOT EXISTS(SELECT FROM public.rebuild_unapply_log WHERE request_id=(approval->>'proposal')::uuid
      AND jsonb_array_length(archive->'lines')=3 AND jsonb_array_length(archive->'groups')=3
      AND jsonb_array_length(archive->'transit')=2 AND jsonb_array_length(archive->'journals')=1)
    OR (SELECT count(*) FROM public.rebuild_journals WHERE book_id=book)<>1
    OR (SELECT count(*) FROM public.rebuild_lines WHERE book_id=book)<>3
    OR public.rebuild_source(co,2026) IS DISTINCT FROM initial
    OR (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM public.bank_statement_lines x WHERE x.company_id=co) IS DISTINCT FROM before_source
    OR NOT (SELECT source_paused FROM public.lc_links WHERE company_id=co)
    THEN RAISE EXCEPTION 'Archivo incompleto o alteración del original'; END IF;
  BEGIN
    DELETE FROM public.rebuild_unapply_log;
    RAISE EXCEPTION 'Se permitió eliminar la bitácora';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $ensayo$;
ROLLBACK;
