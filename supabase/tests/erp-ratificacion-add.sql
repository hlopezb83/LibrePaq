-- Sólo datos sintéticos. La constancia es una revisión actual, separada de las partidas.
BEGIN;
DO $suite$
DECLARE
  actor uuid:=gen_random_uuid(); org uuid:=gen_random_uuid(); co text:='qa_'||org;
  invoice text:=upper(gen_random_uuid()::text); rep text:=upper(gen_random_uuid()::text);
  sale text:='sale_'||org; income text:='collection_'||org;
  signed jsonb; draft jsonb; request jsonb; header jsonb; before_lines jsonb; audit public.add_ratifications;
  other_id uuid:=gen_random_uuid(); invalid jsonb; test_id text;
BEGIN
  INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test');
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Prueba de ratificación',actor);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,actor,co,'Empresa de prueba','XEXX010101001','601','64000');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,initial_balance)
    SELECT co||n,co,n,n,'ACTIVO','DEUDORA',1,true,'102.01',0
    FROM unnest(array['102-01-005','105-01-001','401-01-001','209-01-001','208-01-001']) n;
  INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,cfdi_uuid,origin,review_status)
    VALUES(sale,co,'DIARIO',20,'2026-08-13',2026,8,'Venta de prueba',invoice,'ADD_AUTO','APROBADA'),
      (income,co,'INGRESO',11,'2026-08-12',2026,8,'Cobro de prueba',rep,'ADD_AUTO','APROBADA');
  INSERT INTO public.poliza_movements(id,poliza_id,account_id,account_code,account_name,cargo,abono,line_position,cfdi_uuid)
    SELECT journal||seq,journal,co||acc,acc,acc,dr,cr,seq,CASE WHEN journal=sale THEN invoice ELSE rep END
    FROM (VALUES(sale,1,'105-01-001',95120,0),(sale,2,'401-01-001',0,82000),(sale,3,'209-01-001',0,13120),
      (income,1,'102-01-005',95120,0),(income,2,'105-01-001',0,95120),
      (income,3,'209-01-001',13120,0),(income,4,'208-01-001',0,13120)) AS lines(journal,seq,acc,dr,cr);
  INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,
    receptor_rfc,receptor_nombre,concepto_principal,moneda,tipo_cambio,total,xml_raw,serie,folio,status_sat,metodo_pago,poliza_id,uuid_relacionado)
    VALUES(invoice,co,invoice,'2026-08-13','I','EMITIDO','XEXX010101001','Empresa','CCC010101CC1','Cliente',
        'Servicio','MXN',1,95120,'<venta/>','F','1035','VIGENTE','PPD',sale,NULL),
      (rep,co,rep,'2026-08-13','P','EMITIDO','XEXX010101001','Empresa','CCC010101CC1','Cliente',
        'Complemento','MXN',1,95120,'<pago/>','P','15','VIGENTE','PUE',income,invoice);
  INSERT INTO public.bank_statement_lines(id,company_id,account_id,fecha,ejercicio,periodo,referencia,descripcion,abono_banco,matched_movement_id)
    VALUES(co||'_line',co,co||'102-01-005','2026-08-12',2026,8,'QA','Depósito de prueba',95120,income||'1');
  IF has_table_privilege('authenticated','public.add_ratifications','SELECT,INSERT,UPDATE,DELETE')
    OR has_function_privilege('anon','public.erp_add_ratification(text,text,text,jsonb)','execute')
    OR NOT has_function_privilege('authenticated','public.erp_add_ratification(text,text,text,jsonb)','execute')
    THEN RAISE EXCEPTION 'ACL incorrecta'; END IF;
  IF public.sat_in_scope(co) AND public.erp_add_ratification(co,income,actor::text)->>'issue' IS DISTINCT FROM 'RATIFY_CFDI'
    THEN RAISE EXCEPTION 'Se omitió la vigilancia SAT'; END IF;
  INSERT INTO public.sat_watch(doc,company_id,uuid,checked_at,verified)
    VALUES(rep,co,rep,now(),'VIGENTE'),(invoice,co,invoice,now(),'VIGENTE')
    ON CONFLICT(doc) DO UPDATE SET checked_at=now(),verified='VIGENTE',priority=0;
  draft:=public.erp_add_ratification(co,income,actor::text);
  IF draft->>'issue' IS NOT NULL OR draft->>'proof' IS NOT NULL OR draft->>'bankCount'<>'1'
    OR jsonb_array_length(draft->'lines')<>4 THEN RAISE EXCEPTION 'Vista previa incorrecta %',draft; END IF;
  request:=jsonb_build_object('revision',draft->>'revision','confirmed',true,'reason','Cotejo de la refacturación',
    'evidence','REP y estado de cuenta de prueba','actor',other_id,'at','1990-01-01');
  BEGIN
    PERFORM public.erp_add_ratification(co,income,other_id::text,request);
    RAISE EXCEPTION 'Se suplantó al responsable';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'RATIFY_ACCESS' THEN RAISE; END IF; END;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',other_id,'role','authenticated')::text,true);
  BEGIN
    PERFORM public.erp_add_ratification(co,income,other_id::text);
    RAISE EXCEPTION 'Lectura de otra empresa';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'RATIFY_ACCESS' THEN RAISE; END IF; END;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  FOREACH invalid IN ARRAY ARRAY[request-'confirmed',request-'reason',request||'{"evidence":" "}'::jsonb] LOOP
    BEGIN
      PERFORM public.erp_add_ratification(co,income,actor::text,invalid);
      RAISE EXCEPTION 'Constancia incompleta';
    EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'RATIFY_INPUT' THEN RAISE; END IF; END;
  END LOOP;
  INSERT INTO public.period_locks(company_id,ejercicio,periodo,is_locked) VALUES(co,2026,8,true);
  BEGIN
    PERFORM public.erp_add_ratification(co,income,actor::text,request);
    RAISE EXCEPTION 'El periodo cerrado permitió firmar';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'RATIFY_LOCKED' THEN RAISE; END IF; END;
  DELETE FROM public.period_locks WHERE company_id=co;
  UPDATE public.poliza_movements SET referencia='nueva' WHERE id=income||'2';
  BEGIN
    PERFORM public.erp_add_ratification(co,income,actor::text,request);
    RAISE EXCEPTION 'Vista obsoleta';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'RATIFY_STALE' THEN RAISE; END IF; END;
  INSERT INTO public.erp27_pilot(company_id) VALUES(co);
  FOREACH test_id IN ARRAY ARRAY[income,sale] LOOP
    SELECT to_jsonb(p) INTO header FROM public.polizas p WHERE p.id=test_id;
    SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) INTO before_lines FROM public.poliza_movements m WHERE poliza_id=test_id;
    draft:=public.erp_add_ratification(co,test_id,actor::text);
    request:=request||jsonb_build_object('revision',draft->>'revision');
    signed:=public.erp_add_ratification(co,test_id,actor::text,request);
    IF signed#>>'{proof,actor}' IS DISTINCT FROM actor::text OR signed#>>'{proof,evidence}' IS DISTINCT FROM request->>'evidence'
      OR signed IS DISTINCT FROM public.erp_add_ratification(co,test_id,actor::text)
      OR header IS DISTINCT FROM (SELECT to_jsonb(p) FROM public.polizas p WHERE p.id=test_id)
      OR before_lines IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.poliza_movements m WHERE poliza_id=test_id)
      THEN RAISE EXCEPTION 'Se alteró el asiento o la constancia'; END IF;
    BEGIN
      PERFORM public.erp_add_ratification(co,test_id,actor::text,request);
      RAISE EXCEPTION 'Ratificación duplicada';
    EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'RATIFY_ALREADY' THEN RAISE; END IF; END;
  END LOOP;
  IF has_function_privilege('service_role','public.erp27_mcp_file(text,jsonb)','EXECUTE')
    OR has_function_privilege('authenticated','public.erp27_mcp_apply_reclass(text,uuid,jsonb)','EXECUTE')
    THEN RAISE EXCEPTION 'Consulta interna expuesta'; END IF;
  draft:=public.erp27_mcp_file(co,jsonb_build_object('lineId',co||'_line'));
  IF jsonb_array_length(draft->'journals') IS DISTINCT FROM 2 OR
     (SELECT count(*) FROM jsonb_array_elements(draft->'journals') j
       WHERE j#>>'{ratification,status}'='current')<>2
    OR (SELECT sum(jsonb_array_length(j->'lines')) FROM jsonb_array_elements(draft->'journals') j)<>7
    OR draft::text LIKE '%Comprobante ficticio%' OR draft::text LIKE '%<venta%'
    THEN RAISE EXCEPTION 'Expediente y constancias %',draft; END IF;
  IF public.erp27_mcp_file('otra',jsonb_build_object('uuid',rep))->'journals'<>'[]'::jsonb
    THEN RAISE EXCEPTION 'Cruce entre empresas'; END IF;
  SELECT * INTO STRICT audit FROM public.add_ratifications WHERE journal_id=income;
  IF audit.signed_at<transaction_timestamp() OR audit.actor<>actor OR jsonb_array_length(audit.reviewed->'bank')<>1
    OR (SELECT matched_movement_id FROM public.bank_statement_lines WHERE company_id=co) IS DISTINCT FROM income||'1'
    THEN RAISE EXCEPTION 'No se conservó el vínculo bancario'; END IF;
  UPDATE public.poliza_movements SET referencia='otro cambio' WHERE id=income||'2';
  IF NOT EXISTS(SELECT FROM jsonb_array_elements(public.erp27_mcp_file(co,jsonb_build_object('uuid',invoice))->'journals') j
      WHERE j->>'journalId'=income AND j#>>'{ratification,status}'='stale')
    THEN RAISE EXCEPTION 'No detectó versión desactualizada'; END IF;
  IF public.erp_add_ratification(co,income,actor::text)->>'proof' IS NOT NULL
    OR (SELECT count(*) FROM public.add_ratifications WHERE company_id=co)<>2 THEN RAISE EXCEPTION 'Ratificación heredada'; END IF;
  DELETE FROM public.erp27_pilot WHERE company_id=co;
  UPDATE public.polizas SET approved_by=actor::text,approved_at=now() WHERE id=sale;
  BEGIN
    PERFORM public.erp_add_ratification(co,sale,actor::text);
    RAISE EXCEPTION 'Otra aprobación para un registro completo';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'RATIFY_SCOPE' THEN RAISE; END IF; END;
END $suite$;
ROLLBACK;
