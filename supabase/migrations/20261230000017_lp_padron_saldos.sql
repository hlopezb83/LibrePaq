-- El padrón activo restringe el mayor completo a pólizas aprobadas. No se
-- filtran partidas por cuenta para no dejar un asiento sin contrapartida.
-- El campo calculado se evalúa en PostgREST antes de ordenar y paginar.
-- Recibe una fila sin nombre de argumento y coteja su identidad y estado
-- contra la tabla, incluso cuando se lo invoque directamente desde SQL.
CREATE FUNCTION public.poliza_en_saldos(public.polizas)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT CASE
    WHEN auth.role()='authenticated'
      AND public.has_company_role(($1).company_id,'CLIENTE_LECTURA') IS TRUE
    THEN EXISTS (
      SELECT FROM public.polizas p
      WHERE p.id=($1).id AND p.company_id=($1).company_id
        AND p.review_status=($1).review_status
        AND (p.review_status='APROBADA' OR NOT public.bank_registry_active(p.company_id))
    )
    ELSE false
  END
$$;
REVOKE ALL ON FUNCTION public.poliza_en_saldos(public.polizas)
  FROM PUBLIC,anon,authenticated,service_role,authenticator;
GRANT EXECUTE ON FUNCTION public.poliza_en_saldos(public.polizas) TO authenticated;

-- Los agregados ya verifican la empresa. Evaluar la opción sólo una vez por
-- consulta, antes del GROUP BY. CREATE OR REPLACE conserva los permisos.
CREATE OR REPLACE FUNCTION public.get_company_movement_summary_rpc(
  p_company_id text, p_max_ejercicio integer
) RETURNS TABLE (
  account_id text, ejercicio integer, periodo integer, origin text, cargo numeric, abono numeric
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
  solo_aprobadas boolean;
BEGIN
  IF p_company_id IS NULL OR trim(p_company_id)='' THEN
    RAISE EXCEPTION 'INVALID_COMPANY_ID: El identificador de empresa es obligatorio.';
  END IF;
  IF auth.role() IS DISTINCT FROM 'service_role'
    AND public.has_company_role(p_company_id,'CLIENTE_LECTURA') IS NOT TRUE THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Sin permisos de lectura para consultar balanza de la empresa %.',p_company_id;
  END IF;

  solo_aprobadas:=public.bank_registry_active(p_company_id);
  RETURN QUERY
    SELECT m.account_id,p.ejercicio,p.periodo,p.origin,
           coalesce(sum(m.cargo),0)::numeric,coalesce(sum(m.abono),0)::numeric
    FROM public.poliza_movements m JOIN public.polizas p ON p.id=m.poliza_id
    WHERE p.company_id=p_company_id AND p.ejercicio<=p_max_ejercicio
      AND (NOT solo_aprobadas OR p.review_status='APROBADA')
    GROUP BY m.account_id,p.ejercicio,p.periodo,p.origin
    ORDER BY m.account_id,p.ejercicio,p.periodo,p.origin;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_company_monthly_trend_rpc(
  p_company_id text, p_ejercicio integer
) RETURNS TABLE (
  periodo integer, account_type text, account_code text, sat_group_code text, cargo numeric, abono numeric
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
  solo_aprobadas boolean;
BEGIN
  IF p_company_id IS NULL OR trim(p_company_id)='' THEN
    RAISE EXCEPTION 'INVALID_COMPANY_ID: El identificador de empresa es obligatorio.';
  END IF;
  IF auth.role() IS DISTINCT FROM 'service_role'
    AND public.has_company_role(p_company_id,'CLIENTE_LECTURA') IS NOT TRUE THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Sin permisos de lectura para consultar tendencia de la empresa %.',p_company_id;
  END IF;

  solo_aprobadas:=public.bank_registry_active(p_company_id);
  RETURN QUERY
    SELECT p.periodo,a.type,a.code,a.sat_group_code,
           coalesce(sum(m.cargo),0)::numeric,coalesce(sum(m.abono),0)::numeric
    FROM public.poliza_movements m JOIN public.polizas p ON p.id=m.poliza_id
      JOIN public.accounts a ON a.id=m.account_id
    WHERE p.company_id=p_company_id AND p.ejercicio=p_ejercicio
      AND p.periodo BETWEEN 1 AND 12 AND a.type IN ('INGRESOS','COSTOS','GASTOS')
      AND (NOT solo_aprobadas OR p.review_status='APROBADA')
    GROUP BY p.periodo,a.type,a.code,a.sat_group_code
    ORDER BY p.periodo,a.type,a.code,a.sat_group_code;
END;
$$;
