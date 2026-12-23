BEGIN;
CREATE FUNCTION pg_temp.reject_statement(h text, body jsonb, expected text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM public.erp27_receive_bank(h,body,false);
  RAISE EXCEPTION 'Se aceptó una entrega que debía producir %',expected;
EXCEPTION WHEN OTHERS THEN
  IF SQLERRM<>expected THEN RAISE; END IF;
END $$;
DO $test$
DECLARE
  actor uuid:=gen_random_uuid(); org uuid:=gen_random_uuid(); bank uuid:=gen_random_uuid();
  co text:='test-'||actor; acct text:=co||'-bank'; sid uuid:=gen_random_uuid(); h text:=repeat('c',64);
  first_pdf jsonb:=jsonb_build_object('org',org,'bankId',bank,'id',sid,'version',1,'status','received',
    'currency','USD','from','2026-10-01','to','2026-10-31','support','sha256:'||repeat('a',64));
  credit jsonb:=jsonb_build_object('id',gen_random_uuid(),'date','2026-10-04','reference','AB',
    'description','Cobro','amount',50.01,'page',1);
  debit jsonb:=jsonb_build_object('id',gen_random_uuid(),'date','2026-10-24','reference','CD',
    'description','Pago','amount',-5.20,'page',2);
  review jsonb:=first_pdf || jsonb_build_object('status','review','version',2,'lines',jsonb_build_array(credit,debit));
  verified jsonb:=review || '{"status":"verified","version":3,"opening":100,"closing":144.81}';
  withdrawn jsonb:=first_pdf || '{"status":"withdrawn","version":5,"lines":[]}';
  unseen jsonb:=withdrawn||jsonb_build_object('id',gen_random_uuid());
  alternate uuid:=gen_random_uuid(); replacement jsonb; alternate_path text; last_ack jsonb;
  path text; ack jsonb; old_ack jsonb; other jsonb; current_line text; next_revision jsonb; list jsonb;
BEGIN
  IF has_function_privilege('authenticated','public.erp27_receive_bank(text,jsonb,boolean)','execute')
    OR has_function_privilege('anon','public.erp27_statements(text,text,int,int,uuid,int)','execute')
    OR has_table_privilege('authenticated','public.erp27_bank_evidence','select')
    OR has_table_privilege('authenticated','public.erp27_bank_origin','update')
    OR EXISTS(SELECT FROM unnest(ARRAY['authenticated','service_role','anon']) r
      WHERE has_table_privilege(r,'public.erp27_bank_withdrawals','select,insert,update,delete'))
    OR NOT has_function_privilege('service_role','public.erp27_receive_bank(text,jsonb,boolean)','execute')
    THEN RAISE EXCEPTION 'Permisos de recepción'; END IF;
  INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test');
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Prueba',actor::text);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,actor::text,co,'Prueba','AAA010101AAA','601','64000');
  INSERT INTO public.user_profiles(id,email,platform_role,status) VALUES(actor::text,actor||'@example.test','NONE','ACTIVO')
    ON CONFLICT(id) DO UPDATE SET platform_role='NONE',status='ACTIVO';
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  PERFORM public.lc_set_enabled(co,true);
  INSERT INTO public.fiscal_firms(workspace_id,owner_user_id,verification_ref) VALUES(co,actor,'test-statement');
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash,source_paused)
    VALUES(co,org,'AAA010101AAA','2026-01-01',h,true);
  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,currency)
    VALUES(acct,co,'102.02','USD','ACTIVO','DEUDORA',1,true,'102.01','USD'),
      (co||'-ar',co,'105.01','Clientes','ACTIVO','DEUDORA',1,true,'105.01','MXN');
  PERFORM pg_temp.reject_statement(h,first_pdf,'LC_NOT_CONNECTED');
  PERFORM pg_temp.reject_statement(h,unseen,'LC_NOT_CONNECTED');
  INSERT INTO public.erp27_pilot VALUES(co);
  PERFORM pg_temp.reject_statement(h,first_pdf,'LC_BANK_ACCOUNT');
  PERFORM pg_temp.reject_statement(h,unseen||'{"version":1}','LC_INVALID_STATEMENT');
  PERFORM pg_temp.reject_statement(h,unseen||'{"currency":"EUR"}','LC_INVALID_STATEMENT');
  PERFORM pg_temp.reject_statement(h,unseen||'{"opening":null}','LC_INVALID_STATEMENT');
  PERFORM pg_temp.reject_statement(h,unseen||'{"closing":0}','LC_INVALID_STATEMENT');
  PERFORM pg_temp.reject_statement(h,unseen||'{"reason":"otro"}','LC_INVALID_STATEMENT');
  PERFORM pg_temp.reject_statement(h,unseen||'{"lines":[{}]}','LC_INVALID_STATEMENT');
  PERFORM pg_temp.reject_statement(h,unseen-'lines','LC_INVALID_STATEMENT');
  PERFORM pg_temp.reject_statement(h,unseen||jsonb_build_object('org',gen_random_uuid()),'LC_NOT_CONNECTED');
  PERFORM pg_temp.reject_statement(h,unseen||'{"from":"2025-12-31","to":"2026-01-15"}','LC_BANK_CUTOFF');
  last_ack:=public.erp27_receive_bank(h,unseen,false);
  IF last_ack->>'status' IS DISTINCT FROM 'withdrawn' OR last_ack->>'receivedAt' IS NULL
    OR last_ack IS DISTINCT FROM public.erp27_receive_bank(h,unseen,false)
    OR (SELECT count(*) FROM public.erp27_bank_withdrawals WHERE company_id=co)<>1
    OR EXISTS(SELECT FROM public.erp27_bank_evidence WHERE company_id=co)
    OR EXISTS(SELECT FROM storage.objects WHERE bucket_id='librecarga-bank' AND name LIKE org||'/%')
    THEN RAISE EXCEPTION 'Retirada sin entrega inicial'; END IF;
  PERFORM pg_temp.reject_statement(h,unseen||'{"version":6}','LC_BANK_CONFLICT');
  PERFORM pg_temp.reject_statement(h,unseen||'{"to":"2026-10-20"}','LC_BANK_CONFLICT');
  PERFORM public.erp27_publish_banks(h,org,jsonb_build_array(jsonb_build_object(
    'bankId',bank,'currency','USD','bank','BASE','last4','0001')));
  INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,'bank:'||bank,acct);
  IF has_function_privilege('authenticated','public.erp27_bank_preflight(text,uuid,uuid,text,text,text,date,date)','execute')
     OR has_function_privilege('anon','public.erp27_reassign_bank(text,uuid,text,text,text)','execute')
     OR has_table_privilege('authenticated','public.erp27_bank_reassignments','select,insert,update,delete')
     OR public.erp27_bank_preflight(h,org,bank,'BASE','0001','USD','2026-10-01','2026-10-31')->>'ready' IS DISTINCT FROM 'true'
    THEN RAISE EXCEPTION 'Prevalidación del destino'; END IF;
  BEGIN
    PERFORM public.erp27_bank_preflight(h,org,bank,'BASE','9999','USD','2026-10-01','2026-10-31');
    RAISE EXCEPTION 'Terminación distinta';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_BANK_CATALOG' THEN RAISE; END IF; END;
  PERFORM pg_temp.reject_statement(h,review||jsonb_build_object('id',unseen->>'id'),'LC_BANK_CONFLICT');
  BEGIN
    PERFORM public.erp27_receive_bank(h,first_pdf||jsonb_build_object('id',unseen->>'id'),true);
    RAISE EXCEPTION 'Se solicitó el archivo tras la retirada';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_BANK_CONFLICT' THEN RAISE; END IF; END;
  PERFORM pg_temp.reject_statement(h,first_pdf||'{"currency":"MXN"}','LC_BANK_ACCOUNT');
  PERFORM pg_temp.reject_statement(h,first_pdf||'{"from":"2025-12-31","to":"2026-01-15"}','LC_BANK_CUTOFF');
  PERFORM pg_temp.reject_statement(h,first_pdf||jsonb_build_object('org',gen_random_uuid()),'LC_NOT_CONNECTED');
  PERFORM pg_temp.reject_statement('wrong',first_pdf,'LC_NOT_CONNECTED');
  PERFORM pg_temp.reject_statement(h,first_pdf,'LC_PDF_REQUIRED');
  PERFORM pg_temp.reject_statement(h,review,'LC_BANK_VERSION');
  UPDATE public.lc_links SET receive_suspended=true WHERE company_id=co;
  PERFORM pg_temp.reject_statement(h,unseen,'LC_SUSPENDED');
  PERFORM pg_temp.reject_statement(h,first_pdf,'LC_SUSPENDED');
  UPDATE public.lc_links SET receive_suspended=false,source_suspended=true WHERE company_id=co;
  PERFORM pg_temp.reject_statement(h,withdrawn,'LC_SUSPENDED');
  PERFORM pg_temp.reject_statement(h,first_pdf,'LC_SUSPENDED');
  UPDATE public.lc_links SET source_suspended=false WHERE company_id=co;

  path:=public.erp27_receive_bank(h,first_pdf,true)->>'objectName';
  IF path IS DISTINCT FROM org||'/'||sid||'/'||repeat('a',64)||'.pdf' THEN RAISE EXCEPTION 'Ruta'; END IF;
  INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('librecarga-bank',path,'{"mimetype":"application/pdf","size":500}');
  IF public.erp27_read_pdf(path) THEN RAISE EXCEPTION 'Archivo suelto visible'; END IF;
  ack:=public.erp27_receive_bank(h,first_pdf,false);
  -- Entre el primer acuse y la primera póliza no hay movimientos que protejan la moneda.
  BEGIN
    UPDATE public.accounts SET currency='MXN' WHERE id=acct;
    RAISE EXCEPTION 'Se reclasificó el auxiliar de un PDF recibido';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE 'Este auxiliar de LibreCarga debe conservar%' THEN RAISE; END IF; END;
  UPDATE public.accounts SET name='Auxiliar en dólares',currency='USD' WHERE id=acct;
  IF NOT FOUND OR public.erp27_receive_bank(h,first_pdf,true) IS DISTINCT FROM ack
    OR public.erp27_receive_bank(h,first_pdf,false) IS DISTINCT FROM ack
    OR (SELECT count(*) FROM public.erp27_bank_evidence WHERE company_id=co AND statement_id=sid)<>1
    THEN RAISE EXCEPTION 'No se recuperó el acuse original tras revisar el auxiliar'; END IF;
  BEGIN
    DELETE FROM public.lc_mappings WHERE company_id=co;
    RAISE EXCEPTION 'Se borró la equivalencia de un estado recibido';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_BANK_IN_USE' THEN RAISE; END IF; END;
  IF NOT public.erp27_read_pdf(path) OR ack->>'receivedAt' IS NULL OR ack->>'status'<>'received'
    THEN RAISE EXCEPTION 'Acuse o acceso al original'; END IF;
  other:=first_pdf||jsonb_build_object('id',gen_random_uuid());
  PERFORM pg_temp.reject_statement(h,other,'LC_BANK_DUPLICATE');
  PERFORM pg_temp.reject_statement(h,other||jsonb_build_object('support','sha256:'||repeat('f',64)),'LC_BANK_OVERLAP');
  PERFORM pg_temp.reject_statement(h,first_pdf||'{"to":"2026-10-30"}','LC_BANK_CONFLICT');
  PERFORM pg_temp.reject_statement(h,verified,'LC_BANK_VERSION');
  BEGIN
    -- El emisor perdió el acuse de la primera entrega y descarta las lecturas aún no enviadas.
    last_ack:=public.erp27_receive_bank(h,withdrawn,false);
    IF public.erp27_receive_bank(h,first_pdf,true)<>ack OR public.erp27_receive_bank(h,withdrawn,false)<>last_ack
      THEN RAISE EXCEPTION 'Acuses de la recepción inicial y la retirada'; END IF;
    PERFORM pg_temp.reject_statement(h,review,'LC_BANK_CONFLICT');
    PERFORM pg_temp.reject_statement(h,verified,'LC_BANK_CONFLICT');
    RAISE SQLSTATE 'Z2701';
  EXCEPTION WHEN SQLSTATE 'Z2701' THEN NULL; END;
  old_ack:=public.erp27_receive_bank(h,review,false);
  BEGIN
    PERFORM pg_temp.reject_statement(h,withdrawn||'{"to":"2026-10-24"}','LC_BANK_CONFLICT');
    PERFORM pg_temp.reject_statement(h,withdrawn||'{"currency":"MXN"}','LC_BANK_CONFLICT');
    PERFORM pg_temp.reject_statement(h,withdrawn||jsonb_build_object('bankId',alternate),'LC_BANK_CONFLICT');
    PERFORM pg_temp.reject_statement(h,withdrawn||jsonb_build_object('support','sha256:'||repeat('e',64)),'LC_BANK_CONFLICT');
    PERFORM pg_temp.reject_statement(h,withdrawn||'{"version":2}','LC_BANK_CONFLICT');
    last_ack:=public.erp27_receive_bank(h,withdrawn,false);
    PERFORM pg_temp.reject_statement(h,withdrawn||'{"version":6}','LC_BANK_CONFLICT');
    PERFORM pg_temp.reject_statement(h,review||'{"version":6}','LC_BANK_CONFLICT');
    PERFORM pg_temp.reject_statement(h,verified||'{"version":6}','LC_BANK_CONFLICT');
    list:=public.erp27_statements(co,acct,2026,10,NULL,NULL);
    IF jsonb_array_length(list)<>3 OR list->0->>'status' IS DISTINCT FROM 'withdrawn' OR list->0->>'objectName'<>path
      OR NOT public.erp27_read_pdf(path) OR public.erp27_receive_bank(h,review,false)<>old_ack
      OR public.erp27_receive_bank(h,withdrawn,false)<>last_ack OR EXISTS(SELECT FROM public.bank_statement_lines WHERE company_id=co)
      THEN RAISE EXCEPTION 'Retirada o historial de la primera entrega'; END IF;
    -- La huella queda libre para otra cuenta bajo un identificador y una ruta independientes.
    INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,currency)
      VALUES(co||'-alt',co,'102.03','Otro USD','ACTIVO','DEUDORA',1,true,'102.01','USD');
    PERFORM public.erp27_publish_banks(h,org,jsonb_build_array(
      jsonb_build_object('bankId',bank,'currency','USD','bank','BASE','last4','0001'),
      jsonb_build_object('bankId',alternate,'currency','USD','bank','BBVA','last4','0002')));
    INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,'bank:'||alternate,co||'-alt');
    replacement:=other||jsonb_build_object('bankId',alternate);
    alternate_path:=public.erp27_receive_bank(h,replacement,true)->>'objectName';
    IF alternate_path IS NULL OR alternate_path=path THEN RAISE EXCEPTION 'Ruta del sustituto'; END IF;
    INSERT INTO storage.objects(bucket_id,name,metadata)
      VALUES('librecarga-bank',alternate_path,'{"mimetype":"application/pdf","size":500}');
    PERFORM public.erp27_receive_bank(h,replacement,false);
    PERFORM pg_temp.reject_statement(h,first_pdf||jsonb_build_object('id',gen_random_uuid()),'LC_BANK_DUPLICATE');
    IF NOT public.erp27_read_pdf(path) OR NOT public.erp27_read_pdf(alternate_path)
      OR public.erp27_receive_bank(h,first_pdf,true)<>ack THEN RAISE EXCEPTION 'Originales independientes'; END IF;
    -- Una fila CSV previa sigue impidiendo el solapamiento aunque se haya retirado el PDF.
    replacement:=first_pdf||jsonb_build_object('id',gen_random_uuid(),'support','sha256:'||repeat('e',64));
    INSERT INTO public.bank_statement_lines(id,company_id,account_id,fecha,ejercicio,periodo,descripcion,abono_banco)
      VALUES(co,co,acct,'2026-10-03',2026,10,'CSV para periodo liberado',10);
    PERFORM pg_temp.reject_statement(h,replacement,'LC_BANK_OVERLAP');
    DELETE FROM public.bank_statement_lines WHERE id=co AND company_id=co;
    alternate_path:=public.erp27_receive_bank(h,replacement,true)->>'objectName';
    INSERT INTO storage.objects(bucket_id,name,metadata)
      VALUES('librecarga-bank',alternate_path,'{"mimetype":"application/pdf","size":500}');
    PERFORM public.erp27_receive_bank(h,replacement,false);
    BEGIN
      INSERT INTO public.bank_statement_lines(id,company_id,account_id,fecha,ejercicio,periodo,descripcion,abono_banco)
        VALUES(co,co,acct,'2026-10-03',2026,10,'CSV duplicado tras sustitución',10);
      RAISE EXCEPTION 'Se duplicó la carga manual tras sustitución';
    EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_BANK_OVERLAP' THEN RAISE; END IF; END;
    RAISE SQLSTATE 'Z2702';
  EXCEPTION WHEN SQLSTATE 'Z2702' THEN NULL; END;
  IF EXISTS(SELECT FROM public.bank_statement_lines WHERE company_id=co)
    THEN RAISE EXCEPTION 'Se proyectaron líneas sin verificar'; END IF;
  list:=public.erp27_statements(co,acct,2026,10,NULL,NULL);
  IF jsonb_array_length(list)<>2 OR list->0 ? 'lines' OR list->0->>'status'<>'review'
    OR public.erp27_statements(co,acct,2026,10,sid,2)->0->'lines' IS DISTINCT FROM review->'lines'
    OR public.erp27_statements(co,acct,2026,11,NULL,NULL)<>'[]'
    THEN RAISE EXCEPTION 'Vista por cuenta, mes y versión'; END IF;
  PERFORM pg_temp.reject_statement(h,verified||'{"closing":144.80}','LC_BANK_BALANCE');
  PERFORM pg_temp.reject_statement(h,verified||jsonb_build_object('lines',jsonb_build_array(credit,credit)),'LC_INVALID_STATEMENT');
  PERFORM pg_temp.reject_statement(h,verified||'{"from":"2026-10-02"}','LC_BANK_CONFLICT');
  BEGIN
    INSERT INTO public.period_locks(company_id,ejercicio,periodo,is_locked) VALUES(co,2026,10,true);
    PERFORM public.erp27_receive_bank(h,verified,false);
    RAISE EXCEPTION 'Mes cerrado';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_BANK_LOCKED' THEN RAISE; END IF; END;

  PERFORM public.erp27_receive_bank(h,verified,false);
  PERFORM pg_temp.reject_statement(h,withdrawn,'LC_BANK_CONFLICT');
  IF public.erp27_receive_bank(h,review,false)<>old_ack OR public.erp27_receive_bank(h,first_pdf,true)<>ack
    OR (SELECT count(*) FROM public.bank_statement_lines WHERE company_id=co)<>2
    OR NOT EXISTS(SELECT FROM public.bank_statement_lines WHERE company_id=co AND cargo_banco=5.20 AND abono_banco=0)
    THEN RAISE EXCEPTION 'Reentrega, cargos o abonos'; END IF;
  SELECT id INTO STRICT current_line FROM public.bank_statement_lines WHERE company_id=co AND abono_banco=50.01;
  BEGIN
    PERFORM public.erp27_bank_preflight(h,org,bank,'BASE','0001','USD','2026-10-01','2026-10-31');
    RAISE EXCEPTION 'Prevalidación de solape';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_BANK_OVERLAP' THEN RAISE; END IF; END;
  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,currency)
    VALUES(co||'-new',co,'102.88','Otro auxiliar','ACTIVO','DEUDORA',1,true,'102.01','USD');
  BEGIN
    PERFORM public.erp27_reassign_bank(co,bank,acct,co||'-new','');
    RAISE EXCEPTION 'Sin motivo';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_BANK_REASON' THEN RAISE; END IF; END;
  SET LOCAL ROLE authenticated;
  list:=public.erp27_reassign_bank(co,bank,acct,co||'-new','Corrección de la cuenta');
  RESET ROLE;
  IF list->>'lines'<>'2' OR NOT EXISTS(SELECT FROM public.bank_statement_lines WHERE id=current_line AND account_id=co||'-new')
    OR public.erp27_receive_bank(h,first_pdf,true)<>ack
    OR NOT EXISTS(SELECT FROM public.erp27_bank_reassignments r WHERE r.company_id=co AND r.actor=auth.uid()
      AND previous_account=acct AND next_account=co||'-new' AND statements->>sid::text='3')
    THEN RAISE EXCEPTION 'Reasignación sin preservar origen o acuse'; END IF;
  BEGIN
    PERFORM public.erp27_reassign_bank(co,bank,acct,co||'-new','Cambio concurrente');
    RAISE EXCEPTION 'Se permitió sobrescribir otra revisión';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_BANK_CONFLICT' THEN RAISE; END IF; END;
  PERFORM public.erp27_reassign_bank(co,bank,co||'-new',acct,'Restituir el banco original');
  BEGIN
    UPDATE public.bank_statement_lines SET descripcion='Cambio externo' WHERE id=current_line;
    RAISE EXCEPTION 'Se alteró el origen';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_BANK_SOURCE' THEN RAISE; END IF; END;
  BEGIN
    INSERT INTO public.bank_statement_lines(id,company_id,account_id,fecha,ejercicio,periodo,descripcion)
      VALUES(co,co,acct,'2026-10-03',2026,10,'CSV duplicado');
    RAISE EXCEPTION 'Se duplicó la carga manual';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_BANK_OVERLAP' THEN RAISE; END IF; END;

  IF EXISTS(SELECT FROM public.polizas WHERE company_id=co) THEN RAISE EXCEPTION 'Se contabilizó una entrega'; END IF;
  INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,review_status)
    VALUES(co||'-journal',co,'INGRESO',1,'2026-10-04',2026,10,'Cobro USD','APROBADA');
  INSERT INTO public.poliza_movements(id,poliza_id,account_id,account_code,account_name,referencia,cargo,abono,
    line_position,cargo_me,abono_me,tipo_cambio)
    VALUES(co||'-human',co||'-journal',acct,'102.02','USD','AB',1000.20,0,1,50.01,0,20),
      (co||'-ar-line',co||'-journal',co||'-ar','105.01','Clientes','AB',0,1000.20,2,NULL,NULL,NULL);
  list:=public.erp27_bank(co,acct,2026,10);
  IF jsonb_array_length(list)<>1 OR list->0->>'exact'<>'true' THEN RAISE EXCEPTION 'No se propuso el cruce'; END IF;
  UPDATE public.poliza_movements SET tipo_cambio=19 WHERE id=co||'-human';
  IF public.erp27_bank(co,acct,2026,10)<>'[]' THEN RAISE EXCEPTION 'Se aceptó la paridad errónea'; END IF;
  BEGIN
    PERFORM public.erp27_bank(co,acct,2026,10,list);
    RAISE EXCEPTION 'No se detectó un cambio de paridad';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'BANK_REVIEW_CHANGED' THEN RAISE; END IF; END;
  BEGIN
    UPDATE public.bank_statement_lines SET matched_movement_id=co||'-human' WHERE id=current_line;
    RAISE EXCEPTION 'Enlace manual sin validar paridad';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE 'Comprueba la póliza%' THEN RAISE; END IF; END;
  BEGIN
    INSERT INTO public.bank_statement_matches(id,company_id,bank_line_id,movement_id,poliza_id,matched_amount)
      VALUES(co,co,current_line,co||'-human',co||'-journal',20);
    RAISE EXCEPTION 'Enlace agrupado sin validar paridad';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE 'Comprueba la póliza%' THEN RAISE; END IF; END;
  UPDATE public.poliza_movements SET tipo_cambio=20 WHERE id=co||'-human';
  list:=public.erp27_bank(co,acct,2026,10);
  PERFORM public.erp27_bank(co,acct,2026,10,list);
  BEGIN
    PERFORM public.erp27_reassign_bank(co,bank,acct,co||'-new','Cambio con cruce activo');
    RAISE EXCEPTION 'Se movió una línea conciliada';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'LC_BANK_MATCHED' THEN RAISE; END IF; END;
  PERFORM pg_temp.reject_statement(h,review||'{"version":4}','LC_BANK_MATCHED');
  next_revision:=verified||'{"version":4}';
  PERFORM pg_temp.reject_statement(h,jsonb_set(next_revision,'{lines,0,reference}','"XY"'),'LC_BANK_MATCHED');
  PERFORM public.erp27_receive_bank(h,jsonb_set(next_revision,'{lines,1,reference}','"ZZ"'),false);
  IF NOT EXISTS(SELECT FROM public.bank_statement_lines WHERE id=current_line AND matched_movement_id=co||'-human')
    OR NOT EXISTS(SELECT FROM public.bank_statement_lines WHERE company_id=co AND referencia='ZZ')
    OR EXISTS(SELECT FROM public.lc_proposals WHERE company_id=co)
    OR (SELECT count(*) FROM public.polizas WHERE company_id=co)<>1
    OR NOT (SELECT source_paused FROM public.lc_links WHERE company_id=co)
    THEN RAISE EXCEPTION 'Se cambió la conciliación o la contabilidad'; END IF;
  UPDATE public.bank_statement_lines SET matched_movement_id=NULL WHERE id=current_line;
  INSERT INTO public.bank_statement_matches(id,company_id,bank_line_id,movement_id,poliza_id,matched_amount)
    VALUES(co,co,current_line,co||'-human',co||'-journal',20);
  PERFORM pg_temp.reject_statement(h,review||'{"version":5}','LC_BANK_MATCHED');
  DELETE FROM public.bank_statement_matches WHERE company_id=co;
  PERFORM public.erp27_receive_bank(h,review||'{"version":5}',false);
  PERFORM pg_temp.reject_statement(h,withdrawn||'{"version":6}','LC_BANK_CONFLICT');
  IF EXISTS(SELECT FROM public.bank_statement_lines WHERE company_id=co) THEN RAISE EXCEPTION 'Revisión expuesta'; END IF;
  UPDATE public.lc_links SET active=false,revoked_at=now() WHERE company_id=co;
  BEGIN
    UPDATE public.accounts SET is_affectable=false WHERE id=acct;
    RAISE EXCEPTION 'La revocación desprotegió el historial bancario';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE 'Este auxiliar de LibreCarga debe conservar%' THEN RAISE; END IF; END;
  PERFORM pg_temp.reject_statement(h,unseen,'LC_NOT_CONNECTED');
  PERFORM pg_temp.reject_statement(h,first_pdf,'LC_NOT_CONNECTED');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',gen_random_uuid(),'role','authenticated')::text,true);
  IF public.erp27_read_pdf(path) THEN RAISE EXCEPTION 'PDF de otra empresa'; END IF;
  BEGIN
    PERFORM public.erp27_statements(co,acct,2026,10,sid,1);
    RAISE EXCEPTION 'Datos de otra empresa';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'BANK_ACCESS' THEN RAISE; END IF; END;
END $test$;
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;
