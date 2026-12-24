-- Concesión individual y acotada al cliente, reutiliza la bandeja y la revocación del ERP.
CREATE TABLE public.erp27_mcp_oauth_keys (
 issuer text NOT NULL CHECK(length(issuer)>=9 AND length(issuer)<=400 AND issuer LIKE 'https://%'),
 subject text NOT NULL CHECK(length(subject) BETWEEN 1 AND 400),
 client_id text NOT NULL CHECK(length(client_id) BETWEEN 1 AND 400),
 key_id uuid NOT NULL UNIQUE REFERENCES public.erp27_mcp_keys ON DELETE CASCADE,
 PRIMARY KEY(issuer,subject,client_id)
);
ALTER TABLE public.erp27_mcp_oauth_keys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.erp27_mcp_oauth_keys FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.erp27_mcp_oauth_issue(
 p_company text,p_actor uuid,p_issuer text,p_subject text,p_client text,p_prepare boolean,p_expires timestamptz
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_binding text; v_prev public.erp27_mcp_keys; v_id uuid; v_current uuid;
BEGIN
 IF p_prepare IS NULL OR p_expires IS NULL OR p_expires<=clock_timestamp()
   OR p_expires>clock_timestamp()+interval '90 days'
 THEN RAISE EXCEPTION 'MCP_OAUTH_INPUT'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array(p_issuer,p_subject,p_client)::text,0));
 SELECT o.key_id INTO v_current FROM public.erp27_mcp_oauth_keys o
   WHERE o.issuer=p_issuer AND o.subject=p_subject AND o.client_id=p_client FOR UPDATE;
 SELECT k.* INTO v_prev FROM public.erp27_mcp_keys k WHERE k.id=v_current FOR UPDATE;
 IF FOUND AND (v_prev.company_id<>p_company OR v_prev.actor<>p_actor OR
    (v_prev.revoked_at IS NULL AND v_prev.expires_at>clock_timestamp()))
 THEN RAISE EXCEPTION 'MCP_OAUTH_VINCULADO'; END IF;
 v_binding:=public.erp27_mcp_binding(p_company,p_actor);
 IF v_binding IS NULL THEN RAISE EXCEPTION 'MCP_OAUTH_ACCESS' USING ERRCODE='42501'; END IF;
 INSERT INTO public.erp27_mcp_keys(company_id,actor,permission,binding,digest,expires_at)
 VALUES(p_company,p_actor,CASE WHEN p_prepare THEN 'prepare' ELSE 'read' END,v_binding,
   encode(sha256(convert_to(gen_random_uuid()::text||gen_random_uuid()::text,'UTF8')),'hex'),p_expires)
 RETURNING id INTO v_id;
 INSERT INTO public.erp27_mcp_oauth_keys(issuer,subject,client_id,key_id)
 VALUES(p_issuer,p_subject,p_client,v_id)
 ON CONFLICT(issuer,subject,client_id) DO UPDATE SET key_id=excluded.key_id;
 RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION public.erp27_mcp_oauth_issue(text,uuid,text,text,text,boolean,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.erp27_mcp_oauth_issue(text,uuid,text,text,text,boolean,timestamptz) TO service_role;

CREATE FUNCTION public.erp27_mcp_oauth_call(
 p_issuer text,p_subject text,p_client text,p_prepare boolean,p_action text,p_args jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_key public.erp27_mcp_keys; v_result jsonb; v_id uuid;
BEGIN
 SELECT o.key_id INTO v_id FROM public.erp27_mcp_oauth_keys o
   WHERE o.issuer=p_issuer AND o.subject=p_subject AND o.client_id=p_client FOR SHARE;
 SELECT k.* INTO v_key FROM public.erp27_mcp_keys k
   WHERE k.id=v_id AND k.revoked_at IS NULL AND k.expires_at>clock_timestamp() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'MCP_OAUTH_ACCESS' USING ERRCODE='42501'; END IF;
 IF p_action IN ('preparar_poliza','preparar_cruce_reconstruido')
   AND NOT (p_prepare IS TRUE AND v_key.permission='prepare')
   THEN RAISE EXCEPTION 'MCP_OAUTH_ACCESS' USING ERRCODE='42501'; END IF;
 IF p_action IS NULL OR p_action NOT IN ('access','consultar_estados','consultar_cuentas','consultar_solicitud',
   'recepcion_bancaria','control_periodo','conciliacion_libro','candidatos_reconstruccion',
   'preparar_poliza','preparar_cruce_reconstruido')
 THEN RAISE EXCEPTION 'MCP_TOOL'; END IF;
 v_result:=public.erp27_mcp_call(v_key.digest,p_action,p_args);
 IF p_action='access' THEN
   RETURN jsonb_build_object('profileId',v_key.id,'scope',
     CASE WHEN p_prepare IS TRUE THEN v_result->>'scope' ELSE 'read' END);
 END IF;
 RETURN v_result;
EXCEPTION WHEN raise_exception THEN
 IF SQLERRM='MCP_ACCESS' THEN RAISE EXCEPTION 'MCP_OAUTH_ACCESS' USING ERRCODE='42501'; END IF;
 RAISE;
END $$;
REVOKE ALL ON FUNCTION public.erp27_mcp_oauth_call(text,text,text,boolean,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.erp27_mcp_oauth_call(text,text,text,boolean,text,jsonb) TO service_role;
