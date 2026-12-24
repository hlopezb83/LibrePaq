-- Ensayo transaccional. Catálogo, desglose y datos del contribuyente sintéticos.
BEGIN;
DO $rates$
DECLARE
 co text:='ensayo-iva-por-tasa'; actor uuid:=gen_random_uuid(); run_id_ uuid;
 aid uuid; bid uuid; cid uuid; proof uuid; other uuid:=gen_random_uuid(); bank uuid:=gen_random_uuid();
 src jsonb; common jsonb; accounts jsonb; c jsonb; choice jsonb; vat jsonb;
 result jsonb; charge jsonb; tax_line jsonb; cmd jsonb; failed integer:=0;
BEGIN
 IF EXISTS(SELECT FROM pg_proc p CROSS JOIN unnest(ARRAY['authenticated','anon','service_role','authenticator']) role_name
    WHERE p.pronamespace='public'::regnamespace AND p.proname IN ('rebuild_fee_rate_accounts','rebuild_fee_rates',
     'rebuild_fee_rate_ok','rebuild_fee_rate_guard','rebuild_vat_options_before_rates','rebuild_vat_options','rebuild_vat_plan')
     AND has_function_privilege(role_name,p.oid,'EXECUTE')) THEN RAISE EXCEPTION 'Funciones internas expuestas'; END IF;
 INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test');
 INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Ensayo',actor);
 INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
   VALUES(co,actor,co,'Prueba de comisiones','AAA010101AAA','601','64000');
 INSERT INTO public.user_profiles(id,email,platform_role,status) VALUES(actor::text,actor||'@example.test','NONE','ACTIVO')
   ON CONFLICT(id) DO UPDATE SET platform_role='NONE',status='ACTIVO';
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
 PERFORM public.lc_set_enabled(co,true);
 INSERT INTO public.fiscal_firms(workspace_id,owner_user_id,verification_ref) VALUES(co,actor,'ensayo');
 INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash,source_paused)
    VALUES(co,gen_random_uuid(),'AAA010101AAA','2026-01-01',repeat('e',64),true);
 INSERT INTO public.erp27_pilot VALUES(co);
 INSERT INTO public.rebuild_access VALUES(co,2026,actor,'prepare');
 proof:=(public.fiscal_dossier(co,202610,jsonb_build_object('action','upload',
   'pdf',encode(convert_to(E'%PDF-1.4\nDesglose simulado\n%%EOF','UTF8'),'base64'),
   'data','{"kind":"support","rfc":"AAA010101AAA","name":"Desglose.pdf","folio":"S-2026","reason":"Desglose de comisión de prueba",
     "replaces":"","reference":"","paidOn":"","update":0,"surcharge":0,"concepts":[]}'::jsonb))->>'id')::uuid;

 common:='{"nature":"DEUDORA","currency":"MXN","is_bank":false,"is_affectable":true,"initial_balance":0}';
 src:=jsonb_build_object('journals','[]'::jsonb,'lines','[]'::jsonb,'accounts',jsonb_build_array(
   common||'{"id":"cost","code":"601-01-005","name":"Comisiones","sat_group_code":"701.10","type":"GASTOS"}',
   common||'{"id":"normal","code":"119-01-001","name":"IVA pendiente 16 %","sat_group_code":"119.01","type":"ACTIVO"}',
   common||'{"id":"paid8","code":"118-01-008","name":"IVA aprobado 8 %","sat_group_code":"118.01","type":"ACTIVO"}'));
 INSERT INTO public.rebuild_runs(company_id,fiscal_year,captured_by,source_digest,source_catalog)
   VALUES(co,2026,actor,repeat('a',64),src) RETURNING id INTO run_id_;
 PERFORM public.rebuild_capture(run_id_,src);
 SELECT id INTO STRICT aid FROM public.rebuild_books WHERE run_id=run_id_ AND kind='snapshot';
 SELECT id INTO STRICT bid FROM public.rebuild_books WHERE run_id=run_id_ AND kind='draft';
 PERFORM public.rebuild_fee_rate_accounts(aid);
 PERFORM public.rebuild_fee_rate_accounts(bid);
 IF (SELECT count(*) FROM public.rebuild_accounts WHERE book_id=aid)<>3
    OR (SELECT count(*) FROM public.rebuild_accounts WHERE book_id=bid)<>4
    OR EXISTS(SELECT FROM public.accounts WHERE company_id=co)
    OR NOT EXISTS(SELECT FROM public.rebuild_accounts WHERE book_id=bid AND code='118-01-008'
       AND source_id='paid8' AND name='IVA aprobado 8 %')
    THEN RAISE EXCEPTION 'Se alteró el original o se duplicó el auxiliar'; END IF;
 SELECT jsonb_agg(jsonb_build_object('company_id',co,'id',id,'code',code,'nature',nature,'currency',currency,
    'sat_group_code',sat_group,'type',CASE WHEN code LIKE '601%' THEN 'GASTOS' ELSE 'ACTIVO' END,'is_affectable',postable))
    INTO accounts FROM public.rebuild_accounts WHERE book_id=bid;
 SELECT a INTO STRICT vat FROM jsonb_array_elements(accounts) a WHERE a->>'code'='119-01-008';

 -- No suplantar un auxiliar de 8 % que ya ocupa otra clave en un catálogo propio.
 INSERT INTO public.rebuild_books(run_id,kind) VALUES(run_id_,'recovery') RETURNING id INTO cid;
 INSERT INTO public.rebuild_accounts(book_id,source_id,code,name,currency,nature,sat_group,postable,is_bank,opening)
 SELECT cid,source_id,code,name,currency,nature,sat_group,postable,is_bank,0
   FROM public.rebuild_accounts WHERE book_id=aid;
 INSERT INTO public.rebuild_accounts(book_id,source_id,code,name,currency,nature,sat_group,postable,is_bank,opening)
   VALUES(cid,'custom','119-01-030','IVA pendiente del 8%','MXN','DEUDORA','119.01',true,false,12);
 PERFORM public.rebuild_fee_rate_accounts(cid);
 IF EXISTS(SELECT FROM public.rebuild_accounts WHERE book_id=cid AND code='119-01-008')
   OR NOT EXISTS(SELECT FROM public.rebuild_accounts WHERE book_id=cid AND source_id='custom' AND opening=12)
   THEN RAISE EXCEPTION 'El auxiliar previo ya existía'; END IF;

 charge:=jsonb_build_object('line',gen_random_uuid(),'statement',gen_random_uuid(),'version',3,'date','2026-10-22',
   'currency','USD','amount','-5.00','account',bank,'support','sha256:'||repeat('9',64),'label','Comisión de prueba',
   'bankId',gen_random_uuid(),'previous',gen_random_uuid());
 tax_line:=charge||jsonb_build_object('line',gen_random_uuid(),'amount','-0.40');
 choice:=jsonb_build_object('line',charge->'line','statement',charge->'statement','version',3,
   'vatLine',tax_line->'line','standalone',true,'rate','19.20','fee',
   jsonb_build_object('amount','5.00','vat','0.40','document',proof,'vatRate','8'));
 result:=public.rebuild_fee_pair(co,2026,choice,charge,tax_line,accounts,true);
 IF result#>'{payment,fee,vatAccount}' IS DISTINCT FROM vat->'id'
    OR result#>'{payment,fee,vatRate}' IS DISTINCT FROM '"8"'
    OR (result#>>'{lines,0,credit}')::numeric IS DISTINCT FROM 103.68
    OR (result#>>'{lines,2,debit}')::numeric IS DISTINCT FROM 7.68
    THEN RAISE EXCEPTION 'IVA separado al 8 %% mal asignado'; END IF;
 FOR c IN SELECT jsonb_agg(a) FROM jsonb_array_elements(accounts) a WHERE a<>vat
   UNION ALL SELECT accounts||jsonb_build_array(vat||jsonb_build_object('id',other))
   UNION ALL SELECT jsonb_agg(CASE WHEN a=vat THEN a||'{"type":"GASTOS"}'::jsonb ELSE a END) FROM jsonb_array_elements(accounts) a
 LOOP
   BEGIN
     PERFORM public.rebuild_fee_pair(co,2026,choice,charge,tax_line,c,true);
     RAISE EXCEPTION 'Desvió el IVA con auxiliar ausente, duplicado o incompatible';
   EXCEPTION WHEN invalid_parameter_value THEN failed:=failed+1; END;
 END LOOP;
 FOR cmd IN SELECT value FROM jsonb_array_elements('[{},{"vatRate":"16"},{"vatRate":8},{"vatRate":null}]') LOOP
   BEGIN
     PERFORM public.rebuild_fee_breakdown(co,'2026-10-22',((choice->'fee')-'vatRate')||cmd,'USD',19.2,5.40,accounts,true);
     RAISE EXCEPTION 'Aceptó tasa incorrecta';
   EXCEPTION WHEN invalid_parameter_value THEN failed:=failed+1; END;
 END LOOP;
 -- 0.07 x 8 % y 0.07 x 16 % arrojan el mismo centavo. Se exige la tasa del concepto.
 c:='[{"n":1,"fee":{"vatRate":"8","vatMxn":"0.01"}},{"n":2,"fee":{"vatMxn":"0.01"}},{"n":3,"fee":{"vatMxn":"0.00"}}]';
 IF NOT public.rebuild_fee_rate_ok(c,'[8,16,0]') OR public.rebuild_fee_rate_ok(c,'[16,8,0]')
   OR public.rebuild_fee_rate_ok(c,'[8,16]') OR public.rebuild_fee_rate_ok(c,NULL)
   OR public.rebuild_fee_rate_ok(c #- '{0,fee,vatRate}','[8,16,0]') OR failed<>7
   THEN RAISE EXCEPTION 'No identificó la tasa de cada concepto'; END IF;
 RAISE NOTICE 'Tasas por auxiliar, catálogo y cargo separado en USD. % desvíos denegados.',failed;
END $rates$;
ROLLBACK;
