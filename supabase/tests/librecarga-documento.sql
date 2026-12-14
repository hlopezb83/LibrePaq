-- P1-05. La revisión conserva la identidad documental y la evidencia por evento.
BEGIN;
DO $test$
DECLARE
  owner_id uuid:=gen_random_uuid(); org uuid:=gen_random_uuid(); co text:='doc_'||org;
  hash text:=encode(sha256(convert_to(org::text,'UTF8')),'hex'); day0 date:='2026-11-22';
  supplier text:=co||':party'; cost text:=co||':cost'; payable text:=co||':payable';
  shipment uuid:=gen_random_uuid(); src text:=gen_random_uuid()::text;
  first_event uuid; ev uuid; event jsonb; d jsonb; h jsonb; row_cfdi jsonb; mov jsonb;
  ack jsonb; previous text; key text; file1 text:=org||'/'||repeat('1',64)||'.pdf';
  file2 text:=org||'/'||repeat('2',64)||'.pdf'; first_doc text; version_no integer;
  rejected boolean; amount numeric; stable_uuid text; expected text;
BEGIN
  INSERT INTO auth.users(id,email) VALUES(owner_id,owner_id||'@example.test');
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Prueba documentos',owner_id);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,owner_id,co,'Empresa de prueba','XAXX010101001','601','64000');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated')::text,true);
  PERFORM public.lc_set_enabled(co,true);
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash)
    VALUES(co,org,'XAXX010101001',day0-1,hash);
  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,initial_balance)
    VALUES(cost,co,'501.01','Costo','COSTOS','DEUDORA',1,true,'501.01',0),
      (payable,co,'201.01','Proveedores','PASIVO','ACREEDORA',1,true,'201.01',0);
  INSERT INTO public.third_parties(id,company_id,rfc,nombre,rol,pais,id_fiscal,cuenta_operacion_code,cuenta_contrapartida_code)
    VALUES(supplier,co,'XEXX010101000','Freight Test','PROVEEDOR','USA','QA-088','501.01','201.01');
  INSERT INTO storage.objects(bucket_id,name,metadata)
    VALUES ('librecarga-pdf',file1,'{"mimetype":"application/pdf","size":1050}'),
           ('librecarga-pdf',file2,'{"mimetype":"application/pdf","size":1200}');
  FOR version_no IN 1..3 LOOP
    amount:=CASE WHEN version_no=3 THEN 1990 ELSE 2000 END;
    expected:=CASE WHEN version_no=3 THEN file2 ELSE file1 END;
    ev:=gen_random_uuid();
    d:=jsonb_build_object('date',day0,'amount',amount,'currency','USD','rate',18.5,'reference','PC-827',
      'state','active','foreign',true,'thirdParty',org,'support','sha256:'||split_part(split_part(expected,'/',2),'.',1),
      'allocations',jsonb_build_array(jsonb_build_object('shipmentId',shipment,'reference','EXP-'||version_no,'mode','Marítimo','amount',amount)));
    event:=jsonb_build_object('id',ev,'source',src,'version',version_no,'org',org,'kind','purchase','data',d);
    ack:=public.lc_receive(hash,event);
    IF ack->>'status' IS DISTINCT FROM 'pending' THEN RAISE EXCEPTION 'No se recibió el cambio %',ack; END IF;
    key:='EXT-LC-'||upper(encode(sha256(convert_to(
      '['||to_json(co)::text||',"purchase",'||to_json(src)::text||','||version_no::text||']','UTF8')),'hex'));
    row_cfdi:=jsonb_build_object('uuid',key,'third_party_id',supplier,'fecha',day0,'tipo_comprobante','I',
      'direction','RECIBIDO','serie','EXT','folio','PC-827','emisor_rfc','XEXX010101000','emisor_nombre','Freight Test',
      'receptor_rfc','XAXX010101001','receptor_nombre','Empresa de prueba','concepto_principal','PC-827',
      'moneda','USD','tipo_cambio',18.5,'subtotal',amount,'total',amount,'metodo_pago','PPD','forma_pago','03',
      'uso_cfdi','G03','is_foreign_no_cfdi',true,'xml_raw','','tax_breakdown',jsonb_build_object('base0',amount));
    h:=jsonb_build_object('tipo','DIARIO','fecha',day0,'concepto','Ajuste del expediente');
    mov:=jsonb_build_array(
      jsonb_build_object('accountId',cost,'cargo',amount*18.5,'abono',0,'cargoMe',amount,'abonoMe',0,'tipoCambio',18.5,
        'monedaOrigen','USD','shipmentId',shipment,'referencia','EXP-'||version_no),
      jsonb_build_object('accountId',payable,'cargo',0,'abono',amount*18.5,'cargoMe',0,'abonoMe',amount,'tipoCambio',18.5,'monedaOrigen','USD'));
    IF version_no>1 THEN
      rejected:=false;
      BEGIN
        PERFORM public.lc_review(co,ev,'approve',null,h,mov,row_cfdi||'{"total":1}');
      EXCEPTION WHEN raise_exception THEN rejected:=SQLERRM='LC_DOCUMENT_MISMATCH'; END;
      IF NOT rejected OR NOT EXISTS(SELECT FROM public.cfdi_documents WHERE id=first_doc AND poliza_id=previous)
        OR public.lc_pdf(co,NULL,first_doc) IS DISTINCT FROM file1 THEN
        RAISE EXCEPTION 'La corrección inválida no conservó el original'; END IF;
    END IF;
    ack:=public.lc_review(co,ev,'approve',null,h,mov,row_cfdi);
    IF version_no=1 THEN
      first_event:=ev;
      SELECT id,uuid INTO STRICT first_doc,stable_uuid FROM public.cfdi_documents WHERE company_id=co;
    ELSIF NOT EXISTS(SELECT FROM public.polizas WHERE company_id=co AND reversed_poliza_id=previous) THEN
      RAISE EXCEPTION 'Falta la reversión del asiento anterior'; END IF;
    previous:=ack->>'poliza_id';
    IF (SELECT count(*) FROM public.cfdi_documents WHERE company_id=co)<>1
      OR NOT EXISTS(SELECT FROM public.cfdi_documents WHERE id=first_doc AND company_id=co AND uuid=stable_uuid
        AND poliza_id=previous AND total=amount AND status_sat='VIGENTE')
      OR (public.lc_balances(co,day0)->>'costs')::numeric IS DISTINCT FROM amount*18.5
      OR public.lc_pdf(co,NULL,first_doc) IS DISTINCT FROM expected
      OR public.lc_pdf(co,first_event,NULL) IS DISTINCT FROM file1
      OR public.lc_pdf(co,ev,NULL) IS DISTINCT FROM expected
      OR public.lc_pdf('other',NULL,first_doc) IS NOT NULL
      OR (public.lc_review(co,ev,'approve',null,h,mov,row_cfdi)->>'poliza_id') IS DISTINCT FROM previous
      THEN RAISE EXCEPTION 'Duplicidad o pérdida del historial en la versión %',version_no; END IF;
  END LOOP;
  IF (SELECT count(*) FROM public.lc_pdf_files WHERE company_id=co)<>3
    OR (SELECT count(*) FROM public.polizas WHERE company_id=co)<>5 THEN RAISE EXCEPTION 'Historial incompleto'; END IF;

  -- La baja contable de una factura sin XML no inventa un acuse del SAT.
  ev:=gen_random_uuid();
  ack:=public.lc_receive(hash,event||jsonb_build_object('id',ev,'version',4,'data',
    (d-'support')||jsonb_build_object('state','cancelled','cancelledOn',day0+1)));
  IF ack->>'status' IS DISTINCT FROM 'pending' THEN RAISE EXCEPTION 'Falta la propuesta de baja %',ack; END IF;
  PERFORM public.lc_review(co,ev,'approve',null,h||jsonb_build_object('fecha',day0+1),'[]');
  IF public.lc_reversed_foreign(co,ARRAY[first_doc]) IS DISTINCT FROM ARRAY[first_doc]
    OR cardinality(public.lc_reversed_foreign('other',ARRAY[first_doc]))<>0
    OR NOT EXISTS(SELECT FROM public.cfdi_documents WHERE id=first_doc AND status_sat='VIGENTE')
    OR (public.lc_balances(co,day0+1)->>'costs')::numeric<>0
    OR public.lc_pdf(co,NULL,first_doc) IS DISTINCT FROM file2 THEN RAISE EXCEPTION 'Baja sin XML inconsistente'; END IF;
  ev:=gen_random_uuid();
  ack:=public.lc_receive(hash,event||jsonb_build_object('id',ev,'version',5));
  IF ack->>'status' IS DISTINCT FROM 'pending' THEN RAISE EXCEPTION 'Falta nueva aprobación %',ack; END IF;
  key:='EXT-LC-'||upper(encode(sha256(convert_to(
    '['||to_json(co)::text||',"purchase",'||to_json(src)::text||',5]','UTF8')),'hex'));
  ack:=public.lc_review(co,ev,'approve',null,h,mov,row_cfdi||jsonb_build_object('uuid',key));
  IF ack->>'status' IS DISTINCT FROM 'approved'
    OR cardinality(public.lc_reversed_foreign(co,ARRAY[first_doc]))<>0
    OR (SELECT count(*) FROM public.cfdi_documents WHERE company_id=co)<>1
    OR NOT EXISTS(SELECT FROM public.cfdi_documents WHERE id=first_doc AND uuid=stable_uuid AND poliza_id=ack->>'poliza_id')
    OR (public.lc_balances(co,day0+1)->>'costs')::numeric IS DISTINCT FROM amount*18.5
    OR public.lc_pdf(co,first_event,NULL) IS DISTINCT FROM file1
    OR public.lc_pdf(co,NULL,first_doc) IS DISTINCT FROM file2
    THEN RAISE EXCEPTION 'Reactivación duplicada o pérdida del PDF'; END IF;
END $test$;
ROLLBACK;
