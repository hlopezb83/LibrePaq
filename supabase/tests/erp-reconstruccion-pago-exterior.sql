-- Solo datos sintéticos. El pago de crédito se aplica en B y en el libro de recuperación C.
BEGIN;
-- La autorización del flujo completo se cubre en la suite anual. Aquí se fija
-- el acuse aprobado para probar el saldo anterior y su traslado a otro libro.
CREATE FUNCTION pg_temp.foreign_result(r public.rebuild_runs,b uuid,c uuid,plan jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
 req uuid:=gen_random_uuid(); ver int; support uuid;
BEGIN
 SELECT id INTO STRICT support FROM public.fiscal_evidence WHERE company_id=r.company_id;
 SELECT coalesce(max(revision),0)+1 INTO ver FROM public.rebuild_post_events WHERE run_id=r.id;
 INSERT INTO public.rebuild_post_events(run_id,revision,generation,book,actor,request,packet,step,kind,
    reason,evidence,digest,payload,detail,receipt)
 VALUES(r.id,ver,1,b,gen_random_uuid(),req,req,'prepare','entry','Solicitud sintética',support,'laboratorio','{}',plan,'{}'),
       (r.id,ver+1,1,b,gen_random_uuid(),gen_random_uuid(),req,'approve','entry','Aprobación sintética',support,'laboratorio','{}',plan,'{}');
 INSERT INTO public.rebuild_posted(book,run_id,packet,movements)
    VALUES(b,r.id,req,'[]'),(c,r.id,req,'[]');
END $$;

CREATE FUNCTION pg_temp.reject_foreign(r public.rebuild_runs,b uuid,choice jsonb) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 PERFORM public.rebuild_foreign_plan(r,b,choice);
 RAISE EXCEPTION 'Se aceptó una aplicación inválida';
EXCEPTION WHEN invalid_parameter_value THEN NULL;
END $$;

CREATE FUNCTION pg_temp.foreign_flow(denom text,cur text,transit text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
 co text:='ensayo-exterior'; actor uuid:=gen_random_uuid(); reviewer uuid:=gen_random_uuid();
 org uuid:=gen_random_uuid(); bank uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid();
 token text:=repeat('b',64); proof text:='sha256:'||repeat('f',64);
 a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid; bank_b uuid:=gen_random_uuid();
 bank_data jsonb:=jsonb_build_object('bankId',bank,'currency',cur,'bank','BASE','last4','0132');
 statement jsonb:=jsonb_build_object('org',org,'bankId',bank,'id',sid,'version',1,'status','received',
    'currency',cur,'from','2026-10-01','to','2026-10-31','support',proof);
 source_rows jsonb; path text; src jsonb; r public.rebuild_runs; d public.cfdi_documents; bad public.cfdi_documents;
 old_rate numeric:=CASE WHEN denom='USD' THEN 18 ELSE 1 END;
 new_rate numeric:=CASE WHEN cur='USD' THEN 19 ELSE 1 END;
 req uuid; cmd jsonb; choice jsonb; plan jsonb; next_choice jsonb; state jsonb;
 applied numeric:=CASE WHEN denom='MXN' AND cur='USD' THEN 1000 ELSE 50 END;
 sent numeric:=CASE WHEN denom='USD' AND cur='MXN' THEN 850 ELSE 50 END;
 gain numeric:=applied*old_rate-sent*new_rate;
 options jsonb; detail jsonb; part jsonb; q jsonb; altered jsonb; multi boolean;
 movement record; n int; dr numeric; cr numeric; probe text;
BEGIN
 IF EXISTS(SELECT FROM pg_proc p CROSS JOIN unnest(ARRAY['anon','authenticated','service_role']) who
    WHERE p.pronamespace='public'::regnamespace AND p.proname LIKE 'rebuild_foreign_%'
      AND has_function_privilege(who,p.oid,'EXECUTE')) THEN RAISE EXCEPTION 'Acceso directo a un helper'; END IF;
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
 INSERT INTO public.rebuild_access VALUES(co,2026,actor,'prepare');
 PERFORM public.fiscal_dossier(co,202610,jsonb_build_object('action','upload',
   'pdf',encode(convert_to(E'%PDF-1.4\nControl de pagos simulado\n%%EOF','UTF8'),'base64'),
   'data','{"kind":"support","rfc":"AAA010101AAA","name":"Control.pdf","folio":"S-2026","reason":"Control de pagos inventado",
     "replaces":"","reference":"","paidOn":"","update":0,"surcharge":0,"concepts":[]}'::jsonb));
 INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,currency) VALUES
   ('bank',co,'102-01-001','Banco','ACTIVO','DEUDORA',3,true,'102.01',cur),
   ('in',co,'205-01-001','Cobros por identificar','PASIVO','ACREEDORA',3,true,'205.01','MXN'),
   ('out',co,'107-01-001','Pagos por identificar','ACTIVO','DEUDORA',3,true,'107.01',transit),
   ('cost',co,'601-01-001','Gasto','GASTOS','DEUDORA',3,true,'601.01','MXN'),
   ('vendor',co,'201-01-001','Proveedor','PASIVO','ACREEDORA',3,true,'201.01',denom),
   ('gain',co,'702-01-001','Utilidad cambiaria','INGRESOS','ACREEDORA',3,true,'702.01','MXN'),
   ('loss',co,'701-01-001','Pérdida cambiaria','GASTOS','DEUDORA',3,true,'701.01','MXN');
 INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,'bank:'||bank,'bank'),
   (co,'role:unapplied_receipt','in'),(co,'role:unapplied_payment','out');
 src:=public.rebuild_source(co,2026);
 INSERT INTO public.rebuild_runs(company_id,fiscal_year,captured_by,source_digest,source_catalog)
    VALUES(co,2026,actor,encode(sha256(convert_to(src::text,'UTF8')),'hex'),src-ARRAY['journals','lines']) RETURNING * INTO r;
 INSERT INTO public.rebuild_books(id,run_id,kind) VALUES(a,r.id,'snapshot'),(b,r.id,'draft');
 INSERT INTO public.rebuild_accounts(book_id,source_id,code,name,currency,nature,sat_group,postable,is_bank,opening)
    SELECT k.id,x.id,x.code,x.name,x.currency,x.nature,x.sat_group_code,true,x.id='bank',0
    FROM public.accounts x CROSS JOIN public.rebuild_books k WHERE x.company_id=co AND k.run_id=r.id AND (x.id<>'bank' OR k.id=a);
 INSERT INTO public.rebuild_accounts(id,book_id,code,name,currency,nature,sat_group,postable,is_bank,bank_id,bank_source,valid_from)
    VALUES(bank_b,b,'102-01-001','Banco de B',cur,'DEUDORA','102.01',true,true,bank,bank_data,'2026-01-01');
 INSERT INTO public.rebuild_openings(book_id,account_id,proposal,opening_date,currency,nominal,bank_balance,mxn,
    rate,transit,evidence,proposed_by,status,decided_by,decided_at,decision_evidence)
    VALUES(b,bank_b,gen_random_uuid(),'2026-01-01',cur,0,0,0,new_rate,'[]',proof,actor,'approved',reviewer,clock_timestamp(),proof);

 -- El estado nace en el puente. Los saldos de la cuenta se conservan.
 path:=public.erp27_receive_bank(token,statement,true)->>'objectName';
 INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('librecarga-bank',path,'{"mimetype":"application/pdf","size":500}');
 PERFORM public.erp27_receive_bank(token,statement,false);
 SELECT jsonb_agg(jsonb_build_object('id',gen_random_uuid(),'reference','L-'||nro,'page',1,'description','Laboratorio',
     'amount',amount,'date',make_date(2026,10,nro)) ORDER BY nro)
    INTO source_rows FROM (VALUES (8,sent*2+1),(9,-1),(10,-sent),(11,-sent)) t(nro,amount);
 PERFORM public.erp27_receive_bank(token,statement||jsonb_build_object('version',2,'status','verified','lines',source_rows,
    'opening',0,'closing',0),false);
 cmd:=jsonb_build_object('run',r.id,'evidence',proof);
 PERFORM public.rebuild_bridge_import(b,cmd||jsonb_build_object('statement',sid,'version',2,'accountId',bank_b,
    'request',gen_random_uuid(),'revision',0,'lines',(SELECT jsonb_agg(x->'id') FROM jsonb_array_elements(source_rows) x)));
 FOR movement IN SELECT * FROM public.rebuild_cash_lines WHERE book_id=b ORDER BY value_date LOOP
   n:=extract(day FROM movement.value_date);
   dr:=greatest(0,movement.amount); cr:=greatest(0,-movement.amount); req:=gen_random_uuid();
   INSERT INTO public.rebuild_journals VALUES(a,'J'||n,10,
     jsonb_build_object('fecha',movement.value_date,'folio',n,'review_status','APROBADA'));
   INSERT INTO public.rebuild_lines(book_id,journal_id,source_id,account_id,debit,credit,original)
     SELECT a,'J'||n,'B'||n,id,dr*new_rate,cr*new_rate,CASE WHEN cur='MXN' THEN '{}'::jsonb ELSE
       jsonb_build_object('tipo_cambio',new_rate,'cargo_me',dr,'abono_me',cr) END
      FROM public.rebuild_accounts WHERE book_id=a AND source_id='bank'
     UNION ALL SELECT a,'J'||n,'T'||n,id,cr*new_rate,dr*new_rate,
       CASE WHEN dr=0 AND transit='USD' THEN jsonb_build_object('tipo_cambio',new_rate,'cargo_me',cr,'abono_me',0)
         ELSE '{}'::jsonb END
      FROM public.rebuild_accounts WHERE book_id=a AND source_id=CASE WHEN dr>0 THEN 'in' ELSE 'out' END;
   PERFORM public.rebuild_allocate(a,b,cmd||jsonb_build_object('request',req,'reason','Aplicación simulada',
     'parts',jsonb_build_array(jsonb_build_object('line',movement.id,'movement','B'||n,'nominal',abs(movement.amount)::text,
       'rate',new_rate::text,'mxn',(abs(movement.amount)*new_rate)::text))),actor);
   PERFORM public.rebuild_review_group(a,b,jsonb_build_object('proposal',req,'decision','approve','evidence',proof),reviewer);
 END LOOP;
 c:=public.rebuild_recover(r,b,a);

 INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,serie,folio,emisor_rfc,emisor_nombre,
    receptor_rfc,receptor_nombre,concepto_principal,xml_raw,moneda,tipo_cambio,subtotal,total,iva_trasladado,iva_retenido,
    metodo_pago,is_foreign_no_cfdi,review_origin)
 VALUES('fx',co,'EXT-QA-1','2026-10-10','I','RECIBIDO','EXT','EXT-100','XEXX010101000','Transportes prueba',
    'AAA010101AAA','Laboratorio','Flete','',denom,old_rate,2*applied,2*applied,0,0,'PPD',true,'{"country":"USA","taxId":"XX"}')
 RETURNING * INTO d;
 IF public.rebuild_foreign_choices(r,b,d)<>'[]' THEN RAISE EXCEPTION 'Invoice sin alta'; END IF;
 SELECT jsonb_build_object('id',d.id,'operation',op.id,'counter',party.id) INTO STRICT choice
    FROM public.rebuild_accounts op CROSS JOIN public.rebuild_accounts party
    WHERE op.book_id=b AND op.source_id='cost' AND party.book_id=b AND party.source_id='vendor';
 PERFORM pg_temp.foreign_result(r,b,c,public.rebuild_doc_plan(r,b,choice));
 options:=public.rebuild_foreign_choices(r,b,d);
 IF jsonb_array_length(options)<>2 OR options#>>'{0,clearing}' IS DISTINCT FROM 'T10'
    OR options#>>'{1,clearing}' IS DISTINCT FROM 'T11' OR options#>>'{0,date}' IS DISTINCT FROM '2026-10-10'
    OR options#>>'{0,currency}' IS DISTINCT FROM cur OR (options#>>'{0,nominal}')::numeric IS DISTINCT FROM sent
    OR (options#>>'{0,mxn}')::numeric IS DISTINCT FROM sent*new_rate OR (options#>>'{0,rate}')::numeric IS DISTINCT FROM new_rate
    OR jsonb_typeof(options#>'{0,nominal}') IS DISTINCT FROM 'string'
    OR jsonb_typeof(options#>'{0,mxn}') IS DISTINCT FROM 'string'
    OR jsonb_typeof(options#>'{0,rate}') IS DISTINCT FROM 'string'
    THEN RAISE EXCEPTION 'Opciones inválidas: %',options; END IF;
 choice:=jsonb_build_object('id',d.id,'line',options#>'{0,line}','clearing','T10','applied',applied::text);
 next_choice:=jsonb_build_object('id',d.id,'line',options#>'{1,line}','clearing','T11','applied',applied::text);
 -- Sin aproximación, sobreaplicaciones, contrapartidas impuestas ni datos calculados por el cliente.
 FOREACH probe IN ARRAY ARRAY['0','-1','1.009','1e2','NaN','100000000000000','',(2*applied+0.01)::text] LOOP
   PERFORM pg_temp.reject_foreign(r,b,choice||jsonb_build_object('applied',probe));
 END LOOP;
 IF denom=cur THEN PERFORM pg_temp.reject_foreign(r,b,choice||'{"applied":"49.99"}'::jsonb); END IF;
 PERFORM pg_temp.reject_foreign(r,b,choice||'{"applied":50}'::jsonb);
 PERFORM pg_temp.reject_foreign(r,b,choice||'{"clearing":"T11"}'::jsonb);
 PERFORM pg_temp.reject_foreign(r,b,choice||'{"rate":"1"}'::jsonb);
 PERFORM pg_temp.reject_foreign(r,b,choice-'line');
 PERFORM pg_temp.reject_foreign(r,a,choice);
 bad:=d; bad.company_id:='otra';
 IF public.rebuild_foreign_choices(r,b,bad)<>'[]' THEN RAISE EXCEPTION 'Empresa ajena'; END IF;
 bad:=d; bad.is_foreign_no_cfdi:=false;
 IF public.rebuild_foreign_choices(r,b,bad)<>'[]' THEN RAISE EXCEPTION 'Factura nacional'; END IF;
 BEGIN
   PERFORM public.fiscal_dossier(co,202610,jsonb_build_object('action','upload',
     'pdf',encode(convert_to(E'%PDF-1.4\nControl sustituido\n%%EOF','UTF8'),'base64'),
     'data',jsonb_build_object('kind','support','rfc','AAA010101AAA','name','Sustituto.pdf','folio','S-2026',
       'reason','Sustitución de prueba','replaces',(SELECT id FROM public.fiscal_evidence WHERE company_id=co),
       'reference','','paidOn','','update',0,'surcharge',0,'concepts','[]'::jsonb)));
   PERFORM pg_temp.reject_foreign(r,b,choice);
   RAISE SQLSTATE 'Z9997';
 EXCEPTION WHEN SQLSTATE 'Z9997' THEN NULL; END;
 BEGIN
   PERFORM public.erp27_receive_bank(token,statement||'{"version":3,"status":"withdrawn","lines":[]}',false);
   RAISE EXCEPTION 'Se retiró un estado ya verificado';
 EXCEPTION WHEN raise_exception THEN
   IF SQLERRM IS DISTINCT FROM 'LC_BANK_CONFLICT' THEN RAISE; END IF;
 END;
 -- El retiro no está permitido. Una nueva lectura verificada sí puede
 -- reemplazar la anterior y debe invalidar la línea que usa la propuesta.
 BEGIN
   PERFORM public.erp27_receive_bank(token,statement||jsonb_build_object('version',3,'status','verified',
     'lines',jsonb_set(source_rows,'{2,reference}','"Referencia corregida"'),'opening',0,'closing',0),false);
   PERFORM pg_temp.reject_foreign(r,b,choice);
   RAISE SQLSTATE 'Z9997';
 EXCEPTION WHEN SQLSTATE 'Z9997' THEN NULL; END;
 BEGIN
   UPDATE public.cfdi_documents SET folio='OTRA' WHERE company_id=co AND id=d.id;
   PERFORM pg_temp.reject_foreign(r,b,choice);
   RAISE SQLSTATE 'Z9997';
 EXCEPTION WHEN SQLSTATE 'Z9997' THEN NULL; END;
 IF gain<>0 THEN
   BEGIN
     UPDATE public.rebuild_accounts SET postable=false WHERE book_id=b AND source_id IN ('gain','loss');
     PERFORM pg_temp.reject_foreign(r,b,choice);
     RAISE SQLSTATE 'Z9997';
   EXCEPTION WHEN SQLSTATE 'Z9997' THEN NULL; END;
 END IF;
 BEGIN
   DELETE FROM storage.objects WHERE bucket_id='librecarga-bank' AND name=path;
   IF public.rebuild_foreign_choices(r,b,d)<>'[]' THEN RAISE EXCEPTION 'Estado sin PDF'; END IF;
   PERFORM pg_temp.reject_foreign(r,b,choice);
   RAISE SQLSTATE 'Z9997';
 EXCEPTION WHEN SQLSTATE 'Z9997' THEN NULL; END;
 BEGIN
   UPDATE public.cfdi_documents SET status_sat='CANCELADO' WHERE company_id=co AND id=d.id;
   PERFORM pg_temp.reject_foreign(r,b,choice);
   RAISE SQLSTATE 'Z9997';
 EXCEPTION WHEN SQLSTATE 'Z9997' THEN NULL; END;
 BEGIN
   DELETE FROM public.erp27_reviews WHERE company_id=co;
   PERFORM pg_temp.reject_foreign(r,b,choice);
   RAISE SQLSTATE 'Z9997';
 EXCEPTION WHEN SQLSTATE 'Z9997' THEN NULL; END;
 BEGIN
   DELETE FROM public.rebuild_access WHERE company_id=co;
   PERFORM pg_temp.reject_foreign(r,b,choice);
   RAISE SQLSTATE 'Z9997';
 EXCEPTION WHEN SQLSTATE 'Z9997' THEN NULL; END;
 BEGIN
   INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,'role:receivable','out');
   PERFORM pg_temp.reject_foreign(r,b,choice);
   RAISE SQLSTATE 'Z9997';
 EXCEPTION WHEN SQLSTATE 'Z9997' THEN NULL; END;

 plan:=public.rebuild_foreign_plan(r,b,choice);
 detail:=plan->'settlement';
 IF plan ? 'source' OR plan#>>'{invoiceSource,id}' IS DISTINCT FROM d.id
   OR plan#>>'{invoiceSource,uuid}' IS DISTINCT FROM d.uuid OR plan#>>'{invoiceSource,decision}' IS DISTINCT FROM 'Pendiente'
   OR (plan#>>'{invoiceSource,total}')::numeric IS DISTINCT FROM 2*applied
   OR (plan#>>'{invoiceSource,totalMxn}')::numeric IS DISTINCT FROM 2*applied*old_rate
   OR public.rebuild_tax_alerts(r)='[]' OR plan->>'currency' IS DISTINCT FROM denom
   OR (plan->>'rate')::numeric IS DISTINCT FROM old_rate OR plan->>'date' IS DISTINCT FROM '2026-10-10'
   OR (plan->>'period')::int IS DISTINCT FROM 10 OR detail->>'kind' IS DISTINCT FROM 'foreign'
   OR detail->>'invoice' IS DISTINCT FROM d.uuid OR detail->>'statement' IS DISTINCT FROM sid::text
   OR detail->>'support' IS DISTINCT FROM proof OR detail->>'invoiceSupport' IS NULL
   OR detail->>'bankCurrency' IS DISTINCT FROM cur OR (detail->>'bankAmount')::numeric IS DISTINCT FROM sent
   OR (detail->>'bankRate')::numeric IS DISTINCT FROM new_rate OR (detail->>'amount')::numeric IS DISTINCT FROM applied
   OR (detail->>'before')::numeric IS DISTINCT FROM 2*applied OR (detail->>'after')::numeric IS DISTINCT FROM applied
   OR (detail->>'bookAmount')::numeric IS DISTINCT FROM old_rate*applied
   OR (detail->>'fx')::numeric IS DISTINCT FROM gain OR (detail->>'paidMxn')::numeric IS DISTINCT FROM new_rate*sent
   OR (detail->>'equivalence')::numeric IS DISTINCT FROM
      (CASE WHEN denom=cur THEN NULL WHEN denom='USD' THEN 17 ELSE 20 END)
   THEN RAISE EXCEPTION 'Desglose o dictamen incorrecto: %',plan; END IF;
 IF jsonb_array_length(plan->'lines')<>2+(gain<>0)::int OR (plan#>>'{lines,0,credit}')::numeric IS DISTINCT FROM new_rate*sent
    OR (plan#>>'{lines,1,debit}')::numeric IS DISTINCT FROM old_rate*applied
    OR ((plan#>'{lines,0}') ? 'nominal')<>(transit='USD') OR ((plan#>'{lines,1}') ? 'nominal')<>(denom='USD')
    OR (transit='USD' AND ((plan#>>'{lines,0,rate}')::numeric IS DISTINCT FROM new_rate
       OR (plan#>>'{lines,0,nominal}')::numeric IS DISTINCT FROM sent))
    OR (denom='USD' AND ((plan#>>'{lines,1,rate}')::numeric IS DISTINCT FROM old_rate
       OR (plan#>>'{lines,1,nominal}')::numeric IS DISTINCT FROM applied))
    OR (gain<>0 AND ((plan#>>'{lines,2,debit}')::numeric IS DISTINCT FROM greatest(-gain,0)
       OR (plan#>>'{lines,2,credit}')::numeric IS DISTINCT FROM greatest(gain,0) OR (plan#>'{lines,2}') ? 'nominal'))
    THEN RAISE EXCEPTION 'Partidas: %',plan->'lines'; END IF;
 altered:=public.rebuild_foreign_plan(r,c,choice);
 IF altered->'settlement' IS DISTINCT FROM detail OR EXISTS(
   SELECT FROM jsonb_array_elements(altered->'lines') l LEFT JOIN public.rebuild_accounts acc
     ON acc.id::text=l->>'account' AND acc.book_id=c WHERE acc.id IS NULL OR acc.is_bank)
   THEN RAISE EXCEPTION 'Remapeo incorrecto en C'; END IF;

 PERFORM pg_temp.foreign_result(r,b,c,plan);
 PERFORM pg_temp.reject_foreign(r,b,choice);
 PERFORM pg_temp.reject_foreign(r,c,choice);
 BEGIN
   PERFORM pg_temp.foreign_result(r,b,c,plan);
   RAISE EXCEPTION 'Pago duplicado';
 EXCEPTION WHEN unique_violation THEN
   IF position('rebuild_settlement_line_once' IN SQLERRM)=0 THEN RAISE; END IF;
 END;
 q:=public.erp27_fiscal(co,2026,10,NULL);
 PERFORM public.erp27_fiscal(co,2026,10,jsonb_build_object('version',q#>>'{0,version}','document',d.id,
   'decision','Parcial','percentage',60,'nature','Costo','reason','Dictamen sintético posterior a la primera aplicación'));
 SELECT * INTO STRICT d FROM public.cfdi_documents WHERE company_id=co AND id='fx';
 IF public.rebuild_tax_alerts(r)<>'[]' THEN RAISE EXCEPTION 'Dictamen no actualizado'; END IF;
 part:=public.rebuild_foreign_plan(r,c,next_choice);
 IF part#>>'{invoiceSource,decision}' IS DISTINCT FROM 'Parcial'
   OR part#>>'{settlement,reviewVersion}' IS NOT DISTINCT FROM detail->>'reviewVersion' THEN
     RAISE EXCEPTION 'Dictamen histórico usado como vigente'; END IF;
 -- En el corte de 37, el despacho todavía no publica los pagos de este tipo.
 multi:=position('items' IN pg_get_functiondef('public.rebuild_outstanding(public.rebuild_runs,uuid,text)'::regprocedure))>0;
 IF multi THEN
   IF (part#>>'{settlement,before}')::numeric IS DISTINCT FROM applied OR (part#>>'{settlement,after}')::numeric IS DISTINCT FROM 0
     THEN RAISE EXCEPTION 'Segunda parcialidad incorrecta'; END IF;
   PERFORM pg_temp.foreign_result(r,b,c,part);
   state:=public.rebuild_outstanding(r,c,d.uuid);
   IF (state->>'balance')::numeric IS DISTINCT FROM 0 OR (state->>'bookBalance')::numeric IS DISTINCT FROM 0
     OR public.rebuild_foreign_choices(r,b,d)<>'[]' OR public.rebuild_foreign_choices(r,c,d)<>'[]'
     THEN RAISE EXCEPTION 'Saldo no liquidado'; END IF;
 END IF;
 IF EXISTS(SELECT FROM public.cfdi_documents WHERE company_id=co AND (id<>'fx' OR poliza_id IS NOT NULL))
    OR EXISTS(SELECT FROM public.polizas WHERE company_id=co)
    THEN RAISE EXCEPTION 'Se alteró la contabilidad operativa'; END IF;
 RAISE NOTICE 'Egreso invoice % banco % transitoria % en B y C, segunda parcialidad %',denom,cur,transit,multi;
END $$;

DO $$
DECLARE scenario record;
BEGIN
 FOR scenario IN SELECT * FROM (VALUES ('MXN','MXN','MXN'),('USD','MXN','MXN'),('USD','USD','MXN'),
    ('USD','USD','USD'),('MXN','USD','USD'),('MXN','USD','MXN')) t(invoice,bank,clearing) LOOP
   BEGIN
     PERFORM pg_temp.foreign_flow(scenario.invoice,scenario.bank,scenario.clearing);
     RAISE SQLSTATE 'Z9998';
   EXCEPTION WHEN SQLSTATE 'Z9998' THEN NULL; END;
 END LOOP;
END $$;
ROLLBACK;
