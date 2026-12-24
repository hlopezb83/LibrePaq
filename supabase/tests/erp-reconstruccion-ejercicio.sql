-- Dos libros, mismo código bancario, 783 pólizas inventadas y soportes locales sin envíos.
BEGIN;

-- El personal acreditado carga cada original por la misma ruta que usa el expediente.
CREATE FUNCTION pg_temp.qa_document(company text, period integer, tag text, prior text DEFAULT '',
  kind text DEFAULT 'support', rfc text DEFAULT 'AAA010101AAA') RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  pdf bytea:=convert_to(E'%PDF-1.4\nLaboratorio '||tag||E'\n%%EOF','UTF8');
  response jsonb;
BEGIN
  response:=public.fiscal_dossier(company,period,jsonb_build_object('action','upload','pdf',encode(pdf,'base64'),
    'data',jsonb_build_object('kind',kind,'rfc',rfc,'name',tag||'.pdf','folio','QA-1','reason','Prueba de soporte',
      'replaces',prior,'filedOn','2024-03-15','reference','','paidOn','','update',0,'surcharge',0,'concepts','[]'::jsonb)));
  RETURN jsonb_build_object('id',response->'id','digest','sha256:'||encode(sha256(pdf),'hex'));
END $$;

DO $qa$
DECLARE
  co text:='ensayo-versiones'; owner_id uuid:=gen_random_uuid(); prep uuid:=gen_random_uuid();
  org uuid:=gen_random_uuid(); secret text:=repeat('e',64); catalog jsonb;
  data jsonb; view_data jsonb; doc jsonb; start_data jsonb:=jsonb_build_object('request',gen_random_uuid());
  support jsonb; december jsonb; replacement jsonb; workspace jsonb;
  evidence text; invalid text; rejected text[];
  old_id uuid; new_id uuid; usd_id uuid; old_book uuid; new_book uuid; i integer; tab text; who text;
BEGIN
  FOREACH tab IN ARRAY ARRAY['access','runs','books','accounts','journals','lines','events'] LOOP
    FOREACH who IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
      IF has_table_privilege(who,'public.rebuild_'||tab,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        OR has_any_column_privilege(who,'public.rebuild_'||tab,'SELECT,INSERT,UPDATE,REFERENCES')
        OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid=('public.rebuild_'||tab)::regclass)
      THEN RAISE EXCEPTION 'Tabla accesible % %',tab,who; END IF;
    END LOOP;
  END LOOP;
  IF EXISTS(SELECT FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname LIKE 'rebuild_%'
     AND (has_function_privilege('authenticated',p.oid,'EXECUTE')<>(p.proname='rebuild_exercise')
       OR has_function_privilege('anon',p.oid,'EXECUTE') OR has_function_privilege('service_role',p.oid,'EXECUTE')))
  THEN RAISE EXCEPTION 'Funciones expuestas'; END IF;

  INSERT INTO auth.users(id,email) VALUES(owner_id,owner_id||'@example.test'),(prep,prep||'@example.test');
  INSERT INTO public.user_profiles(id,email,platform_role,status)
    VALUES(owner_id,owner_id||'@example.test','NONE','ACTIVO'),(prep,prep||'@example.test','NONE','ACTIVO')
    ON CONFLICT(id) DO UPDATE SET platform_role='NONE',status='ACTIVO';
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Laboratorio',owner_id);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,owner_id,co,'Prueba','AAA010101AAA','601','64000'),
          ('otra',owner_id,co,'Otro cliente','BBB010101BBB','601','64000');
  INSERT INTO public.workspace_members(id,workspace_id,user_id,email,role,invited_by,status,access_scope)
    VALUES('prep-rebuild',co,prep,prep||'@example.test','AUXILIAR',owner_id,'ACTIVO','ALL_COMPANIES');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated')::text,true);
  PERFORM public.lc_set_enabled(co,true);
  INSERT INTO public.fiscal_firms(workspace_id,owner_user_id,verification_ref) VALUES(co,owner_id,'ensayo');
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash,source_paused)
    VALUES(co,org,'AAA010101AAA','2026-01-01',secret,true);
  INSERT INTO public.erp27_pilot VALUES(co);
  SELECT jsonb_agg(jsonb_build_object('bankId',gen_random_uuid(),'currency',CASE WHEN n IN (2,4) THEN 'USD' ELSE 'MXN' END,
    'bank',CASE WHEN n IN (3,4) THEN 'BASE' ELSE 'BBVA' END,'last4','100'||n) ORDER BY n) INTO catalog FROM generate_series(1,5) n;
  PERFORM public.erp27_publish_banks(secret,org,catalog);
  PERFORM public.fiscal_manage_staff(co,'prep-rebuild',prep::text,true);

  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,currency,parent_code)
    VALUES('parent-qa',co,'102-01-000','Bancos','ACTIVO','DEUDORA',2,false,'102.01','MXN',NULL),
          ('old-1',co,'102-01-001','Genérica','ACTIVO','DEUDORA',3,true,'102.01','MXN','102-01-000'),
          ('old-2',co,'102-01-002','Plantilla','ACTIVO','DEUDORA',3,true,'102.01','MXN','102-01-000'),
          ('income-qa',co,'401-01-001','Ingreso','INGRESOS','ACREEDORA',3,true,'401.01','MXN',NULL);
  INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,origin,review_status)
    SELECT 'j'||n,co,'INGRESO',n,CASE WHEN n=783 THEN date '2026-12-31' ELSE make_date(2026,1+((n-1)%12),8) END,
      2026,CASE WHEN n=783 THEN 13 ELSE 1+((n-1)%12) END,'Prueba','ADD_AUTO','APROBADA'
    FROM generate_series(1,783) n;
  INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto)
    VALUES('j-next',co,'INGRESO',1,'2027-01-05',2027,1,'Otro año');
  INSERT INTO public.poliza_movements(id,poliza_id,account_id,account_code,account_name,cargo,abono)
    SELECT j.id||a.id,j.id,a.id,a.code,a.name,CASE WHEN a.id='old-1' THEN j.folio ELSE 0 END,
      CASE WHEN a.id='income-qa' THEN j.folio ELSE 0 END
    FROM public.polizas j JOIN public.accounts a ON a.company_id=j.company_id
    WHERE j.company_id=co AND a.id IN ('old-1','income-qa');
  SET LOCAL ROLE authenticated;
  support:=pg_temp.qa_document(co,202601,'Soporte');
  evidence:=support->>'digest';
  december:=pg_temp.qa_document(co,202512,'Cierre');
  rejected:=ARRAY['sha256:'||repeat('c',64),'sha256:malformado',
    pg_temp.qa_document('otra',202601,'Ajeno','','support','BBB010101BBB')->>'digest',
    pg_temp.qa_document(co,202511,'Anterior')->>'digest',
    pg_temp.qa_document(co,202701,'Posterior')->>'digest',
    pg_temp.qa_document(co,202601,'Acuse','','ack')->>'digest'];
  BEGIN
    PERFORM public.rebuild_exercise(co,2026,'workspace');
    RAISE EXCEPTION 'El expediente otorgó acceso automático al espacio de reconstrucción';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.rebuild_exercise(co,2026,'start',start_data);
    RAISE EXCEPTION 'El piloto del puente concedió reconstrucción automáticamente';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
  INSERT INTO public.rebuild_access VALUES(co,2026,owner_id,'review'),(co,2026,prep,'read');
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.rebuild_exercise(co,2026,'start',start_data);
    RAISE EXCEPTION 'El revisor pudo preparar';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',prep,'role','authenticated')::text,true);
  view_data:=public.rebuild_exercise(co,2026,'workspace');
  workspace:=view_data->'workspace';
  IF view_data ? 'run' OR workspace->>'company' IS DISTINCT FROM co OR workspace->>'year' IS DISTINCT FROM '2026'
      OR workspace->>'permission' IS DISTINCT FROM 'read' OR workspace->'blocked' IS DISTINCT FROM 'false'::jsonb
      OR workspace->'links' IS DISTINCT FROM '[]'::jsonb OR workspace->'statements' IS DISTINCT FROM '[]'::jsonb
      OR workspace->'banks' IS DISTINCT FROM '[]'::jsonb
      OR jsonb_array_length(workspace->'documents') IS DISTINCT FROM 2
      OR (workspace->'documents' @> jsonb_build_array(support,december)) IS NOT TRUE
      OR EXISTS(SELECT FROM jsonb_array_elements(workspace->'documents') d
        WHERE d ?| ARRAY['pdf','author','rfc','reason','reference','folio','payload'])
    THEN RAISE EXCEPTION 'Espacio inicial incompleto, con datos sensibles o con documentos fuera de alcance'; END IF;
  BEGIN
    PERFORM public.rebuild_exercise(co,2026,'start',start_data);
    RAISE EXCEPTION 'La lectura permitió iniciar la reconstrucción';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
  IF EXISTS(SELECT FROM public.rebuild_runs WHERE company_id=co)
    THEN RAISE EXCEPTION 'Consultar el espacio creó una versión'; END IF;
  UPDATE public.rebuild_access SET permission='prepare' WHERE company_id=co AND actor=prep;
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.rebuild_exercise(co,2027,'start',start_data);
    RAISE EXCEPTION 'Autorización de otro año';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.rebuild_exercise('otra',2026,'read');
    RAISE EXCEPTION 'Acceso a otra empresa';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  view_data:=public.rebuild_exercise(co,2026,'start',start_data);
  IF view_data IS DISTINCT FROM public.rebuild_exercise(co,2026,'start',start_data)
     OR view_data#>>'{books,snapshot,journals}' IS DISTINCT FROM '783'
     OR view_data#>>'{books,draft,journals}' IS DISTINCT FROM '0'
     OR jsonb_array_length(view_data#>'{books,draft,accounts}')<>2
     OR view_data->>'sourceChanged' IS DISTINCT FROM 'false'
    THEN RAISE EXCEPTION 'Corte irreproducible'; END IF;
  old_book:=(view_data#>>'{books,snapshot,id}')::uuid;
  new_book:=(view_data#>>'{books,draft,id}')::uuid;
  SELECT (x->>'id')::uuid INTO STRICT old_id FROM jsonb_array_elements(view_data#>'{books,snapshot,accounts}') x
    WHERE x->>'code'='102-01-001';
  IF NOT EXISTS(SELECT FROM jsonb_array_elements(view_data#>'{books,snapshot,accounts}') x,
      jsonb_array_elements(x->'months') m WHERE x->>'id'=old_id::text AND m->>'period'='13'
        AND (m->>'debit')::numeric=783 AND m->>'lines'='1')
    THEN RAISE EXCEPTION 'Ajuste del periodo 13 omitido o duplicado'; END IF;
  BEGIN
    PERFORM public.rebuild_exercise(co,2026,'bank','{}');
    RAISE EXCEPTION 'El preparador pudo acreditar';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated')::text,true);
  FOR i IN 1..5 LOOP
    data:=jsonb_build_object('request',gen_random_uuid(),'run',view_data->'run','revision',view_data->'revision',
      'code','102-01-00'||i,'bankId',catalog->(i-1)->>'bankId','validFrom','2026-01-01','evidence',evidence);
    IF i=1 THEN
      FOREACH invalid IN ARRAY rejected LOOP
        BEGIN
          PERFORM public.rebuild_exercise(co,2026,'bank',data||jsonb_build_object('evidence',invalid));
          RAISE EXCEPTION 'Se acreditó una cuenta con un documento inválido' USING ERRCODE='P0090';
        EXCEPTION WHEN raise_exception THEN NULL; END;
      END LOOP;
      -- Diciembre del año anterior sí puede acreditar el saldo de arranque.
      BEGIN
        PERFORM public.rebuild_exercise(co,2026,'bank',data||jsonb_build_object('evidence',december->>'digest'));
        RAISE SQLSTATE 'P0091';
      EXCEPTION WHEN SQLSTATE 'P0091' THEN NULL; END;
    END IF;
    view_data:=public.rebuild_exercise(co,2026,'bank',data);
    IF view_data->>'revision' IS DISTINCT FROM i::text OR view_data#>>'{workspace,permission}' IS DISTINCT FROM 'review'
        OR jsonb_array_length(view_data#>'{workspace,banks}') IS DISTINCT FROM 5
      THEN RAISE EXCEPTION 'Revisión o padrón incorrecto'; END IF;
  END LOOP;
  IF jsonb_array_length(view_data#>'{books,draft,accounts}')<>7 THEN RAISE EXCEPTION 'Catálogo mezclado'; END IF;
  SELECT (x->>'id')::uuid INTO STRICT new_id FROM jsonb_array_elements(view_data#>'{books,draft,accounts}') x
    WHERE x->>'code'='102-01-001' AND x->'opening'='null' AND x->'months'='[]';
  IF old_id=new_id OR old_book=new_book THEN RAISE EXCEPTION 'Reutilizó la identidad original'; END IF;
  SELECT (x->>'id')::uuid INTO STRICT usd_id FROM jsonb_array_elements(view_data#>'{books,draft,accounts}') x
    WHERE x->>'code'='102-01-002' AND x->>'currency'='USD';
  BEGIN
    PERFORM public.rebuild_exercise(co,2026,'bank',(data-'evidence')||jsonb_build_object('revision',5,'request',gen_random_uuid()));
    RAISE EXCEPTION 'Sin referencia documental';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'Se requiere una referencia%' THEN RAISE; END IF; END;
  BEGIN
    PERFORM public.rebuild_exercise(co,2026,'bank',data||jsonb_build_object('request',gen_random_uuid()));
    RAISE EXCEPTION 'Revisión obsoleta';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  BEGIN
    PERFORM public.rebuild_exercise(co,2026,'bank',data||jsonb_build_object('revision',5,'request',gen_random_uuid(),'bankId',gen_random_uuid()));
    RAISE EXCEPTION 'Se aceptó banco sin origen';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'Banco sin origen%' THEN RAISE; END IF; END;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',prep,'role','authenticated')::text,true);
  doc:=jsonb_build_object('request',gen_random_uuid(),'run',view_data->'run','revision',5,'journal','j1',
     'accounts',jsonb_build_object('j1old-1',old_id),'evidence',evidence);
  BEGIN
    PERFORM public.rebuild_exercise(co,2026,'propose',doc);
    RAISE EXCEPTION 'Vínculo al 001 histórico aceptado';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'Cuenta ajena%' THEN RAISE; END IF; END;
  BEGIN
    PERFORM public.rebuild_exercise(co,2026,'propose',doc||jsonb_build_object('accounts',jsonb_build_object('j1old-1',usd_id)));
    RAISE EXCEPTION 'Se inventó nominal en dólares';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'Cuenta ajena%' THEN RAISE; END IF; END;
  doc:=doc||jsonb_build_object('accounts',jsonb_build_object('j1old-1',new_id));
  BEGIN
    PERFORM public.rebuild_exercise(co,2026,'propose',doc||jsonb_build_object('evidence',december->>'digest'));
    RAISE EXCEPTION 'Documento del año anterior para una reclasificación ordinaria' USING ERRCODE='P0090';
  EXCEPTION WHEN raise_exception THEN NULL; END;
  BEGIN
    PERFORM public.rebuild_exercise(co,2026,'propose',doc||'{"journal":"j-next"}');
    RAISE EXCEPTION 'Una póliza de 2027 entró en 2026';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'La póliza no pertenece%' THEN RAISE; END IF; END;
  view_data:=public.rebuild_exercise(co,2026,'propose',doc);
  IF view_data IS DISTINCT FROM public.rebuild_exercise(co,2026,'propose',doc)
    OR view_data#>>'{books,draft,journals}' IS DISTINCT FROM '1'
    OR view_data#>>'{books,snapshot,journals}' IS DISTINCT FROM '783'
    OR view_data->>'receiptRevision' IS DISTINCT FROM '6'
    OR view_data->>'sourceChanged' IS DISTINCT FROM 'false'
    THEN RAISE EXCEPTION 'No se conservó el asiento propuesto'; END IF;
  workspace:=view_data->'workspace';
  IF workspace->>'permission' IS DISTINCT FROM 'prepare' OR workspace->>'blocked' IS DISTINCT FROM 'false'
     OR workspace->'banks' IS DISTINCT FROM '[]'::jsonb
     OR jsonb_array_length(workspace->'links') IS DISTINCT FROM 6
     OR NOT EXISTS(SELECT FROM jsonb_array_elements(workspace->'links') x WHERE x->>'operation'='propose'
        AND x->'request'=doc->'request' AND x->>'revision'='6')
     OR EXISTS(SELECT FROM jsonb_array_elements(workspace->'links') x
        WHERE x->'documentId' IS DISTINCT FROM support->'id' OR x->>'valid' IS DISTINCT FROM 'true')
    THEN RAISE EXCEPTION 'Se perdió la relación entre el soporte y la revisión documentada'; END IF;
  BEGIN
    PERFORM public.rebuild_exercise(co,2026,'propose',doc||'{"journal":"j2"}');
    RAISE EXCEPTION 'Solicitud reutilizada con otra póliza';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'El identificador%' THEN RAISE; END IF; END;
  RESET ROLE;
  IF (SELECT count(*) FROM public.rebuild_events WHERE run_id=(view_data->>'run')::uuid)<>7
    OR (SELECT count(*) FROM public.polizas WHERE company_id=co AND ejercicio=2026)<>783
    OR (SELECT count(*) FROM public.polizas WHERE company_id=co AND ejercicio=2027)<>1
    OR (SELECT count(*) FROM public.accounts WHERE company_id=co)<>4
    OR (SELECT sum(debit) FROM public.rebuild_lines WHERE account_id=old_id) IS DISTINCT FROM 306936::numeric
    OR (SELECT sum(debit) FROM public.rebuild_lines WHERE account_id=new_id) IS DISTINCT FROM 1::numeric
    OR (SELECT sum(credit) FROM public.rebuild_lines WHERE book_id=new_book) IS DISTINCT FROM 1::numeric
    OR EXISTS(SELECT FROM public.bank_statement_lines WHERE company_id=co)
    THEN RAISE EXCEPTION 'Contaminación de versiones o efecto fuera del ensayo'; END IF;
  BEGIN
    UPDATE public.rebuild_lines SET account_id=old_id WHERE book_id=new_book AND account_id=new_id;
    RAISE EXCEPTION 'La base permitió mezclar libros';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  -- El laboratorio altera sólo bytes sintéticos y revierte el cambio. La huella guardada no basta.
  BEGIN
    UPDATE public.fiscal_evidence SET pdf=convert_to(E'%PDF-1.4\nAlterado\n%%EOF','UTF8')
      WHERE id=(support->>'id')::uuid;
    SET LOCAL ROLE authenticated;
    workspace:=public.rebuild_exercise(co,2026,'workspace')->'workspace';
    IF workspace->>'blocked' IS DISTINCT FROM 'true' OR workspace->'documents' @> jsonb_build_array(support)
      OR EXISTS(SELECT FROM jsonb_array_elements(workspace->'links') x WHERE x->>'valid' IS DISTINCT FROM 'false')
      THEN RAISE EXCEPTION 'Se confió en la huella declarada sin verificar el original'; END IF;
    RAISE SQLSTATE 'P0091';
  EXCEPTION WHEN SQLSTATE 'P0091' THEN NULL; END;
  -- Una operación heredada sólo guardaba la huella. Coincidir con un PDF actual no la acredita retroactivamente.
  BEGIN
    DELETE FROM public.rebuild_supports WHERE run_id=(view_data->>'run')::uuid AND revision=1;
    SET LOCAL ROLE authenticated;
    workspace:=public.rebuild_exercise(co,2026,'workspace')->'workspace';
    IF workspace->>'blocked' IS DISTINCT FROM 'true' OR NOT EXISTS(
      SELECT FROM jsonb_array_elements(workspace->'links') x WHERE x->>'revision'='1'
        AND x->'documentId'='null'::jsonb AND x->>'valid'='false')
      THEN RAISE EXCEPTION 'Una huella heredada se vinculó a un PDF sin revisión'; END IF;
    RAISE SQLSTATE 'P0091';
  EXCEPTION WHEN SQLSTATE 'P0091' THEN NULL; END;
  -- Revertir el cambio de catálogo para probar la invalidación documental por separado.
  BEGIN
    UPDATE public.accounts SET name='Nombre posterior' WHERE id='old-2';
    SET LOCAL ROLE authenticated;
    IF public.rebuild_exercise(co,2026,'read')->>'sourceChanged' IS DISTINCT FROM 'true'
      THEN RAISE EXCEPTION 'Cambio posterior indetectado'; END IF;
    PERFORM public.rebuild_exercise(co,2026,'propose',doc||jsonb_build_object('request',gen_random_uuid(),'revision',6));
    RAISE EXCEPTION 'Admitió un cambio con origen modificado';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  SET LOCAL ROLE authenticated;
  IF public.rebuild_exercise(co,2026,'workspace')->>'sourceChanged' IS DISTINCT FROM 'false'
    THEN RAISE EXCEPTION 'El origen no se restableció'; END IF;
  replacement:=pg_temp.qa_document(co,202601,'Sustituto',support->>'id');
  workspace:=public.rebuild_exercise(co,2026,'workspace')->'workspace';
  IF workspace->>'blocked' IS DISTINCT FROM 'true'
     OR (workspace->'documents' @> jsonb_build_array(replacement)) IS NOT TRUE
     OR workspace->'documents' @> jsonb_build_array(support)
     OR jsonb_array_length(workspace->'links') IS DISTINCT FROM 6
     OR EXISTS(SELECT FROM jsonb_array_elements(workspace->'links') x
       WHERE x->>'valid' IS DISTINCT FROM 'false' OR x->'documentId' IS DISTINCT FROM support->'id')
    THEN RAISE EXCEPTION 'Un reemplazo revalidó el soporte anterior o eliminó el rastro'; END IF;
  BEGIN
    PERFORM public.rebuild_exercise(co,2026,'propose',jsonb_build_object('run',view_data->'run','revision',6,
      'request',gen_random_uuid(),'journal','j2','accounts',jsonb_build_object('j2old-1',new_id),
      'evidence',replacement->>'digest'));
    RAISE EXCEPTION 'Se pudo modificar el ejercicio con soportes sustituidos';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  RESET ROLE;
  UPDATE public.fiscal_company_grants SET revoked_at=clock_timestamp() WHERE company_id=co AND user_id=prep::text;
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.rebuild_exercise(co,2026,'workspace');
    RAISE EXCEPTION 'Metadatos del expediente visibles tras revocación';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.fiscal_dossier(co,202601,jsonb_build_object('action','download','id',replacement->'id'));
    RAISE EXCEPTION 'Descarga permitida tras revocación';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.rebuild_exercise(co,2026,'read');
    RAISE EXCEPTION 'Acceso tras revocación';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
END $qa$;
ROLLBACK;
