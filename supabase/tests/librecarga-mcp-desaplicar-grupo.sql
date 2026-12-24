BEGIN;
DO $test$
<<case09>>
DECLARE
  who uuid:=gen_random_uuid(); auditor uuid:=gen_random_uuid(); org uuid:=gen_random_uuid(); bank uuid:=gen_random_uuid();
  co text:='mcp-rebuilt'; acct text:='mcp-rebuilt-bank'; ct text:='mcp-rebuilt-offset'; sid uuid:=gen_random_uuid();
  h text:=repeat('8',64); opening_actor uuid:=gen_random_uuid();
  bank_data jsonb:=jsonb_build_object('bankId',bank,'bank','BBVA','last4','4433','currency','USD');
  original jsonb:=jsonb_build_object('org',org,'bankId',bank,'id',sid,'version',1,'status','received',
    'currency','USD','from','2026-01-01','to','2026-01-31','support','sha256:'||repeat('a',64));
  source_id uuid:=gen_random_uuid();
  verified jsonb:=original||jsonb_build_object('version',2,'status','verified','opening',100,'closing',10100,
    'lines',jsonb_build_array(jsonb_build_object('id',source_id,'date','2026-01-03','amount',10000,
      'reference','PRUEBA','description','Texto reservado del estado','page',1)));
  pdf bytea:=convert_to(E'%PDF-1.4\nComprobante ficticio de la operación\n%%EOF','UTF8');
  proof text:='sha256:'||encode(sha256(pdf),'hex'); path text; b uuid; run_id uuid; bank_account uuid:=gen_random_uuid();
  line_id uuid; support_id uuid; state jsonb; candidate_args jsonb; selected jsonb; result jsonb; req uuid; version_id uuid;
  rev int; observation jsonb; i int; first_approval uuid; last_approval uuid; reversal jsonb; review jsonb;
  history jsonb; proposal_plan jsonb; prior_ack jsonb; prior_first jsonb; group_args jsonb;
  scenario int; moves text[]; amounts text[]; rate text; month_start date; case_opening numeric; case_amount numeric;
  case_document jsonb; case_id uuid; case_source uuid; case_targets uuid[];
BEGIN
  IF has_function_privilege('authenticated','public.erp27_mcp_confirm_rebuild(text,uuid,jsonb)','execute')
    OR has_function_privilege('service_role','public.erp27_mcp_confirm_rebuild(text,uuid,jsonb)','execute')
    THEN RAISE EXCEPTION 'Confirmación de reconstrucción fuera de la sesión protegida'; END IF;
  INSERT INTO auth.users(id,email) VALUES(who,who||'@example.test'),(auditor,auditor||'@example.test');
  INSERT INTO public.user_profiles(id,email,platform_role,status)
    VALUES(who::text,who||'@example.test','NONE','ACTIVO'),(auditor::text,auditor||'@example.test','NONE','ACTIVO')
    ON CONFLICT(id) DO UPDATE SET platform_role='NONE',status='ACTIVO';
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Despacho sintético',who::text);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,who::text,co,'Cliente sintético','AAA010101AAA','601','64000');
  INSERT INTO public.workspace_members(id,workspace_id,user_id,email,role,invited_by,status,access_scope)
    VALUES('mcp-auditor-qa',co,auditor,auditor||'@example.test','CONTADOR',who,'ACTIVO','ALL_COMPANIES');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',who,'role','authenticated')::text,true);
  PERFORM public.lc_set_enabled(co,true);
  INSERT INTO public.fiscal_firms(workspace_id,owner_user_id,verification_ref) VALUES(co,who,'mcp-rebuilt');
  PERFORM public.fiscal_manage_staff(co,'mcp-auditor-qa',auditor::text,true);
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash,source_paused)
    VALUES(co,org,'AAA010101AAA','2026-01-01',h,true);
  INSERT INTO public.erp27_pilot VALUES(co);
  INSERT INTO public.rebuild_access VALUES(co,2026,who,'prepare'),(co,2026,auditor,'review');
  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,currency)
    VALUES(acct,co,'102.42','Banco en dólares','ACTIVO','DEUDORA',1,true,'102.01','USD'),
      (ct,co,'105.42','Cartera','ACTIVO','DEUDORA',1,true,'105.01','USD');
  PERFORM public.erp27_publish_banks(h,org,jsonb_build_array(bank_data));
  INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,'bank:'||bank,acct);
  INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,review_status)
    VALUES('mcp-voucher-1',co,'INGRESO',1,'2026-01-03 12:00Z',2026,1,'Cobro ficticio 1','APROBADA'),
      ('mcp-voucher-2',co,'INGRESO',2,'2026-02-01 12:00Z',2026,2,'Cobro ficticio 2','APROBADA');
  INSERT INTO public.poliza_movements(id,poliza_id,account_id,account_code,account_name,cargo,abono,
    cargo_me,abono_me,tipo_cambio,line_position) VALUES
      ('mcp-source-1','mcp-voucher-1',acct,'102.42','Banco',140000,0,7000,0,20,1),
      ('mcp-credit-1','mcp-voucher-1',ct,'105.42','Cartera',0,140000,0,7000,20,2),
      ('mcp-source-2','mcp-voucher-2',acct,'102.42','Banco',60000,0,3000,0,20,1),
      ('mcp-credit-2','mcp-voucher-2',ct,'105.42','Cartera',0,60000,0,3000,20,2);
  INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,review_status)
    SELECT name,co,'INGRESO',folio,paid_on,2026,extract(month FROM paid_on),name,'APROBADA'
    FROM (VALUES ('shared',3,'2026-03-03 12:00Z'::timestamptz),('round-a',4,'2026-04-03 12:00Z'::timestamptz),
      ('round-b',5,'2026-04-03 12:00Z'::timestamptz),('round-c',6,'2026-04-03 12:00Z'::timestamptz)) v(name,folio,paid_on);
  INSERT INTO public.poliza_movements(id,poliza_id,account_id,account_code,account_name,cargo,abono,
    cargo_me,abono_me,tipo_cambio,line_position)
    SELECT row.prefix||v.name,v.name,row.account,row.code,row.label,row.debit,row.credit,row.debit_usd,row.credit_usd,v.fx,row.position
    FROM (VALUES ('shared',200000,10000,20),('round-a',.19,.01,19.125),('round-b',.19,.01,19.125),('round-c',.77,.04,19.125)) v(name,mxn,nominal,fx)
    CROSS JOIN LATERAL (VALUES ('deposit-',acct,'102.42','Banco',v.mxn,0,v.nominal,0,1),
      ('counter-',ct,'105.42','Contrapartida',0,v.mxn,0,v.nominal,2)) row(prefix,account,code,label,debit,credit,debit_usd,credit_usd,position);
  INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,serie,folio,emisor_rfc,
    emisor_nombre,receptor_rfc,receptor_nombre,concepto_principal,xml_raw,moneda,tipo_cambio,subtotal,total,
    metodo_pago,is_foreign_no_cfdi,review_origin,poliza_id)
    VALUES(co||'-doc-fx',co,'EXT-LC-QA92-B','2026-01-03','I','RECIBIDO','EXT','FOLIO-RESERVADO-92',
      'XEXX010101000','PROVEEDOR-RESERVADO-92','AAA010101AAA','Laboratorio','Flete','', 'USD',20,7000,7000,
      'PPD',true,'{"country":"USA","taxId":"QA-92"}','mcp-voucher-1');
  path:=public.erp27_receive_bank(h,original,true)->>'objectName';
  INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('librecarga-bank',path,
    '{"mimetype":"application/pdf","size":512}');
  PERFORM public.erp27_receive_bank(h,original,false);
  PERFORM public.erp27_receive_bank(h,verified,false);

  SET LOCAL ROLE authenticated;
  PERFORM public.fiscal_dossier(co,202602,jsonb_build_object('action','upload','pdf',encode(pdf,'base64'),
    'data','{"kind":"support","rfc":"AAA010101AAA","name":"Comprobante.pdf","folio":"S-1","reason":"Ensayo de control",
      "replaces":"","reference":"","paidOn":"","update":0,"surcharge":0,"concepts":[]}'::jsonb));
  state:=public.rebuild_exercise(co,2026,'start',jsonb_build_object('request',gen_random_uuid()));
  run_id:=(state->>'run')::uuid;
  b:=(state#>>'{books,draft,id}')::uuid;
  RESET ROLE;

  INSERT INTO public.rebuild_accounts(id,book_id,code,name,currency,nature,sat_group,postable,is_bank,bank_id,
    bank_source,valid_from,opening)
    VALUES(bank_account,b,'102.001','Banco reconstruido','USD','DEUDORA','102.01',true,true,
      bank,bank_data,'2026-01-01',100);
  INSERT INTO public.rebuild_openings(book_id,account_id,proposal,opening_date,currency,nominal,bank_balance,mxn,
    rate,transit,evidence,proposed_by,status,decided_by,decided_at,decision_evidence)
    VALUES(b,bank_account,gen_random_uuid(),'2026-01-01','USD',100,100,2000,20,'[]',proof,opening_actor,
      'approved',auditor,clock_timestamp(),proof);
  state:=public.rebuild_exercise(co,2026,'importBridge',jsonb_build_object(
    'request',gen_random_uuid(),'run',run_id,'revision',state->'revision','evidence',verified->>'support',
    'statement',sid,'version',2,'accountId',bank_account,'lines',jsonb_build_array(source_id)));
  rev:=(state->>'revision')::int;
  SELECT t.id INTO STRICT line_id FROM public.rebuild_cash_lines t WHERE t.book_id=b;
  SELECT (d->>'id')::uuid INTO STRICT support_id FROM jsonb_array_elements(public.rebuild_documents(co,2026)) d;
  candidate_args:=jsonb_build_object('year',2026,'bookId',b,'statementId',sid,'version',2);
  -- El ancla del estado está en la versión 2 y conserva USD 10,000.
  candidate_args:=candidate_args||'{"book":"reconstructed"}';
  PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
  SET LOCAL ROLE service_role;
  PERFORM public.erp27_mcp_oauth_issue(co,who,'https://id.qa09.test','operador','mcp-qa09',true,clock_timestamp()+interval '1 hour');
  RESET ROLE;

  FOR i IN 1..3 LOOP
    -- 7,000 aprobados, 3,000 rechazados para probar que no se consumen,
    -- 3,000 aprobados en una nueva solicitud.
    selected:=(candidate_args-'book')||jsonb_build_object('requestId',gen_random_uuid(),
      'revision',(SELECT revision FROM public.rebuild_runs WHERE id=run_id),'supportId',support_id,
      'parts',jsonb_build_array(jsonb_build_object('lineId',line_id,
        'movement',CASE WHEN i=1 THEN 'mcp-source-1' ELSE 'mcp-source-2' END,
        'nominal',CASE WHEN i=1 THEN '7000' ELSE '3000' END,'rate','20')));
    PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
    SET LOCAL ROLE service_role;
    result:=public.erp27_mcp_oauth_call('https://id.qa09.test','operador','mcp-qa09',true,'preparar_cruce_reconstruido',selected);
    observation:=public.erp27_mcp_oauth_call('https://id.qa09.test','operador','mcp-qa09',true,'conciliacion_libro',candidate_args);
    IF (observation#>>'{lines,0,remaining}')::numeric IS DISTINCT FROM (CASE WHEN i=1 THEN 10000 ELSE 3000 END)::numeric
      OR (observation#>>'{lines,0,reserved}')::numeric IS DISTINCT FROM 0::numeric
      THEN RAISE EXCEPTION 'QA09_PREPARED'; END IF;
    req:=(result->>'id')::uuid;
    version_id:=(result->>'version')::uuid;
    RESET ROLE;
    SET LOCAL ROLE authenticated;
    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',who,'role','authenticated')::text,true);
    result:=public.erp27_mcp_user(co,'approve',req,version_id,NULL);
    IF result->>'group' IS DISTINCT FROM req::text THEN RAISE EXCEPTION 'QA09_CONFIRM'; END IF;
    RESET ROLE;
    PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
    SET LOCAL ROLE service_role;
    observation:=public.erp27_mcp_oauth_call('https://id.qa09.test','operador','mcp-qa09',true,'conciliacion_libro',candidate_args);
    IF (observation#>>'{lines,0,remaining}')::numeric IS DISTINCT FROM (CASE WHEN i=1 THEN 10000 ELSE 3000 END)::numeric
      OR (observation#>>'{lines,0,reserved}')::numeric IS DISTINCT FROM (CASE WHEN i=1 THEN 7000 ELSE 3000 END)::numeric
      THEN RAISE EXCEPTION 'QA09_RESERVED'; END IF;
    RESET ROLE;

    SELECT revision INTO rev FROM public.rebuild_runs WHERE id=run_id;
    SET LOCAL ROLE authenticated;
    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',auditor,'role','authenticated')::text,true);
    PERFORM public.rebuild_exercise(co,2026,'reviewGroup',jsonb_build_object(
      'request',gen_random_uuid(),'run',run_id,'revision',rev,'evidence',proof,'proposal',req,
      'decision',CASE WHEN i=2 THEN 'reject' ELSE 'approve' END,'reason','Validación del caso de laboratorio'));
    RESET ROLE;
    IF i=1 THEN first_approval:=req; END IF;
    IF i=3 THEN last_approval:=req; END IF;
    PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
    SET LOCAL ROLE service_role;
    observation:=public.erp27_mcp_oauth_call('https://id.qa09.test','operador','mcp-qa09',true,'conciliacion_libro',candidate_args);
    IF (observation#>>'{lines,0,remaining}')::numeric IS DISTINCT FROM (CASE WHEN i=3 THEN 0 ELSE 3000 END)::numeric
      OR (observation#>>'{lines,0,reserved}')::numeric IS DISTINCT FROM 0::numeric
      THEN RAISE EXCEPTION 'QA09_REVIEW'; END IF;
    IF i=1 AND observation#>'{lines,0,journalFiscal}' IS DISTINCT FROM
       '[{"journalId":"mcp-voucher-1","status":"pending"}]'::jsonb
      THEN RAISE EXCEPTION 'QA92_RECONSTRUCTED_LINK'; END IF;
    IF i=3 AND observation#>'{lines,0,journalFiscal}' IS DISTINCT FROM
       '[{"journalId":"mcp-voucher-1","status":"pending"},{"journalId":"mcp-voucher-2","status":"unknown"}]'::jsonb
      THEN RAISE EXCEPTION 'QA92_RECONSTRUCTED_STATUS_PER_JOURNAL'; END IF;
    IF observation::text LIKE '%RESERVADO-92%' THEN RAISE EXCEPTION 'QA92_RECONSTRUCTED_PRIVACY'; END IF;
    RESET ROLE;
  END LOOP;

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',who,'role','authenticated')::text,true);
  result:=public.erp27_fiscal(co,2026,1)->0;
  PERFORM public.erp27_fiscal(co,2026,1,result||'{"nature":"Costo","decision":"No aplica","reason":"Prueba fiscal independiente de la rectificación"}');
  RESET ROLE;

  -- Los dos cruces cubrieron pólizas diferentes y completas en B.
  IF (SELECT count(*) FROM public.rebuild_journals j WHERE j.book_id=b)<>2
    OR (SELECT sum(l.debit) FROM public.rebuild_lines l WHERE l.book_id=b) IS DISTINCT FROM 200000::numeric
    THEN RAISE EXCEPTION 'QA09_JOURNALS_BEFORE'; END IF;
  SELECT to_jsonb(g) INTO STRICT prior_first FROM public.rebuild_groups g WHERE g.book_id=b AND g.proposal=first_approval;
  SELECT revision INTO rev FROM public.rebuild_runs WHERE id=run_id;
  state:=jsonb_build_object('run',run_id,'revision',rev);
  group_args:=state||jsonb_build_object('targetGroup',last_approval);
  PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
  SET LOCAL ROLE service_role;
  prior_ack:=public.erp27_mcp_oauth_call('https://id.qa09.test','operador','mcp-qa09',true,'consultar_solicitud',
    jsonb_build_object('id',last_approval));
  IF prior_ack->>'groupState' IS DISTINCT FROM 'approved' THEN RAISE EXCEPTION 'QA09_ACK_APPROVED'; END IF;
  IF has_function_privilege('service_role','public.unapply_exercise(text,integer,text,jsonb)','EXECUTE')
    OR has_function_privilege('authenticated','public.rebuild_unapply_group_plan(uuid,text,uuid)','EXECUTE')
    OR has_function_privilege('service_role','public.erp27_mcp_rebuild_group_state(uuid,uuid)','EXECUTE')
    THEN RAISE EXCEPTION 'QA09_ACL'; END IF;
  RESET ROLE;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',who,'role','authenticated')::text,true);
  result:=public.unapply_exercise(co,2026,'list',group_args);
  proposal_plan:=result#>'{options,0}';
  IF jsonb_array_length(result->'options') IS DISTINCT FROM 1
    OR proposal_plan->>'kind' IS DISTINCT FROM 'allocation_group' OR proposal_plan->>'targetGroup' IS DISTINCT FROM last_approval::text
    OR proposal_plan->>'bookId' IS DISTINCT FROM b::text OR proposal_plan->>'statement' IS DISTINCT FROM sid::text
    OR proposal_plan->>'version' IS DISTINCT FROM '2' OR proposal_plan->>'support' IS DISTINCT FROM verified->>'support'
    OR proposal_plan->>'account' IS DISTINCT FROM '102.001 · Banco reconstruido'
    OR proposal_plan->'changes' IS DISTINCT FROM '[]'::jsonb OR proposal_plan->'transit' IS DISTINCT FROM '[]'::jsonb
    OR jsonb_array_length(proposal_plan->'parts') IS DISTINCT FROM 1 OR proposal_plan->'journals' IS DISTINCT FROM '["mcp-voucher-2"]'::jsonb
    OR proposal_plan#>>'{impact,0,appliedBefore}' IS DISTINCT FROM '10000.00'
    OR proposal_plan#>>'{impact,0,appliedAfter}' IS DISTINCT FROM '7000.00'
    OR proposal_plan#>>'{impact,0,remainingBefore}' IS DISTINCT FROM '0.00'
    OR proposal_plan#>>'{impact,0,remainingAfter}' IS DISTINCT FROM '3000.00'
    THEN RAISE EXCEPTION 'QA09_EXACT_PREVIEW'; END IF;
  IF public.unapply_exercise(co,2026,'list',state||jsonb_build_object('targetGroup',gen_random_uuid()))->'options'
     IS DISTINCT FROM '[]'::jsonb THEN RAISE EXCEPTION 'QA09_GROUP_SCOPE'; END IF;

  group_args:=group_args||jsonb_build_object('request',gen_random_uuid(),'signature',proposal_plan->'signature',
    'reason','El soporte requiere corregir el segundo cruce','evidence',proof);
  BEGIN
    PERFORM public.unapply_exercise(co,2026,'prepare',group_args||jsonb_build_object('evidence','sha256:'||repeat('f',64)));
    RAISE EXCEPTION 'QA09_INVALID_SUPPORT';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  result:=public.unapply_exercise(co,2026,'prepare',group_args);
  IF result IS DISTINCT FROM public.unapply_exercise(co,2026,'prepare',group_args) THEN RAISE EXCEPTION 'QA09_PREP_RETRY'; END IF;
  reversal:=jsonb_build_object('run',run_id,'revision',result->'revision','request',gen_random_uuid(),
    'proposal',result->'proposal','signature',result->'signature','reason','Decisión contable revisada');
  BEGIN
    PERFORM public.unapply_exercise(co,2026,'approve',reversal);
    RAISE EXCEPTION 'QA09_SELF_APPROVAL';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;
  IF (SELECT count(*) FROM public.rebuild_journals j WHERE j.book_id=b)<>2 THEN RAISE EXCEPTION 'QA09_PREP_WRITE'; END IF;

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',auditor,'role','authenticated')::text,true);
  history:=public.unapply_exercise(co,2026,'list',state||jsonb_build_object('revision',result->'revision'));
  IF NOT EXISTS(SELECT FROM jsonb_array_elements(history->'history') x WHERE x->'proposal'=reversal->'proposal'
    AND x->'canApprove'='true' AND x#>'{details,targetGroup}'=to_jsonb(last_approval)) THEN RAISE EXCEPTION 'QA09_REVIEW_SUMMARY'; END IF;
  BEGIN
    RESET ROLE;
    INSERT INTO public.period_locks(company_id,ejercicio,periodo,is_locked) VALUES(co,2026,1,true);
    SET LOCAL ROLE authenticated;
    PERFORM public.unapply_exercise(co,2026,'approve',reversal);
    RAISE EXCEPTION 'QA09_CLOSED_PERIOD';
  EXCEPTION WHEN serialization_failure THEN NULL;
  END;
  BEGIN
    RESET ROLE;
    PERFORM public.erp27_receive_bank(h,verified||'{"version":3}',false);
    SET LOCAL ROLE authenticated;
    PERFORM public.unapply_exercise(co,2026,'approve',reversal);
    RAISE EXCEPTION 'QA09_STALE_EVIDENCE';
  EXCEPTION WHEN serialization_failure THEN NULL;
  END;
  BEGIN
    RESET ROLE;
    INSERT INTO public.rebuild_years(run_id,owner_id,active_book,enabled,generation) VALUES(run_id,who,b,true,1);
    SET LOCAL ROLE authenticated;
    PERFORM public.unapply_exercise(co,2026,'approve',reversal);
    RAISE EXCEPTION 'QA09_ACTIVE_BOOK';
  EXCEPTION WHEN serialization_failure THEN NULL;
  END;
  BEGIN
    RESET ROLE;
    DELETE FROM public.erp27_pilot p WHERE p.company_id=co;
    IF EXISTS(SELECT FROM public.rebuild_unapply_group_plan(b,co,last_approval)) THEN RAISE EXCEPTION 'QA09_OFF_PILOT_PLAN'; END IF;
    SET LOCAL ROLE authenticated;
    PERFORM public.unapply_exercise(co,2026,'approve',reversal);
    RAISE EXCEPTION 'QA09_OFF_PILOT';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    RESET ROLE;
    UPDATE public.lc_links l SET source_suspended=true WHERE l.company_id=co;
    IF EXISTS(SELECT FROM public.rebuild_unapply_group_plan(b,co,last_approval)) THEN RAISE EXCEPTION 'QA09_SUSPENDED_PLAN'; END IF;
    SET LOCAL ROLE authenticated;
    PERFORM public.unapply_exercise(co,2026,'approve',reversal);
    RAISE EXCEPTION 'QA09_SUSPENDED';
  EXCEPTION WHEN serialization_failure THEN NULL;
  END;
  review:=public.unapply_exercise(co,2026,'approve',reversal);
  IF review IS DISTINCT FROM public.unapply_exercise(co,2026,'approve',reversal) THEN RAISE EXCEPTION 'QA09_APPROVAL_RETRY'; END IF;
  RESET ROLE;

  PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
  SET LOCAL ROLE service_role;
  observation:=public.erp27_mcp_oauth_call('https://id.qa09.test','operador','mcp-qa09',true,'conciliacion_libro',candidate_args);
  result:=public.erp27_mcp_oauth_call('https://id.qa09.test','operador','mcp-qa09',true,'consultar_solicitud',
    jsonb_build_object('id',last_approval));
  IF (observation#>>'{lines,0,remaining}')::numeric IS DISTINCT FROM 3000::numeric
    OR (observation#>>'{lines,0,applied}')::numeric IS DISTINCT FROM 7000::numeric
    OR (observation#>>'{lines,0,posted}')::numeric IS DISTINCT FROM 7000::numeric
    OR (observation#>>'{lines,0,reserved}')::numeric IS DISTINCT FROM 0::numeric
    OR (observation#>>'{lines,0,incorporated}') IS DISTINCT FROM 'true'
    OR result->>'groupState' IS DISTINCT FROM 'reverted' OR result->'receipt' IS DISTINCT FROM prior_ack->'receipt'
    THEN RAISE EXCEPTION 'QA09_FINAL_MCP'; END IF;
  RESET ROLE;

  IF (SELECT to_jsonb(g) FROM public.rebuild_groups g WHERE g.book_id=b AND g.proposal=first_approval) IS DISTINCT FROM prior_first
    OR EXISTS(SELECT FROM public.rebuild_groups g WHERE g.book_id=b AND g.proposal=last_approval)
    OR (SELECT count(*) FROM public.rebuild_journals j WHERE j.book_id=b AND j.source_id='mcp-voucher-1')<>1
    OR EXISTS(SELECT FROM public.rebuild_journals j WHERE j.book_id=b AND j.source_id='mcp-voucher-2')
    OR (SELECT sum(l.debit) FROM public.rebuild_lines l WHERE l.book_id=b) IS DISTINCT FROM 140000::numeric
    OR (SELECT sum(l.credit) FROM public.rebuild_lines l WHERE l.book_id=b) IS DISTINCT FROM 140000::numeric
    OR (SELECT count(*) FROM public.rebuild_unapply_log l WHERE l.run_id=case09.run_id)<>2
    OR NOT EXISTS(SELECT FROM public.rebuild_unapply_log q JOIN public.rebuild_unapply_log d
      ON d.run_id=q.run_id AND d.proposal=q.request_id AND d.step='approve'
      WHERE q.run_id=case09.run_id AND q.details->>'targetGroup'=last_approval::text AND q.actor=who AND d.actor=auditor
        AND q.receipt->>'evidence'=proof AND jsonb_array_length(q.archive->'journals')=1
        AND q.archive#>>'{journals,0,source_id}'='mcp-voucher-2'
        AND jsonb_array_length(q.archive->'lines')=2 AND jsonb_array_length(q.archive->'parts')=1)
    OR (SELECT count(*) FROM public.polizas p WHERE p.company_id=co)<>6
    OR NOT EXISTS(SELECT FROM public.lc_links WHERE company_id=co AND source_paused)
    THEN RAISE EXCEPTION 'QA09_FINAL_ACCOUNTING'; END IF;

  -- Una póliza de origen compartida y un remanente que perdería un centavo.
  FOR scenario IN 1..2 LOOP
    month_start:=make_date(2026,scenario+2,1);
    case_opening:=CASE WHEN scenario=1 THEN 10100 ELSE 20100 END;
    case_amount:=CASE WHEN scenario=1 THEN 10000 ELSE .09 END;
    case_id:=gen_random_uuid();
    case_source:=gen_random_uuid();
    case_targets:=ARRAY[]::uuid[];
    moves:=CASE WHEN scenario=1 THEN ARRAY['deposit-shared','deposit-shared']
      ELSE ARRAY['deposit-round-a','deposit-round-b','deposit-round-c'] END;
    amounts:=CASE WHEN scenario=1 THEN ARRAY['7000','3000'] ELSE ARRAY['0.01','0.01','0.04'] END;
    rate:=CASE WHEN scenario=1 THEN '20' ELSE '19.125' END;
    case_document:=original||jsonb_build_object('id',case_id,'from',month_start,'to',(month_start+interval '1 month -1 day')::date,
      'support','sha256:'||repeat(CASE WHEN scenario=1 THEN 'c' ELSE 'd' END,64));
    path:=public.erp27_receive_bank(h,case_document,true)->>'objectName';
    INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('librecarga-bank',path,'{"mimetype":"application/pdf","size":512}');
    PERFORM public.erp27_receive_bank(h,case_document,false);
    case_document:=case_document||jsonb_build_object('version',2,'status','verified','opening',case_opening,
      'closing',case_opening+case_amount,'lines',jsonb_build_array(jsonb_build_object('id',case_source,'date',month_start+2,
        'amount',case_amount,'description','Cotejo sintético','reference','Ensayo','page',1)));
    PERFORM public.erp27_receive_bank(h,case_document,false);
    SELECT revision INTO rev FROM public.rebuild_runs WHERE id=run_id;
    SET LOCAL ROLE authenticated;
    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',who,'role','authenticated')::text,true);
    state:=public.rebuild_exercise(co,2026,'importBridge',jsonb_build_object('request',gen_random_uuid(),'run',run_id,
      'revision',rev,'evidence',case_document->'support','statement',case_id,'version',2,'accountId',bank_account,
      'lines',jsonb_build_array(case_source)));
    RESET ROLE;
    SELECT t.line_id INTO STRICT line_id FROM public.rebuild_bridge_origins t WHERE t.book_id=b AND t.source_id=case_source;
    candidate_args:=jsonb_build_object('year',2026,'bookId',b,'statementId',case_id,'version',2);
    FOR i IN 1..array_length(moves,1) LOOP
      SELECT revision INTO rev FROM public.rebuild_runs WHERE id=run_id;
      selected:=candidate_args||jsonb_build_object('requestId',gen_random_uuid(),'revision',rev,'supportId',support_id,
        'parts',jsonb_build_array(jsonb_build_object('lineId',line_id,'movement',moves[i],'nominal',amounts[i],'rate',rate)));
      PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
      SET LOCAL ROLE service_role;
      result:=public.erp27_mcp_oauth_call('https://id.qa09.test','operador','mcp-qa09',true,'preparar_cruce_reconstruido',selected);
      RESET ROLE;
      req:=(result->>'id')::uuid;
      case_targets:=array_append(case_targets,req);
      SET LOCAL ROLE authenticated;
      PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',who,'role','authenticated')::text,true);
      PERFORM public.erp27_mcp_user(co,'approve',req,(result->>'version')::uuid,NULL);
      PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',auditor,'role','authenticated')::text,true);
      PERFORM public.rebuild_exercise(co,2026,'reviewGroup',jsonb_build_object('request',gen_random_uuid(),
        'run',run_id,'revision',rev+1,'evidence',proof,'proposal',req,'decision','approve'));
      RESET ROLE;
    END LOOP;

    SELECT revision INTO rev FROM public.rebuild_runs WHERE id=run_id;
    group_args:=jsonb_build_object('run',run_id,'revision',rev,'targetGroup',case_targets[2]);
    SET LOCAL ROLE authenticated;
    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',who,'role','authenticated')::text,true);
    result:=public.unapply_exercise(co,2026,'list',group_args);
    IF scenario=1 THEN
      IF result#>'{options,0,journals}' IS DISTINCT FROM '["shared"]'::jsonb
        THEN RAISE EXCEPTION 'QA09_SHARED_JOURNAL_PREVIEW'; END IF;
      result:=public.unapply_exercise(co,2026,'prepare',group_args||jsonb_build_object('request',gen_random_uuid(),
        'signature',result#>'{options,0,signature}','evidence',proof,'reason','Revisar la distribución compartida'));
      PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',auditor,'role','authenticated')::text,true);
      PERFORM public.unapply_exercise(co,2026,'approve',jsonb_build_object('run',run_id,'revision',result->'revision',
        'request',gen_random_uuid(),'proposal',result->'proposal','signature',result->'signature','reason','Revisión de póliza compartida'));
    ELSE
      -- 0.01 y 0.04 sobrevivirían a 19.125: 0.19 + 0.77 + 0.77 frente a 1.72.
      IF result->'options' IS DISTINCT FROM '[]'::jsonb THEN RAISE EXCEPTION 'QA09_ROUNDING_GATE'; END IF;
    END IF;
    RESET ROLE;
    PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
    SET LOCAL ROLE service_role;
    observation:=public.erp27_mcp_oauth_call('https://id.qa09.test','operador','mcp-qa09',true,'conciliacion_libro',
      candidate_args||'{"book":"reconstructed"}');
    RESET ROLE;
    IF scenario=1 THEN
      IF (observation#>>'{lines,0,applied}')::numeric IS DISTINCT FROM 7000::numeric
        OR (observation#>>'{lines,0,remaining}')::numeric IS DISTINCT FROM 3000::numeric
        OR (observation#>>'{lines,0,posted}')::numeric IS DISTINCT FROM 0::numeric
        OR NOT EXISTS(SELECT FROM public.rebuild_groups g WHERE g.book_id=b AND g.proposal=case_targets[1] AND g.status='approved')
        OR EXISTS(SELECT FROM public.rebuild_journals j WHERE j.book_id=b AND j.source_id='shared')
        THEN RAISE EXCEPTION 'QA09_SHARED_JOURNAL_REVERSED'; END IF;
    ELSIF (observation#>>'{lines,0,remaining}')::numeric IS DISTINCT FROM .03::numeric
      OR NOT EXISTS(SELECT FROM public.rebuild_groups g WHERE g.book_id=b AND g.proposal=case_targets[2] AND g.status='approved')
      THEN RAISE EXCEPTION 'QA09_ROUNDING_UNCHANGED'; END IF;
  END LOOP;
END $test$;
ROLLBACK;
