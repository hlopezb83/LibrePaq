-- Solo para el contenedor descartable con la empresa sintética de erp-roles-fixture.
-- Sesión A retiene una cuenta. Sesión B debe rechazar el cierre sin escribir.
BEGIN;
SET LOCAL statement_timeout='8s';
DO $local$
BEGIN
  IF current_database()<>'postgres' OR inet_server_addr() IS NOT NULL
     OR current_setting('cron.launch_active_jobs',true) IS DISTINCT FROM 'off'
     OR (SELECT count(*) FROM auth.users WHERE email LIKE '%@example.test')<>17
     OR EXISTS(SELECT FROM auth.users WHERE email IS NULL OR email NOT LIKE '%@example.test')
     OR NOT EXISTS (SELECT FROM public.companies WHERE id='demo-26' AND rfc='AAA010101AAA') THEN
    RAISE EXCEPTION 'Se requiere el laboratorio de cierre local';
  END IF;
END $local$;
CREATE EXTENSION IF NOT EXISTS dblink WITH SCHEMA extensions;
DO $test$
DECLARE
  worker uuid;
  target text;
  previous_state jsonb;
  movements jsonb:='[{"account_id":"account-a","cargo":20,"abono":0},{"account_id":"account-b","cargo":0,"abono":20}]';
BEGIN
  SELECT id INTO STRICT worker FROM auth.users WHERE email='contador@example.test';
  SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) INTO previous_state FROM public.polizas p WHERE company_id='demo-26';
  PERFORM extensions.dblink_connect('editor',
    'host=/var/run/postgresql dbname=postgres user=supabase_admin options=-cstatement_timeout=5000');
  PERFORM extensions.dblink_exec('editor','BEGIN');
  SELECT id INTO STRICT target FROM extensions.dblink('editor',
    'SELECT id FROM public.accounts WHERE id=''account-a'' AND company_id=''demo-26'' FOR UPDATE') AS held(id text);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',worker,'role','authenticated')::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.erp_close_year('demo-26',2026,'{}',movements,true);
    RAISE EXCEPTION 'Cierre permitido durante una edición de cuenta';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'CIERRE_EN_CURSO:%' THEN RAISE; END IF;
  END;
  RESET ROLE;
  PERFORM extensions.dblink_exec('editor','ROLLBACK');
  PERFORM extensions.dblink_disconnect('editor');
  IF previous_state IS DISTINCT FROM (
    SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.polizas p WHERE company_id='demo-26'
  ) THEN RAISE EXCEPTION 'Se alteraron pólizas durante la contención'; END IF;
  -- Control positivo con exactamente los mismos datos y el bloqueo liberado.
  SET LOCAL ROLE authenticated;
  IF public.erp_close_year('demo-26',2026,'{}',movements,true)->'closed' IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'Falló el reintento después de liberar la cuenta';
  END IF;
END $test$;
ROLLBACK;
