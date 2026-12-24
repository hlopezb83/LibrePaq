-- Regresión local con un estado ficticio. El receptor sigue tomando las
-- mismas llaves del diario y no crea una segunda versión al repetir un acuse.
BEGIN;
DO $test$
DECLARE
 co text:='ensayo-recepcion'; actor uuid:=gen_random_uuid(); org uuid:=gen_random_uuid();
 bank uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid(); token text:=repeat('7',64);
 helper regprocedure:='public.rebuild_next_document_only(text,date,date,uuid)'::regprocedure;
 receiver regprocedure:='public.erp27_receive_bank(text,jsonb,boolean)'::regprocedure;
 stmt jsonb:=jsonb_build_object('org',org,'bankId',bank,'id',sid,'version',1,'status','received',
   'currency','MXN','from','2026-12-31','to','2027-01-01','support','sha256:'||repeat('c',64));
 path text; ack jsonb; yr int; lk bigint;
BEGIN
 IF NOT EXISTS(SELECT FROM pg_proc WHERE oid=helper AND provolatile='v' AND NOT prosecdef)
   OR EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','authenticator','service_role']) who
      WHERE has_function_privilege(who,helper,'EXECUTE'))
   OR has_function_privilege('authenticated',receiver,'EXECUTE')
   OR has_function_privilege('anon',receiver,'EXECUTE')
   OR NOT has_function_privilege('service_role',receiver,'EXECUTE')
   THEN RAISE EXCEPTION 'Permiso o volatilidad inesperada en recepción'; END IF;
 INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test');
 INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Ensayo',actor::text);
 INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
   VALUES(co,actor::text,co,'Prueba de recepción','AAA010101AAA','601','64000');
 INSERT INTO public.user_profiles(id,email,platform_role,status) VALUES(actor::text,actor||'@example.test','NONE','ACTIVO')
   ON CONFLICT(id) DO UPDATE SET platform_role='NONE',status='ACTIVO';
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
 PERFORM public.lc_set_enabled(co,true);
 INSERT INTO public.fiscal_firms(workspace_id,owner_user_id,verification_ref) VALUES(co,actor,'ensayo');
 INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash,source_paused)
   VALUES(co,org,'AAA010101AAA','2026-01-01',token,true);
 INSERT INTO public.erp27_pilot VALUES(co);
 PERFORM public.erp27_publish_banks(token,org,jsonb_build_array(
   jsonb_build_object('bankId',bank,'currency','MXN','bank','BASE','last4','3333')));
 INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,currency)
   VALUES('test-bank',co,'102-01-001','Banco origen','ACTIVO','DEUDORA',3,true,'102.01','MXN');
 INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,'bank:'||bank,'test-bank');
 INSERT INTO public.rebuild_runs(company_id,fiscal_year,captured_by,source_digest,source_catalog)
   VALUES(co,2026,actor,repeat('a',64),'{"accounts":[]}');

 SET LOCAL ROLE service_role;
 SET LOCAL request.method='POST';
 SET LOCAL request.path='/rpc/erp27_receive_bank';
 SET LOCAL request.jwt.claims='{"role":"service_role"}';
 path:=public.erp27_receive_bank(token,stmt,true)->>'objectName';
 RESET ROLE;
 -- pg_locks expone una llave bigint en dos mitades de 32 bits.
 FOR yr IN 2026..2027 LOOP
   lk:=hashtextextended('rebuild:'||co||':'||yr,0);
   IF NOT EXISTS(SELECT FROM pg_locks WHERE locktype='advisory' AND pid=pg_backend_pid()
     AND classid::bigint=((lk>>32)&4294967295) AND objid::bigint=(lk&4294967295) AND objsubid=1
     AND mode='ExclusiveLock' AND granted) THEN RAISE EXCEPTION 'Sin protección de %',yr; END IF;
 END LOOP;
 INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('librecarga-bank',path,'{"mimetype":"application/pdf","size":500}');
 SET LOCAL ROLE service_role;
 PERFORM public.erp27_receive_bank(token,stmt,false);
 stmt:=stmt||'{"version":2,"status":"review","lines":[]}';
 PERFORM public.erp27_receive_bank(token,stmt,false);
 stmt:=stmt||'{"version":3,"status":"verified","opening":10,"closing":10}';
 ack:=public.erp27_receive_bank(token,stmt,false);
 IF ack->>'version' IS DISTINCT FROM '3' OR ack IS DISTINCT FROM public.erp27_receive_bank(token,stmt,false)
    THEN RAISE EXCEPTION 'Reintento sin el acuse original'; END IF;
 BEGIN
   PERFORM public.erp27_receive_bank(token,stmt||'{"opening":11,"closing":11}',false);
   RAISE EXCEPTION 'Se permitió reutilizar la versión con otros saldos';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_BANK_CONFLICT' THEN RAISE; END IF; END;
 RESET ROLE;
 IF (SELECT count(*) FROM public.erp27_bank_evidence WHERE company_id=co AND statement_id=sid)<>3
    THEN RAISE EXCEPTION 'Se perdieron o duplicaron entregas'; END IF;
END $test$;
ROLLBACK;
