BEGIN;
DO $test$
DECLARE
  actor uuid:=gen_random_uuid(); org uuid:=gen_random_uuid(); co text:='rep-'||org;
  token text:=md5(co)||md5(co); debt text:=upper(gen_random_uuid()::text);
  event_id uuid; issued text:=upper(gen_random_uuid()::text); received text:=upper(gen_random_uuid()::text);
  duplicate text; rep text; side text; source_id text; payload jsonb; hdr jsonb; ack jsonb; ref jsonb;
  proof text:='<c:Comprobante xmlns:c="urn:test"><c:Complemento><c:Pagos><c:Pago MonedaP="MXN"><c:DoctoRelacionado IdDocumento="'||
    lower(debt)||'" NumParcialidad="01"/></c:Pago></c:Pagos></c:Complemento></c:Comprobante>';
BEGIN
  INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test');
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'REP',actor);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,actor,co,'Prueba','XAXX010101001','601','64000');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  PERFORM public.lc_set_enabled(co,true);
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash) VALUES(co,org,'XAXX010101001','2026-01-01',token);
  ref:=jsonb_build_array(jsonb_build_object('idDocumento',debt,'numParcialidad',1,'impPagado',100,
    'monedaDr','MXN','fechaPago','2026-01-12'));
  FOREACH side IN ARRAY ARRAY['EMITIDO','RECIBIDO'] LOOP
    event_id:=gen_random_uuid();
    duplicate:=upper(gen_random_uuid()::text);
    rep:=CASE WHEN side='EMITIDO' THEN issued ELSE received END;
    source_id:=CASE WHEN side='EMITIDO' THEN 'receipt' ELSE 'supplier:payment' END;
    INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,
      receptor_rfc,receptor_nombre,concepto_principal,moneda,tipo_cambio,total,xml_raw,uuid_relacionado,related_docs)
    SELECT n,co,n,'2026-01-12','P',side,CASE WHEN side='EMITIDO' THEN 'XAXX010101001' ELSE 'CCC010101CC1' END,'Emisor',
      CASE WHEN side='EMITIDO' THEN 'CCC010101CC1' ELSE 'XAXX010101001' END,'Receptor',
      'Pago','MXN',1,100,proof,debt,CASE WHEN n=rep THEN ref END FROM unnest(ARRAY[rep,duplicate]) n;
    hdr:='{"fecha":"2026-01-12","tipo":"DIARIO","evidenceOnly":true}';
    payload:=jsonb_build_object('date','2026-01-12','amount',100,'currency','MXN','rate',1,
      'reference','REP','relatedUuid',debt,'rfc','CCC010101CC1');
    IF side='EMITIDO' THEN
      payload:=payload||jsonb_build_object('state','active','uuid',rep);
    ELSE
      payload:=payload||'{"state":"pending","issue":"Seleccionar REP recibido"}';
      hdr:=hdr||jsonb_build_object('repUuid',rep);
    END IF;
    PERFORM public.lc_receive(token,jsonb_build_object('org',org,'kind','rep','id',event_id,
      'source',source_id,'data',payload,'version',1));
    BEGIN
      PERFORM public.lc_review(co,event_id,'approve',NULL,hdr,'[]');
      RAISE EXCEPTION 'Se aceptó una parcialidad repetida %',side;
    EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_REP_DUPLICATE' THEN RAISE; END IF; END;
    PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
    PERFORM public.sync_cfdi_sat_external_status(co,duplicate,'CANCELADO',NULL,NULL,NULL);
    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
    IF NOT public.lc_rep_check(co,event_id,rep) THEN RAISE EXCEPTION 'Una baja no debe duplicar la deuda'; END IF;
    PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
    PERFORM public.sync_cfdi_sat_external_status(co,duplicate,'VIGENTE',NULL,NULL,NULL);
    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
    UPDATE public.cfdi_documents SET xml_raw=replace(proof,'NumParcialidad="01"','NumParcialidad="2"') WHERE id=duplicate;
    IF NOT public.lc_rep_check(co,event_id,rep) THEN RAISE EXCEPTION 'Otra parcialidad bloqueada'; END IF;
    UPDATE public.cfdi_documents SET related_docs=NULL,xml_raw=replace(proof,'MonedaP="MXN"','MonedaP="USD" TipoCambioP="1"')
      WHERE id=rep;
    BEGIN
      PERFORM public.lc_review(co,event_id,'approve',NULL,hdr,'[]');
      RAISE EXCEPTION 'Se aceptó paridad USD=1 en XML';
    EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_BANK_CURRENCY' THEN RAISE; END IF; END;
    UPDATE public.cfdi_documents SET related_docs=ref WHERE id=rep;
    BEGIN
      PERFORM public.lc_rep_check(co,event_id,rep);
      RAISE EXCEPTION 'El JSON parcial ocultó una conversión sin paridad del XML';
    EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_BANK_CURRENCY' THEN RAISE; END IF; END;
    UPDATE public.cfdi_documents SET related_docs=NULL,xml_raw='<sin-desglose/>' WHERE id=rep;
    BEGIN
      PERFORM public.lc_review(co,event_id,'approve',NULL,hdr,'[]');
      RAISE EXCEPTION 'Se permitió aprobar un pago sin desglose';
    EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_REP_UNVERIFIED' THEN RAISE; END IF; END;
    UPDATE public.cfdi_documents SET related_docs=ref,xml_raw=proof WHERE id=rep;
    ack:=public.lc_review(co,event_id,'approve',NULL,hdr,'[]');
    IF ack->>'status' IS DISTINCT FROM 'linked' THEN RAISE EXCEPTION 'Falta acuse de evidencia %',ack; END IF;
    UPDATE public.cfdi_documents SET xml_raw=proof WHERE id=duplicate;
    IF public.lc_review(co,event_id,'approve',NULL,hdr,'[]')->>'status' IS DISTINCT FROM 'linked'
      THEN RAISE EXCEPTION 'Reintento inestable'; END IF;
  END LOOP;
  FOREACH side IN ARRAY ARRAY['payment','receipt'] LOOP
    event_id:=gen_random_uuid();
    PERFORM public.lc_receive(token,jsonb_build_object('org',org,'kind',side,'id',event_id,'source',gen_random_uuid(),
      'data','{"date":"2026-01-30","amount":100,"currency":"EUR","rate":1,"reference":"M","state":"active"}'::jsonb,'version',1));
    BEGIN
      PERFORM public.lc_review(co,event_id,'approve',NULL,'{"fecha":"2026-01-30","tipo":"DIARIO"}','[]');
      RAISE EXCEPTION 'Se aceptó paridad EUR=1 en %',side;
    EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_BANK_CURRENCY' THEN RAISE; END IF; END;
  END LOOP;
  IF EXISTS(SELECT FROM public.polizas WHERE company_id=co)
    OR has_function_privilege('authenticated','public.lc_rep_parts(jsonb,text)','EXECUTE')
    OR has_function_privilege('anon','public.lc_rep_check(text,uuid,text)','EXECUTE')
    THEN RAISE EXCEPTION 'Efecto de evidencia o acceso indebido'; END IF;
END $test$;
ROLLBACK;
