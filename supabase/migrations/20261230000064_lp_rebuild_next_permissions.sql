-- Autorizaciones expresas por apertura. No se copian permisos al cerrar
-- ni se exige un permiso anual para administrar el primer acceso del titular.
CREATE TABLE public.rebuild_next_access_events(
 company_id text NOT NULL, fiscal_year integer NOT NULL, book uuid NOT NULL, generation integer NOT NULL,
 revision integer NOT NULL CHECK(revision>0), request uuid NOT NULL, signed_by uuid NOT NULL, actor uuid NOT NULL,
 previous text NOT NULL CHECK(previous IN ('none','read','prepare','review')),
 permission text NOT NULL CHECK(permission IN ('none','read','prepare','review') AND permission<>previous),
 grant_id uuid, recorded timestamptz NOT NULL DEFAULT clock_timestamp(),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 12 AND 400),
 payload jsonb NOT NULL, receipt jsonb NOT NULL,
 PRIMARY KEY(company_id,fiscal_year,revision), UNIQUE(company_id,request)
);
ALTER TABLE public.rebuild_next_access_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rebuild_next_access_events FROM PUBLIC,anon,authenticated,authenticator,service_role;
CREATE TRIGGER rebuild_next_access_keep BEFORE UPDATE OR DELETE OR TRUNCATE ON public.rebuild_next_access_events
 FOR EACH STATEMENT EXECUTE FUNCTION public.rebuild_next_guard();

-- Revocar la acreditación de la persona también cancela sus permisos anuales
-- administrados con esa acreditación. Reinvitarla no reactiva los permisos.
CREATE FUNCTION public.rebuild_next_expire_access() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF OLD.revoked_at IS NOT NULL OR (TG_OP='UPDATE' AND NEW.revoked_at IS NULL
    AND (NEW.id,NEW.user_id,NEW.workspace_id,NEW.member_id,NEW.company_id,NEW.granted_at,NEW.granted_by,NEW.can_approve)
     IS NOT DISTINCT FROM (OLD.id,OLD.user_id,OLD.workspace_id,OLD.member_id,OLD.company_id,OLD.granted_at,OLD.granted_by,OLD.can_approve))
   THEN RETURN NULL; END IF;
 DELETE FROM public.rebuild_access a USING public.rebuild_next_access_events e
   WHERE e.grant_id=OLD.id AND a.company_id=OLD.company_id AND a.actor::text=OLD.user_id
     AND e.company_id=a.company_id AND e.fiscal_year=a.fiscal_year AND e.actor=a.actor AND e.permission=a.permission
     AND NOT EXISTS(SELECT FROM public.rebuild_next_access_events n WHERE n.company_id=e.company_id
       AND n.fiscal_year=e.fiscal_year AND n.actor=e.actor AND n.revision>e.revision);
 RETURN NULL;
END $$;
CREATE TRIGGER rebuild_next_expire_access AFTER UPDATE OR DELETE ON public.fiscal_company_grants
 FOR EACH ROW EXECUTE FUNCTION public.rebuild_next_expire_access();

CREATE FUNCTION public.rebuild_next_access_members(co text,yr int,holder uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH allowed AS (
    SELECT holder AS uid,'Titular del despacho' AS label,true AS principal,true AS reviewer,NULL::uuid AS grant_id
    UNION ALL
    SELECT t.user_id::uuid,m.email,false,t.can_approve,g.id
    FROM public.fiscal_firm_team(co) t
    JOIN public.companies c ON c.id=co AND c.user_id=holder::text
    JOIN public.workspace_members m ON m.id=t.member_id AND m.user_id=t.user_id AND m.workspace_id=c.organization_id
    JOIN public.fiscal_company_grants g ON g.company_id=c.id AND g.workspace_id=c.organization_id
      AND g.member_id=m.id AND g.user_id=t.user_id AND g.granted_by=holder::text
      AND g.revoked_at IS NULL AND g.granted_at<=clock_timestamp()
    WHERE t.authorized AND t.user_id<>holder::text AND t.user_id ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
 ), scoped AS (
    SELECT * FROM public.rebuild_access WHERE company_id=co AND fiscal_year=yr
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('actor',coalesce(t.uid,a.actor),'owner',coalesce(t.principal,false),
    'label',coalesce(nullif(btrim(t.label),''),'Acceso anterior · '||a.actor::text),
    'eligible',t.uid IS NOT NULL,'canReview',coalesce(t.reviewer,false),'grantId',t.grant_id,
    'permission',coalesce(a.permission,'none')) ORDER BY t.principal DESC NULLS LAST,t.label,coalesce(t.uid,a.actor)),'[]')
 FROM allowed t FULL JOIN scoped a ON a.actor=t.uid
$$;

CREATE FUNCTION public.exercise_next_access(p_company text,p_year integer,p_action text,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
DECLARE
 who uuid:=auth.uid(); bk uuid; gen int; prev text; next_mode text; target uuid; req uuid;
 header jsonb; roster jsonb; member jsonb; history jsonb; rev int; seal text; ack jsonb; note text;
 prior public.rebuild_next_access_events; closed boolean;
BEGIN
 IF auth.role() IS DISTINCT FROM 'authenticated' OR who IS NULL THEN RAISE insufficient_privilege; END IF;
 IF public.fiscal_firm_owner(p_company) IS DISTINCT FROM who::text
   OR public.fiscal_dossier_staff(p_company,'CONTADOR') IS NOT TRUE THEN
   IF p_action='status' AND p_data='{}' THEN RETURN NULL; END IF;
   RAISE insufficient_privilege;
 END IF;
 IF p_year IS NULL OR p_year NOT BETWEEN 1901 AND 9998 OR p_action IS NULL OR p_action NOT IN ('status','list','set')
    OR jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR octet_length(p_data::text)>4096
    OR (p_action IN ('status','list') AND p_data<>'{}') THEN RAISE invalid_parameter_value; END IF;
 IF p_action='set' THEN
   IF p_data-ARRAY['book','generation','revision','digest','request','actor','permission','reason','verified']<>'{}'
      OR p_data->'verified' IS DISTINCT FROM 'true'::jsonb OR jsonb_typeof(p_data->'reason') IS DISTINCT FROM 'string'
      OR length(btrim(p_data->>'reason')) NOT BETWEEN 12 AND 400 THEN RAISE invalid_parameter_value; END IF;
   target:=(p_data->>'actor')::uuid; req:=(p_data->>'request')::uuid;
   next_mode:=p_data->>'permission'; note:=btrim(p_data->>'reason');
   IF target IS NULL OR req IS NULL OR next_mode IS NULL OR next_mode NOT IN ('none','read','prepare','review')
     THEN RAISE invalid_parameter_value; END IF;
   PERFORM pg_advisory_xact_lock(hashtextextended('rebuild:'||p_company||':'||p_year,0));
   LOCK TABLE public.companies,public.organizations,public.fiscal_firms,public.fiscal_company_grants,
     public.workspace_members,public.company_member_access,public.user_profiles IN SHARE MODE NOWAIT;
   LOCK TABLE public.rebuild_access IN SHARE ROW EXCLUSIVE MODE NOWAIT;
   IF public.fiscal_firm_owner(p_company) IS DISTINCT FROM who::text
     OR public.fiscal_dossier_staff(p_company,'CONTADOR') IS NOT TRUE THEN RAISE insufficient_privilege; END IF;
 END IF;
 -- El libro inicial y los traslados posteriores pertenecen al mismo ensayo
 -- activado. La identidad y generación se obtienen exclusivamente de esa cadena.
 SELECT (o.ledger->>'book')::uuid,y.generation INTO bk,gen
 FROM public.rebuild_next_origin(p_company,p_year) o
 JOIN public.rebuild_runs r ON r.id=o.batch AND r.company_id=p_company AND r.fiscal_year<p_year
 JOIN public.rebuild_years y ON y.run_id=r.id AND y.enabled AND y.owner_id=who AND y.generation>0
 WHERE o.ledger->>'company'=p_company AND o.ledger->'year'=to_jsonb(p_year)
   AND o.ledger->'generation'=to_jsonb(y.generation) AND o.ledger @> '{"active":true,"simulation":true,"movements":[]}'
   AND o.ledger->'movements'='[]' FOR SHARE OF y;
 IF bk IS NULL THEN
   IF p_action IN ('status','list') THEN RETURN NULL; END IF;
   RAISE insufficient_privilege;
 END IF;
 IF p_action='status' THEN
   -- El titular puede abrir la administración sin intentar primero leer el diario.
   RETURN jsonb_build_object('company',p_company,'year',p_year,'owner',who,'simulation',true,'authorized',
       EXISTS(SELECT FROM public.rebuild_access WHERE company_id=p_company AND fiscal_year=p_year AND actor=who));
 END IF;
 IF p_action='set' THEN
   SELECT * INTO prior FROM public.rebuild_next_access_events WHERE company_id=p_company AND request=req;
   IF FOUND THEN
     IF prior.signed_by<>who OR prior.fiscal_year<>p_year OR prior.book<>bk OR prior.payload<>p_data THEN RAISE invalid_parameter_value; END IF;
     RETURN prior.receipt;
   END IF;
 END IF;
 closed:=EXISTS(SELECT FROM public.rebuild_next_openings WHERE company_id=p_company AND previous_year=p_year);
 roster:=public.rebuild_next_access_members(p_company,p_year,who);
 SELECT coalesce(max(revision),0) INTO rev FROM public.rebuild_next_access_events WHERE company_id=p_company AND fiscal_year=p_year;
 header:=jsonb_build_object('company',p_company,'year',p_year,'book',bk,'generation',gen,'simulation',true,'owner',who,'closed',closed);
 seal:=encode(sha256(convert_to(jsonb_build_array(header,rev,roster)::text,'UTF8')),'hex');
 IF p_action='list' THEN
   SELECT coalesce(jsonb_agg(jsonb_build_object('request',e.request,'signedBy',e.signed_by,'actor',e.actor,
      'previous',e.previous,'permission',e.permission,'revision',e.revision,'at',e.recorded,'reason',e.reason)
      ORDER BY e.revision DESC),'[]') INTO history FROM public.rebuild_next_access_events e
      WHERE e.company_id=p_company AND e.fiscal_year=p_year AND e.book=bk;
   RETURN header||jsonb_build_object('revision',rev,'digest',seal,
      'members',(SELECT jsonb_agg(t-'grantId' ORDER BY n) FROM jsonb_array_elements(roster) WITH ORDINALITY x(t,n)),
      'history',history);
 END IF;
 IF p_data->>'book' IS DISTINCT FROM bk::text OR p_data->'generation' IS DISTINCT FROM to_jsonb(gen)
    OR p_data->'revision' IS DISTINCT FROM to_jsonb(rev) OR p_data->>'digest' IS DISTINCT FROM seal
    THEN RAISE serialization_failure; END IF;
 SELECT t INTO member FROM jsonb_array_elements(roster) t WHERE t->>'actor'=target::text;
 prev:=member->>'permission';
 IF member IS NULL OR (target=who AND next_mode<>'review') OR
    (target<>who AND next_mode<>'none' AND (member->'eligible' IS DISTINCT FROM 'true'::jsonb
       OR (next_mode='review' AND member->'canReview' IS DISTINCT FROM 'true'::jsonb)
       OR (closed AND next_mode<>'read')))
    THEN RAISE insufficient_privilege; END IF;
 IF prev=next_mode THEN RAISE invalid_parameter_value; END IF;
 IF next_mode='none' THEN
    DELETE FROM public.rebuild_access WHERE company_id=p_company AND fiscal_year=p_year AND actor=target;
 ELSE
    INSERT INTO public.rebuild_access(company_id,fiscal_year,actor,permission) VALUES(p_company,p_year,target,next_mode)
    ON CONFLICT(company_id,fiscal_year,actor) DO UPDATE SET permission=excluded.permission;
 END IF;
 ack:=header||jsonb_build_object('request',req,'revision',rev+1,'actor',target,'permission',next_mode,'previous',prev);
 INSERT INTO public.rebuild_next_access_events(company_id,fiscal_year,book,generation,revision,request,signed_by,
       actor,previous,permission,grant_id,reason,payload,receipt)
 VALUES(p_company,p_year,bk,gen,rev+1,req,who,target,prev,next_mode,(member->>'grantId')::uuid,note,p_data,ack);
 RETURN ack;
END $$;

REVOKE ALL ON FUNCTION public.rebuild_next_expire_access(),public.rebuild_next_access_members(text,int,uuid),
 public.exercise_next_access(text,int,text,jsonb) FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION public.exercise_next_access(text,int,text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
