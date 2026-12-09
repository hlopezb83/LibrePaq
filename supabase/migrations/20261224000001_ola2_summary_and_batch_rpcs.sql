-- ============================================================================
-- LIBREPAQ PRO — OLA 2 PERF: SQL AGGREGATION & BATCH RPCs
-- Fecha: 2026-12-24
-- Contenido:
--   1. public.get_company_movement_summary_rpc(TEXT, INTEGER)
--      Agrega movimientos por (account_id, ejercicio, periodo, origin) en SQL
--      evitando descargar decenas de miles de filas crudas de poliza_movements.
--   2. public.get_company_monthly_trend_rpc(TEXT, INTEGER)
--      Agrega tendencia mensual P&L (periodos 1..12, INGRESOS/COSTOS/GASTOS) en SQL.
--   3. public.get_period_locks_by_year_rpc(TEXT, INTEGER)
--      Retorna todos los candados de periodo de una empresa y ejercicio en 1 RPC.
--   4. Índice auxiliar en cfdi_documents(company_id, fecha_pago) para filtros por periodo.
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_cfdi_company_fecha_pago
  ON public.cfdi_documents(company_id, fecha_pago);

-- ----------------------------------------------------------------------------
-- 1. Agregación SQL para Balanza de Comprobación y Estados Financieros
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_company_movement_summary_rpc(
  p_company_id TEXT,
  p_max_ejercicio INTEGER
)
RETURNS TABLE (
  account_id TEXT,
  ejercicio INTEGER,
  periodo INTEGER,
  origin TEXT,
  cargo NUMERIC,
  abono NUMERIC
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_role TEXT := coalesce((SELECT auth.role()), '');
BEGIN
  IF p_company_id IS NULL OR trim(p_company_id) = '' THEN
    RAISE EXCEPTION 'INVALID_COMPANY_ID: El identificador de empresa es obligatorio.';
  END IF;

  IF v_role <> 'service_role' AND NOT public.has_company_role(p_company_id, 'CLIENTE_LECTURA') THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Sin permisos de lectura para consultar balanza de la empresa %.', p_company_id;
  END IF;

  RETURN QUERY
  SELECT
    pm.account_id,
    p.ejercicio,
    p.periodo,
    p.origin,
    coalesce(sum(pm.cargo), 0)::NUMERIC AS cargo,
    coalesce(sum(pm.abono), 0)::NUMERIC AS abono
  FROM public.poliza_movements pm
  INNER JOIN public.polizas p ON p.id = pm.poliza_id
  WHERE p.company_id = p_company_id
    AND p.ejercicio <= p_max_ejercicio
  GROUP BY pm.account_id, p.ejercicio, p.periodo, p.origin;
END;
$$;

REVOKE ALL ON FUNCTION public.get_company_movement_summary_rpc(TEXT, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_company_movement_summary_rpc(TEXT, INTEGER) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 2. Agregación SQL de Tendencia Mensual P&L para Dashboard
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_company_monthly_trend_rpc(
  p_company_id TEXT,
  p_ejercicio INTEGER
)
RETURNS TABLE (
  periodo INTEGER,
  account_type TEXT,
  account_code TEXT,
  sat_group_code TEXT,
  cargo NUMERIC,
  abono NUMERIC
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_role TEXT := coalesce((SELECT auth.role()), '');
BEGIN
  IF p_company_id IS NULL OR trim(p_company_id) = '' THEN
    RAISE EXCEPTION 'INVALID_COMPANY_ID: El identificador de empresa es obligatorio.';
  END IF;

  IF v_role <> 'service_role' AND NOT public.has_company_role(p_company_id, 'CLIENTE_LECTURA') THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Sin permisos de lectura para consultar tendencia de la empresa %.', p_company_id;
  END IF;

  RETURN QUERY
  SELECT
    p.periodo,
    a.type AS account_type,
    a.code AS account_code,
    a.sat_group_code,
    coalesce(sum(pm.cargo), 0)::NUMERIC AS cargo,
    coalesce(sum(pm.abono), 0)::NUMERIC AS abono
  FROM public.poliza_movements pm
  INNER JOIN public.polizas p ON p.id = pm.poliza_id
  INNER JOIN public.accounts a ON a.id = pm.account_id
  WHERE p.company_id = p_company_id
    AND p.ejercicio = p_ejercicio
    AND p.periodo BETWEEN 1 AND 12
    AND a.type IN ('INGRESOS', 'COSTOS', 'GASTOS')
  GROUP BY p.periodo, a.type, a.code, a.sat_group_code;
END;
$$;

REVOKE ALL ON FUNCTION public.get_company_monthly_trend_rpc(TEXT, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_company_monthly_trend_rpc(TEXT, INTEGER) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 3. Consulta por lote de candados de periodo por año
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_period_locks_by_year_rpc(
  p_company_id TEXT,
  p_ejercicio INTEGER
)
RETURNS TABLE (
  company_id TEXT,
  ejercicio INTEGER,
  periodo INTEGER,
  is_locked BOOLEAN,
  locked_at TIMESTAMPTZ,
  notes TEXT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_role TEXT := coalesce((SELECT auth.role()), '');
BEGIN
  IF p_company_id IS NULL OR trim(p_company_id) = '' THEN
    RAISE EXCEPTION 'INVALID_COMPANY_ID: El identificador de empresa es obligatorio.';
  END IF;

  IF v_role <> 'service_role' AND NOT public.has_company_role(p_company_id, 'CLIENTE_LECTURA') THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Sin permisos de lectura para consultar candados de la empresa %.', p_company_id;
  END IF;

  RETURN QUERY
  SELECT
    pl.company_id,
    pl.ejercicio,
    pl.periodo,
    pl.is_locked,
    pl.locked_at,
    pl.notes
  FROM public.period_locks pl
  WHERE pl.company_id = p_company_id
    AND pl.ejercicio = p_ejercicio
  ORDER BY pl.periodo ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_period_locks_by_year_rpc(TEXT, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_period_locks_by_year_rpc(TEXT, INTEGER) TO authenticated, service_role;
