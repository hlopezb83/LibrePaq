BEGIN;
-- El ciclo con dos usuarios y el expediente se cubren en la prueba anual.
-- Aquí se reproducen los acuses y movimientos para aislar la prueba de saldos.
CREATE FUNCTION pg_temp.post_valuation_test(r public.rebuild_runs,b uuid,plan jsonb) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE req uuid:=gen_random_uuid(); ver int; support uuid; moves jsonb;
BEGIN
 SELECT id INTO STRICT support FROM public.fiscal_evidence WHERE company_id=r.company_id;
 SELECT coalesce(max(revision),0)+1 INTO ver FROM public.rebuild_post_events WHERE run_id=r.id;
 INSERT INTO public.rebuild_post_events(run_id,revision,generation,book,actor,request,packet,step,kind,
    reason,evidence,digest,payload,detail,receipt)
 VALUES(r.id,ver,1,b,gen_random_uuid(),req,req,'prepare','entry','Solicitud sintética',support,'laboratorio','{}',plan,'{}'),
       (r.id,ver+1,1,b,gen_random_uuid(),gen_random_uuid(),req,'approve','entry','Aprobación sintética',support,'laboratorio','{}',plan,'{}');
 SELECT jsonb_agg(jsonb_build_object('account_id',l->'account','poliza_id','post:'||req,
   'source','post:'||req||':'||pos,'cargo',l->'debit','abono',l->'credit',
   'polizas',jsonb_build_object('company_id',r.company_id,'ejercicio',r.fiscal_year,'periodo',plan->'period'))
   ||CASE WHEN plan->>'currency'='USD' THEN jsonb_build_object('moneda','USD','tipo_cambio',plan->'rate',
     'cargo_me',CASE WHEN (l->>'debit')::numeric>0 THEN l->>'nominal' ELSE '0' END,
     'abono_me',CASE WHEN (l->>'credit')::numeric>0 THEN l->>'nominal' ELSE '0' END) ELSE '{}'::jsonb END
   ORDER BY pos) INTO moves FROM jsonb_array_elements(plan->'lines') WITH ORDINALITY p(l,pos);
 IF moves IS NOT NULL THEN INSERT INTO public.rebuild_posted(book,run_id,packet,movements) VALUES(b,r.id,req,moves); END IF;
END $$;

CREATE FUNCTION pg_temp.valuation_invoice(r public.rebuild_runs,b uuid,doc text,sale boolean,amt numeric,rate numeric)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE plan jsonb; choice jsonb;
BEGIN
 INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,folio,emisor_rfc,emisor_nombre,
    receptor_rfc,receptor_nombre,concepto_principal,moneda,tipo_cambio,subtotal,total,iva_trasladado,iva_retenido,
    metodo_pago,status_sat,xml_raw)
 VALUES(doc,r.company_id,gen_random_uuid(),'2026-11-01 18:00Z','I',CASE WHEN sale THEN 'EMITIDO' ELSE 'RECIBIDO' END,
   doc,CASE WHEN sale THEN 'AAA010101AAA' ELSE 'BBB010101BBB' END,'Prueba emisor',
   CASE WHEN sale THEN 'BBB010101BBB' ELSE 'AAA010101AAA' END,'Prueba receptor',
   'Operación ficticia','USD',rate,amt,amt,0,0,'PPD','VIGENTE','<Prueba/>');
 SELECT jsonb_build_object('id',doc,'operation',op.id,'counter',party.id) INTO STRICT choice
   FROM public.rebuild_accounts op CROSS JOIN public.rebuild_accounts party
   WHERE op.book_id=b AND op.source_id=CASE WHEN sale THEN 'sales' ELSE 'cost' END AND party.book_id=b
     AND party.source_id=CASE WHEN sale THEN 'client' ELSE 'vendor' END;
 plan:=public.rebuild_doc_plan(r,b,choice);
 PERFORM pg_temp.post_valuation_test(r,b,plan);
 RETURN plan;
END $$;

CREATE FUNCTION pg_temp.valuation_reject(r public.rebuild_runs,b uuid,choice jsonb) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
 PERFORM public.rebuild_valuation_plan(r,b,choice);
 RAISE EXCEPTION 'Se aceptó una valuación inválida';
EXCEPTION WHEN invalid_parameter_value THEN NULL;
END $$;

DO $test$
DECLARE
 co text:='qa-valuation'; actor uuid:=gen_random_uuid();
 a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid; r public.rebuild_runs;
 src jsonb; sale jsonb; purchase jsonb; plan jsonb; original jsonb; altered jsonb;
 cmd jsonb:='{"valuation":"2026-12-31","rate":"19"}'; bad jsonb; kind text; candidate numeric;
BEGIN
 IF EXISTS(SELECT FROM pg_proc p CROSS JOIN unnest(ARRAY['anon','authenticated','authenticator','service_role']) who
    WHERE p.pronamespace='public'::regnamespace AND p.proname LIKE 'rebuild_valuation_%'
      AND has_function_privilege(who,p.oid,'EXECUTE')) THEN RAISE EXCEPTION 'Acceso directo a valuación'; END IF;
 INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test');
 INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Ensayo de valuación',actor::text);
 INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,actor::text,co,'Prueba de valuación','AAA010101AAA','601','64000');
 INSERT INTO public.user_profiles(id,email,platform_role,status) VALUES(actor::text,actor||'@example.test','NONE','ACTIVO')
    ON CONFLICT(id) DO UPDATE SET platform_role='NONE',status='ACTIVO';
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
 INSERT INTO public.fiscal_firms(workspace_id,owner_user_id,verification_ref) VALUES(co,actor,'ensayo');
 PERFORM public.fiscal_dossier(co,202612,jsonb_build_object('action','upload',
   'pdf',encode(convert_to(E'%PDF-1.4\nControl sintético de valuación\n%%EOF','UTF8'),'base64'),
   'data','{"kind":"support","rfc":"AAA010101AAA","name":"Valuacion.pdf","folio":"V-2026","reason":"Tipo de cambio ficticio",
     "replaces":"","reference":"","paidOn":"","update":0,"surcharge":0,"concepts":[]}'::jsonb));
 INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,currency) VALUES
   ('sales',co,'401-01-001','Ingresos','INGRESOS','ACREEDORA',3,true,'401.01','MXN'),
   ('cost',co,'601-01-001','Gasto','GASTOS','DEUDORA',3,true,'601.01','MXN'),
   ('client',co,'105-01-001','Cliente','ACTIVO','DEUDORA',3,true,'105.01','USD'),
   ('vendor',co,'201-01-001','Proveedor','PASIVO','ACREEDORA',3,true,'201.01','USD'),
   ('gain',co,'702-01-001','Utilidad cambiaria','INGRESOS','ACREEDORA',3,true,'702.01','MXN'),
   ('loss',co,'701-01-001','Pérdida cambiaria','GASTOS','DEUDORA',3,true,'701.01','MXN');
 src:=public.rebuild_source(co,2026);
 INSERT INTO public.rebuild_runs(company_id,fiscal_year,captured_by,source_digest,source_catalog)
    VALUES(co,2026,actor,encode(sha256(convert_to(src::text,'UTF8')),'hex'),src-ARRAY['journals','lines']) RETURNING * INTO r;
 INSERT INTO public.rebuild_books(id,run_id,kind) VALUES(a,r.id,'snapshot'),(b,r.id,'draft');
 INSERT INTO public.rebuild_accounts(book_id,source_id,code,name,currency,nature,sat_group,postable,is_bank,opening)
    SELECT k.id,x.id,x.code,x.name,x.currency,x.nature,x.sat_group_code,true,false,0
    FROM public.accounts x CROSS JOIN public.rebuild_books k WHERE x.company_id=co AND k.run_id=r.id;
 original:=public.rebuild_year_book(r.id,a);
 IF public.rebuild_valuation_due(r,b) THEN RAISE EXCEPTION 'Libro sin cartera'; END IF;
 PERFORM pg_temp.valuation_reject(r,a,cmd);
 PERFORM pg_temp.valuation_reject(r,b,cmd);
 sale:=pg_temp.valuation_invoice(r,b,'sale',true,100,18);
 IF NOT public.rebuild_valuation_due(r,b) OR public.rebuild_valuation_issue(r,b) IS NOT NULL THEN
   RAISE EXCEPTION 'No detectó la cuenta por cobrar'; END IF;
 FOREACH bad IN ARRAY ARRAY['null'::jsonb,'{}','[]',cmd||'{"valuation":"2026-12-30"}',cmd||'{"valuation":"2025-12-31"}',
     cmd||'{"rate":19}',cmd||'{"rate":"0"}',cmd||'{"rate":"1e2"}',cmd||'{"rate":"-18"}',
     cmd||'{"rate":"NaN"}',cmd||'{"rate":"19.123456789"}',cmd||'{"lines":[]}'] LOOP
   PERFORM pg_temp.valuation_reject(r,b,bad);
 END LOOP;
 BEGIN
   plan:=public.rebuild_valuation_plan(r,b,cmd||'{"rate":"18"}');
   IF plan->'lines'<>'[]' OR (plan#>>'{valuation,fx}')::numeric<>0 THEN RAISE EXCEPTION 'Ajuste de cero'; END IF;
   PERFORM pg_temp.post_valuation_test(r,b,plan);
   IF public.rebuild_valuation_due(r,b) THEN RAISE EXCEPTION 'No reconoció constancia sin partidas'; END IF;
   c:=public.rebuild_recover(r,b,a);
   IF public.rebuild_valuation_due(r,c) THEN RAISE EXCEPTION 'Constancia perdida en recuperación'; END IF;
   PERFORM pg_temp.valuation_reject(r,c,cmd);
   RAISE SQLSTATE 'Z9998';
 EXCEPTION WHEN SQLSTATE 'Z9998' THEN NULL; END;

 -- Aplicaciones sobre el mismo comprobante. La base se libera al cambio histórico.
 FOREACH kind IN ARRAY ARRAY['credit','payment'] LOOP
   candidate:=CASE WHEN kind='credit' THEN 20 ELSE 30 END;
   plan:=jsonb_build_object('date','2026-12-01','currency','USD','period',12,'rate','18',
     'settlement',jsonb_build_object('kind',kind,'invoice',sale#>>'{source,uuid}','amount',candidate::text,
         'bookAmount',(candidate*18)::text,'before',CASE WHEN kind='credit' THEN '100' ELSE '80' END,
         'after',CASE WHEN kind='credit' THEN '80' ELSE '50' END),
     'lines',jsonb_build_array(jsonb_build_object('account',sale#>>'{lines,1,account}','debit','0',
         'credit',(candidate*18)::text,'nominal',candidate::text),
       jsonb_build_object('account',sale#>>'{lines,0,account}','credit','0','debit',(candidate*18)::text,'nominal',candidate::text)));
   PERFORM pg_temp.post_valuation_test(r,b,plan);
 END LOOP;
 plan:=public.rebuild_valuation_plan(r,b,cmd);
 IF (plan#>>'{valuation,items,0,balance}')::numeric IS DISTINCT FROM 50 OR
    (plan#>>'{valuation,items,0,bookBalance}')::numeric IS DISTINCT FROM 900 OR
    (plan#>>'{valuation,items,0,valued}')::numeric IS DISTINCT FROM 950 OR
    (plan#>>'{valuation,fx}')::numeric IS DISTINCT FROM 50 THEN RAISE EXCEPTION 'Saldo posterior a las aplicaciones'; END IF;
 BEGIN
   PERFORM pg_temp.post_valuation_test(r,b,jsonb_build_object('date','2026-12-31','currency','USD','period',12,'rate','18',
     'settlement',jsonb_build_object('kind','payment','invoice',sale#>>'{source,uuid}',
         'amount','50','bookAmount','900','before','50','after','0'),
     'lines',jsonb_build_array(jsonb_build_object('account',sale#>>'{lines,1,account}',
         'debit','0','credit','900','nominal','50'),
       jsonb_build_object('account',sale#>>'{lines,0,account}','credit','0','debit','900','nominal','50'))));
   IF public.rebuild_valuation_due(r,b) OR public.rebuild_valuation_issue(r,b) IS NOT NULL THEN
     RAISE EXCEPTION 'No se excluyó la factura liquidada al cierre'; END IF;
   PERFORM pg_temp.valuation_reject(r,b,cmd);
   RAISE SQLSTATE 'Z9998';
 EXCEPTION WHEN SQLSTATE 'Z9998' THEN NULL; END;
 purchase:=pg_temp.valuation_invoice(r,b,'purchase',false,50,18);
 plan:=public.rebuild_valuation_plan(r,b,cmd);
 IF (plan#>>'{valuation,fx}')::numeric IS DISTINCT FROM 0 OR jsonb_array_length(plan->'lines')<>4 THEN
   RAISE EXCEPTION 'No se deben compensar el activo y el pasivo'; END IF;
 IF NOT EXISTS(SELECT FROM jsonb_array_elements(plan->'lines') x
    WHERE x->>'account'=purchase#>>'{lines,1,account}' AND (x->>'credit')::numeric=50)
   THEN RAISE EXCEPTION 'El incremento del pasivo debe abonarse'; END IF;
 PERFORM pg_temp.valuation_invoice(r,b,'sale2',true,7.35,20);
 PERFORM pg_temp.valuation_invoice(r,b,'sale3',true,1.01,18);
 plan:=public.rebuild_valuation_plan(r,b,cmd);
 IF NOT (plan @> '{"date":"2026-12-31","period":13,"currency":"MXN","rate":"1","valuation":{"rate":"19"}}')
    OR (plan#>>'{valuation,fx}')::numeric IS DISTINCT FROM -6.34 OR jsonb_array_length(plan->'lines')<>5
    OR EXISTS(SELECT FROM jsonb_array_elements(plan->'lines') l WHERE l ? 'nominal'
       OR jsonb_typeof(l->'debit')<>'string' OR jsonb_typeof(l->'credit')<>'string')
    OR EXISTS(SELECT FROM jsonb_array_elements(plan->'lines') l HAVING sum((l->>'debit')::numeric)<>108.36
       OR sum((l->>'credit')::numeric)<>108.36)
    OR NOT EXISTS(SELECT FROM jsonb_array_elements(plan->'lines') l
       WHERE l->>'account'=sale#>>'{lines,1,account}' AND (l->>'debit')::numeric=51.01)
    OR plan IS DISTINCT FROM public.rebuild_valuation_plan(r,b,cmd)
   THEN RAISE EXCEPTION 'Desglose de ganancias y pérdidas por factura'; END IF;
 altered:=public.rebuild_valuation_plan(r,b,cmd||'{"rate":"17.00500000"}');
 IF NOT EXISTS(SELECT FROM jsonb_array_elements(altered#>'{valuation,items}') l
    WHERE l->>'invoice'=purchase#>>'{source,uuid}' AND (l->>'fx')::numeric=49.75)
    OR NOT EXISTS(SELECT FROM jsonb_array_elements(altered#>'{valuation,items}') l
      WHERE (l->>'balance')::numeric=1.01 AND (l->>'valued')::numeric=17.18 AND (l->>'fx')::numeric=-1)
    THEN RAISE EXCEPTION 'Baja de tipo de cambio'; END IF;

 FOREACH kind IN ARRAY ARRAY['opening','manual','usd','mxn','original','changed'] LOOP
   BEGIN
     IF kind='opening' THEN UPDATE public.rebuild_accounts SET opening=1 WHERE book_id=b AND source_id='client';
     ELSIF kind='manual' THEN PERFORM pg_temp.post_valuation_test(r,b,sale-'source');
     ELSIF kind='original' THEN
       INSERT INTO public.rebuild_journals VALUES(b,'QA-ORIGINAL',12,'{"review_status":"APROBADA"}');
       INSERT INTO public.rebuild_lines(book_id,journal_id,source_id,account_id,debit,credit,original)
         VALUES(b,'QA-ORIGINAL','QA-1',(sale#>>'{lines,1,account}')::uuid,1,0,'{}');
     ELSIF kind='changed' THEN UPDATE public.cfdi_documents SET total=102 WHERE id='sale';
     ELSE UPDATE public.rebuild_posted p SET movements=jsonb_set(movements,
         ARRAY['1',CASE WHEN kind='usd' THEN 'cargo_me' ELSE 'cargo' END],'"999"')
       WHERE p.book=b AND p.movements#>>'{1,account_id}'=sale#>>'{lines,1,account}';
     END IF;
     IF NOT public.rebuild_valuation_due(r,b) OR public.rebuild_valuation_issue(r,b) IS NULL THEN
       RAISE EXCEPTION 'No se exhibió el conflicto %',kind; END IF;
     PERFORM pg_temp.valuation_reject(r,b,cmd);
     RAISE SQLSTATE 'Z9998';
   EXCEPTION WHEN SQLSTATE 'Z9998' THEN NULL; END;
 END LOOP;
 BEGIN
   UPDATE public.rebuild_accounts SET postable=false WHERE book_id=b AND source_id='gain';
   PERFORM pg_temp.valuation_reject(r,b,cmd);
   RAISE SQLSTATE 'Z9998';
 EXCEPTION WHEN SQLSTATE 'Z9998' THEN NULL; END;
 PERFORM pg_temp.post_valuation_test(r,b,plan);
 IF public.rebuild_valuation_due(r,b) THEN RAISE EXCEPTION 'La aprobación no liberó el cierre'; END IF;
 PERFORM pg_temp.valuation_reject(r,b,cmd);
 BEGIN
   PERFORM pg_temp.post_valuation_test(r,b,plan);
   RAISE EXCEPTION 'Doble aprobación';
 EXCEPTION WHEN unique_violation THEN
   IF position('rebuild_valuation_once' IN SQLERRM)=0 THEN RAISE; END IF;
 END;
 c:=public.rebuild_recover(r,b,a);
 IF public.rebuild_valuation_due(r,c) OR public.rebuild_valuation_issue(r,c) IS NOT NULL THEN
    RAISE EXCEPTION 'Ajuste perdido al recuperar'; END IF;
 PERFORM pg_temp.valuation_reject(r,c,cmd);
 UPDATE public.rebuild_posted p SET movements=jsonb_set(movements,'{0,cargo}','"5"')
   FROM public.rebuild_post_events e WHERE p.packet=e.packet AND p.book=c AND e.step='approve' AND e.detail ? 'valuation';
 IF NOT public.rebuild_valuation_due(r,c) OR public.rebuild_valuation_due(r,b)
   OR original IS DISTINCT FROM public.rebuild_year_book(r.id,a)
   OR EXISTS(SELECT FROM public.polizas WHERE company_id=co)
   OR EXISTS(SELECT FROM public.cfdi_documents WHERE company_id=co AND poliza_id IS NOT NULL)
   THEN RAISE EXCEPTION 'Mezcla de libros o datos operativos'; END IF;
 RAISE NOTICE 'QA-VALUACION: cartera USD, aplicaciones, saldos, redondeo, aprobación, constancia y recuperación';
END $test$;
ROLLBACK;
