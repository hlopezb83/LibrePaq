-- La suspensión de recepción pertenece a LibrePaq. No cambia la autorización,
-- el estado de la cola del origen ni la revisión de propuestas ya recibidas.
ALTER TABLE public.lc_links
  ADD COLUMN receive_suspended boolean NOT NULL DEFAULT false,
  ADD COLUMN admin_revision uuid NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN last_contact_at timestamptz,
  ADD COLUMN source_success_at timestamptz,
  ADD COLUMN source_paused boolean NOT NULL DEFAULT false,
  ADD COLUMN source_suspended boolean NOT NULL DEFAULT false,
  ADD COLUMN source_queued integer NOT NULL DEFAULT 0 CHECK(source_queued>=0),
  ADD COLUMN source_failed integer NOT NULL DEFAULT 0 CHECK(source_failed>=0);

CREATE TABLE public.lc_admin_log (
  request_id uuid PRIMARY KEY,
  company_id text NOT NULL,
  actor uuid NOT NULL,
  action text NOT NULL CHECK(action IN ('suspend','resume','diagnose')),
  reason text,
  expected_revision uuid NOT NULL,
  result jsonb NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX lc_admin_log_company ON public.lc_admin_log(company_id,recorded_at DESC);
CREATE TABLE public.lc_incidents (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  company_id text NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  code text NOT NULL CHECK(code IN ('delivery_failed','no_contact','rfc_changed')),
  opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  resolved_at timestamptz
);
CREATE UNIQUE INDEX lc_incidents_open ON public.lc_incidents(company_id,code) WHERE resolved_at IS NULL;
CREATE INDEX lc_incidents_history ON public.lc_incidents(company_id,opened_at DESC);
ALTER TABLE public.lc_admin_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lc_incidents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lc_admin_log,public.lc_incidents FROM PUBLIC,anon,authenticated,service_role;

-- La revisión identifica una decisión administrativa sobre un vínculo concreto.
-- Una revinculación no debe saltarse una suspensión técnica todavía vigente.
CREATE FUNCTION public.lc_link_revision() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NEW.active IS DISTINCT FROM OLD.active OR NEW.token_hash IS DISTINCT FROM OLD.token_hash THEN
    NEW.source_paused:=false;
    NEW.source_suspended:=false;
    NEW.source_failed:=0;
    NEW.source_queued:=0;
    IF NEW.active THEN
      NEW.last_contact_at:=NULL;
      NEW.source_success_at:=NULL;
    END IF;
    NEW.admin_revision:=gen_random_uuid();
  ELSIF NEW.receive_suspended IS DISTINCT FROM OLD.receive_suspended THEN
    NEW.admin_revision:=gen_random_uuid();
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.lc_link_revision() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER lc_link_revision BEFORE UPDATE OF active,token_hash,receive_suspended ON public.lc_links
  FOR EACH ROW EXECUTE FUNCTION public.lc_link_revision();

-- Proyección técnica sin credenciales, eventos, motivos contables, importes ni documentos.
CREATE VIEW public.lc_link_health WITH(security_invoker=true) AS
SELECT c.id AS company_id,c.name,c.rfc,c.librecarga_enabled AS enabled,
  l.org_id,l.cutoff,l.admin_revision,l.last_contact_at,l.source_success_at,
  coalesce(l.active,false) AS linked,
  coalesce(l.receive_suspended,false) AS receive_suspended,
  coalesce(l.source_paused,false) AS source_paused,
  coalesce(l.source_suspended,false) AS source_suspended,
  coalesce(l.source_queued,0) AS source_queued,
  coalesce(l.source_failed,0) AS source_failed,
  CASE WHEN c.librecarga_enabled AND l.active THEN
    array_remove(ARRAY[
      CASE WHEN l.source_failed>0 THEN 'delivery_failed' END,
      CASE WHEN NOT (l.source_paused OR l.source_suspended OR l.receive_suspended)
        AND coalesce(l.last_contact_at,l.linked_at)<statement_timestamp()-interval '15 minutes'
        THEN 'no_contact' END,
      CASE WHEN upper(trim(c.rfc)) IS DISTINCT FROM l.rfc THEN 'rfc_changed' END
    ],NULL)
    ELSE ARRAY[]::text[] END AS alerts
FROM public.companies c LEFT JOIN public.lc_links l ON l.company_id=c.id
WHERE c.librecarga_enabled OR l.company_id IS NOT NULL;
CREATE VIEW public.lc_inbox_counts WITH(security_invoker=true) AS
SELECT company_id,count(*) FILTER(WHERE status='pending') AS pending,
  count(*) FILTER(WHERE status='blocked') AS blocked,count(*) FILTER(WHERE status='rejected') AS rejected
FROM public.lc_closing_exceptions GROUP BY company_id;
REVOKE ALL ON public.lc_link_health,public.lc_inbox_counts FROM PUBLIC,anon,authenticated,service_role;

-- Sólo se bloquean vínculos con alertas que hayan cambiado. La segunda lectura
-- tras el bloqueo evita reabrir un incidente resuelto por un contacto concurrente.
CREATE FUNCTION public.lc_refresh_incidents(p_company text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE target text; detected text[];
BEGIN
  FOR target IN
    SELECT h.company_id FROM public.lc_link_health h
    WHERE (p_company IS NULL OR h.company_id=p_company) AND h.alerts IS DISTINCT FROM
      ARRAY(SELECT i.code FROM public.lc_incidents i WHERE i.company_id=h.company_id
        AND i.resolved_at IS NULL ORDER BY i.code)
    ORDER BY h.company_id
  LOOP
    PERFORM 1 FROM public.lc_links WHERE company_id=target FOR UPDATE;
    IF NOT FOUND THEN CONTINUE; END IF;
    SELECT alerts INTO detected FROM public.lc_link_health WHERE company_id=target;
    UPDATE public.lc_incidents SET resolved_at=clock_timestamp()
      WHERE company_id=target AND resolved_at IS NULL AND NOT (code=ANY(detected));
    INSERT INTO public.lc_incidents(company_id,code)
      SELECT target,unnest(detected)
      ON CONFLICT(company_id,code) WHERE resolved_at IS NULL DO NOTHING;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.lc_refresh_incidents(text) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.lc_track_health() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM public.lc_refresh_incidents(NEW.company_id);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.lc_track_health() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER lc_track_health AFTER INSERT OR UPDATE OF active,last_contact_at,receive_suspended ON public.lc_links
  FOR EACH ROW EXECUTE FUNCTION public.lc_track_health();
SELECT cron.schedule('librepaq-lc-incidents','*/5 * * * *',$cron$SELECT public.lc_refresh_incidents();$cron$);

-- Sólo el endpoint privado puede aportar métricas, en el vínculo autenticado.
CREATE FUNCTION public.lc_status(p_hash text,p_org uuid,p_paused boolean,p_suspended boolean,
  p_queued integer,p_failed integer,p_success timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE link public.lc_links; counts public.lc_inbox_counts;
BEGIN
  IF p_paused IS NULL OR p_suspended IS NULL OR p_queued IS NULL OR p_failed IS NULL OR
    p_queued<0 OR p_failed<0 OR NOT isfinite(p_success) THEN RAISE EXCEPTION 'LC_INVALID_REQUEST'; END IF;
  SELECT l.* INTO link FROM public.lc_links l JOIN public.companies c ON c.id=l.company_id
    WHERE l.token_hash=p_hash AND l.active AND l.org_id=p_org AND c.librecarga_enabled AND upper(trim(c.rfc))=l.rfc
    FOR UPDATE OF l;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_NOT_CONNECTED'; END IF;
  UPDATE public.lc_links SET source_paused=p_paused,source_suspended=p_suspended,
    source_queued=p_queued,source_failed=p_failed,last_contact_at=clock_timestamp(),source_success_at=p_success
    WHERE company_id=link.company_id;
  SELECT * INTO counts FROM public.lc_inbox_counts WHERE company_id=link.company_id;
  RETURN jsonb_build_object('suspended',link.receive_suspended,'pending',coalesce(counts.pending,0),
    'blocked',coalesce(counts.blocked,0),'rejected',coalesce(counts.rejected,0));
END $$;
REVOKE ALL ON FUNCTION public.lc_status(text,uuid,boolean,boolean,integer,integer,timestamptz)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.lc_status(text,uuid,boolean,boolean,integer,integer,timestamptz) TO service_role;

-- Repetir la validación bajo el bloqueo que serializa recepción y suspensión.
ALTER FUNCTION public.lc_receive(text,jsonb) RENAME TO lc_receive_before_suspension;
REVOKE ALL ON FUNCTION public.lc_receive_before_suspension(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.lc_receive(p_hash text,p_event jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE paused boolean;
BEGIN
  SELECT receive_suspended INTO paused FROM public.lc_links
    WHERE token_hash=p_hash AND active AND org_id=(p_event->>'org')::uuid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_NOT_CONNECTED'; END IF;
  IF paused THEN RAISE EXCEPTION 'LC_SUSPENDED'; END IF;
  RETURN public.lc_receive_before_suspension(p_hash,p_event);
END $$;
REVOKE ALL ON FUNCTION public.lc_receive(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.lc_receive(text,jsonb) TO service_role;

CREATE FUNCTION public.lc_require_admin() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE sid uuid:=nullif(auth.jwt()->>'session_id','')::uuid;
BEGIN
  IF sid IS NULL OR auth.uid() IS NULL OR public.is_user_suspended() OR
    public.get_platform_role() IS DISTINCT FROM 'SUPERADMIN' THEN RAISE EXCEPTION 'LC_FORBIDDEN'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(sid::text,21));
  IF EXISTS (SELECT FROM public.lc_support_sessions WHERE actor=auth.uid() AND auth_session=sid)
    THEN RAISE EXCEPTION 'LC_FORBIDDEN'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.lc_require_admin() FROM PUBLIC,anon,authenticated,service_role;

CREATE VIEW public.lc_admin_rows WITH(security_invoker=true) AS
SELECT h.company_id AS "companyId",h.name,h.rfc,h.org_id AS "orgId",h.cutoff,h.enabled,
  CASE WHEN NOT h.enabled THEN 'disabled'
       WHEN h.org_id IS NULL THEN 'waiting'
       WHEN NOT h.linked THEN 'revoked'
       WHEN h.receive_suspended OR h.source_suspended THEN 'suspended'
       WHEN h.source_paused THEN 'paused'
       WHEN cardinality(h.alerts)>0 THEN 'error'
       ELSE 'active' END AS state,
  h.admin_revision AS revision,h.source_paused AS paused,h.receive_suspended AS "localSuspended",
  h.source_suspended AS "remoteSuspended",h.last_contact_at AS "lastContactAt",
  h.source_success_at AS "lastSuccessAt",h.source_queued AS queued,h.source_failed AS failed,
  coalesce(m.pending,0) AS pending,coalesce(m.blocked,0) AS blocked,coalesce(m.rejected,0) AS rejected,h.alerts
FROM public.lc_link_health h LEFT JOIN public.lc_inbox_counts m ON m.company_id=h.company_id;
REVOKE ALL ON public.lc_admin_rows FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.lc_admin_panel(p_query text DEFAULT '',p_state text DEFAULT 'all',
  p_page integer DEFAULT 1,p_company text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb; detail jsonb; history jsonb; incidents jsonb;
BEGIN
  PERFORM public.lc_require_admin();
  IF p_page IS NULL OR p_page NOT BETWEEN 1 AND 1000000 OR p_query IS NULL OR length(p_query)>180
    OR p_state IS NULL OR p_state NOT IN ('all','waiting','active','paused','suspended','error','revoked','disabled')
    THEN RAISE EXCEPTION 'LC_INVALID_REQUEST'; END IF;
  PERFORM public.lc_refresh_incidents(p_company);
  WITH roster AS MATERIALIZED (SELECT * FROM public.lc_admin_rows),
  filtered AS (
    SELECT * FROM roster WHERE (p_state='all' OR state=p_state) AND
      (trim(p_query)='' OR strpos(lower(name),lower(trim(p_query)))>0 OR strpos(lower(rfc),lower(trim(p_query)))>0)
  ), page AS (SELECT * FROM filtered ORDER BY lower(name),"companyId" OFFSET (p_page-1)*20 LIMIT 20)
  SELECT jsonb_build_object(
    'summary',jsonb_build_object('total',count(*),'active',count(*) FILTER(WHERE state='active'),
      'paused',count(*) FILTER(WHERE state='paused'),'suspended',count(*) FILTER(WHERE state='suspended'),
      'errors',count(*) FILTER(WHERE state='error'),'alerts',coalesce(sum(cardinality(alerts)),0),
      'queued',coalesce(sum(queued),0),'pending',coalesce(sum(pending),0)),
    'total',(SELECT count(*) FROM filtered),'page',p_page,'pageSize',20,
    'items',coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY lower(x.name),x."companyId") FROM page x),'[]'::jsonb)),
    (SELECT to_jsonb(d) FROM roster d WHERE d."companyId"=p_company)
    INTO result,detail FROM roster;
  IF detail IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.at DESC),'[]'::jsonb) INTO history
    FROM (
      SELECT action,recorded_at AS at,actor,reason FROM public.lc_admin_log WHERE company_id=p_company
      UNION ALL
      SELECT status,created_at,actor,NULL::text FROM public.lc_changes
        WHERE company_id=p_company AND event_id IS NULL AND status IN ('enabled','disabled','connected','revoked')
      ORDER BY at DESC LIMIT 50
    ) t;
    SELECT coalesce(jsonb_agg(to_jsonb(i) ORDER BY i."openedAt" DESC),'[]'::jsonb) INTO incidents
    FROM (
      SELECT code,opened_at AS "openedAt",resolved_at AS "resolvedAt" FROM public.lc_incidents
        WHERE company_id=p_company ORDER BY opened_at DESC LIMIT 50
    ) i;
    detail:=detail||jsonb_build_object('history',history,'incidents',incidents);
  END IF;
  RETURN result||jsonb_build_object('detail',detail);
END $$;

CREATE FUNCTION public.lc_admin_action(p_company text,p_action text,p_reason text,p_revision uuid,p_request uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  previous public.lc_admin_log;
  link public.lc_links;
  motive text:=nullif(btrim(p_reason),'');
  outcome jsonb;
BEGIN
  PERFORM public.lc_require_admin();
  IF p_company IS NULL OR p_request IS NULL OR p_revision IS NULL OR p_action IS NULL
    OR p_action NOT IN ('suspend','resume','diagnose')
    OR (p_action<>'diagnose' AND (motive IS NULL OR length(motive) NOT BETWEEN 8 AND 240))
    OR (motive IS NOT NULL AND (length(motive)>240 OR motive ~ '[[:cntrl:]]'))
    THEN RAISE EXCEPTION 'LC_INVALID_REQUEST'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_request::text,22));
  SELECT * INTO previous FROM public.lc_admin_log WHERE request_id=p_request;
  IF FOUND THEN
    IF previous.actor<>auth.uid() OR previous.company_id<>p_company OR previous.expected_revision<>p_revision
      OR previous.action<>p_action OR previous.reason IS DISTINCT FROM motive
      THEN RAISE EXCEPTION 'LC_INVALID_REQUEST'; END IF;
    RETURN previous.result;
  END IF;
  SELECT * INTO link FROM public.lc_links WHERE company_id=p_company AND active FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_NOT_CONNECTED'; END IF;
  IF link.admin_revision<>p_revision OR (p_action='suspend' AND link.receive_suspended)
    OR (p_action='resume' AND NOT link.receive_suspended) THEN RAISE EXCEPTION 'LC_STALE'; END IF;
  IF p_action<>'diagnose' THEN
    UPDATE public.lc_links SET receive_suspended=(p_action='suspend') WHERE company_id=p_company;
  ELSE
    PERFORM public.lc_refresh_incidents(p_company);
  END IF;
  SELECT jsonb_build_object('action',p_action,'revision',h.admin_revision,
    'localSuspended',h.receive_suspended,'alerts',h.alerts) INTO outcome
    FROM public.lc_link_health h WHERE h.company_id=p_company;
  INSERT INTO public.lc_admin_log(request_id,company_id,actor,action,reason,expected_revision,result)
    VALUES(p_request,p_company,auth.uid(),p_action,motive,p_revision,outcome);
  INSERT INTO public.admin_audit_logs(id,actor_user_id,actor_email,action,target_type,target_id,metadata)
    VALUES(gen_random_uuid()::text,auth.uid()::text,coalesce(auth.jwt()->>'email',''),
      'LIBRECARGA_'||upper(p_action),'company',p_company,jsonb_build_object('request',p_request));
  RETURN outcome;
END $$;
REVOKE ALL ON FUNCTION public.lc_admin_panel(text,text,integer,text),public.lc_admin_action(text,text,text,uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.lc_admin_panel(text,text,integer,text),public.lc_admin_action(text,text,text,uuid,uuid)
  TO authenticated;
NOTIFY pgrst,'reload schema';
