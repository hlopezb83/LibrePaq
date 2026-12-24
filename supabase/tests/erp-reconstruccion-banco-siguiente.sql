-- Banco de la apertura, sin empresa, documentos ni asientos reales.
BEGIN;
-- La preparación y firma en pantalla usan exercise_next. Aquí se fija el acuse
-- aprobado para ensayar qué ocurre al recibir una lectura posterior.
CREATE FUNCTION pg_temp.stamp_bank(co text,bk uuid,v jsonb,doc uuid,other uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
 request_id uuid:=gen_random_uuid(); rev int; detail jsonb; pieces jsonb; movement jsonb;
 fx numeric:=CASE WHEN v->>'currency'='USD' THEN 18 ELSE 1 END;
 amount numeric:=(v->>'amount')::numeric;
BEGIN
 SELECT coalesce(max(revision),0)+1 INTO rev FROM public.rebuild_next_events WHERE company_id=co AND fiscal_year=2027;
 detail:=jsonb_build_object('date',v->'date','period',1,'payment',jsonb_build_object('bank',v));
 movement:=jsonb_build_object('account_id',v->'account','cargo',greatest(0,amount*fx)::text,
    'abono',greatest(0,-amount*fx)::text,'polizas',jsonb_build_object('company_id',co,'ejercicio',2027,'periodo',1));
 IF fx<>1 THEN
   movement:=movement||jsonb_build_object('moneda','USD','tipo_cambio',fx::text,'cargo_me',greatest(0,amount)::text,
      'abono_me',greatest(0,-amount)::text);
 END IF;
 pieces:=jsonb_build_array(movement,jsonb_build_object('account_id',other,'cargo',greatest(0,-amount*fx)::text,
    'abono',greatest(0,amount*fx)::text,'polizas',movement->'polizas'));
 INSERT INTO public.rebuild_next_events(company_id,fiscal_year,book,revision,request,packet,actor,kind,
    step,reason,evidence,support,digest,payload,detail,movements,receipt)
 VALUES(co,2027,bk,rev,request_id,request_id,gen_random_uuid(),'entry','prepare','Propuesta simulada',doc,
      'soporte','huella','{}',detail,'[]','{}'),
    (co,2027,bk,rev+1,gen_random_uuid(),request_id,gen_random_uuid(),'entry','approve','Aprobación simulada',doc,
      'soporte','huella','{}',detail,pieces,'{}');
END $$;

-- Las referencias a una aplicación de tesorería conservan la identidad de línea
-- aunque el pago se haya registrado en una fecha diferente de la del estado.
CREATE FUNCTION pg_temp.bank_refs(co text,owner_id uuid,v jsonb,posted boolean) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
 before_rows jsonb:=public.rebuild_next_bank_lines(co,2027);
 target text:=upper(v->>'line');
 unrelated jsonb:=jsonb_build_object('line',gen_random_uuid(),'date',v->'date','currency',v->'currency',
   'amount',5,'allocation',gen_random_uuid());
 relay jsonb:=jsonb_build_object('bankId',v->'bankId','date','2027-01-13','bankEvidence',
   jsonb_build_array(unrelated,unrelated||jsonb_build_object('line',target,'allocation',gen_random_uuid())));
 sample record; actual jsonb;
BEGIN
 BEGIN
   INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
     VALUES(co||'-otra',owner_id::text,co,'Otra empresa','BBB010101BBB','601','64000');
   INSERT INTO public.lc_proposals(id,company_id,kind,source,version,digest,data,status)
     VALUES(gen_random_uuid(),co||'-otra','payment',gen_random_uuid()::text,1,'ensayo',relay,'pending'),
           (gen_random_uuid(),co,'payment',gen_random_uuid()::text,1,'ensayo',relay-'bankEvidence','pending'),
           (gen_random_uuid(),co,'receipt',gen_random_uuid()::text,1,'ensayo',relay||'{"bankEvidence":null}','pending'),
           (gen_random_uuid(),co,'payment',gen_random_uuid()::text,1,'ensayo',
              jsonb_set(relay,'{bankEvidence}',jsonb_build_array(unrelated)),'pending');
   IF public.rebuild_next_bank_changed(co,2027) OR public.rebuild_next_bank_lines(co,2027) IS DISTINCT FROM before_rows
     THEN RAISE EXCEPTION 'Se bloqueó por otra empresa, otra fecha u otra línea'; END IF;
   RAISE SQLSTATE 'Z9997';
 EXCEPTION WHEN SQLSTATE 'Z9997' THEN NULL; END;
 FOR sample IN SELECT * FROM (VALUES
    ('payment',relay,1),
    ('receipt',relay-'bankId',1),
    ('payment',jsonb_build_object('support','BANK:'||target),1),
    ('payment',jsonb_build_object('bankLineId',target),1),
    ('payment',jsonb_build_object('statementId',v->'statement'),3),
    ('payment',jsonb_build_object('bankId',v->'bankId','date',v->'date'),3),
    ('payment',jsonb_build_object('targetBankId',v->'bankId'),3),
    ('payment',jsonb_build_object('statementId',upper(v->>'statement')),3),
    ('payment',jsonb_build_object('bankId',upper(v->>'bankId'),'date',v->'date'),3),
    ('payment',jsonb_build_object('targetBankId',upper(v->>'bankId')),3)
 ) q(kind,data,blocked) LOOP
   BEGIN
     INSERT INTO public.lc_proposals(id,company_id,kind,source,version,digest,data,status)
       VALUES(gen_random_uuid(),co,sample.kind,gen_random_uuid()::text,1,'ensayo',sample.data,'pending');
     actual:=public.rebuild_next_bank_lines(co,2027);
     IF public.rebuild_next_bank_changed(co,2027) IS DISTINCT FROM posted
       OR jsonb_array_length(actual) IS DISTINCT FROM (CASE WHEN posted THEN 0 ELSE 3-sample.blocked END)
       OR EXISTS(SELECT FROM jsonb_array_elements(actual) x WHERE x->'line'=v->'line')
       THEN RAISE EXCEPTION 'No se preservó la exclusión bancaria de % en %',sample.kind,
         CASE WHEN posted THEN 'aprobación' ELSE 'selección' END; END IF;
     RAISE SQLSTATE 'Z9997';
   EXCEPTION WHEN SQLSTATE 'Z9997' THEN NULL; END;
 END LOOP;
END $$;

CREATE FUNCTION pg_temp.bank_flow(cur text,recovery boolean) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
 co text:='ensayo-banco-siguiente'; actor uuid:=gen_random_uuid(); reviewer uuid:=gen_random_uuid();
 org uuid:=gen_random_uuid(); bank uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid();
 token text:=repeat('a',64); proof text:='sha256:'||repeat('1',64);
 a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); active uuid;
 bank_data jsonb:=jsonb_build_object('bankId',bank,'currency',cur,'bank','BASE','last4','0132');
 statement jsonb:=jsonb_build_object('org',org,'bankId',bank,'id',sid,'version',1,'status','received',
    'currency',cur,'from','2027-01-01','to','2027-01-31','support',proof);
 docs jsonb; complete jsonb; rows_data jsonb; path text; src jsonb; r public.rebuild_runs;
 pk uuid:=gen_random_uuid(); voucher uuid; opened jsonb; new_book uuid; new_bank uuid; old_bank uuid; other uuid;
 batch jsonb; selected jsonb; candidates jsonb; ack jsonb; previous text; december text;
BEGIN
 IF EXISTS(SELECT FROM pg_proc p CROSS JOIN unnest(ARRAY['anon','authenticated','service_role']) who
   WHERE p.pronamespace='public'::regnamespace AND (p.proname LIKE 'rebuild_next_bank_%' OR p.proname IN ('rebuild_next_document_only','rebuild_next_close_reasons','rebuild_next_open_docs','rebuild_next_verified_statements','rebuild_next_fee_dates','rebuild_fee_bank_check'))
   AND has_function_privilege(who,p.oid,'EXECUTE')) THEN RAISE EXCEPTION 'Acceso directo a helper'; END IF;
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
 IF cur='USD' THEN
   DECLARE s jsonb;
   BEGIN
       s:=statement||jsonb_build_object('id',gen_random_uuid(),'support','sha256:'||repeat('b',64),
          'from','2026-12-01','to','2026-12-31');
       SET LOCAL ROLE service_role;
       december:=public.erp27_receive_bank(token,s,true)->>'objectName';
       RESET ROLE;
       INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('librecarga-bank',december,'{"mimetype":"application/pdf","size":500}');
       SET LOCAL ROLE service_role;
       PERFORM public.erp27_receive_bank(token,s,false);
       PERFORM public.erp27_receive_bank(token,s||'{"version":2,"status":"verified","lines":[],"opening":0,"closing":0}'::jsonb,false);
       RESET ROLE;
   END;
 END IF;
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
 SELECT (x->>'account')::uuid INTO STRICT other FROM jsonb_array_elements(public.rebuild_next_accounts(co,2027)) x
    WHERE x->>'source'='vendor';
 IF new_bank=old_bank THEN RAISE EXCEPTION 'Identidad bancaria reutilizada'; END IF;
 BEGIN
   PERFORM public.rebuild_next_entry(2027,public.rebuild_next_catalog(opened),jsonb_build_object('date','2027-01-14',
      'period',1,'lines',jsonb_build_array(jsonb_build_object('account',new_bank,'side','debit','nominal','1',
      'rate',CASE WHEN cur='USD' THEN '18' ELSE '1' END),
      jsonb_build_object('account',other,'side','credit','nominal',CASE WHEN cur='USD' THEN '18' ELSE '1' END,'rate','1'))));
   RAISE EXCEPTION 'Asiento bancario manual';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
   INSERT INTO public.bank_statement_lines(id,company_id,account_id,fecha,ejercicio,periodo,descripcion)
     VALUES('manual',co,'bank','2027-01-03',2027,1,'No debe escribirse');
   RAISE EXCEPTION 'Escritura heredada';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
 -- Un mes sin cargos también requiere estado continuo, saldos y respaldo.
 DECLARE s jsonb; m int; stamp text; issue text;
   BEGIN
     IF cur='USD' THEN
       -- El operador sólo tiene 2027. El banco de diciembre es verificable
       -- sin concederle consulta al expediente o a los candidatos de 2026.
       INSERT INTO public.rebuild_openings(book_id,account_id,proposal,opening_date,currency,nominal,bank_balance,mxn,
          rate,transit,evidence,proposed_by,status,decided_by,decided_at,decision_evidence)
       SELECT b,x.id,gen_random_uuid(),'2026-01-01','USD',0,0,0,19,'[]',proof,actor,'approved',reviewer,clock_timestamp(),proof
          FROM public.rebuild_accounts x WHERE x.book_id=b AND x.bank_id=bank;
       IF EXISTS(SELECT FROM public.rebuild_bridge_candidates(b))
         OR EXISTS(SELECT FROM public.rebuild_next_bank_prior(b,gen_random_uuid()))
         OR NOT EXISTS(SELECT FROM public.rebuild_next_bank_prior(b,new_book) p WHERE p.bank_id=bank AND p.closing=0)
         THEN RAISE EXCEPTION 'Acceso cruzado o pérdida de continuidad en el primer arrastre USD'; END IF;
       BEGIN
         DELETE FROM public.rebuild_access WHERE company_id=co AND fiscal_year=2027;
         IF EXISTS(SELECT FROM public.rebuild_next_bank_prior(b,new_book)) THEN RAISE EXCEPTION 'Nominal sin permiso'; END IF;
         RAISE SQLSTATE 'Z1228';
       EXCEPTION WHEN SQLSTATE 'Z1228' THEN NULL; END;
     END IF;
     FOR m IN 1..12 LOOP
       s:=statement||jsonb_build_object('id',gen_random_uuid(),'support','sha256:'||lpad(to_hex(m),64,'0'),
          'from',make_date(2027,m,1),'to',(make_date(2027,m,1)+interval '1 month - 1 day')::date);
       SET LOCAL ROLE service_role;
       stamp:=public.erp27_receive_bank(token,s,true)->>'objectName';
       RESET ROLE;
       INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('librecarga-bank',stamp,'{"mimetype":"application/pdf","size":500}');
       SET LOCAL ROLE service_role;
       PERFORM public.erp27_receive_bank(token,s,false);
       RESET ROLE;
       IF m=12 AND public.rebuild_next_bank_close(co,2027,opened,public.rebuild_next_bank_state(co,2027)) IS NULL
         THEN RAISE EXCEPTION 'Se admitió un PDF de diciembre sin verificar'; END IF;
       SET LOCAL ROLE service_role;
       PERFORM public.erp27_receive_bank(token,s||'{"version":2,"status":"verified","lines":[],"opening":0,"closing":0}'::jsonb,false);
       RESET ROLE;
       IF m=11 AND public.rebuild_next_bank_close(co,2027,opened,public.rebuild_next_bank_state(co,2027)) IS NULL
         THEN RAISE EXCEPTION 'Faltó diciembre y se admitió el cierre'; END IF;
     END LOOP;
     issue:=public.rebuild_next_bank_close(co,2027,opened,public.rebuild_next_bank_state(co,2027));
     IF issue IS NOT NULL THEN RAISE EXCEPTION 'No reconoció los doce meses sin movimientos %',issue; END IF;
     IF public.rebuild_next_bank_close(co,2027,jsonb_set(opened,'{movements}',jsonb_build_array(
         jsonb_build_object('account_id',new_bank,'cargo','0.01','abono','0','cargo_me','0.01','abono_me','0'))),public.rebuild_next_bank_state(co,2027)) IS NULL
       THEN RAISE EXCEPTION 'Saldo final distinto en un centavo'; END IF;
     UPDATE storage.objects SET metadata='{"mimetype":"text/plain","size":500}'
       WHERE bucket_id='librecarga-bank' AND name=coalesce(december,stamp);
     IF public.rebuild_next_bank_close(co,2027,opened,public.rebuild_next_bank_state(co,2027)) IS NULL
       THEN RAISE EXCEPTION 'Se permitió cerrar con respaldo inválido'; END IF;
     RAISE EXCEPTION USING ERRCODE='Z1227';
   EXCEPTION WHEN SQLSTATE 'Z1227' THEN NULL; END;
 -- Carga documental por el receptor real. Los importes repetidos son líneas distintas.
 SELECT jsonb_agg(jsonb_build_object('id',gen_random_uuid(),'date','2027-01-14','amount',amount,
     'reference','REFERENCIA','description','Ensayo','page',1) ORDER BY n)
 INTO rows_data FROM (VALUES(1,-15),(2,-15),(3,40)) t(n,amount);
 complete:=statement||jsonb_build_object('version',2,'status','verified','lines',rows_data,'opening',0,'closing',10);
 SET LOCAL ROLE service_role;
 path:=public.erp27_receive_bank(token,statement,true)->>'objectName';
 RESET ROLE;
 INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('librecarga-bank',path,'{"mimetype":"application/pdf","size":500}');
 SET LOCAL ROLE service_role;
 PERFORM public.erp27_receive_bank(token,statement,false);
 RESET ROLE;
 IF public.rebuild_next_bank_lines(co,2027)<>'[]' THEN RAISE EXCEPTION 'Lectura sin verificar'; END IF;
 SET LOCAL ROLE service_role;
 ack:=public.erp27_receive_bank(token,complete,false);
 IF public.erp27_receive_bank(token,complete,false) IS DISTINCT FROM ack THEN RAISE EXCEPTION 'Acuse duplicado'; END IF;
 RESET ROLE;
 IF EXISTS(SELECT FROM public.bank_statement_lines WHERE company_id=co)
   OR EXISTS(SELECT FROM public.erp27_bank_origin WHERE company_id=co) THEN RAISE EXCEPTION 'Duplicación en banco heredado'; END IF;
 IF public.rebuild_next_bank_lines('otra',2027)<>'[]' OR public.rebuild_next_bank_lines(co,2026)<>'[]'
   OR public.rebuild_next_bank_lines(co,2028)<>'[]' THEN RAISE EXCEPTION 'Ejercicio o empresa ajena'; END IF;
 candidates:=public.rebuild_next_bank_lines(co,2027);
 IF jsonb_array_length(candidates) IS DISTINCT FROM 3 OR (SELECT count(*) FROM jsonb_array_elements(candidates) i
   WHERE i->>'amount'='-15.00')<>2 OR EXISTS(SELECT FROM jsonb_array_elements(candidates) x WHERE
      x->>'date'<>'2027-01-14' OR x->>'account' IS DISTINCT FROM new_bank::text OR x->>'previous' IS DISTINCT FROM old_bank::text
      OR x->>'currency' IS DISTINCT FROM cur OR x->>'statement' IS DISTINCT FROM sid::text OR x->>'support' IS DISTINCT FROM proof
      OR x->>'label' NOT LIKE '%0132%REFERENCIA%' OR x->'version' IS DISTINCT FROM '2'::jsonb
      OR x->>'hash' !~ '^[0-9a-f]{64}$') THEN RAISE EXCEPTION 'Candidatas no verificadas: %',candidates; END IF;
 SELECT x INTO STRICT selected FROM jsonb_array_elements(candidates) x WHERE x->'line'=rows_data#>'{0,id}';
 PERFORM pg_temp.bank_refs(co,actor,selected,false);
 BEGIN
   PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reviewer,'role','authenticated')::text,true);
   IF public.rebuild_next_bank_lines(co,2027)<>'[]' THEN RAISE EXCEPTION 'Actor sin acceso anual'; END IF;
   RAISE SQLSTATE 'Z9997';
 EXCEPTION WHEN SQLSTATE 'Z9997' THEN NULL; END;
 BEGIN
   PERFORM public.erp27_receive_bank(token,statement||jsonb_build_object('id',gen_random_uuid(),
       'support','sha256:'||repeat('2',64),'from','2027-01-30','to','2027-02-10'),true);
   RAISE EXCEPTION 'Permitió solapamiento';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_BANK_OVERLAP' THEN RAISE; END IF; END;
 BEGIN
   PERFORM public.erp27_receive_bank(token,statement||'{"version":3,"status":"withdrawn","lines":[]}',false);
   RAISE EXCEPTION 'Se retiró un estado verificado';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_BANK_CONFLICT' THEN RAISE; END IF; END;
 BEGIN
   PERFORM public.erp27_receive_bank(token,complete||'{"version":3,"closing":11}',false);
   RAISE EXCEPTION 'Se recibió un estado descuadrado';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_BANK_BALANCE' THEN RAISE; END IF; END;
 BEGIN
   INSERT INTO public.lc_proposals(id,company_id,kind,source,version,digest,data,status)
   VALUES(gen_random_uuid(),co,'payment','bank:'||(selected->>'line'),1,'ensayo','{}','pending');
   IF EXISTS(SELECT FROM jsonb_array_elements(public.rebuild_next_bank_lines(co,2027)) x
      WHERE x->'line'=selected->'line') THEN RAISE EXCEPTION 'Línea que ya figura en el puente'; END IF;
   RAISE SQLSTATE 'Z9997';
 EXCEPTION WHEN SQLSTATE 'Z9997' THEN NULL; END;
 BEGIN
   PERFORM public.erp27_publish_banks(token,org,jsonb_build_array(bank_data||'{"last4":"9999"}'::jsonb));
   IF public.rebuild_next_bank_lines(co,2027)<>'[]' THEN RAISE EXCEPTION 'Aceptó cuenta alterada'; END IF;
   RAISE SQLSTATE 'Z9997';
 EXCEPTION WHEN SQLSTATE 'Z9997' THEN NULL; END;
 PERFORM pg_temp.stamp_bank(co,new_book,selected,voucher,other);
 PERFORM pg_temp.bank_refs(co,actor,selected,true);
 IF public.rebuild_next_bank_changed(co,2027) OR jsonb_array_length(public.rebuild_next_bank_lines(co,2027))<>2
    OR EXISTS(SELECT FROM jsonb_array_elements(public.rebuild_next_bank_lines(co,2027)) x WHERE x->'line'=selected->'line')
    THEN RAISE EXCEPTION 'Volvió a ofrecerse el mismo cargo'; END IF;
 BEGIN
   PERFORM public.erp27_receive_bank(token,statement||'{"version":3,"status":"withdrawn","lines":[]}',false);
   RAISE EXCEPTION 'Se retiró un estado con pago aprobado';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_BANK_CONFLICT' THEN RAISE; END IF; END;
 IF public.rebuild_next_bank_changed(co,2027) OR public.erp27_receive_bank(token,complete,false) IS DISTINCT FROM ack
   THEN RAISE EXCEPTION 'La retirada rechazada modificó el acuse previo'; END IF;
 BEGIN
   UPDATE public.rebuild_years SET enabled=false WHERE run_id=r.id;
   IF NOT public.rebuild_next_bank_changed(co,2027) OR public.rebuild_next_bank_lines(co,2027)<>'[]'
     THEN RAISE EXCEPTION 'No se aplicó la suspensión'; END IF;
   PERFORM public.erp27_receive_bank(token,complete||'{"version":3}',false);
   RAISE EXCEPTION 'Modificó un ejercicio suspendido';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_SUSPENDED' THEN RAISE; END IF; END;
 BEGIN
   INSERT INTO public.rebuild_next_openings(company_id,fiscal_year,previous_year,run_id,decision,ledger)
    SELECT co,2028,2027,r.id,e.request,'{}' FROM public.rebuild_next_events e
    WHERE e.company_id=co AND e.fiscal_year=2027 AND e.step='approve';
   IF public.rebuild_next_bank_lines(co,2027)<>'[]' OR public.erp27_receive_bank(token,complete,false) IS DISTINCT FROM ack
     THEN RAISE EXCEPTION 'Un año cerrado debe conservar únicamente el acuse'; END IF;
   PERFORM public.erp27_receive_bank(token,complete||'{"version":3}',false);
   RAISE EXCEPTION 'Se alteró un ejercicio cerrado';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_BANK_LOCKED' THEN RAISE; END IF; END;
 BEGIN
   PERFORM pg_temp.stamp_bank(co,new_book,selected||'{"version":3}'::jsonb,voucher,other);
   RAISE EXCEPTION 'Se duplicó línea mediante versión nueva';
 EXCEPTION WHEN unique_violation THEN IF position('rebuild_next_bank_once' IN SQLERRM)=0 THEN RAISE; END IF; END;
 BEGIN
   DELETE FROM storage.objects WHERE bucket_id='librecarga-bank' AND name=path;
   IF NOT public.rebuild_next_bank_changed(co,2027) OR public.rebuild_next_bank_lines(co,2027)<>'[]'
     THEN RAISE EXCEPTION 'Ignoró pérdida del original'; END IF;
   RAISE SQLSTATE 'Z9997';
 EXCEPTION WHEN SQLSTATE 'Z9997' THEN NULL; END;
 BEGIN
   PERFORM public.erp27_receive_bank(token,complete||'{"version":3,"status":"review"}',false);
   IF NOT public.rebuild_next_bank_changed(co,2027) THEN RAISE EXCEPTION 'Ignoró una lectura en revisión'; END IF;
   RAISE SQLSTATE 'Z9997';
 EXCEPTION WHEN SQLSTATE 'Z9997' THEN NULL; END;
 -- Incluso con iguales saldos, perder el UUID de línea no vuelve a liberar el pago.
 PERFORM public.erp27_receive_bank(token,jsonb_set(complete||'{"version":3}'::jsonb,'{lines,0,id}',to_jsonb(gen_random_uuid())),false);
 IF NOT public.rebuild_next_bank_changed(co,2027) OR public.rebuild_next_bank_lines(co,2027)<>'[]'
   THEN RAISE EXCEPTION 'Reapareció un cargo en otra versión'; END IF;
 RAISE NOTICE 'Apertura bancaria % recuperación % validada',cur,recovery;
END $$;
DO $$
DECLARE scenario record;
BEGIN
 FOR scenario IN SELECT * FROM (VALUES('MXN',false),('MXN',true),('USD',false),('USD',true)) t(cur,recovery) LOOP
   BEGIN
     PERFORM pg_temp.bank_flow(scenario.cur,scenario.recovery);
     RAISE SQLSTATE 'Z9998';
   EXCEPTION WHEN SQLSTATE 'Z9998' THEN NULL; END;
 END LOOP;
END $$;
ROLLBACK;
