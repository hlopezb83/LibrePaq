-- Un solo cierre para el cliente anterior y el nuevo. No habilitar la variante USD.
DO $guard$
DECLARE
  old_id oid:=to_regprocedure('public.close_year_poliza_atomic(text,integer,jsonb,jsonb,boolean)');
  current_id oid:=to_regprocedure('public.erp_close_year(text,integer,jsonb,jsonb,boolean)');
  legacy oid:=to_regnamespace('erp_legacy');
BEGIN
  PERFORM set_config('search_path','public',true);
  IF (SELECT count(*) FROM pg_proc WHERE pronamespace='public'::regnamespace
      AND proname IN ('erp_close_year','close_year_poliza_atomic'))<>2
    OR NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid=old_id AND p.proowner='postgres'::regrole
        AND md5(replace(pg_get_functiondef(p.oid),chr(13),''))='b8ac3313e7af314b427d638c037a8697')
    OR NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid=current_id AND p.proowner='postgres'::regrole
        AND md5(replace(pg_get_functiondef(p.oid),chr(13),''))='dad21f3b88b63f8cd50bb41f39f50b2b')
    OR EXISTS (SELECT FROM pg_proc p,aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
        WHERE p.oid IN (old_id,current_id)
        AND (a.is_grantable OR (a.grantee NOT IN ('postgres'::regrole,'authenticated'::regrole)
          AND NOT (p.oid=old_id AND a.grantee='service_role'::regrole))))
    OR NOT has_function_privilege('authenticated',old_id,'EXECUTE')
    OR NOT has_function_privilege('authenticated',current_id,'EXECUTE') THEN
    RAISE EXCEPTION 'Cierre anual o permisos sin revisar';
  END IF;
  IF (legacy IS NULL) IS DISTINCT FROM (to_regprocedure('public.rls_auto_enable()') IS NULL)
      OR (legacy IS NOT NULL AND (
        (SELECT count(*) FROM pg_proc WHERE pronamespace=legacy)<>9
        OR to_regprocedure('erp_legacy.close_year_poliza_atomic(text,integer,jsonb,jsonb,boolean,jsonb,jsonb)') IS NULL
        OR EXISTS (SELECT FROM pg_depend d JOIN pg_proc p ON d.refobjid=p.oid
          WHERE d.refclassid='pg_proc'::regclass AND p.pronamespace=legacy)
      )) THEN
    RAISE EXCEPTION 'Verificar las nueve firmas y sus dependencias antes del cierre';
  END IF;
END $guard$;

-- Mantener el quinto parámetro opcional y la respuesta JSON. El motor autorizado
-- decide identidad, periodo, póliza y folio. Nunca eliminar un cierre para reintentarlo.
CREATE OR REPLACE FUNCTION public.close_year_poliza_atomic(
  p_company_id text, p_ejercicio integer, p_poliza jsonb, p_movements jsonb,
  p_switch_to_period_13 boolean DEFAULT true
) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $compat$
  SELECT public.erp_close_year(p_company_id,p_ejercicio,p_poliza,p_movements,
    coalesce(p_switch_to_period_13,true))
$compat$;
REVOKE EXECUTE ON FUNCTION public.close_year_poliza_atomic(text,integer,jsonb,jsonb,boolean)
  FROM PUBLIC,anon,authenticator,service_role;
GRANT EXECUTE ON FUNCTION public.close_year_poliza_atomic(text,integer,jsonb,jsonb,boolean)
  TO authenticated;
NOTIFY pgrst,'reload schema';
