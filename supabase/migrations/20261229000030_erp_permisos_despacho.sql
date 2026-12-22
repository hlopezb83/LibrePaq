-- Se conservan las políticas históricas, pero dejan de dar un segundo acceso
-- por organización a los roles de la API. No se migran miembros implícitamente.
DO $$
DECLARE
  signature text;
  total integer;
  item record;
BEGIN
  PERFORM set_config('search_path','public',true);
  select count(*),md5(string_agg(row(tablename,policyname,cmd,roles,permissive,qual,with_check)::text,E'\n' order by tablename collate "C",policyname collate "C")) INTO total,signature from (select tablename,policyname,cmd,roles,permissive,qual,with_check
 from pg_policies where schemaname='public' and tablename in ('polizas','accounts','bank_statement_matches','bank_statement_lines','cfdi_documents','companies','accounting_rules','fixed_assets','period_locks','poliza_movements','poliza_pedimentos','sat_download_requests','tax_parameters','third_parties','fiel_credentials')) p;
  IF total=78 AND signature='be96c5a89fc710f8c490a8dfb9c802ea' THEN
    RETURN; -- Instalación con una sola ruta.
  END IF;
  IF total<>135 OR signature IS DISTINCT FROM 'd43b810f5fddbf989a45c835b2ea846d' THEN
    RAISE EXCEPTION 'El catálogo de autorización cambió. Revisar antes de continuar';
  END IF;
  FOR item IN SELECT * FROM (select tablename,policyname,cmd,roles,permissive,qual,with_check
 from pg_policies where schemaname='public' and tablename in ('polizas','accounts','bank_statement_matches','bank_statement_lines','cfdi_documents','companies','accounting_rules','fixed_assets','period_locks','poliza_movements','poliza_pedimentos','sat_download_requests','tax_parameters','third_parties','fiel_credentials')) AS p
    WHERE policyname=tablename||'_'||lower(cmd)
  LOOP
    IF item.roles<>ARRAY['authenticated']::name[] OR item.permissive<>'PERMISSIVE'
      OR NOT EXISTS (SELECT FROM pg_policies q WHERE q.schemaname='public' AND q.tablename=item.tablename
        AND q.permissive='PERMISSIVE' AND q.policyname LIKE 'rls_%' AND q.cmd IN (item.cmd,'ALL')) THEN
      RAISE EXCEPTION 'Revisar política %',item.policyname;
    END IF;
    EXECUTE format('ALTER POLICY %I ON public.%I TO postgres',item.policyname,item.tablename);
  END LOOP;
END $$;

-- Un alta ordinaria nunca asigna un rol privilegiado a partir de metadatos del usuario.
CREATE OR REPLACE FUNCTION public.handle_new_user_profile() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path='' AS $$
DECLARE
  fullName text := coalesce(NEW.raw_user_meta_data->>'full_name',NEW.raw_user_meta_data->>'name',
    split_part(coalesce(NEW.email,''),'@',1));
  ws text := 'ws_'||left(NEW.id::text,8);
BEGIN
  IF current_setting('request.jwt.claim.role',true)='service_role' THEN
    ws:=coalesce(nullif(trim(NEW.raw_user_meta_data->>'workspace_id'),''),ws);
  END IF;
  INSERT INTO public.user_profiles(id,email,full_name,provider,is_superadmin,workspace_id,created_at,last_sign_in_at)
    VALUES(NEW.id::text,NEW.email,fullName,coalesce(NEW.raw_app_meta_data->>'provider','email'),false,
           ws,coalesce(NEW.created_at,now()),NEW.last_sign_in_at)
    ON CONFLICT(id) DO UPDATE SET last_sign_in_at=excluded.last_sign_in_at,
      workspace_id=coalesce(nullif(trim(public.user_profiles.workspace_id),''),excluded.workspace_id);
  INSERT INTO public.organizations(id,name,owner_user_id)
    VALUES(ws,coalesce(nullif(trim(NEW.raw_user_meta_data->>'workspace_name'),''),'Despacho '||fullName),NEW.id::text)
    ON CONFLICT(id) DO NOTHING;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.handle_new_user_profile() FROM PUBLIC,anon,authenticated;
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid='auth.users'::regclass AND tgname='on_auth_user_created') THEN
    CREATE TRIGGER on_auth_user_created AFTER INSERT OR UPDATE ON auth.users
      FOR EACH ROW EXECUTE FUNCTION public.handle_new_user_profile();
  ELSIF NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid='auth.users'::regclass AND tgname='on_auth_user_created'
    AND tgfoid='public.handle_new_user_profile()'::regprocedure AND tgenabled IN ('O','A') AND tgtype=21) THEN
    RAISE EXCEPTION 'El disparador de perfiles no corresponde al esperado';
  END IF;
END $$;
REVOKE TRUNCATE,REFERENCES,TRIGGER ON public.fiel_credentials FROM PUBLIC,anon,authenticated;

-- Homologar la ruta antigua de perfiles. Se conserva la protección de columnas privilegiadas.
DO $$
BEGIN
  IF EXISTS(SELECT FROM pg_policies WHERE schemaname='public' AND tablename='user_profiles'
            AND policyname='rls_user_profiles_insert') THEN
    ALTER POLICY "SuperAdmin y propio usuario leen user_profiles" ON public.user_profiles
      USING (id=(SELECT auth.uid())::text OR public.has_platform_access());
    ALTER POLICY rls_user_profiles_insert ON public.user_profiles WITH CHECK
      ((id=(SELECT auth.uid())::text AND NOT coalesce(is_superadmin,false)) OR public.is_platform_superadmin());
    ALTER POLICY rls_user_profiles_update ON public.user_profiles
      USING (id=(SELECT auth.uid())::text OR public.is_platform_superadmin())
      WITH CHECK ((id=(SELECT auth.uid())::text AND NOT coalesce(is_superadmin,false)) OR public.is_platform_superadmin());
    ALTER POLICY "Propio usuario actualiza su perfil y atribucion" ON public.user_profiles TO postgres;
  END IF;
END $$;
