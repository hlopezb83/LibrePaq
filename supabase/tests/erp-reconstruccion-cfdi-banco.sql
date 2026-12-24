-- Comprobantes sintéticos sin certificados ni datos fiscales reales.
BEGIN;
-- FEE_XML_BEGIN
CREATE FUNCTION pg_temp.fee_xml(emisor text,receptor text,folio_uuid text,dt date,montos numeric[],ivas numeric[])
RETURNS text LANGUAGE plpgsql AS $$
DECLARE
 body text:=''; taxes text:=''; net numeric:=0; vat numeric:=0; rate numeric;
 rates numeric[]:='{}'; bases numeric[]:='{}'; sums numeric[]:='{}'; pos int; part text;
BEGIN
 IF array_length(montos,1) IS DISTINCT FROM array_length(ivas,1) OR coalesce(cardinality(montos),0)=0
   THEN RAISE invalid_parameter_value; END IF;
 FOR i IN 1..cardinality(montos) LOOP
   rate:=CASE WHEN ivas[i]=0 THEN 0 WHEN ivas[i]=round(montos[i]*0.16,2) THEN 0.16 ELSE 0.08 END;
   pos:=coalesce(array_position(rates,rate),cardinality(rates)+1);
   rates[pos]:=rate; bases[pos]:=coalesce(bases[pos],0)+montos[i]; sums[pos]:=coalesce(sums[pos],0)+ivas[i];
   net:=net+montos[i]; vat:=vat+ivas[i];
   part:=format('<cfdi:Traslado Base="%s" Impuesto="002" TipoFactor="Tasa" TasaOCuota="%s" Importe="%s"/>',
     round(montos[i],2),round(rate,6),round(ivas[i],2));
   body:=body||format('<cfdi:Concepto ClaveProdServ="84121500" Cantidad="1" ClaveUnidad="E48" Descripcion="Comisión bancaria %s" ValorUnitario="%s" Importe="%s" ObjetoImp="02"><cfdi:Impuestos><cfdi:Traslados>%s</cfdi:Traslados></cfdi:Impuestos></cfdi:Concepto>',
     i,round(montos[i],2),round(montos[i],2),part);
 END LOOP;
 FOR i IN 1..cardinality(rates) LOOP
   taxes:=taxes||format('<cfdi:Traslado Base="%s" Impuesto="002" TipoFactor="Tasa" TasaOCuota="%s" Importe="%s"/>',
     round(bases[i],2),round(rates[i],6),round(sums[i],2));
 END LOOP;
 RETURN format('<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" TipoDeComprobante="I" Serie="B" Folio="100" Fecha="%sT12:00:00" FormaPago="03" MetodoPago="PUE" Moneda="MXN" Exportacion="01" SubTotal="%s" Total="%s" Sello="U0lNVUxBRE8=" LugarExpedicion="64000" NoCertificado="00000000000000000001" Certificado="U0lNVUxBRE8=">
   <cfdi:Emisor Rfc="%s" Nombre="BANCO SIMULADO" RegimenFiscal="601"/>
   <cfdi:Receptor Rfc="%s" Nombre="EMPRESA SIMULADA" DomicilioFiscalReceptor="64000" RegimenFiscalReceptor="601" UsoCFDI="G03"/>
   <cfdi:Conceptos>%s</cfdi:Conceptos>
   <cfdi:Impuestos TotalImpuestosTrasladados="%s"><cfdi:Traslados>%s</cfdi:Traslados></cfdi:Impuestos>
   <cfdi:Complemento><tfd:TimbreFiscalDigital Version="1.1" UUID="%s" FechaTimbrado="%sT12:01:00" RfcProvCertif="PAC010101AAA" SelloCFD="U0lNVUxBRE8=" NoCertificadoSAT="00000000000000000002" SelloSAT="U0lNVUxBRE8="/></cfdi:Complemento>
 </cfdi:Comprobante>',dt,round(net,2),round(net+vat,2),replace(emisor,'&','&amp;'),replace(receptor,'&','&amp;'),
 body,round(vat,2),taxes,folio_uuid,dt);
END $$;
-- FEE_XML_END

CREATE FUNCTION pg_temp.check_fee(dt date) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
 co text:='qa-comisiones-'||extract(year FROM dt); actor uuid:=gen_random_uuid();
 fiscal text:='a1111111-2222-4333-8444-555555555555';
 sender text:='BAN010101AAA'; receiver text:='ABC010101AAA'; d public.cfdi_documents;
 body text; parsed jsonb; expected jsonb; sample record; count_bad int:=0; probe public.cfdi_documents;
BEGIN
 IF EXISTS(SELECT FROM pg_proc p CROSS JOIN unnest(ARRAY['anon','authenticated','service_role','authenticator']) who
      WHERE p.pronamespace='public'::regnamespace AND p.proname IN
       ('rebuild_fee_candidate','rebuild_fee_concept','rebuild_fee_posted','rebuild_fee_invoice','rebuild_doc_day')
       AND (p.prosecdef OR p.provolatile='v' OR has_function_privilege(who,p.oid,'EXECUTE')))
   THEN RAISE EXCEPTION 'Un perfil puede invocar directamente el lector o el lector permite escrituras'; END IF;
 INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test');
 INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Laboratorio',actor::text);
 INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,actor::text,co,'EMPRESA SIMULADA',receiver,'601','64000');
 body:=pg_temp.fee_xml(sender,receiver,upper(fiscal),dt,ARRAY[5,10,20,7],ARRAY[0.80,0,1.60,1.12]);
 INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,direction,tipo_comprobante,folio,serie,emisor_rfc,
   emisor_nombre,receptor_rfc,receptor_nombre,concepto_principal,clave_prod_serv,subtotal,iva_trasladado,total,xml_raw)
 VALUES(co,co,fiscal,dt+time '18:00' AT TIME ZONE 'UTC','RECIBIDO','I','100','B',sender,'BANCO SIMULADO',receiver,
   'EMPRESA SIMULADA','Comisión bancaria 1','84121500',42,3.52,45.52,body) RETURNING * INTO d;
 expected:=jsonb_build_object('id',co,'uuid',upper(fiscal),'digest',public.rebuild_doc_digest(d),'day',dt,'issuer',sender,
   'name','BANCO SIMULADO','folio','100','base','42.00','vat','3.52',
   'items','[{"n":1,"description":"Comisión bancaria 1","base":"5.00","vat":"0.80"},
             {"n":2,"description":"Comisión bancaria 2","base":"10.00","vat":"0.00"},
             {"n":3,"description":"Comisión bancaria 3","base":"20.00","vat":"1.60"},
             {"n":4,"description":"Comisión bancaria 4","base":"7.00","vat":"1.12"}]'::jsonb);
 parsed:=public.rebuild_fee_invoice(d);
 IF parsed IS DISTINCT FROM expected OR public.rebuild_fee_invoice(d) IS DISTINCT FROM parsed
    OR public.rebuild_fee_candidate(d) IS NOT TRUE OR public.rebuild_fee_posted(d) IS NOT FALSE
   THEN RAISE EXCEPTION 'No leyó las cuatro comisiones y sus tasas explícitas: %',parsed; END IF;
 -- Conservar el orden y el total de un XML mixto. El segundo servicio ni
 -- siquiera es elegible para la asignación, aunque sus importes coincidan.
 DECLARE
   b jsonb; fee jsonb:='{"packet":"a","bankId":"bank","line":"b","document":"doc","valid":true,
     "amountMxn":"10.00","vatMxn":"0.00"}'; cmd jsonb; one_link jsonb; roles text;
 BEGIN
   FOREACH roles IN ARRAY ARRAY['authenticated','service_role','authenticator','anon'] LOOP
     IF has_function_privilege(roles,'public.rebuild_fee_read(public.cfdi_documents,boolean)','EXECUTE')
       OR has_function_privilege(roles,'public.exercise_fee_vat(text,int,text,jsonb)','EXECUTE')<>(roles='authenticated')
       OR has_table_privilege(roles,'public.rebuild_fee_vat_events','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
       OR EXISTS(SELECT FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname LIKE 'rebuild_vat_%'
             AND has_function_privilege(roles,p.oid,'EXECUTE'))
       THEN RAISE EXCEPTION 'Acceso inesperado %',roles; END IF;
   END LOOP;
   UPDATE public.cfdi_documents SET xml_raw=replace(body,'Comisión bancaria 2','Otro servicio bancario') WHERE id=co RETURNING * INTO probe;
   b:=public.rebuild_fee_read(probe,true);
   IF public.rebuild_fee_invoice(probe) IS NOT NULL OR b#>'{items,1,other}' IS DISTINCT FROM 'true'
     OR b->>'base'<>'42.00' OR b->>'vat'<>'3.52' OR b#>'{items,0,other}' IS NOT NULL
     THEN RAISE EXCEPTION 'No separó conceptos de un CFDI mixto.'; END IF;
   cmd:=jsonb_build_object('invoice',co,'items','[{"packet":"a","n":2}]'::jsonb);
   fee:=fee||jsonb_build_object('day',dt);
   BEGIN
     PERFORM public.rebuild_fee_match(cmd,jsonb_build_array(b),jsonb_build_array(fee),'[]');
     RAISE EXCEPTION 'Un servicio se trató como comisión.';
   EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
   fee:=fee||'{"amountMxn":"5.00","vatMxn":"0.80"}';
   one_link:=public.rebuild_fee_match(jsonb_set(cmd,'{items,0,n}','1'),jsonb_build_array(b),jsonb_build_array(fee),'[]');
   IF one_link#>'{items,0,fee}' IS DISTINCT FROM fee OR
      public.rebuild_vat_options(co,jsonb_build_array(jsonb_build_object('packet','link','detail',one_link,'valid',true)))
      #>'{0,complete}' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'Se dio por completo el CFDI mixto.'; END IF;
   UPDATE public.cfdi_documents SET xml_raw=replace(probe.xml_raw,'Comisión bancaria','Servicio ajeno') WHERE id=co RETURNING * INTO probe;
   IF public.rebuild_fee_read(probe,true) IS NOT NULL THEN RAISE EXCEPTION 'Faltan comisiones identificadas.'; END IF;
   RAISE EXCEPTION USING ERRCODE='Z0054';
 EXCEPTION WHEN SQLSTATE 'Z0054' THEN NULL; END;
 -- El importador recorta la hora del XML. Un primer día de mes guardado
 -- como medianoche UTC no pertenece al mes ni al año anterior.
 BEGIN
   UPDATE public.cfdi_documents SET fecha=dt::timestamp AT TIME ZONE 'UTC' WHERE id=co RETURNING * INTO probe;
   IF public.rebuild_doc_day(probe) IS DISTINCT FROM dt OR public.rebuild_fee_invoice(probe)->>'day' IS DISTINCT FROM dt::text
      OR public.cfdi_fecha_candado(probe.tipo_comprobante,NULL,probe.fecha,probe.xml_raw) IS DISTINCT FROM dt
     THEN RAISE EXCEPTION 'Comisión importada a medianoche fuera de su período'; END IF;
   probe.fecha:=probe.fecha+interval '1 second';
   IF public.rebuild_doc_day(probe) IS DISTINCT FROM dt-1 THEN RAISE EXCEPTION 'Se ignoró hora real'; END IF;
   probe.fecha:=probe.fecha-interval '1 second'; probe.concepto_principal:='Servicio';
   probe.xml_raw:=replace(body,'Comisión bancaria','Servicio');
   IF public.rebuild_doc_day(probe) IS DISTINCT FROM dt-1 THEN RAISE EXCEPTION 'Se alteró el período de una factura común'; END IF;
   probe.is_foreign_no_cfdi:=true;
   IF public.rebuild_doc_day(probe) IS DISTINCT FROM dt THEN RAISE EXCEPTION 'Se alteró el período de una invoice'; END IF;
   RAISE SQLSTATE 'Z9848';
 EXCEPTION WHEN SQLSTATE 'Z9848' THEN NULL; END;

 -- Los datos se modifican en la copia local para verificar el XML vigente,
 -- no únicamente la protección contra una fila pasada por el llamador.
 FOR sample IN SELECT * FROM (VALUES
   ('XML vacío',''),('XML mal formado','<cfdi:Comprobante>'),
   ('tamaño no admitido',repeat(' ',5242881)),
   ('DTD incluso sin uso','<!DOCTYPE cfdi:Comprobante>'||body),
   ('entidad interna','<!DOCTYPE cfdi:Comprobante [<!ENTITY prueba "Comisión bancaria 1">]>'||
        replace(body,'Comisión bancaria 1','&prueba;')),
   ('otro espacio de nombres',replace(body,'http://www.sat.gob.mx/cfd/4','urn:ensayo')),
   ('versión',replace(body,'Version="4.0"','Version="3.3"')),
   ('egreso',replace(body,'TipoDeComprobante="I"','TipoDeComprobante="E"')),
   ('método ajeno',replace(body,'MetodoPago="PUE"','MetodoPago="PPD"')),
   ('forma ajena',replace(body,'FormaPago="03"','FormaPago="99"')),
   ('moneda ajena',replace(body,'Moneda="MXN"','Moneda="USD"')),
   ('tipo cambio',replace(body,'Moneda="MXN"','Moneda="MXN" TipoCambio="17"')),
   ('exportación',replace(body,'Exportacion="01"','Exportacion="02"')),
   ('descuento general',replace(body,'SubTotal="42.00"','SubTotal="42.00" Descuento="1"')),
   ('folio distinto',replace(body,'Folio="100"','Folio="101"')),
   ('fecha imposible',replace(body,dt||'T12:00:00','2027-02-31T12:00:00')),
   ('fecha distinta',replace(body,dt||'T12:00:00',(dt-1)||'T12:00:00')),
   ('UUID distinto',replace(body,upper(fiscal),gen_random_uuid()::text)),
   ('UUID ausente',replace(body,' UUID="'||upper(fiscal)||'"','')),
   ('timbre equivocado',replace(body,'Version="1.1"','Version="1.0"')),
   ('sellos distintos',replace(body,'SelloCFD="U0lNVUxBRE8="','SelloCFD="T1RSTw=="')),
   ('sin sello SAT',replace(body,'SelloSAT="U0lNVUxBRE8="','SelloSAT=""')),
   ('timbre anterior',replace(body,'T12:01:00','T11:59:59')),
   ('segundo timbre',replace(body,'</cfdi:Complemento>','<tfd:TimbreFiscalDigital/></cfdi:Complemento>')),
   ('otro complemento',replace(body,'</cfdi:Complemento>','<cfdi:Pagos/></cfdi:Complemento>')),
   ('relacionado',replace(body,'<cfdi:Conceptos>','<cfdi:CfdiRelacionados/><cfdi:Conceptos>')),
   ('RFC emisor',replace(body,sender,'ZZZ010101AAA')),
   ('RFC receptor',replace(body,receiver,'ZZZ010101AAA')),
   ('emisor distinto',replace(body,'BANCO SIMULADO','OTRO BANCO')),
   ('concepto ajeno',replace(body,'Comisión bancaria 4','Intereses')),
   ('comisión de ventas',replace(replace(body,'Comisión bancaria','Comisión por venta'),'84121500','78101800')),
   ('descuento concepto',replace(body,'Cantidad="1"','Cantidad="1" Descuento="0.01"')),
   ('cantidad',replace(body,'Cantidad="1"','Cantidad="2"')),
   ('importe incongruente',replace(body,'Importe="5.00"','Importe="5.01"')),
   ('base fraccional',replace(body,'Base="5.00"','Base="5.001"')),
   ('IVA omitido',replace(body,'Importe="0.00"','')),
   ('retención',replace(body,'<cfdi:Traslados>','<cfdi:Retenciones/><cfdi:Traslados>')),
   ('otro impuesto',replace(body,'Impuesto="002"','Impuesto="003"')),
   ('exención sin tasa',replace(body,'TipoFactor="Tasa"','TipoFactor="Exento"')),
   ('tasa incorrecta',replace(body,'0.160000','0.150000')),
   ('notación científica',replace(body,'Total="45.52"','Total="4552e-2"')),
   ('moneda no numérica',replace(body,'Importe="5.00"','Importe="NaN"')),
   ('subtotal alterado',replace(body,'SubTotal="42.00"','SubTotal="42.01"')),
   ('total alterado',replace(body,'Total="45.52"','Total="45.51"')),
   ('IVA total alterado',replace(body,'TotalImpuestosTrasladados="3.52"','TotalImpuestosTrasladados="3.53"')),
   ('IVA por tasa alterado',replace(body,'Base="12.00"','Base="12.01"')),
   ('IVA por concepto alterado',replace(body,'Importe="1.12"','Importe="1.11"'))
 ) examples(label,xml_data) LOOP
   IF sample.xml_data=body THEN RAISE EXCEPTION 'Prueba inefectiva %',sample.label; END IF;
   UPDATE public.cfdi_documents SET xml_raw=sample.xml_data WHERE id=co RETURNING * INTO d;
   IF public.rebuild_fee_invoice(d) IS NOT NULL OR public.rebuild_fee_candidate(d) IS NOT TRUE
     THEN RAISE EXCEPTION 'No aisló el caso %',sample.label; END IF;
   count_bad:=count_bad+1;
 END LOOP;
 UPDATE public.cfdi_documents SET xml_raw=body WHERE id=co RETURNING * INTO d;
 IF public.rebuild_fee_invoice(d) IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Pérdida de lectura original'; END IF;

 -- Comparar contra cambios persistidos en la Bóveda y rechazar una fila
 -- original entregada por un lector que conservó una copia desactualizada.
 FOR sample IN SELECT * FROM (VALUES
   ('cancelación','{"status_sat":"CANCELADO"}'::jsonb),
   ('cancelación en proceso','{"estatus_cancelacion":"En proceso"}'),
   ('cancelación SAT','{"sat_estatus_cancelacion":"Cancelado"}'),
   ('EFOS de origen','{"validacion_efos":"Definitivo"}'),
   ('EFOS SAT','{"sat_validacion_efos":"Presunto"}'),
   ('dirección','{"direction":"EMITIDO"}'),
   ('tipo','{"tipo_comprobante":"E"}'),
   ('moneda','{"moneda":"USD"}'),
   ('tipo de cambio','{"tipo_cambio_invalido":true}'),
   ('forma de pago','{"forma_pago":"04"}'),
   ('método de pago','{"metodo_pago":"PPD"}'),
   ('relacionados','{"related_docs":[{}]}'),
   ('impuesto retenido','{"iva_retenido":1}'),
   ('otro impuesto','{"ieps_trasladado":1}'),
   ('IVA','{"iva_trasladado":3.51}'),
   ('subtotal','{"subtotal":41.99}'),
   ('total','{"total":45.53}'),
   ('IVA por tasa','{"iva_16":3.51}'),
   ('desglose contradictorio','{"tax_breakdown":{"iva16":3.51}}'),
   ('impuesto local','{"tax_breakdown_json":{"localRetenido":1}}'),
   ('desglose estimado','{"tax_breakdown":{"isSyntheticFallback":true}}')
 ) checks(label,patch) LOOP
   BEGIN
     UPDATE public.cfdi_documents current_row SET
       (status_sat,estatus_cancelacion,sat_estatus_cancelacion,validacion_efos,sat_validacion_efos,
        direction,tipo_comprobante,moneda,tipo_cambio_invalido,forma_pago,metodo_pago,related_docs,iva_retenido,
        ieps_trasladado,iva_trasladado,subtotal,total,iva_16,tax_breakdown,tax_breakdown_json)=
       (SELECT x.status_sat,x.estatus_cancelacion,x.sat_estatus_cancelacion,x.validacion_efos,x.sat_validacion_efos,
        x.direction,x.tipo_comprobante,x.moneda,x.tipo_cambio_invalido,x.forma_pago,x.metodo_pago,x.related_docs,x.iva_retenido,
        x.ieps_trasladado,x.iva_trasladado,x.subtotal,x.total,x.iva_16,x.tax_breakdown,x.tax_breakdown_json
        FROM jsonb_populate_record(current_row,sample.patch) x)
     WHERE id=co;
     IF public.rebuild_fee_invoice(d) IS NOT NULL OR EXISTS(SELECT FROM public.cfdi_documents x
       WHERE x.id=co AND public.rebuild_fee_invoice(x) IS NOT NULL)
        THEN RAISE EXCEPTION 'No rechazó el cambio local de %',sample.label; END IF;
     count_bad:=count_bad+1;
     RAISE SQLSTATE 'Z9848';
   EXCEPTION WHEN SQLSTATE 'Z9848' THEN NULL; END;
 END LOOP;

 INSERT INTO public.sat_watch(company_id,doc,uuid,priority) VALUES(co,d.id,upper(d.uuid),2)
   ON CONFLICT(doc) DO UPDATE SET priority=2,checked_at=NULL,verified=NULL;
 IF public.rebuild_fee_invoice(d) IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Ocultó un cotejo en espera de consulta'; END IF;
 UPDATE public.sat_watch SET checked_at=now()-interval '30 hours',verified='VIGENTE',last_error='inconclusive' WHERE doc=d.id;
 IF public.rebuild_fee_invoice(d) IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Se perdió el cotejo al pasar el tiempo'; END IF;
 UPDATE public.sat_watch SET checked_at=now(),verified='CANCELADO',last_error=NULL WHERE doc=d.id;
 IF public.rebuild_fee_invoice(d) IS NOT NULL THEN RAISE EXCEPTION 'Aceptó una consulta contradictoria'; END IF;
 count_bad:=count_bad+1;
 UPDATE public.sat_watch SET verified='VIGENTE',priority=0 WHERE doc=d.id;
 BEGIN
   UPDATE public.companies SET rfc='ZZZ010101AAA' WHERE id=co;
   IF public.rebuild_fee_invoice(d) IS NOT NULL THEN RAISE EXCEPTION 'No comprobó la empresa'; END IF;
   count_bad:=count_bad+1;
   RAISE SQLSTATE 'Z9848';
 EXCEPTION WHEN SQLSTATE 'Z9848' THEN NULL; END;
 BEGIN
   INSERT INTO public.sat_efos_69b(rfc,situacion) VALUES(sender,'DEFINITIVO');
   IF public.rebuild_fee_invoice(d) IS NOT NULL THEN RAISE EXCEPTION 'No comprobó el padrón EFOS'; END IF;
   count_bad:=count_bad+1;
   RAISE SQLSTATE 'Z9848';
 EXCEPTION WHEN SQLSTATE 'Z9848' THEN NULL; END;
 BEGIN
   INSERT INTO public.third_parties(id,company_id,rfc,nombre,cuenta_operacion_code,cuenta_contrapartida_code,estatus_69b)
    VALUES(co,co,sender,d.emisor_nombre,'601-01-005','201-01-001','PRESUNTO_EFOS');
   IF public.rebuild_fee_invoice(d) IS NOT NULL THEN RAISE EXCEPTION 'No comprobó al tercero'; END IF;
   count_bad:=count_bad+1;
   RAISE SQLSTATE 'Z9848';
 EXCEPTION WHEN SQLSTATE 'Z9848' THEN NULL; END;
 BEGIN
   INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,direction,tipo_comprobante,folio,serie,emisor_rfc,
      emisor_nombre,receptor_rfc,receptor_nombre,concepto_principal,clave_prod_serv,subtotal,iva_trasladado,total,xml_raw)
   SELECT id||'-dup',company_id,upper(uuid),fecha,direction,tipo_comprobante,folio,serie,emisor_rfc,
      emisor_nombre,receptor_rfc,receptor_nombre,concepto_principal,clave_prod_serv,subtotal,iva_trasladado,total,xml_raw
     FROM public.cfdi_documents WHERE id=co;
   IF public.rebuild_fee_invoice(d) IS NOT NULL THEN RAISE EXCEPTION 'UUID duplicado en otra combinación de mayúsculas'; END IF;
   count_bad:=count_bad+1;
   RAISE SQLSTATE 'Z9848';
 EXCEPTION WHEN SQLSTATE 'Z9848' THEN NULL; END;
 BEGIN
   INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,cfdi_uuid)
   VALUES(co,co,'DIARIO',1,d.fecha,extract(year FROM dt),extract(month FROM dt),'Control',upper(fiscal));
   IF NOT public.rebuild_fee_posted(d) OR public.rebuild_fee_invoice(d) IS NOT NULL THEN RAISE EXCEPTION 'UUID registrado en póliza'; END IF;
   count_bad:=count_bad+1;
   UPDATE public.polizas SET cfdi_uuid=NULL WHERE id=co;
   INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,currency)
     VALUES(co,co,'601-01-005','Comisión','GASTOS','DEUDORA',3,true,'701.10','MXN');
   INSERT INTO public.poliza_movements(id,poliza_id,account_id,account_code,account_name,cargo,cfdi_uuid)
     VALUES(co,co,co,'601-01-005','Comisión',42,upper(fiscal));
   IF NOT public.rebuild_fee_posted(d) OR public.rebuild_fee_invoice(d) IS NOT NULL THEN RAISE EXCEPTION 'UUID registrado en partida'; END IF;
   count_bad:=count_bad+1;
   RAISE SQLSTATE 'Z9848';
 EXCEPTION WHEN SQLSTATE 'Z9848' THEN NULL; END;
 IF public.rebuild_fee_invoice(d) IS DISTINCT FROM expected THEN RAISE EXCEPTION 'El rollback dejó el documento bloqueado'; END IF;

 UPDATE public.cfdi_documents SET base_iva_16=12,iva_16=1.92,base_iva_0=10,base_iva_8=20,iva_8=1.6,
   tax_breakdown='{"base16":12,"iva16":1.92,"base0":10,"base8":20,"iva8":1.6,"objetoImp":"02","ieps":0}'
 WHERE id=co RETURNING * INTO d;
 IF public.rebuild_fee_invoice(d) IS DISTINCT FROM jsonb_set(expected,'{digest}',to_jsonb(public.rebuild_doc_digest(d)))
    THEN RAISE EXCEPTION 'Rechazó tasas locales válidas'; END IF;
 UPDATE public.cfdi_documents SET subtotal=5,total=5,iva_trasladado=0,base_iva_16=0,iva_16=0,base_iva_0=5,
   base_iva_8=0,iva_8=0,tax_breakdown=NULL,concepto_principal='Servicio financiero',clave_prod_serv='01010101',
   xml_raw=pg_temp.fee_xml(sender,receiver,fiscal,dt,ARRAY[5],ARRAY[0])
 WHERE id=co RETURNING * INTO d;
 IF public.rebuild_fee_invoice(d)#>>'{items,0,vat}' IS DISTINCT FROM '0.00' OR NOT public.rebuild_fee_candidate(d)
   THEN RAISE EXCEPTION 'No reconoció por XML una comisión con tasa cero explícita'; END IF;
 UPDATE public.cfdi_documents SET xml_raw=replace(xml_raw,'Comisión','&#99;omisi&#243;n')
   WHERE id=co RETURNING * INTO d;
 IF NOT public.rebuild_fee_candidate(d) OR public.rebuild_fee_invoice(d)#>>'{items,0,description}' IS DISTINCT FROM 'comisión bancaria 1'
   THEN RAISE EXCEPTION 'Se perdió la comisión por codificación del XML'; END IF;
 UPDATE public.cfdi_documents SET xml_raw=replace(body,'Comisión bancaria 1','Interés')
   WHERE id=co RETURNING * INTO d;
 IF NOT public.rebuild_fee_candidate(d) OR public.rebuild_fee_invoice(d) IS NOT NULL
   THEN RAISE EXCEPTION 'Una comisión secundaria debe apartarse sin proponer importes'; END IF;
 UPDATE public.cfdi_documents SET xml_raw=replace(body,'Comisión bancaria','Interés'),clave_prod_serv='84121500'
   WHERE id=co RETURNING * INTO d;
 IF public.rebuild_fee_candidate(d) OR public.rebuild_fee_concept('Comisión comercial','78101800')
   OR NOT public.rebuild_fee_concept('COMISIONES POR SERVICIOS','84121500')
   OR NOT public.rebuild_fee_concept('Comisión bancaria','01010101')
   THEN RAISE EXCEPTION 'La clasificación confundió claves financieras o comisiones comerciales'; END IF;
 UPDATE public.cfdi_documents SET xml_raw='<!DOCTYPE cfdi:Comprobante>'||body WHERE id=co RETURNING * INTO d;
 IF public.rebuild_fee_candidate(d) THEN RAISE EXCEPTION 'El filtro abrió un XML con DTD'; END IF;
 IF EXISTS(SELECT FROM public.polizas WHERE company_id=co)
   OR EXISTS(SELECT FROM public.rebuild_next_events WHERE company_id=co)
   OR EXISTS(SELECT FROM public.rebuild_post_events e JOIN public.rebuild_runs r ON r.id=e.run_id WHERE r.company_id=co)
   THEN RAISE EXCEPTION 'La consulta alteró el libro'; END IF;
 RAISE NOTICE 'Verificado CFDI bancario de % con % escenarios de rechazo.',dt,count_bad;
END $$;
DO $$
BEGIN
 FOR yr IN 2026..2027 LOOP
   BEGIN
     PERFORM pg_temp.check_fee(make_date(yr,CASE WHEN yr=2026 THEN 10 ELSE 1 END,1));
     RAISE SQLSTATE 'Z9948';
   EXCEPTION WHEN SQLSTATE 'Z9948' THEN NULL; END;
 END LOOP;
END $$;
ROLLBACK;
