-- Ejercicio sintético. No se copian usuarios al generar una apertura.
BEGIN;
CREATE FUNCTION pg_temp.login(person uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',person,'role','authenticated')::text,true);
END $$;
CREATE FUNCTION pg_temp.access_cmd(v jsonb,target uuid,mode text) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('request',gen_random_uuid(),'book',v->'book','generation',v->'generation',
   'revision',v->'revision','digest',v->'digest','actor',target,'permission',mode,'verified',true,
   'reason','Autorización explícita del periodo de prueba')
$$;
DO $sample$
DECLARE co text:='accesos-lab'; owner_id uuid:=gen_random_uuid(); prep uuid:=gen_random_uuid(); reviewer uuid:=gen_random_uuid();
 b uuid:=gen_random_uuid(); bk uuid:=gen_random_uuid(); batch uuid:=gen_random_uuid(); req uuid:=gen_random_uuid();
 ledger jsonb; proof jsonb; who text;
BEGIN
 FOREACH who IN ARRAY ARRAY['anon','authenticated','authenticator','service_role'] LOOP
   IF has_function_privilege(who,'public.exercise_next_access(text,int,text,jsonb)','EXECUTE')<>(who='authenticated')
      OR has_function_privilege(who,'public.rebuild_next_access_members(text,int,uuid)','EXECUTE')
      OR has_function_privilege(who,'public.rebuild_next_expire_access()','EXECUTE')
      OR has_function_privilege(who,'public.rebuild_signature_current(text,int,uuid,text,timestamptz)','EXECUTE')
      OR has_table_privilege(who,'public.rebuild_next_access_events','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
     THEN RAISE EXCEPTION 'Exposición de permisos %',who; END IF;
 END LOOP;
  INSERT INTO auth.users(id,email) SELECT id,id||'@example.test' FROM unnest(ARRAY[prep,reviewer,owner_id]) id;
  INSERT INTO public.user_profiles(id,email,platform_role,status)
    SELECT id::text,id||'@example.test','NONE','ACTIVO' FROM unnest(ARRAY[prep,reviewer,owner_id]) id
    ON CONFLICT(id) DO UPDATE SET platform_role='NONE',status='ACTIVO';
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Prueba',owner_id);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,owner_id,co,'Prueba anual','AAA010101AAA','601','64000');
  INSERT INTO public.erp27_pilot VALUES(co);
  INSERT INTO public.workspace_members(id,workspace_id,user_id,email,role,invited_by,status,access_scope)
    VALUES('prep-a',co,prep,prep||'@example.test','AUXILIAR',owner_id,'ACTIVO','ALL_COMPANIES'),
          ('rev-a',co,reviewer,reviewer||'@example.test','CONTADOR',owner_id,'ACTIVO','ALL_COMPANIES');
  PERFORM pg_temp.login(owner_id);
  PERFORM public.lc_set_enabled(co,true);
  INSERT INTO public.fiscal_firms(workspace_id,owner_user_id,verification_ref) VALUES(co,owner_id,'Acreditación simulada');
  PERFORM public.fiscal_manage_staff(co,'prep-a',prep::text,true);
  PERFORM public.fiscal_manage_staff(co,'rev-a',reviewer::text,true);

  proof:=public.fiscal_dossier(co,202612,jsonb_build_object('action','upload',
    'pdf',encode(convert_to(E'%PDF-1.4\nSoporte de prueba\n%%EOF','UTF8'),'base64'),
    'data','{"kind":"support","rfc":"AAA010101AAA","name":"Soporte.pdf","folio":"LAB",
      "reason":"Autorización sintética de ejercicio","replaces":"","reference":"","paidOn":"","update":0,"surcharge":0,"concepts":[]}'::jsonb));
  INSERT INTO public.rebuild_runs(id,company_id,fiscal_year,captured_by,source_digest,source_catalog)
    VALUES(batch,co,2026,prep,repeat('a',64),'{"accounts":[]}');
  INSERT INTO public.rebuild_books(id,run_id,kind) VALUES(b,batch,'draft');
  INSERT INTO public.rebuild_accounts(book_id,source_id,code,name,currency,nature,sat_group,postable,is_bank,opening)
    VALUES(b,'activo','101-01-001','Caja','MXN','DEUDORA','101.01',true,false,0);
  INSERT INTO public.rebuild_years(run_id,owner_id,enabled,generation,active_book) VALUES(batch,owner_id,true,1,b);
  INSERT INTO public.rebuild_post_events(run_id,revision,generation,book,actor,request,packet,step,kind,reason,evidence,digest,payload,detail,receipt)
    VALUES(batch,1,1,b,prep,req,req,'prepare','close','Cierre sintético de 2026',(proof->>'id')::uuid,repeat('b',64),'{}','{}','{}'),
      (batch,2,1,b,owner_id,gen_random_uuid(),req,'approve','close','Cierre sintético de 2026',(proof->>'id')::uuid,repeat('b',64),'{}','{}','{}');
  ledger:=jsonb_build_object('book',bk,'company',co,'year',2027,'simulation',true,'active',true,'generation',1,
     '_sourceBook',b,'accounts',jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'_previous',
       (SELECT id FROM public.rebuild_accounts WHERE book_id=b),'currency','MXN','nature','DEUDORA','sat_group_code','101.01',
       'is_affectable',true)),'movements','[]'::jsonb);
  INSERT INTO public.rebuild_carry(company_id,fiscal_year,run_id,packet,ledger) VALUES(co,2027,batch,req,ledger);
  PERFORM set_config('qa.owner',owner_id::text,true);
  PERFORM set_config('qa.aux',prep::text,true);
  PERFORM set_config('qa.reviewer',reviewer::text,true);
END $sample$;
SET LOCAL ROLE authenticated;
DO $access$
DECLARE co text:='accesos-lab'; holder uuid:=current_setting('qa.owner')::uuid;
 aux uuid:=current_setting('qa.aux')::uuid; rev uuid:=current_setting('qa.reviewer')::uuid;
 x jsonb; fields jsonb; ack jsonb; bad jsonb; n int:=0; original_time timestamptz;
BEGIN
 PERFORM pg_temp.login(holder);
 IF public.exercise_next_access(co,2027,'status','{}') IS DISTINCT FROM jsonb_build_object(
    'company',co,'year',2027,'owner',holder,'simulation',true,'authorized',false)
    OR public.exercise_next_access(co,2028,'status','{}') IS NOT NULL THEN RAISE EXCEPTION 'Estado inicial inválido'; END IF;
 BEGIN PERFORM public.exercise_next(co,2027,'access'); RAISE EXCEPTION 'Acceso implícito del titular';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 x:=public.exercise_next_access(co,2027,'list','{}');
 IF x->'revision' IS DISTINCT FROM '0' OR jsonb_array_length(x->'members')<>3
    OR public.exercise_next_access(co,2028,'list','{}') IS NOT NULL THEN RAISE EXCEPTION 'Ámbito de apertura %',x; END IF;
 PERFORM pg_temp.login(rev);
 IF public.exercise_next_access(co,2027,'status','{}') IS NOT NULL THEN RAISE EXCEPTION 'Filtración del titular'; END IF;
 BEGIN PERFORM public.exercise_next_access(co,2027,'list','{}');RAISE EXCEPTION 'Lista de terceros';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM pg_temp.login(holder);
 BEGIN PERFORM public.exercise_next_access('ajena',2027,'list','{}');RAISE EXCEPTION 'Otra empresa';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 fields:=pg_temp.access_cmd(x,holder,'review');
 FOREACH bad IN ARRAY ARRAY['{"permission":"prepare"}'::jsonb,'{"permission":"none"}',
   '{"generation":2}','{"verified":false}','{"reason":"corto"}','{"extra":1}',
   jsonb_build_object('book',gen_random_uuid()),jsonb_build_object('actor',aux),jsonb_build_object('actor',gen_random_uuid())] LOOP
   BEGIN PERFORM public.exercise_next_access(co,2027,'set',fields||bad); RAISE EXCEPTION 'Se aceptó %',bad;
   EXCEPTION WHEN insufficient_privilege OR invalid_parameter_value OR serialization_failure THEN n:=n+1; END;
 END LOOP;
 ack:=public.exercise_next_access(co,2027,'set',fields);
 IF n<>9 OR public.exercise_next_access(co,2027,'status','{}')->'authorized' IS DISTINCT FROM 'true' OR ack<>public.exercise_next_access(co,2027,'set',fields)
    OR public.exercise_next(co,2027,'access')->>'permission' IS DISTINCT FROM 'review'
    THEN RAISE EXCEPTION 'Autorización explícita no idempotente'; END IF;
 BEGIN PERFORM public.exercise_next_access(co,2027,'set',pg_temp.access_cmd(x,aux,'prepare'));RAISE EXCEPTION 'Sello obsoleto';
 EXCEPTION WHEN serialization_failure THEN NULL; END;
 x:=public.exercise_next_access(co,2027,'list','{}');
 BEGIN PERFORM public.exercise_next_access(co,2027,'set',pg_temp.access_cmd(x,holder,'none'));RAISE EXCEPTION 'Autoexclusión';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM public.exercise_next_access(co,2027,'set',pg_temp.access_cmd(x,aux,'prepare'));
 x:=public.exercise_next_access(co,2027,'list','{}');
 PERFORM public.exercise_next_access(co,2027,'set',pg_temp.access_cmd(x,rev,'review'));
 -- Una acreditación o permiso posterior a la firma exige una nueva propuesta.
 original_time:=clock_timestamp();
 RESET ROLE;
 IF NOT public.rebuild_signature_current(co,2027,aux,'prepare',original_time) OR
    NOT public.rebuild_signature_current(co,2027,rev,'review',original_time) THEN RAISE EXCEPTION 'Se rechazó una firma vigente'; END IF;
 SET LOCAL ROLE authenticated;
 BEGIN
   x:=public.exercise_next_access(co,2027,'list','{}');
   PERFORM public.exercise_next_access(co,2027,'set',pg_temp.access_cmd(x,rev,'read'));
   x:=public.exercise_next_access(co,2027,'list','{}');
   PERFORM public.exercise_next_access(co,2027,'set',pg_temp.access_cmd(x,rev,'review'));
   RESET ROLE;
   IF public.rebuild_signature_current(co,2027,rev,'review',original_time)
      OR NOT public.rebuild_signature_current(co,2027,rev,'review',clock_timestamp())
      OR NOT public.rebuild_signature_current(co,2027,aux,'prepare',original_time)
      THEN RAISE EXCEPTION 'Se reactivó la firma anterior o se invalidó una firma ajena'; END IF;
   RAISE EXCEPTION USING ERRCODE='Z0070';
 EXCEPTION WHEN SQLSTATE 'Z0070' THEN NULL; END;
 PERFORM pg_temp.login(aux);
 IF public.exercise_next(co,2027,'access')->>'permission' IS DISTINCT FROM 'prepare' THEN RAISE EXCEPTION 'Auxiliar sin permiso'; END IF;
 BEGIN PERFORM public.exercise_next(co,2028,'access'); RAISE EXCEPTION 'Herencia';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM pg_temp.login(rev);
 IF public.exercise_next(co,2027,'access')->>'permission' IS DISTINCT FROM 'review' THEN RAISE EXCEPTION 'Contador sin permiso'; END IF;
 PERFORM pg_temp.login(holder);
 PERFORM public.fiscal_manage_staff(co,'prep-a',aux::text,false);
 PERFORM public.fiscal_manage_staff(co,'prep-a',aux::text,true);
 PERFORM pg_temp.login(aux);
 BEGIN PERFORM public.exercise_next(co,2027,'access'); RAISE EXCEPTION 'La acreditación reactivó un permiso vencido';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM pg_temp.login(holder);
 BEGIN
   x:=public.exercise_next_access(co,2027,'list','{}');
   PERFORM public.exercise_next_access(co,2027,'set',pg_temp.access_cmd(x,aux,'prepare'));
   RESET ROLE;
   IF public.rebuild_signature_current(co,2027,aux,'prepare',original_time)
      OR NOT public.rebuild_signature_current(co,2027,aux,'prepare',clock_timestamp())
      THEN RAISE EXCEPTION 'La reacreditación restauró una propuesta anterior'; END IF;
   RAISE EXCEPTION USING ERRCODE='Z0070';
 EXCEPTION WHEN SQLSTATE 'Z0070' THEN NULL; END;
 x:=public.exercise_next_access(co,2027,'list','{}');
 PERFORM public.exercise_next_access(co,2027,'set',pg_temp.access_cmd(x,rev,'read'));
 x:=public.exercise_next_access(co,2027,'list','{}');
 PERFORM public.exercise_next_access(co,2027,'set',pg_temp.access_cmd(x,rev,'none'));
 x:=public.exercise_next_access(co,2027,'list','{}');
 IF jsonb_array_length(x->'history')<>6 OR x#>'{history,2,expired}' IS DISTINCT FROM 'true'
    OR x#>'{history,2,signedBy}' IS DISTINCT FROM 'null' OR x#>'{history,2,actor}' IS DISTINCT FROM to_jsonb(aux)
    OR x#>>'{history,2,label}' IS DISTINCT FROM aux::text||'@example.test'
    OR x#>>'{history,2,permission}' IS DISTINCT FROM 'none'
    OR x#>>'{history,0,label}' IS DISTINCT FROM rev::text||'@example.test'
    THEN RAISE EXCEPTION 'Falta bitácora, se atribuyó mal la baja o se sustituyó la identidad original'; END IF;
 PERFORM pg_temp.login(rev);
 BEGIN PERFORM public.exercise_next(co,2027,'access');RAISE EXCEPTION 'Permiso retirado sigue activo';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RAISE NOTICE 'Titular, auxiliar y contador desde cero, aislamiento por año, libro, vigencia, baja y bitácora comprobados.';
END $access$;
-- La segunda apertura también arranca sin permisos. El dueño conserva
-- la gestión y debe habilitar su revisión otra vez en ese libro.
RESET ROLE;
DO $nextyear$
DECLARE co text:='accesos-lab'; holder uuid:=current_setting('qa.owner')::uuid; base public.rebuild_carry;
 decision uuid:=gen_random_uuid(); packet uuid:=gen_random_uuid(); new_book uuid:=gen_random_uuid(); x jsonb;
BEGIN
 SELECT * INTO STRICT base FROM public.rebuild_carry WHERE company_id=co AND fiscal_year=2027;
 INSERT INTO public.rebuild_next_events(company_id,fiscal_year,book,revision,request,packet,actor,kind,step,reason,
    evidence,support,digest,payload,detail,movements,receipt)
 SELECT co,2027,(base.ledger->>'book')::uuid,n,CASE WHEN n=1 THEN packet ELSE decision END,packet,
   CASE WHEN n=1 THEN current_setting('qa.aux')::uuid ELSE holder END,'close',
   CASE WHEN n=1 THEN 'prepare' ELSE 'approve' END,'Cierre sintético de 2027',
   (SELECT e.evidence FROM public.rebuild_post_events e WHERE e.request=base.packet),repeat('a',64),repeat('b',64),
   '{}','{}','[]',jsonb_build_object('nextBook',new_book) FROM generate_series(1,2) n;
 INSERT INTO public.rebuild_next_openings(company_id,fiscal_year,previous_year,run_id,decision,ledger)
 VALUES(co,2028,2027,base.run_id,decision,base.ledger||jsonb_build_object('year',2028,'book',new_book));
 SET LOCAL ROLE authenticated;
 PERFORM pg_temp.login(holder);
 x:=public.exercise_next_access(co,2028,'list','{}');
 IF x->'revision' IS DISTINCT FROM '0' OR x->>'book' IS DISTINCT FROM new_book::text OR x->'closed'<>'false'
    OR EXISTS(SELECT FROM jsonb_array_elements(x->'members') t WHERE t->>'permission'<>'none')
    THEN RAISE EXCEPTION 'Permisos heredados o libro incorrecto'; END IF;
 PERFORM public.exercise_next_access(co,2028,'set',pg_temp.access_cmd(x,holder,'review'));
 IF public.exercise_next(co,2028,'access')->>'permission' IS DISTINCT FROM 'review'
    OR public.exercise_next_access(co,2027,'list','{}')->'revision' IS DISTINCT FROM '6' THEN RAISE EXCEPTION 'Contaminación entre años'; END IF;
 x:=public.exercise_next_access(co,2027,'list','{}');
 IF x->'closed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Falta verificar cierre'; END IF;
 BEGIN
   PERFORM public.exercise_next_access(co,2027,'set',pg_temp.access_cmd(x,current_setting('qa.aux')::uuid,'prepare'));
   RAISE EXCEPTION 'Escritura en ejercicio cerrado';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RAISE NOTICE 'Apertura posterior de 2028 sin herencia. Alta explícita independiente y protección del archivo cerrado.';
END $nextyear$;
ROLLBACK;
