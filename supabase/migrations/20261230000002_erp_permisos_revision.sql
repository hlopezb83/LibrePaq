-- Vista previa de los permisos de la sesión. La decisión final se revalida al ejecutar cada RPC.
CREATE FUNCTION public.erp27_access(p_company text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $cap$
 WITH permitted AS (
   SELECT public.lc_customer_actor() IS TRUE
      AND public.has_company_role(p_company,'AUXILIAR') IS TRUE AS allowed,
      EXISTS(SELECT FROM public.erp27_pilot p WHERE p.company_id=p_company) AS active
 )
 SELECT jsonb_build_object('bank',allowed AND active,
   'review',allowed AND active AND public.fiscal_dossier_staff(p_company,'CONTADOR') IS TRUE,
   'legacy',allowed AND NOT active)
 FROM permitted
$cap$;
REVOKE ALL ON FUNCTION public.erp27_access(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.erp27_access(text) TO authenticated;
NOTIFY pgrst,'reload schema';
