BEGIN;
DO $test$
DECLARE
 who uuid:=gen_random_uuid(); org uuid:=gen_random_uuid(); bank uuid:=gen_random_uuid();
 co text:='op-'||who; acct text:=co||'-bank'; sid uuid:=gen_random_uuid(); h text:=repeat('a',64);
 pdf jsonb:=jsonb_build_object('org',org,'bankId',bank,'id',sid,'version',1,'status','received',
   'currency','MXN','from','2026-08-01','to','2026-08-31','support','sha256:'||repeat('c',64));
 path text; k text; ro text; p jsonb; a jsonb; q jsonb; ack jsonb; key_ text;
 issuer text:='https://id.operaciones.test';
 journal jsonb:=jsonb_build_object('requestId',gen_random_uuid(),'type','INGRESO','date','2026-08-20',
    'concept','Préstamo sintético','movements','[
     {"code":"102-01-003","reference":"001","debit":"500","credit":"0"},
     {"code":"102-01-003","reference":"002","debit":"500.00","credit":"0"},
     {"code":"205-02-001","reference":"CON-001","debit":"0","credit":"1000"}]'::jsonb);
BEGIN
 FOREACH key_ IN ARRAY ARRAY['account_plan(text,jsonb)','manual_plan(text,jsonb)','import_plan(text,jsonb)',
                             'operation_plan(text,text,jsonb)','apply_operation(text,jsonb)'] LOOP
   IF EXISTS(SELECT FROM unnest(ARRAY['authenticated','service_role','anon','authenticator']) actor
     WHERE has_function_privilege(actor,'public.erp27_mcp_'||key_,'execute'))
     THEN RAISE EXCEPTION 'Aplicación expuesta %',key_; END IF;
 END LOOP;
 INSERT INTO auth.users(id,email) VALUES(who,who||'@example.test');
 INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Prueba',who::text);
 INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
   VALUES(co,who::text,co,'Prueba','AAA010101AAA','601','64000');
 INSERT INTO public.user_profiles(id,email,platform_role,status)
   VALUES(who::text,who||'@example.test','NONE','ACTIVO')
   ON CONFLICT(id) DO UPDATE SET platform_role='NONE',status='ACTIVO';
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',who,'role','authenticated')::text,true);
 PERFORM public.lc_set_enabled(co,true);
 INSERT INTO public.fiscal_firms(workspace_id,owner_user_id,verification_ref) VALUES(co,who,'test-op');
 INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash,source_paused)
   VALUES(co,org,'AAA010101AAA','2026-01-01',h,true);
 INSERT INTO public.erp27_pilot VALUES(co);
 INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,currency)
   VALUES(acct,co,'102-01-003','Banco','ACTIVO','DEUDORA',1,true,'102.01','MXN'),
     (co||'-parent',co,'205-00-000','Acreedores','PASIVO','ACREEDORA',2,false,'205','MXN'),
     (co||'-usd',co,'205-03','USD','PASIVO','ACREEDORA',1,true,'205.03','USD');
 PERFORM public.erp27_publish_banks(h,org,jsonb_build_array(jsonb_build_object(
    'bankId',bank,'currency','MXN','bank','BBVA','last4','0042')));
 INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,'bank:'||bank,acct);
 path:=public.erp27_receive_document(h,pdf,true)->>'objectName';
 INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('librecarga-bank',path,
      '{"mimetype":"application/pdf","size":512}');
 PERFORM public.erp27_receive_document(h,pdf,false);
 PERFORM public.erp27_receive_document(h,pdf||jsonb_build_object('version',2,'status','verified','opening',100,
   'closing',1090,'lines',(SELECT jsonb_agg(jsonb_build_object('id',gen_random_uuid(),'date','2026-08-20',
   'reference',lpad(n::text,3,'0'),'description','Prueba','page',1,'amount',CASE n WHEN 3 THEN -10 ELSE 500 END))
   FROM generate_series(1,3)n)),false);
 SET LOCAL ROLE authenticated;
 k:=encode(sha256(convert_to(public.erp27_mcp_user(co,'issue',NULL,NULL,'prepare')->>'secret','UTF8')),'hex');
 ro:=encode(sha256(convert_to(public.erp27_mcp_user(co,'issue',NULL,NULL,'read')->>'secret','UTF8')),'hex');
 SET LOCAL ROLE service_role;
 PERFORM public.erp27_mcp_oauth_issue(co,who,issuer,'contador','cliente-lp',true,clock_timestamp()+interval '7 days');
 FOREACH key_ IN ARRAY ARRAY['preparar_cuenta','preparar_poliza_manual','preparar_incorporacion'] LOOP
   BEGIN PERFORM public.erp27_mcp_call(ro,key_,'{}'); RAISE EXCEPTION 'Lectura preparó %',key_;
   EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'MCP_TOOL' THEN RAISE; END IF; END;
   BEGIN PERFORM public.erp27_mcp_oauth_call(issuer,'contador','cliente-lp',false,key_,'{}');
     RAISE EXCEPTION 'OAuth de lectura preparó %',key_;
   EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 END LOOP;
 a:=jsonb_build_object('requestId',gen_random_uuid(),'code','205-02-001','parentCode','205-00-000',
   'name','Socio de prueba','satGroupCode','205.02');
 BEGIN PERFORM public.erp27_mcp_call(k,'preparar_cuenta',a||'{"company":"other"}');
   RAISE EXCEPTION 'Se aceptó otra empresa';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'MCP_INPUT' THEN RAISE; END IF; END;
 p:=public.erp27_mcp_call(k,'preparar_cuenta',a);
 IF p->>'intent'<>'account' OR public.erp27_mcp_call(k,'preparar_cuenta',a)<>p THEN RAISE EXCEPTION 'Reintento'; END IF;
 BEGIN PERFORM public.erp27_mcp_call(k,'preparar_poliza_manual',a); RAISE EXCEPTION 'Otra herramienta';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'MCP_VERSION' THEN RAISE; END IF; END;
 BEGIN PERFORM public.erp27_mcp_oauth_call(issuer,'contador','cliente-lp',true,'preparar_cuenta',a);
   RAISE EXCEPTION 'Otra clave duplicó el alta';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'MCP_REVIEW' THEN RAISE; END IF; END;
 BEGIN PERFORM public.erp27_mcp_call(k,'preparar_cuenta',a||'{"name":"Distinto"}'); RAISE EXCEPTION 'Cambió';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'MCP_VERSION' THEN RAISE; END IF; END;
 RESET ROLE;
 IF EXISTS(SELECT FROM public.accounts WHERE company_id=co AND code='205-02-001') THEN RAISE EXCEPTION 'Alta al preparar'; END IF;
 UPDATE public.accounts SET name='Cambió' WHERE id=co||'-parent';
 SET LOCAL ROLE authenticated;
 IF public.erp27_mcp_user(co,'get',(p->>'id')::uuid,NULL,NULL)->>'changed' IS DISTINCT FROM 'true'
    THEN RAISE EXCEPTION 'No se advirtió el cambio'; END IF;
 BEGIN PERFORM public.erp27_mcp_user(co,'approve',(p->>'id')::uuid,(p->>'version')::uuid,NULL);
   RAISE EXCEPTION 'Se aprobó una versión obsoleta';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'MCP_VERSION' THEN RAISE; END IF; END;
 RESET ROLE;
 UPDATE public.accounts SET name='Acreedores' WHERE id=co||'-parent';
 SET LOCAL ROLE authenticated;
 ack:=public.erp27_mcp_user(co,'approve',(p->>'id')::uuid,(p->>'version')::uuid,NULL);
 IF ack->>'accountCode' IS DISTINCT FROM '205-02-001' OR ack->>'journal' IS NOT NULL
   OR ack<>public.erp27_mcp_user(co,'approve',(p->>'id')::uuid,(p->>'version')::uuid,NULL)
   THEN RAISE EXCEPTION 'Acuse de cuenta %',ack; END IF;
 SET LOCAL ROLE service_role;
 IF public.erp27_mcp_call(ro,'consultar_cuentas','{"prefix":"205-02"}')#>>'{accounts,0,parentCode}'
   IS DISTINCT FROM '205-00-000' THEN RAISE EXCEPTION 'La consulta debe identificar la agrupadora'; END IF;
 BEGIN PERFORM public.erp27_mcp_call(k,'preparar_poliza_manual',jsonb_set(journal,'{movements,0,debit}','"501"'));
   RAISE EXCEPTION 'Partida doble';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'MCP_INPUT' THEN RAISE; END IF; END;
 BEGIN PERFORM public.erp27_mcp_call(k,'preparar_poliza_manual',jsonb_set(journal,'{movements,2,code}','"205-03"'));
   RAISE EXCEPTION 'USD';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'MCP_CURRENCY' THEN RAISE; END IF; END;
 BEGIN PERFORM public.erp27_mcp_call(k,'preparar_poliza_manual',jsonb_set(journal,'{movements,1,reference}','"001"'));
   RAISE EXCEPTION 'Referencia reutilizada';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'MCP_REVIEW' THEN RAISE; END IF; END;
 p:=public.erp27_mcp_call(k,'preparar_poliza_manual',journal);
 SET LOCAL ROLE authenticated;
 q:=public.erp27_mcp_user(co,'get',(p->>'id')::uuid,NULL,NULL);
 IF q->>'changed'<>'false' OR q#>>'{snapshot,movements,1,referencia}' IS DISTINCT FROM '002'
    OR jsonb_array_length(public.erp27_mcp_user(co,'status',NULL,NULL,NULL)->'requests')<>2
    THEN RAISE EXCEPTION 'Vista previa %',q; END IF;
 RESET ROLE;
 IF EXISTS(SELECT FROM public.polizas WHERE company_id=co) THEN RAISE EXCEPTION 'Se contabilizó al preparar'; END IF;
 SET LOCAL ROLE authenticated;
 ack:=public.erp27_mcp_user(co,'approve',(p->>'id')::uuid,(p->>'version')::uuid,NULL);
 IF ack->>'journal' IS NULL OR ack<>public.erp27_mcp_user(co,'approve',(p->>'id')::uuid,(p->>'version')::uuid,NULL)
    THEN RAISE EXCEPTION 'Acuse de póliza %',ack; END IF;
 SET LOCAL ROLE service_role;
 BEGIN PERFORM public.erp27_mcp_call(k,'preparar_poliza_manual',journal||jsonb_build_object('requestId',gen_random_uuid()));
   RAISE EXCEPTION 'Doble captura';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'MCP_REVIEW' THEN RAISE; END IF; END;
 a:=jsonb_build_object('requestId',gen_random_uuid(),'statementId',sid,'version',2,'accountCode','102-01-003');
 BEGIN PERFORM public.erp27_mcp_call(k,'preparar_incorporacion',a||'{"version":1}'); RAISE EXCEPTION 'Versión previa';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'MCP_VERSION' THEN RAISE; END IF; END;
 BEGIN PERFORM public.erp27_mcp_call(k,'preparar_incorporacion',a||'{"accountCode":"102-01-004"}');
   RAISE EXCEPTION 'Otro auxiliar';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'MCP_ACCOUNT' THEN RAISE; END IF; END;
 p:=public.erp27_mcp_call(k,'preparar_incorporacion',a);
 RESET ROLE;
 IF EXISTS(SELECT FROM public.bank_statement_lines WHERE company_id=co) OR p#>>'{preview,count}' IS DISTINCT FROM '3'
    THEN RAISE EXCEPTION 'Incorporación sin aprobación %',p; END IF;
 SET LOCAL ROLE authenticated;
 ack:=public.erp27_mcp_user(co,'approve',(p->>'id')::uuid,(p->>'version')::uuid,NULL);
 IF ack->>'count' IS DISTINCT FROM '3' OR ack->>'journal' IS NOT NULL
   OR ack<>public.erp27_mcp_user(co,'approve',(p->>'id')::uuid,(p->>'version')::uuid,NULL)
   THEN RAISE EXCEPTION 'Acuse de incorporación %',ack; END IF;
 RESET ROLE;
 IF (SELECT count(*) FROM public.bank_statement_lines WHERE company_id=co AND matched_movement_id IS NULL)<>3
   OR (SELECT count(*) FROM public.polizas WHERE company_id=co AND review_status='APROBADA' AND origin='MANUAL')<>1
   OR (SELECT count(*) FROM public.poliza_movements t JOIN public.polizas j ON t.poliza_id=j.id
     WHERE j.company_id=co AND t.account_id=acct AND t.cargo=500 AND t.referencia IN ('001','002'))<>2
   OR NOT EXISTS(SELECT FROM public.accounts WHERE company_id=co AND code='205-02-001' AND initial_balance=0
     AND parent_code='205-00-000' AND level=3)
   THEN RAISE EXCEPTION 'Efecto final inválido'; END IF;
 SET LOCAL ROLE service_role;
 BEGIN PERFORM public.erp27_mcp_call(k,'preparar_incorporacion',a||jsonb_build_object('requestId',gen_random_uuid()));
   RAISE EXCEPTION 'Doble incorporación';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'MCP_EVIDENCE' THEN RAISE; END IF; END;
END $test$;
ROLLBACK;
