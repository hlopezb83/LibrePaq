-- pg_net waits for the Edge response, independently of the five-minute sweep.
-- Preserve the installed URL, authentication, ownership and grants.
DO $migration$
DECLARE
  target regprocedure;
  definition text;
  old_arg constant text := 'timeout_milliseconds := 10000';
  new_arg constant text := 'timeout_milliseconds := 60000';
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'public.trigger_sat_sync_cron()'::regprocedure,
    'public.trigger_sat_auto_enqueue_cron()'::regprocedure
  ] LOOP
    definition := pg_get_functiondef(target);
    IF regexp_count(definition, 'timeout_milliseconds') <> 1 THEN
      RAISE EXCEPTION 'Unexpected timeout signature in %', target;
    END IF;
    IF definition ~ (old_arg || '[[:space:]]*\)') THEN
      EXECUTE replace(definition, old_arg, new_arg);
    ELSIF definition !~ (new_arg || '[[:space:]]*\)') THEN
      RAISE EXCEPTION 'Unexpected timeout value in %', target;
    END IF;
  END LOOP;
END
$migration$;
