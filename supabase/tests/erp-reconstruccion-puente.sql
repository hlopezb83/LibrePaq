-- Operador receptor. Solo datos inventados y metadatos locales, sin archivos ni conexiones.
BEGIN;
CREATE FUNCTION pg_temp.reject_import(b uuid,request_data jsonb) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM public.rebuild_bridge_import(b,request_data);
  RAISE EXCEPTION 'La confirmación debió rechazarse.';
EXCEPTION WHEN invalid_parameter_value THEN NULL;
END $$;
DO $bridge$
DECLARE
  co text:='rebuild-bridge'; actor uuid:=gen_random_uuid(); reviewer uuid:=gen_random_uuid();
  org uuid:=gen_random_uuid(); bank uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid();
  h text:=repeat('7',64); acct text:='bridge-legacy-usd'; evidence text:='sha256:'||repeat('f',64);
  run_key uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid();
  draft_usd uuid:=gen_random_uuid(); source_1 uuid:=gen_random_uuid(); source_2 uuid:=gen_random_uuid();
  bank_data jsonb:=jsonb_build_object('bankId',bank,'currency','USD','bank','BASE','last4','0132');
  doc jsonb:=jsonb_build_object('org',org,'bankId',bank,'id',sid,'version',1,'status','received',
    'currency','USD','from','2026-10-01','to','2026-10-31','support',evidence);
  item jsonb:='{"date":"2026-10-04","amount":-10.25,"reference":"TEST","description":"Prueba","page":1}';
  rows_data jsonb:=jsonb_build_array(item||jsonb_build_object('id',source_1),item||jsonb_build_object('id',source_2));
  cmd jsonb:=jsonb_build_object('statement',sid,'version',3,'accountId',draft_usd,'evidence',evidence,
    'request',gen_random_uuid(),'revision',0,'run',run_key,'lines',jsonb_build_array(source_1));
  manual jsonb:=jsonb_build_object('sourceKey','otro-banco','date','2026-09-01','accountId',draft_usd,
    'request',gen_random_uuid(),'evidence',evidence,'amount','5.00','currency','USD');
  path text; summary jsonb; sample jsonb; before_source jsonb; src jsonb; view_data jsonb;
BEGIN
  INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test'),(reviewer,reviewer||'@example.test');
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Ensayo del puente',actor::text);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,actor::text,co,'Ensayo','AAA010101AAA','601','64000');
  INSERT INTO public.user_profiles(id,email,platform_role,status)
    VALUES(actor::text,actor||'@example.test','NONE','ACTIVO')
    ON CONFLICT(id) DO UPDATE SET platform_role='NONE',status='ACTIVO';
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  PERFORM public.lc_set_enabled(co,true);
  INSERT INTO public.fiscal_firms(workspace_id,owner_user_id,verification_ref) VALUES(co,actor,'ensayo');
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash,source_paused)
    VALUES(co,org,'AAA010101AAA','2026-01-01',h,true);
  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,currency)
    VALUES(acct,co,'102.03','Divisa','ACTIVO','DEUDORA',1,true,'102.01','USD');
  INSERT INTO public.erp27_pilot VALUES(co);
  PERFORM public.erp27_publish_banks(h,org,jsonb_build_array(bank_data));
  INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,'bank:'||bank,acct);
  INSERT INTO public.rebuild_access VALUES(co,2026,actor,'prepare');
  IF public.rebuild_exercise(co,2026,'access') IS DISTINCT FROM
      jsonb_build_object('company',co,'year',2026,'permission','prepare')
    THEN RAISE EXCEPTION 'La consulta de permiso inicial expuso datos del ejercicio.'; END IF;
  src:=public.rebuild_source(co,2026);
  INSERT INTO public.rebuild_runs(id,company_id,fiscal_year,captured_by,source_digest,source_catalog)
    VALUES(run_key,co,2026,actor,encode(sha256(convert_to(src::text,'UTF8')),'hex'),src-ARRAY['journals','lines']);
  INSERT INTO public.rebuild_books(id,run_id,kind) VALUES(a,run_key,'snapshot'),(b,run_key,'draft');
  INSERT INTO public.rebuild_accounts(book_id,source_id,code,name,currency,nature,sat_group,postable,is_bank)
    VALUES(a,acct,'102-01-001','Anterior','USD','DEUDORA','102.01',true,true);
  INSERT INTO public.rebuild_accounts(id,book_id,code,name,currency,nature,sat_group,postable,is_bank,
    bank_id,bank_source,valid_from,opening)
    VALUES(draft_usd,b,'102-01-001','Divisas','USD','DEUDORA','102.01',true,true,bank,bank_data,'2026-01-01',0);
  IF public.rebuild_bridge_summary(b)<>'[]' OR public.rebuild_bridge_changed(b)
    THEN RAISE EXCEPTION 'El borrador debe iniciar sin estados.'; END IF;
  path:=public.erp27_receive_bank(h,doc,true)->>'objectName';
  INSERT INTO storage.objects(bucket_id,name,metadata)
    VALUES('librecarga-bank',path,'{"mimetype":"application/pdf","size":500}');
  PERFORM public.erp27_receive_bank(h,doc,false);
  summary:=public.rebuild_bridge_summary(b)->0;
  IF summary->>'status' IS DISTINCT FROM 'received' OR summary->>'canImport'<>'false' OR summary->'lines'<>'[]'
    THEN RAISE EXCEPTION 'El operador debe ver la recepción sin poder aplicarla.'; END IF;
  PERFORM pg_temp.reject_import(b,cmd||'{"version":1}');
  BEGIN
    PERFORM public.erp27_receive_bank(h,doc||'{"version":2,"status":"withdrawn","lines":[]}',false);
    IF public.rebuild_bridge_summary(b)->0->>'status' IS DISTINCT FROM 'withdrawn'
      THEN RAISE EXCEPTION 'La retirada debe seguir visible.'; END IF;
    PERFORM pg_temp.reject_import(b,cmd||'{"version":2}');
    RAISE EXCEPTION USING ERRCODE='Z9999',MESSAGE='Deshacer el ensayo de retirada.';
  EXCEPTION WHEN SQLSTATE 'Z9999' THEN NULL; END;
  doc:=doc||jsonb_build_object('version',2,'status','review','lines',rows_data);
  PERFORM public.erp27_receive_bank(h,doc,false);
  summary:=public.rebuild_bridge_summary(b)->0;
  IF summary->>'status' IS DISTINCT FROM 'review' OR summary->>'canImport'<>'false' OR summary->'lines'<>'[]'
    THEN RAISE EXCEPTION 'No se debe proponer una lectura pendiente.'; END IF;
  PERFORM pg_temp.reject_import(b,cmd||'{"version":2}');
  PERFORM public.rebuild_bridge_manual(b,manual);
  FOR sample IN SELECT unnest(ARRAY[manual||'{"sourceKey":"lc:otro"}',manual||'{"date":"2026-10-31"}']) LOOP
    BEGIN
      PERFORM public.rebuild_bridge_manual(b,sample);
      RAISE EXCEPTION 'Se aceptó una captura reservada al puente.';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  END LOOP;
  doc:=doc||'{"version":3,"status":"verified","opening":50,"closing":29.50}';
  PERFORM public.erp27_receive_bank(h,doc,false);
  PERFORM pg_temp.reject_import(b,cmd);
  INSERT INTO public.rebuild_openings(book_id,account_id,proposal,opening_date,currency,nominal,bank_balance,mxn,
    rate,transit,evidence,proposed_by,status,decided_by,decided_at,decision_evidence)
    VALUES(b,draft_usd,gen_random_uuid(),'2026-01-01','USD',0,0,0,17.50,'[]',evidence,actor,'approved',
      reviewer,clock_timestamp(),evidence);
  summary:=public.rebuild_bridge_summary(b)->0;
  IF summary->>'status' IS DISTINCT FROM 'verified' OR summary->>'canImport' IS DISTINCT FROM 'true'
    OR jsonb_array_length(summary->'lines')<>2 OR summary->'lines'->0->>'amount'<>'-10.25'
    OR EXISTS(SELECT FROM public.rebuild_cash_lines WHERE book_id IN (a,b))
    THEN RAISE EXCEPTION 'La verificación debe ser una propuesta sin importación automática. %',summary->>'reason'; END IF;
  PERFORM public.erp27_publish_banks(h,org,jsonb_build_array(bank_data||'{"last4":"0999"}'));
  PERFORM pg_temp.reject_import(b,cmd);
  PERFORM public.erp27_publish_banks(h,org,jsonb_build_array(bank_data));
  UPDATE public.lc_links SET receive_suspended=true WHERE company_id=co;
  PERFORM pg_temp.reject_import(b,cmd);
  UPDATE public.lc_links SET receive_suspended=false WHERE company_id=co;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reviewer,'role','authenticated')::text,true);
  IF public.rebuild_bridge_summary(b)<>'[]' THEN RAISE EXCEPTION 'Se filtraron estados a otro usuario.'; END IF;
  PERFORM pg_temp.reject_import(b,cmd);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  FOR sample IN SELECT unnest(ARRAY['{"version":2}'::jsonb,'{"amount":"0.01"}','{"lines":[]}',
    jsonb_build_object('run',gen_random_uuid()),jsonb_build_object('accountId',gen_random_uuid()),
    jsonb_build_object('statement',gen_random_uuid()),
    jsonb_build_object('evidence','sha256:'||repeat('1',64)),jsonb_build_object('lines',jsonb_build_array(source_2,source_2)),
    jsonb_build_object('lines',jsonb_build_array(source_1,gen_random_uuid()))]) LOOP
    PERFORM pg_temp.reject_import(b,cmd||sample);
  END LOOP;
  IF EXISTS(SELECT FROM public.rebuild_cash_lines WHERE book_id=b)
    THEN RAISE EXCEPTION 'El rechazo de un lote inválido debe ser atómico.'; END IF;
  BEGIN
    PERFORM public.rebuild_record_line(b,2026,manual||'{"date":"2026-10-02"}');
    PERFORM pg_temp.reject_import(b,cmd);
    RAISE EXCEPTION USING ERRCODE='Z9999',MESSAGE='Deshacer el ensayo de solape manual.';
  EXCEPTION WHEN SQLSTATE 'Z9999' THEN NULL; END;
  UPDATE public.rebuild_access SET permission='read' WHERE company_id=co;
  IF public.rebuild_bridge_summary(b)->0->>'canImport' IS DISTINCT FROM 'false'
    THEN RAISE EXCEPTION 'El lector no puede confirmar.'; END IF;
  PERFORM pg_temp.reject_import(b,cmd);
  BEGIN
    PERFORM public.rebuild_exercise(co,2026,'importBridge',cmd);
    RAISE EXCEPTION 'El rol de consulta logró importar líneas.';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  UPDATE public.rebuild_access SET permission='prepare' WHERE company_id=co;
  SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) INTO before_source FROM public.bank_statement_lines m WHERE m.company_id=co;
  view_data:=public.rebuild_exercise(co,2026,'workspace');
  IF view_data#>>'{workspace,statements,0,canImport}' IS DISTINCT FROM 'true'
    OR view_data#>>'{workspace,statements,0,receipt,objectName}' IS DISTINCT FROM path
    OR view_data#>>'{workspace,statements,0,receipt,support}' IS DISTINCT FROM evidence
    OR view_data#>>'{workspace,blocked}' IS DISTINCT FROM 'false'
    THEN RAISE EXCEPTION 'Falta la propuesta verificada en el espacio de trabajo.'; END IF;
  -- RPC_IMPORT
  view_data:=public.rebuild_exercise(co,2026,'importBridge',cmd);
  IF view_data IS DISTINCT FROM public.rebuild_exercise(co,2026,'importBridge',cmd)
    OR view_data->>'receiptRevision' IS DISTINCT FROM '1'
    OR view_data#>>'{workspace,statements,0,lines,0,imported}' IS DISTINCT FROM 'true'
    THEN RAISE EXCEPTION 'La confirmación no devolvió un acuse repetible.'; END IF;
  PERFORM pg_temp.reject_import(b,cmd||jsonb_build_object('request',gen_random_uuid(),'revision',1));
  IF (SELECT count(*) FROM public.rebuild_cash_lines WHERE book_id=b)<>1
    OR public.rebuild_bridge_summary(b)->0->'lines'->0->>'imported' IS DISTINCT FROM 'true'
    OR public.rebuild_bridge_summary(b)->0->'lines'->1->>'imported' IS DISTINCT FROM 'false'
    THEN RAISE EXCEPTION 'Se debe importar solo la primera ocurrencia.'; END IF;
  cmd:=cmd||jsonb_build_object('request',gen_random_uuid(),'revision',1,'lines',jsonb_build_array(source_1,source_2));
  view_data:=public.rebuild_exercise(co,2026,'importBridge',cmd);
  IF view_data IS DISTINCT FROM public.rebuild_exercise(co,2026,'importBridge',cmd)
    OR view_data->>'revision' IS DISTINCT FROM '2' OR (SELECT count(*) FROM public.rebuild_events WHERE run_id=run_key)<>2
    THEN RAISE EXCEPTION 'El reintento generó eventos adicionales.'; END IF;
  IF (SELECT count(*) FROM public.rebuild_cash_lines WHERE book_id=b AND account_id=draft_usd AND amount=-10.25)<>2
    OR public.rebuild_bridge_summary(b)->0->>'canImport' IS DISTINCT FROM 'false'
    OR public.rebuild_bridge_changed(b) OR public.rebuild_bridge_summary(a)<>'[]'
    OR EXISTS(SELECT FROM public.rebuild_cash_lines WHERE book_id=a)
    OR EXISTS(SELECT FROM public.rebuild_journals WHERE book_id IN (a,b))
    OR EXISTS(SELECT FROM public.lc_proposals WHERE company_id=co)
    OR NOT (SELECT source_paused FROM public.lc_links WHERE company_id=co)
    OR (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.bank_statement_lines m WHERE m.company_id=co)
      IS DISTINCT FROM before_source
    THEN RAISE EXCEPTION 'Duplicado, alteración de A, de la fuente bancaria o del puente.'; END IF;
  -- La corrección verificada reutiliza el UUID, pero cambia el importe.
  doc:=jsonb_set(doc||'{"version":4,"closing":29.25}','{lines,0,amount}','-10.50');
  PERFORM public.erp27_receive_bank(h,doc,false);
  summary:=public.rebuild_bridge_summary(b)->0;
  IF NOT public.rebuild_bridge_changed(b) OR summary->>'needsReview' IS DISTINCT FROM 'true'
    OR summary->>'canImport'<>'false' OR (SELECT sum(amount) FROM public.rebuild_cash_lines WHERE book_id=b)<>-20.50
    THEN RAISE EXCEPTION 'Una corrección debe preservar B y exigir revisión.'; END IF;
  PERFORM pg_temp.reject_import(b,cmd||'{"version":4}');
  view_data:=public.rebuild_exercise(co,2026,'workspace');
  IF view_data#>>'{workspace,blocked}' IS DISTINCT FROM 'true' OR view_data->>'sourceChanged' IS DISTINCT FROM 'true'
    OR jsonb_array_length(view_data#>'{workspace,statements,0,previous}') IS DISTINCT FROM 2
    OR view_data#>>'{workspace,statements,0,previous,0,amount}' IS DISTINCT FROM '-10.25'
    THEN RAISE EXCEPTION 'No se informó al despacho que el respaldo cambió.'; END IF;
  BEGIN
    PERFORM public.rebuild_exercise(co,2026,'importBridge',cmd||jsonb_build_object('request',gen_random_uuid(),
      'revision',2,'version',4));
    RAISE EXCEPTION 'Se permitió afectar el borrador después de una rectificación.';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  PERFORM public.erp27_receive_bank(h,doc||'{"version":5,"status":"review"}',false);
  IF public.rebuild_bridge_summary(b)->0->>'status' IS DISTINCT FROM 'review' OR NOT public.rebuild_bridge_changed(b)
    THEN RAISE EXCEPTION 'Se usó una verificación inferior a la última versión.'; END IF;
  -- El periodo del documento cruza de año. El operador solo ve las líneas de su ejercicio.
  sid:=gen_random_uuid();
  evidence:='sha256:'||repeat('a',64);
  doc:=jsonb_build_object('org',org,'bankId',bank,'id',sid,'version',1,'status','received',
    'currency','USD','from','2026-12-29','to','2027-01-03','support',evidence);
  path:=public.erp27_receive_bank(h,doc,true)->>'objectName';
  INSERT INTO storage.objects(bucket_id,name,metadata)
    VALUES('librecarga-bank',path,'{"mimetype":"application/pdf","size":500}');
  PERFORM public.erp27_receive_bank(h,doc,false);
  rows_data:=jsonb_set(jsonb_set(rows_data,'{0,date}','"2026-12-31"'),'{1,date}','"2027-01-01"');
  PERFORM public.erp27_receive_bank(h,doc||jsonb_build_object('version',2,'status','verified','lines',rows_data,
    'opening',50,'closing',29.50),false);
  summary:=public.rebuild_bridge_summary(b)->1;
  IF jsonb_array_length(summary->'lines') IS DISTINCT FROM 1
    OR summary->'lines'->0->>'date' IS DISTINCT FROM '2026-12-31'
    THEN RAISE EXCEPTION 'El estado mezcló dos ejercicios.'; END IF;
  PERFORM pg_temp.reject_import(b,cmd||jsonb_build_object('statement',sid,'version',2,'evidence',evidence));
END $bridge$;
ROLLBACK;
