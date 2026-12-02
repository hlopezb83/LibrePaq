-- ============================================================================
-- MAY-01: Blindaje de sat_download_requests (reintentos con backoff y tracking de paquetes)
-- ============================================================================

ALTER TABLE public.sat_download_requests
  ADD COLUMN IF NOT EXISTS retry_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS next_retry_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_error TEXT,
  ADD COLUMN IF NOT EXISTS completed_package_ids TEXT[] NOT NULL DEFAULT '{}';

DROP FUNCTION IF EXISTS public.claim_sat_download_requests_atomic(TEXT, INTEGER);

CREATE OR REPLACE FUNCTION public.claim_sat_download_requests_atomic(
  p_company_id TEXT,
  p_limit INTEGER DEFAULT 10
)
RETURNS TABLE (
  id TEXT,
  id_solicitud_sat TEXT,
  cfdis_descargados INTEGER,
  retry_count INTEGER,
  completed_package_ids TEXT[]
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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
      AND (r.next_retry_at IS NULL OR r.next_retry_at <= now())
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
    COALESCE(t.completed_package_ids, '{}'::TEXT[]);
END;
$$;

REVOKE ALL ON FUNCTION public.claim_sat_download_requests_atomic(TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_sat_download_requests_atomic(TEXT, INTEGER) TO service_role;
