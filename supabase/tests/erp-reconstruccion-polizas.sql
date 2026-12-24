-- El ajuste del periodo 13 se copia íntegro, con autorización expresa y la misma evidencia.
BEGIN;
DO $journal$
DECLARE
  co text:='laboratorio-ajustes'; prep uuid:=gen_random_uuid(); owner_id uuid:=gen_random_uuid();
  w jsonb; r uuid; a uuid; b uuid; scope jsonb; q jsonb; reply jsonb; draft jsonb;
  bad jsonb; proposal uuid:=gen_random_uuid(); digest text; current_source jsonb;
BEGIN
  INSERT INTO auth.users(id,email) SELECT id,id||'@example.test' FROM unnest(ARRAY[prep,owner_id]) id;
  INSERT INTO public.user_profiles(id,email,platform_role,status)
    SELECT id::text,id||'@example.test','NONE','ACTIVO' FROM unnest(ARRAY[prep,owner_id]) id
    ON CONFLICT(id) DO UPDATE SET platform_role='NONE',status='ACTIVO';
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Prueba',owner_id);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,owner_id,co,'Prueba anual','AAA010101AAA','601','64000');
  INSERT INTO public.workspace_members(id,workspace_id,user_id,email,role,invited_by,status,access_scope)
    VALUES('prep-aj',co,prep,prep||'@example.test','AUXILIAR',owner_id,'ACTIVO','ALL_COMPANIES');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated')::text,true);
  INSERT INTO public.fiscal_firms(workspace_id,owner_user_id,verification_ref) VALUES(co,owner_id,'Ensayo');
  PERFORM public.fiscal_manage_staff(co,'prep-aj',prep::text,true);
  INSERT INTO public.rebuild_access VALUES(co,2026,prep,'prepare'),(co,2026,owner_id,'review');
  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,currency)
    VALUES('aj-bank',co,'102-01-001','Banco','ACTIVO','DEUDORA',3,true,'102.01','MXN'),
      ('aj-dr',co,'601-01-001','Gastos','GASTOS','DEUDORA',3,true,'601.01','MXN'),
      ('aj-cr',co,'401-01-001','Ingresos','INGRESOS','ACREEDORA',3,true,'401.01','MXN');
  INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,origin,review_status)
    SELECT 'aj-'||i,co,'DIARIO',i,'2026-12-31',2026,CASE WHEN i=1 THEN 12 ELSE 13 END,'Prueba',
      'ADD_AUTO',CASE WHEN i=3 THEN 'BORRADOR' ELSE 'APROBADA' END FROM generate_series(1,4) i;
  INSERT INTO public.poliza_movements(id,poliza_id,account_id,account_code,account_name,cargo,abono)
    SELECT 'aj-'||i||x.id,'aj-'||i,x.id,x.code,x.name,
      CASE WHEN x.id<>'aj-cr' THEN i+0.25 ELSE 0 END,CASE WHEN x.id='aj-cr' THEN i+0.25 ELSE 0 END
    FROM generate_series(1,4) i CROSS JOIN public.accounts x WHERE x.id IN (CASE WHEN i=4 THEN 'aj-bank' ELSE 'aj-dr' END,'aj-cr');
  -- Las aprobaciones son anteriores a la incorporación de la empresa al piloto.
  INSERT INTO public.erp27_pilot VALUES(co);
  current_source:=public.rebuild_source(co,2026);
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',prep,'role','authenticated')::text,true);
  PERFORM public.fiscal_dossier(co,202612,jsonb_build_object('action','upload',
    'pdf',encode(convert_to(E'%PDF-1.4\nAjustes inventados\n%%EOF','UTF8'),'base64'),
    'data','{"kind":"support","rfc":"AAA010101AAA","name":"Ajustes.pdf","folio":"AJ-2026","reason":"Control de ajustes inventados",
      "replaces":"","reference":"","paidOn":"","update":0,"surcharge":0,"concepts":[]}'::jsonb));
  w:=public.rebuild_exercise(co,2026,'start',jsonb_build_object('request',gen_random_uuid()));
  a:=(w#>>'{books,snapshot,id}')::uuid; b:=(w#>>'{books,draft,id}')::uuid;
  r:=(w->>'run')::uuid; digest:=w#>>'{workspace,documents,0,digest}';
  scope:=jsonb_build_object('run',r,'revision',0);
  q:=public.exercise_journals(co,2026,'preview',scope);
  IF jsonb_array_length(q->'items') IS DISTINCT FROM 2 OR q#>>'{items,1,id}' IS DISTINCT FROM 'aj-2'
    OR q#>>'{items,1,date}' IS DISTINCT FROM '2026-12-31' OR q#>>'{items,1,period}' IS DISTINCT FROM '13'
    OR q#>>'{items,1,debit}' IS DISTINCT FROM '2.25' OR q#>>'{items,1,credit}' IS DISTINCT FROM '2.25'
    OR q#>>'{items,1,folio}' IS DISTINCT FROM '2' OR q->>'blocked' IS DISTINCT FROM 'false'
    THEN RAISE EXCEPTION 'Vista previa no verificable %',q; END IF;
  draft:=scope||jsonb_build_object('journals',jsonb_build_array('aj-1','aj-2'),'request',proposal,'evidence',digest);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated')::text,true);
  BEGIN
    PERFORM public.exercise_journals(co,2026,'confirm',draft);
    RAISE EXCEPTION 'El contador confirmó el lote';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',prep,'role','authenticated')::text,true);
  FOR bad IN SELECT unnest(ARRAY['{"journals":[]}'::jsonb,'{"journals":["aj-2","aj-2"]}',
    '{"journals":["aj-2","aj-4"]}','{"journals":["aj-1","aj-3"]}','{"journals":["otra"]}',
    '{"importe":"100"}','{"evidence":"inventada"}']) LOOP
    BEGIN
      PERFORM public.exercise_journals(co,2026,'confirm',draft||bad);
      RAISE EXCEPTION 'Se aceptó un lote inválido %',bad;
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  END LOOP;
  BEGIN
    PERFORM public.rebuild_exercise(co,2026,'propose',(draft-'journals')||'{"journal":"aj-3","accounts":{}}');
    RAISE EXCEPTION 'Una póliza sin aprobación pasó por la ruta individual';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  reply:=public.exercise_journals(co,2026,'confirm',draft);
  IF reply IS DISTINCT FROM public.exercise_journals(co,2026,'confirm',draft)
    OR reply->>'revision' IS DISTINCT FROM '2' OR reply->>'firstRevision' IS DISTINCT FROM '1'
    OR reply->'request' IS DISTINCT FROM draft->'request' THEN RAISE EXCEPTION 'El lote se duplicó'; END IF;
  BEGIN
    PERFORM public.exercise_journals(co,2026,'confirm',draft||'{"journals":["aj-2"]}');
    RAISE EXCEPTION 'Solicitud reutilizada para otra selección';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.exercise_journals(co,2026,'confirm',draft||jsonb_build_object('request',gen_random_uuid()));
    RAISE EXCEPTION 'Se aceptó una revisión obsoleta';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  w:=public.rebuild_exercise(co,2026,'workspace');
  IF jsonb_array_length(w#>'{workspace,links}')<>2 OR w#>>'{books,draft,journals}' IS DISTINCT FROM '2'
    OR public.exercise_journals(co,2026,'preview',scope||'{"revision":2}')->'items' IS DISTINCT FROM '[]'::jsonb
    THEN RAISE EXCEPTION 'Faltan vínculos o pólizas'; END IF;
  RESET ROLE;
  IF public.rebuild_source(co,2026) IS DISTINCT FROM current_source
    OR (SELECT count(*) FROM public.rebuild_lines WHERE book_id=b)<>4
    OR EXISTS(SELECT FROM public.rebuild_lines l JOIN public.rebuild_accounts x ON x.id=l.account_id
       LEFT JOIN public.rebuild_lines orig ON orig.book_id=a AND orig.source_id=l.source_id
       LEFT JOIN public.rebuild_accounts y ON y.id=orig.account_id WHERE l.book_id=b
         AND (x.is_bank OR l.debit IS DISTINCT FROM orig.debit OR l.credit IS DISTINCT FROM orig.credit
           OR l.original IS DISTINCT FROM orig.original OR x.source_id IS DISTINCT FROM y.source_id))
    THEN RAISE EXCEPTION 'Cambió el contenido de las partidas originales'; END IF;
END $journal$;
ROLLBACK;
