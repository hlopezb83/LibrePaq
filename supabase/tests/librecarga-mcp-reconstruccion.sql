BEGIN;
DO $test$
<<mcp_opening_case>>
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
  access jsonb; prep_key text; read_key text; bad jsonb; rev int; observation jsonb;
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
      ('mcp-source-1','mcp-voucher-1',acct,'102.42','Banco',200000,0,10000,0,20,1),
      ('mcp-credit-1','mcp-voucher-1',ct,'105.42','Cartera',0,200000,0,10000,20,2),
      ('mcp-source-2','mcp-voucher-2',acct,'102.42','Banco',100000,0,5000,0,20,1),
      ('mcp-credit-2','mcp-voucher-2',ct,'105.42','Cartera',0,100000,0,5000,20,2);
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
  access:=public.erp27_mcp_user(co,'issue',NULL,NULL,'prepare');
  prep_key:=encode(sha256(convert_to(access->>'secret','UTF8')),'hex');
  access:=public.erp27_mcp_user(co,'issue',NULL,NULL,'read');
  read_key:=encode(sha256(convert_to(access->>'secret','UTF8')),'hex');
  RESET ROLE;

  INSERT INTO public.rebuild_accounts(id,book_id,code,name,currency,nature,sat_group,postable,is_bank,bank_id,
    bank_source,valid_from,opening)
    VALUES(bank_account,b,'102.001','Banco reconstruido','USD','DEUDORA','102.01',true,true,
      bank,bank_data,'2026-01-01',100);
  SET LOCAL ROLE service_role;
  PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
  result:=public.erp27_mcp_call(read_key,'control_periodo',jsonb_build_object('year',2026,'month',1,'book','reconstructed','bookId',b));
  IF result#>>'{documents,0,reason}' IS DISTINCT FROM 'Aprueba la apertura de la cuenta antes de importar al borrador.'
    OR result#>>'{documents,0,hasMapping}' IS DISTINCT FROM 'true'
    OR result#>>'{documents,0,monthTotals,integrated}' IS DISTINCT FROM '0'
    THEN RAISE EXCEPTION 'No explicó el requisito de apertura del borrador'; END IF;
  result:=public.erp27_mcp_call(read_key,'control_periodo','{"year":2026,"month":1,"book":"traditional"}');
  IF (result#>'{documents,0}')?'reason' THEN RAISE EXCEPTION 'El auxiliar tradicional heredó el requisito del borrador'; END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',who,'role','authenticated')::text,true);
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
  selected:=candidate_args||jsonb_build_object('requestId',gen_random_uuid(),'revision',rev,'supportId',support_id,
    'parts',jsonb_build_array(
      jsonb_build_object('lineId',line_id,'movement','mcp-source-1','nominal','7000','rate','20'),
      jsonb_build_object('lineId',line_id,'movement','mcp-source-2','nominal','2000','rate','20')));

  SET LOCAL ROLE service_role;
  PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
  result:=public.erp27_mcp_call(read_key,'control_periodo',jsonb_build_object('year',2026,'month',1,'book','reconstructed','bookId',b));
  IF (result#>'{documents,0}')?'reason' OR result#>>'{documents,0,monthTotals,integrated}' IS DISTINCT FROM '1'
    THEN RAISE EXCEPTION 'El informe conservó un requisito de apertura resuelto'; END IF;
  BEGIN
    PERFORM public.erp27_mcp_call(prep_key,'preparar_cruce_reconstruido',jsonb_set(selected,'{parts,0,movement}','"ausente"'));
    RAISE EXCEPTION 'Aceptó una partida ausente';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'MCP_LINE' THEN RAISE; END IF; END;
  result:=public.erp27_mcp_call(read_key,'candidatos_reconstruccion',candidate_args||'{"toMonth":2}');
  IF jsonb_array_length(result->'candidates')<>2 OR result#>>'{acceptedSupport,0,id}' IS DISTINCT FROM support_id::text
    OR result::text LIKE '%Texto reservado%' THEN RAISE EXCEPTION 'Candidatos del libro incorrectos %',result; END IF;
  BEGIN
    PERFORM public.erp27_mcp_call(read_key,'preparar_cruce_reconstruido',selected);
    RAISE EXCEPTION 'Escritura permitida con lectura';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'MCP_TOOL' THEN RAISE; END IF; END;
  BEGIN
    PERFORM public.erp27_mcp_call(prep_key,'approve',selected);
    RAISE EXCEPTION 'Confirmación directa';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'MCP_TOOL' THEN RAISE; END IF; END;
  FOREACH bad IN ARRAY ARRAY[
    selected||'{"revision":0}'::jsonb,
    selected||'{"version":1}'::jsonb,
    jsonb_set(selected,'{parts,0,rate}','"22"'),
    jsonb_set(selected,'{parts,1,nominal}','"5000"')
  ] LOOP
    BEGIN
      PERFORM public.erp27_mcp_call(prep_key,'preparar_cruce_reconstruido',bad);
      RAISE EXCEPTION 'La preparación inválida pasó';
    EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT IN ('MCP_VERSION','MCP_LINE') THEN RAISE; END IF; END;
  END LOOP;
  result:=public.erp27_mcp_call(prep_key,'preparar_cruce_reconstruido',selected);
  IF result->>'intent' IS DISTINCT FROM 'rebuild'
    OR result IS DISTINCT FROM public.erp27_mcp_call(prep_key,'preparar_cruce_reconstruido',selected)
    THEN RAISE EXCEPTION 'Idempotencia de preparación'; END IF;
  req:=(result->>'id')::uuid;
  version_id:=(result->>'version')::uuid;
  BEGIN
    PERFORM public.erp27_mcp_call(prep_key,'preparar_cruce_reconstruido',selected||jsonb_build_object('requestId',gen_random_uuid()));
    RAISE EXCEPTION 'Duplicó el cruce pendiente';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'MCP_LINE' THEN RAISE; END IF; END;
  RESET ROLE;
  BEGIN
    UPDATE public.rebuild_accounts a SET currency='EUR' FROM public.rebuild_books k
      WHERE a.book_id=k.id AND k.run_id=mcp_opening_case.run_id AND k.kind='snapshot' AND a.source_id=acct;
    SET LOCAL ROLE service_role;
    PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
    BEGIN
      PERFORM public.erp27_mcp_call(prep_key,'preparar_cruce_reconstruido',selected||jsonb_build_object('requestId',gen_random_uuid()));
      RAISE EXCEPTION 'Aceptó otra moneda de origen';
    EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'MCP_CURRENCY' THEN RAISE; END IF; END;
    SET LOCAL ROLE authenticated;
    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',who,'role','authenticated')::text,true);
    result:=public.erp27_mcp_user(co,'get',req,NULL,NULL);
    IF result->>'error' IS DISTINCT FROM 'MCP_CURRENCY' OR result->>'changed' IS DISTINCT FROM 'true'
      THEN RAISE EXCEPTION 'La solicitud vigente omitió el motivo de moneda en la revisión'; END IF;
    RAISE SQLSTATE 'Z0090';
  EXCEPTION WHEN SQLSTATE 'Z0090' THEN NULL;
  END;
  IF EXISTS(SELECT FROM public.rebuild_groups g WHERE g.book_id=b)
    OR EXISTS(SELECT FROM public.rebuild_journals j WHERE j.book_id=b)
    THEN RAISE EXCEPTION 'La preparación cambió el libro'; END IF;

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',who,'role','authenticated')::text,true);
  result:=public.erp27_mcp_user(co,'get',req,NULL,NULL);
  IF result->>'changed' IS DISTINCT FROM 'false'
    OR (result#>>'{snapshot,rebuild,preview,1,bankRemainingAfter}')::numeric IS DISTINCT FROM 1000::numeric
    THEN RAISE EXCEPTION 'La vista no mostró el remanente agrupado %',result; END IF;
  result:=public.erp27_mcp_user(co,'approve',req,version_id,NULL);
  IF result->>'group' IS DISTINCT FROM req::text
    OR result IS DISTINCT FROM public.erp27_mcp_user(co,'approve',req,version_id,NULL)
    THEN RAISE EXCEPTION 'Confirmación sin grupo o duplicada %',result; END IF;
  RESET ROLE;

  IF (SELECT count(*) FROM public.rebuild_groups g WHERE g.book_id=b AND g.status='pending')<>1
    OR EXISTS(SELECT FROM public.rebuild_journals j WHERE j.book_id=b)
    THEN RAISE EXCEPTION 'El grupo todavía requiere una revisión independiente'; END IF;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',auditor,'role','authenticated')::text,true);
  PERFORM public.rebuild_exercise(co,2026,'reviewGroup',jsonb_build_object(
    'request',gen_random_uuid(),'run',run_id,'revision',rev+1,'evidence',proof,'proposal',req,'decision','approve'));
  RESET ROLE;

  observation:=public.erp27_mcp_call(read_key,'conciliacion_libro',candidate_args||'{"book":"reconstructed"}');
  IF (observation#>>'{lines,0,applied}')::numeric IS DISTINCT FROM 9000::numeric
    OR (observation#>>'{lines,0,remaining}')::numeric IS DISTINCT FROM 1000::numeric
    OR (observation#>>'{lines,0,posted}')::numeric IS DISTINCT FROM 0::numeric
    OR (SELECT count(*) FROM public.polizas j WHERE j.company_id=co)<>2
    OR NOT EXISTS(SELECT FROM public.lc_links WHERE company_id=co AND source_paused)
    THEN RAISE EXCEPTION 'Aplicación parcial agrupada o afectación del libro original'; END IF;

  IF public.erp27_mcp_call(prep_key,'consultar_solicitud',jsonb_build_object('id',req))->>'groupState'
    IS DISTINCT FROM 'approved' THEN RAISE EXCEPTION 'El acuse no recuperó la revisión humana'; END IF;
  DELETE FROM public.rebuild_access WHERE company_id=co AND fiscal_year=2026 AND actor=who;
  BEGIN
    PERFORM public.erp27_mcp_call(prep_key,'consultar_solicitud',jsonb_build_object('id',req));
    RAISE EXCEPTION 'Se recuperó el acuse tras revocar acceso al libro';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'MCP_ACCESS' THEN RAISE; END IF; END;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',who,'role','authenticated')::text,true);
  IF public.erp27_mcp_user(co,'status',NULL,NULL,NULL)->'requests' IS DISTINCT FROM '[]'::jsonb
    THEN RAISE EXCEPTION 'La lista retuvo información del libro revocado'; END IF;
  RESET ROLE;
END $test$;
ROLLBACK;
