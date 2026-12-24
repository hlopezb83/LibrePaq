-- Un pago, dos documentos del mismo tercero y una sola línea conciliada.
-- Sin firmas ni archivos reales. Usar únicamente el laboratorio local.
BEGIN;
CREATE FUNCTION pg_temp.pago_doble(co text,invoice1 text,invoice2 text,rep_id text,paid_on date,
    installment int,fx numeric) RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
 first_doc public.cfdi_documents; d public.cfdi_documents; payment uuid:=gen_random_uuid();
 drs jsonb:='[]'; related text:=''; n int; applied int; due int; source text; base int;
BEGIN
 SELECT * INTO STRICT first_doc FROM public.cfdi_documents WHERE company_id=co AND id=invoice1;
 FOR n IN 1..2 LOOP
   SELECT * INTO STRICT d FROM public.cfdi_documents WHERE company_id=co AND id=CASE WHEN n=1 THEN invoice1 ELSE invoice2 END;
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
    <p:Pago FechaPago="%sT12:00:00" FormaDePagoP="03" MonedaP="%s" TipoCambioP="%s" Monto="84">%s
    <p:ImpuestosP><p:RetencionesP><p:RetencionP ImpuestoP="002" ImporteP="3"/></p:RetencionesP>
    <p:TrasladosP><p:TrasladoP BaseP="75" ImpuestoP="002" TipoFactorP="Tasa" TasaOCuotaP="0.160000" ImporteP="12"/></p:TrasladosP></p:ImpuestosP>
    </p:Pago></p:Pagos><t:TimbreFiscalDigital UUID="%s"/></cfdi:Complemento></cfdi:Comprobante>$xml$,
    first_doc.emisor_rfc,first_doc.receptor_rfc,round(84*fx,2),round(3*fx,2),round(75*fx,2),round(12*fx,2),
    paid_on,first_doc.moneda,fx,related,payment);
 INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,folio,emisor_rfc,emisor_nombre,
   receptor_rfc,receptor_nombre,concepto_principal,moneda,tipo_cambio,subtotal,total,iva_trasladado,iva_retenido,
   uuid_relacionado,status_sat,xml_raw,related_docs,fecha_pago)
 VALUES(rep_id,co,payment,paid_on+time '18:00','P',first_doc.direction,rep_id,first_doc.emisor_rfc,first_doc.emisor_nombre,
   first_doc.receptor_rfc,first_doc.receptor_nombre,'REP agrupado simulado','MXN',1,round(75*fx,2),round(84*fx,2),
   round(12*fx,2),round(3*fx,2),first_doc.uuid,'VIGENTE',source,drs,paid_on::text);
END $$;

-- La autorización del flujo completo se cubre en la suite anual. Aquí se fija
-- el acuse aprobado para probar el saldo anterior y su traslado a otro libro.
CREATE FUNCTION pg_temp.post_result(r public.rebuild_runs,b uuid,c uuid,plan jsonb) RETURNS void LANGUAGE plpgsql AS $$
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

CREATE FUNCTION pg_temp.reject_payment(r public.rebuild_runs,b uuid,choice jsonb) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 PERFORM public.rebuild_multi_plan(r,b,choice);
 RAISE EXCEPTION 'Se aceptó una aplicación inválida';
EXCEPTION WHEN invalid_parameter_value THEN NULL;
END $$;

CREATE FUNCTION pg_temp.multi_flow(cur text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
 co text:='ensayo-multipago'; actor uuid:=gen_random_uuid(); reviewer uuid:=gen_random_uuid();
 org uuid:=gen_random_uuid(); bank uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid();
 token text:=repeat('b',64); proof text:='sha256:'||repeat('f',64);
 a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid; bank_b uuid:=gen_random_uuid();
 bank_data jsonb:=jsonb_build_object('bankId',bank,'currency',cur,'bank','BASE','last4','0132');
 statement jsonb:=jsonb_build_object('org',org,'bankId',bank,'id',sid,'version',1,'status','received',
    'currency',cur,'from','2026-10-01','to','2026-10-31','support',proof);
 source_rows jsonb; path text; src jsonb; r public.rebuild_runs; d public.cfdi_documents; bad public.cfdi_documents;
 old_rate numeric:=CASE WHEN cur='USD' THEN 18 ELSE 1 END;
 new_rate numeric:=CASE WHEN cur='USD' THEN 19 ELSE 1 END;
 req uuid; cmd jsonb; choice jsonb; plan jsonb; first_plan jsonb; state jsonb;
 invoice record; movement record; n int; dr numeric; cr numeric; probe text; expected numeric; actual numeric;
 checks_history boolean:=position('items' IN pg_get_functiondef(
   'public.rebuild_outstanding(public.rebuild_runs,uuid,text)'::regprocedure))>0;
 old_rate2 numeric:=CASE WHEN cur='USD' THEN 20 ELSE 1 END;
 item jsonb; i int; side int;
BEGIN
 IF EXISTS(SELECT FROM pg_proc p CROSS JOIN unnest(ARRAY['anon','authenticated','service_role']) who
    WHERE p.pronamespace='public'::regnamespace AND (p.proname LIKE 'rebuild_receipt_%' OR p.proname IN ('rebuild_multi_data','rebuild_multi_plan','rebuild_single_receipt_data'))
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
    VALUES(b,bank_b,gen_random_uuid(),'2026-01-01',cur,0,0,0,old_rate,'[]',proof,actor,'approved',reviewer,clock_timestamp(),proof);

 -- El estado nace en el puente. Los saldos de la cuenta se conservan.
 path:=public.erp27_receive_bank(token,statement,true)->>'objectName';
 INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('librecarga-bank',path,'{"mimetype":"application/pdf","size":500}');
 PERFORM public.erp27_receive_bank(token,statement,false);
 SELECT jsonb_agg(jsonb_build_object('id',gen_random_uuid(),'reference','L-'||nro,'page',1,'description','Laboratorio',
     'amount',amount,'date',make_date(2026,10,nro)) ORDER BY nro)
    INTO source_rows FROM (VALUES (10,84),(11,84),(12,-84),(13,-84)) t(nro,amount);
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
     UNION ALL SELECT a,'J'||n,'T'||n,id,cr*new_rate,dr*new_rate,'{}'
      FROM public.rebuild_accounts WHERE book_id=a AND source_id=CASE WHEN dr>0 THEN 'in' ELSE 'out' END;
   PERFORM public.rebuild_allocate(a,b,cmd||jsonb_build_object('request',req,'reason','Aplicación simulada',
     'parts',jsonb_build_array(jsonb_build_object('line',movement.id,'movement','B'||n,'nominal',abs(movement.amount)::text,
       'rate',new_rate::text,'mxn',(abs(movement.amount)*new_rate)::text))),actor);
   PERFORM public.rebuild_review_group(a,b,jsonb_build_object('proposal',req,'decision','approve','evidence',proof),reviewer);
 END LOOP;
 c:=public.rebuild_recover(r,b,a);
 FOR invoice IN SELECT * FROM (VALUES
    ('sale-1','EMITIDO','AAA010101AAA','BBB010101BBB','sales','client',old_rate,1),
    ('sale-2','EMITIDO','AAA010101AAA','BBB010101BBB','sales','client',old_rate2,2),
    ('purchase-1','RECIBIDO','BBB010101BBB','AAA010101AAA','cost','vendor',old_rate,1),
    ('purchase-2','RECIBIDO','BBB010101BBB','AAA010101AAA','cost','vendor',old_rate2,2))
     v(id,direction,issuer,recipient,operation,party,fx,multiple) LOOP
   INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,folio,emisor_rfc,emisor_nombre,
     receptor_rfc,receptor_nombre,concepto_principal,moneda,tipo_cambio,subtotal,total,iva_trasladado,iva_retenido,
     metodo_pago,status_sat,xml_raw)
   VALUES(invoice.id,co,gen_random_uuid(),'2026-10-01 18:00Z','I',invoice.direction,invoice.id,invoice.issuer,'Prueba emisor',
     invoice.recipient,'Prueba receptor','Operación de ensayo',cur,invoice.fx,50*invoice.multiple,56*invoice.multiple,8*invoice.multiple,2*invoice.multiple,'PPD','VIGENTE','<Prueba/>');
   SELECT jsonb_build_object('id',invoice.id,'operation',op.id,'counter',party.id) INTO STRICT choice
     FROM public.rebuild_accounts op CROSS JOIN public.rebuild_accounts party
     WHERE op.book_id=b AND op.source_id=invoice.operation AND party.book_id=b AND party.source_id=invoice.party;
   PERFORM pg_temp.post_result(r,b,c,public.rebuild_doc_plan(r,b,choice));
 END LOOP;
 FOR n IN 10..13 LOOP
   PERFORM pg_temp.pago_doble(co,CASE WHEN n<12 THEN 'sale-1' ELSE 'purchase-1' END,
     CASE WHEN n<12 THEN 'sale-2' ELSE 'purchase-2' END,'rep-'||n,make_date(2026,10,n),1+n%2,new_rate);
 END LOOP;
 SELECT * INTO d FROM public.cfdi_documents WHERE id='rep-10';
 IF public.rebuild_multi_data(d) IS NULL OR public.rebuild_multi_data(d) IS DISTINCT FROM public.rebuild_receipt_data(d)
   THEN RAISE EXCEPTION 'No se leyó el REP agrupado %',cur; END IF;
 choice:=(public.rebuild_receipt_choices(r,b,d)->0)-'label'||jsonb_build_object('id',d.id);
 first_plan:=public.rebuild_multi_plan(r,b,choice);
 -- Alterar una sola relación o sólo los impuestos del pago invalida el conjunto.
 FOREACH probe IN ARRAY ARRAY[
    replace(d.xml_raw,'ImpPagado="56"','ImpPagado="58"'),
    replace(d.xml_raw,'<p:Totales','<p:Pago/><p:Totales'),
    replace(d.xml_raw,'Monto="84"','Monto="83.99"'),
    replace(d.xml_raw,'NumParcialidad="1"','NumParcialidad="2"'),
    replace(d.xml_raw,'ImpuestoDR="002"','ImpuestoDR="003"'),
    replace(d.xml_raw,'TasaOCuotaP="0.160000"','TasaOCuotaP="0.080000"'),
    replace(d.xml_raw,'ImpuestoP="002"','ImpuestoP="001"'),
    replace(d.xml_raw,'ImporteP="3"','ImporteP="2"'),
    replace(d.xml_raw,'TotalRetencionesIVA="','TotalRetencionesIVA="1'),
    replace(d.xml_raw,'FormaDePagoP="03"','FormaDePagoP="01"'),
    replace(d.xml_raw,'FechaPago="2026-10-10','FechaPago="2026-10-12'),
    replace(d.xml_raw,d.uuid_relacionado,gen_random_uuid()::text),
    replace(d.xml_raw,d.uuid,gen_random_uuid()::text),
    replace(d.xml_raw,'EquivalenciaDR="1"','EquivalenciaDR="0.52"'),
    replace(d.xml_raw,'MontoTotalPagos="','MontoTotalPagos="1'),
    '<!DOCTYPE cfdi:Comprobante>'||d.xml_raw,'<Malformado>'
 ] LOOP
   bad:=d; bad.xml_raw:=probe;
   IF public.rebuild_multi_data(bad) IS NOT NULL THEN RAISE EXCEPTION 'XML alterado admitido'; END IF;
 END LOOP;
 bad:=d; bad.related_docs:=jsonb_set(d.related_docs,'{1,impSaldoAnt}','110');
 IF public.rebuild_multi_data(bad) IS NOT NULL THEN RAISE EXCEPTION 'Proyección incompatible'; END IF;
 bad:=d; bad.related_docs:=jsonb_set(d.related_docs,'{1,idDocumento}',d.related_docs#>'{0,idDocumento}');
 bad.xml_raw:=replace(d.xml_raw,lower(d.related_docs#>>'{1,idDocumento}'),d.uuid_relacionado);
 IF public.rebuild_multi_data(bad) IS NOT NULL THEN RAISE EXCEPTION 'UUID de factura duplicado'; END IF;
 bad:=d; bad.status_sat:='CANCELADO';
 IF public.rebuild_receipt_choices(r,b,bad)<>'[]' THEN RAISE EXCEPTION 'REP cancelado'; END IF;
 bad:=d; bad.company_id:='otra';
 IF public.rebuild_receipt_choices(r,b,bad)<>'[]' THEN RAISE EXCEPTION 'Empresa ajena admitida'; END IF;
 bad:=d; bad.iva_trasladado:=0; bad.iva_retenido:=0; bad.subtotal:=bad.total;
 bad.xml_raw:=replace(regexp_replace(regexp_replace(regexp_replace(d.xml_raw,
   '<p:ImpuestosDR>.*?</p:ImpuestosDR>','','g'),'<p:ImpuestosP>.*?</p:ImpuestosP>',''),
   ' TotalRetencionesIVA="[^"]+" TotalTrasladosBaseIVA16="[^"]+" TotalTrasladosImpuestoIVA16="[^"]+"',''),
   'ObjetoImpDR="02"','ObjetoImpDR="01"');
 IF public.rebuild_multi_data(bad) IS NULL THEN RAISE EXCEPTION 'No se leyó la variante sin objeto'; END IF;
 BEGIN
   UPDATE public.cfdi_documents SET status_sat='CANCELADO' WHERE id='sale-2';
   PERFORM pg_temp.reject_payment(r,b,choice);
   RAISE SQLSTATE 'Z9997';
 EXCEPTION WHEN SQLSTATE 'Z9997' THEN NULL; END;
 BEGIN
   UPDATE public.cfdi_documents SET xml_raw=replace(xml_raw,'ImpSaldoAnt="112" ImpPagado="56" ImpSaldoInsoluto="56"',
      'ImpSaldoAnt="111" ImpPagado="56" ImpSaldoInsoluto="55"'),
     related_docs=jsonb_set(jsonb_set(related_docs,'{1,impSaldoAnt}','111'),'{1,impSaldoInsoluto}','55')
     WHERE id='rep-10';
   PERFORM pg_temp.reject_payment(r,b,choice);
   RAISE SQLSTATE 'Z9997';
 EXCEPTION WHEN SQLSTATE 'Z9997' THEN NULL; END;
 IF first_plan IS DISTINCT FROM public.rebuild_multi_plan(r,b,choice) THEN RAISE EXCEPTION 'Cambio residual'; END IF;
 PERFORM pg_temp.reject_payment(r,b,choice||jsonb_build_object('line',gen_random_uuid()));
 PERFORM pg_temp.reject_payment(r,b,choice||'{"clearing":"T9999"}');
 PERFORM pg_temp.reject_payment(r,b,choice||'{"amount":"20"}');
 SELECT * INTO bad FROM public.cfdi_documents WHERE id='rep-11';
 PERFORM pg_temp.reject_payment(r,b,(public.rebuild_receipt_choices(r,b,bad)->0)-'label'||jsonb_build_object('id',bad.id));

 FOR n IN 10..13 LOOP
   IF n%2=1 AND NOT checks_history THEN CONTINUE; END IF;
   SELECT * INTO d FROM public.cfdi_documents WHERE id='rep-'||n;
   choice:=public.rebuild_receipt_choices(r,b,d);
   IF jsonb_array_length(choice)<>1 OR choice#>>'{0,clearing}' IS DISTINCT FROM 'T'||n
     OR choice IS DISTINCT FROM public.rebuild_receipt_choices(r,c,d) THEN RAISE EXCEPTION 'Fallo en selección B/C %',n; END IF;
   choice:=(choice->0)-'label'||jsonb_build_object('id',d.id);
   plan:=public.rebuild_multi_plan(r,b,choice);
   IF position('rebuild_multi_plan' IN pg_get_functiondef('public.rebuild_doc_plan(public.rebuild_runs,uuid,jsonb)'::regprocedure))>0
      AND public.rebuild_doc_plan(r,b,choice) IS DISTINCT FROM plan THEN RAISE EXCEPTION 'Plan distinto en el diario'; END IF;
   side:=CASE WHEN n<12 THEN 1 ELSE -1 END;
   IF plan#>>'{settlement,support}' IS DISTINCT FROM proof OR plan#>>'{settlement,statement}' IS DISTINCT FROM sid::text
     OR plan#>>'{settlement,line}' IS DISTINCT FROM choice->>'line' OR plan#>>'{settlement,kind}' IS DISTINCT FROM 'group'
     OR (plan#>>'{settlement,amount}')::numeric IS DISTINCT FROM 84
     OR (plan#>>'{settlement,paidMxn}')::numeric IS DISTINCT FROM 84*new_rate
     OR (plan#>>'{settlement,fx}')::numeric IS DISTINCT FROM -25*(new_rate-old_rate)*side
     OR jsonb_array_length(plan#>'{settlement,items}') IS DISTINCT FROM 2
     OR plan->'settlement' IS DISTINCT FROM public.rebuild_multi_plan(r,c,choice)->'settlement'
     OR EXISTS(SELECT FROM jsonb_array_elements(plan->'lines') t
       LEFT JOIN public.rebuild_accounts x ON x.book_id=b AND x.id::text=t->>'account' WHERE x.id IS NULL OR x.is_bank)
     OR EXISTS(SELECT FROM jsonb_array_elements(plan->'lines') t HAVING count(*)<>count(DISTINCT t->>'account')
        OR sum((t->>'debit')::numeric)<>sum((t->>'credit')::numeric))
     THEN RAISE EXCEPTION 'Aplicación incorrecta en %',n; END IF;
   IF cur='USD' AND ((plan#>>'{lines,0,rate}')::numeric IS DISTINCT FROM 19 OR
      (plan#>>'{lines,1,rate}')::numeric IS DISTINCT FROM 19.33333333 OR
      (SELECT count(*) FROM jsonb_array_elements(plan->'lines') t WHERE t ? 'nominal')<>2
      OR EXISTS(SELECT FROM jsonb_array_elements(plan->'lines') t WHERE t ? 'nominal' AND
       round((t->>'nominal')::numeric*(t->>'rate')::numeric,2)<>(t->>'debit')::numeric+(t->>'credit')::numeric))
     THEN RAISE EXCEPTION 'Paridades confundidas'; END IF;
   FOR i IN 1..2 LOOP
     item:=(plan#>'{settlement,items}')->(i-1); expected:=CASE WHEN i=1 THEN old_rate ELSE old_rate2 END;
     IF upper(item->>'invoice') IS DISTINCT FROM d.related_docs->(i-1)->>'idDocumento'
       OR (item->>'before')::numeric IS DISTINCT FROM 28*i*(2-n%2)
       OR (item->>'after')::numeric IS DISTINCT FROM 28*i*(1-n%2)
       OR (item->>'partial')::int IS DISTINCT FROM 1+n%2
       OR (item->>'bookRate')::numeric IS DISTINCT FROM expected
       OR (item->>'amount')::numeric IS DISTINCT FROM 28*i
       OR (item->>'bookAmount')::numeric IS DISTINCT FROM 28*i*expected
       OR (item->>'paidMxn')::numeric IS DISTINCT FROM 28*i*new_rate
       OR (item->>'fx')::numeric IS DISTINCT FROM 25*i*(new_rate-expected)*side
       OR (item->>'vat')::numeric IS DISTINCT FROM 4*i*new_rate
       OR (item->>'bookVat')::numeric IS DISTINCT FROM 4*i*expected
       OR (item->>'withheldVat')::numeric IS DISTINCT FROM i*new_rate
       OR (item->>'bookWithheldVat')::numeric IS DISTINCT FROM i*expected
       THEN RAISE EXCEPTION 'Desglose incorrecto % %',n,i; END IF;
   END LOOP;
   FOR probe,expected IN SELECT * FROM (VALUES
     ('in',CASE WHEN n<12 THEN 84*new_rate ELSE 0 END),('out',CASE WHEN n>=12 THEN -84*new_rate ELSE 0 END),
     ('client',CASE WHEN n<12 THEN -28*(old_rate+2*old_rate2) ELSE 0 END),
     ('vendor',CASE WHEN n>=12 THEN 28*(old_rate+2*old_rate2) ELSE 0 END),
     ('vat-out',CASE WHEN n<12 THEN 4*(old_rate+2*old_rate2) ELSE 0 END),
     ('vat-in',CASE WHEN n>=12 THEN -4*(old_rate+2*old_rate2) ELSE 0 END),
     ('ret-out',CASE WHEN n<12 THEN -(old_rate+2*old_rate2) ELSE 0 END),
     ('ret-in',CASE WHEN n>=12 THEN old_rate+2*old_rate2 ELSE 0 END),
     ('vat-paid',CASE WHEN n<12 THEN -12*new_rate ELSE 0 END),('vat-credit',CASE WHEN n>=12 THEN 9*new_rate ELSE 0 END),
     ('ret-credit',CASE WHEN n<12 THEN 3*new_rate ELSE 0 END),('ret-vendor',CASE WHEN n>=12 THEN -3*new_rate ELSE 0 END),
     ('held',CASE WHEN n>=12 THEN 3*new_rate ELSE 0 END),
     ('gain',CASE WHEN n<12 THEN -25 ELSE -50 END*(new_rate-old_rate)),
     ('loss',CASE WHEN n<12 THEN 50 ELSE 25 END*(new_rate-old_rate))
   ) t(key,net) LOOP
     SELECT coalesce(sum((t->>'debit')::numeric-(t->>'credit')::numeric),0) INTO actual
       FROM jsonb_array_elements(plan->'lines') t JOIN public.rebuild_accounts x ON x.id::text=t->>'account'
       WHERE x.source_id=probe;
     IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Partida incorrecta % % %',probe,expected,actual; END IF;
   END LOOP;
   PERFORM pg_temp.post_result(r,b,c,plan);
   IF NOT public.rebuild_receipt_recoverable(r,a,b) OR public.rebuild_receipt_choices(r,b,d)<>'[]'
     OR public.rebuild_receipt_choices(r,c,d)<>'[]' THEN RAISE EXCEPTION 'No se respetó la conciliación'; END IF;
   PERFORM pg_temp.reject_payment(r,b,choice);
   IF checks_history THEN
     FOR item IN SELECT x FROM jsonb_array_elements(plan#>'{settlement,items}') x LOOP
       state:=public.rebuild_outstanding(r,c,item->>'invoice');
       IF (state->>'balance')::numeric IS DISTINCT FROM (item->>'after')::numeric
         OR (state->>'bookBalance')::numeric IS DISTINCT FROM (item->>'after')::numeric*(item->>'bookRate')::numeric
         OR (state->>'paymentCount')::int IS DISTINCT FROM (item->>'partial')::int THEN
         RAISE EXCEPTION 'Saldo incorrecto tras el pago agrupado'; END IF;
     END LOOP;
   END IF;
   BEGIN
     PERFORM pg_temp.post_result(r,b,c,plan-'source');
     RAISE EXCEPTION 'Se duplicó una aplicación con otro documento';
   EXCEPTION WHEN unique_violation THEN
     IF position('rebuild_settlement_line_once' IN SQLERRM)=0 THEN RAISE; END IF;
   END;
 END LOOP;
 RAISE NOTICE 'REP agrupado % verificado en B/C. Historial 39=%',cur,checks_history;
END $$;
DO $$
BEGIN
 BEGIN
   PERFORM pg_temp.multi_flow('MXN');
   RAISE SQLSTATE 'Z9998';
 EXCEPTION WHEN SQLSTATE 'Z9998' THEN NULL; END;
 PERFORM pg_temp.multi_flow('USD');
END $$;
ROLLBACK;
