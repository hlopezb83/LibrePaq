-- La propiedad de la empresa no es prueba de pertenencia al despacho.
-- Solo fiscal_dossier puede usar este auxiliar, con los permisos de su propietario.
CREATE FUNCTION public.fiscal_dossier_staff(p_company text, p_permission text)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $staff$
  WITH assigned AS (
    SELECT m.role, coalesce(a.role_override,m.role) AS effective_role,
      CASE WHEN a.member_id IS NOT NULL THEN a.user_id IS NULL OR a.user_id=m.user_id
        ELSE m.access_scope='ALL_COMPANIES' AND NOT EXISTS (
          SELECT FROM public.company_member_access x WHERE x.member_id=m.id
        ) END AS in_scope
    FROM public.companies c
    JOIN public.workspace_members m ON m.workspace_id=c.organization_id
    LEFT JOIN public.company_member_access a ON a.member_id=m.id AND a.company_id=c.id
    WHERE c.id=p_company AND m.status='ACTIVO' AND m.user_id=auth.uid()::text
  )
  SELECT public.lc_customer_actor() IS TRUE
    AND EXISTS (SELECT FROM public.user_profiles WHERE id=auth.uid()::text AND status='ACTIVO')
    AND public.has_company_role(p_company,p_permission) IS TRUE
    AND count(*)=1 AND bool_and(in_scope IS TRUE AND role IN ('SOCIO','CONTADOR','AUXILIAR')
      AND CASE p_permission
        WHEN 'AUXILIAR' THEN effective_role IN ('SOCIO','CONTADOR','AUXILIAR')
        WHEN 'CONTADOR' THEN effective_role IN ('SOCIO','CONTADOR')
        ELSE false END) IS TRUE
  FROM assigned
$staff$;
REVOKE ALL ON FUNCTION public.fiscal_dossier_staff(text,text)
  FROM PUBLIC,anon,authenticated,authenticator,service_role;

-- Conservar el motor, las validaciones y las proyecciones de la 27. Revisar la
-- asignación al entrar y después del bloqueo, antes de una carga o aprobación.
DO $guard$
DECLARE
  fn oid:=to_regprocedure('public.fiscal_dossier(text,integer,jsonb)');
  ddl text;
BEGIN
  PERFORM set_config('search_path','public',true);
  IF NOT EXISTS (SELECT FROM pg_proc WHERE oid=fn AND proowner=current_user::regrole
      AND proowner IN ('postgres'::regrole,'supabase_admin'::regrole)
      AND prosecdef AND md5(replace(pg_get_functiondef(oid),chr(13),''))='fcf1f3ff07323bbec6c957ffd8de3b4d')
    OR NOT has_function_privilege('authenticated',fn,'EXECUTE')
    OR EXISTS (SELECT FROM pg_proc p,aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
        WHERE p.oid=fn AND (a.is_grantable OR a.grantee NOT IN (p.proowner,'postgres'::regrole,'authenticated'::regrole))) THEN
    RAISE EXCEPTION 'Contrato del expediente sin revisar';
  END IF;
  ddl:=replace(pg_get_functiondef(fn),chr(13),'');
  IF cardinality(string_to_array(ddl,'public.has_company_role('))<>4 THEN
    RAISE EXCEPTION 'Cambió la ruta de autorización del expediente';
  END IF;
  EXECUTE replace(ddl,'public.has_company_role(','public.fiscal_dossier_staff(');
END $guard$;
NOTIFY pgrst,'reload schema';
