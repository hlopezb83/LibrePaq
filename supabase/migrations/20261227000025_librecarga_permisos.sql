-- La sesión de soporte y el rol operativo se comprueban en el servidor.
-- No alteramos has_company_role, que se comparte con los demás módulos.
CREATE TABLE public.lc_support_sessions (
  actor uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  auth_session uuid NOT NULL,
  company_id text NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (actor,auth_session)
);
ALTER TABLE public.lc_support_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lc_support_sessions FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.lc_support_session(p_action text,p_company text DEFAULT NULL)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  uid uuid:=auth.uid();
  sid uuid:=nullif(auth.jwt()->>'session_id','')::uuid;
  previous text;
  target text;
  what text;
BEGIN
  IF uid IS NULL OR sid IS NULL OR public.is_user_suspended() OR
    public.get_platform_role() NOT IN ('SUPERADMIN','SUPPORT_READONLY') THEN RAISE EXCEPTION 'LC_FORBIDDEN'; END IF;
  -- Serializa también las acciones administrativas de la misma sesión de Auth.
  PERFORM pg_advisory_xact_lock(hashtextextended(sid::text,21));
  SELECT company_id INTO previous FROM public.lc_support_sessions WHERE actor=uid AND auth_session=sid;
  IF p_action='status' THEN RETURN previous; END IF;
  IF p_action='start' THEN
    IF previous=p_company THEN RETURN previous; END IF;
    IF previous IS NOT NULL THEN RAISE EXCEPTION 'LC_SUPPORT_ACTIVE'; END IF;
    IF NOT EXISTS (SELECT FROM public.companies WHERE id=p_company) THEN RAISE EXCEPTION 'LC_INVALID_REQUEST'; END IF;
    INSERT INTO public.lc_support_sessions(actor,auth_session,company_id) VALUES(uid,sid,p_company);
    target:=p_company;
    what:='START_SUPPORT_IMPERSONATION';
  ELSIF p_action='end' THEN
    IF previous IS NULL THEN RETURN NULL; END IF;
    IF p_company IS NOT NULL AND previous<>p_company THEN RAISE EXCEPTION 'LC_SUPPORT_ACTIVE'; END IF;
    DELETE FROM public.lc_support_sessions WHERE actor=uid AND auth_session=sid;
    target:=previous;
    what:='END_SUPPORT_IMPERSONATION';
  ELSE RAISE EXCEPTION 'LC_INVALID_REQUEST';
  END IF;
  INSERT INTO public.admin_audit_logs(id,actor_user_id,actor_email,action,target_type,target_id)
    VALUES(gen_random_uuid()::text,uid::text,coalesce(auth.jwt()->>'email',''),what,'company',target);
  RETURN CASE WHEN p_action='start' THEN target END;
END $$;
REVOKE ALL ON FUNCTION public.lc_support_session(text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.lc_support_session(text,text) TO authenticated;

-- La cuenta técnica se mantiene separada aun si también es propietaria del despacho.
CREATE FUNCTION public.lc_customer_actor() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT auth.uid() IS NOT NULL AND NOT public.is_user_suspended()
    AND public.get_platform_role()='NONE'
    AND NOT EXISTS (SELECT FROM public.lc_support_sessions
      WHERE actor=auth.uid() AND auth_session::text=auth.jwt()->>'session_id')
$$;
REVOKE ALL ON FUNCTION public.lc_customer_actor() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.lc_customer_actor() TO authenticated;

-- Se acumulan con las políticas por empresa y con la activación opcional.
-- La Bóveda conserva los PDF históricos del cliente después de desactivar.
DO $policies$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['lc_links','lc_proposals','lc_changes','lc_mappings','lc_shipments',
    'lc_foreign_currency','lc_pdf_files','lc_concept_log'] LOOP
    EXECUTE format('CREATE POLICY lc_customer_only ON public.%I AS RESTRICTIVE FOR ALL TO authenticated
      USING ((SELECT public.lc_customer_actor())) WITH CHECK ((SELECT public.lc_customer_actor()))',relation);
  END LOOP;
END $policies$;
CREATE POLICY lc_customer_files ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
  USING (bucket_id<>'librecarga-pdf' OR EXISTS (
    SELECT FROM public.lc_pdf_files f WHERE f.object_name=storage.objects.name
      AND public.has_company_role(f.company_id,'CONTADOR')
  ));

-- Las rutinas privadas preservan los controles existentes, la identidad del
-- contador y la atomicidad de revisión. No se exponen como RPC alternativas.
ALTER FUNCTION public.lc_review(text,uuid,text,text,jsonb,jsonb,jsonb) RENAME TO lc_customer_review;
ALTER FUNCTION public.lc_review_context(text,uuid) RENAME TO lc_customer_context;
ALTER FUNCTION public.lc_change_concept(text,text,text,text) RENAME TO lc_customer_concept;
REVOKE ALL ON FUNCTION public.lc_customer_review(text,uuid,text,text,jsonb,jsonb,jsonb),
  public.lc_customer_context(text,uuid),public.lc_customer_concept(text,text,text,text)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.lc_review(p_company text,p_event uuid,p_action text,p_reason text,
  p_poliza jsonb,p_movements jsonb,p_cfdi jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT public.lc_customer_actor() THEN RAISE EXCEPTION 'LC_FORBIDDEN'; END IF;
  RETURN public.lc_customer_review(p_company,p_event,p_action,p_reason,p_poliza,p_movements,p_cfdi);
END $$;
CREATE FUNCTION public.lc_review_context(p_company text,p_event uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT public.lc_customer_actor() THEN RAISE EXCEPTION 'LC_FORBIDDEN'; END IF;
  RETURN public.lc_customer_context(p_company,p_event);
END $$;
CREATE FUNCTION public.lc_change_concept(p_company text,p_poliza text,p_previous text,p_concept text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT public.lc_customer_actor() THEN RAISE EXCEPTION 'LC_FORBIDDEN'; END IF;
  RETURN public.lc_customer_concept(p_company,p_poliza,p_previous,p_concept);
END $$;
REVOKE ALL ON FUNCTION public.lc_review(text,uuid,text,text,jsonb,jsonb,jsonb),
  public.lc_review_context(text,uuid),public.lc_change_concept(text,text,text,text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.lc_review(text,uuid,text,text,jsonb,jsonb,jsonb),
  public.lc_review_context(text,uuid),public.lc_change_concept(text,text,text,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.lc_set_enabled(p_company text,p_enabled boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE previous boolean;
BEGIN
  IF p_enabled IS NULL OR NOT public.lc_customer_actor() OR NOT public.has_company_role(p_company,'SOCIO')
    THEN RAISE EXCEPTION 'LC_FORBIDDEN'; END IF;
  SELECT librecarga_enabled INTO previous FROM public.companies WHERE id=p_company FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_FORBIDDEN'; END IF;
  IF previous=p_enabled THEN RETURN previous; END IF;
  IF NOT p_enabled THEN PERFORM public.lc_revoke(p_company); END IF;
  UPDATE public.companies SET librecarga_enabled=p_enabled WHERE id=p_company;
  INSERT INTO public.lc_changes(company_id,status)
    VALUES(p_company,CASE WHEN p_enabled THEN 'enabled' ELSE 'disabled' END);
  RETURN p_enabled;
END $$;

CREATE OR REPLACE FUNCTION public.lc_guard_setting() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.librecarga_enabled THEN RAISE EXCEPTION 'LC_USE_SETTINGS'; END IF;
  ELSIF NEW.librecarga_enabled IS DISTINCT FROM OLD.librecarga_enabled AND (
    current_user<>pg_get_userbyid((SELECT proowner FROM pg_proc WHERE oid='public.lc_set_enabled(text,boolean)'::regprocedure))
    OR NOT public.lc_customer_actor() OR NOT public.has_company_role(OLD.id,'SOCIO')
  ) THEN RAISE EXCEPTION 'LC_USE_SETTINGS';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.lc_issue_code(p_company text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE code text:=replace(gen_random_uuid()::text,'-','');
BEGIN
  IF NOT public.lc_customer_actor() OR NOT public.has_company_role(p_company,'SOCIO')
    THEN RAISE EXCEPTION 'LC_FORBIDDEN'; END IF;
  IF EXISTS (SELECT FROM public.lc_links WHERE company_id=p_company AND active) THEN
    RAISE EXCEPTION 'LC_ALREADY_CONNECTED';
  END IF;
  INSERT INTO public.lc_codes VALUES(p_company,encode(sha256(convert_to(code,'UTF8')),'hex'),auth.uid(),now()+interval '10 minutes')
    ON CONFLICT(company_id) DO UPDATE SET code_hash=excluded.code_hash,issued_by=excluded.issued_by,expires_at=excluded.expires_at;
  RETURN code;
END $$;

-- La única revocación del servidor es la del origen autorizado por su credencial.
CREATE OR REPLACE FUNCTION public.lc_revoke(p_company text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
    AND (NOT public.lc_customer_actor() OR NOT public.has_company_role(p_company,'SOCIO')) THEN
    RAISE EXCEPTION 'LC_FORBIDDEN';
  END IF;
  DELETE FROM public.lc_codes WHERE company_id=p_company;
  UPDATE public.lc_links SET active=false,revoked_at=now() WHERE company_id=p_company AND active;
  IF FOUND THEN INSERT INTO public.lc_changes(company_id,status) VALUES(p_company,'revoked'); END IF;
END $$;
NOTIFY pgrst,'reload schema';
