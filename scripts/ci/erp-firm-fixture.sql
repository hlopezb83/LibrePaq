-- Exclusivo del contenedor aislado con usuarios ficticios iniciados por GoTrue.
-- ROLLBACK al fallar cualquier precondición. Crear de nuevo el contenedor para repetir.
BEGIN;
DO $$
BEGIN
  IF current_database()<>'postgres' OR inet_server_addr() IS NOT NULL
    OR current_setting('erp.fixture',true) IS DISTINCT FROM 'isolated-26'
    OR current_setting('cron.launch_active_jobs',true) IS DISTINCT FROM 'off'
    OR EXISTS (SELECT FROM auth.users WHERE email IS NULL OR email NOT LIKE '%@example.test')
    OR (SELECT count(*) FROM auth.users)<>17
    OR (SELECT count(*) FROM public.companies WHERE id IN ('demo-26','other-26'))<>2 THEN
    RAISE EXCEPTION 'Se requieren los actores ficticios';
  END IF;
END $$;
INSERT INTO public.fiscal_firms(workspace_id,owner_user_id,verification_ref)
 SELECT organization_id,user_id,'Ensayo aislado' FROM public.companies WHERE id='demo-26';
COMMIT;
