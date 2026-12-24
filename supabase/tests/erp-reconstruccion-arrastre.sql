BEGIN;
-- Datos sintéticos de una venta parcialmente cobrada, otra ya liquidada y una compra.
CREATE FUNCTION pg_temp.carry_entry(r public.rebuild_runs,b uuid,plan jsonb) RETURNS void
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

CREATE FUNCTION pg_temp.carry_invoice(r public.rebuild_runs,b uuid,doc text,sale boolean,amt numeric,rate numeric)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE plan jsonb; choice jsonb;
BEGIN
 INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,folio,emisor_rfc,emisor_nombre,
    receptor_rfc,receptor_nombre,concepto_principal,moneda,tipo_cambio,subtotal,total,iva_trasladado,iva_retenido,
    metodo_pago,status_sat,xml_raw)
 VALUES(doc,r.company_id,gen_random_uuid(),'2026-11-01 18:00Z','I',CASE WHEN sale THEN 'EMITIDO' ELSE 'RECIBIDO' END,
   doc,CASE WHEN sale THEN 'AAA010101AAA' ELSE 'BBB010101BBB' END,'Prueba emisor',
   CASE WHEN sale THEN 'BBB010101BBB' ELSE 'AAA010101AAA' END,'Prueba receptor',
   'Operación ficticia',CASE WHEN rate=1 THEN 'MXN' ELSE 'USD' END,rate,amt,amt,0,0,'PPD','VIGENTE','<Prueba/>');
 SELECT jsonb_build_object('id',doc,'operation',op.id,'counter',party.id) INTO STRICT choice
   FROM public.rebuild_accounts op CROSS JOIN public.rebuild_accounts party
   WHERE op.book_id=b AND op.source_id=CASE WHEN sale THEN 'sales' ELSE 'cost' END AND party.book_id=b
     AND party.source_id=CASE WHEN sale THEN 'client' ELSE 'vendor' END;
 plan:=public.rebuild_doc_plan(r,b,choice);
 PERFORM pg_temp.carry_entry(r,b,plan);
 RETURN plan;
END $$;


CREATE FUNCTION pg_temp.carry_payment(co text,b uuid,support uuid,dt text,parts jsonb,action text DEFAULT 'approve')
RETURNS void LANGUAGE plpgsql AS $$
DECLARE p uuid:=gen_random_uuid(); v int; d jsonb;
BEGIN
 SELECT coalesce(max(revision),0)+1 INTO v FROM public.rebuild_next_events WHERE company_id=co AND fiscal_year=2027;
 d:=jsonb_build_object('date',dt,'payment',jsonb_build_object('items',parts));
 INSERT INTO public.rebuild_next_events(company_id,fiscal_year,book,revision,request,packet,actor,kind,step,reason,
   evidence,support,digest,payload,detail,movements,receipt)
 VALUES(co,2027,b,v,p,p,gen_random_uuid(),'entry','prepare','Solicitud de prueba',support,'lab','lab','{}',d,'[]','{}'),
   (co,2027,b,v+1,gen_random_uuid(),p,gen_random_uuid(),'entry',action,'Decisión de prueba',support,'lab','lab','{}',d,'[]','{}');
END $$;

CREATE FUNCTION pg_temp.carry_flow(use_c boolean) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
 co text:='qa-carry'; actor uuid:=gen_random_uuid(); support uuid; closing uuid:=gen_random_uuid();
 a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); dest uuid; next_id uuid;
 bank uuid:=gen_random_uuid(); src jsonb; bank_data jsonb; r public.rebuild_runs;
 plan jsonb; doc jsonb; sale text; purchase text; flow int; amt numeric; start_amount numeric;
 basis jsonb; next_book jsonb; portfolio jsonb; links jsonb; x jsonb; item jsonb; after_pay jsonb; prior jsonb;
 part jsonb; p2 jsonb; q jsonb; bad jsonb; role_name text;
BEGIN
 FOREACH role_name IN ARRAY ARRAY['anon','authenticated','authenticator','service_role'] LOOP
   IF has_table_privilege(role_name,'public.rebuild_carry_items','SELECT,INSERT,UPDATE,DELETE')
     OR EXISTS(SELECT FROM pg_proc p WHERE p.pronamespace='public'::regnamespace
        AND (p.proname LIKE 'rebuild_next_%' OR p.proname LIKE 'rebuild_carry_%' OR p.proname='rebuild_capture_carry')
        AND has_function_privilege(role_name,p.oid,'EXECUTE'))
     THEN RAISE EXCEPTION 'Acceso al desglose sin controlador'; END IF;
 END LOOP;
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
   'data','{"kind":"support","rfc":"AAA010101AAA","name":"Apertura.pdf","folio":"V-2026","reason":"Tipo de cambio ficticio",
     "replaces":"","reference":"","paidOn":"","update":0,"surcharge":0,"concepts":[]}'::jsonb));
 INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,currency) VALUES
   ('sales',co,'401-01-001','Ingresos','INGRESOS','ACREEDORA',3,true,'401.01','MXN'),
   ('cost',co,'601-01-001','Gasto','GASTOS','DEUDORA',3,true,'601.01','MXN'),
   ('client',co,'105-01-001','Cliente','ACTIVO','DEUDORA',3,true,'105.01','USD'),
   ('vendor',co,'201-01-001','Proveedor','PASIVO','ACREEDORA',3,true,'201.01','MXN'),
   ('gain',co,'702-01-001','Utilidad cambiaria','INGRESOS','ACREEDORA',3,true,'702.01','MXN'),
   ('loss',co,'701-01-001','Pérdida cambiaria','GASTOS','DEUDORA',3,true,'701.01','MXN'),
   ('equity',co,'305-01-001','Resultado positivo','CAPITAL','ACREEDORA',3,true,'305.01','MXN'),
   ('bank',co,'102-01-009','Banco original','ACTIVO','DEUDORA',3,true,'102.01','MXN');

 SELECT id INTO STRICT support FROM public.fiscal_evidence WHERE company_id=co;
 bank_data:=jsonb_build_object('bankId',bank,'bank','BASE','last4','1122','currency','MXN');
 INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,'bank:'||bank,'bank');
 src:=public.rebuild_source(co,2026)||jsonb_build_object('bankSources',jsonb_build_object('accounts',jsonb_build_array(bank_data)));
 INSERT INTO public.rebuild_runs(company_id,fiscal_year,captured_by,source_digest,source_catalog)
    VALUES(co,2026,actor,encode(sha256(convert_to(src::text,'UTF8')),'hex'),src-ARRAY['journals','lines']) RETURNING * INTO r;
 INSERT INTO public.rebuild_books(id,run_id,kind) VALUES(a,r.id,'snapshot'),(b,r.id,'draft');
 INSERT INTO public.rebuild_accounts(book_id,source_id,code,name,currency,nature,sat_group,postable,is_bank,opening)
    SELECT k.id,acc.id,acc.code,acc.name,acc.currency,acc.nature,acc.sat_group_code,true,acc.id='bank',0
    FROM public.accounts acc CROSS JOIN public.rebuild_books k
    WHERE acc.company_id=co AND k.run_id=r.id AND (acc.id<>'bank' OR k.id=a);
 INSERT INTO public.rebuild_accounts(book_id,code,name,currency,nature,sat_group,postable,is_bank,opening,bank_id,bank_source,valid_from)
    VALUES(b,'102-01-001','Banco B','MXN','DEUDORA','102.01',true,true,0,bank,bank_data,'2026-01-01');
 FOR flow IN 1..2 LOOP
   amt:=CASE WHEN flow=1 THEN 25 ELSE 35 END;
   start_amount:=CASE WHEN flow=1 THEN 100 ELSE 35 END;
   doc:=pg_temp.carry_invoice(r,b,'sale-'||flow,true,start_amount,18);
   IF flow=1 THEN sale:=doc#>>'{source,uuid}'; END IF;
   plan:=jsonb_build_object('date','2026-12-05','period',12,'currency','USD','rate','18',
     'settlement',jsonb_build_object('kind','payment','invoice',doc#>>'{source,uuid}','amount',amt::text,
         'bookAmount',(amt*18)::text,'before',start_amount::text,'after',(start_amount-amt)::text),
     'lines',jsonb_build_array(jsonb_build_object('account',doc#>>'{lines,1,account}','debit','0',
          'credit',(amt*18)::text,'nominal',amt::text),jsonb_build_object('account',doc#>>'{lines,0,account}',
          'credit','0','debit',(amt*18)::text,'nominal',amt::text)));
   PERFORM pg_temp.carry_entry(r,b,plan);
 END LOOP;
 purchase:=pg_temp.carry_invoice(r,b,'purchase',false,50,1)#>>'{source,uuid}';
 PERFORM pg_temp.carry_entry(r,b,public.rebuild_valuation_plan(r,b,'{"valuation":"2026-12-31","rate":"19"}'));
 dest:=CASE WHEN use_c THEN public.rebuild_recover(r,b,a) ELSE b END;
 INSERT INTO public.rebuild_years(run_id,owner_id,enabled,generation,active_book) VALUES(r.id,actor,true,1,dest);
 plan:=public.rebuild_close_rows(public.rebuild_live(public.rebuild_year_book(r.id,dest),r.id));
 PERFORM pg_temp.carry_entry(r,dest,plan||'{"period":13,"date":"2026-12-31"}');
 INSERT INTO public.rebuild_post_events(run_id,revision,generation,book,actor,request,packet,step,kind,
    reason,evidence,digest,payload,detail,receipt)
 VALUES(r.id,100,1,dest,actor,closing,closing,'prepare','close','Solicitud de cierre',support,'lab','{}',plan,'{}');
 prior:=public.rebuild_live(public.rebuild_year_book(r.id,dest),r.id)||'{"generation":1}';
 basis:=public.rebuild_carry_data(prior);
 BEGIN
   INSERT INTO public.rebuild_carry(company_id,fiscal_year,run_id,packet,ledger)
    VALUES(co,2027,r.id,closing,basis-'_sourceBook');
   RAISE EXCEPTION 'Apertura nueva sin vínculo al libro de origen';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
   INSERT INTO public.rebuild_carry(company_id,fiscal_year,run_id,packet,ledger)
    VALUES(co,2027,r.id,closing,jsonb_set(basis,'{accounts,0,_previous}',basis#>'{accounts,1,_previous}'));
   RAISE EXCEPTION 'Doble correspondencia';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 INSERT INTO public.rebuild_carry(company_id,fiscal_year,run_id,packet,ledger) VALUES(co,2027,r.id,closing,basis)
    RETURNING ledger INTO next_book;
 next_id:=(next_book->>'book')::uuid;
 IF next_book ? '_sourceBook' OR EXISTS(SELECT FROM jsonb_array_elements(next_book->'accounts') l WHERE l ? '_previous')
    OR public.rebuild_carry_data(next_book) ? '_sourceBook' OR public.rebuild_next_portfolio(co,2028)<>'[]'
    OR public.rebuild_next_portfolio('otra',2027)<>'[]' OR public.rebuild_next_original('otra',2027,sale) IS NOT NULL
    THEN RAISE EXCEPTION 'Se expuso el mapa o se mezclaron ejercicios'; END IF;
 links:=public.rebuild_next_accounts(co,2027);
 IF jsonb_array_length(links)<>jsonb_array_length(next_book->'accounts')
    OR NOT EXISTS(SELECT FROM jsonb_array_elements(links) m JOIN public.rebuild_accounts acc
        ON acc.id::text=m->>'previous' AND acc.book_id=dest AND acc.is_bank
        WHERE m->>'bankId'=bank::text AND m->'bankSource'=bank_data AND m->>'source'='bank')
    OR EXISTS(SELECT FROM jsonb_array_elements(links) m WHERE m->>'previous'=m->>'account')
    THEN RAISE EXCEPTION 'Se perdió la pertenencia del banco o de un auxiliar'; END IF;
 portfolio:=public.rebuild_next_portfolio(co,2027);
 IF jsonb_array_length(portfolio)<>2 OR public.rebuild_next_portfolio_issue(co,2027) IS NOT NULL THEN
   RAISE EXCEPTION 'No se conservaron las dos facturas pendientes. %',public.rebuild_next_portfolio_issue(co,2027); END IF;
 SELECT j INTO STRICT item FROM jsonb_array_elements(portfolio) j WHERE j->>'invoice'=sale;
 x:=public.rebuild_next_original(co,2027,lower(sale));
 IF (item->>'opening')::numeric IS DISTINCT FROM 75 OR (item->>'openingMxn')::numeric IS DISTINCT FROM 1425
    OR (item->>'balance')::numeric IS DISTINCT FROM 75 OR (item->>'bookBalance')::numeric IS DISTINCT FROM 1425
    OR (item->>'rate')::numeric IS DISTINCT FROM 18 OR (item->>'closingRate')::numeric IS DISTINCT FROM 19
    OR (item->>'original')::numeric IS DISTINCT FROM 100 OR item->>'sourceBook' IS DISTINCT FROM dest::text
    OR item->>'sourceSupport' IS DISTINCT FROM support::text OR item->>'sourcePacket' IS DISTINCT FROM x->>'packet'
    OR item->>'sourceHash' IS DISTINCT FROM x#>>'{detail,source,hash}'
    OR item->>'account' IS DISTINCT FROM x#>>'{detail,lines,1,account}' OR (x->>'bookBalance')::numeric IS DISTINCT FROM 1350
    OR (item->>'partial')::int IS DISTINCT FROM 1 OR item->>'lastDate' IS DISTINCT FROM '2026-12-05'
    OR EXISTS(SELECT FROM jsonb_array_elements(x#>'{detail,lines}') l
       WHERE NOT EXISTS(SELECT FROM jsonb_array_elements(next_book->'accounts') acc WHERE acc->>'id'=l->>'account'))
    THEN RAISE EXCEPTION 'Saldo o correspondencia de la factura USD'; END IF;
 part:=jsonb_build_object('invoice',sale,'amount','25','bookAmount','475','before','75','after','50','partial',2);
 p2:=jsonb_build_object('invoice',sale,'amount','50','bookAmount','950','before','50','after','0','partial',3);
 q:=jsonb_build_object('invoice',purchase,'amount','50','bookAmount','50','before','50','after','0','partial',1);
 PERFORM pg_temp.carry_payment(co,next_id,support,'2027-01-10',jsonb_build_array(part),'reject');
 PERFORM pg_temp.carry_payment(co,gen_random_uuid(),support,'2027-01-10',jsonb_build_array(part));
 IF public.rebuild_next_portfolio(co,2027)<>portfolio THEN RAISE EXCEPTION 'Se descontó un rechazo o un pago de otro libro'; END IF;
 PERFORM pg_temp.carry_payment(co,next_id,support,'2027-01-10',jsonb_build_array(part,q));
 after_pay:=public.rebuild_next_portfolio(co,2027);
 IF NOT EXISTS(SELECT FROM jsonb_array_elements(after_pay) j WHERE j->>'invoice'=sale
      AND (j->>'balance')::numeric=50 AND (j->>'bookBalance')::numeric=950 AND j->>'lastDate'='2027-01-10'
      AND (j->>'partial')::int=2 AND (j->>'openingMxn')::numeric=1425)
    OR NOT EXISTS(SELECT FROM jsonb_array_elements(after_pay) j WHERE j->>'invoice'=purchase AND (j->>'balance')::numeric=0
      AND (j->>'bookBalance')::numeric=0 AND j->>'currency'='MXN' AND j->>'closingRate'='1')
    THEN RAISE EXCEPTION 'Se perdió el saldo de apertura o su liquidación. %',public.rebuild_next_portfolio_issue(co,2027); END IF;
 FOREACH bad IN ARRAY ARRAY[part,p2||'{"partial":4}',p2||'{"bookAmount":"900"}',p2||'{"amount":"55"}',
    p2||'{"invoice":"OTRA"}',p2||'{"before":"40"}',p2||'{"after":"10"}',p2-'amount'] LOOP
   BEGIN
     PERFORM pg_temp.carry_payment(co,next_id,support,'2027-01-11',jsonb_build_array(bad));
     IF public.rebuild_next_portfolio_issue(co,2027) IS NULL THEN RAISE EXCEPTION 'Parcialidad ajena o duplicada'; END IF;
     RAISE SQLSTATE 'Z9998';
   EXCEPTION WHEN SQLSTATE 'Z9998' THEN NULL; END;
 END LOOP;
 BEGIN
   PERFORM pg_temp.carry_payment(co,next_id,support,'2027-01-09',jsonb_build_array(p2));
   IF public.rebuild_next_portfolio_issue(co,2027) IS NULL THEN RAISE EXCEPTION 'Pago retroactivo'; END IF;
   RAISE SQLSTATE 'Z9998';
 EXCEPTION WHEN SQLSTATE 'Z9998' THEN NULL; END;
 PERFORM pg_temp.carry_payment(co,next_id,support,'2027-01-11',jsonb_build_array(p2));
 after_pay:=public.rebuild_next_portfolio(co,2027);
 IF jsonb_array_length(after_pay)<>2 OR EXISTS(SELECT FROM jsonb_array_elements(after_pay) j
     WHERE (j->>'balance')::numeric<>0 OR (j->>'bookBalance')::numeric<>0)
    OR public.rebuild_next_original(co,2027,sale) IS DISTINCT FROM x
    OR (SELECT ledger FROM public.rebuild_carry WHERE run_id=r.id) IS DISTINCT FROM next_book
    THEN RAISE EXCEPTION 'Quedó saldo o se modificó la apertura'; END IF;
 BEGIN
   UPDATE public.rebuild_carry_items SET invoices='[]' WHERE run_id=r.id;
   RAISE EXCEPTION 'La cartera se pudo editar';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
 BEGIN
   PERFORM public.fiscal_dossier(co,202612,jsonb_build_object('action','upload',
    'pdf',encode(convert_to(E'%PDF-1.4\nSustituto sintético\n%%EOF','UTF8'),'base64'),
    'data',jsonb_build_object('kind','support','rfc','AAA010101AAA','name','Nuevo.pdf','folio','A-2',
      'reason','Sustitución de soporte','replaces',support,'reference','','paidOn','','update',0,'surcharge',0,'concepts','[]'::jsonb)));
   IF public.rebuild_next_portfolio_issue(co,2027) IS NULL OR public.rebuild_next_original(co,2027,sale) IS NOT NULL
     THEN RAISE EXCEPTION 'Soporte sin vigencia'; END IF;
   RAISE SQLSTATE 'Z9998';
 EXCEPTION WHEN SQLSTATE 'Z9998' THEN NULL; END;
 RAISE NOTICE 'QA-ARRASTRE: recuperación %, cartera 75 USD y 50 MXN, saldo final cero',use_c;
END $$;
DO $$
BEGIN
 BEGIN
   PERFORM pg_temp.carry_flow(false);
   RAISE SQLSTATE 'Z9998';
 EXCEPTION WHEN SQLSTATE 'Z9998' THEN NULL; END;
 PERFORM pg_temp.carry_flow(true);
END $$;
ROLLBACK;
