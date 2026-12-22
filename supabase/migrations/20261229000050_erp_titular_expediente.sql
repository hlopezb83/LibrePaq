-- La verificación del despacho se realiza fuera de la aplicación. Nunca inferirla
-- por cantidad de empresas, correo, prefijo de usuario o una invitación propia.
DO $check$
BEGIN
  PERFORM set_config('search_path','public',true);
  IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid='public.fiscal_dossier_staff(text,text)'::regprocedure
    AND p.proowner='postgres'::regrole AND NOT p.prosecdef
    AND md5(replace(pg_get_functiondef(p.oid),chr(13),''))='4c0752e6278135b449ac57a0772f5e84')
  THEN RAISE EXCEPTION 'Revisar el contrato previo de autorización fiscal'; END IF;
END $check$;

CREATE TABLE public.fiscal_firms (
  workspace_id text PRIMARY KEY CHECK (btrim(workspace_id)<>''),
  owner_user_id text NOT NULL CHECK (btrim(owner_user_id)<>''),
  verified_at timestamptz NOT NULL DEFAULT now() CHECK (isfinite(verified_at)),
  verification_ref text NOT NULL CHECK (btrim(verification_ref)<>''),
  revoked_at timestamptz
);
CREATE TABLE public.fiscal_company_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL, company_id text NOT NULL,
  member_id text NOT NULL, user_id text NOT NULL,
  granted_by text NOT NULL CHECK (granted_by<>user_id),
  granted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  can_approve boolean NOT NULL,
  revoked_at timestamptz, revoked_by text
);
CREATE UNIQUE INDEX fiscal_company_grants_active ON public.fiscal_company_grants(workspace_id,company_id,member_id)
  WHERE revoked_at IS NULL;
CREATE INDEX fiscal_company_grants_member ON public.fiscal_company_grants(member_id) WHERE revoked_at IS NULL;
ALTER TABLE public.fiscal_firms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fiscal_company_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fiscal_firms,public.fiscal_company_grants FROM PUBLIC,anon,authenticated,service_role,authenticator;

CREATE FUNCTION public.fiscal_firm_owner(p_company text) RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $owner$
  SELECT f.owner_user_id FROM public.companies c
  JOIN public.organizations o ON o.id=c.organization_id AND o.owner_user_id=c.user_id
  JOIN public.fiscal_firms f ON f.workspace_id=o.id AND f.owner_user_id=o.owner_user_id
  JOIN public.user_profiles p ON p.id=f.owner_user_id
  WHERE c.id=p_company AND f.revoked_at IS NULL AND f.verified_at<=statement_timestamp()
    AND p.status='ACTIVO' AND NOT coalesce(p.is_superadmin,false) AND coalesce(p.platform_role,'NONE')='NONE'
$owner$;

-- La misma consulta determina qué se puede autorizar y qué se puede ejercer.
CREATE FUNCTION public.fiscal_firm_team(p_company text) RETURNS TABLE(
  member_id text, user_id text, can_approve boolean, authorized boolean, legacy boolean)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $team$
  WITH assignment AS (
    SELECT m.id mid,m.user_id uid,m.role,coalesce(a.role_override,m.role) effective,
      count(*) OVER (PARTITION BY m.user_id) memberships,
      CASE WHEN a.member_id IS NOT NULL THEN a.user_id IS NULL OR a.user_id=m.user_id
        ELSE m.access_scope='ALL_COMPANIES' AND NOT EXISTS (
          SELECT FROM public.company_member_access x WHERE x.member_id=m.id) END in_scope,
      g.id IS NOT NULL AS granted,g.can_approve review_granted,
      f.workspace_id IS NULL AND EXISTS (
        SELECT FROM public.fiscal_staff_accreditations s
        WHERE s.workspace_id=m.workspace_id AND s.user_id=m.user_id
          AND s.revoked_at IS NULL AND s.approved_at<=statement_timestamp()
          AND lower(s.approved_by) NOT IN (lower(m.user_id),lower(c.user_id))
      ) independent
    FROM public.companies c
    JOIN public.workspace_members m ON m.workspace_id=c.organization_id
    JOIN public.user_profiles p ON p.id=m.user_id AND p.status='ACTIVO'
      AND NOT coalesce(p.is_superadmin,false) AND coalesce(p.platform_role,'NONE')='NONE'
    LEFT JOIN public.company_member_access a ON a.member_id=m.id AND a.company_id=c.id
    LEFT JOIN public.fiscal_firms f ON f.workspace_id=m.workspace_id
    LEFT JOIN public.fiscal_company_grants g ON g.workspace_id=m.workspace_id AND g.company_id=c.id
      AND g.member_id=m.id AND g.user_id=m.user_id AND g.granted_by=c.user_id
      AND g.revoked_at IS NULL AND g.granted_at>=f.verified_at
    WHERE c.id=p_company AND m.status='ACTIVO'
  )
  SELECT mid,uid,effective IN ('SOCIO','CONTADOR') AND (independent OR
    (role IN ('SOCIO','CONTADOR') AND (NOT granted OR review_granted))),granted,independent
  FROM assignment WHERE memberships=1 AND in_scope AND role IN ('SOCIO','CONTADOR','AUXILIAR')
    AND effective IN ('SOCIO','CONTADOR','AUXILIAR')
$team$;

CREATE OR REPLACE FUNCTION public.fiscal_dossier_staff(p_company text,p_permission text)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $staff$
  WITH firm AS (SELECT public.fiscal_firm_owner(p_company) owner_id)
  SELECT public.lc_customer_actor() IS TRUE AND p_permission IN ('AUXILIAR','CONTADOR')
    AND public.has_company_role(p_company,p_permission) IS TRUE
    AND (coalesce(owner_id=auth.uid()::text,false) OR EXISTS (
      SELECT FROM public.fiscal_firm_team(p_company) t WHERE t.user_id=auth.uid()::text
        AND (t.legacy OR (owner_id IS NOT NULL AND t.authorized))
        AND (p_permission='AUXILIAR' OR t.can_approve)
    ))
  FROM firm
$staff$;

-- Una nueva invitación, otra identidad o cambios de ámbito no heredan la autorización.
CREATE FUNCTION public.fiscal_expire_grants() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $expire$
BEGIN
  IF TG_TABLE_NAME='workspace_members' THEN
    IF TG_OP='UPDATE' AND (OLD.id,OLD.user_id,OLD.email,OLD.workspace_id,OLD.status,OLD.role,OLD.access_scope)
      IS NOT DISTINCT FROM (NEW.id,NEW.user_id,NEW.email,NEW.workspace_id,NEW.status,NEW.role,NEW.access_scope)
      THEN RETURN NULL; END IF;
    UPDATE public.fiscal_company_grants SET revoked_at=clock_timestamp(),revoked_by=auth.uid()::text
      WHERE member_id=OLD.id AND revoked_at IS NULL;
  ELSE
    IF TG_OP='UPDATE' AND (OLD.user_id,OLD.member_id,OLD.company_id,OLD.role_override)
      IS NOT DISTINCT FROM (NEW.user_id,NEW.member_id,NEW.company_id,NEW.role_override)
      THEN RETURN NULL; END IF;
    UPDATE public.fiscal_company_grants g SET revoked_at=clock_timestamp(),revoked_by=auth.uid()::text
      WHERE revoked_at IS NULL AND ((member_id=OLD.member_id AND company_id=OLD.company_id)
        OR (member_id=NEW.member_id AND (company_id=NEW.company_id OR NOT EXISTS (
          SELECT FROM public.company_member_access a WHERE a.member_id=g.member_id AND a.company_id=g.company_id))));
  END IF;
  RETURN NULL;
END $expire$;
CREATE TRIGGER fiscal_expire_member AFTER DELETE OR UPDATE OF id,user_id,email,workspace_id,status,role,access_scope
  ON public.workspace_members FOR EACH ROW EXECUTE FUNCTION public.fiscal_expire_grants();
CREATE TRIGGER fiscal_expire_scope AFTER INSERT OR UPDATE OR DELETE
  ON public.company_member_access FOR EACH ROW EXECUTE FUNCTION public.fiscal_expire_grants();

CREATE FUNCTION public.fiscal_manage_staff(p_company text,p_member text,p_user text,p_allow boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $manage$
DECLARE
  actor text:=auth.uid()::text;
  ws text;
  review boolean;
BEGIN
  IF public.lc_customer_actor() IS NOT TRUE OR public.has_company_role(p_company,'CONTADOR') IS NOT TRUE THEN
    RAISE EXCEPTION 'Se requiere al titular del despacho' USING ERRCODE='42501';
  END IF;
  SELECT c.organization_id INTO ws FROM public.companies c WHERE c.id=p_company AND c.user_id=actor;
  IF ws IS NULL OR public.fiscal_firm_owner(p_company) IS DISTINCT FROM actor THEN
    IF ws IS NOT NULL AND p_allow IS NULL AND p_member IS NULL AND p_user IS NULL THEN
      RETURN jsonb_build_object('verified',false,'members','[]'::jsonb);
    END IF;
    RAISE EXCEPTION 'Se requiere al titular de un despacho verificado' USING ERRCODE='42501';
  END IF;
  IF p_allow IS NOT NULL THEN
    PERFORM FROM public.workspace_members m WHERE m.id=p_member AND m.workspace_id=ws
      AND m.user_id=p_user AND m.user_id<>actor FOR UPDATE;
    IF NOT FOUND OR public.fiscal_firm_owner(p_company) IS DISTINCT FROM actor THEN
      RAISE EXCEPTION 'Verifique la asignación del colaborador' USING ERRCODE='42501';
    END IF;
    IF p_allow THEN
      SELECT t.can_approve INTO review FROM public.fiscal_firm_team(p_company) t
        WHERE t.member_id=p_member AND t.user_id=p_user;
      IF NOT FOUND THEN RAISE EXCEPTION 'El colaborador no tiene acceso vigente' USING ERRCODE='42501'; END IF;
      UPDATE public.fiscal_company_grants SET revoked_at=clock_timestamp(),revoked_by=actor
        WHERE workspace_id=ws AND company_id=p_company AND member_id=p_member AND revoked_at IS NULL
          AND granted_at<(SELECT verified_at FROM public.fiscal_firms WHERE workspace_id=ws);
      INSERT INTO public.fiscal_company_grants(workspace_id,company_id,member_id,user_id,granted_by,can_approve)
        VALUES (ws,p_company,p_member,p_user,actor,review) ON CONFLICT DO NOTHING;
    ELSE
      UPDATE public.fiscal_company_grants SET revoked_at=clock_timestamp(),revoked_by=actor
        WHERE workspace_id=ws AND company_id=p_company AND member_id=p_member AND user_id=p_user AND revoked_at IS NULL;
    END IF;
  ELSIF p_member IS NOT NULL OR p_user IS NOT NULL THEN
    RAISE EXCEPTION 'Solicitud incompleta' USING ERRCODE='22023';
  END IF;
  RETURN jsonb_build_object('verified',true,'members',coalesce((
    SELECT jsonb_agg(jsonb_build_object('id',t.member_id,'userId',t.user_id,
      'canApprove',t.can_approve,'authorized',t.authorized) ORDER BY t.member_id)
    FROM public.fiscal_firm_team(p_company) t WHERE t.user_id<>actor
  ),'[]'::jsonb));
END $manage$;
REVOKE ALL ON FUNCTION public.fiscal_dossier_staff(text,text),public.fiscal_firm_owner(text),
  public.fiscal_firm_team(text),public.fiscal_expire_grants(),public.fiscal_manage_staff(text,text,text,boolean)
  FROM PUBLIC,anon,authenticated,service_role,authenticator;
GRANT EXECUTE ON FUNCTION public.fiscal_manage_staff(text,text,text,boolean) TO authenticated;
NOTIFY pgrst,'reload schema';
