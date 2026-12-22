-- Aislamiento del equipo, versiones y contabilidad con una empresa ficticia.
BEGIN;
CREATE FUNCTION pg_temp.deny_follow(cmd text,expected text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE cmd;
  RAISE EXCEPTION 'Se esperaba %',expected;
EXCEPTION WHEN raise_exception THEN IF SQLERRM<>expected THEN RAISE; END IF;
END $$;

CREATE FUNCTION pg_temp.follow(e public.lc_proposals,v integer,action text,owner_id uuid,cause text,
  expected text DEFAULT NULL,note text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE answer jsonb;
BEGIN
  answer:=public.lc_exception_update(e.company_id,e.id,v,action,owner_id,note,e.version,e.updated_at,cause);
  IF expected IS NOT NULL THEN RAISE EXCEPTION 'Se esperaba %',expected; END IF;
  IF answer->>'eventId' IS DISTINCT FROM e.id::text OR (answer->>'version')::int IS DISTINCT FROM v+1
    THEN RAISE EXCEPTION 'Respuesta incorrecta'; END IF;
  RETURN answer;
EXCEPTION WHEN raise_exception THEN IF SQLERRM IS DISTINCT FROM expected THEN RAISE; END IF; RETURN NULL;
END $$;

DO $test$
DECLARE
  customer uuid:=gen_random_uuid(); accountant uuid:=gen_random_uuid(); stranger uuid:=gen_random_uuid();
  assistant uuid:=gen_random_uuid(); tech uuid:=gen_random_uuid(); inactive uuid:=gen_random_uuid();
  org uuid:=gen_random_uuid(); co text:='cases-'||org; ws text:='ws_'||left(customer::text,8);
  token text:=md5(co)||md5(co); src uuid:=gen_random_uuid(); ev uuid:=gen_random_uuid();
  own text:=jsonb_build_object('sub',customer,'role','authenticated')::text;
  other text:=jsonb_build_object('sub',accountant,'role','authenticated')::text;
  team jsonb; answer jsonb; changes bigint; actor_id uuid;
  base jsonb:=jsonb_build_object('org',org,'source',src,'kind','accrual_income');
  raw jsonb:='{"date":"2026-01-20","state":"pending","rate":1,"currency":"MXN","amount":100,"reference":"INTERNAL_QA"}';
  e public.lc_proposals; next_event public.lc_proposals; snap public.lc_proposals;
  asset text:=co||'asset'; income text:=co||'income'; seg text:=co||'seg'; shipment uuid:=gen_random_uuid();
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.lc_exception_log'::regclass)
    OR has_table_privilege('authenticated','public.lc_exception_log','SELECT,INSERT,UPDATE,DELETE')
    OR has_function_privilege('anon','public.lc_exception_list(text)','EXECUTE')
    OR has_function_privilege('authenticated','public.lc_exception_members(text)','EXECUTE')
    OR has_function_privilege('service_role','public.lc_exception_history(text,uuid)','EXECUTE')
    OR NOT has_function_privilege('authenticated','public.lc_exception_update(text,uuid,integer,text,uuid,text,bigint,timestamptz,text)','EXECUTE')
    THEN RAISE EXCEPTION 'Exposición de seguimiento'; END IF;

  PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
  INSERT INTO auth.users(id,email) SELECT id,id||'@example.test'
    FROM unnest(ARRAY[customer,accountant,tech,assistant,stranger,inactive]) id;
  INSERT INTO public.user_profiles(id,email,full_name,platform_role,status)
    VALUES(tech::text,tech||'@example.test','Plataforma','SUPERADMIN','ACTIVO'),
      (inactive::text,inactive||'@example.test','Inactivo','NONE','SUSPENDIDO'),
      (accountant::text,accountant||'@example.test','Contador QA','NONE','ACTIVO')
    ON CONFLICT (id) DO UPDATE SET full_name=excluded.full_name,platform_role=excluded.platform_role,status=excluded.status;
  IF NOT EXISTS(SELECT FROM public.organizations WHERE id=ws AND owner_user_id::text=customer::text) THEN
    RAISE EXCEPTION 'El alta de Auth no creó el despacho del propietario';
  END IF;
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal) VALUES
    (co,customer,ws,'Integrada','XAXX010101006','601','64000'),
    (co||'-other',customer,ws,'Independiente','XAXX010101007','601','64000');
  INSERT INTO public.workspace_members(id,workspace_id,user_id,email,role,status,invited_by)
    SELECT id::text,ws,id,id||'@example.test','CONTADOR','ACTIVO',customer
      FROM unnest(ARRAY[accountant,tech,assistant,stranger,inactive]) id;
  INSERT INTO public.company_member_access(id,company_id,member_id,user_id,role_override)
    SELECT id::text,CASE WHEN id=stranger THEN co||'-other' ELSE co END,id::text,id,
      CASE WHEN id=assistant THEN 'AUXILIAR' ELSE 'CONTADOR' END
      FROM unnest(ARRAY[accountant,tech,assistant,stranger,inactive]) id;
  PERFORM set_config('request.jwt.claims',own,true);
  PERFORM pg_temp.deny_follow(format('SELECT public.lc_exception_list(%L)',co||'-other'),'LC_FORBIDDEN');
  PERFORM public.lc_set_enabled(co,true);
  PERFORM pg_temp.deny_follow(format('SELECT public.lc_exception_list(%L)',co),'LC_NOT_CONNECTED');
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash) VALUES(co,org,'XAXX010101006','2026-01-01',token);
  PERFORM public.lc_receive(token,base||jsonb_build_object('id',ev,'version',1,'data',raw));
  SELECT * INTO STRICT e FROM public.lc_proposals WHERE id=ev AND status='blocked';
  SELECT count(*) INTO changes FROM public.lc_changes WHERE company_id=co;
  team:=public.lc_exception_list(co);
  IF team->>'userId' IS DISTINCT FROM customer::text OR jsonb_array_length(team->'members')<>2
    OR NOT (team->'members' @> jsonb_build_array(jsonb_build_object('id',accountant,'name','Contador QA')))
    OR team->'rows'<>'[]' OR team::text LIKE '%@example.test%' THEN RAISE EXCEPTION 'Directorio incorrecto'; END IF;

  FOREACH actor_id IN ARRAY ARRAY[tech,assistant,stranger,inactive] LOOP
    PERFORM pg_temp.follow(e,0,'assign',actor_id,'origin','LC_EXCEPTION_MEMBER');
    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor_id,'role','authenticated')::text,true);
    PERFORM pg_temp.deny_follow(format('SELECT public.lc_exception_list(%L)',co),'LC_FORBIDDEN');
    PERFORM pg_temp.deny_follow(format('SELECT public.lc_exception_history(%L,%L)',co,ev),'LC_FORBIDDEN');
    PERFORM pg_temp.follow(e,0,'take',NULL,'origin','LC_FORBIDDEN');
    PERFORM set_config('request.jwt.claims',own,true);
  END LOOP;
  PERFORM pg_temp.follow(e,0,'resolved',NULL,'origin','LC_EXCEPTION_ACTION');
  PERFORM pg_temp.follow(e,0,'take',NULL,'origin:error interno','LC_EXCEPTION_CAUSE');
  PERFORM pg_temp.follow(e,0,'take',NULL,'origin','LC_EXCEPTION_NOTE',repeat('x',501));
  BEGIN
    UPDATE public.workspace_members SET user_id=NULL WHERE id=accountant::text;
    PERFORM pg_temp.follow(e,0,'assign',accountant,'origin','LC_EXCEPTION_MEMBER');
    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',accountant,'role','authenticated',
      'email',accountant||'@example.test')::text,true);
    PERFORM pg_temp.follow(e,0,'take',NULL,'origin');
    PERFORM set_config('request.jwt.claims',own,true);
    IF public.lc_exception_list(co)#>>'{rows,0,ownerId}' IS DISTINCT FROM accountant::text
      THEN RAISE EXCEPTION 'La asignación solo era visible para el responsable'; END IF;
    RAISE SQLSTATE 'Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL; END;
  answer:=pg_temp.follow(e,0,'assign',accountant,'origin',NULL,'Revisar soporte');
  IF answer->>'ownerId' IS DISTINCT FROM accountant::text OR answer->>'status'<>'open' THEN RAISE EXCEPTION 'Asignación'; END IF;
  PERFORM pg_temp.follow(e,0,'take',NULL,'origin','LC_EXCEPTION_STALE');
  PERFORM pg_temp.follow(e,1,'take',NULL,'origin','LC_EXCEPTION_OWNER');
  PERFORM pg_temp.follow(e,1,'start',NULL,'origin','LC_EXCEPTION_OWNER');
  PERFORM set_config('request.jwt.claims',other,true);
  PERFORM pg_temp.follow(e,1,'ready',NULL,'origin','LC_EXCEPTION_ACTION');
  PERFORM pg_temp.follow(e,1,'start',NULL,'origin');
  PERFORM pg_temp.follow(e,2,'ready',NULL,'origin');
  PERFORM set_config('request.jwt.claims',own,true);
  IF public.lc_exception_list(co)#>>'{rows,0,status}' IS DISTINCT FROM 'ready'
    THEN RAISE EXCEPTION 'Listo no debe ocultar una incidencia'; END IF;
  PERFORM pg_temp.follow(e,3,'reopen',NULL,'origin');
  PERFORM pg_temp.follow(e,4,'unassign',NULL,'origin');
  PERFORM pg_temp.follow(e,5,'take',NULL,'origin');
  SELECT * INTO snap FROM public.lc_proposals WHERE id=ev;
  IF e IS DISTINCT FROM snap OR (SELECT count(*) FROM public.lc_changes WHERE company_id=co)<>changes
    OR EXISTS (SELECT FROM public.polizas WHERE company_id=co) THEN RAISE EXCEPTION 'El seguimiento cambió el ERP'; END IF;

  -- Cambio real en la bandeja. Las lecturas viejas no pueden pisar el trabajo nuevo.
  PERFORM public.lc_review(co,ev,'reject','Pendiente de soporte',NULL,'[]',NULL);
  PERFORM pg_temp.follow(e,6,'ready',NULL,'origin','LC_EXCEPTION_STALE');
  SELECT * INTO STRICT e FROM public.lc_proposals WHERE id=ev AND status='rejected';
  PERFORM pg_temp.follow(e,6,'assign',accountant,'rejected');
  UPDATE public.workspace_members SET status='REVOCADO' WHERE id=accountant::text;
  team:=public.lc_exception_list(co);
  IF team#>>'{rows,0,ownerId}' IS NOT NULL OR team#>>'{rows,0,status}' IS DISTINCT FROM 'open'
    OR jsonb_array_length(team->'members')<>1 OR public.lc_exception_history(co,ev)::text LIKE '%'||accountant||'%'
    THEN RAISE EXCEPTION 'Responsable revocado visible'; END IF;
  PERFORM pg_temp.follow(e,7,'take',NULL,'rejected');

  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,initial_balance)
    VALUES(asset,co,'105-01-001','Por facturar','ACTIVO','DEUDORA',3,true,'105.01',0),
      (income,co,'401-01-001','Ingreso','INGRESOS','ACREEDORA',3,true,'401.01',0);
  INSERT INTO public.business_segments(id,company_id,code,name,is_active) VALUES(seg,co,'M','Marítimo',true);
  INSERT INTO public.lc_mappings(company_id,key,account_id)
    VALUES(co,'role:accrual_income',asset),(co,'role:revenue',income);
  INSERT INTO public.lc_mappings(company_id,key,segment_id) VALUES(co,'mode:SEA',seg);
  raw:=raw||jsonb_build_object('state','active','originalAmount',100,'coveredAmount',0,'support',src,
    'allocations',jsonb_build_array(jsonb_build_object('shipmentId',shipment,'mode','SEA','reference','ABC','amount',100)));
  PERFORM public.lc_receive(token,base||jsonb_build_object('id',gen_random_uuid(),'version',2,'data',raw));
  SELECT * INTO STRICT next_event FROM public.lc_proposals WHERE company_id=co AND version=2 AND status='pending';
  PERFORM pg_temp.follow(e,8,'ready',NULL,'rejected','LC_EXCEPTION_STALE');
  team:=public.lc_exception_list(co);
  IF jsonb_array_length(team->'rows')<>1 OR team#>>'{rows,0,eventId}' IS DISTINCT FROM next_event.id::text
    OR team#>>'{rows,0,version}' IS DISTINCT FROM '0' OR team#>>'{rows,0,status}' IS DISTINCT FROM 'open'
    OR team#>>'{rows,0,ownerId}' IS NOT NULL OR team::text LIKE '%INTERNAL_QA%'
    THEN RAISE EXCEPTION 'La versión nueva heredó una decisión'; END IF;

  PERFORM pg_temp.follow(next_event,0,'take',NULL,'manual');
  PERFORM pg_temp.follow(next_event,1,'ready',NULL,'manual');
  PERFORM public.lc_review(co,next_event.id,'approve',NULL,'{"tipo":"DIARIO","fecha":"2026-01-20"}',
    jsonb_build_array(jsonb_build_object('accountId',asset,'cargo',100,'abono',0),
      jsonb_build_object('accountId',income,'cargo',0,'abono',100,'businessSegmentId',seg,'shipmentId',shipment)),NULL);
  SELECT * INTO STRICT next_event FROM public.lc_proposals WHERE company_id=co AND status='approved';
  PERFORM pg_temp.follow(next_event,2,'reopen',NULL,'manual','LC_EXCEPTION_STALE');
  answer:=public.lc_exception_history(co,next_event.id);
  IF jsonb_array_length(answer)<>10 OR answer#>>'{0,eventVersion}' IS DISTINCT FROM '2'
    OR answer#>>'{9,note}' IS DISTINCT FROM 'Revisar soporte' OR answer::text LIKE '%INTERNAL_QA%'
    OR public.lc_exception_list(co)->'rows'<>'[]' OR (SELECT count(*) FROM public.polizas WHERE company_id=co)<>1
    THEN RAISE EXCEPTION 'Historial o cierre automático incorrecto'; END IF;
  UPDATE public.lc_links SET active=false WHERE company_id=co;
  PERFORM pg_temp.deny_follow(format('SELECT public.lc_exception_history(%L,%L)',co,ev),'LC_NOT_CONNECTED');
END $test$;
ROLLBACK;
