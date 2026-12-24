-- Dos bancos ficticios. Ensaya el plan a partir de un arrastre aprobado.
BEGIN;
DO $$
DECLARE
 co text:='lab-anual'; actor uuid:=gen_random_uuid(); reviewer uuid:=gen_random_uuid();
 org uuid:=gen_random_uuid(); bank uuid:=gen_random_uuid(); dest uuid:=gen_random_uuid(); token text:=repeat('a',64);
 a uuid:=gen_random_uuid(); active uuid:=gen_random_uuid(); pk uuid:=gen_random_uuid(); voucher uuid;
 bank_data jsonb:=jsonb_build_object('bankId',bank,'currency','MXN','bank','BASE','last4','0132');
 dest_data jsonb:=jsonb_build_object('bankId',dest,'currency','MXN','bank','BBVA','last4','0912');
 src jsonb; r public.rebuild_runs; batch jsonb; opened jsonb; new_book uuid;
 sid uuid:=gen_random_uuid(); stmt jsonb; line_id uuid:=gen_random_uuid(); path text;
 acct jsonb; via jsonb; banks jsonb; cmd jsonb; invalid jsonb; orig jsonb; detail jsonb; target jsonb;
BEGIN
 IF EXISTS(SELECT FROM pg_proc p CROSS JOIN unnest(ARRAY['anon','authenticated','authenticator','service_role']) who
   WHERE p.pronamespace='public'::regnamespace AND p.proname LIKE 'rebuild_year_transfer_%'
   AND has_function_privilege(who,p.oid,'EXECUTE')) THEN RAISE EXCEPTION 'Ayudante expuesto'; END IF;
 INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test'),(reviewer,reviewer||'@example.test');
 INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Ensayo',actor::text);
 INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,actor::text,co,'Prueba de pagos','AAA010101AAA','601','64000');
 INSERT INTO public.user_profiles(id,email,platform_role,status) VALUES(actor::text,actor||'@example.test','NONE','ACTIVO')
    ON CONFLICT(id) DO UPDATE SET platform_role='NONE',status='ACTIVO';
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
 PERFORM public.lc_set_enabled(co,true);
 INSERT INTO public.fiscal_firms(workspace_id,owner_user_id,verification_ref) VALUES(co,actor,'ensayo');
 INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash,source_paused)
    VALUES(co,org,'AAA010101AAA','2026-01-01',token,true);
 INSERT INTO public.erp27_pilot VALUES(co);
 PERFORM public.erp27_publish_banks(token,org,jsonb_build_array(bank_data,dest_data));
 INSERT INTO public.rebuild_access VALUES(co,2027,actor,'prepare');
 PERFORM public.fiscal_dossier(co,202612,jsonb_build_object('action','upload',
   'pdf',encode(convert_to(E'%PDF-1.4\nControl de pagos simulado\n%%EOF','UTF8'),'base64'),
   'data','{"kind":"support","rfc":"AAA010101AAA","name":"Control.pdf","folio":"S-2026","reason":"Control de pagos inventado",
     "replaces":"","reference":"","paidOn":"","update":0,"surcharge":0,"concepts":[]}'::jsonb));

 INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,currency) VALUES
   ('bank',co,'102-01-001','Banco origen','ACTIVO','DEUDORA',3,true,'102.01','MXN'),
   ('dest',co,'102-01-002','Banco destino','ACTIVO','DEUDORA',3,true,'102.01','MXN'),
   ('via',co,'121-01-080','Fondos en tránsito','ACTIVO','DEUDORA',3,true,'121','MXN');
 INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,'bank:'||bank,'bank'),(co,'bank:'||dest,'dest');
 src:=public.rebuild_source(co,2026);
 INSERT INTO public.rebuild_runs(company_id,fiscal_year,captured_by,source_digest,source_catalog)
    VALUES(co,2026,actor,encode(sha256(convert_to(src::text,'UTF8')),'hex'),src-ARRAY['journals','lines']) RETURNING * INTO r;
 INSERT INTO public.rebuild_books(id,run_id,kind) VALUES(a,r.id,'snapshot'),(active,r.id,'draft');
 INSERT INTO public.rebuild_accounts(book_id,source_id,code,name,currency,nature,sat_group,postable,is_bank,opening,
    bank_id,bank_source,valid_from)
 SELECT k.id,CASE WHEN k.id=a OR x.id='via' THEN x.id END,x.code,x.name,x.currency,x.nature,x.sat_group_code,true,x.id<>'via',0,
     CASE WHEN k.id=active THEN CASE x.id WHEN 'bank' THEN bank WHEN 'dest' THEN dest END END,
     CASE WHEN k.id=active THEN CASE x.id WHEN 'bank' THEN bank_data WHEN 'dest' THEN dest_data END END,
     CASE WHEN k.id=active AND x.id<>'via' THEN date '2026-01-01' END
 FROM public.accounts x CROSS JOIN public.rebuild_books k WHERE x.company_id=co AND k.run_id=r.id;
 SELECT id INTO STRICT voucher FROM public.fiscal_evidence WHERE company_id=co;
 INSERT INTO public.rebuild_years(run_id,owner_id,enabled,generation,active_book) VALUES(r.id,actor,true,1,active);
 INSERT INTO public.rebuild_post_events(run_id,revision,generation,book,actor,request,packet,step,kind,
    reason,evidence,digest,payload,detail,receipt)
 VALUES(r.id,1,1,active,actor,pk,pk,'prepare','close','Cierre ficticio anual',voucher,'ensayo','{}','{}','{}'),
       (r.id,2,1,active,reviewer,gen_random_uuid(),pk,'approve','close','Aprobación de ensayo',voucher,'ensayo','{}','{}','{}');
 batch:=public.rebuild_carry_data(public.rebuild_year_book(r.id,active)||'{"generation":1,"revision":2}');
 INSERT INTO public.rebuild_carry(company_id,fiscal_year,run_id,packet,ledger)
    VALUES(co,2027,r.id,pk,batch) RETURNING ledger INTO opened;
 new_book:=(opened->>'book')::uuid;
 stmt:=jsonb_build_object('id',sid,'org',org,'bankId',bank,'currency','MXN','from','2027-12-01',
   'to','2027-12-31','status','received','version',1,'support','sha256:'||repeat('b',64));
 path:=public.erp27_receive_bank(token,stmt,true)->>'objectName';
 INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('librecarga-bank',path,'{"mimetype":"application/pdf","size":500}');
 PERFORM public.erp27_receive_bank(token,stmt,false);
 PERFORM public.erp27_receive_bank(token,stmt||jsonb_build_object('version',2,'status','verified',
   'lines',jsonb_build_array(jsonb_build_object('id',line_id,'date','2027-12-31','amount',-10.25,'reference','TR-80',
       'description','Transferencia de prueba','page',1)),'opening',20,'closing',9.75),false);
 acct:=public.rebuild_next_catalog(opened);
 SELECT a1->'id' INTO STRICT via FROM jsonb_array_elements(acct) a1 WHERE a1->'transitEligible'='true';
 SELECT z->'account' INTO STRICT target FROM jsonb_array_elements(public.rebuild_year_transfer_route(co,2027,false)->'destinations') z
   WHERE z->>'bankId'=dest::text;
 banks:=public.rebuild_next_bank_state(co,2027)->'lines';
 orig:=jsonb_build_object('direction','out','reference','TR-80','confirmed',true,'destination',target,'transit',via);
 cmd:=jsonb_build_object('yearTransfer',orig,'line',line_id,'version',2,'statement',sid);
 detail:=public.rebuild_next_payment(co,2027,cmd,banks,'[]',acct);
 IF detail#>>'{lines,0,credit}' IS DISTINCT FROM '10.25' OR detail#>>'{lines,1,debit}' IS DISTINCT FROM '10.25'
    OR detail#>'{lines,1,account}' IS DISTINCT FROM via OR detail#>>'{payment,yearTransfer,bankId}' IS DISTINCT FROM dest::text
    OR detail->>'period' IS DISTINCT FROM '12' THEN RAISE EXCEPTION 'Salida incorrecta'; END IF;
 FOR invalid IN SELECT v FROM (VALUES
    (orig-'confirmed'),(orig||'{"confirmed":false}'), (orig||'{"direction":"in"}'),
    (orig||'{"reference":"DISTINTO"}'),(orig||jsonb_build_object('destination',banks#>'{0,account}')),
    (orig||jsonb_build_object('transit',target)),(orig||jsonb_build_object('destination',gen_random_uuid())),
    (jsonb_build_object('confirmed',true,'direction','in','packet',gen_random_uuid()))
 ) zz(v) LOOP
   BEGIN
     PERFORM public.rebuild_next_payment(co,2027,jsonb_set(cmd,'{yearTransfer}',invalid),banks,'[]',acct);
     RAISE EXCEPTION 'Traspaso inválido';
   EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 END LOOP;
 BEGIN
   PERFORM public.rebuild_next_payment(co,2027,cmd||'{"version":3}',banks,'[]',acct);
   RAISE EXCEPTION 'Versión ajena';
 EXCEPTION WHEN serialization_failure THEN NULL; END;
 detail:=public.rebuild_year_transfer_frame((banks->0)||'{"amount":"10.25","date":"2028-01-02"}',
    jsonb_build_object('direction','in','transit',gen_random_uuid()));
 IF detail#>>'{lines,0,debit}' IS DISTINCT FROM '10.25' OR detail#>>'{lines,1,credit}' IS DISTINCT FROM '10.25'
    OR detail->>'period' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'Recepción incorrecta'; END IF;
END $$;
ROLLBACK;
