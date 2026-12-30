-- Sólo documentos sintéticos. Simular la misma proyección del parser que usa el SAT.
BEGIN;
CREATE FUNCTION pg_temp.rep_fixture(id text) RETURNS jsonb LANGUAGE sql AS $fixture$
  SELECT jsonb_build_object('uuid',id,'xml',
    '<c:Comprobante xmlns:c="http://www.sat.gob.mx/cfd/4" xmlns:t="http://www.sat.gob.mx/TimbreFiscalDigital"'
    ||' xmlns:p="http://www.sat.gob.mx/Pagos20" Version="4.0" Fecha="2026-12-01T14:00:00" Serie="P" Folio="6"'
    ||' TipoDeComprobante="P" Moneda="XXX" SubTotal="0" Total="0" NoCertificado="00001000000000000001" Sello="ejemplo">'
    ||'<c:Emisor Rfc="AAA010101AAA" Nombre="Empresa"/><c:Receptor Rfc="BBB010101BB1" Nombre="Cliente" UsoCFDI="CP01"/>'
    ||'<c:Complemento><p:Pagos Version="2.0"><p:Totales MontoTotalPagos="1706.38"/>'
    ||'<p:Pago FechaPago="2026-11-30T12:00:00" FormaDePagoP="03" Monto="100" MonedaP="USD" TipoCambioP="17.0638">'
    ||'<p:DoctoRelacionado IdDocumento="11111111-0000-0000-0000-000000000002" NumParcialidad="1" MonedaDR="USD"'
    ||' ImpPagado="100" ImpSaldoAnt="100" ImpSaldoInsoluto="0"/></p:Pago></p:Pagos>'
    ||'<t:TimbreFiscalDigital Version="1.1" NoCertificadoSAT="00001000000000000002" SelloCFD="ejemplo" SelloSAT="ejemplo" UUID="'
    ||id||'"/></c:Complemento></c:Comprobante>',
    'datos',jsonb_build_object('uuid',id,'tipoComprobante','P','fecha','2026-12-01','fechaPago','2026-11-30',
      'serie','P','folio','6','emisorRfc','AAA010101AAA','emisorNombre','Empresa','receptorRfc','BBB010101BB1',
      'receptorNombre','Cliente','conceptoPrincipal','Pago','claveProdServ','84111506','moneda','MXN','tipoCambio',1,
      'subtotal',1706.38,'ivaTrasladado',0,'isrRetenido',0,'ivaRetenido',0,'total',1706.38,'formaPago','03',
      'usoCfdi','CP01','uuidRelacionado','11111111-0000-0000-0000-000000000002','exportacion','01',
      'taxBreakdown',jsonb_build_object('base0',1706.38),
      'relatedDocs','[{"idDocumento":"11111111-0000-0000-0000-000000000002","numParcialidad":1,"impSaldoAnt":100,
        "impPagado":100,"impSaldoInsoluto":0,"monedaDr":"USD","pagoMoneda":"USD","pagoTipoCambio":17.0638,
        "fechaPago":"2026-11-30"}]'::jsonb))
$fixture$;
DO $test$
DECLARE
  actor uuid:=gen_random_uuid(); org uuid:=gen_random_uuid(); co text:='test-'||actor;
  h text:=encode(sha256(convert_to(co,'UTF8')),'hex');
  first_id text:='AAAAAAAA-0000-0000-0000-000000000001'; last_id text:='BBBBBBBB-0000-0000-0000-000000000002';
  docs jsonb:=jsonb_build_array(pg_temp.rep_fixture(last_id),pg_temp.rep_fixture(first_id));
  args jsonb:=jsonb_build_object('uuids',jsonb_build_array(first_id,lower(last_id)),'confirmar',true);
  op text:='autorizar_reps_librecarga'; a jsonb; key_hash text; read_hash text; result jsonb; ticket uuid;
  bad jsonb; receipt jsonb; other uuid; original text;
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

  SET LOCAL ROLE authenticated;
  IF has_function_privilege('authenticated','public.erp27_receive_reps(text,uuid,uuid,jsonb)','execute')
    OR has_function_privilege('anon','public.erp27_receive_reps(text,uuid,uuid,jsonb)','execute')
    OR has_function_privilege('service_role','public.erp27_authorize_reps(public.erp27_mcp_keys,jsonb)','execute')
    OR has_table_privilege('authenticated','public.erp27_rep_transfers','select')
    OR has_table_privilege('service_role','public.erp27_rep_transfers','update') THEN RAISE EXCEPTION 'Permiso excesivo'; END IF;
  a:=public.erp27_mcp_user(co,'issue',NULL,NULL,'read');
  read_hash:=encode(sha256(convert_to(a->>'secret','UTF8')),'hex');
  a:=public.erp27_mcp_user(co,'issue',NULL,NULL,'prepare');
  key_hash:=encode(sha256(convert_to(a->>'secret','UTF8')),'hex');
  SET LOCAL ROLE postgres;
  INSERT INTO public.erp27_mcp_oauth_keys(issuer,subject,client_id,key_id)
    VALUES('https://example.test',actor::text,'test',(a->>'id')::uuid);
  BEGIN PERFORM public.erp27_mcp_call(read_hash,op,args);
    RAISE EXCEPTION 'Acceso de lectura'; EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'MCP_TOOL' THEN RAISE; END IF; END;
  BEGIN PERFORM public.erp27_mcp_oauth_call('https://example.test',actor::text,'test',false,op,args);
    RAISE EXCEPTION 'Sin alcance'; EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'MCP_OAUTH_ACCESS' THEN RAISE; END IF; END;
  FOREACH bad IN ARRAY ARRAY[args-'confirmar',args||'{"confirmar":"true"}',args||'{"confirmar":false}',args||'{"org":null}',
    args||'{"uuids":[]}',args||jsonb_build_object('uuids',jsonb_build_array(first_id,lower(first_id)))] LOOP
    BEGIN PERFORM public.erp27_mcp_call(key_hash,op,bad);
      RAISE EXCEPTION 'Autorización incompleta'; EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'MCP_INPUT' THEN RAISE; END IF; END;
  END LOOP;
  result:=public.erp27_mcp_oauth_call('https://example.test',actor::text,'test',true,op,args);
  ticket:=(result->>'referencia')::uuid;
  IF ticket IS NULL OR result-ARRAY['referencia','uuids','vence']<>'{}'
    OR public.erp27_mcp_call(key_hash,op,args) IS DISTINCT FROM result THEN RAISE EXCEPTION 'Autorización inestable'; END IF;
  PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
  BEGIN PERFORM public.erp27_receive_reps(h,gen_random_uuid(),ticket,docs);
    RAISE EXCEPTION 'Otra compañía'; EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_NOT_CONNECTED' THEN RAISE; END IF; END;
  BEGIN PERFORM public.erp27_receive_reps(repeat('0',64),org,ticket,docs);
    RAISE EXCEPTION 'Otro enlace'; EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_NOT_CONNECTED' THEN RAISE; END IF; END;
  BEGIN
    UPDATE public.lc_links SET source_suspended=true WHERE company_id=co;
    PERFORM public.erp27_receive_reps(h,org,ticket,docs);
    RAISE EXCEPTION 'Suspendida'; EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_NOT_CONNECTED' THEN RAISE; END IF; END;
  BEGIN
    UPDATE public.erp27_rep_transfers SET expires_at=now()-interval '1 day' WHERE id=ticket;
    PERFORM public.erp27_receive_reps(h,org,ticket,docs);
    RAISE EXCEPTION 'Caducada'; EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_XML_EXPIRED' THEN RAISE; END IF; END;
  FOREACH bad IN ARRAY ARRAY[docs-0,jsonb_build_array(docs->0,docs->0),jsonb_set(docs,'{0,datos,total}','1'),
    jsonb_set(docs,'{0,xml}',to_jsonb(replace(docs#>>'{0,xml}','AAA010101AAA','CCC010101CCC'))),
    jsonb_set(docs,'{0,xml}',to_jsonb(replace(docs#>>'{0,xml}','17.0638','17.0238'))),
    jsonb_set(docs,'{0,xml}',to_jsonb(replace(docs#>>'{0,xml}','00001000000','30001000000'))),
    jsonb_set(docs,'{0,xml}',to_jsonb(replace(docs#>>'{0,xml}','SelloCFD','Otro'))),
    jsonb_set(docs,'{0,xml}',to_jsonb(replace(docs#>>'{0,xml}','"P"','"I"')))] LOOP
    BEGIN PERFORM public.erp27_receive_reps(h,org,ticket,bad);
      RAISE EXCEPTION 'Datos alterados'; EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_REP_INPUT' THEN RAISE; END IF; END;
  END LOOP;
  BEGIN
    INSERT INTO public.period_locks(company_id,ejercicio,periodo,is_locked,notes) VALUES(co,2026,11,true,'Cierre');
    PERFORM public.erp27_receive_reps(h,org,ticket,docs);
    RAISE EXCEPTION 'Periodo del pago cerrado'; EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_REP_PERIOD' THEN RAISE; END IF; END;
  INSERT INTO public.workspace_quotas(workspace_id,user_id,max_cfdis_per_month) VALUES(co,actor::text,1)
    ON CONFLICT(workspace_id) DO UPDATE SET max_cfdis_per_month=1;
  BEGIN PERFORM public.erp27_receive_reps(h,org,ticket,docs);
    RAISE EXCEPTION 'Cupo excedido'; EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_REP_QUOTA' THEN RAISE; END IF; END;
  IF EXISTS(SELECT FROM public.cfdi_documents WHERE company_id=co)
    OR EXISTS(SELECT FROM public.erp27_rep_transfers WHERE id=ticket AND redeemed_at IS NOT NULL)
    THEN RAISE EXCEPTION 'Lote parcial'; END IF;
  UPDATE public.workspace_quotas SET max_cfdis_per_month=2 WHERE workspace_id=co;

  -- El SAT ya descargó uno y éste conserva su estatus, incluso si está cancelado.
  original:=docs#>>'{0,xml}';
  INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,
    receptor_rfc,receptor_nombre,concepto_principal,total,xml_raw,serie,folio,status_sat)
    VALUES(co,co,last_id,'2026-12-01','P','EMITIDO','AAA010101AAA','Empresa','BBB010101BB1','Cliente',
      'Pago',1706.38,original,'P','6','CANCELADO');
  BEGIN PERFORM public.erp27_receive_reps(h,org,ticket,jsonb_set(docs,'{0,xml}',to_jsonb(original||' ')));
    RAISE EXCEPTION 'Colisión de XML'; EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_XML_CHANGED' THEN RAISE; END IF; END;
  SET LOCAL ROLE service_role;
  receipt:=public.erp27_receive_reps(h,org,ticket,docs);
  IF receipt IS DISTINCT FROM jsonb_build_object('resultados',jsonb_build_array(
    jsonb_build_object('uuid',last_id,'estado','existente'),jsonb_build_object('uuid',first_id,'estado','archivado')))
    OR public.erp27_receive_reps(h,org,ticket,docs) IS DISTINCT FROM receipt THEN RAISE EXCEPTION 'Acuse inestable'; END IF;
  BEGIN PERFORM public.erp27_receive_reps(h,org,ticket,jsonb_set(docs,'{0,xml}',to_jsonb(original||' ')));
    RAISE EXCEPTION 'Reutilización de referencia'; EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_XML_CHANGED' THEN RAISE; END IF; END;
  other:=(public.erp27_mcp_call(key_hash,op,args)->>'referencia')::uuid;
  IF other=ticket OR public.erp27_receive_reps(h,org,other,docs)#>>'{resultados,1,estado}' IS DISTINCT FROM 'existente'
    THEN RAISE EXCEPTION 'Otro envío duplicado'; END IF;
  SET LOCAL ROLE postgres;
  BEGIN
    UPDATE public.erp27_mcp_keys SET revoked_at=now() WHERE id=(a->>'id')::uuid;
    PERFORM public.erp27_receive_reps(h,org,ticket,docs);
    RAISE EXCEPTION 'Revocada'; EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_NOT_CONNECTED' THEN RAISE; END IF; END;
  -- La descarga posterior del SAT usa exactamente esta clave de conflicto.
  INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,
    receptor_rfc,receptor_nombre,concepto_principal,total,xml_raw)
    VALUES(co||'-sat',co,first_id,'2026-12-01','P','EMITIDO','AAA010101AAA','Empresa','BBB010101BB1','Cliente',
      'Pago',1706.38,'otra copia') ON CONFLICT(company_id,uuid) DO NOTHING;
  IF FOUND OR (SELECT count(*) FROM public.cfdi_documents WHERE company_id=co)<>2
    OR NOT EXISTS(SELECT FROM public.cfdi_documents WHERE id=co AND xml_raw=original AND status_sat='CANCELADO')
    OR NOT EXISTS(SELECT FROM public.cfdi_documents WHERE company_id=co AND uuid=first_id AND poliza_id IS NULL
      AND xml_raw=docs#>>'{1,xml}' AND fecha_pago='2026-11-30' AND related_docs#>>'{0,pagoTipoCambio}'='17.0638')
    OR NOT EXISTS(SELECT FROM public.lc_links WHERE company_id=co AND source_paused)
    OR EXISTS(SELECT FROM public.polizas WHERE company_id=co)
    OR EXISTS(SELECT FROM public.lc_proposals WHERE company_id=co)
    OR EXISTS(SELECT FROM public.erp27_mcp_requests WHERE key_id=(a->>'id')::uuid)
    THEN RAISE EXCEPTION 'Efecto inesperado en documentos, contabilidad o pausa'; END IF;
END $test$;
ROLLBACK;
