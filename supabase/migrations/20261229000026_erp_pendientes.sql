-- Una cuenta vacía solicita la revisión de todos los bancos al cierre.
-- Despacho conserva el alcance histórico. El cierre usa el periodo efectivo.
CREATE OR REPLACE FUNCTION public.erp_count(p_company text, metric text, y integer, m integer, account text)
 RETURNS bigint
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
SELECT CASE metric
  WHEN 'documents' THEN (SELECT count(*) FROM public.cfdi_documents WHERE company_id=p_company)
  WHEN 'accounts' THEN (SELECT count(*) FROM public.accounts WHERE company_id=p_company)
  WHEN 'journals' THEN (SELECT count(*) FROM public.polizas WHERE company_id=p_company)
  WHEN 'bank' THEN (SELECT count(*) FROM public.bank_statement_lines
    WHERE company_id=p_company AND (account = '' OR account_id=account) AND nullif(matched_movement_id,'') IS NULL
      AND (ejercicio,periodo)<=(y,m))
  WHEN 'pending' THEN (SELECT count(*) FROM public.cfdi_documents cf
    WHERE company_id=p_company AND coalesce(cf.status_sat, 'VIGENTE') <> 'CANCELADO'
          AND NOT coalesce(cf.tipo_cambio_invalido, false)
          AND cf.poliza_id IS NULL AND cf.tipo_comprobante <> 'T'
          AND NOT (cf.tipo_comprobante='N' AND cf.direction='RECIBIDO')
          AND (round(coalesce(cf.total,0),2)>0 OR round(coalesce(cf.subtotal,0),2)>
            CASE WHEN cf.tipo_comprobante='P' THEN 0 ELSE round(coalesce(cf.descuento,0),2) END)
          AND CASE WHEN cf.is_foreign_no_cfdi AND cf.uuid LIKE 'EXT-LC-%'
             THEN NOT (cf.id = ANY(public.lc_reversed_foreign(cf.company_id, ARRAY[cf.id]))) ELSE true END
    AND CASE WHEN tipo_comprobante IN ('P','N') THEN public.erp_cfdi_day(tipo_comprobante,fecha_pago,fecha,
        CASE WHEN nullif(btrim(fecha_pago),'') IS NULL THEN xml_raw END)
      WHEN (fecha AT TIME ZONE 'UTC')::time = time '00:00' THEN (fecha AT TIME ZONE 'UTC')::date
      ELSE (fecha AT TIME ZONE 'America/Mexico_City')::date END
        BETWEEN make_date(y,1,1)+make_interval(months=>m-1) AND make_date(y,1,1)+make_interval(months=>m)-interval '1 day'
    AND m BETWEEN 1 AND 12)
END
$function$;
CREATE OR REPLACE FUNCTION public.get_despacho_monitor_summary(p_ejercicio integer, p_periodo integer)
 RETURNS TABLE(company_id text, pending_cfdis_count bigint, month_cfdis_count bigint, last_cfdi_at timestamp with time zone, efos_alerts_count bigint, pending_bank_lines_count bigint, period_locked boolean, has_saved_tax_params boolean, fiel_valid_to text, has_fiel boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    CASE
      WHEN public.has_company_role(c.id, 'AUXILIAR') THEN fc.valid_to
      ELSE NULL::text
    END AS fiel_valid_to,
    CASE
      WHEN public.has_company_role(c.id, 'AUXILIAR') THEN (fc.company_id IS NOT NULL)
      ELSE FALSE
    END AS has_fiel
  FROM public.companies c
  LEFT JOIN public.fiel_credentials fc
    ON fc.company_id = c.id
  LEFT JOIN LATERAL (
    SELECT
      count(*) FILTER (
        WHERE coalesce(cf.status_sat, 'VIGENTE') <> 'CANCELADO'
          AND NOT coalesce(cf.tipo_cambio_invalido, false)
          AND cf.poliza_id IS NULL AND cf.tipo_comprobante <> 'T'
          AND NOT (cf.tipo_comprobante='N' AND cf.direction='RECIBIDO')
          AND (round(coalesce(cf.total,0),2)>0 OR round(coalesce(cf.subtotal,0),2)>
            CASE WHEN cf.tipo_comprobante='P' THEN 0 ELSE round(coalesce(cf.descuento,0),2) END)
          AND CASE WHEN cf.is_foreign_no_cfdi AND cf.uuid LIKE 'EXT-LC-%'
             THEN NOT (cf.id = ANY(public.lc_reversed_foreign(cf.company_id, ARRAY[cf.id]))) ELSE true END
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
$function$;
NOTIFY pgrst, 'reload schema';
