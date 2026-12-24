-- REP simples y agrupados del ejercicio siguiente sobre cartera al 31 de diciembre.
-- Sin firmas ni archivos reales. Usar únicamente el laboratorio local.
BEGIN;
CREATE FUNCTION pg_temp.pago_enero(co text,invoice1 text,invoice2 text,rep_id text,paid_on date,
    installment int,fx numeric) RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
 first_doc public.cfdi_documents; d public.cfdi_documents; payment uuid:=gen_random_uuid();
 drs jsonb:='[]'; related text:=''; n int; applied int; due int; source text; base int; units int:=CASE WHEN invoice2 IS NULL THEN 2 ELSE 3 END;
BEGIN
 SELECT * INTO STRICT first_doc FROM public.cfdi_documents WHERE company_id=co AND id=invoice1;
 FOR n IN (4-units)..2 LOOP
   SELECT * INTO STRICT d FROM public.cfdi_documents WHERE company_id=co AND id=CASE WHEN n=1 THEN invoice1 ELSE coalesce(invoice2,invoice1) END;
   applied:=28*n; base:=25*n; due:=applied*(3-installment);
   related:=related||format($dr$<p:DoctoRelacionado IdDocumento="%s" MonedaDR="%s" EquivalenciaDR="1" NumParcialidad="%s" ImpSaldoAnt="%s" ImpPagado="%s" ImpSaldoInsoluto="%s" ObjetoImpDR="02">
    <p:ImpuestosDR><p:RetencionesDR><p:RetencionDR BaseDR="%s" ImpuestoDR="002" TipoFactorDR="Tasa" TasaOCuotaDR="0.040000" ImporteDR="%s"/></p:RetencionesDR>
    <p:TrasladosDR><p:TrasladoDR BaseDR="%s" ImpuestoDR="002" TipoFactorDR="Tasa" TasaOCuotaDR="0.160000" ImporteDR="%s"/></p:TrasladosDR></p:ImpuestosDR>
    </p:DoctoRelacionado>$dr$,d.uuid,d.moneda,installment,due,applied,due-applied,base,n,base,n*4);
   drs:=drs||jsonb_build_array(jsonb_build_object('idDocumento',upper(d.uuid),'monedaDr',d.moneda,
     'pagoMoneda',d.moneda,'pagoTipoCambio',fx,'numParcialidad',installment,'impSaldoAnt',due,
     'impPagado',applied,'impSaldoInsoluto',due-applied,'equivalenciaDr',1,'fechaPago',paid_on));
 END LOOP;
 source:=format($xml$<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:p="http://www.sat.gob.mx/Pagos20"
    xmlns:t="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" TipoDeComprobante="P" Total="0" SubTotal="0" Moneda="XXX">
    <cfdi:Emisor Rfc="%s"/><cfdi:Receptor Rfc="%s"/><cfdi:Complemento><p:Pagos Version="2.0">
    <p:Totales MontoTotalPagos="%s" TotalRetencionesIVA="%s" TotalTrasladosBaseIVA16="%s" TotalTrasladosImpuestoIVA16="%s"/>
    <p:Pago FechaPago="%sT12:00:00" FormaDePagoP="03" MonedaP="%s" TipoCambioP="%s" Monto="%s">%s
    <p:ImpuestosP><p:RetencionesP><p:RetencionP ImpuestoP="002" ImporteP="%s"/></p:RetencionesP>
    <p:TrasladosP><p:TrasladoP BaseP="%s" ImpuestoP="002" TipoFactorP="Tasa" TasaOCuotaP="0.160000" ImporteP="%s"/></p:TrasladosP></p:ImpuestosP>
    </p:Pago></p:Pagos><t:TimbreFiscalDigital UUID="%s"/></cfdi:Complemento></cfdi:Comprobante>$xml$,
    first_doc.emisor_rfc,first_doc.receptor_rfc,round(28*units*fx,2),round(units*fx,2),round(25*units*fx,2),round(4*units*fx,2),
    paid_on,first_doc.moneda,fx,28*units,related,units,25*units,4*units,payment);
 INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,folio,emisor_rfc,emisor_nombre,
   receptor_rfc,receptor_nombre,concepto_principal,moneda,tipo_cambio,subtotal,total,iva_trasladado,iva_retenido,
   uuid_relacionado,status_sat,xml_raw,related_docs,fecha_pago)
 VALUES(rep_id,co,payment,paid_on+time '18:00','P',first_doc.direction,rep_id,first_doc.emisor_rfc,first_doc.emisor_nombre,
   first_doc.receptor_rfc,first_doc.receptor_nombre,'REP enero simulado','MXN',1,round(25*units*fx,2),round(28*units*fx,2),
   round(4*units*fx,2),round(units*fx,2),first_doc.uuid,'VIGENTE',source,drs,paid_on::text);
END $$;

-- El laboratorio usa los planes reales del año de origen con acuses sintéticos.
CREATE FUNCTION pg_temp.origen(r public.rebuild_runs,b uuid,plan jsonb,kind_name text DEFAULT 'entry') RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE
 req uuid:=gen_random_uuid(); ver int; support uuid; moves jsonb;
BEGIN
 SELECT id INTO STRICT support FROM public.fiscal_evidence WHERE company_id=r.company_id AND month=202612;
 SELECT coalesce(max(revision),0)+1 INTO ver FROM public.rebuild_post_events WHERE run_id=r.id;
 INSERT INTO public.rebuild_post_events(run_id,revision,generation,book,actor,request,packet,step,kind,
    reason,evidence,digest,payload,detail,receipt)
 VALUES(r.id,ver,1,b,gen_random_uuid(),req,req,'prepare',kind_name,'Solicitud sintética',support,'laboratorio','{}',plan,'{}'),
       (r.id,ver+1,1,b,gen_random_uuid(),gen_random_uuid(),req,'approve',kind_name,'Aprobación sintética',support,'laboratorio','{}',plan,'{}');
 SELECT jsonb_agg(jsonb_build_object('account_id',x->'account','poliza_id','post:'||req,'source','post:'||req||':'||pos,
   'cargo',x->'debit','abono',x->'credit','polizas',jsonb_build_object('company_id',r.company_id,'ejercicio',r.fiscal_year,
     'periodo',plan->'period','origin',CASE WHEN plan ? 'valuation' THEN 'VALUACION_CARTERA' ELSE 'ADD_AUTO' END))||
    CASE WHEN plan->>'currency'='USD' AND x ? 'nominal' THEN
      jsonb_build_object('moneda','USD','tipo_cambio',plan->>'rate',
       'cargo_me',CASE WHEN (x->>'debit')::numeric>0 THEN x->'nominal' ELSE '"0"'::jsonb END,
       'abono_me',CASE WHEN (x->>'credit')::numeric>0 THEN x->'nominal' ELSE '"0"'::jsonb END)
    ELSE '{}'::jsonb END ORDER BY pos) INTO moves
 FROM jsonb_array_elements(plan->'lines') WITH ORDINALITY t(x,pos);
 IF moves IS NOT NULL THEN INSERT INTO public.rebuild_posted(book,run_id,packet,movements) VALUES(b,r.id,req,moves); END IF;
 RETURN req;
END $$;

CREATE FUNCTION pg_temp.registra_enero(co text,book uuid,plan jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
 req uuid:=gen_random_uuid(); ver int; support uuid; moves jsonb;
BEGIN
 SELECT id INTO STRICT support FROM public.fiscal_evidence WHERE company_id=co AND month=202701;
 SELECT coalesce(max(revision),0)+1 INTO ver FROM public.rebuild_next_events WHERE company_id=co AND fiscal_year=2027;
 SELECT jsonb_agg(jsonb_build_object('account_id',x->'account','poliza_id','next:'||req,'source','next:'||req||':'||pos,
   'cargo',x->'debit','abono',x->'credit','polizas',jsonb_build_object('company_id',co,'ejercicio',2027,
     'periodo',plan->'period','origin','ADD_AUTO'))||
    CASE WHEN x->>'currency'='USD' THEN
      jsonb_build_object('moneda','USD','tipo_cambio',x->>'rate',
       'cargo_me',CASE WHEN (x->>'debit')::numeric>0 THEN x->'nominal' ELSE '"0"'::jsonb END,
       'abono_me',CASE WHEN (x->>'credit')::numeric>0 THEN x->'nominal' ELSE '"0"'::jsonb END)
    ELSE '{}'::jsonb END ORDER BY pos) INTO moves
 FROM jsonb_array_elements(plan->'lines') WITH ORDINALITY t(x,pos);
 INSERT INTO public.rebuild_next_events(company_id,fiscal_year,book,revision,request,packet,actor,kind,step,reason,
     evidence,support,digest,payload,detail,movements,receipt)
 VALUES(co,2027,book,ver,req,req,gen_random_uuid(),'entry','prepare','Solicitud de cobro',support,'lab','lab','{}',plan,'[]','{}'),
       (co,2027,book,ver+1,gen_random_uuid(),req,gen_random_uuid(),'entry','approve','Aprobación independiente',
         support,'lab','lab','{}',plan,moves,'{}');
END $$;

CREATE FUNCTION pg_temp.denegar_rep(co text,doc text,data jsonb) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 PERFORM public.rebuild_next_rep_plan(co,2027,doc,data);
 RAISE EXCEPTION 'Se aceptó un pago inconsistente en enero';
EXCEPTION WHEN invalid_parameter_value THEN NULL;
END $$;

-- Probar la decisión autorizada del año nuevo cuando está instalada la RPC
-- de aplicaciones. Cada solicitud debe devolver el mismo acuse al reintentar.
CREATE FUNCTION pg_temp.aplicar_rep(co text,prep uuid,reviewer uuid,plan jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
 base jsonb; x jsonb; cmd jsonb; choice jsonb; result jsonb; bank jsonb:=plan#>'{payment,bank}'; proof uuid;
BEGIN
 SELECT id INTO STRICT proof FROM public.fiscal_evidence WHERE company_id=co AND month=202701;
 SET LOCAL ROLE authenticated;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',prep,'role','authenticated')::text,true);
 x:=public.exercise_next(co,2027,'list');
 base:=jsonb_build_object('generation',x->'generation','book',x->'book','revision',x->'revision','digest',x->'digest');
 choice:=jsonb_build_object('statement',bank->'statement','version',bank->'version','line',bank->'line','rep',plan#>'{payment,rep,id}');
 BEGIN
   PERFORM public.exercise_next(co,2027,'preview',base||jsonb_build_object('choice',choice||'{"amount":"0.01"}'));
   RAISE EXCEPTION 'Se aceptó el importe del navegador';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 result:=public.exercise_next(co,2027,'preview',base||jsonb_build_object('choice',choice));
 IF coalesce(result->'detail',result->'plan',result) IS DISTINCT FROM plan THEN RAISE EXCEPTION 'Cálculo de vista previa alterado'; END IF;
 cmd:=base||jsonb_build_object('kind','entry','request',gen_random_uuid(),'reason','Validación de enero simulada',
     'choice',choice,'document',proof);
 result:=public.exercise_next(co,2027,'prepare',cmd);
 IF result IS DISTINCT FROM public.exercise_next(co,2027,'prepare',cmd) THEN RAISE EXCEPTION 'Se duplicó la propuesta'; END IF;
 x:=public.exercise_next(co,2027,'list');
 cmd:=jsonb_build_object('generation',x->'generation','book',x->'book','revision',x->'revision','digest',x->'digest',
    'packet',x#>'{pending,packet}','reason','Revisión independiente de enero','request',gen_random_uuid());
 BEGIN
   PERFORM public.exercise_next(co,2027,'approve',cmd);
   RAISE EXCEPTION 'Autoaprobación permitida';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reviewer,'role','authenticated')::text,true);
 x:=public.exercise_next(co,2027,'list');
 IF x#>'{pending,detail}' IS DISTINCT FROM plan THEN RAISE EXCEPTION 'Las propuestas de ambos perfiles difieren'; END IF;
 BEGIN
   RESET ROLE;
   UPDATE public.cfdi_documents SET xml_raw=xml_raw||' ' WHERE company_id=co AND id=plan#>>'{payment,rep,id}';
   SET LOCAL ROLE authenticated;
   PERFORM public.exercise_next(co,2027,'approve',cmd);
   RAISE EXCEPTION 'Se aprobó un REP alterado durante la revisión';
 EXCEPTION WHEN serialization_failure THEN NULL; END;
 result:=public.exercise_next(co,2027,'approve',cmd);
 IF result IS DISTINCT FROM public.exercise_next(co,2027,'approve',cmd) THEN RAISE EXCEPTION 'Se duplicó el pago'; END IF;
 RESET ROLE;
 IF NOT EXISTS(SELECT FROM public.rebuild_next_events e WHERE e.company_id=co AND e.fiscal_year=2027
      AND e.request::text=result->>'request' AND e.actor=reviewer AND e.movements#>>'{0,polizas,origin}'='PAGO_CARTERA')
    THEN RAISE EXCEPTION 'Falta el asiento aprobado por el revisor'; END IF;
 RAISE NOTICE 'RPC de enero comprobada % %',plan#>>'{payment,rep,id}',plan#>>'{payment,bank,currency}';
END $$;
CREATE FUNCTION pg_temp.enero(cur text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
 co text:='ensayo-rep-enero'; prep uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); reviewer uuid:=gen_random_uuid();
 org uuid:=gen_random_uuid(); bank uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid();
 token text:=repeat('b',64); proof text:='sha256:'||repeat('f',64);
 a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid; bank_b uuid:=gen_random_uuid();
 bank_data jsonb:=jsonb_build_object('bankId',bank,'currency',cur,'bank','BASE','last4','0132');
 src jsonb; r public.rebuild_runs; d public.cfdi_documents; ledger jsonb; previous jsonb;
 old_rate numeric:=CASE WHEN cur='USD' THEN 18 ELSE 1 END;
 closing_rate numeric:=CASE WHEN cur='USD' THEN 19 ELSE 1 END;
 paid_rate numeric:=CASE WHEN cur='USD' THEN 20 ELSE 1 END;
 stmt jsonb; path text; rows_data jsonb;
 req uuid; choice jsonb; plan jsonb; state jsonb; choices jsonb; bank_input jsonb;
 invoice record; n int; items jsonb; item jsonb; expected numeric; actual numeric;
BEGIN
 IF EXISTS(SELECT FROM pg_proc p CROSS JOIN unnest(ARRAY['anon','authenticated','service_role','authenticator']) who
    WHERE p.pronamespace='public'::regnamespace AND p.proname LIKE 'rebuild_next_rep_%'
      AND has_function_privilege(who,p.oid,'EXECUTE')) THEN RAISE EXCEPTION 'Acceso directo a un helper'; END IF;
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
 PERFORM public.fiscal_dossier(co,202612,jsonb_build_object('action','upload',
   'pdf',encode(convert_to(E'%PDF-1.4\nControl de pagos simulado\n%%EOF','UTF8'),'base64'),
   'data','{"kind":"support","rfc":"AAA010101AAA","name":"Control.pdf","folio":"S-2026","reason":"Control de pagos inventado",
     "replaces":"","reference":"","paidOn":"","update":0,"surcharge":0,"concepts":[]}'::jsonb));
 PERFORM public.fiscal_dossier(co,202701,jsonb_build_object('action','upload',
   'pdf',encode(convert_to(E'%PDF-1.4\nControl de enero simulado\n%%EOF','UTF8'),'base64'),
   'data','{"kind":"support","rfc":"AAA010101AAA","name":"Enero.pdf","folio":"S-2027","reason":"Control de enero inventado",
     "replaces":"","reference":"","paidOn":"","update":0,"surcharge":0,"concepts":[]}'::jsonb));
 INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,currency) VALUES
   ('bank',co,'102-01-001','Banco','ACTIVO','DEUDORA',3,true,'102.01',cur),
   ('in',co,'205-01-001','Cobros por identificar','PASIVO','ACREEDORA',3,true,'205.01','MXN'),
   ('out',co,'107-01-001','Pagos por identificar','ACTIVO','DEUDORA',3,true,'107.01','MXN'),
   ('sales',co,'401-01-001','Ingresos','INGRESOS','ACREEDORA',3,true,'401.01','MXN'),
   ('cost',co,'601-01-001','Gasto','GASTOS','DEUDORA',3,true,'601.01','MXN'),
   ('client',co,'105-01-001','Cliente','ACTIVO','DEUDORA',3,true,'105.01',cur),
   ('vendor',co,'201-01-001','Proveedor','PASIVO','ACREEDORA',3,true,'201.01',cur),
   ('vat-out',co,'209-01-001','IVA pendiente','PASIVO','ACREEDORA',3,true,'209.01','MXN'),
   ('vat-in',co,'119-01-001','IVA pendiente','ACTIVO','DEUDORA',3,true,'119.01','MXN'),
   ('ret-out',co,'113-01-003','IVA retenido pendiente','ACTIVO','DEUDORA',3,true,'113.01','MXN'),
   ('ret-in',co,'216-02-002','IVA retenido pendiente PPD','PASIVO','ACREEDORA',3,true,'216.10','MXN'),
   ('vat-paid',co,'208-01-001','IVA cobrado','PASIVO','ACREEDORA',3,true,'208.01','MXN'),
   ('vat-credit',co,'118-01-001','IVA acreditable','ACTIVO','DEUDORA',3,true,'118.01','MXN'),
   ('ret-credit',co,'113-01-002','IVA retenido','ACTIVO','DEUDORA',3,true,'113.01','MXN'),
   ('ret-vendor',co,'216-01-002','IVA a pagar','PASIVO','ACREEDORA',3,true,'216.10','MXN'),
   ('held',co,'119-01-002','IVA pendiente de entero','ACTIVO','DEUDORA',3,true,'119.01','MXN'),
   ('capital',co,'305-01-001','Resultado del ejercicio','CAPITAL','ACREEDORA',3,true,'305.01','MXN'),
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
 UPDATE public.rebuild_accounts SET opening=0 WHERE book_id=b AND id=bank_b;
 FOR invoice IN SELECT * FROM (VALUES
    ('sale-1','EMITIDO','AAA010101AAA','BBB010101BBB','sales','client',old_rate,1),
    ('sale-2','EMITIDO','AAA010101AAA','BBB010101BBB','sales','client',paid_rate,2),
    ('purchase-2','RECIBIDO','BBB010101BBB','AAA010101AAA','cost','vendor',old_rate,2))
     v(id,direction,issuer,recipient,operation,party,fx,multiple) LOOP
   INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,folio,emisor_rfc,emisor_nombre,
     receptor_rfc,receptor_nombre,concepto_principal,moneda,tipo_cambio,subtotal,total,iva_trasladado,iva_retenido,
     metodo_pago,status_sat,xml_raw)
   VALUES(invoice.id,co,gen_random_uuid(),'2026-10-01 18:00Z','I',invoice.direction,invoice.id,invoice.issuer,'Prueba emisor',
     invoice.recipient,'Prueba receptor','Operación de ensayo',cur,invoice.fx,50*invoice.multiple,56*invoice.multiple,8*invoice.multiple,2*invoice.multiple,'PPD','VIGENTE','<Prueba/>');
   SELECT jsonb_build_object('id',invoice.id,'operation',op.id,'counter',party.id) INTO STRICT choice
     FROM public.rebuild_accounts op CROSS JOIN public.rebuild_accounts party
     WHERE op.book_id=b AND op.source_id=invoice.operation AND party.book_id=b AND party.source_id=invoice.party;
   PERFORM pg_temp.origen(r,b,public.rebuild_doc_plan(r,b,choice));
 END LOOP;
 INSERT INTO public.rebuild_years(run_id,owner_id,enabled,generation,active_book) VALUES(r.id,actor,true,1,b);
 IF cur='USD' THEN
   plan:=public.rebuild_valuation_plan(r,b,'{"valuation":"2026-12-31","rate":"19"}');
   PERFORM pg_temp.origen(r,b,plan);
 END IF;
 ledger:=public.rebuild_live(public.rebuild_year_book(r.id,b),r.id);
 req:=pg_temp.origen(r,b,public.rebuild_close_rows(ledger)||'{"period":13,"date":"2026-12-31"}','close');
 previous:=public.rebuild_live(public.rebuild_year_book(r.id,b),r.id)||'{"generation":1}'::jsonb;
 INSERT INTO public.rebuild_carry(company_id,fiscal_year,run_id,packet,ledger)
   VALUES(co,2027,r.id,req,public.rebuild_carry_data(previous));
 SELECT x.ledger INTO ledger FROM public.rebuild_next_origin(co,2027) x;
 c:=(ledger->>'book')::uuid;
 PERFORM pg_temp.pago_enero(co,'sale-1','sale-2','cobro-1','2027-01-04',1,paid_rate);
 PERFORM pg_temp.pago_enero(co,'sale-1','sale-2','cobro-2','2027-01-05',2,paid_rate);
 PERFORM pg_temp.pago_enero(co,'purchase-2',NULL,'pago-1','2027-01-06',1,paid_rate);
 PERFORM pg_temp.pago_enero(co,'purchase-2',NULL,'pago-2','2027-01-07',2,paid_rate);
 SELECT * INTO d FROM public.cfdi_documents WHERE id='cobro-1';
 IF public.rebuild_receipt_data(d) IS NULL THEN RAISE EXCEPTION 'REP de enero inválido'; END IF;

 stmt:=jsonb_build_object('org',org,'id',sid,'bankId',bank,'version',1,'status','received','support',proof,
    'currency',cur,'from','2027-01-01','to','2027-01-31');
 path:=public.erp27_receive_bank(token,stmt,true)->>'objectName';
 INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('librecarga-bank',path,'{"mimetype":"application/pdf","size":500}');
 PERFORM public.erp27_receive_bank(token,stmt,false);
 SELECT jsonb_agg(jsonb_build_object('date',make_date(2027,1,k),'reference','LAB-'||k,
     'description','Transferencia','amount',CASE WHEN k<6 THEN 84 ELSE -56 END,'page',1,'id',gen_random_uuid()))
   INTO rows_data FROM generate_series(4,7) k;
 PERFORM public.erp27_receive_bank(token,stmt||jsonb_build_object('version',2,'status','verified','lines',rows_data,
   'opening',0,'closing',56),false);
 IF jsonb_array_length(public.rebuild_next_bank_lines(co,2027)) IS DISTINCT FROM 4 THEN RAISE EXCEPTION 'Faltan líneas bancarias'; END IF;
 state:=public.rebuild_next_rep_terms(co,2027,d,public.rebuild_next_portfolio(co,2027));

 choices:=public.rebuild_next_rep_choices(co,2027);
 IF jsonb_array_length(choices) IS DISTINCT FROM 2 OR choices#>>'{0,id}' IS DISTINCT FROM 'cobro-1'
    OR choices#>>'{1,id}' IS DISTINCT FROM 'pago-1' THEN RAISE EXCEPTION 'Opciones incorrectas %',choices; END IF;
 SELECT x INTO STRICT bank_input FROM jsonb_array_elements(public.rebuild_next_bank_lines(co,2027)) x
    WHERE x->>'date'='2027-01-04';

 PERFORM pg_temp.denegar_rep(co,'cobro-1',bank_input||'{"amount":"84.01"}');
 PERFORM pg_temp.denegar_rep(co,'cobro-1',bank_input||jsonb_build_object('line',gen_random_uuid()));
 PERFORM pg_temp.denegar_rep(co,'pago-1',bank_input);
 PERFORM pg_temp.denegar_rep(co,'cobro-2',bank_input);
 BEGIN
   UPDATE public.cfdi_documents SET xml_raw=replace(xml_raw,'ImporteP="12"','ImporteP="11"') WHERE id='cobro-1';
   PERFORM pg_temp.denegar_rep(co,'cobro-1',bank_input);
   IF jsonb_array_length(public.rebuild_next_rep_choices(co,2027))<>1 THEN RAISE EXCEPTION 'REP alterado visible'; END IF;
   RAISE SQLSTATE 'Z9997';
 EXCEPTION WHEN SQLSTATE 'Z9997' THEN NULL; END;
 FOR n IN 4..7 LOOP
   SELECT * INTO STRICT d FROM public.cfdi_documents WHERE company_id=co AND fecha_pago=make_date(2027,1,n)::text;
   SELECT x INTO STRICT bank_input FROM jsonb_array_elements(public.rebuild_next_bank_lines(co,2027)) x
     WHERE x->>'date'=make_date(2027,1,n)::text;
   IF NOT EXISTS(SELECT FROM jsonb_array_elements(public.rebuild_next_rep_choices(co,2027)) x
      WHERE x->>'id'=d.id AND x->>'uuid'=d.uuid AND (x->>'incoming')::boolean=(n<6)
        AND x->>'date'=d.fecha_pago AND x->>'currency'=cur AND (x->>'rate')::numeric=paid_rate
        AND (x->>'amount')::numeric=abs((bank_input->>'amount')::numeric))
      THEN RAISE EXCEPTION 'Faltó una opción elegible %',n; END IF;
   plan:=public.rebuild_next_rep_plan(co,2027,d.id,bank_input);
   items:=plan#>'{payment,items}';
   IF plan IS DISTINCT FROM public.rebuild_next_rep_plan(co,2027,d.id,bank_input)
     OR plan#>'{payment,bank}' IS DISTINCT FROM bank_input OR plan->>'date' IS DISTINCT FROM d.fecha_pago
     OR plan#>>'{payment,rep,hash}' IS DISTINCT FROM public.rebuild_doc_digest(d)
     OR jsonb_array_length(items) IS DISTINCT FROM (CASE WHEN n<6 THEN 2 ELSE 1 END)
     OR (plan#>>'{payment,fx}')::numeric IS DISTINCT FROM
       (CASE WHEN cur='MXN' THEN 0 WHEN n<6 THEN 78 ELSE -44 END)
     OR (plan#>>'{lines,0,rate}')::numeric IS DISTINCT FROM paid_rate
     OR (plan#>>'{lines,1,rate}')::numeric IS DISTINCT FROM closing_rate
     OR EXISTS(SELECT FROM jsonb_array_elements(plan->'lines') l
       HAVING count(*)<>count(DISTINCT l->>'account') OR sum((l->>'debit')::numeric)<>sum((l->>'credit')::numeric)
         OR count(*) FILTER(WHERE l->'account'=bank_input->'account')<>1)
     OR EXISTS(SELECT FROM jsonb_array_elements(plan->'lines') l WHERE
       round((l->>'nominal')::numeric*(l->>'rate')::numeric,2)<>(l->>'debit')::numeric+(l->>'credit')::numeric)
     THEN RAISE EXCEPTION 'Aplicación incorrecta % %',cur,n; END IF;
   FOR item IN SELECT x FROM jsonb_array_elements(items) x LOOP
     expected:=CASE WHEN (item->>'amount')::numeric=28 OR n>=6 THEN old_rate ELSE paid_rate END;
     IF (item->>'historicalRate')::numeric IS DISTINCT FROM expected
       OR (item->>'bookRate')::numeric IS DISTINCT FROM closing_rate
       OR (item->>'partial')::int IS DISTINCT FROM 1+n%2
       OR (item->>'before')::numeric IS DISTINCT FROM (item->>'amount')::numeric*(2-n%2)
       OR (item->>'after')::numeric IS DISTINCT FROM (item->>'amount')::numeric*(1-n%2)
       OR (item->>'bookAmount')::numeric IS DISTINCT FROM (item->>'amount')::numeric*closing_rate
       OR (item->>'historicalAmount')::numeric IS DISTINCT FROM (item->>'amount')::numeric*expected
       OR (item->>'paidMxn')::numeric IS DISTINCT FROM (item->>'amount')::numeric*paid_rate
       OR (item->>'bookVat')::numeric IS DISTINCT FROM (item->>'amount')::numeric/28*4*expected
       OR (item->>'bookWithheldVat')::numeric IS DISTINCT FROM (item->>'amount')::numeric/28*expected
       OR (item->>'vat')::numeric IS DISTINCT FROM (item->>'amount')::numeric/28*4*paid_rate
       OR (item->>'withheldVat')::numeric IS DISTINCT FROM (item->>'amount')::numeric/28*paid_rate
       THEN RAISE EXCEPTION 'Se confundió el valor histórico con el de cierre %',n; END IF;
   END LOOP;
   IF n>=6 THEN
      SELECT coalesce(sum((x->>'debit')::numeric),0) INTO actual FROM jsonb_array_elements(plan->'lines') x
       JOIN jsonb_array_elements(ledger->'accounts') acct ON acct->'id'=x->'account'
       WHERE acct->>'code'='119-01-002';
      IF actual<>2*paid_rate THEN RAISE EXCEPTION 'Se acreditó prematuramente la retención'; END IF;
   END IF;
   IF position('bankLines' IN pg_get_functiondef('public.exercise_next(text,integer,text,jsonb)'::regprocedure))>0 THEN
     PERFORM pg_temp.aplicar_rep(co,prep,reviewer,plan);
   ELSE
     PERFORM pg_temp.registra_enero(co,c,plan);
   END IF;
   PERFORM pg_temp.denegar_rep(co,d.id,bank_input);
   IF public.rebuild_next_rep_changed(co,2027)
      OR jsonb_array_length(public.rebuild_next_bank_lines(co,2027))<>7-n
      OR public.rebuild_next_portfolio_issue(co,2027) IS NOT NULL
      THEN RAISE EXCEPTION 'Inconsistencia después de registrar la parcialidad %',n; END IF;
   IF n=4 THEN
     BEGIN
       UPDATE public.cfdi_documents SET status_sat='CANCELADO' WHERE id=d.id;
       IF NOT public.rebuild_next_rep_changed(co,2027) OR public.rebuild_next_rep_choices(co,2027)<>'[]'
         THEN RAISE EXCEPTION 'Se ignoró la cancelación del REP contabilizado'; END IF;
       RAISE SQLSTATE 'Z9997';
     EXCEPTION WHEN SQLSTATE 'Z9997' THEN NULL; END;
   END IF;
 END LOOP;
 IF public.rebuild_next_rep_choices(co,2027)<>'[]' OR EXISTS(
    SELECT FROM jsonb_array_elements(public.rebuild_next_portfolio(co,2027)) x
    WHERE (x->>'balance')::numeric<>0 OR (x->>'bookBalance')::numeric<>0 OR (x->>'partial')::int<>2)
   OR public.rebuild_live(public.rebuild_year_book(r.id,b),r.id)||'{"generation":1}'::jsonb IS DISTINCT FROM previous
   THEN RAISE EXCEPTION 'Se alteró el año cerrado o quedó saldo pendiente'; END IF;
 SELECT sum((m->>'cargo')::numeric-(m->>'abono')::numeric) INTO actual FROM public.rebuild_next_events e
   CROSS JOIN LATERAL jsonb_array_elements(e.movements) m
   WHERE e.company_id=co AND e.step='approve' AND m->'account_id'=bank_input->'account';
 IF actual IS DISTINCT FROM (56*paid_rate) THEN RAISE EXCEPTION 'Movimiento bancario duplicado'; END IF;
 RAISE NOTICE 'Enero %. Dos cobros agrupados, dos pagos, tres facturas liquidadas y banco por % MXN.',cur,actual;
END $$;
DO $$
BEGIN
 BEGIN
   PERFORM pg_temp.enero('MXN');
   RAISE SQLSTATE 'Z9998';
 EXCEPTION WHEN SQLSTATE 'Z9998' THEN NULL; END;
 PERFORM pg_temp.enero('USD');
END $$;
ROLLBACK;
