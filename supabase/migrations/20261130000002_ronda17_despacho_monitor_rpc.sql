-- ============================================================================
-- Ronda 17 / Ola 3: RPC get_despacho_monitor_summary
-- Agrega en SQL los indicadores del Monitor del Despacho por empresa autorizada
-- sin descargar el histórico completo de CFDIs ni líneas bancarias al cliente.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_despacho_monitor_summary(
  p_ejercicio INTEGER,
  p_periodo INTEGER
)
RETURNS TABLE (
  company_id TEXT,
  pending_cfdis_count BIGINT,
  month_cfdis_count BIGINT,
  last_cfdi_at TIMESTAMPTZ,
  efos_alerts_count BIGINT,
  pending_bank_lines_count BIGINT,
  period_locked BOOLEAN,
  has_saved_tax_params BOOLEAN,
  fiel_valid_to TEXT,
  has_fiel BOOLEAN
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    c.id AS company_id,
    coalesce(cfdi_agg.pending_cfdis_count, 0)::bigint AS pending_cfdis_count,
    coalesce(cfdi_agg.month_cfdis_count, 0)::bigint AS month_cfdis_count,
    cfdi_agg.last_cfdi_at,
    coalesce(cfdi_agg.efos_alerts_count, 0)::bigint AS efos_alerts_count,
    coalesce(bank_agg.pending_bank_lines_count, 0)::bigint AS pending_bank_lines_count,
    coalesce(
      (
        SELECT pl.is_locked
        FROM public.period_locks pl
        WHERE pl.company_id = c.id
          AND pl.ejercicio = p_ejercicio
          AND pl.periodo = p_periodo
        LIMIT 1
      ),
      false
    ) AS period_locked,
    EXISTS (
      SELECT 1
      FROM public.tax_parameters tp
      WHERE tp.company_id = c.id
        AND tp.ejercicio = p_ejercicio
        AND (tp.periodo = p_periodo OR tp.periodo = 0)
    ) AS has_saved_tax_params,
    fc.valid_to AS fiel_valid_to,
    (fc.company_id IS NOT NULL) AS has_fiel
  FROM public.companies c
  LEFT JOIN public.fiel_credentials fc
    ON fc.company_id = c.id
  LEFT JOIN LATERAL (
    SELECT
      count(*) FILTER (
        WHERE coalesce(cf.status_sat, 'VIGENTE') <> 'CANCELADO'
          AND coalesce(cf.tipo_comprobante, 'I') <> 'T'
          AND cf.poliza_id IS NULL
          AND coalesce(cf.total, 0) > 0
      ) AS pending_cfdis_count,
      count(*) FILTER (
        WHERE coalesce(cf.status_sat, 'VIGENTE') <> 'CANCELADO'
          AND coalesce(cf.tipo_comprobante, 'I') <> 'T'
          AND EXTRACT(YEAR FROM eff.eff_date)::integer = p_ejercicio
          AND EXTRACT(MONTH FROM eff.eff_date)::integer = p_periodo
      ) AS month_cfdis_count,
      max(cf.created_at) AS last_cfdi_at,
      count(*) FILTER (
        WHERE coalesce(cf.status_sat, 'VIGENTE') <> 'CANCELADO'
          AND (
            upper(coalesce(cf.validacion_efos, '')) LIKE '%PRESUNTO%'
            OR upper(coalesce(cf.validacion_efos, '')) LIKE '%DEFINITIVO%'
          )
      ) AS efos_alerts_count
    FROM public.cfdi_documents cf
    CROSS JOIN LATERAL (
      SELECT
        CASE
          WHEN cf.tipo_comprobante IN ('P', 'N')
               AND nullif(trim(coalesce(cf.fecha_pago, '')), '') IS NOT NULL
               AND trim(cf.fecha_pago) ~ '^\d{4}-\d{2}-\d{2}'
            THEN left(trim(cf.fecha_pago), 10)::date
          WHEN (cf.fecha::timestamptz AT TIME ZONE 'UTC')::time = TIME '00:00:00'
            THEN (cf.fecha::timestamptz AT TIME ZONE 'UTC')::date
          ELSE (cf.fecha::timestamptz AT TIME ZONE 'America/Mexico_City')::date
        END AS eff_date
    ) eff
    WHERE cf.company_id = c.id
  ) cfdi_agg ON true
  LEFT JOIN LATERAL (
    SELECT count(*) AS pending_bank_lines_count
    FROM public.bank_statement_lines bsl
    WHERE bsl.company_id = c.id
      AND bsl.ejercicio = p_ejercicio
      AND bsl.periodo = p_periodo
      AND bsl.matched_movement_id IS NULL
  ) bank_agg ON true
  WHERE public.has_company_role(c.id, 'CLIENTE_LECTURA')
  ORDER BY c.id;
$$;

REVOKE ALL ON FUNCTION public.get_despacho_monitor_summary(INTEGER, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_despacho_monitor_summary(INTEGER, INTEGER) TO authenticated, service_role;
