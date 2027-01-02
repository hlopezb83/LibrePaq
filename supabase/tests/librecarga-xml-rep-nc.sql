BEGIN;
-- Datos sintéticos. Las notas ya tienen póliza y el REP sólo respalda el pago.
DO $test$
DECLARE
  actor uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid(); org uuid:=gen_random_uuid();
  co text:='xml-'||org; other_co text:='xml-'||gen_random_uuid();
  own_rfc text:='AAA010101AAA'; other_rfc text:='BBB010101BBB';
  token text:=md5(co)||md5(co);
  flow text; fiscal text; related text; issuer text; receiver text; journal text;
  body text; pretty text; changed text; payment boolean;
  item jsonb; event jsonb; ack jsonb; report jsonb; old_id uuid; current_id uuid;
  docs_before jsonb; journals_before jsonb; proposal_before jsonb;
BEGIN
  IF NOT has_function_privilege('authenticated','public.lc_preview_xml_matches(text,uuid,text)','EXECUTE')
    OR EXISTS (SELECT FROM unnest(ARRAY['anon','service_role','authenticator']) r
      WHERE has_function_privilege(r,'public.lc_preview_xml_matches(text,uuid,text)','EXECUTE'))
    THEN RAISE EXCEPTION 'Permisos inesperados de la vista previa de XML'; END IF;

  INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test'),(outsider,outsider||'@example.test');
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Prueba de XML',actor);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,actor,co,'Prueba',own_rfc,'601','64000'),
          (other_co,actor,co,'Segunda empresa','CCC010101CC1','601','64000');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  PERFORM public.lc_set_enabled(co,true);
  PERFORM public.lc_set_enabled(other_co,true);
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash)
    VALUES(co,org,own_rfc,'2026-01-01',token),
          (other_co,gen_random_uuid(),'CCC010101CC1','2026-01-01',md5(other_co)||md5(other_co));

  FOREACH flow IN ARRAY ARRAY['sale_credit','purchase_credit','rep'] LOOP
    payment:=flow='rep';
    fiscal:=upper(gen_random_uuid()::text);
    related:=upper(gen_random_uuid()::text);
    issuer:=CASE WHEN flow='purchase_credit' THEN other_rfc ELSE own_rfc END;
    receiver:=CASE WHEN flow='purchase_credit' THEN own_rfc ELSE other_rfc END;
    body:=format(
      '<c:Comprobante xmlns:c="http://www.sat.gob.mx/cfd/4" xmlns:t="http://www.sat.gob.mx/TimbreFiscalDigital" '
      'xmlns:p="http://www.sat.gob.mx/Pagos20" Version="4.0" Sello="abc" Fecha="2026-08-12T12:00:00" %s>'
      '<c:Emisor Rfc="%s"/><c:Receptor Rfc="%s"/><c:Complemento>%s'
      '<t:TimbreFiscalDigital Version="1.1" SelloCFD="abc" SelloSAT="def" UUID="%s"/>'
      '</c:Complemento></c:Comprobante>',
      CASE WHEN payment THEN 'TipoDeComprobante="P" Moneda="XXX" Total="0"'
        ELSE 'TipoDeComprobante="E" Moneda="MXN" Total="116.00">'
          '<c:CfdiRelacionados TipoRelacion="01"><c:CfdiRelacionado UUID="'||related||'"/></c:CfdiRelacionados'
      END,issuer,receiver,
      CASE WHEN payment THEN
        '<p:Pagos Version="2.0"><p:Pago FechaPago="2026-08-11T12:00:00" MonedaP="USD" TipoCambioP="20.0000" Monto="5.80">'
        '<p:DoctoRelacionado IdDocumento="'||related||'" MonedaDR="USD" NumParcialidad="1" ImpPagado="5.80" ImpSaldoInsoluto="0"/>'
        '</p:Pago></p:Pagos>'
        ELSE '' END,fiscal);
    pretty:=replace(replace(body,'/>',' />'),'><',E'>\r\n  <')||E'\n';
    item:=jsonb_build_object('state','active','date','2026-08-12','uuid',fiscal,'relatedUuid',related,
      'rfc',other_rfc,'reference',flow,'xml',pretty,'amount',116,'currency','MXN','rate',1);
    IF payment THEN
      item:=item||'{"amount":5.80,"currency":"USD","rate":20,"paymentOn":"2026-08-11"}'::jsonb;
    END IF;
    IF public.lc_cfdi_xml_matches(flow,item,body) IS NOT TRUE
      OR public.lc_cfdi_xml_matches(flow,item||jsonb_build_object('xml',body),replace(body,'/>',' />')) IS NOT TRUE
      OR public.lc_cfdi_xml_matches(flow,item,'<?xml version="1.0" encoding="UTF-8"?>'||body) IS NOT FALSE
      OR public.lc_cfdi_xml_matches(flow,item||'{"state":"cancelled"}',body) IS NOT FALSE
      OR public.lc_cfdi_xml_matches(CASE WHEN payment THEN 'sale_credit' ELSE 'rep' END,item,body) IS NOT FALSE
      THEN RAISE EXCEPTION '%: formato, tipo o vigencia incorrectos',flow; END IF;
    FOREACH changed IN ARRAY ARRAY[
      replace(body,related,gen_random_uuid()::text), replace(body,fiscal,gen_random_uuid()::text),
      replace(body,'Sello="abc"','Sello="xyz"'), replace(body,'SelloCFD="abc"','SelloCFD="xyz"'),
      replace(body,'SelloSAT="def"','SelloSAT="xyz"'), replace(body,issuer,'DDD010101DD1'),
      CASE WHEN payment THEN replace(body,'Monto="5.80"','Monto="5.81"') ELSE replace(body,'116.00','116.01') END,
      CASE WHEN payment THEN replace(body,'20.0000','20.0001') ELSE replace(body,'TipoRelacion="01"','TipoRelacion="04"') END,
      CASE WHEN payment THEN replace(body,'NumParcialidad="1"','NumParcialidad="2"') ELSE replace(body,'Moneda="MXN"','Moneda="USD"') END
    ] LOOP
      IF changed=body OR public.lc_cfdi_xml_matches(flow,item,changed) IS NOT FALSE
        THEN RAISE EXCEPTION '%: aceptó un cambio sustantivo',flow; END IF;
    END LOOP;
    IF payment THEN
      FOREACH changed IN ARRAY ARRAY[
        replace(body,'Version="2.0"','Version="1.0"'), replace(body,'/Pagos20','/Pagos'),
        replace(body,'p:DoctoRelacionado','p:Otro'), replace(body,'IdDocumento="'||related||'"','IdDocumento=""'),
        replace(body,'</c:Comprobante>',
          '<c:Complemento><p:Pagos Version="2.0"/></c:Complemento></c:Comprobante>')
      ] LOOP
        IF public.lc_cfdi_xml_matches(flow,item||jsonb_build_object('xml',changed),replace(changed,'/>',' />')) IS NOT FALSE
          THEN RAISE EXCEPTION 'Aceptó un REP sin Pagos 2.0 o sin documento relacionado'; END IF;
      END LOOP;
    END IF;

    journal:=NULL;
    IF NOT payment THEN
      journal:='pol-'||fiscal;
      INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,cfdi_uuid,origin,review_status)
        VALUES(journal,co,'DIARIO',CASE WHEN flow='sale_credit' THEN 1 ELSE 2 END,'2026-08-12',2026,8,
          'Nota de prueba',fiscal,'ADD_AUTO','APROBADA');
    END IF;
    INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,
      receptor_rfc,receptor_nombre,concepto_principal,moneda,tipo_cambio,total,xml_raw,uuid_relacionado,status_sat,poliza_id)
      VALUES(fiscal,co,fiscal,'2026-08-12T12:00:00Z',CASE WHEN payment THEN 'P' ELSE 'E' END,
        CASE WHEN flow='purchase_credit' THEN 'RECIBIDO' ELSE 'EMITIDO' END,
        issuer,'Emisor',receiver,'Receptor',flow,'MXN',1,116,body,related,'VIGENTE',journal);
    SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) INTO journals_before FROM public.polizas p WHERE p.company_id=co;
    SELECT jsonb_agg(to_jsonb(d) ORDER BY d.id) INTO docs_before FROM public.cfdi_documents d WHERE d.company_id=co;

    old_id:=gen_random_uuid();
    event:=jsonb_build_object('org',org,'kind',flow,'source',gen_random_uuid(),'id',old_id,'version',1,
      'data',item||jsonb_build_object('xml',replace(pretty,related,gen_random_uuid()::text)));
    ack:=public.lc_receive(token,event);
    IF ack->>'status' IS DISTINCT FROM 'blocked' OR ack->>'poliza_id' IS NOT NULL
      OR public.lc_preview_xml_matches(co,old_id,fiscal) IS NOT FALSE
      OR public.lc_history_report(co,2026,8,'all',0,fiscal)#>>'{rows,0,xml}' IS DISTINCT FROM 'different'
      THEN RAISE EXCEPTION '%: no detectó la relación alterada: %',flow,ack; END IF;

    -- Una coincidencia de XML no debe levantar un bloqueo histórico por sí sola.
    old_id:=gen_random_uuid();
    event:=event||jsonb_build_object('id',old_id,'version',2,'data',item||'{"issue":"Revisión pendiente"}');
    ack:=public.lc_receive(token,event);
    SELECT to_jsonb(p) INTO STRICT proposal_before FROM public.lc_proposals p WHERE p.id=old_id;
    report:=public.lc_history_report(co,2026,8,'all',0,fiscal);
    IF ack->>'status' IS DISTINCT FROM 'blocked' OR ack->>'poliza_id' IS NOT NULL
      OR report#>>'{rows,0,xml}' IS DISTINCT FROM 'equivalent' OR report#>>'{rows,0,category}' IS DISTINCT FROM 'review'
      OR public.lc_preview_xml_matches(co,old_id,lower(fiscal)) IS NOT TRUE
      OR public.lc_preview_xml_matches(co,old_id,related) IS NOT FALSE
      OR public.lc_preview_xml_matches(other_co,old_id,fiscal) IS NOT FALSE
      OR public.lc_receive(token,event) IS DISTINCT FROM ack
      OR proposal_before IS DISTINCT FROM (SELECT to_jsonb(p) FROM public.lc_proposals p WHERE p.id=old_id)
      THEN RAISE EXCEPTION '%: vista previa o reintento del bloqueo incorrecto: %',flow,report; END IF;

    current_id:=gen_random_uuid();
    event:=event||jsonb_build_object('id',current_id,'version',3,'data',item);
    ack:=public.lc_receive(token,event);
    IF ack->>'status' IS DISTINCT FROM (CASE WHEN payment THEN 'pending' ELSE 'linked' END)
      OR ack->>'poliza_id' IS DISTINCT FROM journal OR public.lc_receive(token,event) IS DISTINCT FROM ack
      OR public.lc_preview_xml_matches(co,current_id,fiscal) IS NOT TRUE
      OR (SELECT count(*) FROM public.lc_proposals WHERE company_id=co AND kind=flow)<>3
      OR NOT EXISTS (SELECT FROM public.lc_proposals WHERE id=old_id AND status='superseded' AND poliza_id IS NULL)
      THEN RAISE EXCEPTION '%: recepción o reintento incorrecto: %',flow,ack; END IF;
    IF journals_before IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.polizas p WHERE p.company_id=co)
      OR docs_before IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(d) ORDER BY d.id) FROM public.cfdi_documents d WHERE d.company_id=co)
      THEN RAISE EXCEPTION '%: modificó o duplicó pólizas o documentos',flow; END IF;
  END LOOP;

  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',outsider,'role','authenticated')::text,true);
  BEGIN
    PERFORM public.lc_preview_xml_matches(co,current_id,fiscal);
    RAISE EXCEPTION 'La vista previa permitió consultar una empresa ajena';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_FORBIDDEN' THEN RAISE; END IF; END;
  PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
  PERFORM public.sync_cfdi_sat_external_status(co,fiscal,'CANCELADO',NULL,NULL,NULL);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  IF public.lc_preview_xml_matches(co,current_id,fiscal) IS NOT FALSE
    THEN RAISE EXCEPTION 'La vista previa aceptó un REP cancelado en Bóveda'; END IF;
END $test$;
ROLLBACK;
