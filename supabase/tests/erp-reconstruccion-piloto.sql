-- El mismo titular administra dos empresas. El piloto sólo corresponde a una.
-- La consulta de permisos no debe fabricar un libro, habilitar el padrón o mover el puente.
BEGIN;
DO $guard$
DECLARE
  actor uuid:=gen_random_uuid(); co text:='lab-piloto'; sibling text:='lab-normal';
  rec record; answer jsonb; checks int:=0;
BEGIN
  IF EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','service_role','authenticator']) role_name
    WHERE has_function_privilege(role_name,'public.rebuild_pilot_lock(text)','EXECUTE')
       OR has_table_privilege(role_name,'public.rebuild_access','SELECT,INSERT,UPDATE,DELETE')
       OR has_table_privilege(role_name,'public.erp27_pilot','SELECT,INSERT,UPDATE,DELETE')) THEN
    RAISE EXCEPTION 'Habilitación expuesta al cliente'; END IF;
  IF EXISTS(SELECT FROM pg_proc p WHERE p.pronamespace='public'::regnamespace
    AND p.proname ~ '^(rebuild_|exercise_|rectify_exercise|unapply_exercise|bank_registry)'
    AND has_function_privilege('authenticated',p.oid,'EXECUTE')
    AND p.proname<>'exercise_protected' AND position('public.rebuild_pilot_lock(p_company)' IN p.prosrc)=0)
    THEN RAISE EXCEPTION 'RPC pública sin revisión del piloto'; END IF;

  INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test');
  INSERT INTO public.user_profiles(id,email,platform_role,status) VALUES(actor,actor||'@example.test','NONE','ACTIVO')
    ON CONFLICT(id) DO UPDATE SET platform_role='NONE',status='ACTIVO';
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Ensayo',actor);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,actor,co,'Ensayo','AAA010101AAA','601','64000'),
          (sibling,actor,co,'Ensayo normal','BBB010101BBB','601','64000');
  INSERT INTO public.fiscal_firms(workspace_id,owner_user_id,verification_ref) VALUES(co,actor,'Prueba de suspensión');
  INSERT INTO public.erp27_pilot VALUES(co);
  -- Simular permisos que persisten después de desactivar el piloto de la segunda empresa.
  INSERT INTO public.rebuild_access VALUES(co,2026,actor,'review'),(sibling,2026,actor,'review');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  SET LOCAL ROLE authenticated;
  answer:=public.rebuild_exercise(co,2026,'access');
  IF answer->>'permission' IS DISTINCT FROM 'review' OR answer->>'company' IS DISTINCT FROM co
     OR public.bank_registry(co)->>'canManage' IS DISTINCT FROM 'true'
     OR public.erp27_access(co)->>'bank' IS DISTINCT FROM 'true'
     OR public.erp27_access(sibling)->>'bank' IS DISTINCT FROM 'false'
     OR public.bank_registry(sibling)->>'canManage' IS DISTINCT FROM 'false'
     OR public.exercise_ledger(sibling,2026) IS NOT NULL
     OR NOT public.exercise_document_open(sibling,2026) OR public.exercise_protected(sibling,2026)
     OR public.exercise_next_access(sibling,2027,'status','{}') IS NOT NULL THEN
    RAISE EXCEPTION 'Se confundió el alcance entre clientes del mismo despacho'; END IF;

  FOR rec IN SELECT * FROM (VALUES
    ('rebuild_exercise','access'),('rebuild_exercise','workspace'),('rebuild_exercise','start'),
    ('rectify_exercise','list'),('unapply_exercise','list'),('exercise_version','preview'),
    ('exercise_journals','list'),('exercise_posting','list'),('exercise_next','list'),
    ('exercise_next_access','list'),('exercise_next_access','set'),('exercise_fees','list'),
    ('exercise_fee_vat','list'),('exercise_fee_issuers','list'),('exercise_mixed_services','list')
  ) t(fn,action) LOOP
    BEGIN
      EXECUTE format('SELECT public.%I($1,2026,$2,''{}'')',rec.fn) USING sibling,rec.action;
      RAISE EXCEPTION 'Operación fuera de piloto % %',rec.fn,rec.action;
    EXCEPTION WHEN insufficient_privilege THEN checks:=checks+1; END;
  END LOOP;
  BEGIN
    PERFORM public.exercise_documents(sibling,2026,'{}');
    RAISE EXCEPTION 'Se consultaron documentos de otra empresa';
  EXCEPTION WHEN insufficient_privilege THEN checks:=checks+1; END;
  BEGIN
    PERFORM public.exercise_ledger(sibling,2026,1);
    RAISE EXCEPTION 'Se devolvió una versión obsoleta';
  EXCEPTION WHEN insufficient_privilege THEN checks:=checks+1; END;
  IF checks<>17 THEN RAISE EXCEPTION 'Faltan controles'; END IF;
  RESET ROLE;
  DELETE FROM public.erp27_pilot WHERE company_id=co;
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.rebuild_exercise(co,2026,'access');
    RAISE EXCEPTION 'Se mantuvo el permiso después de suspender';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
  IF EXISTS(SELECT FROM public.rebuild_runs WHERE company_id IN (co,sibling))
    OR EXISTS(SELECT FROM public.bank_registry_settings WHERE company_id IN (co,sibling))
    OR EXISTS(SELECT FROM public.lc_links WHERE company_id IN (co,sibling))
    OR EXISTS(SELECT FROM public.lc_proposals WHERE company_id IN (co,sibling))
    OR EXISTS(SELECT FROM public.erp27_bank_evidence WHERE company_id IN (co,sibling))
    OR EXISTS(SELECT FROM public.polizas WHERE company_id IN (co,sibling))
    OR (SELECT count(*) FROM public.rebuild_access WHERE company_id IN (co,sibling))<>2
    THEN RAISE EXCEPTION 'Consultar o suspender el piloto tuvo efectos no autorizados'; END IF;
END $guard$;
ROLLBACK;
