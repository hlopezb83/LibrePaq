-- Ensayo sin tráfico. 39 apartó las 14 firmas en la réplica. Mantener aquí los
-- consumidores observados y sus dependencias. No instalar RPC antiguas en bases nuevas.
DO $compat$
DECLARE
  legacy oid := to_regnamespace('erp_legacy');
  spec record;
  fn oid;
  ddl text;
  names text[] := ARRAY['admin_delete_company_cascade','admin_delete_workspace_data',
    'assert_period_unlocked','create_poliza_atomic','create_organization_for_company'];
BEGIN
  PERFORM set_config('search_path','public',true);
  IF EXISTS (SELECT FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname=ANY(names)) THEN
    RAISE EXCEPTION 'Hay RPC de compatibilidad sin revisar';
  END IF;
  IF legacy IS NULL THEN
    IF to_regprocedure('public.rls_auto_enable()') IS NOT NULL THEN
      RAISE EXCEPTION 'Falta el archivo de funciones de la réplica';
    END IF;
    RETURN;
  END IF;
  IF (SELECT count(*) FROM pg_proc WHERE pronamespace=legacy)<>14 OR EXISTS (
    SELECT FROM unnest(ARRAY['anon','authenticated','service_role','authenticator']) r
    WHERE has_schema_privilege(r,legacy,'USAGE,CREATE')
  ) THEN RAISE EXCEPTION 'Archivo de funciones inesperado'; END IF;
  FOR spec IN SELECT * FROM (VALUES
    ('admin_delete_company_cascade(text)', '13b0f74da42ff3176ffcf835bfdf9351', false),
    ('admin_delete_workspace_data(text)', '5cdb9f1928af9b079d465f9e9d6e7cc2', false),
    ('assert_period_unlocked(text,integer,integer)', 'fcb7ecbd3b7645461b20c3b99db7200b', true),
    ('create_poliza_atomic(jsonb,jsonb,text)', '6b426da6617d4d8dce2d719737519eac', true),
    ('create_organization_for_company(text,text,text,text,text)', '9196738d4e08218e05babe233a1b980c', true)
  ) AS reviewed(signature,expected,app_user) LOOP
    fn:=to_regprocedure('erp_legacy.'||spec.signature);
    IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid=fn AND p.proowner='postgres'::regrole
        AND p.proacl=ARRAY['postgres=X/postgres'::aclitem]) THEN
      RAISE EXCEPTION 'Propietario o permisos de archivo inesperados para %',spec.signature;
    END IF;
    EXECUTE format('ALTER FUNCTION erp_legacy.%s SET SCHEMA public',spec.signature);
    ddl:=replace(pg_get_functiondef(fn),chr(13),'');
    IF md5(ddl) IS DISTINCT FROM spec.expected THEN
      RAISE EXCEPTION 'Definición de compatibilidad sin revisar para %',spec.signature;
    END IF;
    -- Esta ruta SECURITY DEFINER solo comprobaba la identidad, incluso si estaba suspendida.
    IF spec.signature='create_organization_for_company(text,text,text,text,text)' THEN
      IF strpos(ddl,'IF v_uid IS NULL THEN')=0 THEN RAISE EXCEPTION 'Falta control de identidad'; END IF;
      EXECUTE replace(ddl,'IF v_uid IS NULL THEN','IF v_uid IS NULL OR public.is_user_suspended() THEN');
    END IF;
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role',spec.signature);
    IF spec.app_user THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated',spec.signature);
    END IF;
    IF has_function_privilege('anon',fn,'EXECUTE') OR has_function_privilege('authenticator',fn,'EXECUTE')
       OR has_function_privilege('authenticated',fn,'EXECUTE') IS DISTINCT FROM spec.app_user
       OR NOT has_function_privilege('service_role',fn,'EXECUTE') THEN
      RAISE EXCEPTION 'Permisos de compatibilidad inesperados para %',spec.signature;
    END IF;
  END LOOP;
END $compat$;
NOTIFY pgrst,'reload schema';
