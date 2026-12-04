-- Migración: SAT Background Sync nativo con pg_cron + pg_net y backoff progresivo (2 -> 5 -> 10 -> 20 -> 30 min)
-- Reemplaza el polling frecuente en GitHub Actions por ejecución nativa cada 5 min en Supabase,
-- disparando HTTP POST únicamente cuando existan solicitudes pendientes listas para verificar.

CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

DROP FUNCTION IF EXISTS public.claim_sat_download_requests_atomic(text, integer);

CREATE OR REPLACE FUNCTION public.claim_sat_download_requests_atomic(
  p_company_id text,
  p_limit integer DEFAULT 10,
  p_ignore_backoff boolean DEFAULT false
)
RETURNS TABLE(
  id text,
  id_solicitud_sat text,
  cfdis_descargados integer,
  retry_count integer,
  completed_package_ids text[],
  backoff_minutes integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_limit INTEGER := GREATEST(1, LEAST(COALESCE(p_limit, 10), 50));
BEGIN
  RETURN QUERY
  WITH candidates AS (
    SELECT r.id
    FROM public.sat_download_requests r
    WHERE r.company_id = p_company_id
      AND r.estado_solicitud IN ('ACEPTADA', 'EN_PROCESO')
      AND (r.sync_locked_until IS NULL OR r.sync_locked_until < now())
      AND (p_ignore_backoff OR r.next_retry_at IS NULL OR r.next_retry_at <= now())
    ORDER BY r.created_at DESC
    LIMIT v_limit
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.sat_download_requests t
  SET sync_locked_until = now() + interval '2 minutes'
  FROM candidates c
  WHERE t.id = c.id
  RETURNING
    t.id,
    t.id_solicitud_sat,
    t.cfdis_descargados,
    COALESCE(t.retry_count, 0),
    COALESCE(t.completed_package_ids, '{}'::TEXT[]),
    COALESCE(t.backoff_minutes, 2);
END;
$function$;

REVOKE ALL ON FUNCTION public.claim_sat_download_requests_atomic(text, integer, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_sat_download_requests_atomic(text, integer, boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.trigger_sat_sync_cron()
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions', 'vault'
AS $function$
DECLARE
  v_secret TEXT;
  v_request_id BIGINT;
BEGIN
  -- Cero llamadas HTTP cuando no hay solicitudes pendientes listas para verificar
  IF NOT EXISTS (
    SELECT 1
    FROM public.sat_download_requests r
    WHERE r.estado_solicitud IN ('ACEPTADA', 'EN_PROCESO')
      AND (r.sync_locked_until IS NULL OR r.sync_locked_until < now())
      AND (r.next_retry_at IS NULL OR r.next_retry_at <= now())
  ) THEN
    RETURN NULL;
  END IF;

  SELECT ds.decrypted_secret
  INTO v_secret
  FROM vault.decrypted_secrets ds
  WHERE ds.name = 'sat_cron_secret'
  LIMIT 1;

  IF v_secret IS NULL OR length(trim(v_secret)) = 0 THEN
    RETURN NULL;
  END IF;

  SELECT net.http_post(
    url := 'https://utrtmhdoknthuitknfro.supabase.co/functions/v1/sat-soap-sync',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-sat-cron-secret', v_secret
    ),
    body := jsonb_build_object(
      'action', 'cron-sweep',
      'maxCompanies', 5
    ),
    timeout_milliseconds := 10000
  )
  INTO v_request_id;

  RETURN v_request_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.trigger_sat_sync_cron() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trigger_sat_sync_cron() TO postgres, service_role;

DO $$
DECLARE
  v_job_id BIGINT;
BEGIN
  SELECT jobid INTO v_job_id FROM cron.job WHERE jobname = 'librepaq-sat-sync-every-5m';
  IF v_job_id IS NOT NULL THEN
    PERFORM cron.unschedule(v_job_id);
  END IF;
  PERFORM cron.schedule(
    'librepaq-sat-sync-every-5m',
    '*/5 * * * *',
    'SELECT public.trigger_sat_sync_cron();'
  );
END $$;
