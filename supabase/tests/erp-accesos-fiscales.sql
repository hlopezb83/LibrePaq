-- Contenedor local. Perfiles, fechas y contenido de prueba sin un certificado utilizable.
BEGIN;
DO $guard$
DECLARE
  legacy oid:=to_regnamespace('erp_legacy');
  who text;
BEGIN
  IF EXISTS (SELECT FROM pg_proc WHERE pronamespace='public'::regnamespace
    AND proname IN ('accept_organization_invitation','import_sat_69b_batch',
      'is_org_member','role_rank','update_poliza_atomic','upsert_demo_fiel_credentials',
      'user_can_write_company','user_has_company_access'))
    OR (SELECT count(*) FROM pg_proc WHERE pronamespace='public'::regnamespace
         AND proname='close_year_poliza_atomic')<>1
    OR to_regprocedure('public.close_year_poliza_atomic(text,integer,jsonb,jsonb,boolean)') IS NULL
    OR to_regprocedure('public.erp_close_year(text,integer,jsonb,jsonb,boolean)') IS NULL THEN
    RAISE EXCEPTION 'Catálogo de RPC inesperado';
  END IF;
  IF legacy IS NOT NULL AND ((SELECT count(*) FROM pg_proc WHERE pronamespace=legacy)<>9
     OR NOT EXISTS (SELECT FROM pg_event_trigger WHERE evtname='ensure_rls'
          AND evtfoid=to_regprocedure('public.rls_auto_enable()') AND evtenabled IN ('O','A'))) THEN
    RAISE EXCEPTION 'Se alteró la función de plataforma o faltan definiciones retiradas';
  END IF;
  FOREACH who IN ARRAY ARRAY['anon','authenticated','service_role','authenticator'] LOOP
    IF legacy IS NOT NULL AND (has_schema_privilege(who,legacy,'USAGE,CREATE') OR
      EXISTS(SELECT FROM pg_proc WHERE pronamespace=legacy AND has_function_privilege(who,oid,'EXECUTE'))) THEN
      RAISE EXCEPTION 'La API tiene permisos heredados';
    END IF;
  END LOOP;
  IF has_table_privilege('anon','public.sat_efos_69b','SELECT') OR
      has_table_privilege('authenticated','public.sat_efos_69b','INSERT,UPDATE,DELETE,TRUNCATE') OR
      has_column_privilege('authenticated','public.fiel_credentials','private_key_pem','SELECT') OR
      has_column_privilege('authenticated','public.fiel_credentials','key_base64','SELECT') OR
      has_column_privilege('authenticated','public.fiel_credentials','encryption_version','SELECT') THEN
    RAISE EXCEPTION 'Permisos fiscales incorrectos';
  END IF;
END $guard$;

DO $test$
DECLARE
  owner_id uuid:=gen_random_uuid();
  staff uuid:=gen_random_uuid();
  outsider uuid:=gen_random_uuid();
  ws text:='ws_'||left(owner_id::text,8);
  who uuid;
  identifier text:='perm-'||owner_id;
  claims jsonb;
BEGIN
  INSERT INTO auth.users(id,email) SELECT id,id||'@example.test' FROM unnest(ARRAY[owner_id,staff,outsider]) id;
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(identifier,owner_id,ws,'Ensayo','AAA010101AAA','601','64000');
  INSERT INTO public.workspace_members(id,workspace_id,user_id,email,role,status,invited_by,access_scope)
    VALUES ('real-member',ws,staff,staff||'@example.test','AUXILIAR','ACTIVO',owner_id,'ALL_COMPANIES');
  INSERT INTO public.organization_members(id,organization_id,user_id,email,role,status,invited_by)
    VALUES('old-member',ws,outsider,outsider||'@example.test','SOCIO','ACTIVE',owner_id);
  INSERT INTO public.platform_broadcasts(id,title,message,type,starts_at,expires_at)
    VALUES('scope-expired','A','Prueba','info',now()-interval '2 days',now()-interval '1 day'),
          ('scope-future','B','Prueba','info',now()+interval '1 day',NULL),
          ('scope-current','C','Prueba','info',now()-interval '1 day',NULL);
  INSERT INTO public.fiel_credentials(company_id,rfc_titular,nombre_titular,numero_serie,valid_from,valid_to,
    sha1_fingerprint,cer_base64,key_base64,private_key_pem,has_private_key,encryption_version)
    VALUES(identifier,'AAA010101AAA','Ejemplo','000','2026-01-01','2026-12-31','qa','qa','qa',
      'ENC:v1:AAAAAAAAAAAAAAAA:AAAA',true,'aes-256-gcm-v1');
  BEGIN
    UPDATE public.fiel_credentials SET encryption_version='plaintext' WHERE company_id=identifier;
    RAISE EXCEPTION 'Versión sin cifrado admitida';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    UPDATE public.fiel_credentials SET private_key_pem='sin formato' WHERE company_id=identifier;
    RAISE EXCEPTION 'Formato no reconocido admitido';
  EXCEPTION WHEN check_violation THEN NULL; END;
  FOREACH who IN ARRAY ARRAY[owner_id,staff,outsider] LOOP
    claims:=jsonb_build_object('role','authenticated','sub',who,'email',who||'@example.test');
    PERFORM set_config('request.jwt.claims',claims::text,true);
    SET LOCAL ROLE authenticated;
    IF (EXISTS (SELECT 1 FROM public.organizations WHERE id=ws)) IS DISTINCT FROM (who<>outsider)
      OR (EXISTS (SELECT company_id FROM public.fiel_credentials WHERE company_id=identifier)) IS DISTINCT FROM (who<>outsider)
      OR (EXISTS (SELECT 1 FROM public.companies WHERE id=identifier)) IS DISTINCT FROM (who<>outsider)
      OR (SELECT array_agg(id) FROM public.platform_broadcasts WHERE id LIKE 'scope-%')
        IS DISTINCT FROM ARRAY['scope-current']::text[] THEN
      RAISE EXCEPTION 'Acceso de empresa, organización, e.firma o avisos incorrecto';
    END IF;
    RESET ROLE;
  END LOOP;
  PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
  UPDATE public.user_profiles SET status='SUSPENDIDO',platform_role='SUPERADMIN' WHERE id=staff::text;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',staff)::text,true);
  SET LOCAL ROLE authenticated;
  IF public.get_platform_role()<>'NONE' OR NOT public.is_user_suspended()
    OR EXISTS (SELECT FROM public.organizations WHERE id=ws)
    OR EXISTS (SELECT company_id FROM public.fiel_credentials WHERE company_id=identifier)
    OR EXISTS (SELECT FROM public.platform_broadcasts WHERE id LIKE 'scope-%') THEN
    RAISE EXCEPTION 'El perfil suspendido conserva permisos';
  END IF;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',gen_random_uuid())::text,true);
  IF public.lc_customer_actor() OR public.get_platform_role()<>'NONE' THEN
    RAISE EXCEPTION 'Identidad sin perfil admitida'; END IF;
  RESET ROLE;
END $test$;
ROLLBACK;
