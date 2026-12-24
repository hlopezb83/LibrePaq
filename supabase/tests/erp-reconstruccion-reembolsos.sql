-- Ensayo aislado de abonos y correcciones. El estado y los soportes son inventados.
BEGIN;
CREATE FUNCTION pg_temp.login(who uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 PERFORM set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',who)::text,true);
END $$;
CREATE FUNCTION pg_temp.entry(actor uuid,co text,instruction jsonb,proof uuid,verifier uuid,decline boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE x jsonb; base jsonb; cmd jsonb; ret jsonb; view_data jsonb;
BEGIN
 SET LOCAL ROLE authenticated;
 PERFORM pg_temp.login(actor);
 x:=public.exercise_next(co,2027,'list');
 base:=jsonb_build_object('generation',x->'generation','book',x->'book','revision',x->'revision','digest',x->'digest');
 view_data:=public.exercise_next(co,2027,'preview',base||jsonb_build_object('choice',instruction));
 cmd:=base||jsonb_build_object('request',gen_random_uuid(),'kind','entry','reason','Prueba de abono bancario',
     'document',proof,'choice',instruction);
 ret:=public.exercise_next(co,2027,'prepare',cmd);
 IF ret IS DISTINCT FROM public.exercise_next(co,2027,'prepare',cmd) THEN RAISE EXCEPTION 'Se repitió la propuesta'; END IF;
 PERFORM pg_temp.login(verifier);
 x:=public.exercise_next(co,2027,'list');
 IF x#>'{pending,detail}' IS DISTINCT FROM view_data->'plan' THEN RAISE EXCEPTION 'Vista distinta para revisión'; END IF;
 cmd:=jsonb_build_object('generation',x->'generation','book',x->'book','revision',x->'revision','digest',x->'digest',
   'packet',ret->'request','request',gen_random_uuid(),'reason','Firma del contador de prueba');
 BEGIN
   PERFORM pg_temp.login(actor);
   PERFORM public.exercise_next(co,2027,'approve',cmd);
   RAISE EXCEPTION 'Se permitió autoaprobar';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 ret:=public.exercise_next(co,2027,CASE WHEN decline THEN 'reject' ELSE 'approve' END,cmd);
 IF ret IS DISTINCT FROM public.exercise_next(co,2027,CASE WHEN decline THEN 'reject' ELSE 'approve' END,cmd)
   THEN RAISE EXCEPTION 'Se repitió la decisión'; END IF;
 RESET ROLE;
 RETURN ret;
END $$;
-- Doble vínculo sintético para probar la interacción con dictámenes del IVA.
CREATE FUNCTION pg_temp.cotejo(co text,bk uuid,fee jsonb,prep uuid,reviewer uuid,dictamen boolean)
RETURNS boolean LANGUAGE plpgsql AS $cotejo$
DECLARE d public.cfdi_documents; l uuid:=gen_random_uuid(); v uuid:=gen_random_uuid(); links jsonb; data jsonb;
BEGIN
 INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,direction,tipo_comprobante,folio,serie,emisor_rfc,
   emisor_nombre,receptor_rfc,receptor_nombre,concepto_principal,clave_prod_serv,subtotal,iva_trasladado,total,xml_raw)
 VALUES(co,co,gen_random_uuid()::text,'2027-01-03 12:00:00Z','RECIBIDO','I','100','B','BBB010101BBB','BANCO SIMULADO',
   'AAA010101AAA','EMPRESA SIMULADA','Comisión bancaria','84121500',5,0.80,5.80,
   '<c:Comprobante xmlns:c="http://www.sat.gob.mx/cfd/4"><c:Conceptos><c:Concepto><c:Impuestos>
      <c:Traslados><c:Traslado Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000"/></c:Traslados>
    </c:Impuestos></c:Concepto></c:Conceptos></c:Comprobante>') RETURNING * INTO d;
 data:=jsonb_build_object('invoice',jsonb_build_object('id',co,'uuid',upper(d.uuid),'digest',public.rebuild_doc_digest(d),
   'items','[{"n":1,"base":"5.00","vat":"0.80"}]'::jsonb),'items',jsonb_build_array(jsonb_build_object('n',1,'fee',fee)));
 INSERT INTO public.rebuild_fee_events(company_id,fiscal_year,book,revision,request,packet,actor,step,reason,payload,detail,receipt)
 VALUES(co,2027,bk,1,l,l,prep,'prepare','Cotejo de prueba','{}',data,'{}'),
   (co,2027,bk,2,gen_random_uuid(),l,reviewer,'approve','Cotejo de prueba','{}',data,'{}');
 links:=jsonb_build_array(jsonb_build_object('packet',l,'valid',true,'detail',data));
 IF dictamen THEN
   data:=jsonb_build_object('links',jsonb_build_array(l));
   INSERT INTO public.rebuild_fee_vat_events(company_id,fiscal_year,book,revision,request,packet,actor,step,reason,payload,detail,receipt)
   VALUES(co,2027,bk,1,v,v,prep,'prepare','Dictamen de prueba','{}',data,'{}'),
     (co,2027,bk,2,gen_random_uuid(),v,reviewer,'approve','Dictamen de prueba','{}',data,'{}');
 END IF;
 RETURN (public.rebuild_vat_options(co,links)#>>'{0,intact}')::boolean;
END $cotejo$;
CREATE FUNCTION pg_temp.reembolsos(cur text,tax numeric) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
 co text:='lab-reembolsos'; prep uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); reviewer uuid:=gen_random_uuid();
 org uuid:=gen_random_uuid(); bank uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid();
 token text:=repeat('b',64); proof text:='sha256:'||repeat('f',64);
 a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); bk uuid; bank_b uuid:=gen_random_uuid();
 bank_data jsonb:=jsonb_build_object('bankId',bank,'currency',cur,'bank','BASE','last4','0132');
 src jsonb; r public.rebuild_runs; previous jsonb; packet_id uuid:=gen_random_uuid(); docs uuid[]:='{}';
 stmt jsonb; path text; rows_data jsonb; n int; original jsonb; ret jsonb; choice jsonb; invalid jsonb; partial jsonb;
 rate text:=CASE WHEN cur='USD' THEN '19.25' ELSE '1' END; one jsonb; two jsonb; vat jsonb; reversal jsonb;
 response jsonb; lines jsonb; actual numeric; rejected int:=0; item jsonb;
BEGIN
 INSERT INTO auth.users(id,email) VALUES(prep,prep||'@example.test'),(actor,actor||'@example.test'),(reviewer,reviewer||'@example.test');
 INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Ensayo',actor::text);
 INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,actor::text,co,'Prueba de pagos','AAA010101AAA','601','64000');
 INSERT INTO public.user_profiles(id,email,platform_role,status) VALUES(actor::text,actor||'@example.test','NONE','ACTIVO'),
      (prep::text,prep||'@example.test','NONE','ACTIVO'),(reviewer::text,reviewer||'@example.test','NONE','ACTIVO')
    ON CONFLICT(id) DO UPDATE SET platform_role='NONE',status='ACTIVO';
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
 PERFORM public.lc_set_enabled(co,true);
 INSERT INTO public.fiscal_firms(workspace_id,owner_user_id,verification_ref) VALUES(co,actor,'ensayo');
 INSERT INTO public.workspace_members(id,workspace_id,user_id,email,role,invited_by,status,access_scope)
    VALUES('prep-rep',co,prep,prep||'@example.test','AUXILIAR',actor,'ACTIVO','ALL_COMPANIES'),
          ('rev-rep',co,reviewer,reviewer||'@example.test','CONTADOR',actor,'ACTIVO','ALL_COMPANIES');
 PERFORM public.fiscal_manage_staff(co,'prep-rep',prep::text,true);
 PERFORM public.fiscal_manage_staff(co,'rev-rep',reviewer::text,true);
 INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash,source_paused)
    VALUES(co,org,'AAA010101AAA','2026-01-01',token,true);
 INSERT INTO public.erp27_pilot VALUES(co);
 PERFORM public.erp27_publish_banks(token,org,jsonb_build_array(bank_data));
 INSERT INTO public.rebuild_access VALUES(co,2026,actor,'prepare'),(co,2027,actor,'review'),
   (co,2027,prep,'prepare'),(co,2027,reviewer,'review');
 FOR n IN 1..12 LOOP
   docs:=array_append(docs,(public.fiscal_dossier(co,CASE WHEN n=1 THEN 202612 ELSE 202701 END,
    jsonb_build_object('action','upload','pdf',encode(convert_to('%PDF-1.4 documento-'||n||' %%EOF','UTF8'),'base64'),
    'data',jsonb_build_object('kind','support','rfc','AAA010101AAA','name','Prueba-'||n||'.pdf','folio','LAB-'||n,
      'reason','Reembolso de prueba con soporte separado','replaces','','reference','','paidOn','','update',0,
      'surcharge',0,'concepts','[]'::jsonb)))->>'id')::uuid);
 END LOOP;
 INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,currency) VALUES
   ('bank',co,'102-01-001','Banco','ACTIVO','DEUDORA',3,true,'102.01',cur),
   ('expense',co,'601-01-005','Comisión bancaria','GASTOS','DEUDORA',3,true,'701.10','MXN'),
   ('vat',co,'119-01-001','IVA por acreditar','ACTIVO','DEUDORA',3,true,'119.01','MXN'),
   ('vat8',co,'119-01-008','IVA 8 por acreditar','ACTIVO','DEUDORA',3,true,'119.01','MXN'),
   ('gain',co,'702-01-001','Utilidad cambiaria','INGRESOS','ACREEDORA',3,true,'702.01','MXN'),
   ('loss',co,'701-01-001','Pérdida cambiaria','GASTOS','DEUDORA',3,true,'701.01','MXN');
 INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,'bank:'||bank,'bank');
 src:=public.rebuild_source(co,2026);
 INSERT INTO public.rebuild_runs(company_id,fiscal_year,captured_by,source_digest,source_catalog)
    VALUES(co,2026,actor,encode(sha256(convert_to(src::text,'UTF8')),'hex'),src-ARRAY['journals','lines']) RETURNING * INTO r;
 INSERT INTO public.rebuild_books(id,run_id,kind) VALUES(a,r.id,'snapshot'),(b,r.id,'draft');
 INSERT INTO public.rebuild_accounts(book_id,source_id,code,name,currency,nature,sat_group,postable,is_bank,opening)
    SELECT k.id,x.id,x.code,x.name,x.currency,x.nature,x.sat_group_code,true,x.id='bank',0
    FROM public.accounts x CROSS JOIN public.rebuild_books k WHERE x.company_id=co AND k.run_id=r.id AND (x.id<>'bank' OR k.id=a);
 INSERT INTO public.rebuild_accounts(id,book_id,code,name,currency,nature,sat_group,postable,is_bank,bank_id,bank_source,valid_from)
    VALUES(bank_b,b,'102-01-001','Banco de B',cur,'DEUDORA','102.01',true,true,bank,bank_data,'2026-01-01');
 UPDATE public.rebuild_accounts SET opening=0 WHERE book_id=b AND id=bank_b;
 INSERT INTO public.rebuild_years(run_id,owner_id,enabled,generation,active_book) VALUES(r.id,actor,true,1,b);
 INSERT INTO public.rebuild_post_events(run_id,revision,generation,book,actor,request,packet,step,kind,
    reason,evidence,digest,payload,detail,receipt)
   VALUES(r.id,1,1,b,prep,packet_id,packet_id,'prepare','close','Cierre de prueba',docs[1],'prueba','{}','{}','{}'),
    (r.id,2,1,b,actor,gen_random_uuid(),packet_id,'approve','close','Cierre de prueba',docs[1],'prueba','{}','{}','{}');
 previous:=public.rebuild_live(public.rebuild_year_book(r.id,b),r.id)||'{"generation":1}'::jsonb;
 INSERT INTO public.rebuild_carry(company_id,fiscal_year,run_id,packet,ledger)
   VALUES(co,2027,r.id,packet_id,public.rebuild_carry_data(previous));
 SELECT (o.ledger->>'book')::uuid INTO STRICT bk FROM public.rebuild_next_origin(co,2027) o;
 stmt:=jsonb_build_object('org',org,'id',sid,'bankId',bank,'version',1,'status','received','support',proof,
    'currency',cur,'from','2027-01-01','to','2027-01-31');
 path:=public.erp27_receive_bank(token,stmt,true)->>'objectName';
 INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('librecarga-bank',path,'{"mimetype":"application/pdf","size":500}');
 PERFORM public.erp27_receive_bank(token,stmt,false);
 SELECT jsonb_agg(jsonb_build_object('date',make_date(2027,1,CASE WHEN nr=3 THEN 3 ELSE nr::int+1 END),'reference','LAB-'||nr,
     'description','Prueba de reembolso','amount',v,'page',1,'id',gen_random_uuid()) ORDER BY nr)
   INTO rows_data FROM unnest(ARRAY[2,-5,-tax,2,3,tax,0.01,2+tax]) WITH ORDINALITY x(v,nr);
 PERFORM public.erp27_receive_bank(token,stmt||jsonb_build_object('version',2,'status','verified','lines',rows_data,
   'opening',0,'closing',4.01+tax),false);
 SELECT jsonb_agg(jsonb_build_object('line',x->'line','statement',x->'statement','version',x->'version') ORDER BY x->>'date',(x->>'amount')::numeric)
   INTO lines FROM jsonb_array_elements(public.rebuild_next_bank_lines(co,2027)) x;
 IF jsonb_array_length(lines) IS DISTINCT FROM 8 THEN RAISE EXCEPTION 'Estado de prueba incompleto'; END IF;
 choice:=(lines->1)||jsonb_build_object('standalone',true,'rate',rate,'vatLine',lines#>'{2,line}',
    'fee',jsonb_build_object('amount','5.00','vat',tax::text,'document',docs[2])||
      CASE WHEN tax=0.40 THEN '{"vatRate":"8"}'::jsonb ELSE '{}' END);
 original:=pg_temp.entry(prep,co,choice,docs[3],reviewer);
 one:=(lines->3)||jsonb_build_object('rate',CASE WHEN cur='USD' THEN '20' ELSE '1' END,
     'refund',jsonb_build_object('packet',original->'packet','amount','2.00','vat','0.00'));
 two:=(lines->4)||jsonb_build_object('rate',CASE WHEN cur='USD' THEN '19' ELSE '1' END,
     'refund',jsonb_build_object('packet',original->'packet','amount','3.00','vat','0.00'));
 vat:=(lines->5)||jsonb_build_object('rate',rate,'refund',
     jsonb_build_object('packet',original->'packet','amount','0.00','vat',tax::text));
 -- La selección, los límites y la reserva se comprueban en el servidor.
 FOR invalid IN SELECT bad FROM (VALUES
   (one||(lines->0)),(one||(lines->1)),(one||(lines->2)),(one||(lines->4)),
   (one||'{"rate":"0"}'),(one||'{"rate":"-1"}'),(one||'{"version":4}'),
   (one||'{"amount":"2.00"}'),(one||'{"standalone":true}'),
   (jsonb_set(one,'{refund,amount}','2')),(jsonb_set(one,'{refund,amount}','"1.999"')),
   (jsonb_set(one,'{refund,vat}','"0.01"')),(jsonb_set(one,'{refund,vat}','"-0.01"')),
   (jsonb_set(one,'{refund,packet}',to_jsonb(gen_random_uuid()))),
   (jsonb_set(one,'{refund,vatRate}','"8"')),
   (jsonb_set(one,'{refund,amount}','"0.00"'))
 ) f(bad) LOOP
   BEGIN
     PERFORM pg_temp.entry(prep,co,invalid,docs[4],reviewer);
     RAISE EXCEPTION 'Abono incoherente %',invalid;
   EXCEPTION WHEN invalid_parameter_value OR serialization_failure THEN rejected:=rejected+1; END;
 END LOOP;
 BEGIN
   PERFORM pg_temp.entry(prep,co,one,docs[2],reviewer);
   RAISE EXCEPTION 'Se reutilizó el comprobante de la comisión';
 EXCEPTION WHEN invalid_parameter_value THEN rejected:=rejected+1; END;
 BEGIN
   PERFORM pg_temp.entry(prep,co,one,docs[3],reviewer);
   RAISE EXCEPTION 'Se reutilizó el soporte principal';
 EXCEPTION WHEN invalid_parameter_value THEN rejected:=rejected+1; END;
 IF cur='MXN' THEN
   SELECT f INTO STRICT item FROM public.rebuild_fee_sources(co,2027,bk) f WHERE f->'packet'=original->'packet';
   BEGIN
     IF pg_temp.cotejo(co,bk,item,prep,reviewer,true) IS DISTINCT FROM true THEN RAISE EXCEPTION 'Cotejo de partida inválido'; END IF;
     BEGIN
       PERFORM public.rebuild_refund_plan(co,2027,one,NULL);
       RAISE EXCEPTION 'Se omitió el dictamen vigente';
     EXCEPTION WHEN invalid_parameter_value THEN
       IF SQLERRM<>'Primero revierte el dictamen de IVA de la comisión.' THEN RAISE; END IF;
     END;
     RAISE SQLSTATE 'Z0111';
   EXCEPTION WHEN SQLSTATE 'Z0111' THEN NULL; END;
 END IF;
 -- Un reembolso combinado es válido, también cuando sólo es parcial.
 BEGIN
   PERFORM pg_temp.entry(prep,co,(lines->7)||jsonb_build_object('rate',rate,
     'refund',jsonb_build_object('packet',original->'packet','amount','2.00','vat',tax::text)),docs[4],reviewer);
   IF NOT EXISTS(SELECT FROM public.rebuild_refunds(co,2027,bk) x WHERE jsonb_array_length(x.movements)=3)
     THEN RAISE EXCEPTION 'Falta una contrapartida del reembolso combinado'; END IF;
   RAISE SQLSTATE 'Z0101';
 EXCEPTION WHEN SQLSTATE 'Z0101' THEN NULL; END;
 PERFORM pg_temp.entry(prep,co,one,docs[4],reviewer,true);
 IF EXISTS(SELECT FROM public.rebuild_refunds(co,2027,bk)) THEN RAISE EXCEPTION 'El rechazo consumió saldo'; END IF;
 partial:=pg_temp.entry(prep,co,one,docs[4],reviewer);
 IF cur='MXN' THEN
   BEGIN
     IF pg_temp.cotejo(co,bk,item,prep,reviewer,false) IS DISTINCT FROM false THEN
       RAISE EXCEPTION 'Se podría dictaminar el IVA bruto de un cargo reembolsado'; END IF;
     RAISE SQLSTATE 'Z0112';
   EXCEPTION WHEN SQLSTATE 'Z0112' THEN NULL; END;
 END IF;
 BEGIN
   PERFORM pg_temp.entry(prep,co,one,docs[5],reviewer);
   RAISE EXCEPTION 'Se duplicó un abono con otra solicitud';
 EXCEPTION WHEN serialization_failure THEN rejected:=rejected+1; END;
 ret:=pg_temp.entry(prep,co,two,docs[5],reviewer);
 BEGIN
   PERFORM pg_temp.entry(prep,co,(lines->6)||jsonb_set(one-(ARRAY['line','version','statement']),'{refund,amount}','"0.01"'),docs[6],reviewer);
   RAISE EXCEPTION 'Se consumió la comisión agotada por un centavo más';
 EXCEPTION WHEN invalid_parameter_value THEN rejected:=rejected+1; END;
 ret:=pg_temp.entry(prep,co,vat,docs[6],reviewer);
 IF (SELECT count(*) FROM public.rebuild_refunds(co,2027,bk))<>3 OR public.rebuild_next_bank_changed(co,2027)
   OR public.rebuild_next_portfolio_issue(co,2027) IS NOT NULL THEN RAISE EXCEPTION 'Inconsistencia con abonos separados'; END IF;
 SELECT sum((m->>'cargo')::numeric-(m->>'abono')::numeric) INTO actual FROM public.rebuild_refunds(co,2027,bk) e
 CROSS JOIN LATERAL jsonb_array_elements(e.movements) m WHERE m->'account_id'=e.detail#>'{payment,bank,account}';
 IF actual IS DISTINCT FROM (CASE WHEN cur='USD' THEN 97+tax*19.25 ELSE 5+tax END)
   THEN RAISE EXCEPTION 'La cuenta bancaria no refleja la devolución'; END IF;
 IF cur='USD' AND (SELECT array_agg((e.detail#>>'{payment,fx}')::numeric ORDER BY revision)
     FROM public.rebuild_refunds(co,2027,bk) e) IS DISTINCT FROM ARRAY[1.50,-0.75,0.00] THEN
   RAISE EXCEPTION 'Ganancia o pérdida cambiaria incorrecta'; END IF;
 SET LOCAL ROLE authenticated;
 PERFORM pg_temp.login(reviewer);
 response:=public.exercise_next(co,2027,'list');
 RESET ROLE;
 IF response->'alerts'<>'[]' OR response->>'closeBlocked'<>'true'
   OR NOT (response->'closeReasons' @> '["Hay reembolsos con tratamiento fiscal pendiente. Revisa la devolución y su soporte con el despacho."]')
   OR EXISTS(SELECT FROM jsonb_array_elements(response->'accounts') acct WHERE acct->>'code' IN
      ('601-01-005','119-01-001','119-01-008') AND (acct->>'balance')::numeric<>0)
   THEN RAISE EXCEPTION 'Se alteró el tratamiento fiscal o no se agotó el saldo'; END IF;
 BEGIN
   PERFORM pg_temp.entry(prep,co,(lines->3)||jsonb_build_object('undoRefund',partial->'packet'),docs[7],reviewer);
   RAISE EXCEPTION 'Se revirtió la parcialidad incorrecta';
 EXCEPTION WHEN invalid_parameter_value THEN rejected:=rejected+1; END;
 reversal:=(lines->5)||jsonb_build_object('undoRefund',ret->'packet');
 PERFORM pg_temp.entry(prep,co,reversal,docs[7],reviewer);
 IF (SELECT count(*) FROM public.rebuild_refunds(co,2027,bk))<>2 OR public.rebuild_next_bank_changed(co,2027)
   OR (SELECT count(*) FROM jsonb_array_elements(public.rebuild_next_bank_lines(co,2027)) bnk
      WHERE bnk->'line'=lines#>'{5,line}')<>1
   OR NOT EXISTS(SELECT FROM public.rebuild_next_events e WHERE e.company_id=co AND e.book=bk AND e.step='approve'
       AND e.detail#>'{payment,refund,reverse}'=ret->'packet' AND e.movements#>>'{0,polizas,origin}'='REVERSA_REEMBOLSO_COMISION'
       AND e.movements#>>'{0,polizas,fecha}'='2027-01-07' AND e.movements#>>'{0,polizas,periodo}'='1'
       AND (e.movements#>>'{0,abono}')::numeric=round(tax*rate::numeric,2))
   THEN RAISE EXCEPTION 'No se registró la contrapartida en el mismo periodo'; END IF;
 BEGIN
   PERFORM pg_temp.entry(prep,co,reversal,docs[8],reviewer);
   RAISE EXCEPTION 'Doble reversión';
 EXCEPTION WHEN invalid_parameter_value THEN rejected:=rejected+1; END;
 PERFORM pg_temp.entry(prep,co,vat,docs[8],reviewer);
 IF (SELECT count(*) FROM public.rebuild_refunds(co,2027,bk))<>3 OR public.rebuild_next_bank_changed(co,2027)
    OR NOT EXISTS(SELECT FROM public.rebuild_fee_sources(co,2027,bk) f
       WHERE f->'packet'=original->'packet' AND f->'valid'='true')
    OR public.rebuild_live(public.rebuild_year_book(r.id,b),r.id)||'{"generation":1}'::jsonb IS DISTINCT FROM previous
    OR rejected<>22 THEN RAISE EXCEPTION 'Resultado o cobertura de rechazos incorrectos. %',rejected; END IF;
 RAISE NOTICE 'Reembolso % con IVA % y 22 rechazos, reversión, fechas y reaplicación comprobados.',cur,tax;
END $$;
DO $checks$
BEGIN
 IF EXISTS(SELECT FROM pg_proc p CROSS JOIN unnest(ARRAY['anon','authenticated','authenticator','service_role']) who
    WHERE p.pronamespace='public'::regnamespace AND p.proname IN ('rebuild_refunds','rebuild_refund_amounts','rebuild_refund_plan')
      AND has_function_privilege(who,p.oid,'EXECUTE')) THEN RAISE EXCEPTION 'Helper de reembolso expuesto'; END IF;
 BEGIN
   PERFORM pg_temp.reembolsos('MXN',0.80);
   RAISE SQLSTATE 'Z0102';
 EXCEPTION WHEN SQLSTATE 'Z0102' THEN NULL; END;
 PERFORM pg_temp.reembolsos('USD',0.40);
END $checks$;
ROLLBACK;
