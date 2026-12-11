-- ============================================================================
-- LIBREPAQ PRO — Captura de WhatsApp Post-Signup y Seguimiento Onboarding
-- ============================================================================

ALTER TABLE public.user_profiles
  ADD COLUMN IF NOT EXISTS whatsapp_phone TEXT,
  ADD COLUMN IF NOT EXISTS whatsapp_help_requested BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS whatsapp_opt_in_sat_alerts BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS whatsapp_captured_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS whatsapp_prompt_dismissed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS onboarding_followup_sent_at TIMESTAMPTZ;

ALTER TABLE public.user_profiles
  DROP CONSTRAINT IF EXISTS chk_user_profiles_whatsapp_phone_digits;

ALTER TABLE public.user_profiles
  ADD CONSTRAINT chk_user_profiles_whatsapp_phone_digits
    CHECK (whatsapp_phone IS NULL OR whatsapp_phone ~ '^[0-9]{10,15}$');

CREATE INDEX IF NOT EXISTS idx_user_profiles_whatsapp_captured
  ON public.user_profiles (created_at DESC)
  WHERE whatsapp_phone IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_user_profiles_onboarding_followup_due
  ON public.user_profiles (created_at ASC)
  WHERE onboarding_followup_sent_at IS NULL AND email IS NOT NULL;

-- Exponer campos WhatsApp en el directorio paginado de SuperAdmin y habilitar búsqueda por teléfono
CREATE OR REPLACE FUNCTION public.admin_list_users_paginated(
  p_page INT DEFAULT 1,
  p_page_size INT DEFAULT 20,
  p_search TEXT DEFAULT '',
  p_status TEXT DEFAULT 'ALL',
  p_role TEXT DEFAULT 'ALL'
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_page INT := GREATEST(coalesce(p_page, 1), 1);
  v_page_size INT := LEAST(GREATEST(coalesce(p_page_size, 20), 1), 100);
  v_raw_search TEXT := lower(trim(coalesce(p_search, '')));
  v_search TEXT := public.escape_like_pattern(v_raw_search);
  v_status TEXT := upper(coalesce(nullif(trim(p_status), ''), 'ALL'));
  v_role TEXT := upper(coalesce(nullif(trim(p_role), ''), 'ALL'));
  v_total INT := 0;
  v_total_pages INT := 1;
  v_items JSONB := '[]'::jsonb;
BEGIN
  IF NOT public.has_platform_access() THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  WITH base AS (
    SELECT
      up.id,
      coalesce(up.email, '') AS email,
      coalesce(nullif(up.full_name, ''), nullif(split_part(coalesce(up.email, ''), '@', 1), ''), 'Contador') AS full_name,
      up.workspace_id,
      up.workspace_name,
      coalesce(nullif(up.provider, ''), 'email') AS provider,
      CASE
        WHEN up.acquisition_source = 'google_ads' OR nullif(up.gclid, '') IS NOT NULL THEN 'google_ads'
        WHEN up.acquisition_source = 'utm' THEN 'utm'
        WHEN nullif(up.acquisition_source, '') IS NOT NULL THEN 'organic_or_direct'
        ELSE NULL
      END AS acquisition_source,
      up.gclid,
      up.utm_campaign,
      up.utm_term,
      up.whatsapp_phone,
      coalesce(up.whatsapp_help_requested, false) AS whatsapp_help_requested,
      coalesce(up.whatsapp_opt_in_sat_alerts, false) AS whatsapp_opt_in_sat_alerts,
      up.whatsapp_captured_at,
      up.onboarding_followup_sent_at,
      CASE
        WHEN lower(coalesce(up.email, '')) = 'hlopezb@gmail.com' THEN 'SUPERADMIN'
        WHEN up.platform_role IN ('SUPERADMIN', 'SUPPORT_READONLY', 'BILLING_OPS') THEN up.platform_role
        WHEN coalesce(up.is_superadmin, false) = true THEN 'SUPERADMIN'
        ELSE 'NONE'
      END AS effective_role,
      upper(coalesce(nullif(up.status, ''), 'ACTIVO')) AS effective_status,
      up.created_at,
      up.last_sign_in_at
    FROM public.user_profiles up
  ),
  filtered AS (
    SELECT *
    FROM base b
    WHERE (
      v_raw_search = ''
      OR lower(b.email) LIKE '%' || v_search || '%' ESCAPE '\'
      OR lower(b.full_name) LIKE '%' || v_search || '%' ESCAPE '\'
      OR lower(coalesce(b.workspace_name, '')) LIKE '%' || v_search || '%' ESCAPE '\'
      OR lower(coalesce(b.workspace_id, '')) LIKE '%' || v_search || '%' ESCAPE '\'
      OR lower(coalesce(b.whatsapp_phone, '')) LIKE '%' || v_search || '%' ESCAPE '\'
    )
      AND (v_status = 'ALL' OR b.effective_status = v_status)
      AND (v_role = 'ALL' OR b.effective_role = v_role)
  )
  SELECT count(*)::int INTO v_total FROM filtered;

  v_total_pages := GREATEST(ceil(v_total::numeric / v_page_size)::int, 1);
  v_page := LEAST(v_page, v_total_pages);

  WITH base AS (
    SELECT
      up.id,
      coalesce(up.email, '') AS email,
      coalesce(nullif(up.full_name, ''), nullif(split_part(coalesce(up.email, ''), '@', 1), ''), 'Contador') AS full_name,
      up.workspace_id,
      up.workspace_name,
      coalesce(nullif(up.provider, ''), 'email') AS provider,
      CASE
        WHEN up.acquisition_source = 'google_ads' OR nullif(up.gclid, '') IS NOT NULL THEN 'google_ads'
        WHEN up.acquisition_source = 'utm' THEN 'utm'
        WHEN nullif(up.acquisition_source, '') IS NOT NULL THEN 'organic_or_direct'
        ELSE NULL
      END AS acquisition_source,
      up.gclid,
      up.utm_campaign,
      up.utm_term,
      up.whatsapp_phone,
      coalesce(up.whatsapp_help_requested, false) AS whatsapp_help_requested,
      coalesce(up.whatsapp_opt_in_sat_alerts, false) AS whatsapp_opt_in_sat_alerts,
      up.whatsapp_captured_at,
      up.onboarding_followup_sent_at,
      CASE
        WHEN lower(coalesce(up.email, '')) = 'hlopezb@gmail.com' THEN 'SUPERADMIN'
        WHEN up.platform_role IN ('SUPERADMIN', 'SUPPORT_READONLY', 'BILLING_OPS') THEN up.platform_role
        WHEN coalesce(up.is_superadmin, false) = true THEN 'SUPERADMIN'
        ELSE 'NONE'
      END AS effective_role,
      upper(coalesce(nullif(up.status, ''), 'ACTIVO')) AS effective_status,
      up.created_at,
      up.last_sign_in_at
    FROM public.user_profiles up
  ),
  filtered AS (
    SELECT *
    FROM base b
    WHERE (
      v_raw_search = ''
      OR lower(b.email) LIKE '%' || v_search || '%' ESCAPE '\'
      OR lower(b.full_name) LIKE '%' || v_search || '%' ESCAPE '\'
      OR lower(coalesce(b.workspace_name, '')) LIKE '%' || v_search || '%' ESCAPE '\'
      OR lower(coalesce(b.workspace_id, '')) LIKE '%' || v_search || '%' ESCAPE '\'
      OR lower(coalesce(b.whatsapp_phone, '')) LIKE '%' || v_search || '%' ESCAPE '\'
    )
      AND (v_status = 'ALL' OR b.effective_status = v_status)
      AND (v_role = 'ALL' OR b.effective_role = v_role)
    ORDER BY b.created_at DESC
    LIMIT v_page_size
    OFFSET (v_page - 1) * v_page_size
  )
  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', u.id,
        'email', u.email,
        'fullName', u.full_name,
        'workspaceId', CASE WHEN u.effective_role = 'SUPERADMIN' THEN NULL ELSE coalesce(nullif(u.workspace_id, ''), 'ws_' || left(u.id, 8)) END,
        'workspaceName', CASE WHEN u.effective_role = 'SUPERADMIN' THEN NULL ELSE coalesce(nullif(u.workspace_name, ''), 'Workspace — ' || u.full_name) END,
        'provider', u.provider,
        'acquisitionSource', u.acquisition_source,
        'gclid', u.gclid,
        'utmCampaign', u.utm_campaign,
        'utmTerm', u.utm_term,
        'whatsappPhone', u.whatsapp_phone,
        'whatsappHelpRequested', u.whatsapp_help_requested,
        'whatsappOptInSatAlerts', u.whatsapp_opt_in_sat_alerts,
        'whatsappCapturedAt', CASE WHEN u.whatsapp_captured_at IS NOT NULL THEN to_char(u.whatsapp_captured_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') ELSE NULL END,
        'onboardingFollowupSentAt', CASE WHEN u.onboarding_followup_sent_at IS NOT NULL THEN to_char(u.onboarding_followup_sent_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') ELSE NULL END,
        'isSuperAdmin', (u.effective_role = 'SUPERADMIN'),
        'platformRole', u.effective_role,
        'createdAt', to_char(u.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'lastSignInAt', CASE WHEN u.last_sign_in_at IS NOT NULL THEN to_char(u.last_sign_in_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') ELSE NULL END,
        'companiesCount', (SELECT count(*)::int FROM public.companies c WHERE c.user_id = u.id),
        'status', u.effective_status
      )
      ORDER BY u.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_items
  FROM filtered u;

  RETURN jsonb_build_object(
    'items', v_items,
    'total', v_total,
    'page', v_page,
    'pageSize', v_page_size,
    'totalPages', v_total_pages
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_users_paginated(INT, INT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_users_paginated(INT, INT, TEXT, TEXT, TEXT) TO authenticated, service_role;

-- Disparador pg_cron para enviar seguimiento Resend (+2h..48h tras registro si sigue con 0 empresas)
CREATE OR REPLACE FUNCTION public.trigger_onboarding_followup_cron()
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
    FROM public.user_profiles up
    WHERE up.onboarding_followup_sent_at IS NULL
      AND up.is_superadmin = false
      AND upper(coalesce(up.status, 'ACTIVO')) = 'ACTIVO'
      AND nullif(trim(coalesce(up.email, '')), '') IS NOT NULL
      AND up.created_at <= now() - interval '2 hours'
      AND up.created_at >= now() - interval '48 hours'
      AND NOT EXISTS (
        SELECT 1 FROM public.companies c WHERE c.user_id = up.id
      )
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
    url := 'https://utrtmhdoknthuitknfro.supabase.co/functions/v1/onboarding-followup',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-sat-cron-secret', v_secret
    ),
    body := jsonb_build_object(
      'action', 'cron-onboarding-followup',
      'maxUsers', 20
    ),
    timeout_milliseconds := 10000
  )
  INTO v_request_id;

  RETURN v_request_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.trigger_onboarding_followup_cron() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trigger_onboarding_followup_cron() TO postgres, service_role;

DO $$
BEGIN
  PERFORM cron.unschedule('librepaq-onboarding-followup-30m');
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

SELECT cron.schedule(
  'librepaq-onboarding-followup-30m',
  '*/30 * * * *',
  $$SELECT public.trigger_onboarding_followup_cron();$$
);
