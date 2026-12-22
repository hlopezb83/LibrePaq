-- Simular un devengo anterior y una compra extranjera que cubre una parte de ese costo.
BEGIN;
DO $test$
DECLARE
  concepto uuid:=gen_random_uuid(); journal text:=gen_random_uuid()::text; previo uuid:=gen_random_uuid();
  resumen jsonb;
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
  IF public.erp27_document_capabilities(hash,org) IS NOT NULL OR
    has_function_privilege('authenticated','public.erp27_document_capabilities(text,uuid)','execute') OR
    has_function_privilege('anon','public.erp27_document_capabilities(text,uuid)','execute')
    THEN RAISE EXCEPTION 'Sin permiso o sin piloto'; END IF;
  INSERT INTO public.erp27_pilot VALUES(co);
  IF public.erp27_document_capabilities(hash,org)->>'costCoverage' IS DISTINCT FROM '1'
    OR public.erp27_document_capabilities(hash,org)->>'bankStatements' IS DISTINCT FROM '1'
    OR public.erp27_document_capabilities(hash,gen_random_uuid()) IS NOT NULL
    OR public.erp27_document_capabilities('otro',org) IS NOT NULL THEN RAISE EXCEPTION 'Capacidades del destinatario'; END IF;
  UPDATE public.lc_links SET receive_suspended=true WHERE company_id=co;
  IF public.erp27_document_capabilities(hash,org)->>'suspended' IS DISTINCT FROM 'true'
    THEN RAISE EXCEPTION 'Suspensión documental'; END IF;
  UPDATE public.lc_links SET receive_suspended=false WHERE company_id=co;
  INSERT INTO public.user_profiles(id,email,platform_role,status) VALUES(owner_id::text,owner_id||'@example.test','NONE','ACTIVO')
    ON CONFLICT(id) DO UPDATE SET platform_role='NONE',status='ACTIVO';
  INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,review_status)
    VALUES(journal,co,'DIARIO',100,'2026-10-03',2026,10,'Provisión','APROBADA');
  INSERT INTO public.lc_proposals(id,company_id,kind,source,version,digest,data,status,poliza_id)
    VALUES(previo,co,'accrual_cost',concepto,1,'previo','{"state":"active","amount":2100,"currency":"USD","originalAmount":2100,"coveredAmount":0}','approved',journal);
  version_no:=1;
    amount:=CASE WHEN version_no=3 THEN 1990 ELSE 2000 END;
    expected:=CASE WHEN version_no=3 THEN file2 ELSE file1 END;
    ev:=gen_random_uuid();
    d:=jsonb_build_object('date',day0,'amount',amount,'currency','USD','rate',18.5,'reference','PC-827',
      'state','active','foreign',true,'thirdParty',org,'support','sha256:'||split_part(split_part(expected,'/',2),'.',1),
      'allocations',jsonb_build_array(jsonb_build_object('shipmentId',shipment,'reference','EXP-'||version_no,'mode','Marítimo','amount',amount)));
    d:=d||jsonb_build_object('costCoverage',jsonb_build_array(jsonb_build_object(
      'source',concepto,'original',2100,'covered',2000,'remaining',100,'currency','USD','review',false)));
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
  resumen:=public.erp27_invoice_history(co,ev);
  IF resumen#>>'{0,journal}' IS DISTINCT FROM journal OR resumen#>>'{0,conflict}' IS DISTINCT FROM 'true'
    THEN RAISE EXCEPTION 'No detectó la provisión'; END IF;
  BEGIN
    PERFORM public.lc_review(co,ev,'approve',NULL,h,mov,row_cfdi);
    RAISE EXCEPTION 'Duplicación del costo';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_COST_COVERAGE' THEN RAISE; END IF; END;
  IF EXISTS (SELECT FROM public.cfdi_documents WHERE company_id=co)
    OR (SELECT count(*) FROM public.polizas WHERE company_id=co)<>1 THEN RAISE EXCEPTION 'Revisión incompleta'; END IF;
  -- Simular la provisión ya ajustada en el circuito normal.
  UPDATE public.lc_proposals SET data=data||'{"amount":100,"coveredAmount":2000}' WHERE id=previo;
  IF public.erp27_invoice_history(co,ev)#>>'{0,conflict}' IS DISTINCT FROM 'false'
    THEN RAISE EXCEPTION 'Cobertura distinta'; END IF;
  ack:=public.lc_review(co,ev,'approve',NULL,h,mov,row_cfdi);
  IF ack->>'poliza_id' IS NULL OR NOT EXISTS(SELECT FROM public.erp27_reviews WHERE company_id=co AND decision='Pendiente')
    THEN RAISE EXCEPTION 'Falta póliza o dictamen pendiente'; END IF;
  BEGIN
    INSERT INTO public.period_locks(company_id,ejercicio,periodo,is_locked) VALUES(co,2026,11,true);
    RAISE EXCEPTION 'Cierre con decisión pendiente';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE 'Dictamen fiscal pendiente%' THEN RAISE; END IF; END;
  IF has_function_privilege('anon','public.erp27_invoice_history(text,uuid)','execute')
   OR has_function_privilege('authenticated','public.erp27_costos_anteriores(text,jsonb)','execute')
    THEN RAISE EXCEPTION 'Permisos amplios'; END IF;
  PERFORM set_config('request.jwt.claims','{}',true);
  BEGIN
    PERFORM public.erp27_invoice_history(co,ev);
    RAISE EXCEPTION 'Acceso sin sesión';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_FORBIDDEN' THEN RAISE; END IF; END;
END $test$;
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;
