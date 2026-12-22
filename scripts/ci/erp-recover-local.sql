-- Paso posterior a pg_restore -n para el clon de CI. No es una migración de aplicación.
-- Requiere la función exacta de la plataforma ya restaurada y el esquema de archivo.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE postgres;
DO $$
BEGIN
  IF current_database()<>'lp40_restored' OR inet_server_addr() IS NOT NULL
    OR current_setting('cron.launch_active_jobs',true) IS DISTINCT FROM 'off'
    OR (SELECT count(*) FROM pg_proc WHERE pronamespace=to_regnamespace('erp_legacy'))<>9
    OR NOT EXISTS (SELECT FROM pg_namespace WHERE nspname='erp_legacy' AND nspowner='postgres'::regrole
          AND coalesce(nspacl,acldefault('n',nspowner))=ARRAY['postgres=UC/postgres'::aclitem])
    OR EXISTS (SELECT FROM pg_proc WHERE pronamespace=to_regnamespace('erp_legacy')
          AND (proowner<>'postgres'::regrole OR proacl IS DISTINCT FROM ARRAY['postgres=X/postgres'::aclitem]))
    OR (SELECT md5(replace(pg_get_functiondef(oid),chr(13),'')) FROM pg_proc
        WHERE oid=to_regprocedure('public.rls_auto_enable()') AND proowner='postgres'::regrole)
       IS DISTINCT FROM '846ec2fbff751d24b890656d63c3a9bf' THEN
    RAISE EXCEPTION 'La base no corresponde al clon de recuperación revisado';
  END IF;
  IF NOT EXISTS (SELECT FROM pg_event_trigger WHERE evtname='ensure_rls') THEN
    CREATE EVENT TRIGGER ensure_rls ON ddl_command_end
      WHEN TAG IN ('CREATE TABLE','CREATE TABLE AS','SELECT INTO')
      EXECUTE FUNCTION public.rls_auto_enable();
  END IF;
  IF NOT EXISTS (SELECT FROM pg_event_trigger WHERE evtname='ensure_rls'
     AND evtowner='postgres'::regrole AND evtenabled='O' AND evtevent='ddl_command_end'
     AND evttags=ARRAY['CREATE TABLE','CREATE TABLE AS','SELECT INTO']
     AND evtfoid='public.rls_auto_enable()'::regprocedure) THEN
    RAISE EXCEPTION 'Configuración de ensure_rls inesperada';
  END IF;
END $$;
SAVEPOINT test_rls;
CREATE TABLE public.erp_rls_restore_check (id int);
DO $$
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.erp_rls_restore_check'::regclass) THEN
    RAISE EXCEPTION 'No se activó la protección automática';
  END IF;
END $$;
ROLLBACK TO test_rls;
COMMIT;
