-- Una fila por intervención. La última versión del seguimiento es el estado
-- operativo. La única fuente de resolución contable sigue siendo lc_proposals.
CREATE TABLE public.lc_exception_log (
  company_id text NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  event_id uuid NOT NULL REFERENCES public.lc_proposals(id) ON DELETE CASCADE,
  revision integer NOT NULL CHECK (revision>0),
  actor uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('take','assign','unassign','start','ready','reopen')),
  owner_id uuid,
  status text NOT NULL CHECK (status IN ('open','working','ready')),
  cause text NOT NULL,
  note text CHECK (length(note) BETWEEN 1 AND 500),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(company_id,event_id,revision),
  CHECK (owner_id IS NOT NULL OR status='open')
);
ALTER TABLE public.lc_exception_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lc_exception_log FROM PUBLIC,anon,authenticated,service_role;

-- Mismo ámbito de has_company_role(CONTADOR) para los destinatarios, sin
-- conceder por coincidencia de correo a una invitación todavía no vinculada.
-- No devolver correos, perfiles ni permisos técnicos al panel.
CREATE FUNCTION public.lc_exception_members(c text) RETURNS TABLE(id uuid,name text)
LANGUAGE sql STABLE SET search_path='' AS $$
  WITH company AS (
    SELECT user_id,organization_id FROM public.companies WHERE id=c
  ), eligible AS (
    SELECT user_id FROM company
    UNION
    SELECT o.owner_user_id FROM company x JOIN public.organizations o ON o.id=x.organization_id
      WHERE o.id=o.owner_user_id OR o.id='ws_'||left(o.owner_user_id,8)
    UNION
    SELECT coalesce(m.user_id,known.id::text) FROM company x JOIN public.workspace_members m ON m.workspace_id=x.organization_id
      LEFT JOIN public.company_member_access a ON a.member_id=m.id AND a.company_id=c
      -- Los miembros activos aún identificados por correo pueden tomar un
      -- caso. Tras esa primera acción autenticada también aparecen para los
      -- demás. Una invitación por sí sola no permite buscar cuentas de Auth.
      LEFT JOIN auth.users known ON m.user_id IS NULL AND lower(known.email)=lower(m.email)
        AND EXISTS (SELECT FROM public.lc_exception_log l WHERE l.company_id=c AND l.actor=known.id)
      WHERE m.status='ACTIVO' AND m.role<>'CLIENTE_LECTURA' AND (
        (a.id IS NOT NULL AND coalesce(a.role_override,m.role) IN ('SOCIO','CONTADOR'))
        OR (m.access_scope='ALL_COMPANIES' AND (m.role='SOCIO' OR
          m.role='CONTADOR' AND NOT EXISTS (SELECT FROM public.company_member_access v WHERE v.member_id=m.id)))
      )
    UNION
    -- Cuenta autenticada con acceso vigente por correo ya acreditado en el JWT.
    SELECT auth.uid()::text WHERE public.has_company_role(c,'CONTADOR') AND public.lc_customer_actor()
  )
  SELECT u.id,left(coalesce(nullif(trim(p.full_name),''),'Cuenta '||left(u.id::text,8)),100)
    FROM eligible t JOIN auth.users u ON u.id=CASE WHEN pg_input_is_valid(t.user_id,'uuid') THEN t.user_id::uuid END
    LEFT JOIN public.user_profiles p ON p.id=u.id::text
    WHERE coalesce(p.status,'ACTIVO')='ACTIVO' AND coalesce(p.platform_role,'NONE')='NONE'
      AND coalesce(p.is_superadmin,false)=false
      -- Incluye la excepción de arranque de get_platform_role() aun sin perfil.
      AND lower(coalesce(u.email,''))<>'hlopezb@gmail.com'
      AND to_jsonb(u)->>'deleted_at' IS NULL
      AND coalesce((to_jsonb(u)->>'banned_until')::timestamptz,'-infinity')<=now()
$$;

CREATE FUNCTION public.lc_exception_access(c text,writing boolean) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  PERFORM public.lc_reclass_actor(c);
  IF writing THEN
    -- El mismo orden de bloqueo que recepción y revisión. Sin escrituras en el vínculo.
    PERFORM 1 FROM public.lc_links l JOIN public.companies f ON f.id=l.company_id
      WHERE l.company_id=c AND l.active AND f.librecarga_enabled AND upper(trim(f.rfc))=l.rfc FOR SHARE OF l,f;
  ELSE
    PERFORM 1 FROM public.lc_links l JOIN public.companies f ON f.id=l.company_id
      WHERE l.company_id=c AND l.active AND f.librecarga_enabled AND upper(trim(f.rfc))=l.rfc;
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_NOT_CONNECTED'; END IF;
END $$;

-- Una propuesta nueva de un caso pendiente conserva acceso al historial, no
-- la asignación ni el "listo" anterior. Una aprobación corta esa continuidad.
CREATE FUNCTION public.lc_exception_prior(e public.lc_proposals) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT EXISTS (
    SELECT FROM public.lc_proposals old JOIN public.lc_exception_log l
      ON l.company_id=old.company_id AND l.event_id=old.id
    WHERE old.company_id=e.company_id AND old.kind=e.kind AND old.source=e.source AND old.version<e.version
      AND NOT EXISTS (SELECT FROM public.lc_proposals done WHERE done.company_id=e.company_id
        AND done.kind=e.kind AND done.source=e.source AND done.version BETWEEN old.version AND e.version
        AND done.status IN ('approved','linked'))
  )
$$;

CREATE FUNCTION public.lc_exception_list(p_company text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
  PERFORM public.lc_exception_access(p_company,false);
  WITH members AS MATERIALIZED (SELECT * FROM public.lc_exception_members(p_company)),
  tracked AS (
    SELECT DISTINCT p.kind,p.source FROM public.lc_exception_log l JOIN public.lc_proposals p
      ON p.company_id=l.company_id AND p.id=l.event_id WHERE l.company_id=p_company
  ), cases AS (
    SELECT e.id AS "eventId",m.id AS "ownerId",
      CASE WHEN m.id IS NULL THEN 'open' ELSE last.status END AS status,
      coalesce(last.revision,0) AS version,last.recorded_at AS "updatedAt"
    FROM tracked t
    CROSS JOIN LATERAL (
      SELECT p AS proposal,p.id,p.status FROM public.lc_proposals p WHERE p.company_id=p_company AND p.kind=t.kind AND p.source=t.source
        ORDER BY p.version DESC LIMIT 1
    ) e
    LEFT JOIN LATERAL (
      SELECT * FROM public.lc_exception_log l WHERE l.company_id=p_company AND l.event_id=e.id
        ORDER BY l.revision DESC LIMIT 1
    ) last ON true
    LEFT JOIN members m ON m.id=last.owner_id
    WHERE e.status IN ('blocked','pending','rejected') AND (last.revision IS NOT NULL OR public.lc_exception_prior(e.proposal))
  )
  SELECT jsonb_build_object('userId',auth.uid(),
    'members',coalesce((SELECT jsonb_agg(m ORDER BY m.name,m.id) FROM members m),'[]'),
    'rows',coalesce((SELECT jsonb_agg(t ORDER BY t."eventId") FROM cases t),'[]'))
    INTO result;
  RETURN result;
END $$;

CREATE FUNCTION public.lc_exception_history(p_company text,p_event uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE e public.lc_proposals; result jsonb;
BEGIN
  PERFORM public.lc_exception_access(p_company,false);
  SELECT * INTO e FROM public.lc_proposals WHERE company_id=p_company AND id=p_event;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_EXCEPTION_STALE'; END IF;
  WITH members AS MATERIALIZED (SELECT * FROM public.lc_exception_members(p_company))
  SELECT coalesce(jsonb_agg(jsonb_build_object('actor',a.id,'action',l.action,'ownerId',m.id,
    'note',l.note,'date',l.recorded_at,'version',l.revision,'status',l.status,'cause',l.cause,
    'eventVersion',p.version) ORDER BY p.version DESC,l.revision DESC),'[]')
  INTO result FROM public.lc_proposals p
    JOIN public.lc_exception_log l ON l.company_id=p.company_id AND l.event_id=p.id
    LEFT JOIN members a ON a.id=l.actor LEFT JOIN members m ON m.id=l.owner_id
  WHERE p.company_id=p_company AND p.kind=e.kind AND p.source=e.source AND p.version<=e.version;
  RETURN result;
END $$;

-- Causa operativa de reviewGroups. Se acepta sólo un código conocido y
-- compatible con el evento. No almacenamos el texto interno del diagnóstico,
-- una clave bancaria o el identificador de un tercero como si fueran causas.
CREATE FUNCTION public.lc_exception_cause(e public.lc_proposals,code text,tracked boolean)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT CASE
    WHEN code='manual' THEN tracked
    WHEN e.status IN ('blocked','rejected') OR e.data->>'state' IN ('excluded','pending')
        OR nullif(e.data->>'issue','') IS NOT NULL THEN
      code IN ('invoice','rate','bank','cfdi','rep','origin') OR (code='rejected' AND e.status='rejected')
    WHEN code='reverse' THEN e.data->>'state'='cancelled'
    WHEN code='rate' THEN
      (e.data->>'currency'='MXN' AND (e.data->>'rate')::numeric IS DISTINCT FROM 1)
      OR (e.data->>'currency'<>'MXN' AND coalesce((e.data->>'rate')::numeric,0)<=1)
    WHEN code='opening' THEN e.data->>'opening'='true'
    WHEN code='foreign' THEN e.kind IN ('purchase','purchase_credit') AND e.data->>'foreign'='true'
    WHEN code='map' THEN
      e.kind IN ('accrual_income','accrual_cost','commission','commission_payment','receipt','payment',
        'advance','advance_refund','transfer') OR jsonb_array_length(coalesce(nullif(e.data->'allocations','null'),'[]'))>0
    WHEN code IN ('LC_ACCRUAL_SUPPORT','LC_ACCRUAL_STALE','LC_BANK_CURRENCY') THEN
      e.kind IN ('accrual_income','accrual_cost','commission','commission_payment')
    WHEN code IN ('LC_COMMISSION_AMOUNT','LC_COMMISSION_SUPPORT','LC_COMMISSION_SOURCE','LC_COMMISSION_BANK_PENDING')
      THEN e.kind IN ('commission','commission_payment')
    ELSE false END
$$;

CREATE FUNCTION public.lc_exception_update(
  p_company text,p_event uuid,p_version integer,p_action text,p_owner uuid,p_note text,
  p_event_version bigint,p_event_updated_at timestamptz,p_cause text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  e public.lc_proposals;
  prior public.lc_exception_log;
  next_row public.lc_exception_log;
  team uuid[];
  assignee uuid;
  stage text;
  memo text:=nullif(trim(p_note),'');
BEGIN
  PERFORM public.lc_exception_access(p_company,true);
  -- Serializa incluso la primera toma, cuando todavía no hay bitácora.
  SELECT * INTO e FROM public.lc_proposals WHERE company_id=p_company AND id=p_event FOR UPDATE;
  IF NOT FOUND OR e.version IS DISTINCT FROM p_event_version OR e.updated_at IS DISTINCT FROM p_event_updated_at
    OR e.status NOT IN ('blocked','pending','rejected') OR EXISTS (
      SELECT FROM public.lc_proposals p WHERE p.company_id=p_company AND p.kind=e.kind
        AND p.source=e.source AND p.version>e.version
    ) THEN RAISE EXCEPTION 'LC_EXCEPTION_STALE'; END IF;
  SELECT * INTO prior FROM public.lc_exception_log WHERE company_id=p_company AND event_id=p_event
    ORDER BY revision DESC LIMIT 1;
  IF coalesce(prior.revision,0) IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'LC_EXCEPTION_STALE'; END IF;
  IF public.lc_exception_cause(e,p_cause,prior.revision IS NOT NULL OR public.lc_exception_prior(e)) IS NOT TRUE
    THEN RAISE EXCEPTION 'LC_EXCEPTION_CAUSE'; END IF;
  IF length(memo)>500 THEN RAISE EXCEPTION 'LC_EXCEPTION_NOTE'; END IF;
  SELECT array_agg(m.id) INTO team FROM public.lc_exception_members(p_company) m;
  IF (auth.uid()=ANY(team)) IS NOT TRUE THEN RAISE EXCEPTION 'LC_FORBIDDEN'; END IF;
  IF prior.owner_id=ANY(team) THEN assignee:=prior.owner_id; END IF;
  stage:=CASE WHEN assignee IS NULL THEN 'open' ELSE prior.status END;
  IF p_action<>'assign' AND p_owner IS NOT NULL THEN RAISE EXCEPTION 'LC_EXCEPTION_ACTION'; END IF;

  CASE p_action
    WHEN 'take' THEN
      IF assignee IS NOT NULL THEN RAISE EXCEPTION 'LC_EXCEPTION_OWNER'; END IF;
      assignee:=auth.uid(); stage:='working';
    WHEN 'assign' THEN
      IF (p_owner=ANY(team)) IS NOT TRUE THEN RAISE EXCEPTION 'LC_EXCEPTION_MEMBER'; END IF;
      IF p_owner=assignee THEN RAISE EXCEPTION 'LC_EXCEPTION_ACTION'; END IF;
      assignee:=p_owner; stage:='open';
    WHEN 'unassign' THEN
      IF assignee IS NULL THEN RAISE EXCEPTION 'LC_EXCEPTION_ACTION'; END IF;
      assignee:=NULL; stage:='open';
    WHEN 'start','ready' THEN
      IF assignee IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'LC_EXCEPTION_OWNER'; END IF;
      IF (p_action='start' AND stage<>'open') OR (p_action='ready' AND stage<>'working')
        THEN RAISE EXCEPTION 'LC_EXCEPTION_ACTION'; END IF;
      stage:=CASE p_action WHEN 'start' THEN 'working' ELSE 'ready' END;
    WHEN 'reopen' THEN
      IF stage<>'ready' THEN RAISE EXCEPTION 'LC_EXCEPTION_ACTION'; END IF;
      stage:='open';
    ELSE RAISE EXCEPTION 'LC_EXCEPTION_ACTION';
  END CASE;

  INSERT INTO public.lc_exception_log(company_id,event_id,revision,actor,action,owner_id,status,cause,note)
    VALUES(p_company,p_event,p_version+1,auth.uid(),p_action,assignee,stage,p_cause,memo)
    RETURNING * INTO next_row;
  RETURN jsonb_build_object('eventId',p_event,'ownerId',assignee,'status',stage,'version',next_row.revision,
    'updatedAt',next_row.recorded_at);
END $$;

REVOKE ALL ON FUNCTION public.lc_exception_members(text),public.lc_exception_access(text,boolean),
  public.lc_exception_prior(public.lc_proposals),public.lc_exception_cause(public.lc_proposals,text,boolean),
  public.lc_exception_list(text),public.lc_exception_history(text,uuid),
  public.lc_exception_update(text,uuid,integer,text,uuid,text,bigint,timestamptz,text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.lc_exception_list(text),public.lc_exception_history(text,uuid),
  public.lc_exception_update(text,uuid,integer,text,uuid,text,bigint,timestamptz,text)
  TO authenticated;
NOTIFY pgrst,'reload schema';
