-- Programación opt-in de Descarga Automática SAT (Semanal + Cierre de Mes, Quincenal o Diaria)
ALTER TABLE public.fiel_credentials
  ADD COLUMN IF NOT EXISTS auto_sync_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS auto_sync_frequency text NOT NULL DEFAULT 'WEEKLY'
    CHECK (auto_sync_frequency IN ('WEEKLY', 'BIWEEKLY', 'DAILY')),
  ADD COLUMN IF NOT EXISTS last_auto_sync_end_date date,
  ADD COLUMN IF NOT EXISTS last_auto_sync_at timestamptz,
  ADD COLUMN IF NOT EXISTS next_auto_sync_at timestamptz,
  ADD COLUMN IF NOT EXISTS auto_sync_consecutive_errors integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS auto_sync_paused_reason text;

CREATE INDEX IF NOT EXISTS idx_fiel_credentials_auto_sync_due
  ON public.fiel_credentials (next_auto_sync_at)
  WHERE auto_sync_enabled = true;

CREATE OR REPLACE FUNCTION public.trigger_sat_auto_enqueue_cron()
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions', 'vault'
AS $function$
DECLARE
  v_secret TEXT;
  v_request_id BIGINT;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.fiel_credentials f
    WHERE f.auto_sync_enabled = true
      AND f.has_private_key = true
      AND f.auto_sync_consecutive_errors < 3
      AND f.valid_to IS NOT NULL
      AND f.valid_to::timestamptz > now()
      AND (f.next_auto_sync_at IS NULL OR f.next_auto_sync_at <= now())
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
      'action', 'cron-enqueue-auto-sync',
      'maxCompanies', 10
    ),
    timeout_milliseconds := 10000
  )
  INTO v_request_id;

  RETURN v_request_id;
END;
$function$;

DO $$
BEGIN
  PERFORM cron.unschedule('librepaq-sat-auto-enqueue-daily');
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

SELECT cron.schedule(
  'librepaq-sat-auto-enqueue-daily',
  '0 11 * * *',
  $$SELECT public.trigger_sat_auto_enqueue_cron();$$
);
