-- Retiro reversible en bloque en la réplica. No reescribir los cuerpos
-- antiguos ni exponer las operaciones retiradas desde otro esquema de API.
DO $$
DECLARE
  names text[] := ARRAY[
    'accept_organization_invitation',
    'admin_delete_company_cascade',
    'admin_delete_workspace_data',
    'assert_period_unlocked',
    'close_year_poliza_atomic',
    'create_organization_for_company',
    'create_poliza_atomic',
    'import_sat_69b_batch',
    'is_org_member',
    'rls_auto_enable',
    'role_rank',
    'update_poliza_atomic',
    'upsert_demo_fiel_credentials',
    'user_can_write_company',
    'user_has_company_access'
  ];
  old_signatures text[] := ARRAY[
    'accept_organization_invitation(text)',
    'admin_delete_company_cascade(text)',
    'admin_delete_workspace_data(text)',
    'assert_period_unlocked(text, integer, integer)',
    'close_year_poliza_atomic(text, integer, jsonb, jsonb, boolean, jsonb, jsonb)',
    'create_organization_for_company(text, text, text, text, text)',
    'create_poliza_atomic(jsonb, jsonb, text)',
    'import_sat_69b_batch(jsonb)',
    'is_org_member(text, text)',
    'role_rank(text)',
    'update_poliza_atomic(text, jsonb, jsonb)',
    'upsert_demo_fiel_credentials(text, text, text, text, text, text, text, text)',
    'user_can_write_company(text, boolean)',
    'user_has_company_access(text, text)'
  ];
  signature text;
  item text;
  oid_list oid[];
BEGIN
  PERFORM set_config('search_path','public',true);
  SELECT (SELECT md5(string_agg(jsonb_build_array(proname,oidvectortypes(proargtypes),replace(pg_get_functiondef(oid),chr(13),''),
        pg_get_userbyid(proowner),has_function_privilege('anon',oid,'EXECUTE'),
        has_function_privilege('authenticated',oid,'EXECUTE'),has_function_privilege('service_role',oid,'EXECUTE'))::text,E'\n'
        ORDER BY proname COLLATE "C",oidvectortypes(proargtypes) COLLATE "C"))
  FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname=ANY(names)) INTO signature;
  IF signature='4fda4688ab88d9a70cfafdb99a7af802' THEN RETURN; END IF;
  IF signature IS DISTINCT FROM '33743e20c7571cbde6bf824130425c01' THEN
    RAISE EXCEPTION 'Firma, propietario, cuerpo o acceso a funciones sin revisar';
  END IF;
  IF NOT EXISTS (SELECT FROM pg_event_trigger WHERE evtname='ensure_rls'
    AND evtfoid='public.rls_auto_enable()'::regprocedure AND evtenabled IN ('O','A')) THEN
    RAISE EXCEPTION 'Revisar el disparador de plataforma ensure_rls';
  END IF;
  SELECT array_agg(('public.'||s)::regprocedure::oid) INTO oid_list FROM unnest(old_signatures) s;
  IF cardinality(oid_list)<>14 OR EXISTS (
    SELECT FROM pg_depend WHERE refclassid='pg_proc'::regclass AND refobjid=ANY(oid_list)
  ) OR EXISTS (
    SELECT FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.oid<>ALL(oid_list)
      AND p.prosrc ~* ('\m('||array_to_string(array_remove(names,'rls_auto_enable'),'|')||')\s*\(')
  ) THEN
    RAISE EXCEPTION 'Quedan referencias a las funciones anteriores';
  END IF;
  CREATE SCHEMA erp_legacy;
  REVOKE ALL ON SCHEMA erp_legacy FROM PUBLIC,anon,authenticated,service_role,authenticator;
  FOREACH item IN ARRAY old_signatures LOOP
    -- La lista es una constante local de firmas completas, incluida solo la variante USD de siete argumentos.
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC,anon,authenticated,service_role,authenticator',item);
    EXECUTE format('ALTER FUNCTION public.%s SET SCHEMA erp_legacy',item);
  END LOOP;
  IF EXISTS (SELECT FROM unnest(ARRAY['anon','authenticated','service_role','authenticator']) r
      WHERE has_schema_privilege(r,'erp_legacy','USAGE,CREATE') OR EXISTS (
        SELECT FROM unnest(oid_list) f WHERE has_function_privilege(r,f,'EXECUTE')))
      OR (SELECT count(*) FROM pg_proc WHERE pronamespace='erp_legacy'::regnamespace AND oid=ANY(oid_list))<>14
      OR to_regprocedure('public.close_year_poliza_atomic(text,integer,jsonb,jsonb,boolean)') IS NULL THEN
    RAISE EXCEPTION 'Retiro incompleto o privilegios heredados inesperados';
  END IF;
END $$;
NOTIFY pgrst,'reload schema';
