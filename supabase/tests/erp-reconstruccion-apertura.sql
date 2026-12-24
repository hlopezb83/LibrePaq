-- Salida sintética del cierre anterior. No se crea ningún recibo del SAT ni archivo real.
BEGIN;
CREATE FUNCTION pg_temp.switch_next(who uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',who,'role','authenticated')::text,true);
END $$;
CREATE FUNCTION pg_temp.next_cmd(who uuid,act text,extra jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE info jsonb;
BEGIN
  PERFORM pg_temp.switch_next(who);
  info:=public.exercise_next('lab-apertura',2027,'list');
  RETURN jsonb_build_object('generation',info->'generation','book',info->'book','revision',info->'revision',
    'digest',info->'digest','request',gen_random_uuid(),'reason','Verificación del ensayo anual de apertura.')
    ||CASE WHEN act='prepare' THEN extra ELSE jsonb_build_object('packet',info#>'{pending,packet}') END;
END $$;
CREATE FUNCTION pg_temp.next_deny(who uuid,act text,cmd jsonb,expected text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_temp.switch_next(who);
  BEGIN
    PERFORM public.exercise_next('lab-apertura',2027,act,cmd);
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE<>expected THEN RAISE; END IF;
    RETURN;
  END;
  RAISE EXCEPTION 'Se permitió %',act;
END $$;
CREATE FUNCTION pg_temp.next_post(who uuid,act text,cmd jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE ack jsonb;
BEGIN
  PERFORM pg_temp.switch_next(who);
  ack:=public.exercise_next('lab-apertura',2027,act,cmd);
  IF ack IS DISTINCT FROM public.exercise_next('lab-apertura',2027,act,cmd) THEN RAISE EXCEPTION 'Acuse distinto'; END IF;
  RETURN ack;
END $$;
DO $apertura$
DECLARE
  co text:='lab-apertura'; prep uuid:=gen_random_uuid(); holder uuid:=gen_random_uuid(); reviewer uuid:=gen_random_uuid();
  run_id uuid:=gen_random_uuid(); orig uuid:=gen_random_uuid(); draft uuid:=gen_random_uuid(); packet uuid:=gen_random_uuid();
  accs jsonb; basis jsonb; info jsonb; doc uuid; support uuid; debit text; credit text; usd text; bank text; op jsonb;
  cmd jsonb; ack jsonb; old_ack jsonb; start jsonb; current_book jsonb; finished jsonb; original jsonb; role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','authenticator'] LOOP
    IF has_table_privilege(role_name,'public.rebuild_next_events','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      OR has_table_privilege(role_name,'public.rebuild_next_openings','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      OR has_function_privilege(role_name,'public.exercise_next(text,int,text,jsonb)','EXECUTE')<>(role_name='authenticated')
      OR has_function_privilege(role_name,'public.rebuild_ledger_before_next(text,int,int,uuid)','EXECUTE')
      THEN RAISE EXCEPTION 'Permisos improcedentes %',role_name; END IF;
  END LOOP;
  INSERT INTO auth.users(id,email) SELECT id,id||'@example.test' FROM unnest(ARRAY[prep,reviewer,holder]) id;
  INSERT INTO public.user_profiles(id,email,platform_role,status)
    SELECT id::text,id||'@example.test','NONE','ACTIVO' FROM unnest(ARRAY[prep,reviewer,holder]) id
    ON CONFLICT(id) DO UPDATE SET platform_role='NONE',status='ACTIVO';
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Prueba',holder);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,holder,co,'Prueba anual','AAA010101AAA','601','64000');
  INSERT INTO public.erp27_pilot VALUES(co);
  INSERT INTO public.workspace_members(id,workspace_id,user_id,email,role,invited_by,status,access_scope)
    VALUES('prep-n',co,prep,prep||'@example.test','AUXILIAR',holder,'ACTIVO','ALL_COMPANIES'),
          ('rev-n',co,reviewer,reviewer||'@example.test','CONTADOR',holder,'ACTIVO','ALL_COMPANIES');
  PERFORM pg_temp.switch_next(holder);
  INSERT INTO public.fiscal_firms(workspace_id,owner_user_id,verification_ref) VALUES(co,holder,'Acreditación simulada');
  PERFORM public.fiscal_manage_staff(co,'prep-n',prep::text,true);
  PERFORM public.fiscal_manage_staff(co,'rev-n',reviewer::text,true);
  INSERT INTO public.rebuild_access VALUES(co,2026,prep,'prepare'),(co,2026,reviewer,'review'),(co,2026,holder,'review');
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.switch_next(prep);
  SELECT (public.fiscal_dossier(co,202612,jsonb_build_object('action','upload',
    'pdf',encode(convert_to(E'%PDF-1.4\nPrimer cierre ficticio\n%%EOF','UTF8'),'base64'),
    'data','{"kind":"support","rfc":"AAA010101AAA","name":"Anterior.pdf","folio":"AN-2026","reason":"Control anual de ensayo",
      "replaces":"","reference":"","paidOn":"","update":0,"surcharge":0,"concepts":[]}'::jsonb))->>'id')::uuid INTO doc;
  SELECT (public.fiscal_dossier(co,202712,jsonb_build_object('action','upload',
    'pdf',encode(convert_to(E'%PDF-1.4\nSegundo cierre ficticio\n%%EOF','UTF8'),'base64'),
    'data','{"kind":"support","rfc":"AAA010101AAA","name":"Nuevo.pdf","folio":"AN-2027","reason":"Control anual de ensayo",
      "replaces":"","reference":"","paidOn":"","update":0,"surcharge":0,"concepts":[]}'::jsonb))->>'id')::uuid INTO support;
  RESET ROLE;
  INSERT INTO public.rebuild_runs(id,company_id,fiscal_year,captured_by,source_digest,source_catalog)
    VALUES(run_id,co,2026,prep,repeat('a',64),'{"accounts":[]}');
  INSERT INTO public.rebuild_books(id,run_id,kind) VALUES(orig,run_id,'snapshot'),(draft,run_id,'draft');
  INSERT INTO public.rebuild_years(run_id,owner_id,enabled,generation,active_book) VALUES(run_id,holder,true,1,draft);
  INSERT INTO public.rebuild_post_events(run_id,revision,generation,book,actor,request,packet,step,kind,reason,evidence,
      digest,payload,detail,receipt) VALUES(run_id,1,1,draft,prep,packet,packet,'prepare','close','Cierre previo de prueba',
      doc,repeat('d',64),'{}','{}','{}');
  SELECT jsonb_agg(jsonb_build_object('id',gen_random_uuid(),'company_id',co,'code',code,'name',label,
    'currency',currency,'type',kind,'nature',nature,'initial_balance',opening,'sat_group_code',sat,'is_affectable',true,
    'level',3,'parent_code',NULL)) INTO accs FROM (VALUES
      ('102-01-001','Banco MXN','MXN','ACTIVO','DEUDORA','100.00','102.01'),
      ('201-01-001','Pasivo MXN','MXN','PASIVO','ACREEDORA','100.00','201.01'),
      ('201-02-001','Pasivo USD','USD','PASIVO','ACREEDORA','0.00','201.02'),
      ('601-01-001','Gastos','MXN','GASTOS','DEUDORA','0.00','601.01'),
      ('305-02-001','Resultado negativo','MXN','CAPITAL','DEUDORA','0.00','305.02')
    ) a(code,label,currency,kind,nature,opening,sat);
  -- El cierre parte del libro B. Su catálogo se identifica por UUID antes de
  -- generar la apertura y se compara después de quitar el mapa interno.
  INSERT INTO public.rebuild_accounts(id,book_id,source_id,code,name,currency,nature,sat_group,postable,is_bank,opening)
    SELECT (x->>'id')::uuid,draft,x->>'id',x->>'code',x->>'name',x->>'currency',x->>'nature',x->>'sat_group_code',
      true,x->>'sat_group_code'='102.01',(x->>'initial_balance')::numeric FROM jsonb_array_elements(accs) x;
  basis:=public.rebuild_carry_data(jsonb_build_object('company',co,'book',draft,'year',2026,'generation',1,'revision',3,
    'accounts',accs,'movements','[]'::jsonb));
  INSERT INTO public.rebuild_carry(company_id,fiscal_year,run_id,packet,ledger) VALUES(co,2027,run_id,packet,basis)
    RETURNING ledger INTO basis;
  IF basis ? '_sourceBook' OR EXISTS(SELECT FROM jsonb_array_elements(basis->'accounts') x WHERE x ? '_previous')
    THEN RAISE EXCEPTION 'El mapa interno se incluyó en la apertura'; END IF;
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.next_deny(prep,'list','{}','42501');
  BEGIN
    PERFORM public.exercise_ledger(co,2027);
    RAISE EXCEPTION '2026 habilitó el año siguiente.';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
  INSERT INTO public.rebuild_access VALUES(co,2027,prep,'prepare'),(co,2027,reviewer,'review'),(co,2027,holder,'review');
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.switch_next(prep);
  -- NEXT_READY
  original:=public.exercise_ledger(co,2026);
  IF public.exercise_next(co,2026,'access') IS NOT NULL OR public.exercise_next(co,2027,'access')->>'permission'<>'prepare'
    THEN RAISE EXCEPTION 'La reconstrucción y la apertura comparten pantalla'; END IF;
  info:=public.exercise_next(co,2027,'list');
  -- El importador conserva las fechas sin hora a medianoche UTC. El aviso
  -- del 1 de enero debe detener 2027 sin modificar el cierre anterior.
  IF info->'closeBlocked' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'No parte del año libre'; END IF;
  BEGIN
    RESET ROLE;
    INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,
      receptor_rfc,receptor_nombre,concepto_principal,clave_prod_serv,subtotal,iva_trasladado,total,xml_raw)
    VALUES('qa-first-day',co,gen_random_uuid()::text,'2027-01-01T00:00:00Z','I','RECIBIDO','BAN010101AAA','Banco',
      'AAA010101AAA','Prueba','Comisión bancaria','84121500',5,0.80,5.80,'<Pendiente/>');
    SET LOCAL ROLE authenticated;
    IF public.exercise_next(co,2027,'list')->'closeBlocked' IS DISTINCT FROM 'true'
      OR original<>public.exercise_ledger(co,2026) THEN RAISE EXCEPTION 'Comisión fuera de su ejercicio.'; END IF;
    RAISE EXCEPTION USING ERRCODE='Z0050';
  EXCEPTION WHEN SQLSTATE 'Z0050' THEN NULL; END;
  start:=public.exercise_ledger(co,2027);
  SELECT x->>'id' INTO STRICT bank FROM jsonb_array_elements(info->'accounts') x WHERE x->>'code'='102-01-001';
  SELECT x->>'id' INTO STRICT debit FROM jsonb_array_elements(info->'accounts') x WHERE x->>'code'='601-01-001';
  SELECT x->>'id' INTO STRICT credit FROM jsonb_array_elements(info->'accounts') x WHERE x->>'code'='201-01-001';
  SELECT x->>'id' INTO STRICT usd FROM jsonb_array_elements(info->'accounts') x WHERE x->>'code'='201-02-001';
  op:=jsonb_build_object('kind','entry','date','2027-01-15','period',1,'document',support,
    'lines',jsonb_build_array(jsonb_build_object('account',debit,'side','debit','rate','1','nominal','10.25'),
      jsonb_build_object('account',credit,'side','credit','rate','1','nominal','10.25')));
  cmd:=pg_temp.next_cmd(prep,'prepare',op);
  PERFORM pg_temp.next_deny(reviewer,'prepare',cmd,'42501');
  PERFORM pg_temp.next_deny(prep,'prepare',cmd||'{"period":2}','22023');
  PERFORM pg_temp.next_deny(prep,'prepare',cmd||jsonb_build_object('document',doc),'22023');
  PERFORM pg_temp.next_deny(prep,'prepare',jsonb_set(cmd,'{lines,0,account}',to_jsonb(bank)),'22023');
  PERFORM pg_temp.next_deny(prep,'prepare',jsonb_set(cmd,'{lines,0,account}',accs#>'{0,id}'),'22023');
  PERFORM pg_temp.next_deny(prep,'prepare',jsonb_set(cmd,'{lines,0,nominal}','"10.24"'),'22023');
  PERFORM pg_temp.next_deny(prep,'prepare',jsonb_set(cmd,'{lines,0,rate}','"2"'),'22023');
  PERFORM pg_temp.next_deny(prep,'prepare',jsonb_set(cmd,'{lines,0,mxn}','"10.25"'),'22023');
  old_ack:=pg_temp.next_post(prep,'prepare',cmd);
  PERFORM pg_temp.next_deny(prep,'prepare',cmd||jsonb_build_object('request',gen_random_uuid()),'40001');
  PERFORM pg_temp.next_deny(prep,'prepare',cmd||'{"reason":"Reutiliza la misma solicitud"}','22023');
  PERFORM pg_temp.next_deny(prep,'approve',pg_temp.next_cmd(prep,'approve'),'42501');
  PERFORM pg_temp.next_post(reviewer,'reject',pg_temp.next_cmd(reviewer,'reject'));
  IF public.exercise_ledger(co,2027)->'movements' IS DISTINCT FROM '[]'::jsonb
    OR pg_temp.next_post(prep,'prepare',cmd) IS DISTINCT FROM old_ack THEN RAISE EXCEPTION 'Rechazo inseguro'; END IF;
  PERFORM pg_temp.next_post(prep,'prepare',pg_temp.next_cmd(prep,'prepare',op));
  cmd:=pg_temp.next_cmd(reviewer,'approve');
  BEGIN
    RESET ROLE;
    UPDATE public.fiscal_company_grants SET revoked_at=clock_timestamp() WHERE company_id=co AND user_id=prep::text;
    SET LOCAL ROLE authenticated;
    PERFORM pg_temp.next_deny(reviewer,'approve',cmd,'42501');
    RAISE EXCEPTION USING ERRCODE='Z0011';
  EXCEPTION WHEN SQLSTATE 'Z0011' THEN NULL; END;
  PERFORM pg_temp.next_post(reviewer,'approve',cmd);
  op:=jsonb_build_object('kind','entry','date','2027-12-31','period',13,'document',support,
    'lines',jsonb_build_array(jsonb_build_object('account',debit,'side','debit','rate','1','nominal','180.13'),
      jsonb_build_object('account',usd,'side','credit','rate','18.0125','nominal','10.00')));
  cmd:=pg_temp.next_cmd(prep,'prepare',op);
  PERFORM pg_temp.next_deny(prep,'prepare',jsonb_set(cmd,'{lines,1,rate}','"1"'),'22023');
  PERFORM pg_temp.next_deny(prep,'prepare',jsonb_set(cmd,'{lines,0,nominal}','"180.12"'),'22023');
  PERFORM pg_temp.next_deny(prep,'prepare',cmd||'{"date":"2027-12-30"}','22023');
  PERFORM pg_temp.next_post(prep,'prepare',cmd);
  PERFORM pg_temp.next_post(reviewer,'approve',pg_temp.next_cmd(reviewer,'approve'));
  current_book:=public.exercise_ledger(co,2027);
  IF current_book->'accounts' IS DISTINCT FROM start->'accounts' OR jsonb_array_length(current_book->'movements')<>4
    OR current_book#>>'{movements,3,abono_me}' IS DISTINCT FROM '10.00'
    OR current_book#>>'{movements,3,tipo_cambio}' IS DISTINCT FROM '18.0125'
    OR current_book#>>'{movements,3,abono}' IS DISTINCT FROM '180.13'
    THEN RAISE EXCEPTION 'Importe o moneda alterados'; END IF;
  op:=jsonb_build_object('kind','close','document',support);
  PERFORM pg_temp.next_post(prep,'prepare',pg_temp.next_cmd(prep,'prepare',op));
  PERFORM pg_temp.next_deny(holder,'approve',pg_temp.next_cmd(holder,'approve'),'42501');
  PERFORM pg_temp.next_post(reviewer,'review',pg_temp.next_cmd(reviewer,'review'));
  PERFORM pg_temp.next_deny(reviewer,'approve',pg_temp.next_cmd(reviewer,'approve'),'42501');
  cmd:=pg_temp.next_cmd(holder,'approve');
  ack:=pg_temp.next_post(holder,'approve',cmd);
  IF NOT public.exercise_protected(co,2028) OR public.exercise_ledger(co,2026) IS DISTINCT FROM original
    OR public.exercise_next(co,2027,'list')->>'closed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Cierre incompleto'; END IF;
  PERFORM pg_temp.next_deny(prep,'prepare',pg_temp.next_cmd(prep,'prepare',op),'40001');
  PERFORM pg_temp.switch_next(holder);
  BEGIN
    PERFORM public.exercise_ledger(co,2028);
    RAISE EXCEPTION 'Se heredaron los permisos de 2027';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
  INSERT INTO public.rebuild_access VALUES(co,2028,holder,'read');
  SET LOCAL ROLE authenticated;
  finished:=public.exercise_ledger(co,2028);
  IF finished->'movements' IS DISTINCT FROM '[]'::jsonb OR finished->'book' IS DISTINCT FROM ack->'nextBook'
    OR (SELECT (x->>'initial_balance')::numeric FROM jsonb_array_elements(finished->'accounts') x
        WHERE x->>'code'='305-02-001') IS DISTINCT FROM 190.38
    OR EXISTS(SELECT FROM jsonb_array_elements(finished->'accounts') x JOIN jsonb_array_elements(start->'accounts') y ON x->'id'=y->'id')
    THEN RAISE EXCEPTION 'Saldos de 2028 incorrectos'; END IF;
  BEGIN
    PERFORM public.exercise_next(co,2028,'prepare',cmd);
    RAISE EXCEPTION 'Perfil de lectura pudo preparar';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
  BEGIN
    INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,
      receptor_rfc,receptor_nombre,concepto_principal,xml_raw)
      VALUES('tardio',co,gen_random_uuid()::text,'2027-12-15','I','RECIBIDO','ABC010101AAA','Prueba',
        'AAA010101AAA','Laboratorio','Gasto','<simulado/>');
    RAISE EXCEPTION 'Se admitió una factura tras la apertura de 2028';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
  BEGIN
    INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto)
     VALUES('legacy',co,'DIARIO',10,'2028-10-10',2028,10,'Diario anterior');
    RAISE EXCEPTION 'Se abrió un diario paralelo';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
  BEGIN
    DELETE FROM public.rebuild_next_events WHERE company_id=co;
    RAISE EXCEPTION 'Bitácora modificable';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
  IF (SELECT count(*) FROM public.rebuild_next_events)<>9 OR (SELECT ledger FROM public.rebuild_carry WHERE company_id=co)<>basis
    THEN RAISE EXCEPTION 'Acuses o apertura de origen alterados'; END IF;
END $apertura$;
ROLLBACK;
