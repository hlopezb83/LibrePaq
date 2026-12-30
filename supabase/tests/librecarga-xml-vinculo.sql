BEGIN;
-- El XML con otro total se bloquea. Una versión con diferencias de
-- formato reutiliza la póliza aprobada sin alterar la Bóveda.
DO $test$
DECLARE
  usr uuid:=gen_random_uuid(); org uuid:=gen_random_uuid(); co text:='xml_'||org;
  h text:=encode(sha256(convert_to(co,'UTF8')),'hex');
  own_rfc text:='AAA010101AAA'; other_rfc text:='BBB010101BBB';
  flow text; issuer text; receiver text; fiscal text; journal text; raw_xml text;
  base jsonb; payload jsonb; event jsonb; ack jsonb; blocked_id uuid;
  journals_before jsonb; docs_before jsonb;
  proposal public.lc_proposals;
BEGIN
  INSERT INTO auth.users(id,email) VALUES(usr,usr||'@example.test');
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Pruebas de XML',usr);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,usr,co,'Empresa de prueba',own_rfc,'601','64000');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',usr,'role','authenticated')::text,true);
  PERFORM public.lc_set_enabled(co,true);
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash) VALUES(co,org,own_rfc,'2026-01-01',h);

  FOREACH flow IN ARRAY ARRAY['sale','purchase'] LOOP
    fiscal:=upper(gen_random_uuid()::text);
    journal:='pol_'||fiscal;
    issuer:=CASE WHEN flow='sale' THEN own_rfc ELSE other_rfc END;
    receiver:=CASE WHEN flow='sale' THEN other_rfc ELSE own_rfc END;
    raw_xml:=format(
      '<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" Version="4.0" TipoDeComprobante="I" Sello="abc" '
      'Fecha="2026-08-12T12:00:00" MetodoPago="PPD" Moneda="MXN" SubTotal="116.00" Total="116.00">'
      '<cfdi:Emisor Rfc="%s"/><cfdi:Receptor Rfc="%s"/>'
      '<cfdi:Complemento><tfd:TimbreFiscalDigital xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" '
      'Version="1.1" SelloCFD="abc" SelloSAT="def" UUID="%s"/></cfdi:Complemento></cfdi:Comprobante>',
      issuer,receiver,fiscal);
    INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,
      receptor_rfc,receptor_nombre,concepto_principal,moneda,tipo_cambio,total,subtotal,xml_raw,status_sat,metodo_pago)
      VALUES(fiscal,co,fiscal,'2026-08-12T12:00:00Z','I',CASE WHEN flow='sale' THEN 'EMITIDO' ELSE 'RECIBIDO' END,
        issuer,'Emisor',receiver,'Receptor','Servicio','MXN',1,116,116,raw_xml,'VIGENTE','PPD');
    INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,cfdi_uuid,origin,review_status)
      VALUES(journal,co,'DIARIO',CASE WHEN flow='sale' THEN 1 ELSE 2 END,'2026-08-12',2026,8,
        'Servicio de prueba',fiscal,'ADD_AUTO','APROBADA');
    -- En la compra histórica la póliza cita el UUID sin enlace inverso.
    IF flow='sale' THEN
      UPDATE public.cfdi_documents SET poliza_id=journal WHERE company_id=co AND id=fiscal;
    END IF;
    SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) INTO journals_before FROM public.polizas p WHERE p.company_id=co;
    SELECT jsonb_agg(to_jsonb(d) ORDER BY d.id) INTO docs_before FROM public.cfdi_documents d WHERE d.company_id=co;

    base:=jsonb_build_object('org',org,'source',gen_random_uuid(),'kind',flow);
    payload:=jsonb_build_object('state','active','uuid',fiscal,'rfc',other_rfc,'date','2026-08-12',
      'amount',116,'currency','MXN','rate',1,'method','PPD','reference','XML-'||flow);
    blocked_id:=gen_random_uuid();
    event:=base||jsonb_build_object('id',blocked_id,'version',1,'data',
      payload||jsonb_build_object('xml',replace(raw_xml,' Total="116.00"',' Total="117.00"')));
    ack:=public.lc_receive(h,event);
    IF ack->>'status' IS DISTINCT FROM 'blocked' OR ack->>'poliza_id' IS NOT NULL
      OR ack->>'reason' IS DISTINCT FROM 'CFDI cancelado o discrepancia con la Bóveda' THEN
      RAISE EXCEPTION '%: se esperaba bloqueo por el total del XML: %',flow,ack;
    END IF;

    event:=base||jsonb_build_object('id',gen_random_uuid(),'version',2,'data',
      payload||jsonb_build_object('xml',CASE WHEN flow='sale' THEN replace(raw_xml,'/>',' />')
        ELSE replace(replace(raw_xml,'/>',' />'),'><',E'>\r\n  <')||E'\n' END));
    ack:=public.lc_receive(h,event);
    IF ack->>'status' IS DISTINCT FROM 'linked' OR ack->>'poliza_id' IS DISTINCT FROM journal
      OR public.lc_receive(h,event) IS DISTINCT FROM ack THEN
      RAISE EXCEPTION '%: vínculo incorrecto o reintento no idempotente: %',flow,ack;
    END IF;
    IF NOT EXISTS (SELECT FROM public.lc_proposals WHERE id=blocked_id AND status='superseded' AND poliza_id IS NULL)
      OR (SELECT count(*) FROM public.lc_proposals WHERE company_id=co AND kind=flow)<>2
      OR NOT EXISTS (SELECT FROM public.lc_proposals WHERE id=(event->>'id')::uuid AND status='linked' AND poliza_id=journal) THEN
      RAISE EXCEPTION '%: historial de propuestas incorrecto',flow;
    END IF;
    IF flow='purchase' THEN
      -- La revisión posterior de un documento de Bóveda sin enlace inverso
      -- aplica el mismo criterio. Un cambio de importe sigue siendo fatal.
      SELECT * INTO STRICT proposal FROM public.lc_proposals WHERE id=(event->>'id')::uuid;
      IF public.lc_document(proposal,NULL,NULL) IS DISTINCT FROM fiscal THEN
        RAISE EXCEPTION 'La revisión no recuperó el documento original';
      END IF;
      SELECT * INTO STRICT proposal FROM public.lc_proposals WHERE id=blocked_id;
      BEGIN
        PERFORM public.lc_document(proposal,NULL,NULL);
        RAISE EXCEPTION 'La revisión aceptó un cambio de importe';
      EXCEPTION WHEN raise_exception THEN
        IF SQLERRM<>'LC_DOCUMENT_MISMATCH' THEN RAISE; END IF;
      END;
    END IF;
    IF journals_before IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.polizas p WHERE p.company_id=co)
      OR docs_before IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(d) ORDER BY d.id) FROM public.cfdi_documents d WHERE d.company_id=co) THEN
      RAISE EXCEPTION '%: se duplicó o modificó una póliza o un CFDI',flow;
    END IF;
  END LOOP;
END $test$;
ROLLBACK;
