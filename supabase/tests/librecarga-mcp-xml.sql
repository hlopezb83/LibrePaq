-- Dos perfiles de una organización sintética. El envío contable permanece pausado.
BEGIN;
DO $test$
DECLARE
  actor uuid:=gen_random_uuid(); org uuid:=gen_random_uuid(); co text:='test-'||actor;
  h text:=encode(sha256(convert_to(co,'UTF8')),'hex');
  invoice uuid:=gen_random_uuid(); receiver text:='BBB010101BB1';
  sample text:='<c:Comprobante xmlns:c="http://www.sat.gob.mx/cfd/4" xmlns:t="http://www.sat.gob.mx/TimbreFiscalDigital"'
    ||' Version="4.0" Fecha="2026-06-19T12:00:00" Folio="937" TipoDeComprobante="I" Moneda="USD" Total="5470.00" Sello="ejemplo">'
    ||'<c:Emisor Rfc="AAA010101AAA"/><c:Receptor Rfc="'||receiver||'"/>'
    ||'<c:Complemento><t:TimbreFiscalDigital Version="1.1" SelloCFD="ejemplo" SelloSAT="ejemplo" UUID="'||invoice
    ||'"/></c:Complemento></c:Comprobante>';
  a jsonb; key_hash text; read_hash text; result jsonb; ticket uuid;
  args jsonb:=jsonb_build_object('uuid',invoice); op text:='preparar_xml_librecarga';
BEGIN
  INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test');
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Prueba',actor::text);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,actor::text,co,'Prueba','AAA010101AAA','601','64000');
  INSERT INTO public.user_profiles(id,email,platform_role,status) VALUES(actor::text,actor||'@example.test','NONE','ACTIVO')
    ON CONFLICT(id) DO UPDATE SET platform_role='NONE',status='ACTIVO';
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  PERFORM public.lc_set_enabled(co,true);
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash,source_paused)
    VALUES(co,org,'AAA010101AAA','2026-01-01',h,true);
  INSERT INTO public.erp27_pilot VALUES(co);
  INSERT INTO public.fiscal_firms(workspace_id,owner_user_id,verification_ref) VALUES(co,actor,'test-mcp');
  INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,
    receptor_rfc,receptor_nombre,concepto_principal,moneda,tipo_cambio,total,xml_raw,serie,folio,status_sat,metodo_pago)
    VALUES(co,co,upper(invoice::text),'2026-06-19','I','EMITIDO','AAA010101AAA','Empresa',receiver,'Cliente',
      'Flete','USD',17,5470,sample,'','937','VIGENTE','PPD');
  SET LOCAL ROLE authenticated;
  IF has_function_privilege('authenticated','public.erp27_redeem_xml(text,uuid,uuid,uuid,text)','execute')
    OR has_table_privilege('authenticated','public.erp27_xml_transfers','select') THEN RAISE EXCEPTION 'Permiso excesivo'; END IF;
  a:=public.erp27_mcp_user(co,'issue',NULL,NULL,'read');
  read_hash:=encode(sha256(convert_to(a->>'secret','UTF8')),'hex');
  a:=public.erp27_mcp_user(co,'issue',NULL,NULL,'prepare');
  key_hash:=encode(sha256(convert_to(a->>'secret','UTF8')),'hex');
  SET LOCAL ROLE postgres;
  BEGIN PERFORM public.erp27_mcp_call(read_hash,op,args);
    RAISE EXCEPTION 'Acceso de lectura'; EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'MCP_TOOL' THEN RAISE; END IF; END;
  result:=public.erp27_mcp_call(key_hash,op,args);
  ticket:=(result->>'referencia')::uuid;
  IF ticket IS NULL OR result-ARRAY['referencia','uuid','folio','vence']<>'{}'
    OR public.erp27_mcp_call(key_hash,op,args) IS DISTINCT FROM result THEN RAISE EXCEPTION 'Reintento o contenido'; END IF;
  BEGIN PERFORM public.erp27_redeem_xml(h,gen_random_uuid(),ticket,invoice,receiver);
    RAISE EXCEPTION 'Otra compañía'; EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_NOT_CONNECTED' THEN RAISE; END IF; END;
  BEGIN PERFORM public.erp27_redeem_xml(h,org,ticket,invoice,'CCC010101CC1');
    RAISE EXCEPTION 'Otro cliente'; EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_NOT_CONNECTED' THEN RAISE; END IF; END;
  BEGIN
    UPDATE public.erp27_xml_transfers SET expires_at=now()-interval '1 day' WHERE id=ticket;
    PERFORM public.erp27_redeem_xml(h,org,ticket,invoice,receiver);
    RAISE EXCEPTION 'Referencia vencida'; EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_XML_EXPIRED' THEN RAISE; END IF; END;
  BEGIN
    UPDATE public.cfdi_documents SET xml_raw=sample||' ' WHERE id=co;
    PERFORM public.erp27_redeem_xml(h,org,ticket,invoice,receiver);
    RAISE EXCEPTION 'Contenido alterado'; EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_XML_CHANGED' THEN RAISE; END IF; END;
  SET LOCAL ROLE service_role;
  result:=public.erp27_redeem_xml(h,org,ticket,invoice,receiver);
  IF result->>'xml' IS DISTINCT FROM sample OR result->>'huella' IS DISTINCT FROM encode(sha256(convert_to(sample,'UTF8')),'hex')
    THEN RAISE EXCEPTION 'XML distinto del original'; END IF;
  BEGIN PERFORM public.erp27_redeem_xml(h,org,ticket,invoice,receiver);
    RAISE EXCEPTION 'Canje duplicado'; EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_XML_EXPIRED' THEN RAISE; END IF; END;
  SET LOCAL ROLE postgres;
  IF NOT EXISTS(SELECT FROM public.lc_links WHERE company_id=co AND source_paused)
    OR EXISTS(SELECT FROM public.polizas WHERE company_id=co)
    OR EXISTS(SELECT FROM public.erp27_mcp_requests WHERE key_id=(a->>'id')::uuid)
    THEN RAISE EXCEPTION 'Se alteró el flujo contable'; END IF;
END $test$;
ROLLBACK;
