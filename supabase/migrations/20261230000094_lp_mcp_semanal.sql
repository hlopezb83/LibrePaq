-- Mantener la expiración guardada de las claves existentes. Sólo cambia la emisión nueva.
ALTER TABLE public.erp27_mcp_keys
  ALTER COLUMN expires_at SET DEFAULT clock_timestamp()+interval '168 hours',
  ADD COLUMN assistant_name text NOT NULL DEFAULT 'Asistente MCP'
    CHECK (char_length(assistant_name) BETWEEN 1 AND 60),
  ADD COLUMN access_method text NOT NULL DEFAULT 'bearer' CHECK (access_method IN ('bearer','oauth')),
  ADD COLUMN last_used_at timestamptz,
  ADD COLUMN replaces_id uuid REFERENCES public.erp27_mcp_keys(id);
CREATE INDEX erp27_mcp_replacements ON public.erp27_mcp_keys(replaces_id)
  WHERE replaces_id IS NOT NULL;

CREATE FUNCTION public.erp27_mcp_connections(p_company text,p_action text,p_id uuid,p_scope text,p_name text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE
  actor_id uuid:=auth.uid(); binding_now text; secret text; issued timestamptz;
  assistant_name text:=trim(p_name); permission text:=p_scope;
  k public.erp27_mcp_keys; previous public.erp27_mcp_keys; target_id uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'authenticated' OR actor_id IS NULL OR public.fiscal_dossier_staff(p_company,'CONTADOR') IS NOT TRUE
    THEN RAISE EXCEPTION 'MCP_ACCESS'; END IF;
  binding_now:=public.erp27_mcp_binding(p_company,actor_id);
  IF binding_now IS NULL THEN RAISE EXCEPTION 'MCP_ACCESS'; END IF;

  IF p_action='status' THEN
    RETURN jsonb_build_object('connections',coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id',t.id,'scope',t.permission,'name',t.assistant_name,'issuedAt',t.issued_at,
        'expiresAt',t.expires_at,'lastUsedAt',t.last_used_at,'revokedAt',t.revoked_at,
        'replacesId',t.replaces_id,
        'method',CASE WHEN t.access_method='oauth' OR EXISTS(SELECT FROM public.erp27_mcp_oauth_keys o WHERE o.key_id=t.id)
          THEN 'oauth' ELSE 'bearer' END,
        'pendingCount',CASE WHEN t.revoked_at IS NULL AND t.expires_at>clock_timestamp() THEN (
          SELECT count(*) FROM public.erp27_mcp_requests a
          WHERE a.key_id=t.id AND a.receipt IS NULL AND a.expires_at>clock_timestamp()
        ) ELSE 0 END
      ) ORDER BY t.issued_at DESC,t.id)
      FROM (
        SELECT * FROM public.erp27_mcp_keys
        WHERE company_id=p_company AND actor=actor_id AND binding=binding_now
        ORDER BY (revoked_at IS NULL AND expires_at>clock_timestamp()) DESC,issued_at DESC,id
        LIMIT 55
      ) t
    ),'[]'));
  END IF;

  -- El límite se comparte con la pantalla anterior. El bloqueo también serializa
  -- dos renovaciones simultáneas solicitadas desde ventanas distintas.
  PERFORM pg_advisory_xact_lock(hashtextextended('mcp:'||p_company||':'||actor_id,0));

  IF p_action IN ('renew','finish','revoke') THEN
    SELECT * INTO k FROM public.erp27_mcp_keys
    WHERE id=p_id AND company_id=p_company AND actor=actor_id AND binding=binding_now FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'MCP_ACCESS'; END IF;
  END IF;

  IF p_action='revoke' THEN
    target_id:=k.id;
  ELSIF p_action='finish' THEN
    IF k.replaces_id IS NULL OR k.last_used_at IS NULL OR k.revoked_at IS NOT NULL OR k.expires_at<=clock_timestamp()
      THEN RAISE EXCEPTION 'MCP_REPLACEMENT'; END IF;
    target_id:=k.replaces_id;
  ELSIF p_action IN ('issue','renew') THEN
    IF p_action='renew' THEN
      IF k.revoked_at IS NOT NULL OR k.expires_at<=clock_timestamp()
        OR k.access_method='oauth' OR EXISTS(SELECT FROM public.erp27_mcp_oauth_keys o WHERE o.key_id=k.id)
        OR EXISTS(SELECT FROM public.erp27_mcp_keys child WHERE child.replaces_id=k.id
          AND child.revoked_at IS NULL AND child.expires_at>clock_timestamp())
        OR EXISTS(SELECT FROM public.erp27_mcp_keys parent WHERE parent.id=k.replaces_id
          AND parent.revoked_at IS NULL AND parent.expires_at>clock_timestamp())
        THEN RAISE EXCEPTION 'MCP_REPLACEMENT'; END IF;
      assistant_name:=k.assistant_name;
      permission:=k.permission;
    END IF;
    IF assistant_name IS NULL OR char_length(assistant_name) NOT BETWEEN 1 AND 60
      OR assistant_name ~ '[[:cntrl:]]' OR permission IS NULL OR permission NOT IN ('read','prepare')
      THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
    IF (SELECT count(*) FROM public.erp27_mcp_keys WHERE company_id=p_company AND actor=actor_id
        AND binding=binding_now AND revoked_at IS NULL AND expires_at>clock_timestamp())>=5
      THEN RAISE EXCEPTION 'MCP_LIMIT'; END IF;
    issued:=clock_timestamp();
    secret:='lp_mcp_'||encode(sha256(convert_to(gen_random_uuid()::text||gen_random_uuid()::text||gen_random_uuid()::text,'UTF8')),'hex');
    INSERT INTO public.erp27_mcp_keys(company_id,actor,permission,binding,digest,assistant_name,issued_at,expires_at,replaces_id)
      VALUES(p_company,actor_id,permission,binding_now,encode(sha256(convert_to(secret,'UTF8')),'hex'),assistant_name,
        issued,issued+interval '168 hours',CASE WHEN p_action='renew' THEN p_id END)
      RETURNING * INTO k;
    RETURN jsonb_build_object('secret',secret,'expiresAt',k.expires_at,'id',k.id);
  ELSE
    RAISE EXCEPTION 'MCP_TOOL';
  END IF;

  UPDATE public.erp27_mcp_keys SET revoked_at=coalesce(revoked_at,clock_timestamp())
  WHERE id=target_id AND company_id=p_company AND actor=actor_id AND binding=binding_now;
  IF NOT FOUND THEN RAISE EXCEPTION 'MCP_ACCESS'; END IF;
  RETURN '{"revoked":true}'::jsonb;
END $fn$;
REVOKE ALL ON FUNCTION public.erp27_mcp_connections(text,text,uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.erp27_mcp_connections(text,text,uuid,text,text) TO authenticated;

-- Extender el handshake existente sin sobrescribir las herramientas del libro reconstruido.
DO $migration$
DECLARE
  ddl text:=pg_get_functiondef('public.erp27_mcp_call(text,text,jsonb)'::regprocedure);
  old_branch text:=$old$  IF p_tool='access' THEN RETURN jsonb_build_object('scope',k.permission); END IF;$old$;
BEGIN
  IF strpos(ddl,old_branch)=0 THEN RAISE EXCEPTION 'Falta la rama de acceso MCP'; END IF;
  EXECUTE replace(ddl,old_branch,$new$
  IF p_tool='access' THEN
    IF p_args->'seen'='true' AND (k.last_used_at IS NULL OR k.last_used_at<=clock_timestamp()-interval '1 minute') THEN
      UPDATE public.erp27_mcp_keys SET last_used_at=clock_timestamp() WHERE id=k.id;
    END IF;
    RETURN jsonb_build_object('scope',k.permission);
  END IF;$new$);
END $migration$;

CREATE OR REPLACE FUNCTION public.erp27_mcp_oauth_issue(
 p_company text,p_actor uuid,p_issuer text,p_subject text,p_client text,p_prepare boolean,p_expires timestamptz
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_binding text; v_prev public.erp27_mcp_keys; v_id uuid; v_current uuid; v_issued timestamptz;
BEGIN
 IF p_prepare IS NULL OR p_expires IS NULL OR p_expires<=clock_timestamp()
   OR p_expires>clock_timestamp()+interval '90 days'
 THEN RAISE EXCEPTION 'MCP_OAUTH_INPUT'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array(p_issuer,p_subject,p_client)::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('mcp:'||p_company||':'||p_actor,0));
 SELECT o.key_id INTO v_current FROM public.erp27_mcp_oauth_keys o
   WHERE o.issuer=p_issuer AND o.subject=p_subject AND o.client_id=p_client FOR UPDATE;
 SELECT k.* INTO v_prev FROM public.erp27_mcp_keys k WHERE k.id=v_current FOR UPDATE;
 IF FOUND AND (v_prev.company_id<>p_company OR v_prev.actor<>p_actor OR
    (v_prev.revoked_at IS NULL AND v_prev.expires_at>clock_timestamp()))
 THEN RAISE EXCEPTION 'MCP_OAUTH_VINCULADO'; END IF;
 v_binding:=public.erp27_mcp_binding(p_company,p_actor);
 IF v_binding IS NULL THEN RAISE EXCEPTION 'MCP_OAUTH_ACCESS' USING ERRCODE='42501'; END IF;
 IF (SELECT count(*) FROM public.erp27_mcp_keys WHERE company_id=p_company AND actor=p_actor AND binding=v_binding
      AND revoked_at IS NULL AND expires_at>clock_timestamp())>=5 THEN RAISE EXCEPTION 'MCP_LIMIT'; END IF;
 v_issued:=clock_timestamp();
 IF p_expires<=v_issued THEN RAISE EXCEPTION 'MCP_OAUTH_INPUT'; END IF;
 INSERT INTO public.erp27_mcp_keys(company_id,actor,permission,binding,digest,issued_at,expires_at,assistant_name,access_method)
 VALUES(p_company,p_actor,CASE WHEN p_prepare THEN 'prepare' ELSE 'read' END,v_binding,
   encode(sha256(convert_to(gen_random_uuid()::text||gen_random_uuid()::text,'UTF8')),'hex'),v_issued,least(p_expires,v_issued+interval '168 hours'),'Asistente OAuth','oauth')
 RETURNING id INTO v_id;
 INSERT INTO public.erp27_mcp_oauth_keys(issuer,subject,client_id,key_id)
 VALUES(p_issuer,p_subject,p_client,v_id)
 ON CONFLICT(issuer,subject,client_id) DO UPDATE SET key_id=excluded.key_id;
 RETURN v_id;
END $$;
-- Las integraciones que aún usen la RPC anterior comparten la misma emisión semanal.
DO $migration$
DECLARE
  ddl text:=pg_get_functiondef('public.erp27_mcp_user(text,text,uuid,uuid,text)'::regprocedure);
  old_branch text:=$old$  ELSIF p_action='issue' THEN
    IF p_scope IS NULL OR p_scope NOT IN ('read','prepare') THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('mcp:'||p_company||':'||actor_id,0));
    IF (SELECT count(*) FROM public.erp27_mcp_keys WHERE company_id=p_company AND actor=actor_id
        AND binding=binding_now AND revoked_at IS NULL AND expires_at>clock_timestamp())>=5
      THEN RAISE EXCEPTION 'MCP_LIMIT'; END IF;
    secret:='lp_mcp_'||encode(sha256(convert_to(gen_random_uuid()::text||gen_random_uuid()::text||gen_random_uuid()::text,'UTF8')),'hex');
    INSERT INTO public.erp27_mcp_keys(company_id,actor,permission,binding,digest)
      VALUES(p_company,actor_id,p_scope,binding_now,encode(sha256(convert_to(secret,'UTF8')),'hex')) RETURNING * INTO k;
    RETURN jsonb_build_object('secret',secret,'expiresAt',k.expires_at,'id',k.id);
$old$;
BEGIN
  IF strpos(ddl,old_branch)=0 THEN RAISE EXCEPTION 'Falta la emisión anterior de MCP'; END IF;
  EXECUTE replace(ddl,old_branch,$new$  ELSIF p_action='issue' THEN
    RETURN public.erp27_mcp_connections(p_company,'issue',NULL,p_scope,'Asistente MCP');
$new$);
END $migration$;

NOTIFY pgrst,'reload schema';
