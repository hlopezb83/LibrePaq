-- Solo aceptar los dos inventarios revisados. La prueba de CI y el ensayo
-- de réplica verifican de nuevo el catálogo de destino y las rutas efectivas.
DO $$
DECLARE
  signature text;
  old_rule record;
  retired integer := 0;
BEGIN
  PERFORM set_config('search_path','public',true);
  SELECT (SELECT md5(string_agg(jsonb_build_array(tablename,policyname,cmd,roles,permissive,qual,with_check)::text,E'\n'
    ORDER BY tablename COLLATE "C",policyname COLLATE "C"))
  FROM pg_policies WHERE schemaname='public' AND tablename IN
    ('polizas','accounts','bank_statement_matches','bank_statement_lines','cfdi_documents','companies',
     'accounting_rules','fixed_assets','period_locks','poliza_movements','poliza_pedimentos','sat_download_requests',
     'tax_parameters','third_parties','fiel_credentials','organizations','organization_invitations','organization_members',
     'user_profiles','platform_broadcasts','sat_efos_69b','tax_parameters_history','audit_logs')) INTO signature;
  IF signature='de2811b55f2d18440ff47b81b076ed15' THEN
    -- 57 políticas ya limitadas a postgres y 29 de las rutas anteriores.
    FOR old_rule IN SELECT tablename,policyname FROM pg_policies WHERE schemaname='public'
      AND ((tablename IN ('polizas','accounts','bank_statement_matches','bank_statement_lines','cfdi_documents',
        'companies','accounting_rules','fixed_assets','period_locks','poliza_movements','poliza_pedimentos',
        'sat_download_requests','tax_parameters','third_parties','fiel_credentials') AND roles='{postgres}'
        AND policyname=tablename||'_'||lower(cmd))
      OR (tablename IN ('audit_logs','platform_broadcasts','sat_efos_69b','tax_parameters_history','user_profiles')
          AND policyname=tablename||'_'||lower(cmd))
      OR (tablename='organizations' AND policyname='org_'||lower(cmd))
      OR (tablename='organization_members' AND policyname='org_members_'||lower(cmd))
      OR (tablename='organization_invitations' AND policyname='org_invites_'||lower(cmd)))
    LOOP
      EXECUTE format('DROP POLICY %I ON public.%I',old_rule.policyname,old_rule.tablename);
      retired:=retired+1;
    END LOOP;
    IF retired<>86 THEN RAISE EXCEPTION 'Inventario incompleto de políticas heredadas'; END IF;
  ELSIF signature='ece65702d6295ecb3b1db74663e0cdc8' THEN
    DROP POLICY "Propio usuario actualiza su perfil y atribucion" ON public.user_profiles;
    DROP POLICY rls_user_profiles_insert ON public.user_profiles;
    DROP POLICY rls_user_profiles_update ON public.user_profiles;
  ELSE
    RAISE EXCEPTION 'Las políticas de acceso cambiaron. Detener la conciliación';
  END IF;
END $$;

-- El alta de GoTrue y el trigger de columnas de perfil siguen vigentes.
CREATE POLICY rls_user_profiles_insert ON public.user_profiles FOR INSERT TO authenticated
  WITH CHECK ((id=(SELECT auth.uid())::text AND NOT is_superadmin AND platform_role='NONE'
    AND status='ACTIVO') OR public.is_platform_superadmin());
CREATE POLICY rls_user_profiles_update ON public.user_profiles FOR UPDATE TO authenticated
  USING (id=(SELECT auth.uid())::text AND status='ACTIVO')
  WITH CHECK (id=(SELECT auth.uid())::text AND NOT is_superadmin AND status='ACTIVO');
-- El superadministrador mantiene su política específica. La membresía de una
-- organización no sustituye los permisos de cada empresa ni los de e.firma.
ALTER POLICY rls_organizations_select ON public.organizations USING (
  owner_user_id=(SELECT auth.uid())::text OR public.is_workspace_socio(organizations.id)
  OR public.has_platform_access() OR EXISTS (
    SELECT FROM public.workspace_members wm WHERE wm.workspace_id=organizations.id AND wm.status='ACTIVO'
      AND (wm.user_id=(SELECT auth.uid())::text OR (wm.user_id IS NULL AND
        nullif(lower((SELECT auth.jwt())->>'email'),'')=lower(wm.email)))
  )
);
ALTER POLICY rls_platform_broadcasts_select ON public.platform_broadcasts USING (
  (active AND (starts_at IS NULL OR starts_at<=now()) AND (expires_at IS NULL OR expires_at>now()))
  OR (SELECT public.is_platform_superadmin())
);
REVOKE ALL ON public.sat_efos_69b,public.platform_broadcasts,public.organizations,public.user_profiles
  FROM PUBLIC,anon;
REVOKE TRUNCATE,TRIGGER,REFERENCES ON public.organizations,public.platform_broadcasts,public.user_profiles
  FROM authenticated;
REVOKE INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES ON public.sat_efos_69b FROM authenticated;

-- Solo el personal asignado al cliente puede consultar metadatos de e.firma.
-- Las columnas privadas continúan fuera del permiso SELECT.
CREATE POLICY erp_fiel_despacho ON public.fiel_credentials AS RESTRICTIVE FOR SELECT TO authenticated
  USING (public.lc_customer_actor() AND public.has_company_role(company_id,'AUXILIAR'));
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_attribute a WHERE a.attrelid='public.fiel_credentials'::regclass
    AND a.attname IN ('key_base64','private_key_pem','encryption_version') AND NOT a.attisdropped
    AND (has_column_privilege('authenticated',a.attrelid,a.attnum,'SELECT')
      OR has_column_privilege('anon',a.attrelid,a.attnum,'SELECT'))) THEN
    RAISE EXCEPTION 'Privilegios de e.firma incompatibles';
  END IF;
END $$;
