-- Únicamente en el PostgreSQL desechable de CI, sin puertos ni red.
-- La segunda sesión intenta cerrar P12 y P13 antes del COMMIT de la primera.
-- El trigger debe esperar en el candado fiscal antes de validar la FK de empresa.
BEGIN;
CREATE EXTENSION IF NOT EXISTS dblink WITH SCHEMA extensions;
DO $suite$
DECLARE
  owner_id uuid:=gen_random_uuid(); co text:='concurrent_'||owner_id;
  peer integer; period integer; waiting boolean;
BEGIN
  PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
  INSERT INTO auth.users(id,email) VALUES(owner_id,owner_id||'@example.test');
  INSERT INTO public.companies(id,user_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,owner_id,co,'XAXX010101014','601','64000');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated')::text,true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM public.save_annual_tax_inputs_atomic(co,2026,'{"inpc_cierre_anterior":130,"inpc_cierre_actual":135,
    "cuca_inicial":300,"aportaciones_capital":20,"reducciones_capital":10,"cufin_inicial":70,
    "dividendos_pagados":0,"ptu_pagada_anterior":100,"no_deducibles_manual":0}',1275.89);
  EXECUTE 'RESET ROLE';

  FOREACH period IN ARRAY ARRAY[12,13] LOOP
    PERFORM extensions.dblink_connect('locker',
      'host=/var/run/postgresql dbname=postgres user=supabase_admin options=-cstatement_timeout=5000');
    SELECT pid INTO peer FROM extensions.dblink('locker','SELECT pg_backend_pid()') AS remote(pid integer);
    PERFORM extensions.dblink_send_query('locker',format(
      'INSERT INTO public.period_locks(company_id,ejercicio,periodo,is_locked) VALUES(%L,2026,%s,true)',co,period));
    FOR attempt IN 1..200 LOOP
      SELECT EXISTS(SELECT FROM pg_locks WHERE pid=peer AND locktype='advisory' AND NOT granted
        AND pg_backend_pid()=ANY(pg_blocking_pids(peer))) INTO waiting;
      EXIT WHEN waiting OR extensions.dblink_is_busy('locker')=0;
      PERFORM pg_sleep(0.01);
    END LOOP;
    PERFORM extensions.dblink_cancel_query('locker');
    PERFORM extensions.dblink_disconnect('locker');
    IF NOT waiting THEN RAISE EXCEPTION 'El candado de P% no esperó al guardado anual',period; END IF;
  END LOOP;
END $suite$;
ROLLBACK;
