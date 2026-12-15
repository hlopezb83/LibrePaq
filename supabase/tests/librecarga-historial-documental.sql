BEGIN;
DO $test$
DECLARE
  owner_id uuid:=gen_random_uuid(); org uuid:=gen_random_uuid(); co text:='hist_'||org;
  hash text:=encode(sha256(convert_to(org::text,'UTF8')),'hex');
  fiscal text:=upper(gen_random_uuid()::text); journal text:='pol_'||org;
  payload jsonb; event jsonb; ack jsonb; pending_id uuid:=gen_random_uuid();
BEGIN
  INSERT INTO auth.users(id,email) VALUES(owner_id,owner_id||'@example.test');
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Histórico de prueba',owner_id);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,owner_id,co,'Empresa de prueba','XAXX010101001','601','64000');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated')::text,true);
  PERFORM public.lc_set_enabled(co,true);
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash)
    VALUES(co,org,'XAXX010101001','2026-01-01',hash);
  payload:=jsonb_build_object('date','2026-12-09','amount',179.8,'currency','USD','rate',20,
    'reference','CON-B 29413','rfc','CCC010101CC1','state','active','uuid',fiscal);
  event:=jsonb_build_object('id',pending_id,'source','first','version',1,'org',org,'kind','purchase','data',payload);
  ack:=public.lc_receive(hash,event);
  IF ack->>'status' IS DISTINCT FROM 'pending' THEN RAISE EXCEPTION 'Sin antecedente: %',ack; END IF;
  INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,
      receptor_rfc,receptor_nombre,concepto_principal,moneda,tipo_cambio,total,xml_raw,serie,folio,status_sat,metodo_pago)
    VALUES(fiscal,co,fiscal,'2026-12-09','I','RECIBIDO','CCC010101CC1','Proveedor','XAXX010101001',
      'Empresa de prueba','Flete','USD',20,179.80,'<doc/>','CON-B','29413','VIGENTE','PPD');
  INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,cfdi_uuid,origin,review_status)
    VALUES(journal,co,'DIARIO',1,'2026-12-09',2026,12,'Factura histórica',fiscal,'ADD_AUTO','APROBADA');
  BEGIN
    UPDATE public.lc_proposals SET status='approved', poliza_id=NULL WHERE id=pending_id;
    RAISE EXCEPTION 'Se permitió aprobar después de la descarga';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'LC_ALREADY_POSTED%' THEN RAISE; END IF;
  END;
  event:=event||jsonb_build_object('id',gen_random_uuid(),'version',2);
  ack:=public.lc_receive(hash,event);
  IF ack->>'status' IS DISTINCT FROM 'linked' OR ack->>'poliza_id' IS DISTINCT FROM journal
    OR public.lc_receive(hash,event) IS DISTINCT FROM ack THEN RAISE EXCEPTION 'UUID histórico: %',ack; END IF;

  payload:=payload-'uuid';
  event:=event||jsonb_build_object('id',gen_random_uuid(),'source','pdf','data',payload);
  ack:=public.lc_receive(hash,event);
  IF ack->>'status' IS DISTINCT FROM 'blocked' OR position(fiscal IN coalesce(ack->>'reason',''))=0
    OR public.lc_receive(hash,event) IS DISTINCT FROM ack THEN RAISE EXCEPTION 'Cotejo por folio: %',ack; END IF;
  INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,
      receptor_rfc,receptor_nombre,concepto_principal,moneda,tipo_cambio,total,xml_raw,serie,folio,status_sat,metodo_pago)
    VALUES(gen_random_uuid()::text,co,upper(gen_random_uuid()::text),'2026-12-09','I','RECIBIDO','CCC010101CC1',
      'Proveedor','XAXX010101001','Empresa de prueba','Flete','USD',20,179.80,'<doc/>','CONB','29413','VIGENTE','PPD');
  event:=event||jsonb_build_object('id',gen_random_uuid(),'version',3);
  ack:=public.lc_receive(hash,event);
  IF ack->>'status' IS DISTINCT FROM 'blocked' OR coalesce(ack->>'reason','') NOT LIKE '%Varios CFDI%'
    OR (SELECT count(*) FROM public.polizas WHERE company_id=co)<>1 THEN RAISE EXCEPTION 'Ambigüedad: %',ack; END IF;
END $test$;
ROLLBACK;
