-- Un segundo arrastre conserva la identidad del banco y estrena el UUID del auxiliar.
-- Probar tanto el libro reconstruido como el recuperado, con comprobantes ficticios.
BEGIN;
CREATE FUNCTION pg_temp.continuidad(recovery boolean) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
 co text:='lab-continuidad'; actor uuid:=gen_random_uuid(); reviewer uuid:=gen_random_uuid();
 org uuid:=gen_random_uuid(); bank uuid:=gen_random_uuid(); cur text:='USD'; token text:=repeat('a',64);
 a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); active uuid;
 bank_data jsonb:=jsonb_build_object('bankId',bank,'currency',cur,'bank','BASE','last4','0132');
 src jsonb; r public.rebuild_runs; pk uuid:=gen_random_uuid(); voucher uuid; opened jsonb; new_book uuid;
 old_bank uuid; new_bank uuid; batch jsonb; decision uuid:=gen_random_uuid(); changed jsonb; mapped uuid;
 code_bank text; seal jsonb; fx jsonb; pending jsonb:='{"changed":false,"lines":[]}';
BEGIN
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
 PERFORM public.erp27_publish_banks(token,org,jsonb_build_array(bank_data));
 INSERT INTO public.rebuild_access VALUES(co,2027,actor,'prepare');
 PERFORM public.fiscal_dossier(co,202612,jsonb_build_object('action','upload',
   'pdf',encode(convert_to(E'%PDF-1.4\nControl de pagos simulado\n%%EOF','UTF8'),'base64'),
   'data','{"kind":"support","rfc":"AAA010101AAA","name":"Control.pdf","folio":"S-2026","reason":"Control de pagos inventado",
     "replaces":"","reference":"","paidOn":"","update":0,"surcharge":0,"concepts":[]}'::jsonb));

 INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,currency) VALUES
   ('bank',co,'102-01-001','Banco origen','ACTIVO','DEUDORA',3,true,'102.01',cur),
   ('vendor',co,'201-01-001','Proveedor','PASIVO','ACREEDORA',3,true,'201.01','MXN');
 INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,'bank:'||bank,'bank');
 src:=public.rebuild_source(co,2026);
 INSERT INTO public.rebuild_runs(company_id,fiscal_year,captured_by,source_digest,source_catalog)
    VALUES(co,2026,actor,encode(sha256(convert_to(src::text,'UTF8')),'hex'),src-ARRAY['journals','lines']) RETURNING * INTO r;
 INSERT INTO public.rebuild_books(id,run_id,kind) VALUES(a,r.id,'snapshot'),(b,r.id,'draft');
 IF recovery THEN INSERT INTO public.rebuild_books(id,run_id,kind) VALUES(c,r.id,'recovery'); END IF;
 active:=CASE WHEN recovery THEN c ELSE b END;
 INSERT INTO public.rebuild_accounts(book_id,source_id,code,name,currency,nature,sat_group,postable,is_bank,opening)
    SELECT k.id,x.id,x.code,x.name,x.currency,x.nature,x.sat_group_code,true,x.id='bank',0
    FROM public.accounts x CROSS JOIN public.rebuild_books k
    WHERE x.company_id=co AND k.run_id=r.id AND (x.id<>'bank' OR k.id<>b);
 INSERT INTO public.rebuild_accounts(book_id,code,name,currency,nature,sat_group,postable,is_bank,opening,
    bank_id,bank_source,valid_from)
    VALUES(b,'102-01-002','Banco reconstruido',cur,'DEUDORA','102.01',true,true,0,bank,bank_data,'2026-01-01');
 SELECT id INTO STRICT old_bank FROM public.rebuild_accounts WHERE book_id=active AND is_bank;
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
 SELECT (x->>'account')::uuid INTO STRICT new_bank FROM jsonb_array_elements(public.rebuild_next_accounts(co,2027)) x
    WHERE x->>'bankId'=bank::text AND x->>'previous'=old_bank::text;
 SELECT x->>'code' INTO STRICT code_bank FROM jsonb_array_elements(opened->'accounts') x WHERE x->>'id'=new_bank::text;
 batch:=public.rebuild_carry_data(opened);
 INSERT INTO public.rebuild_access VALUES(co,2028,actor,'prepare');
 seal:=jsonb_build_object('bankFx',jsonb_build_object('rate','20','items',jsonb_build_array(
    jsonb_build_object('code',code_bank,'account',new_bank,'nominal','0.00','finalMxn','0.00'))));
 pk:=gen_random_uuid();
 INSERT INTO public.rebuild_next_events(company_id,fiscal_year,book,revision,request,packet,actor,kind,
    step,reason,evidence,support,digest,payload,detail,movements,receipt)
 VALUES(co,2027,new_book,1,pk,pk,actor,'close','prepare','Preparación de cierre',voucher,'lab','lab','{}',seal,'[]','{}'),
    (co,2027,new_book,2,gen_random_uuid(),pk,reviewer,'close','review','Revisión de cierre',voucher,'lab','lab','{}',seal,'[]','{}'),
    (co,2027,new_book,3,decision,pk,gen_random_uuid(),'close','approve','Aprobación de cierre',voucher,'lab','lab','{}',seal,
     '[]',jsonb_build_object('nextBook',batch->'book'));
 -- Un cambio de divisa, de empresa, de código o la reutilización de un UUID debe impedir el cierre.
 FOR changed IN SELECT jsonb_set(batch,'{accounts}',jsonb_agg(CASE WHEN u->>'code'=code_bank THEN u||patch ELSE u END))
   FROM (VALUES ('{"currency":"MXN"}'::jsonb),('{"company_id":"otro"}'),('{"code":"102-01-009"}'),
     (jsonb_build_object('id',new_bank))) p(patch)
   CROSS JOIN jsonb_array_elements(batch->'accounts') u GROUP BY patch
 LOOP
   BEGIN
     INSERT INTO public.rebuild_next_openings VALUES(co,2028,2027,r.id,decision,changed);
     IF public.rebuild_next_accounts(co,2028)<>'[]' OR public.rebuild_next_source_issue(co,2028) IS NULL
        OR public.rebuild_next_bank_close(co,2028,changed,pending) IS NULL
        THEN RAISE EXCEPTION 'Una apertura sin correspondencia permitió continuar'; END IF;
     RAISE SQLSTATE 'Z0067';
   EXCEPTION WHEN SQLSTATE 'Z0067' THEN NULL; END;
 END LOOP;
 INSERT INTO public.rebuild_next_openings VALUES(co,2028,2027,r.id,decision,batch);
 SELECT x.account INTO STRICT mapped FROM public.rebuild_next_bank_catalog(co,2028) x
   WHERE x.previous=old_bank AND x.bank_id=bank AND x.bank_info=bank_data AND x.source='bank';
 fx:=public.rebuild_next_fx_opening(co,2028,(batch->>'book')::uuid);
 IF mapped IN (old_bank,new_bank) OR jsonb_array_length(fx)<>1 OR fx#>>'{0,account}' IS DISTINCT FROM mapped::text
    OR public.rebuild_next_source_issue(co,2028) IS NOT NULL OR public.rebuild_next_accounts(co||'-otra',2028)<>'[]'
    OR public.rebuild_next_bank_close(co,2028,batch,pending) NOT LIKE 'Faltan estados%'
    OR public.rebuild_next_bank_close(co,2028,batch,pending) IS NULL THEN RAISE EXCEPTION 'Falta identidad bancaria'; END IF;
 RAISE NOTICE 'Segundo arrastre comprobado, recuperación %',recovery;
END $$;
DO $$
DECLARE recovery boolean;
BEGIN
 FOREACH recovery IN ARRAY ARRAY[false,true] LOOP
   BEGIN
     PERFORM pg_temp.continuidad(recovery);
     RAISE SQLSTATE 'Z0067';
   EXCEPTION WHEN SQLSTATE 'Z0067' THEN NULL; END;
 END LOOP;
END $$;
ROLLBACK;
