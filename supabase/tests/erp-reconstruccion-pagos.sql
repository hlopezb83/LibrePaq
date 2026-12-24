-- Pruebas de complementos de pagos en una sola transacción local.
BEGIN;
-- Generador para laboratorio, sin firmas ni valor fiscal.
CREATE FUNCTION pg_temp.seed_rep(co text, invoice text, payment text, paid_on date, partial_no int,
  prior_balance numeric, amount numeric, fx numeric, base numeric, vat numeric, withheld numeric)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
 i public.cfdi_documents; ref uuid:=gen_random_uuid(); rep text; dr jsonb;
 transfers text:=''; retention text:=''; totals text:=''; detail_tax text:=''; payment_tax text:='';
BEGIN
 SELECT * INTO STRICT i FROM public.cfdi_documents WHERE company_id=co AND id=invoice;
 IF withheld>0 THEN
    retention:=format('<p:RetencionesDR><p:RetencionDR BaseDR="%s" ImpuestoDR="002" TipoFactorDR="Tasa" TasaOCuotaDR="0.040000" ImporteDR="%s"/></p:RetencionesDR>',base,withheld);
    payment_tax:=format('<p:RetencionesP><p:RetencionP ImpuestoP="002" ImporteP="%s"/></p:RetencionesP>',withheld);
    totals:=format(' TotalRetencionesIVA="%s"',round(withheld*fx,2));
 END IF;
 IF vat>0 THEN
    transfers:=format('<p:TrasladosDR><p:TrasladoDR BaseDR="%s" ImpuestoDR="002" TipoFactorDR="Tasa" TasaOCuotaDR="0.160000" ImporteDR="%s"/></p:TrasladosDR>',base,vat);
    detail_tax:='<p:ImpuestosDR>'||retention||transfers||'</p:ImpuestosDR>';
    payment_tax:='<p:ImpuestosP>'||payment_tax||replace(transfers,'DR','P')||'</p:ImpuestosP>';
    totals:=totals||format(' TotalTrasladosBaseIVA16="%s" TotalTrasladosImpuestoIVA16="%s"',round(base*fx,2),round(vat*fx,2));
 END IF;
 rep:=format($xml$<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:p="http://www.sat.gob.mx/Pagos20" xmlns:t="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" TipoDeComprobante="P" Total="0" SubTotal="0" Moneda="XXX">
   <cfdi:Emisor Rfc="%s"/><cfdi:Receptor Rfc="%s"/><cfdi:Complemento>
   <p:Pagos Version="2.0"><p:Totales MontoTotalPagos="%s"%s/>
   <p:Pago FechaPago="%sT12:00:00" FormaDePagoP="03" MonedaP="%s" TipoCambioP="%s" Monto="%s">
   <p:DoctoRelacionado IdDocumento="%s" MonedaDR="%s" EquivalenciaDR="1" NumParcialidad="%s" ImpSaldoAnt="%s" ImpPagado="%s" ImpSaldoInsoluto="%s" ObjetoImpDR="%s">%s</p:DoctoRelacionado>
   %s</p:Pago></p:Pagos><t:TimbreFiscalDigital UUID="%s"/></cfdi:Complemento></cfdi:Comprobante>$xml$,
   i.emisor_rfc,i.receptor_rfc,round(amount*fx,2),totals,paid_on,i.moneda,fx,amount,
   i.uuid,i.moneda,partial_no,prior_balance,amount,prior_balance-amount,CASE WHEN vat>0 THEN '02' ELSE '01' END,detail_tax,payment_tax,ref);
 dr:=jsonb_build_object('idDocumento',upper(i.uuid),'monedaDr',i.moneda,'equivalenciaDr',1,'numParcialidad',partial_no,
    'impSaldoAnt',prior_balance,'impPagado',amount,'impSaldoInsoluto',prior_balance-amount,'fechaPago',paid_on);
 IF i.moneda='USD' THEN dr:=dr||jsonb_build_object('pagoMoneda','USD','pagoTipoCambio',fx); END IF;
 INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,folio,emisor_rfc,emisor_nombre,
   receptor_rfc,receptor_nombre,concepto_principal,moneda,tipo_cambio,subtotal,total,iva_trasladado,iva_retenido,
   uuid_relacionado,status_sat,xml_raw,related_docs,fecha_pago)
 VALUES(payment,co,ref,paid_on+time '18:00','P',i.direction,payment,i.emisor_rfc,i.emisor_nombre,i.receptor_rfc,
   i.receptor_nombre,'REP simulado','MXN',1,round(base*fx,2),round(amount*fx,2),round(vat*fx,2),round(withheld*fx,2),
   i.uuid,'VIGENTE',rep,jsonb_build_array(dr),paid_on::text);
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
 PERFORM public.rebuild_receipt_plan(r,b,choice);
 RAISE EXCEPTION 'Se aceptó una aplicación inválida';
EXCEPTION WHEN invalid_parameter_value THEN NULL;
END $$;

CREATE FUNCTION pg_temp.receipt_flow(cur text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
 co text:='ensayo-pagos'; actor uuid:=gen_random_uuid(); reviewer uuid:=gen_random_uuid();
 org uuid:=gen_random_uuid(); bank uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid();
 token text:=repeat('b',64); proof text:='sha256:'||repeat('f',64);
 a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid; bank_b uuid:=gen_random_uuid();
 bank_data jsonb:=jsonb_build_object('bankId',bank,'currency',cur,'bank','BASE','last4','0132');
 statement jsonb:=jsonb_build_object('org',org,'bankId',bank,'id',sid,'version',1,'status','received',
    'currency',cur,'from','2026-10-01','to','2026-10-31','support',proof);
 source_rows jsonb; path text; src jsonb; r public.rebuild_runs; d public.cfdi_documents; bad public.cfdi_documents;
 old_rate numeric:=CASE WHEN cur='USD' THEN 18 ELSE 1 END;
 new_rate numeric:=CASE WHEN cur='USD' THEN 19 ELSE 1 END;
 req uuid; cmd jsonb; choice jsonb; plan jsonb; related_id text; state jsonb;
 invoice record; movement record; n int; dr numeric; cr numeric; probe text; expected numeric; actual numeric;
BEGIN
 IF EXISTS(SELECT FROM pg_proc p CROSS JOIN unnest(ARRAY['anon','authenticated','service_role']) who
    WHERE p.pronamespace='public'::regnamespace AND p.proname LIKE 'rebuild_receipt_%'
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
    INTO source_rows FROM (VALUES (10,56),(11,56),(12,-112),(13,10)) t(nro,amount);
 PERFORM public.erp27_receive_bank(token,statement||jsonb_build_object('version',2,'status','verified','lines',source_rows,
    'opening',0,'closing',10),false);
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
    ('sale','EMITIDO','AAA010101AAA','BBB010101BBB','sales','client'),
    ('purchase','RECIBIDO','BBB010101BBB','AAA010101AAA','cost','vendor')) v(id,direction,issuer,recipient,operation,party) LOOP
   INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,folio,emisor_rfc,emisor_nombre,
     receptor_rfc,receptor_nombre,concepto_principal,moneda,tipo_cambio,subtotal,total,iva_trasladado,iva_retenido,
     metodo_pago,status_sat,xml_raw)
   VALUES(invoice.id,co,gen_random_uuid(),'2026-10-01 18:00Z','I',invoice.direction,invoice.id,invoice.issuer,'Prueba emisor',
     invoice.recipient,'Prueba receptor','Operación de ensayo',cur,old_rate,100,112,16,4,'PPD','VIGENTE','<Prueba/>');
   SELECT jsonb_build_object('id',invoice.id,'operation',op.id,'counter',party.id) INTO STRICT choice
     FROM public.rebuild_accounts op CROSS JOIN public.rebuild_accounts party
     WHERE op.book_id=b AND op.source_id=invoice.operation AND party.book_id=b AND party.source_id=invoice.party;
   PERFORM pg_temp.post_result(r,b,c,public.rebuild_doc_plan(r,b,choice));
 END LOOP;
 PERFORM pg_temp.seed_rep(co,'sale','rep-10','2026-10-10',1,112,56,new_rate,50,8,2);
 PERFORM pg_temp.seed_rep(co,'sale','rep-11','2026-10-11',2,56,56,new_rate,50,8,2);
 PERFORM pg_temp.seed_rep(co,'purchase','rep-12','2026-10-12',1,112,112,new_rate,100,16,4);
 SELECT * INTO d FROM public.cfdi_documents WHERE id='rep-10';
 IF public.rebuild_receipt_data(d) IS NULL THEN RAISE EXCEPTION 'No se leyó el REP %',cur; END IF;
 -- La fecha de cobro y su aplicación tienen que proceder de las dos fuentes.
 FOREACH probe IN ARRAY ARRAY[
   replace(d.xml_raw,'ImpPagado="56"','ImpPagado="58"'),
   replace(d.xml_raw,'<p:Totales','<p:Pago/><p:Totales'),
   replace(d.xml_raw,'<p:DoctoRelacionado ','<p:DoctoRelacionado/><p:DoctoRelacionado '),
   replace(d.xml_raw,'ImpuestoDR="002"','ImpuestoDR="003"'),
   replace(d.xml_raw,'TasaOCuotaP="0.160000"','TasaOCuotaP="0.080000"'),
   replace(d.xml_raw,'ImpuestoP="002"','ImpuestoP="001"'),
   replace(d.xml_raw,' TasaOCuotaDR="0.040000"',' TasaOCuotaDR="0.080000"'),
   replace(d.xml_raw,'FormaDePagoP="03"','FormaDePagoP="01"'),
   replace(d.xml_raw,'FechaPago="2026-10-10','FechaPago="2026-10-12'),
   replace(d.xml_raw,d.uuid_relacionado,gen_random_uuid()::text),
   replace(d.xml_raw,d.uuid,gen_random_uuid()::text),
   replace(d.xml_raw,'EquivalenciaDR="1"','EquivalenciaDR="0.52"'),
   replace(d.xml_raw,'MontoTotalPagos="','MontoTotalPagos="1'),
   '<!DOCTYPE cfdi:Comprobante>'||d.xml_raw,'<Malformado>'
 ] LOOP
   bad:=d; bad.xml_raw:=probe;
   IF public.rebuild_receipt_data(bad) IS NOT NULL THEN RAISE EXCEPTION 'XML alterado admitido, %',probe; END IF;
 END LOOP;
 bad:=d; bad.related_docs:=jsonb_set(d.related_docs,'{0,impSaldoAnt}','150');
 IF public.rebuild_receipt_data(bad) IS NOT NULL THEN RAISE EXCEPTION 'Proyección manipulada'; END IF;
 bad:=d; bad.status_sat:='CANCELADO';
 IF public.rebuild_receipt_choices(r,b,bad)<>'[]' THEN RAISE EXCEPTION 'REP cancelado'; END IF;
 bad:=d; bad.company_id:='otra';
 IF public.rebuild_receipt_choices(r,b,bad)<>'[]' THEN RAISE EXCEPTION 'Empresa ajena admitida'; END IF;
 -- Pago sin IVA. En una factura PUE se usa la fecha del CFDI y el monto del banco.
 PERFORM pg_temp.seed_rep(co,'sale','sin-iva','2026-10-13',1,10,10,new_rate,10,0,0);
 SELECT * INTO bad FROM public.cfdi_documents WHERE id='sin-iva';
 IF public.rebuild_receipt_data(bad) IS NULL THEN RAISE EXCEPTION 'Pago sin IVA ilegible'; END IF;
 bad.tipo_comprobante:='I'; bad.metodo_pago:='PUE'; bad.moneda:=cur; bad.tipo_cambio:=new_rate; bad.total:=10;
 choice:=public.rebuild_receipt_choices(r,b,bad)->0;
 IF choice->>'clearing' IS DISTINCT FROM 'T13'
    OR public.rebuild_receipt_bank(r,b,bad,choice-'label'||jsonb_build_object('id',bad.id))->>'journal' IS DISTINCT FROM 'J13'
    THEN RAISE EXCEPTION 'No se seleccionó la línea para PUE'; END IF;
 bad.total:=10.01;
 IF public.rebuild_receipt_choices(r,b,bad)<>'[]' THEN RAISE EXCEPTION 'Se aceptó un centavo de diferencia'; END IF;
 -- No aceptar una segunda parcialidad antes de la primera o un auxiliar de cartera mapeado como transitorio.
 SELECT * INTO bad FROM public.cfdi_documents WHERE id='rep-11';
 choice:=(public.rebuild_receipt_choices(r,b,bad)->0)-'label'||jsonb_build_object('id',bad.id);
 PERFORM pg_temp.reject_payment(r,b,choice);
 BEGIN
   INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,'role:receivable','in');
   IF public.rebuild_receipt_choices(r,b,d)<>'[]' THEN RAISE EXCEPTION 'Aceptó cartera como auxiliar transitorio'; END IF;
   RAISE SQLSTATE 'Z9997';
 EXCEPTION WHEN SQLSTATE 'Z9997' THEN NULL; END;
 BEGIN
   DELETE FROM storage.objects WHERE bucket_id='librecarga-bank' AND name=path;
   IF public.rebuild_receipt_choices(r,b,d)<>'[]' THEN RAISE EXCEPTION 'Aceptó un documento desaparecido'; END IF;
   RAISE SQLSTATE 'Z9997';
 EXCEPTION WHEN SQLSTATE 'Z9997' THEN NULL; END;
 -- Una nota anterior reduce el importe exigible sin consumir una parcialidad.
 BEGIN
   PERFORM pg_temp.post_result(r,b,c,jsonb_build_object('date','2026-10-04','settlement',jsonb_build_object(
     'kind','credit','amount','56.00','before','112.00','after','56.00','bookAmount',(56*old_rate)::text,'invoice',d.uuid_relacionado)));
   choice:=(public.rebuild_receipt_choices(r,b,d)->0)-'label'||jsonb_build_object('id',d.id);
   PERFORM pg_temp.reject_payment(r,b,choice);
   PERFORM pg_temp.seed_rep(co,'sale','tras-nota','2026-10-10',1,56,56,new_rate,50,8,2);
   plan:=public.rebuild_receipt_plan(r,b,choice||'{"id":"tras-nota"}');
   IF (plan#>>'{settlement,after}')::numeric IS DISTINCT FROM 0 OR (plan#>>'{settlement,partial}')::int<>1
     THEN RAISE EXCEPTION 'No se respetó la nota anterior'; END IF;
   RAISE SQLSTATE 'Z9997';
 EXCEPTION WHEN SQLSTATE 'Z9997' THEN NULL; END;
 -- Dos cobros y un pago. La misma evidencia sirve en C con nuevas identidades.
 FOR n IN 10..12 LOOP
   SELECT * INTO d FROM public.cfdi_documents WHERE id='rep-'||n;
   choice:=public.rebuild_receipt_choices(r,b,d);
   IF jsonb_array_length(choice)<>1 OR choice#>>'{0,clearing}' IS DISTINCT FROM 'T'||n
     OR choice IS DISTINCT FROM public.rebuild_receipt_choices(r,c,d) THEN RAISE EXCEPTION 'Fallo en selección B/C %',n; END IF;
   choice:=(choice->0)-'label'||jsonb_build_object('id',d.id);
   PERFORM pg_temp.reject_payment(r,b,choice||jsonb_build_object('line',gen_random_uuid()));
   PERFORM pg_temp.reject_payment(r,b,choice||'{"clearing":"T99"}');
   PERFORM pg_temp.reject_payment(r,b,choice||'{"rate":"500"}');
   plan:=public.rebuild_receipt_plan(r,b,choice);
   IF plan IS DISTINCT FROM public.rebuild_receipt_plan(r,b,choice)
     OR plan#>>'{settlement,support}' IS DISTINCT FROM proof OR plan#>>'{settlement,statement}' IS DISTINCT FROM sid::text
     OR plan#>>'{settlement,line}' IS DISTINCT FROM choice->>'line' OR plan#>>'{settlement,kind}'<>'payment'
     OR (plan#>>'{settlement,partial}')::int<>(CASE WHEN n=11 THEN 2 ELSE 1 END)
     OR (plan#>>'{settlement,after}')::numeric<>(CASE WHEN n=10 THEN 56 ELSE 0 END)
     OR (plan#>>'{settlement,fx}')::numeric<>(CASE WHEN n=12 THEN -100 ELSE 50 END)*(new_rate-old_rate)
     OR plan->'settlement' IS DISTINCT FROM public.rebuild_receipt_plan(r,c,choice)->'settlement'
     OR EXISTS(SELECT FROM jsonb_array_elements(plan->'lines') t
       LEFT JOIN public.rebuild_accounts x ON x.book_id=b AND x.id::text=t->>'account' WHERE x.id IS NULL OR x.is_bank)
     OR EXISTS(SELECT FROM jsonb_array_elements(public.rebuild_receipt_plan(r,c,choice)->'lines') t
       LEFT JOIN public.rebuild_accounts x ON x.book_id=c AND x.id::text=t->>'account' WHERE x.id IS NULL OR x.is_bank)
     THEN RAISE EXCEPTION 'Aplicación incorrecta en %',n; END IF;
   IF cur='USD' AND ((plan#>>'{lines,0,rate}')::numeric IS DISTINCT FROM new_rate OR
      (plan#>>'{lines,1,rate}')::numeric IS DISTINCT FROM old_rate OR
      (SELECT count(*) FROM jsonb_array_elements(plan->'lines') t WHERE t ? 'nominal')<>2) THEN
      RAISE EXCEPTION 'Paridades confundidas'; END IF;
   FOR probe,expected IN SELECT * FROM (VALUES
     ('in',CASE WHEN n<12 THEN 56*new_rate ELSE 0 END),('out',CASE WHEN n=12 THEN -112*new_rate ELSE 0 END),
     ('client',CASE WHEN n<12 THEN -56*old_rate ELSE 0 END),('vendor',CASE WHEN n=12 THEN 112*old_rate ELSE 0 END),
     ('vat-out',CASE WHEN n<12 THEN 8*old_rate ELSE 0 END),('vat-in',CASE WHEN n=12 THEN -16*old_rate ELSE 0 END),
     ('ret-out',CASE WHEN n<12 THEN -2*old_rate ELSE 0 END),('ret-in',CASE WHEN n=12 THEN 4*old_rate ELSE 0 END),
     ('vat-paid',CASE WHEN n<12 THEN -8*new_rate ELSE 0 END),('vat-credit',CASE WHEN n=12 THEN 12*new_rate ELSE 0 END),
     ('ret-credit',CASE WHEN n<12 THEN 2*new_rate ELSE 0 END),('ret-vendor',CASE WHEN n=12 THEN -4*new_rate ELSE 0 END),
     ('held',CASE WHEN n=12 THEN 4*new_rate ELSE 0 END),
     ('gain',CASE WHEN n<12 THEN -50*(new_rate-old_rate) ELSE 0 END),
     ('loss',CASE WHEN n=12 THEN 100*(new_rate-old_rate) ELSE 0 END)
   ) t(key,net) LOOP
     SELECT coalesce(sum((t->>'debit')::numeric-(t->>'credit')::numeric),0) INTO actual
       FROM jsonb_array_elements(plan->'lines') t JOIN public.rebuild_accounts x ON x.id::text=t->>'account'
       WHERE x.source_id=probe;
     IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Partida incorrecta % % %',probe,expected,actual; END IF;
   END LOOP;
   PERFORM pg_temp.post_result(r,b,c,plan);
   IF NOT public.rebuild_receipt_recoverable(r,a,b) OR public.rebuild_receipt_recoverable(r,c,b)
      THEN RAISE EXCEPTION 'No se validó el banco de origen'; END IF;
   BEGIN
     UPDATE public.rebuild_accounts SET source_id='banco-ajeno' WHERE book_id=a AND source_id='bank';
     IF public.rebuild_receipt_recoverable(r,a,b) THEN RAISE EXCEPTION 'Equivalencia falsa con el banco de A'; END IF;
     RAISE SQLSTATE 'Z9997';
   EXCEPTION WHEN SQLSTATE 'Z9997' THEN NULL; END;
   IF public.rebuild_receipt_choices(r,b,d)<>'[]' OR public.rebuild_receipt_choices(r,c,d)<>'[]'
     THEN RAISE EXCEPTION 'La línea se pudo reutilizar'; END IF;
   PERFORM pg_temp.reject_payment(r,b,choice);
   state:=public.rebuild_outstanding(r,c,d.uuid_relacionado);
   IF (state->>'balance')::numeric<>(plan#>>'{settlement,after}')::numeric
      OR (state->>'bookBalance')::numeric<>(state->>'balance')::numeric*old_rate THEN
     RAISE EXCEPTION 'Saldo nominal o histórico incorrecto en C'; END IF;
   BEGIN
     PERFORM pg_temp.post_result(r,b,c,plan-'source');
     RAISE EXCEPTION 'Se duplicó una aplicación con otro documento';
   EXCEPTION WHEN unique_violation THEN
     IF position('rebuild_settlement_line_once' IN SQLERRM)=0 THEN RAISE; END IF;
   END;
 END LOOP;
 RAISE NOTICE 'Pagos % verificados en B/C',cur;
END $$;
DO $$
BEGIN
 BEGIN
   PERFORM pg_temp.receipt_flow('MXN');
   RAISE SQLSTATE 'Z9998';
 EXCEPTION WHEN SQLSTATE 'Z9998' THEN NULL; END;
 PERFORM pg_temp.receipt_flow('USD');
END $$;
ROLLBACK;
