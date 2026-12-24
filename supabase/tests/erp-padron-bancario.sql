BEGIN;
-- Compañías y actores ficticios. Cubre el registro directo y las rutas de captura del ERP.
CREATE FUNCTION pg_temp.registry_reject(statement text,expected text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE statement;
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE expected||'%' THEN RAISE; END IF;
    RETURN;
  END;
  RAISE EXCEPTION 'Faltó bloquear la operación con %',expected;
END $$;

DO $test$
DECLARE
  owner_id uuid:=gen_random_uuid(); reader uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid();
  actor uuid; snapshot jsonb; answer jsonb;
  why jsonb:='{"reason":"Estado y constancia bancaria revisados"}';
  entry jsonb:=why||'{"accountId":"reg-sat","bank":"Prueba","last4":"0005","validFrom":"2026-02-01","validTo":"2026-02-28"}';
  acct text;
BEGIN
  IF EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r
    WHERE has_table_privilege(r,'public.bank_registry_settings','select,insert,update,delete')
       OR has_table_privilege(r,'public.bank_registry_history','select,insert,update,delete')
       OR has_table_privilege(r,'public.bank_registry_entries','select,insert,update,delete')
       OR EXISTS(SELECT FROM pg_proc p WHERE p.pronamespace='public'::regnamespace
          AND p.proname LIKE 'bank_registry_%' AND has_function_privilege(r,p.oid,'EXECUTE')))
    OR has_function_privilege('anon','public.bank_registry(text,text,jsonb)','EXECUTE')
    OR has_function_privilege('service_role','public.bank_registry(text,text,jsonb)','EXECUTE')
    OR NOT has_function_privilege('authenticated','public.bank_registry(text,text,jsonb)','EXECUTE')
    THEN RAISE EXCEPTION 'Permisos del padrón'; END IF;

  FOREACH actor IN ARRAY ARRAY[owner_id,reader,outsider] LOOP
    INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test');
    INSERT INTO public.user_profiles(id,email,platform_role,status) VALUES(actor,actor||'@example.test','NONE','ACTIVO')
      ON CONFLICT(id) DO UPDATE SET platform_role='NONE',status='ACTIVO';
  END LOOP;
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES
    ('reg','Local',owner_id),('otro-reg','Segunda',outsider);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal) VALUES
    ('reg',owner_id,'reg','Prueba','AAA010101AAA','601','64000'),
    ('otro-reg',outsider,'otro-reg','Segunda','BBB010101BBB','601','64000');
  INSERT INTO public.workspace_members(id,workspace_id,user_id,email,role,invited_by,status,access_scope)
    VALUES('reg-member','reg',reader,reader||'@example.test','CLIENTE_LECTURA',owner_id,'ACTIVO','ALL_COMPANIES');
  INSERT INTO public.company_member_access(id,company_id,member_id) VALUES('reg-access','reg','reg-member');
  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,currency,parent_code)
  SELECT x.id,CASE WHEN x.id='other-account' THEN 'otro-reg' ELSE 'reg' END,x.code,'Auxiliar',
    'ACTIVO','DEUDORA',3,x.leaf,x.sat,x.unit,x.parent FROM (VALUES
    ('reg-old','102-01-001','102.01','MXN',true,NULL),
    ('reg-old2','102-01-002','102.01','MXN',true,NULL),
    ('reg-sat','BANCOS.LOC','102.01','MXN',true,NULL),
    ('reg-fx','102-02-003','102.01','USD',true,NULL),
    ('reg-parent','PERS','102','MXN',false,NULL),
    ('reg-sub','SUB','100','MXN',false,'PERS'),
    ('reg-child','CTA','100','MXN',true,'SUB'),
    ('reg-other','1020','1020','MXN',true,NULL),
    ('other-account','102.03','102.01','MXN',true,NULL)
  ) x(id,code,sat,unit,leaf,parent);
  INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto)
    VALUES('reg-prev','reg','DIARIO',1,'2026-02-01',2026,2,'Anterior'),
          ('reg-new','reg','DIARIO',2,'2026-02-01',2026,2,'Nueva'),
          ('reg-fx-p','reg','DIARIO',3,'2026-02-28',2026,2,'Nueva divisa'),
          ('reg-isolated','otro-reg','DIARIO',1,'2026-03-01',2026,3,'Otra');
  INSERT INTO public.poliza_movements(id,poliza_id,account_id,account_code,account_name,cargo,abono)
    VALUES('reg-orig','reg-prev','reg-old','102-01-001','Anterior',100,0),
          ('reg-offset','reg-prev','reg-other','1020','Anterior',0,100);

  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated')::text,true);
  SET LOCAL ROLE authenticated;
  IF public.bank_registry('reg') IS DISTINCT FROM
       '{"active":false,"canManage":false,"version":0,"accounts":[],"sources":[]}'::jsonb THEN
    RAISE EXCEPTION 'Padrón visible fuera del piloto'; END IF;
  FOREACH acct IN ARRAY ARRAY['activate','accredit','suspend'] LOOP
    BEGIN
      PERFORM public.bank_registry('reg',acct,
        (CASE WHEN acct='activate' THEN why ELSE entry END)||'{"version":0}');
      RAISE EXCEPTION 'Fuera del piloto se aceptó %',acct;
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END LOOP;
  RESET ROLE;
  IF EXISTS(SELECT FROM public.bank_registry_settings WHERE company_id='reg') OR
     EXISTS(SELECT FROM public.bank_registry_history WHERE company_id='reg') THEN
    RAISE EXCEPTION 'Se modificó el padrón de una empresa ajena'; END IF;
  INSERT INTO public.erp27_pilot VALUES('reg');
  SET LOCAL ROLE authenticated;
  snapshot:=public.bank_registry('reg');
  IF snapshot->>'version'<>'0' OR snapshot->>'active'<>'false' OR snapshot->>'canManage'<>'true'
     OR snapshot->'sources'<>'[]' OR jsonb_array_length(snapshot->'accounts')<>5
     OR (SELECT count(*) FROM jsonb_array_elements(snapshot->'accounts') item WHERE (item->>'generic')::boolean)<>2
     OR NOT EXISTS(SELECT FROM jsonb_array_elements(snapshot->'accounts') item WHERE item->>'accountId'='reg-child')
    THEN RAISE EXCEPTION 'Primera consulta, SAT o ascendencia'; END IF;
  PERFORM pg_temp.registry_reject('SELECT public.bank_registry(''otro-reg'')','No tienes acceso');
  FOREACH acct IN ARRAY ARRAY['reg-old','reg-old2','reg-other','other-account','reg-parent'] LOOP
    PERFORM pg_temp.registry_reject(format('SELECT public.bank_registry(''reg'',''accredit'',%L)',
      entry||jsonb_build_object('version',0,'accountId',acct)),'Selecciona un auxiliar bancario');
  END LOOP;
  PERFORM pg_temp.registry_reject(format('SELECT public.bank_registry(''reg'',''accredit'',%L)',
    entry||'{"version":0,"actor":"inventado"}'),'Indica el nombre');
  PERFORM pg_temp.registry_reject(format('SELECT public.bank_registry(''reg'',''accredit'',%L)',
    entry||'{"version":0,"validFrom":"2026-02-30"}'),'Fecha de vigencia');
  PERFORM pg_temp.registry_reject(format('SELECT public.bank_registry(''reg'',''activate'',%L)',
    '{"version":0,"reason":"Número 000 000 000 000"}'),'Indica un motivo');
  snapshot:=public.bank_registry('reg','accredit',entry||'{"version":0}');
  IF snapshot->>'active'<>'false' OR snapshot->>'version'<>'1'
    THEN RAISE EXCEPTION 'Acreditar no activa'; END IF;
  PERFORM pg_temp.registry_reject(format('SELECT public.bank_registry(''reg'',''activate'',%L)',
    why||'{"version":0}'),'El padrón cambió');
  snapshot:=public.bank_registry('reg','activate',why||'{"version":1}');
  IF snapshot->>'active'<>'true' OR snapshot->>'version'<>'2' THEN RAISE EXCEPTION 'Activación'; END IF;
  PERFORM pg_temp.registry_reject(format('SELECT public.bank_registry(''reg'',''accredit'',%L)',
    entry||'{"accountId":"reg-child","version":2}'),'Ya existe un auxiliar');
  PERFORM pg_temp.registry_reject(format('SELECT public.bank_registry(''reg'',''accredit'',%L)',
    entry||'{"last4":"1234","version":2}'),'El auxiliar tiene una identidad');
  PERFORM public.bank_registry('reg','accredit',entry||'{"version":2,"accountId":"reg-fx","last4":"0007"}');
  PERFORM pg_temp.registry_reject('SELECT public.reclassify_account_movements_atomic(''reg'',''reg-old'',''reg-other'',2026,2,2)',
     'Revisa las partidas bancarias');
  PERFORM pg_temp.registry_reject('SELECT public.reclassify_account_movements_atomic(''reg'',''reg-other'',''reg-sat'',2026,2,2)',
     'Revisa las partidas bancarias');
  PERFORM pg_temp.registry_reject('UPDATE public.accounts SET currency=''USD'' WHERE id=''reg-sat''','Conserva la identidad');
  PERFORM pg_temp.registry_reject('UPDATE public.accounts SET code=''999'' WHERE id=''reg-old''','Conserva la identidad');
  PERFORM pg_temp.registry_reject('UPDATE public.accounts SET initial_balance=50 WHERE id=''reg-child''','Revisa la apertura');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reader,'role','authenticated')::text,true);
  answer:=public.bank_registry('reg');
  IF answer->>'active'<>'true' OR answer->>'canManage'<>'false' OR answer->'sources'<>'[]'
    THEN RAISE EXCEPTION 'Consulta de lector'; END IF;
  PERFORM pg_temp.registry_reject(format('SELECT public.bank_registry(''reg'',''suspend'',%L)',
    why||'{"version":3,"accountId":"reg-sat"}'),'Se requiere un contador');
  RESET ROLE;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated')::text,true);
  IF public.bank_registry_active('otro-reg') OR NOT public.bank_registry_active('reg') OR
    (SELECT count(*) FROM public.poliza_movements WHERE poliza_id='reg-prev')<>2 THEN
    RAISE EXCEPTION 'Aislamiento o preservación de históricos'; END IF;
  FOREACH acct IN ARRAY ARRAY['reg-old','reg-old2','reg-child','other-account'] LOOP
    PERFORM pg_temp.registry_reject(format('INSERT INTO public.poliza_movements(id,poliza_id,account_id,account_code,account_name,cargo)
       SELECT ''x'',''reg-new'',id,code,name,1 FROM public.accounts WHERE id=%L',acct),
       CASE WHEN acct='other-account' THEN 'Comprueba la empresa' ELSE 'Selecciona un banco acreditado' END);
  END LOOP;
  PERFORM pg_temp.registry_reject('INSERT INTO public.poliza_movements(id,poliza_id,account_id,account_code,account_name,cargo)
       VALUES(''x'',''reg-new'',''reg-other'',''102-01-001'',''falsa'',1)','Comprueba la empresa');
  INSERT INTO public.poliza_movements(id,poliza_id,account_id,account_code,account_name,cargo,abono)
    VALUES('reg-cash','reg-new','reg-sat','BANCOS.LOC','Banco',12,0),
          ('reg-pair','reg-new','reg-other','1020','Contrapartida',0,12),
          ('reg-isolated-a','reg-isolated','other-account','102.03','Otra',9,0),
          ('reg-isolated-b','reg-isolated','other-account','102.03','Otra',0,9);
  PERFORM pg_temp.registry_reject('UPDATE public.polizas SET fecha=''2026-03-01'',periodo=3 WHERE id=''reg-new''',
    'Selecciona un banco acreditado');
  PERFORM pg_temp.registry_reject('INSERT INTO public.bank_statement_lines(id,company_id,account_id,fecha,ejercicio,periodo,descripcion,abono_banco)
    VALUES(''bad'',''reg'',''reg-sat'',''2026-01-31'',2026,1,''Fuera'',10)','Selecciona un banco acreditado');
  FOREACH acct IN ARRAY ARRAY['NULL,NULL,NULL','12,0,1','2,0,10','0,1,12'] LOOP
    PERFORM pg_temp.registry_reject(format('INSERT INTO public.poliza_movements(id,poliza_id,account_id,account_code,account_name,
       cargo,cargo_me,abono_me,tipo_cambio) VALUES(''x'',''reg-fx-p'',''reg-fx'',''102-02-003'',''USD'',12,%s)',acct),'Verifica el nominal');
  END LOOP;
  INSERT INTO public.poliza_movements(id,poliza_id,account_id,account_code,account_name,cargo,abono,cargo_me,tipo_cambio)
    VALUES('reg-usd','reg-fx-p','reg-fx','102-02-003','Banco',180,0,10,18),
          ('reg-usd-offset','reg-fx-p','reg-other','1020','Contrapartida',0,180,NULL,NULL);
  PERFORM pg_temp.registry_reject(format('SELECT public.bank_registry(''reg'',''accredit'',%L)',
    entry||'{"version":3,"validFrom":"2026-02-02"}'),'No reduzcas la vigencia');
  PERFORM public.bank_registry('reg','suspend',why||'{"version":3,"accountId":"reg-sat"}');
  PERFORM pg_temp.registry_reject('UPDATE public.poliza_movements SET cargo=42 WHERE id=''reg-cash''',
    'Selecciona un banco acreditado');
  PERFORM public.bank_registry('reg','accredit',entry||'{"version":4}');
  IF (SELECT count(*) FROM public.bank_registry_history h WHERE company_id='reg' AND h.actor=owner_id)<>5
    OR NOT EXISTS(SELECT FROM public.bank_registry_history WHERE company_id='reg' AND version=4
      AND previous_entry->>'suspended'='false' AND next_entry->>'suspended'='true')
    OR (SELECT sum(cargo-abono) FROM public.poliza_movements WHERE account_id='reg-old')<>100
    THEN RAISE EXCEPTION 'Historial del padrón o del mayor'; END IF;
  SET CONSTRAINTS ALL IMMEDIATE;
END $test$;
ROLLBACK;
