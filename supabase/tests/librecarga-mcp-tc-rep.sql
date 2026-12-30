-- Una tasa en el evento, otra en el XML y una cabecera ya expresada en pesos.
BEGIN;
DO $test$
DECLARE
  actor uuid:=gen_random_uuid(); co text:='test-'||actor; org uuid:=gen_random_uuid();
  h text:=encode(sha256(convert_to(co,'UTF8')),'hex'); access jsonb; key_hash text;
  rep text:=upper(gen_random_uuid()::text); bill text:=upper(gen_random_uuid()::text);
  args jsonb:=jsonb_build_object('year',2026,'month',12,'uuid',lower(rep)); result jsonb;
  xml_ text:='<Comprobante TipoDeComprobante="P" Moneda="XXX" Sello="dato-privado">
    <Emisor Rfc="AAA010101AAA"/><Receptor Rfc="BBB010101BBB"/>
    <Complemento><TimbreFiscalDigital UUID="'||rep||'"/><Pagos>
    <Pago FechaPago="2026-08-12T10:00:00" MonedaP="USD" TipoCambioP="17.109200">
    <DoctoRelacionado IdDocumento="'||bill||'" ImpPagado="1700" ImpSaldoInsoluto="0"
      NumParcialidad="1" MonedaDR="MXN" EquivalenciaDR="17"/>
    </Pago></Pagos></Complemento></Comprobante>';
BEGIN
  IF EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r
    CROSS JOIN unnest(ARRAY['public.erp27_mcp_payment_details(public.cfdi_documents)',
      'public.erp27_mcp_payments(public.cfdi_documents)','public.erp27_mcp_rep_fx(public.lc_proposals)',
      'public.erp27_mcp_inbox(text,jsonb)','public.erp27_mcp_file(text,jsonb)']) f
    WHERE has_function_privilege(r,f,'EXECUTE')) THEN RAISE EXCEPTION 'Lectura directa habilitada'; END IF;
  INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test');
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Prueba',actor::text);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,actor::text,co,'Prueba','AAA010101AAA','601','64000'),
      (co||'-otra',actor::text,co,'Otra','BBB010101BBB','601','64000');
  INSERT INTO public.user_profiles(id,email,platform_role,status) VALUES(actor::text,actor||'@example.test','NONE','ACTIVO')
    ON CONFLICT(id) DO UPDATE SET platform_role='NONE',status='ACTIVO';
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  PERFORM public.lc_set_enabled(co,true);
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash,source_paused)
    VALUES(co,org,'AAA010101AAA','2026-01-01',h,true);
  INSERT INTO public.erp27_pilot VALUES(co);
  INSERT INTO public.fiscal_firms(workspace_id,owner_user_id,verification_ref) VALUES(co,actor,'test-mcp');
  SET LOCAL ROLE authenticated;
  access:=public.erp27_mcp_user(co,'issue',NULL,NULL,'read');
  key_hash:=encode(sha256(convert_to(access->>'secret','UTF8')),'hex');
  SET LOCAL ROLE postgres;

  INSERT INTO public.lc_proposals(id,company_id,kind,source,version,digest,status,data)
  VALUES(gen_random_uuid(),co,'rep','customer:1',12,h,'pending',jsonb_build_object(
      'date','2026-12-13','paymentOn','2026-08-12','rate',17.0245,'currency','USD',
      'amount',100,'state','active','uuid',rep,'relatedUuid',bill,'reference','dato-privado')),
    (gen_random_uuid(),co,'receipt','1',11,h,'pending',jsonb_build_object(
      'date','2026-08-12','rate',17.1092,'currency','USD','bankCurrency','MXN','bankRate',1,
      'amount',100,'state','active','relatedUuid',bill));
  INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,
    receptor_rfc,receptor_nombre,concepto_principal,moneda,tipo_cambio,total,xml_raw,serie,folio,status_sat,metodo_pago,uuid_relacionado)
    VALUES(rep,co,rep,'2026-12-13','P','EMITIDO','AAA010101AAA','Empresa','BBB010101BBB','Cliente',
      'Pago','MXN',1,1710.92,xml_,'P','189','VIGENTE','PUE',bill),
      (rep||'-otra',co||'-otra',rep,'2026-12-13','P','RECIBIDO','AAA010101AAA','Empresa','BBB010101BBB','Cliente',
      'Pago','MXN',1,1710.92,replace(xml_,'17.109200','19.999900'),'P','189','VIGENTE','PUE',bill);

  result:=public.erp27_mcp_call(key_hash,'estado_recepcion',args);
  IF result::text LIKE '%dato-privado%' OR result::text LIKE '%19.9999%' OR NOT result @>
    '{"sourcePaused":true,"events":[{"effectiveDate":"2026-12-13","paymentDate":"2026-08-12",
      "rate":"17.0245","currency":"USD","fiscalPayment":{"paymentDate":"2026-08-12",
      "source":"vault_xml","currency":"USD","rate":"17.109200","sameRate":false}}]}'
    THEN RAISE EXCEPTION 'TC del timbre confundido con el del pago %',result; END IF;
  result:=public.erp27_mcp_call(key_hash,'estado_recepcion',jsonb_build_object('year',2026,'month',8,'uuid',bill));
  IF NOT result @> '{"events":[{"kind":"receipt","paymentDate":"2026-08-12","rate":"17.1092",
    "bankCurrency":"MXN","bankRate":"1","fiscalPayment":null}]}'
    THEN RAISE EXCEPTION 'La tasa del banco sustituyó la del cobro %',result; END IF;
  result:=public.erp27_mcp_call(key_hash,'expediente_poliza',jsonb_build_object('uuid',rep));
  IF result::text LIKE '%dato-privado%' OR result::text LIKE '%19.9999%' OR NOT result @>
    '{"documents":[{"issued":"2026-12-13","currency":"MXN","payments":[{"paymentDate":"2026-08-12",
      "currency":"MXN","paymentCurrency":"USD","paymentRate":"17.109200","paymentSource":"vault_xml"}]}]}'
    THEN RAISE EXCEPTION 'La moneda DR o la cabecera sustituyeron a Pago %',result; END IF;

  UPDATE public.lc_proposals SET data=data||'{"rate":17.1092}' WHERE company_id=co AND kind='rep';
  result:=public.erp27_mcp_call(key_hash,'estado_recepcion',args);
  IF result#>>'{events,0,fiscalPayment,sameRate}' IS DISTINCT FROM 'true'
    THEN RAISE EXCEPTION 'Se compararon cadenas en vez de valores'; END IF;
  UPDATE public.lc_proposals SET data=data-'paymentOn'-'rate' WHERE company_id=co AND kind='rep';
  result:=public.erp27_mcp_call(key_hash,'estado_recepcion',args);
  IF NOT result @> '{"events":[{"paymentDate":null,"rate":null,"fiscalPayment":{"sameRate":null}}]}'
    THEN RAISE EXCEPTION 'Se inventó el TC o la fecha de pago'; END IF;
  UPDATE public.cfdi_documents SET xml_raw=replace(xml_,'</Pagos>',
    '<Pago FechaPago="2026-08-12" MonedaP="USD" TipoCambioP="17.10"><DoctoRelacionado IdDocumento="'||
    bill||'" NumParcialidad="2" MonedaDR="MXN"/></Pago></Pagos>') WHERE company_id=co;
  result:=public.erp27_mcp_call(key_hash,'estado_recepcion',args);
  IF result#>'{events,0,fiscalPayment}' IS DISTINCT FROM 'null'::jsonb
    THEN RAISE EXCEPTION 'Se eligió una de varias tasas'; END IF;
  UPDATE public.cfdi_documents SET xml_raw='',related_docs=jsonb_build_array(jsonb_build_object(
    'idDocumento',bill,'fechaPago','2026-08-12','pagoMoneda','USD','pagoTipoCambio',17.1092)) WHERE company_id=co;
  result:=public.erp27_mcp_call(key_hash,'expediente_poliza',jsonb_build_object('uuid',rep));
  IF NOT result @> '{"documents":[{"payments":[{"paymentRate":"17.1092","paymentSource":"vault_record"}]}]}'
    OR public.erp27_mcp_call(key_hash,'estado_recepcion',args)#>'{events,0,fiscalPayment}' IS DISTINCT FROM 'null'::jsonb
    OR (SELECT source_paused FROM public.lc_links WHERE company_id=co) IS NOT TRUE
    THEN RAISE EXCEPTION 'Un dato local no acredita el XML %',result; END IF;
END $test$;
ROLLBACK;
