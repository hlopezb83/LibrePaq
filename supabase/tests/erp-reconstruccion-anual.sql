-- Tres identidades ficticias y un año completo. En pruebas nunca se carga un estado de cliente.
BEGIN;
CREATE FUNCTION pg_temp.login(person uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',person,'role','authenticated')::text,true);
END $$;
CREATE FUNCTION pg_temp.save_step(person uuid,v jsonb,op text,cmd jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_temp.login(person);
  RETURN public.rebuild_exercise('ensayo-anual',2026,op,cmd||jsonb_build_object('run',v->'run',
    'revision',v->'revision','request',gen_random_uuid(),'evidence',coalesce(cmd->>'evidence',v#>>'{workspace,documents,0,digest}')));
END $$;
CREATE FUNCTION pg_temp.operation(person uuid,step text,fields jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE co text:='ensayo-anual'; x jsonb; cmd jsonb; receipt jsonb;
BEGIN
 PERFORM pg_temp.login(person);
 x:=public.exercise_posting(co,2026,'list');
 cmd:=jsonb_build_object('run',x->'run','request',gen_random_uuid(),'book',x->'book','generation',x->'generation',
   'revision',x->'revision','digest',x->'digest','reason','Comprobación del expediente de laboratorio.');
 IF step<>'prepare' THEN cmd:=cmd||jsonb_build_object('packet',x#>'{pending,request}'); END IF;
 receipt:=public.exercise_posting(co,2026,step,cmd||fields);
 IF receipt IS DISTINCT FROM public.exercise_posting(co,2026,step,cmd||fields)
    THEN RAISE EXCEPTION 'El reintento produjo otro acuse.'; END IF;
 RETURN receipt;
END $$;

CREATE FUNCTION pg_temp.post_cycle(prep uuid, reviewer uuid, holder uuid, doc uuid, a uuid, b uuid, loss boolean)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE co text:='ensayo-anual'; info jsonb; cmd jsonb; debit text; credit text; initial jsonb; actual jsonb; opening jsonb;
  result numeric:=CASE WHEN loss THEN -9.50 ELSE 80.50 END; amount text:=CASE WHEN loss THEN '100.50' ELSE '10.50' END;
BEGIN
 PERFORM pg_temp.login(prep);
 IF NOT public.exercise_protected(co,2026) OR public.exercise_protected(co,2027) THEN RAISE EXCEPTION 'Protección de año incorrecta'; END IF;
 info:=public.exercise_posting(co,2026,'list');
 initial:=public.exercise_ledger(co,2026);
 SELECT x->>'id' INTO STRICT debit FROM jsonb_array_elements(info->'accounts') x WHERE x->>'code'='601-01-001';
 SELECT x->>'id' INTO STRICT credit FROM jsonb_array_elements(info->'accounts') x WHERE x->>'code'='201-01-001';
 cmd:=jsonb_build_object('kind','entry','document',doc,'date','2026-12-31','period',13,'lines',jsonb_build_array(
    jsonb_build_object('account',debit,'debit',amount,'credit','0'),
    jsonb_build_object('account',credit,'debit','0','credit',amount)));
 BEGIN
   RESET ROLE;
   INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto)
     VALUES('shadow',co,'DIARIO',101,'2026-11-30',2026,11,'No debe ir al original');
   RAISE EXCEPTION 'Escritura en el diario original';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
 BEGIN
   RESET ROLE;
   UPDATE public.poliza_movements SET concepto='otra versión' WHERE poliza_id='year-1';
   RAISE EXCEPTION 'Se modificó la póliza anterior';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
 BEGIN
   RESET ROLE;
   INSERT INTO public.period_locks(company_id,ejercicio,periodo,is_locked) VALUES(co,2026,13,true);
   RAISE EXCEPTION 'Se cerró el libro original';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
 BEGIN
   PERFORM pg_temp.operation(prep,'prepare',jsonb_set(cmd,'{lines,1,credit}','"0.10"'));
   RAISE EXCEPTION 'Descuadre aceptado';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
   PERFORM pg_temp.operation(prep,'prepare',jsonb_set(cmd,'{lines,0,account}',
      (SELECT x->'id' FROM jsonb_array_elements(info->'accounts') x WHERE x->>'code'='102-01-001')));
   RAISE EXCEPTION 'Se omitió el control de bancos';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
   PERFORM pg_temp.operation(prep,'prepare',cmd||jsonb_build_object('document',gen_random_uuid()));
   RAISE EXCEPTION 'Soporte inválido aceptado';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 PERFORM pg_temp.operation(prep,'prepare',cmd);
 BEGIN
   PERFORM pg_temp.operation(prep,'approve');
   RAISE EXCEPTION 'Autoaprobación';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM pg_temp.operation(reviewer,'reject');
 IF (public.exercise_ledger(co,2026)->'movements')<>initial->'movements' THEN RAISE EXCEPTION 'Asiento rechazado contabilizado'; END IF;
 PERFORM pg_temp.operation(prep,'prepare',cmd);
 BEGIN
   RESET ROLE;
   UPDATE public.lc_links SET source_queued=1 WHERE company_id=co;
   SET LOCAL ROLE authenticated;
   PERFORM pg_temp.operation(reviewer,'approve');
   RAISE EXCEPTION 'La cola cambió durante la revisión';
 EXCEPTION WHEN serialization_failure THEN NULL; END;
 PERFORM pg_temp.operation(reviewer,'approve');
 actual:=public.exercise_ledger(co,2026);
 IF actual->>'book'<>b::text OR jsonb_array_length(actual->'movements')<>28 OR
   jsonb_array_length(public.exercise_ledger(co,2026,1,a)->'movements')<>26 OR
   public.exercise_version(co,2026,'preview')->'alerts'='[]' THEN RAISE EXCEPTION 'Se mezclaron los libros'; END IF;
 BEGIN
   RESET ROLE;
   UPDATE public.rebuild_years SET active_book=a WHERE active_book=b;
   RAISE EXCEPTION 'Vuelta directa a A';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
 IF NOT loss THEN
   PERFORM pg_temp.operation(prep,'prepare',jsonb_build_object('kind','recover','document',doc));
   BEGIN
     PERFORM pg_temp.operation(holder,'approve');
     RAISE EXCEPTION 'Se omitió la revisión de C';
   EXCEPTION WHEN insufficient_privilege THEN NULL; END;
   PERFORM pg_temp.operation(reviewer,'review');
   PERFORM pg_temp.operation(holder,'approve');
   actual:=public.exercise_ledger(co,2026,2);
   IF actual->>'book' IN (a::text,b::text) OR jsonb_array_length(actual->'movements')<>28
     OR jsonb_array_length(public.exercise_ledger(co,2026,2,b)->'movements')<>28
     OR public.rebuild_exercise(co,2026,'workspace')#>>'{workspace,recovery}' IS DISTINCT FROM 'true'
     OR EXISTS(SELECT FROM jsonb_array_elements(actual->'movements') x WHERE x->>'account_id' IN (debit,credit)) THEN
       RAISE EXCEPTION 'Recuperación incompleta en C'; END IF;
   BEGIN
     PERFORM pg_temp.operation(prep,'prepare',cmd);
     RAISE EXCEPTION 'Aceptó las cuentas de B en C';
   EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 END IF;
 PERFORM pg_temp.operation(prep,'prepare',jsonb_build_object('kind','close','document',doc));
 info:=public.exercise_posting(co,2026,'list');
 IF (info#>>'{pending,detail,gain}')::numeric IS DISTINCT FROM result THEN RAISE EXCEPTION 'Resultado de cierre incorrecto %',info->'pending'; END IF;
 PERFORM pg_temp.operation(reviewer,'review');
 BEGIN
   PERFORM pg_temp.operation(reviewer,'approve');
   RAISE EXCEPTION 'El contador sustituyó al titular';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM pg_temp.operation(holder,'approve');
 IF NOT public.exercise_protected(co,2027) THEN RAISE EXCEPTION 'Sin protección de apertura'; END IF;
 BEGIN
   PERFORM public.exercise_ledger(co,2027);
   RAISE EXCEPTION 'Se consultó 2027 sin autorización';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RESET ROLE;
 INSERT INTO public.rebuild_access VALUES(co,2027,holder,'review');
 SET LOCAL ROLE authenticated;
 opening:=public.exercise_ledger(co,2027);
 IF opening->>'year'<>'2027' OR opening->'movements'<>'[]' OR opening->>'book'=actual->>'book'
  OR EXISTS(SELECT FROM jsonb_array_elements(opening->'accounts') x JOIN jsonb_array_elements(actual->'accounts') z
       ON x->>'id'=z->>'id')
  OR EXISTS(SELECT FROM jsonb_array_elements(opening->'accounts') x WHERE x->>'type' IN ('GASTOS','INGRESOS')
       AND (x->>'initial_balance')::numeric<>0)
  OR (SELECT (x->>'initial_balance')::numeric FROM jsonb_array_elements(opening->'accounts') x
    WHERE x->>'code'=CASE WHEN loss THEN '305-02-001' ELSE '305-01-001' END) IS DISTINCT FROM abs(result)
  OR (SELECT (x->>'initial_balance')::numeric FROM jsonb_array_elements(opening->'accounts') x
    WHERE x->>'code'='102-01-001') IS DISTINCT FROM 91.00
  THEN RAISE EXCEPTION 'No se trasladaron correctamente los saldos.'; END IF;
 BEGIN
   PERFORM pg_temp.operation(prep,'prepare',cmd);
   RAISE EXCEPTION 'Se escribió después del cierre';
 EXCEPTION WHEN serialization_failure THEN NULL; END;
END $$;

CREATE FUNCTION pg_temp.demo_docs() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,serie,folio,emisor_rfc,emisor_nombre,
  receptor_rfc,receptor_nombre,concepto_principal,xml_raw,moneda,tipo_cambio,subtotal,total,iva_trasladado,iva_retenido,
  metodo_pago,is_foreign_no_cfdi,review_origin) VALUES
 ('doc-fx','ensayo-anual','EXT-QA-1','2026-10-04','I','RECIBIDO','EXT','FX-100','XEXX010101000','Transportes prueba',
 'AAA010101AAA','Laboratorio','Flete','','USD',18.50,1,1,0,0,'PPD',true,'{"country":"USA","taxId":"XX"}'),
 ('doc-mx','ensayo-anual',gen_random_uuid()::text,'2026-11-04T12:00Z','I','EMITIDO','A','MX-100','AAA010101AAA','Laboratorio',
 'ABC010101AAA','Cliente prueba','Servicio','<simulado/>','MXN',1,100,112,16,4,'PPD',false,NULL);
END $$;

CREATE FUNCTION pg_temp.seed_credit(inv text,new_id text,face numeric) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d public.cfdi_documents; nc uuid:=gen_random_uuid(); raw text; total_m numeric;
BEGIN
 SELECT * INTO STRICT d FROM public.cfdi_documents WHERE id=inv AND company_id='ensayo-anual';
 total_m:=face+round(d.iva_trasladado*face/d.subtotal,2)-round(d.iva_retenido*face/d.subtotal,2);
 raw:=format('<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" TipoDeComprobante="E" Moneda="%s" SubTotal="%s" Total="%s">
   <cfdi:CfdiRelacionados TipoRelacion="01"><cfdi:CfdiRelacionado UUID="%s"/></cfdi:CfdiRelacionados>
   <cfdi:Emisor Rfc="%s"/><cfdi:Receptor Rfc="%s"/><cfdi:Complemento><tfd:TimbreFiscalDigital UUID="%s"/></cfdi:Complemento></cfdi:Comprobante>',
   d.moneda,face,total_m,d.uuid,d.emisor_rfc,d.receptor_rfc,nc);
 INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,serie,folio,emisor_rfc,emisor_nombre,
   receptor_rfc,receptor_nombre,concepto_principal,xml_raw,moneda,tipo_cambio,subtotal,total,iva_trasladado,iva_retenido,
   uuid_relacionado,metodo_pago)
 VALUES(new_id,d.company_id,nc,'2026-11-12T12:00Z','E',d.direction,'NC',new_id,d.emisor_rfc,d.emisor_nombre,d.receptor_rfc,
   d.receptor_nombre,'Descuento de laboratorio',raw,d.moneda,d.tipo_cambio,face,total_m,round(d.iva_trasladado*face/d.subtotal,2),
   round(d.iva_retenido*face/d.subtotal,2),d.uuid,'PUE');
END $$;

CREATE FUNCTION pg_temp.credit_cycle(prep uuid,reviewer uuid,holder uuid,doc uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE co text:='ensayo-anual'; x jsonb; q jsonb; hdr jsonb; cmd jsonb; c jsonb; r public.rebuild_runs; before_b uuid;
BEGIN
 RESET ROLE;
 PERFORM pg_temp.seed_credit('doc-mx','NC-1',25);
 PERFORM pg_temp.seed_credit('doc-mx','NC-2',75);
 PERFORM pg_temp.seed_credit('doc-mx','NC-3',76);
 SELECT * INTO STRICT r FROM public.rebuild_runs WHERE company_id=co;
 SET LOCAL ROLE authenticated;
 PERFORM pg_temp.login(prep);
 x:=public.exercise_posting(co,2026,'list'); before_b:=(x->>'book')::uuid;
 hdr:=jsonb_build_object('run',x->'run','book',x->'book','revision',x->'revision','generation',x->'generation','digest',x->'digest');
 q:=public.exercise_documents(co,2026,hdr||'{"kind":"credit","search":"NC-1"}');
 IF q#>>'{items,0,kind}' IS DISTINCT FROM 'credit' OR q#>>'{items,0,warning}' IS NOT NULL
   THEN RAISE EXCEPTION 'Consulta de NC %',q; END IF;
 c:='{"id":"NC-1"}'; cmd:=jsonb_build_object('kind','entry','document',doc,'choice',c);
 q:=public.exercise_documents(co,2026,hdr||jsonb_build_object('choice',c));
 IF (q#>>'{plan,settlement,before}')::numeric IS DISTINCT FROM 112 OR
    (q#>>'{plan,settlement,after}')::numeric IS DISTINCT FROM 84 OR
    (q#>>'{plan,lines,0,debit}')::numeric IS DISTINCT FROM 25 OR
    (q#>>'{plan,lines,1,credit}')::numeric IS DISTINCT FROM 28 OR
    (q#>>'{plan,lines,2,debit}')::numeric IS DISTINCT FROM 4 OR
    (q#>>'{plan,lines,3,credit}')::numeric IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'Aplicación %',q; END IF;
 BEGIN
   PERFORM pg_temp.operation(prep,'prepare',jsonb_set(cmd,'{choice,amount}','"112"'));
   RAISE EXCEPTION 'Se forzó el importe';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
   RESET ROLE;
   UPDATE public.cfdi_documents SET xml_raw=replace(xml_raw,'TipoRelacion="01"','TipoRelacion="04"') WHERE id='NC-1';
   SET LOCAL ROLE authenticated;
   PERFORM pg_temp.operation(prep,'prepare',cmd);
   RAISE EXCEPTION 'Se aceptó una sustitución como descuento';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
   RESET ROLE;
   UPDATE public.cfdi_documents SET receptor_rfc='DEF010101AAA',xml_raw=replace(xml_raw,receptor_rfc,'DEF010101AAA') WHERE id='NC-1';
   SET LOCAL ROLE authenticated;
   PERFORM pg_temp.operation(prep,'prepare',cmd);
   RAISE EXCEPTION 'Se aplicó una nota de otro receptor';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 PERFORM pg_temp.operation(prep,'prepare',cmd);
 PERFORM pg_temp.operation(reviewer,'approve');
 BEGIN
   PERFORM pg_temp.operation(prep,'prepare',cmd);
   RAISE EXCEPTION 'Se duplicó la nota';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
   PERFORM pg_temp.operation(prep,'prepare',jsonb_set(cmd,'{choice,id}','"NC-3"'));
   RAISE EXCEPTION 'Se aplicó más del saldo';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
   PERFORM public.rebuild_outstanding(r,before_b,q#>>'{plan,settlement,invoice}');
   RAISE EXCEPTION 'Se expuso una consulta interna';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RESET ROLE;
 DELETE FROM public.cfdi_documents WHERE id='NC-3';
 SET LOCAL ROLE authenticated;
 PERFORM pg_temp.operation(prep,'prepare',jsonb_set(cmd,'{choice,id}','"NC-2"'));
 PERFORM pg_temp.operation(reviewer,'approve');
 PERFORM pg_temp.operation(prep,'prepare',jsonb_build_object('kind','recover','document',doc));
 PERFORM pg_temp.operation(reviewer,'review');
 PERFORM pg_temp.operation(holder,'approve');
 x:=public.exercise_posting(co,2026,'list');
 RESET ROLE;
 IF x->>'kind'<>'C' OR x->>'book'=before_b::text OR
    (public.rebuild_outstanding(r,(x->>'book')::uuid,q#>>'{plan,settlement,invoice}')->>'balance')::numeric IS DISTINCT FROM 0 OR
    (public.rebuild_outstanding(r,before_b,q#>>'{plan,settlement,invoice}')->>'bookBalance')::numeric IS DISTINCT FROM 0
   THEN RAISE EXCEPTION 'La recuperación duplicó saldos'; END IF;
 SET LOCAL ROLE authenticated;
END $$;

CREATE FUNCTION pg_temp.auto_cycle(prep uuid,reviewer uuid,holder uuid,doc uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE co text:='ensayo-anual'; x jsonb; q jsonb; hdr jsonb; m jsonb; details jsonb; c jsonb; cmd jsonb; opts jsonb;
BEGIN
 RESET ROLE;
 PERFORM pg_temp.demo_docs();
 SET LOCAL ROLE authenticated;
 PERFORM pg_temp.login(prep);
 IF NOT public.exercise_document_open(co,2026) THEN RAISE EXCEPTION 'No admite comprobantes'; END IF;
 x:=public.exercise_posting(co,2026,'list');
 IF x->'alerts'<>'[]' OR jsonb_array_length(x->'taxAlerts')<>2 THEN RAISE EXCEPTION 'Bloqueos % %',x->'alerts',x->'taxAlerts'; END IF;
 hdr:=jsonb_build_object('run',x->'run','book',x->'book','generation',x->'generation','revision',x->'revision','digest',x->'digest');
 SELECT jsonb_object_agg(a->>'code',a->'id') INTO opts FROM jsonb_array_elements(x->'accounts') a;
 q:=public.exercise_documents(co,2026,hdr||'{"search":"FX-100","offset":0}');
 IF q#>>'{items,0,id}' IS DISTINCT FROM 'doc-fx' OR q#>>'{items,0,warning}' IS NOT NULL THEN RAISE EXCEPTION 'Búsqueda %',q; END IF;
 c:=jsonb_build_object('id','doc-fx','operation',opts->'601-01-001','counter',opts->'201-02-001');
 q:=public.exercise_documents(co,2026,hdr||jsonb_build_object('choice',c));
 IF q#>>'{plan,source,decision}' IS DISTINCT FROM 'Pendiente' OR (q#>>'{plan,source,totalMxn}')::numeric<>18.5 THEN RAISE EXCEPTION 'Cotización %',q; END IF;
 cmd:=jsonb_build_object('kind','entry','document',doc,'choice',c);
 BEGIN
   PERFORM pg_temp.operation(prep,'prepare',cmd||'{"rate":"1"}');
   RAISE EXCEPTION 'Sustitución de tipo de cambio';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
   PERFORM pg_temp.operation(prep,'prepare',jsonb_set(cmd,'{choice,counter}',opts->'201-01-001'));
   RAISE EXCEPTION 'Contrapartida en otra moneda';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
   PERFORM pg_temp.operation(prep,'prepare',jsonb_set(cmd,'{choice,id}','"otro-cliente"'));
   RAISE EXCEPTION 'Documento ajeno';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM pg_temp.operation(prep,'prepare',cmd);
 BEGIN
   RESET ROLE;
   UPDATE public.cfdi_documents SET tipo_cambio=19 WHERE id='doc-fx';
   SET LOCAL ROLE authenticated;
   PERFORM pg_temp.operation(reviewer,'approve');
   RAISE EXCEPTION 'Aceptó cambio posterior del comprobante';
 EXCEPTION WHEN serialization_failure THEN NULL; END;
 PERFORM pg_temp.operation(reviewer,'approve');
 m:=public.exercise_ledger(co,2026);
 IF (SELECT count(*) FROM jsonb_array_elements(m->'movements') a WHERE a->>'moneda'='USD'
    AND a#>>'{polizas,origin}'='ADD_AUTO' AND (a->>'tipo_cambio')::numeric=18.5 AND
    (a->>'cargo_me')::numeric+(a->>'abono_me')::numeric=1 AND (a->>'cargo')::numeric+(a->>'abono')::numeric=18.5)<>2
 THEN RAISE EXCEPTION 'Perdió nominal o pesos'; END IF;
 PERFORM pg_temp.login(prep);
 x:=public.exercise_posting(co,2026,'list');
 hdr:=jsonb_build_object('run',x->'run','book',x->'book','generation',x->'generation','revision',x->'revision','digest',x->'digest');
 q:=public.exercise_documents(co,2026,hdr||'{"search":"FX-100","offset":0,"kind":"foreign"}');
 IF jsonb_array_length(q->'items') IS DISTINCT FROM 1 OR q#>>'{items,0,id}' IS DISTINCT FROM 'doc-fx'
    OR q#>>'{items,0,date}' IS DISTINCT FROM '2026-10-04' OR (q#>>'{items,0,balance}')::numeric IS DISTINCT FROM 1
   THEN RAISE EXCEPTION 'La lista de proveedores no coincide con el saldo de la invoice'; END IF;
 q:=public.exercise_documents(co,2026,hdr||'{"document":"doc-fx","kind":"foreign"}');
 IF q->'options' IS DISTINCT FROM '[]'::jsonb THEN RAISE EXCEPTION 'Se sugirió un ingreso para pagar una invoice'; END IF;
 BEGIN
   PERFORM pg_temp.operation(prep,'prepare',cmd);
   RAISE EXCEPTION 'Documento duplicado';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 c:=jsonb_build_object('id','doc-mx','operation',opts->'401-01-001','counter',opts->'105-01-001');
 BEGIN
   RESET ROLE;
   UPDATE public.cfdi_documents SET iva_trasladado=8,iva_8=8,total=104 WHERE id='doc-mx';
   SET LOCAL ROLE authenticated;
   PERFORM pg_temp.operation(prep,'prepare',cmd||jsonb_build_object('choice',c));
   RAISE EXCEPTION 'Se mandó el IVA de 8 al auxiliar de 16';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
   RESET ROLE;
   UPDATE public.cfdi_documents SET direction='RECIBIDO',emisor_rfc='ABC010101AAA',receptor_rfc='AAA010101AAA'
    WHERE id='doc-mx';
   SET LOCAL ROLE authenticated;
   PERFORM pg_temp.operation(prep,'prepare',cmd||jsonb_build_object('choice',jsonb_build_object(
     'id','doc-mx','operation',opts->'601-01-001','counter',opts->'201-01-001')));
   PERFORM pg_temp.operation(reviewer,'approve');
   IF NOT EXISTS(SELECT FROM jsonb_array_elements(public.exercise_ledger(co,2026)->'movements') a
     WHERE a->'account_id'=opts->'216-02-002' AND (a->>'abono')::numeric=4)
     OR NOT EXISTS(SELECT FROM jsonb_array_elements(public.exercise_ledger(co,2026)->'movements') a
     WHERE a->'account_id'=opts->'119-01-001' AND (a->>'cargo')::numeric=16)
     THEN RAISE EXCEPTION 'Impuestos pendientes de pago incorrectos'; END IF;
   RAISE EXCEPTION USING ERRCODE='Z0006';
 EXCEPTION WHEN SQLSTATE 'Z0006' THEN NULL; END;
 PERFORM pg_temp.operation(prep,'prepare',cmd||jsonb_build_object('choice',c));
 PERFORM pg_temp.operation(reviewer,'approve');
 m:=public.exercise_ledger(co,2026);
 IF NOT EXISTS(SELECT FROM jsonb_array_elements(m->'movements') a WHERE a->'account_id'=opts->'113-01-003'
   AND (a->>'cargo')::numeric=4 AND a#>>'{polizas,periodo}'='11') THEN RAISE EXCEPTION 'Faltó IVA retenido'; END IF;
 -- Probar el ajuste manual sin dejar cartera desconocida en el cierre positivo.
 BEGIN
 cmd:=jsonb_build_object('kind','entry','document',doc,'date','2026-10-10','period',10,'rate','18.125',
   'lines',jsonb_build_array(jsonb_build_object('account',opts->'105-02-001','debit','1','credit','0'),
     jsonb_build_object('account',opts->'201-02-001','debit','0','credit','1')));
 BEGIN
   PERFORM pg_temp.operation(prep,'prepare',cmd||'{"rate":"0"}');
   RAISE EXCEPTION 'Tasa nula';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 PERFORM pg_temp.operation(prep,'prepare',cmd);
 PERFORM pg_temp.operation(reviewer,'approve');
 IF NOT EXISTS(SELECT FROM jsonb_array_elements(public.exercise_ledger(co,2026)->'movements') a
    WHERE a->>'moneda'='USD' AND a#>>'{polizas,origin}'='MANUAL' AND (a->>'cargo')::numeric=18.13) THEN RAISE EXCEPTION 'Conversión manual'; END IF;
 x:=public.exercise_posting(co,2026,'list');
 IF x->>'valuationIssue' IS NULL OR x->>'valuationDue' IS DISTINCT FROM 'true' THEN
   RAISE EXCEPTION 'Se omitió una diferencia de cartera en dólares'; END IF;
 RAISE SQLSTATE 'Z0070';
 EXCEPTION WHEN SQLSTATE 'Z0070' THEN NULL; END;
 BEGIN
   PERFORM pg_temp.operation(prep,'prepare',jsonb_build_object('kind','close','document',doc));
   RAISE EXCEPTION 'Cerró sin dictamen';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 PERFORM pg_temp.login(reviewer);
 x:=public.erp27_fiscal(co,2026,10,NULL);
 IF x#>>'{0,versioned}' IS DISTINCT FROM 'true' OR x#>>'{0,poliza_id}' NOT LIKE 'post:%' THEN RAISE EXCEPTION 'Vínculo incorrecto %',x; END IF;
 q:=public.erp27_fiscal(co,2026,10,jsonb_build_object('version',x#>>'{0,version}','document','doc-fx',
  'decision','Procedente','nature','Gasto','reason','Documento de prueba revisado'));
 x:=public.exercise_posting(co,2026,'list');
 IF x->'taxAlerts'<>'[]' OR x->'alerts'<>'[]' THEN RAISE EXCEPTION 'Bloqueo tras resolución % %',x->'taxAlerts',x->'alerts'; END IF;
 BEGIN
   PERFORM pg_temp.credit_cycle(prep,reviewer,holder,doc);
   RAISE EXCEPTION USING ERRCODE='Z0007';
 EXCEPTION WHEN SQLSTATE 'Z0007' THEN NULL; END;
 BEGIN
   RESET ROLE;
   INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,
     receptor_rfc,receptor_nombre,concepto_principal,xml_raw,total)
     VALUES('rep-lab',co,gen_random_uuid()::text,'2026-10-12','P','RECIBIDO','ABC010101AAA','Prueba',
       'AAA010101AAA','Laboratorio','Pago','<simulado/>',0);
   SET LOCAL ROLE authenticated;
   PERFORM pg_temp.operation(prep,'prepare',jsonb_build_object('kind','close','document',doc));
   RAISE EXCEPTION 'Se omitió un REP sin conciliar por tener total cero';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
   PERFORM pg_temp.operation(prep,'prepare',jsonb_build_object('kind','close','document',doc));
   RAISE EXCEPTION 'Cierre sin valuar el saldo por pagar en USD';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 cmd:=jsonb_build_object('kind','entry','document',doc,'choice',jsonb_build_object('valuation','2026-12-31','rate','19'));
 BEGIN
   PERFORM pg_temp.operation(prep,'prepare',jsonb_set(cmd,'{choice,valuation}','"2026-11-30"'));
   RAISE EXCEPTION 'Se permitió una fecha ajena al cierre';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
   PERFORM pg_temp.operation(prep,'prepare',jsonb_set(cmd,'{choice,rate}','"18.50"'));
   PERFORM pg_temp.operation(reviewer,'approve');
   x:=public.exercise_posting(co,2026,'list');
   IF x->>'valued'<>'true' OR x->>'valuationDue'<>'false'
     OR jsonb_array_length(public.exercise_ledger(co,2026)->'movements')<>32 THEN
     RAISE EXCEPTION 'Constancia de revisión sin diferencias incorrecta'; END IF;
   RAISE SQLSTATE 'Z0071';
 EXCEPTION WHEN SQLSTATE 'Z0071' THEN NULL; END;
 PERFORM pg_temp.operation(prep,'prepare',cmd);
 x:=public.exercise_posting(co,2026,'list');
 IF (x#>>'{pending,detail,valuation,fx}')::numeric IS DISTINCT FROM -0.50 THEN
   RAISE EXCEPTION 'El valor histórico del proveedor no se trasladó al ajuste'; END IF;
 PERFORM pg_temp.operation(reviewer,'approve');
 x:=public.exercise_posting(co,2026,'list');
 IF x->>'valued'<>'true' OR x->>'valuationDue'<>'false' OR public.exercise_document_open(co,2026)
    OR (SELECT count(*) FROM jsonb_array_elements(public.exercise_ledger(co,2026)->'movements') a
      WHERE a#>>'{polizas,origin}'='VALUACION_CARTERA' AND a#>>'{polizas,periodo}'='13' AND NOT a ? 'moneda')<>2
   THEN RAISE EXCEPTION 'Valuación no verificada %',x->>'valuationIssue'; END IF;
 BEGIN
   PERFORM pg_temp.operation(prep,'prepare',cmd);
   RAISE EXCEPTION 'Se permitió una segunda valuación';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
   RESET ROLE;
   UPDATE public.cfdi_documents SET tipo_cambio=21 WHERE id='doc-fx';
   RAISE EXCEPTION 'Cambio del documento con valuación aprobada';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
 PERFORM pg_temp.operation(prep,'prepare',jsonb_build_object('kind','close','document',doc));
 PERFORM pg_temp.operation(reviewer,'review');
 PERFORM pg_temp.operation(holder,'approve');
 IF public.exercise_document_open(co,2026) THEN RAISE EXCEPTION 'Recepción abierta tras el cierre'; END IF;
 RESET ROLE;
 IF EXISTS(SELECT FROM public.cfdi_documents WHERE company_id=co AND poliza_id IS NOT NULL) THEN RAISE EXCEPTION 'Se alteró el diario original'; END IF;
 BEGIN
   UPDATE public.cfdi_documents SET tipo_cambio=21 WHERE id='doc-fx';
   RAISE EXCEPTION 'Cambió un comprobante cerrado';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
 SET LOCAL ROLE authenticated;
END $$;

CREATE FUNCTION pg_temp.fail_switch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.step='activate' AND current_setting('test.interrupt',true)='yes' THEN
    RAISE EXCEPTION 'Interrupción después del cambio y antes del acuse' USING ERRCODE='Z0002';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER test_fault BEFORE INSERT ON public.rebuild_year_events FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_switch();

DO $year$
DECLARE
  co text:='ensayo-anual'; owner_id uuid:=gen_random_uuid(); prep uuid:=gen_random_uuid(); reviewer uuid:=gen_random_uuid();
  org uuid:=gen_random_uuid(); token text:=repeat('c',64); bank uuid:=gen_random_uuid(); sid uuid;
  origin uuid; candidate uuid; acc uuid; first_day date; last_day date; path text; n integer; val int:=0;
  stmt jsonb; rows_data jsonb; v jsonb; d jsonb; info jsonb; command jsonb; decision jsonb; reply jsonb;
  approval jsonb; backup jsonb; current_data jsonb; proof text; packet uuid; original text;
BEGIN
  INSERT INTO auth.users(id,email) SELECT id,id||'@example.test' FROM unnest(ARRAY[prep,reviewer,owner_id]) id;
  INSERT INTO public.user_profiles(id,email,platform_role,status)
    SELECT id::text,id||'@example.test','NONE','ACTIVO' FROM unnest(ARRAY[prep,reviewer,owner_id]) id
    ON CONFLICT(id) DO UPDATE SET platform_role='NONE',status='ACTIVO';
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Prueba',owner_id);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,owner_id,co,'Prueba anual','AAA010101AAA','601','64000');
  INSERT INTO public.workspace_members(id,workspace_id,user_id,email,role,invited_by,status,access_scope)
    VALUES('prep-a',co,prep,prep||'@example.test','AUXILIAR',owner_id,'ACTIVO','ALL_COMPANIES'),
          ('rev-a',co,reviewer,reviewer||'@example.test','CONTADOR',owner_id,'ACTIVO','ALL_COMPANIES');
  PERFORM pg_temp.login(owner_id);
  PERFORM public.lc_set_enabled(co,true);
  INSERT INTO public.fiscal_firms(workspace_id,owner_user_id,verification_ref) VALUES(co,owner_id,'Acreditación simulada');
  PERFORM public.fiscal_manage_staff(co,'prep-a',prep::text,true);
  PERFORM public.fiscal_manage_staff(co,'rev-a',reviewer::text,true);
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash,source_paused,source_queued,source_failed)
    VALUES(co,org,'AAA010101AAA','2026-01-01',token,true,0,0);
  INSERT INTO public.erp27_pilot VALUES(co);
  PERFORM public.erp27_publish_banks(token,org,jsonb_build_array(
    jsonb_build_object('bankId',bank,'currency','MXN','bank','BBVA','last4','1122')));
  INSERT INTO public.rebuild_access VALUES(co,2026,prep,'prepare'),(co,2026,reviewer,'review'),(co,2026,owner_id,'review');
  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,currency,parent_code)
    VALUES('qa-raiz',co,'102-01-000','Bancos','ACTIVO','DEUDORA',2,false,'102.01','MXN',NULL),
      ('qa-a',co,'102-01-001','Anterior','ACTIVO','DEUDORA',3,true,'102.01','MXN','102-01-000'),
      ('qa-c',co,'401-01-001','Ingreso','INGRESOS','ACREEDORA',3,true,'401.01','MXN',NULL),
      ('qa-d',co,'601-01-001','Gasto de prueba','GASTOS','DEUDORA',3,true,'601.01','MXN',NULL),
      ('qa-e',co,'201-01-001','Proveedor de prueba','PASIVO','ACREEDORA',3,true,'201.01','MXN',NULL),
      ('qa-f',co,'305-01-001','Resultado positivo','CAPITAL','ACREEDORA',3,true,'305.01','MXN',NULL),
      ('qa-h',co,'201-02-001','Proveedor externo','PASIVO','ACREEDORA',3,true,'201.02','USD',NULL),
      ('qa-i',co,'105-02-001','Cliente USD','ACTIVO','DEUDORA',3,true,'105.02','USD',NULL),
      ('qa-j',co,'105-01-001','Cliente MXN','ACTIVO','DEUDORA',3,true,'105.01','MXN',NULL),
      ('qa-k',co,'113-01-003','IVA retenido pendiente','ACTIVO','DEUDORA',3,true,'113.01','MXN',NULL),
      ('qa-l',co,'209-01-001','IVA pendiente','PASIVO','ACREEDORA',3,true,'209.01','MXN',NULL),
      ('qa-m',co,'119-01-001','IVA pendiente de acreditar','ACTIVO','DEUDORA',3,true,'119.01','MXN',NULL),
      ('qa-n',co,'216-02-002','IVA retenido PPD pendiente de pago','PASIVO','ACREEDORA',3,true,'216.10','MXN',NULL),
      ('qa-vat-paid',co,'118-01-001','IVA acreditable pagado','ACTIVO','DEUDORA',3,true,'118.01','MXN',NULL),
      ('qa-vat-cost',co,'601-01-012','IVA no acreditable','GASTOS','DEUDORA',3,true,'601.84','MXN',NULL),
      ('qa-bank-fee',co,'601-01-005','Comisiones Bancarias y Financieras','GASTOS','DEUDORA',3,true,'701.10','MXN',NULL),
      ('qa-loss',co,'701-01-001','Pérdida cambiaria','GASTOS','DEUDORA',3,true,'701.01','MXN',NULL),
      ('qa-gain',co,'702-01-001','Utilidad cambiaria','INGRESOS','ACREEDORA',3,true,'702.01','MXN',NULL),
      ('qa-g',co,'305-02-001','Resultado negativo','CAPITAL','DEUDORA',3,true,'305.02','MXN',NULL);
  INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,'bank:'||bank,'qa-a');
  INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,origin,review_status)
    SELECT 'year-'||i,co,'INGRESO',i,make_date(2026,least(i,12),CASE WHEN i=13 THEN 31 ELSE 15 END),
      2026,i,'Prueba','MANUAL','BORRADOR' FROM generate_series(1,13) i;
  INSERT INTO public.poliza_movements(id,poliza_id,account_id,account_code,account_name,cargo,abono)
    SELECT 'year-'||i||x.id,'year-'||i,x.id,x.code,x.name,
      CASE WHEN x.id='qa-a' THEN i ELSE 0 END,CASE WHEN x.id='qa-c' THEN i ELSE 0 END
    FROM generate_series(1,13) i CROSS JOIN public.accounts x WHERE x.id IN ('qa-a','qa-c');
  SET LOCAL ROLE authenticated;
  FOR n IN 1..13 LOOP
    PERFORM pg_temp.login(reviewer);
    PERFORM public.transition_poliza_review_status_atomic(co,'year-'||n,'REVISADA');
    PERFORM pg_temp.login(owner_id);
    PERFORM public.transition_poliza_review_status_atomic(co,'year-'||n,'APROBADA');
  END LOOP;
  RESET ROLE;
  original:=public.rebuild_source(co,2026)::text;
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.login(prep);
  PERFORM public.fiscal_dossier(co,202612,jsonb_build_object('action','upload',
    'pdf',encode(convert_to(E'%PDF-1.4\nControl anual ficticio\n%%EOF','UTF8'),'base64'),
    'data','{"kind":"support","rfc":"AAA010101AAA","name":"Dictamen.pdf","folio":"A-2026","reason":"Expediente anual inventado",
      "replaces":"","reference":"","paidOn":"","update":0,"surcharge":0,"concepts":[]}'::jsonb));
  v:=public.rebuild_exercise(co,2026,'start',jsonb_build_object('request',gen_random_uuid()));
  origin:=(v#>>'{books,snapshot,id}')::uuid; candidate:=(v#>>'{books,draft,id}')::uuid;
  IF public.exercise_version(co,2026,'preview') IS NOT NULL OR public.exercise_ledger(co,2026) IS NOT NULL
    THEN RAISE EXCEPTION 'La simulación anual debe nacer deshabilitada'; END IF;
  RESET ROLE;
  INSERT INTO public.rebuild_years(run_id,owner_id,active_book,enabled) VALUES((v->>'run')::uuid,owner_id,origin,true);
  SET LOCAL ROLE authenticated;
  v:=pg_temp.save_step(reviewer,v,'bank',jsonb_build_object('code','102-01-001','bankId',bank,'validFrom','2026-01-01'));
  SELECT (x->>'id')::uuid INTO STRICT acc FROM jsonb_array_elements(v#>'{books,draft,accounts}') x WHERE x->>'bankId'=bank::text;
  v:=pg_temp.save_step(prep,v,'opening',jsonb_build_object('accountId',acc,'date','2026-01-01','currency','MXN',
    'nominal','0.00','bankBalance','0.00','rate','1','mxn','0.00','transit','[]'::jsonb));
  v:=pg_temp.save_step(reviewer,v,'reviewOpening',jsonb_build_object('accountId',acc,'proposal',v->'request','decision','approve'));
  FOR n IN 1..12 LOOP
    RESET ROLE;
    first_day:=make_date(2026,n,1); last_day:=(first_day+interval '1 month - 1 day')::date;
    sid:=gen_random_uuid(); proof:='sha256:'||lpad(to_hex(n),64,'0');
    stmt:=jsonb_build_object('org',org,'id',sid,'bankId',bank,'version',1,'status','received','support',proof,
      'currency','MXN','from',first_day,'to',last_day);
    path:=public.erp27_receive_bank(token,stmt,true)->>'objectName';
    INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('librecarga-bank',path,'{"mimetype":"application/pdf","size":500}');
    PERFORM public.erp27_receive_bank(token,stmt,false);
    SELECT jsonb_agg(jsonb_build_object('date',CASE WHEN i=13 THEN last_day ELSE first_day+14 END,
        'reference','LAB-'||i,'description','Ejemplo','amount',i,'page',1,'id',gen_random_uuid()) ORDER BY i)
      INTO rows_data FROM generate_series(n,CASE WHEN n=12 THEN 13 ELSE n END) i;
    PERFORM public.erp27_receive_bank(token,stmt||jsonb_build_object('version',2,'status','verified','lines',rows_data,
      'opening',val,'closing',val+n+CASE WHEN n=12 THEN 13 ELSE 0 END),false);
    val:=val+n;
    SET LOCAL ROLE authenticated;
    v:=pg_temp.save_step(prep,v,'importBridge',jsonb_build_object('accountId',acc,'statement',sid,'version',2,
      'evidence',proof,'lines',(SELECT jsonb_agg(x->'id') FROM jsonb_array_elements(rows_data) x)));
    SELECT jsonb_agg(jsonb_build_object('line',l->>'id','movement','year-'||(i->>'amount')||'qa-a',
        'nominal',(i->>'amount')||'.00','rate','1','mxn',(i->>'amount')||'.00'))
      INTO d FROM jsonb_array_elements(rows_data) i JOIN jsonb_array_elements(v#>'{cash,lines}') l
        ON l->>'sourceKey'='LC:'||sid||':'||(i->>'id');
    v:=pg_temp.save_step(prep,v,'allocate',jsonb_build_object('reason','Cobros simulados de laboratorio','parts',d));
    v:=pg_temp.save_step(reviewer,v,'reviewGroup',jsonb_build_object('proposal',v->'request','decision','approve'));
    IF n=11 AND public.exercise_version(co,2026,'preview')->'alerts'='[]' THEN RAISE EXCEPTION 'Falta diciembre'; END IF;
  END LOOP;
  PERFORM pg_temp.login(prep);
  info:=public.exercise_version(co,2026,'preview');
  IF info->'alerts'<>'[]' OR info#>>'{draft,12,journals}' IS DISTINCT FROM '1'
    THEN RAISE EXCEPTION 'Revisar controles de cierre %',info->'alerts'; END IF;
  backup:=public.exercise_ledger(co,2026);
  -- ANNUAL_READY
  -- Ejercicio completo de origen, dos invoices USD liquidadas con una
  -- transferencia MXN. Revertir sólo esta rama para probar también la reversión anual.
  DECLARE snap jsonb; scope jsonb; choice jsonb; plan jsonb; line jsonb; denied jsonb; ledger26 jsonb; req jsonb; ack jsonb;
  BEGIN
    packet:=gen_random_uuid();
    command:=jsonb_build_object('run',v->'run','revision',v->'revision','generation',0,'digest',info->'digest',
      'target',info->'target','document',v#>'{workspace,documents,0,id}','request',packet,'reason','Laboratorio de cartera para ejercicio siguiente.');
    PERFORM public.exercise_version(co,2026,'seal',command);
    approval:=command||jsonb_build_object('request',gen_random_uuid(),'packet',packet);
    PERFORM pg_temp.login(reviewer);
    PERFORM public.exercise_version(co,2026,'review',approval);
    PERFORM pg_temp.login(owner_id);
    PERFORM public.exercise_version(co,2026,'activate',approval||jsonb_build_object('request',gen_random_uuid()));
    FOR n IN 1..2 LOOP
      RESET ROLE;
      INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,serie,folio,emisor_rfc,emisor_nombre,
        receptor_rfc,receptor_nombre,concepto_principal,xml_raw,moneda,tipo_cambio,subtotal,total,iva_trasladado,iva_retenido,
        metodo_pago,is_foreign_no_cfdi,review_origin)
        VALUES('qa-fx-'||n,co,'EXT-QA-'||n,'2026-10-04','I','RECIBIDO','EXT','FX-10'||n,'XEXX010101000','Transportes prueba',
          'AAA010101AAA','Laboratorio','Flete','','USD',18.50,n,n,0,0,'PPD',true,'{"country":"USA","taxId":"XX"}');
      SET LOCAL ROLE authenticated;
      PERFORM pg_temp.login(prep);
      d:=public.fiscal_dossier(co,202610,jsonb_build_object('action','upload',
        'pdf',encode(convert_to(E'%PDF-1.4\nInvoice ficticia FX-10'||n||' USD '||n||E'\n%%EOF','UTF8'),'base64'),
        'data',jsonb_build_object('kind','support','rfc','AAA010101AAA','name','Invoice-'||n||'.pdf','folio','SIM-'||n,
           'reason','Soporte sintético de la compra','replaces','','reference','','paidOn','','update',0,'surcharge',0,'concepts','[]'::jsonb)));
      SELECT jsonb_object_agg(x->>'code',x->'id') INTO current_data
        FROM jsonb_array_elements(public.exercise_posting(co,2026,'list')->'accounts') x;
      PERFORM pg_temp.operation(prep,'prepare',jsonb_build_object('kind','entry','document',d->'id',
        'choice',jsonb_build_object('id','qa-fx-'||n,'operation',current_data->'601-01-001','counter',current_data->'201-02-001')));
      PERFORM pg_temp.operation(reviewer,'approve');
      SELECT x INTO STRICT d FROM jsonb_array_elements(public.erp27_fiscal(co,2026,10,NULL)) x WHERE x->>'document'='qa-fx-'||n;
      PERFORM public.erp27_fiscal(co,2026,10,jsonb_build_object('document',d->'document','version',d->'version',
          'nature','Costo','decision','Procedente','reason','Servicio y soporte de laboratorio comprobados.'));
    END LOOP;
    PERFORM pg_temp.operation(prep,'prepare',jsonb_build_object('kind','entry','document',v#>'{workspace,documents,0,id}',
       'choice',jsonb_build_object('valuation','2026-12-31','rate','19')));
    PERFORM pg_temp.operation(reviewer,'approve');
    PERFORM pg_temp.operation(prep,'prepare',jsonb_build_object('kind','close','document',v#>'{workspace,documents,0,id}'));
    PERFORM pg_temp.operation(reviewer,'review');
    PERFORM pg_temp.operation(owner_id,'approve');
    RESET ROLE;
    INSERT INTO public.rebuild_access VALUES(co,2027,prep,'prepare'),(co,2027,reviewer,'review'),(co,2027,owner_id,'review');
    SET LOCAL ROLE authenticated;
    PERFORM pg_temp.login(prep);
    PERFORM public.fiscal_dossier(co,202701,jsonb_build_object('action','upload',
        'pdf',encode(convert_to(E'%PDF-1.4\nLAB-27 MXN 60 = USD 1 + USD 2 @20 FX-101 y FX-102\nTransferencia ficticia\n%%EOF','UTF8'),'base64'),
        'data','{"kind":"support","rfc":"AAA010101AAA","name":"Transferencia.pdf","folio":"LAB-27","reason":"Desglose sintético de la transferencia",
            "replaces":"","reference":"","paidOn":"","update":0,"surcharge":0,"concepts":[]}'::jsonb));
    sid:=gen_random_uuid(); proof:='sha256:'||repeat('7',64);
    stmt:=jsonb_build_object('org',org,'id',sid,'bankId',bank,'version',1,'status','received','support',proof,
        'currency','MXN','from','2027-01-01','to','2027-01-31');
    SET LOCAL ROLE service_role;
    path:=public.erp27_receive_bank(token,stmt,true)->>'objectName';
    RESET ROLE;
    INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('librecarga-bank',path,'{"mimetype":"application/pdf","size":500}');
    SET LOCAL ROLE service_role;
    PERFORM public.erp27_receive_bank(token,stmt,false);
    rows_data:=jsonb_build_array(jsonb_build_object('date','2027-01-14','reference','LAB-27','description','Transferencia de prueba',
      'amount',-60,'page',1,'id',gen_random_uuid()));
    PERFORM public.erp27_receive_bank(token,stmt||jsonb_build_object('version',2,'status','verified','lines',rows_data,
        'opening',91,'closing',31),false);
    RESET ROLE;
    IF jsonb_array_length(public.rebuild_next_bank_lines(co,2027)) IS DISTINCT FROM 1 OR
      jsonb_array_length(public.rebuild_next_portfolio(co,2027)) IS DISTINCT FROM 2 OR
      public.rebuild_next_bank_changed(co,2027) THEN RAISE EXCEPTION 'Sin cartera o sin línea bancaria'; END IF;
    SET LOCAL ROLE authenticated;
    PERFORM pg_temp.login(prep);
    ledger26:=public.exercise_ledger(co,2026);
    IF public.exercise_document_open(co,2026) OR NOT public.exercise_document_open(co,2027)
      THEN RAISE EXCEPTION 'Recepción documental fuera del ejercicio.'; END IF;
    snap:=public.exercise_next(co,2027,'list');
    IF snap->'alerts'<>'[]' OR snap->'closeBlocked'<>'true' THEN RAISE EXCEPTION 'Alertas %',snap->'alerts'; END IF;
    SELECT jsonb_object_agg(key,value) INTO scope FROM jsonb_each(snap) WHERE key IN ('book','generation','revision','digest');
    SELECT jsonb_object_agg(key,value) INTO line FROM jsonb_each(snap#>'{bankLines,0}') WHERE key IN ('statement','line','version');
    choice:=line||'{"rate":"1","allocations":[{"invoice":"EXT-QA-1","paid":"20","amount":"1"},{"invoice":"EXT-QA-2","paid":"40","amount":"2"}]}'::jsonb;
    IF EXISTS(SELECT FROM jsonb_array_elements(snap->'portfolio') i JOIN jsonb_array_elements(snap->'accounts') a
       ON a->'id'=i->'account' WHERE a->'selectable'<>'false' OR (i->>'closingRate')::numeric<>19)
       THEN RAISE EXCEPTION 'Auxiliar sin proteger o saldo histórico a TC incorrecto.'; END IF;
    FOR denied IN SELECT * FROM (VALUES
      (choice||'{"amount":"-60"}'),(choice||'{"version":1}'),(choice||'{"rate":"19"}'),
      (choice||jsonb_build_object('line',gen_random_uuid())),
      (jsonb_set(choice,'{allocations,0,amount}','"2"')),(jsonb_set(choice,'{allocations,0,paid}','"19.99"')),
      (jsonb_set(choice,'{allocations,0,amount}','1')),(jsonb_set(choice,'{allocations,0,amount}','"-1"')),
      (jsonb_set(choice,'{allocations,0,invoice}','"EXT-QA-2"'))) p(bad) LOOP
      BEGIN
        PERFORM public.exercise_next(co,2027,'preview',scope||jsonb_build_object('choice',denied));
        RAISE EXCEPTION 'Desglose inválido aceptado %',denied;
      EXCEPTION WHEN invalid_parameter_value OR serialization_failure THEN NULL; END;
    END LOOP;
    plan:=public.exercise_next(co,2027,'preview',scope||jsonb_build_object('choice',choice))->'plan';
    IF (plan#>>'{payment,fx}')::numeric IS DISTINCT FROM -3 OR (plan#>>'{lines,1,debit}')::numeric IS DISTINCT FROM 57
      OR (plan#>>'{lines,0,credit}')::numeric IS DISTINCT FROM 60 OR jsonb_array_length(plan->'lines')<>3
      OR public.exercise_next(co,2027,'list')<>snap THEN RAISE EXCEPTION 'Diferencia o duplicación en la vista previa %',plan; END IF;
    -- VISTA_DEMO_43
    -- Variante de la misma transferencia con una comisión incorporada al cargo.
    -- Se revierte al terminar para probar también el recorrido sin comisión.
    DECLARE
      proof_fee jsonb; fee_choice jsonb; fee_scope jsonb; before_fee jsonb; after_fee jsonb;
      fee_plan jsonb; fee_cmd jsonb; fee_ack jsonb; sign_cmd jsonb; invalid_fee jsonb; approval_fee jsonb;
    BEGIN
      SET LOCAL ROLE service_role;
      PERFORM public.erp27_receive_bank(token,stmt||jsonb_build_object('version',3,'status','verified',
        'lines',jsonb_set(rows_data,'{0,amount}','-65.80'),'opening',91,'closing',25.20),false);
      SET LOCAL ROLE authenticated;
      proof_fee:=public.fiscal_dossier(co,202701,jsonb_build_object('action','upload',
        'pdf',encode(convert_to(E'%PDF-1.4\nCOM-27 comision 5 e IVA 0.80 LAB-27 total 65.80\n%%EOF','UTF8'),'base64'),
        'data','{"kind":"support","rfc":"AAA010101AAA","name":"Comision.pdf","folio":"COM-27",
        "reason":"Desglose de la salida bancaria LAB-27","replaces":"","reference":"","paidOn":"","update":0,"surcharge":0,"concepts":[]}'::jsonb));
      before_fee:=public.exercise_next(co,2027,'list');
      fee_scope:=scope||jsonb_build_object('digest',before_fee->'digest');
      fee_choice:=choice||jsonb_build_object('version',3,'fee',
        jsonb_build_object('document',proof_fee->'id','amount','5.00','vat','0.80'));
      FOR invalid_fee IN SELECT bad FROM (VALUES
        (fee_choice-'fee'),(fee_choice#-'{fee,vat}'),(fee_choice#-'{fee,document}'),
        (jsonb_set(fee_choice,'{fee,vat}','0.80')),(jsonb_set(fee_choice,'{fee,amount}','"5.01"')),
        (jsonb_set(fee_choice,'{fee,status}','"approved"')),(jsonb_set(fee_choice,'{fee,document}',to_jsonb(gen_random_uuid()))),
        (jsonb_set(fee_choice,'{allocations,1,paid}','"45.80"'))) t(bad) LOOP
        BEGIN
          PERFORM public.exercise_next(co,2027,'preview',fee_scope||jsonb_build_object('choice',invalid_fee));
          RAISE EXCEPTION 'Se aceptó un desglose inválido de la comisión.';
        EXCEPTION WHEN invalid_parameter_value OR serialization_failure THEN NULL; END;
      END LOOP;
      fee_plan:=public.exercise_next(co,2027,'preview',fee_scope||jsonb_build_object('choice',fee_choice))->'plan';
      IF (fee_plan#>>'{payment,fx}')::numeric IS DISTINCT FROM -3
        OR (fee_plan#>>'{payment,fee,principalMxn}')::numeric IS DISTINCT FROM 60
        OR (fee_plan#>>'{payment,fee,amountMxn}')::numeric IS DISTINCT FROM 5
        OR (fee_plan#>>'{payment,fee,vatMxn}')::numeric IS DISTINCT FROM 0.80
        OR (fee_plan#>>'{lines,0,credit}')::numeric IS DISTINCT FROM 65.80
        OR fee_plan#>'{payment,bank}' IS DISTINCT FROM before_fee#>'{bankLines,0}'
        OR jsonb_array_length(fee_plan->'lines')<>5 OR before_fee<>public.exercise_next(co,2027,'list')
        THEN RAISE EXCEPTION 'Se alteró banco, comisión o pérdida con el cargo combinado.'; END IF;
      fee_cmd:=fee_scope||jsonb_build_object('request',gen_random_uuid(),'kind','entry','choice',fee_choice,
        'reason','Revisé transferencia y soporte separado de comisión.','document',snap#>'{documents,0,id}');
      BEGIN
        PERFORM public.exercise_next(co,2027,'prepare',fee_cmd||jsonb_build_object('document',proof_fee->'id'));
        RAISE EXCEPTION 'Se aceptó el mismo soporte para las dos operaciones.';
      EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
      fee_ack:=public.exercise_next(co,2027,'prepare',fee_cmd);
      IF public.exercise_ledger(co,2027)->'movements'<>'[]' THEN RAISE EXCEPTION 'La propuesta registró un cargo.'; END IF;
      PERFORM pg_temp.login(reviewer);
      sign_cmd:=fee_scope||jsonb_build_object('packet',fee_ack->'request','request',gen_random_uuid(),
        'revision',fee_ack->'revision','reason','Cotejé el importe del banco y la comisión.');
      BEGIN
        PERFORM public.fiscal_dossier(co,202701,jsonb_build_object('action','upload',
          'pdf',encode(convert_to(E'%PDF-1.4\nDesglose sustituido\n%%EOF','UTF8'),'base64'),
          'data',jsonb_build_object('kind','support','rfc','AAA010101AAA','name','Cambio.pdf','folio','COM-27-N',
            'reason','Reemplazo del soporte separado de comisión','replaces',proof_fee->>'id','reference','','paidOn','',
            'update',0,'surcharge',0,'concepts','[]'::jsonb)));
        IF public.exercise_next(co,2027,'list')->'alerts'='[]' THEN RAISE EXCEPTION 'Soporte cambiado sin alerta.'; END IF;
        PERFORM public.exercise_next(co,2027,'approve',sign_cmd);
        RAISE EXCEPTION 'Autorización con desglose sustituido.';
      EXCEPTION WHEN serialization_failure THEN NULL; END;
      approval_fee:=public.exercise_next(co,2027,'approve',sign_cmd);
      after_fee:=public.exercise_next(co,2027,'list');
      IF approval_fee<>public.exercise_next(co,2027,'approve',sign_cmd)
        OR after_fee->'feesPending' IS DISTINCT FROM 'true' OR after_fee->'closeBlocked'<>'true'
        OR after_fee->'alerts'<>'[]' OR after_fee->'bankLines'<>'[]' OR ledger26<>public.exercise_ledger(co,2026)
        OR jsonb_array_length(public.exercise_ledger(co,2027)->'movements')<>5
        OR EXISTS(SELECT FROM (VALUES ('102-01-001',25.20),('201-02-001',0),('701-01-001',3),
           ('601-01-005',5),('119-01-001',0.80)) t(code,balance)
           WHERE NOT EXISTS(SELECT FROM jsonb_array_elements(after_fee->'accounts') a
              WHERE a->>'code'=t.code AND (a->>'balance')::numeric=t.balance))
        THEN RAISE EXCEPTION 'Saldos incorrectos después del cargo completo.'; END IF;
      RAISE NOTICE 'Salida única 65.80 MXN, proveedor 60.00, comisión 5.00 e IVA pendiente 0.80. Pérdida 3.00.';
      -- COTEJO_50. El cargo ya está aprobado al llegar el XML. El vínculo
      -- no debe crear otro gasto, modificar la cartera ni liberar el cierre.
      DECLARE
        doc_ref text:='DF14CD31-6E1B-4AED-8BEE-72ECB3D51E66'; ctx jsonb:=jsonb_build_object('book',after_fee->'book');
        first_view jsonb; proposal jsonb; answer jsonb; v2 jsonb; v3 jsonb; decision jsonb; signed_ack jsonb;
        baseline jsonb:=public.exercise_ledger(co,2027);
      BEGIN
        RESET ROLE;
        INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,serie,folio,emisor_rfc,
          emisor_nombre,receptor_rfc,receptor_nombre,concepto_principal,clave_prod_serv,subtotal,iva_trasladado,total,xml_raw)
        VALUES('qa-banco-enero',co,doc_ref,'2027-01-01T00:00:00Z','I','RECIBIDO','B','100',
          'BAN010101AAA','BANCO SIMULADO','AAA010101AAA','EMPRESA SIMULADA','Comisión bancaria','84121500',5,0.8,5.8,
          $com$<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital"
              Version="4.0" TipoDeComprobante="I" Serie="B" Folio="100" Fecha="2027-01-01T12:00:00" FormaPago="03"
              MetodoPago="PUE" Moneda="MXN" Exportacion="01" SubTotal="5.00" Total="5.80" Sello="U0lNVUxBRE8=">
            <cfdi:Emisor Rfc="BAN010101AAA" Nombre="BANCO SIMULADO"/><cfdi:Receptor Rfc="AAA010101AAA" Nombre="EMPRESA SIMULADA"/>
            <cfdi:Conceptos><cfdi:Concepto ClaveProdServ="84121500" Cantidad="1" Descripcion="Comisión bancaria"
                ValorUnitario="5.00" Importe="5.00" ObjetoImp="02"><cfdi:Impuestos><cfdi:Traslados>
              <cfdi:Traslado Base="5.00" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="0.80"/>
            </cfdi:Traslados></cfdi:Impuestos></cfdi:Concepto></cfdi:Conceptos>
            <cfdi:Impuestos TotalImpuestosTrasladados="0.80"><cfdi:Traslados>
              <cfdi:Traslado Base="5.00" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="0.80"/>
            </cfdi:Traslados></cfdi:Impuestos>
            <cfdi:Complemento><tfd:TimbreFiscalDigital Version="1.1" UUID="DF14CD31-6E1B-4AED-8BEE-72ECB3D51E66"
              FechaTimbrado="2027-01-01T12:01:00" RfcProvCertif="PAC010101AAA" SelloCFD="U0lNVUxBRE8="
              NoCertificadoSAT="00000000000000000002" SelloSAT="U0lNVUxBRE8="/></cfdi:Complemento>
          </cfdi:Comprobante>$com$);
        SET LOCAL ROLE authenticated;
        PERFORM pg_temp.login(prep);
        -- El emisor requiere dos identidades y un soporte del ejercicio.
        DECLARE i jsonb; r jsonb; z jsonb; input jsonb; sample jsonb; views jsonb;
        BEGIN
         i:=public.exercise_fee_issuers(co,2027,'list',ctx);
         IF jsonb_array_length(i->'accounts')<>1 OR i->'blocked'<>'false' OR i->'active'<>'[]'
           THEN RAISE EXCEPTION 'Estado de emisores incorrecto %',i; END IF;
         views:=public.exercise_fees(co,2027,'list',ctx);
         BEGIN
           PERFORM public.exercise_fees(co,2027,'prepare',ctx||jsonb_build_object('request',gen_random_uuid(),'revision',0,
             'digest',views->'digest','reason','Comprobé banco, RFC y comisión del pago.','invoice','qa-banco-enero',
             'verified',true,'items',jsonb_build_array(jsonb_build_object('n',1,'packet',views#>'{fees,0,packet}'))));
           RAISE EXCEPTION 'Cotejo sin RFC verificado.';
         EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
         input:=ctx||jsonb_build_object('request',gen_random_uuid(),'revision',i->'revision','digest',i->'digest',
           'reason','Revisé cuenta y RFC del emisor.','verified',true,'bankId',before_fee#>'{bankLines,0,bankId}',
           'rfc','BAN010101AAA','from','2027-01-01','to','2027-12-31','document',proof_fee->'id');
         FOR sample IN SELECT sm.v FROM (VALUES
           ('{"from":"2026-12-31"}'::jsonb),('{"rfc":"BAN010132AAA"}'),('{"rfc":"AAA010101AAA"}'),
           ('{"bankId":"otra"}'),('{"from":"2027-02-30"}'),('{"to":"2028-01-01"}'),('{"verified":false}'),
           ('{"document":"otro"}'),('{"actor":"otro"}')) sm(v) LOOP
           BEGIN
             PERFORM public.exercise_fee_issuers(co,2027,'prepare',input||sample);
             RAISE EXCEPTION 'Entrada inválida aceptada %',sample;
           EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
         END LOOP;
         BEGIN
          PERFORM public.exercise_fee_issuers(co,2027,'list',jsonb_build_object('book',gen_random_uuid()));
          RAISE EXCEPTION 'Libro ajeno.';
         EXCEPTION WHEN insufficient_privilege THEN NULL; END;
         r:=public.exercise_fee_issuers(co,2027,'prepare',input);
         IF r<>public.exercise_fee_issuers(co,2027,'prepare',input) THEN RAISE EXCEPTION 'Preparación duplicada.'; END IF;
         BEGIN
           PERFORM public.exercise_fee_issuers(co,2027,'approve',input);
           RAISE EXCEPTION 'Autoaprobación.';
         EXCEPTION WHEN insufficient_privilege THEN NULL; END;
         PERFORM pg_temp.login(reviewer);
         i:=public.exercise_fee_issuers(co,2027,'list',ctx);
         input:=ctx||jsonb_build_object('request',gen_random_uuid(),'packet',r->'packet','revision',i->'revision','digest',i->'digest',
           'reason','Confirmé RFC y evidencia bancaria.','verified',true);
         BEGIN
           PERFORM public.fiscal_dossier(co,202701,jsonb_build_object('action','upload',
             'pdf',encode(convert_to(E'%PDF-1.4\nDesglose sustituido\n%%EOF','UTF8'),'base64'),
             'data',jsonb_build_object('kind','support','rfc','AAA010101AAA','name','Cambio.pdf','folio','COM-27-N',
             'reason','Reemplazo del soporte separado de comisión','replaces',proof_fee->>'id','reference','','paidOn','',
             'update',0,'surcharge',0,'concepts','[]'::jsonb)));
           IF public.exercise_fee_issuers(co,2027,'list',ctx)#>'{pending,stale}' IS DISTINCT FROM 'true' THEN
             RAISE EXCEPTION 'Sustitución del soporte no detectada.'; END IF;
           PERFORM public.exercise_fee_issuers(co,2027,'approve',input);
           RAISE EXCEPTION 'Se autorizó con soporte sustituido.';
         EXCEPTION WHEN serialization_failure THEN NULL; END;
         z:=public.exercise_fee_issuers(co,2027,'approve',input);
         IF z<>public.exercise_fee_issuers(co,2027,'approve',input) THEN RAISE EXCEPTION 'Aprobación duplicada.'; END IF;
         PERFORM pg_temp.login(prep);
         i:=public.exercise_fee_issuers(co,2027,'list',ctx);
         IF i#>'{active,0,valid}' IS DISTINCT FROM 'true' OR i->'pending'<>'null' THEN RAISE EXCEPTION 'Emisor no aprobado %',i; END IF;
         BEGIN
           PERFORM public.exercise_fee_issuers(co,2027,'prepare',ctx||jsonb_build_object('request',gen_random_uuid(),'revision',i->'revision','digest',i->'digest',
             'reason','Revisé cuenta y RFC del emisor.','verified',true,'bankId',before_fee#>'{bankLines,0,bankId}',
             'rfc','CAM010101AAA','from','2027-03-01','to','2027-09-30','document',proof_fee->'id'));
           RAISE EXCEPTION 'Doble autorización.';
         EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
         RAISE NOTICE 'Cuenta, RFC, soporte, periodo, libro ajeno, vigencia, doble aprobación y reintentos verificados.';
        END;
        first_view:=public.exercise_fees(co,2027,'list',ctx);
        IF first_view#>>'{invoices,0,uuid}' IS DISTINCT FROM doc_ref OR first_view#>'{fees,0,valid}' IS DISTINCT FROM 'true'
          OR first_view->'links'<>'[]' OR first_view->'revision'<>'0' THEN RAISE EXCEPTION 'No reconoce CFDI o pago.'; END IF;
        proposal:=ctx||jsonb_build_object('request',gen_random_uuid(),'revision',0,'digest',first_view->'digest',
          'reason','Comprobé banco, RFC y comisión del pago.','invoice','qa-banco-enero','verified',true,
          'items',jsonb_build_array(jsonb_build_object('n',1,'packet',first_view#>'{fees,0,packet}')));
        BEGIN
          PERFORM public.exercise_fees(co,2027,'prepare',proposal||'{"base":5}');
          RAISE EXCEPTION 'El cliente decidió un importe.';
        EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
        answer:=public.exercise_fees(co,2027,'prepare',proposal);
        IF answer<>public.exercise_fees(co,2027,'prepare',proposal) THEN RAISE EXCEPTION 'Acuse cambiante.'; END IF;
        PERFORM pg_temp.login(reviewer);
        v2:=public.exercise_fees(co,2027,'list',ctx);
        decision:=ctx||jsonb_build_object('packet',answer->'request','request',gen_random_uuid(),'revision',1,
          'digest',v2->'digest','reason','Cotejé banco, XML y comisión del pago.','verified',true);
        BEGIN
          RESET ROLE;
          UPDATE public.cfdi_documents SET status_sat='CANCELADO' WHERE company_id=co AND id='qa-banco-enero';
          SET LOCAL ROLE authenticated;
          IF public.exercise_fees(co,2027,'list',ctx)#>'{pending,stale}' IS DISTINCT FROM 'true'
            THEN RAISE EXCEPTION 'Aceptó un CFDI cancelado.'; END IF;
          PERFORM public.exercise_fees(co,2027,'approve',decision);
          RAISE EXCEPTION 'Autorizó un CFDI cancelado.';
        EXCEPTION WHEN serialization_failure THEN NULL; END;
        signed_ack:=public.exercise_fees(co,2027,'approve',decision);
        v3:=public.exercise_fees(co,2027,'list',ctx);
        IF signed_ack<>public.exercise_fees(co,2027,'approve',decision) OR v3->'revision'<>'2'
          OR v3#>'{links,0,valid}' IS DISTINCT FROM 'true' OR v3->'pending'<>'null'
          OR baseline<>public.exercise_ledger(co,2027) OR ledger26<>public.exercise_ledger(co,2026)
          OR public.exercise_next(co,2027,'list')->'feesPending' IS DISTINCT FROM 'true'
          THEN RAISE EXCEPTION 'El cotejo afectó el libro o el tratamiento fiscal.'; END IF;
        PERFORM pg_temp.login(prep);
        BEGIN
          PERFORM public.exercise_fees(co,2027,'prepare',proposal||jsonb_build_object(
            'request',gen_random_uuid(),'revision',2,'digest',v3->'digest'));
          RAISE EXCEPTION 'Una comisión se adjudicó dos veces.';
        EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
        -- Simular la baja y volver al cotejo vigente para las pruebas fiscales.
        BEGIN
          DECLARE i jsonb; r jsonb; views jsonb;
          BEGIN
           PERFORM pg_temp.login(prep);
           i:=public.exercise_fee_issuers(co,2027,'list',ctx);
           r:=public.exercise_fee_issuers(co,2027,'prepare',ctx||jsonb_build_object('request',gen_random_uuid(),
             'revision',i->'revision','digest',i->'digest','reason','Revoco la acreditación anterior.','verified',true,'revoke',i#>'{active,0,packet}'));
           PERFORM pg_temp.login(reviewer);
           i:=public.exercise_fee_issuers(co,2027,'list',ctx);
           PERFORM public.exercise_fee_issuers(co,2027,'approve',ctx||jsonb_build_object('request',gen_random_uuid(),'packet',r->'packet',
             'revision',i->'revision','digest',i->'digest','reason','Confirmé la baja del emisor.','verified',true));
           i:=public.exercise_fee_issuers(co,2027,'list',ctx);
           views:=public.exercise_fees(co,2027,'list',ctx);
           IF i->'affected'<>'1' OR i->'active'<>'[]' OR jsonb_array_length(i->'history')<>4
            OR views#>'{links,0,valid}' IS DISTINCT FROM 'false' OR baseline<>public.exercise_ledger(co,2027)
            OR ledger26<>public.exercise_ledger(co,2026) THEN RAISE EXCEPTION 'La baja debe invalidar el cotejo y preservar saldos.'; END IF;
           RAISE NOTICE 'La baja del emisor invalidó el cotejo. Conservó el mayor de ambos ejercicios y cuatro eventos.';
           PERFORM pg_temp.login(prep);
          END;
          RAISE EXCEPTION USING ERRCODE='Z0052';
        EXCEPTION WHEN SQLSTATE 'Z0052' THEN NULL; END;
        RAISE NOTICE 'CFDI bancario vinculado una sola vez. Mayor intacto y dictamen pendiente.';
        -- Dictamen con control SAT simulado, vigencia, doble autorización y reversión.
        DECLARE
          v jsonb; cmd jsonb; ac jsonb; approval jsonb; signed jsonb; post jsonb;
          action_name text; times int:=0; expect_dr numeric; expect_exp numeric;
        BEGIN
          PERFORM pg_temp.login(prep);
          RESET ROLE;
          INSERT INTO public.sat_watch(doc,company_id,uuid,verified,priority,checked_at)
            VALUES('qa-banco-enero',co,doc_ref,'VIGENTE',0,now()-interval '25 hours')
            ON CONFLICT(doc) DO UPDATE SET checked_at=excluded.checked_at,verified='VIGENTE',priority=0,last_error=NULL;
          SET LOCAL ROLE authenticated;
          v:=public.exercise_fee_vat(co,2027,'list',ctx);
          IF v#>'{options,0,fresh}' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'Aceptó vigilancia vencida.'; END IF;
          BEGIN
            PERFORM public.exercise_fee_vat(co,2027,'prepare',ctx||jsonb_build_object('request',gen_random_uuid(),
             'revision',v->'revision','digest',v->'digest','invoice','qa-banco-enero','treatment','credit',
             'verified',true,'reason','No debe permitir una consulta vencida.'));
            RAISE EXCEPTION 'Acreditó sin verificación reciente.';
          EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
          RESET ROLE;
          UPDATE public.sat_watch SET checked_at=now() WHERE doc='qa-banco-enero';
          SET LOCAL ROLE authenticated;
          FOREACH action_name IN ARRAY ARRAY['partial','reverse','expense','reverse','credit'] LOOP
            PERFORM pg_temp.login(prep);
            v:=public.exercise_fee_vat(co,2027,'list',ctx);
            IF v#>'{options,0,intact}' IS DISTINCT FROM 'true' OR v#>'{options,0,complete}' IS DISTINCT FROM 'true'
               OR v->'blocked'<>'false' THEN RAISE EXCEPTION 'Perdió el cotejo o se bloqueó el dictamen.'; END IF;
            cmd:=ctx||jsonb_build_object('request',gen_random_uuid(),'revision',v->'revision','digest',v->'digest',
             'verified',true,'reason','Revisé el soporte, el pago y la proporción de IVA.')
             ||CASE WHEN action_name='reverse' THEN jsonb_build_object('reverse',v#>'{decisions,0,packet}')
               ELSE jsonb_build_object('invoice','qa-banco-enero','treatment',action_name) END
             ||CASE WHEN action_name='partial' THEN '{"credit":"0.35"}'::jsonb ELSE '{}' END;
            IF times=0 THEN
              BEGIN
                PERFORM public.exercise_fee_vat(co,2027,'prepare',cmd||'{"credit":"0.81"}');
                RAISE EXCEPTION 'Aprobó más IVA del disponible.';
              EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
            ELSE
              IF action_name='reverse' THEN
                BEGIN
                  PERFORM public.exercise_fee_vat(co,2027,'prepare',(cmd-'reverse')||'{"invoice":"qa-banco-enero","treatment":"credit"}');
                  RAISE EXCEPTION 'Dictamen duplicado.';
                EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
              END IF;
            END IF;
            ac:=public.exercise_fee_vat(co,2027,'prepare',cmd);
            IF ac<>public.exercise_fee_vat(co,2027,'prepare',cmd) THEN RAISE EXCEPTION 'Solicitud duplicada.'; END IF;
            BEGIN
              PERFORM public.exercise_fee_vat(co,2027,'approve',ctx||'{"verified":true}');
              RAISE EXCEPTION 'Permitió autoaprobación.';
            EXCEPTION WHEN insufficient_privilege THEN NULL; END;
            PERFORM pg_temp.login(reviewer);
            v:=public.exercise_fee_vat(co,2027,'list',ctx);
            approval:=ctx||jsonb_build_object('request',gen_random_uuid(),'revision',v->'revision','digest',v->'digest',
              'packet',ac->'packet','verified',true,'reason','Confirmo decisión fiscal y destino contable del IVA.');
            BEGIN
              RESET ROLE;
              UPDATE public.sat_watch SET priority=1 WHERE doc='qa-banco-enero';
              SET LOCAL ROLE authenticated;
              PERFORM public.exercise_fee_vat(co,2027,'approve',approval);
              RAISE EXCEPTION 'Permitió autorizar una vista desactualizada.';
            EXCEPTION WHEN serialization_failure THEN NULL; END;
            signed:=public.exercise_fee_vat(co,2027,'approve',approval);
            times:=times+1;
            post:=public.exercise_next(co,2027,'list');
            expect_dr:=CASE action_name WHEN 'partial' THEN 0.35 WHEN 'credit' THEN 0.80 ELSE 0 END;
            expect_exp:=CASE action_name WHEN 'partial' THEN 0.45 WHEN 'expense' THEN 0.80 ELSE 0 END;
            IF signed<>public.exercise_fee_vat(co,2027,'approve',approval)
              OR post->'feesPending' IS DISTINCT FROM to_jsonb(action_name='reverse') OR post->'alerts'<>'[]'
              OR post->'closeBlocked'<>'true' OR ledger26<>public.exercise_ledger(co,2026)
              OR EXISTS(SELECT FROM (VALUES ('102-01-001',25.20),('601-01-005',5),('119-01-001',0.8-expect_dr-expect_exp),
                ('118-01-001',expect_dr),('601-01-012',expect_exp)) t(code,balance)
                WHERE NOT EXISTS(SELECT FROM jsonb_array_elements(post->'accounts') a
                  WHERE a->>'code'=t.code AND (a->>'balance')::numeric=t.balance))
              THEN RAISE EXCEPTION 'Falló el dictamen % pendiente % alertas %',action_name,post->'feesPending',post->'alerts'; END IF;
          END LOOP;
          PERFORM pg_temp.login(prep);
          v:=public.exercise_fees(co,2027,'list',ctx);
          BEGIN
            PERFORM public.exercise_fees(co,2027,'prepare',ctx||jsonb_build_object('request',gen_random_uuid(),
              'revision',v->'revision','digest',v->'digest','verified',true,'reason','Intento de liberar sin reversión.',
              'release',v#>'{links,0,packet}'));
            RAISE EXCEPTION 'Perdió el respaldo del IVA sin revertir.';
          EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
          RESET ROLE;
          UPDATE public.cfdi_documents SET status_sat='CANCELADO' WHERE id='qa-banco-enero';
          SET LOCAL ROLE authenticated;
          IF public.exercise_next(co,2027,'list')->'feesPending' IS DISTINCT FROM 'true' OR
            public.exercise_fee_vat(co,2027,'list',ctx)#>'{decisions,0,valid}' IS DISTINCT FROM 'false'
            THEN RAISE EXCEPTION 'No reabrió el control tras cancelación.'; END IF;
          RAISE NOTICE 'IVA parcial 0.35/0.45, reversión, gasto 0.80, reversión y crédito 0.80. Banco 25.20 y 2026 intactos. Cancelación vuelve a bloquear.';
        END;
      END;
      RAISE EXCEPTION USING ERRCODE='Z0045';
    EXCEPTION WHEN SQLSTATE 'Z0045' THEN NULL; END;
    req:=scope||jsonb_build_object('document',snap#>'{documents,0,id}','choice',choice,'request',gen_random_uuid(),
      'kind','entry','reason','Verifiqué ambas invoices y el desglose del pago.');
    -- La misma revisión obsoleta conserva SQLSTATE directo. En PostgREST es
    -- un conflicto HTTP y no debe persistir ningún efecto de la solicitud.
    DECLARE problem text; info text;
    BEGIN
      PERFORM set_config('request.method','POST',true);
      PERFORM set_config('request.path','/rpc/exercise_next',true);
      PERFORM public.exercise_next(co,2027,'prepare',req||jsonb_build_object('digest',repeat('z',64)));
      RAISE EXCEPTION 'Se guardó sobre una revisión caduca';
    EXCEPTION WHEN SQLSTATE 'PGRST' THEN
      GET STACKED DIAGNOSTICS problem=MESSAGE_TEXT,info=PG_EXCEPTION_DETAIL;
      IF problem::jsonb->>'code' IS DISTINCT FROM '40001' OR info::jsonb->>'status' IS DISTINCT FROM '409'
        OR public.exercise_next(co,2027,'list')->'revision' IS DISTINCT FROM snap->'revision' THEN
        RAISE EXCEPTION 'Conflicto mal clasificado o registro duplicado'; END IF;
    END;
    BEGIN
      PERFORM public.exercise_next(co,2027,'prepare',req||jsonb_build_object('lines',plan->'lines'));
      RAISE EXCEPTION 'El cliente proporcionó partidas.';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    ack:=public.exercise_next(co,2027,'prepare',req);
    IF public.exercise_next(co,2027,'prepare',req)<>ack OR public.exercise_next(co,2027,'list')->'portfolio'<>snap->'portfolio'
      OR public.exercise_ledger(co,2027)->'movements'<>'[]' THEN RAISE EXCEPTION 'Se contabilizó sin aprobación.'; END IF;
    approval:=scope||jsonb_build_object('packet',ack->'request','request',gen_random_uuid(),'revision',ack->'revision',
      'reason','Verifiqué la factura y la transferencia bancaria.');
    BEGIN
      PERFORM public.exercise_next(co,2027,'approve',approval);
      RAISE EXCEPTION 'El auxiliar aprobó su envío.';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    PERFORM pg_temp.login(reviewer);
    BEGIN
      PERFORM public.exercise_next(co,2027,'preview',scope||jsonb_build_object('choice',choice));
      RAISE EXCEPTION 'El revisor pudo preparar.';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    -- Cambiar permisos mientras hay una propuesta no expone la evidencia
    -- bancaria ni permite firmar con el sello de una vista anterior.
    BEGIN
      RESET ROLE;
      DELETE FROM public.erp27_pilot WHERE company_id=co;
      SET LOCAL ROLE authenticated;
      IF NOT public.exercise_protected(co,2027) OR public.exercise_document_open(co,2027) THEN
        RAISE EXCEPTION 'Suspender un piloto reabrió un diario protegido.'; END IF;
      BEGIN
        PERFORM public.exercise_ledger(co,2027);
        RAISE EXCEPTION 'La suspensión expuso el libro o devolvió el diario histórico.';
      EXCEPTION WHEN insufficient_privilege THEN NULL; END;
      BEGIN
        PERFORM public.exercise_next(co,2027,'list');
        RAISE EXCEPTION 'La revocación permitió consultar la evidencia.';
      EXCEPTION WHEN insufficient_privilege THEN NULL; END;
      BEGIN
        PERFORM public.exercise_next(co,2027,'approve',approval);
        RAISE EXCEPTION 'El revisor usó una selección de banco sin permiso.';
      EXCEPTION WHEN insufficient_privilege THEN NULL; END;
      RAISE SQLSTATE 'Z9999'; -- revertir la suspensión de este caso
    EXCEPTION WHEN SQLSTATE 'Z9999' THEN NULL; END;
    BEGIN
      RESET ROLE;
      UPDATE public.rebuild_access SET permission='read' WHERE company_id=co AND fiscal_year=2027 AND actor=reviewer;
      SET LOCAL ROLE authenticated;
      IF public.exercise_document_open(co,2027) THEN RAISE EXCEPTION 'El lector aún puede recibir CFDI.'; END IF;
      PERFORM public.exercise_next(co,2027,'approve',approval);
      RAISE EXCEPTION 'Un lector autorizó una aplicación.';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN
      RESET ROLE;
      DELETE FROM storage.objects WHERE bucket_id='librecarga-bank' AND name=path;
      SET LOCAL ROLE authenticated;
      PERFORM public.exercise_next(co,2027,'approve',approval);
      RAISE EXCEPTION 'Se autorizó sin PDF vigente.';
    EXCEPTION WHEN serialization_failure THEN NULL; END;
    ack:=public.exercise_next(co,2027,'approve',approval);
    IF public.exercise_next(co,2027,'approve',approval)<>ack THEN RAISE EXCEPTION 'Acuse no reproducible.'; END IF;
    snap:=public.exercise_next(co,2027,'list');
    IF snap->'revision'<>'2' OR snap->'bankLines'<>'[]' OR snap->'alerts'<>'[]'
      OR EXISTS(SELECT FROM jsonb_array_elements(snap->'portfolio') i WHERE (i->>'balance')::numeric<>0
             OR (i->>'bookBalance')::numeric<>0 OR i->'partial'<>'1')
      OR jsonb_array_length(public.exercise_ledger(co,2027)->'movements')<>3
      OR public.exercise_ledger(co,2026)<>ledger26 THEN RAISE EXCEPTION 'El diario o el arrastre cambiaron incorrectamente.'; END IF;
    PERFORM pg_temp.login(prep);
    BEGIN
      PERFORM public.exercise_next(co,2027,'preview',scope||jsonb_build_object('choice',choice,
        'digest',snap->'digest','revision',snap->'revision'));
      RAISE EXCEPTION 'Se volvió a ofrecer un pago ya aplicado.';
    EXCEPTION WHEN serialization_failure THEN NULL; END;
    RAISE NOTICE 'Enero. Un solo abono de 60 MXN, dos invoices USD, 57 MXN en libros, pérdida de 3 MXN.';
    RAISE EXCEPTION USING ERRCODE='Z0043';
  EXCEPTION WHEN SQLSTATE 'Z0043' THEN NULL; END;
  FOR n IN 0..1 LOOP
    BEGIN
      RESET ROLE;
      UPDATE public.rebuild_lines l SET original=l.original||'{"reference":"dato distinto"}'::jsonb
        WHERE l.book_id=candidate AND (l.allocation_id IS NULL)=(n=0);
      IF NOT FOUND THEN RAISE EXCEPTION 'Falta material para la prueba de integridad.'; END IF;
      SET LOCAL ROLE authenticated;
      IF public.exercise_version(co,2026,'preview')->'alerts'='[]' THEN
        RAISE EXCEPTION 'Una póliza balanceada perdió su origen sin alerta.';
      END IF;
      RAISE EXCEPTION USING ERRCODE='Z0004';
    EXCEPTION WHEN SQLSTATE 'Z0004' THEN NULL; END;
  END LOOP;
  FOR n IN 0..1 LOOP
    PERFORM pg_temp.login(prep);
    info:=public.exercise_version(co,2026,'preview');
    IF info->'alerts'<>'[]' OR info->>'stage'<>'draft' THEN RAISE EXCEPTION 'Bloqueo %',info->'alerts'; END IF;
    packet:=gen_random_uuid();
    command:=jsonb_build_object('run',v->'run','revision',v->'revision','generation',n,'digest',info->'digest',
      'target',info->'target','document',v#>'{workspace,documents,0,id}','request',packet,'reason','Informe anual y saldos iniciales comprobados.');
    IF n=0 THEN
      BEGIN
        PERFORM public.exercise_ledger(co,2026,0,candidate);
        RAISE EXCEPTION 'Un borrador se filtró al lector vigente.';
      EXCEPTION WHEN insufficient_privilege THEN NULL; END;
      BEGIN
        PERFORM public.exercise_version(co,2026,'seal',command||jsonb_build_object('document',gen_random_uuid()));
        RAISE EXCEPTION 'Informe no acreditado.';
      EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    END IF;
    reply:=public.exercise_version(co,2026,'seal',command);
    IF public.exercise_version(co,2026,'seal',command)<>reply THEN RAISE EXCEPTION 'Doble sello'; END IF;
    approval:=command||jsonb_build_object('request',gen_random_uuid(),'packet',packet);
    BEGIN
      PERFORM public.exercise_version(co,2026,'review',approval);
      RAISE EXCEPTION 'El preparador pudo dictaminar.';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    PERFORM pg_temp.login(owner_id);
    BEGIN
      PERFORM public.exercise_version(co,2026,'activate',approval);
      RAISE EXCEPTION 'Confirmación sin revisión.';
    EXCEPTION WHEN serialization_failure THEN NULL; END;
    PERFORM pg_temp.login(reviewer);
    IF n=0 THEN
      BEGIN
        PERFORM public.exercise_version(co,2026,'reject',approval);
        IF public.exercise_version(co,2026,'preview')->>'stage'<>'draft' THEN
          RAISE EXCEPTION 'No se devolvió el paquete observado a preparación.';
        END IF;
        RAISE EXCEPTION USING ERRCODE='Z0004';
      EXCEPTION WHEN SQLSTATE 'Z0004' THEN NULL; END;
    END IF;
    PERFORM public.exercise_version(co,2026,'review',approval);
    decision:=approval||jsonb_build_object('request',gen_random_uuid());
    BEGIN
      PERFORM public.exercise_version(co,2026,'activate',decision);
      RAISE EXCEPTION 'Se permitió sustituir sin el titular.';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    PERFORM pg_temp.login(owner_id);
    IF n=0 THEN
      BEGIN
        PERFORM public.fiscal_manage_staff(co,'rev-a',reviewer::text,false);
        PERFORM public.exercise_version(co,2026,'activate',decision);
        RAISE EXCEPTION 'Se aceptó una firma revocada.';
      EXCEPTION WHEN insufficient_privilege THEN NULL; END;
      BEGIN
        RESET ROLE;
        INSERT INTO public.period_locks(company_id,ejercicio,periodo,is_locked) VALUES(co,2026,13,true);
        SET LOCAL ROLE authenticated;
        PERFORM public.exercise_version(co,2026,'activate',decision);
        RAISE EXCEPTION 'Se ignoró el bloqueo del periodo 13.';
      EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
      BEGIN
        RESET ROLE;
        INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto)
          VALUES('next-year',co,'DIARIO',1,'2027-01-02',2027,1,'Dependencia posterior');
        SET LOCAL ROLE authenticated;
        PERFORM public.exercise_version(co,2026,'activate',decision);
        RAISE EXCEPTION 'Se ignoró la actividad en el ejercicio siguiente.';
      EXCEPTION WHEN serialization_failure THEN NULL; END;
      BEGIN
        PERFORM set_config('test.interrupt','yes',true);
        PERFORM public.exercise_version(co,2026,'activate',decision);
        RAISE EXCEPTION 'No hubo fallo simulado.';
      EXCEPTION WHEN SQLSTATE 'Z0002' THEN NULL; END;
      IF public.exercise_ledger(co,2026)<>backup THEN RAISE EXCEPTION 'El cambio parcial dejó vigente otro libro.'; END IF;
    END IF;
    reply:=public.exercise_version(co,2026,'activate',decision);
    IF reply IS DISTINCT FROM public.exercise_version(co,2026,'activate',decision)
      OR reply->'active'<>info->'target' OR (reply->>'generation')::int<>n+1 THEN RAISE EXCEPTION 'Acuse incorrecto.'; END IF;
    current_data:=public.exercise_ledger(co,2026,n+1);
    IF current_data->'book' IS DISTINCT FROM reply->'active' OR jsonb_array_length(current_data->'movements')<>26
      OR current_data#>>'{movements,25,polizas,periodo}' IS DISTINCT FROM '13' THEN RAISE EXCEPTION 'Cambio parcial.'; END IF;
    BEGIN
      PERFORM public.exercise_ledger(co,2026,n);
      RAISE EXCEPTION 'Lectura obsoleta.';
    EXCEPTION WHEN serialization_failure THEN NULL; END;
    BEGIN
      PERFORM public.exercise_version(co,2026,'activate',decision||jsonb_build_object('request',gen_random_uuid()));
      RAISE EXCEPTION 'Cambio de generación duplicado.';
    EXCEPTION WHEN serialization_failure THEN NULL; END;
    IF n=0 THEN
      BEGIN
        PERFORM pg_temp.auto_cycle(prep,reviewer,owner_id,(v#>>'{workspace,documents,0,id}')::uuid);
        RAISE EXCEPTION USING ERRCODE='Z0005';
      EXCEPTION WHEN SQLSTATE 'Z0005' THEN NULL; END;
      BEGIN
        PERFORM pg_temp.post_cycle(prep,reviewer,owner_id,(v#>>'{workspace,documents,0,id}')::uuid,origin,candidate,false);
        RAISE EXCEPTION USING ERRCODE='Z0005';
      EXCEPTION WHEN SQLSTATE 'Z0005' THEN NULL; END;
      BEGIN
        PERFORM pg_temp.post_cycle(prep,reviewer,owner_id,(v#>>'{workspace,documents,0,id}')::uuid,origin,candidate,true);
        RAISE EXCEPTION USING ERRCODE='Z0005';
      EXCEPTION WHEN SQLSTATE 'Z0005' THEN NULL; END;
      IF NOT EXISTS(SELECT FROM jsonb_array_elements(current_data->'accounts') x WHERE x->>'id'=acc::text AND x->>'code'='102-01-001')
        OR current_data->'accounts'=backup->'accounts'
        OR public.exercise_ledger(co,2026,1,origin)->'movements'<>backup->'movements'
        OR public.rebuild_exercise(co,2026,'workspace')#>>'{workspace,frozen}' IS DISTINCT FROM 'true'
        THEN RAISE EXCEPTION 'Se confundieron los catálogos o la versión histórica.'; END IF;
      BEGIN
        RESET ROLE;
        UPDATE public.rebuild_runs SET revision=revision+1 WHERE id=(v->>'run')::uuid;
        RAISE EXCEPTION 'Se alteró el contenido del libro sellado.';
      EXCEPTION WHEN serialization_failure THEN NULL; END;
      BEGIN
        RESET ROLE;
        UPDATE public.rebuild_years SET enabled=false WHERE run_id=(v->>'run')::uuid;
        SET LOCAL ROLE authenticated;
        IF public.exercise_ledger(co,2026)<>current_data THEN RAISE EXCEPTION 'Se ocultó el vigente al deshabilitar.'; END IF;
        RAISE EXCEPTION USING ERRCODE='Z0004';
      EXCEPTION WHEN SQLSTATE 'Z0004' THEN NULL; END;
    END IF;
  END LOOP;
  IF (current_data-'generation') IS DISTINCT FROM (backup-'generation') THEN RAISE EXCEPTION 'Reversión distinta del corte.'; END IF;
  RESET ROLE;
  IF (SELECT count(*) FROM public.rebuild_year_events)<>6 OR original<>public.rebuild_source(co,2026)::text
    OR (SELECT count(*) FROM public.erp27_bank_evidence WHERE company_id=co)<>24
    OR (SELECT count(*) FROM public.fiscal_evidence WHERE company_id=co)<>1
    OR EXISTS(SELECT FROM public.lc_proposals WHERE company_id=co) THEN RAISE EXCEPTION 'Alteración de origen o acuses.'; END IF;
END $year$;
ROLLBACK;
