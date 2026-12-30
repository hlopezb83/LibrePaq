-- Catálogos anteriores. Se conserva el resultado de la invocación sin parámetros
-- de página. La consulta extendida sigue revalidando piloto, permiso y soporte.
DO $copy$
DECLARE
 src text:=pg_get_functiondef('public.erp27_mcp_rebuild_candidates(text,uuid,jsonb)'::regprocedure);
BEGIN
 IF strpos(src,'ORDER BY day,movement LIMIT 101')=0 OR strpos(src,'FROM bounded LIMIT 100')=0
    OR strpos(src,'count(*)>100 FROM bounded')=0 THEN RAISE EXCEPTION 'Revisar consulta de candidatos'; END IF;
 src:=replace(src,'erp27_mcp_rebuild_candidates(c text, u uuid, args jsonb)',
      'erp27_mcp_rebuild_page(c text, u uuid, args jsonb, off_ int, n int)');
 src:=replace(src,'ORDER BY day,movement LIMIT 101','ORDER BY day,movement');
 src:=replace(src,'FROM bounded LIMIT 100','FROM bounded ORDER BY day,movement OFFSET off_ LIMIT n');
 src:=replace(src,$q$'truncated',(SELECT count(*)>100 FROM bounded)$q$,
       $q$'matchedCount',(SELECT count(*) FROM bounded),'truncated',(SELECT count(*)>off_+n FROM bounded)$q$);
 IF strpos(src,'erp27_mcp_rebuild_page(')=0 THEN RAISE EXCEPTION 'Firma inesperada de candidatos'; END IF;
 EXECUTE src;
END $copy$;
REVOKE ALL ON FUNCTION public.erp27_mcp_rebuild_page(text,uuid,jsonb,int,int) FROM PUBLIC,anon,authenticated,service_role,authenticator;

CREATE FUNCTION public.erp27_mcp_read(k public.erp27_mcp_keys, action text, args jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $$
DECLARE
 c text:=k.company_id; y int:=(args->>'year')::int; lo int:=(args->>'fromPeriod')::int; hi int:=(args->>'toPeriod')::int;
 b uuid:=(args->>'bookId')::uuid; scope_ jsonb; result jsonb; pg jsonb; off_ int; n int;
 version_id text; ledger_id text; fiscal boolean; now_ timestamptz:=statement_timestamp();
 legacy boolean:=action IN ('consultar_cuentas','candidatos_reconstruccion');
 review boolean:=action IN ('auditar_periodo','consultar_hallazgos');
BEGIN
 IF k.expires_at<=clock_timestamp() OR k.revoked_at IS NOT NULL OR k.binding IS DISTINCT FROM public.erp27_mcp_binding(c,k.actor)
   THEN RAISE EXCEPTION 'MCP_ACCESS'; END IF;
 fiscal:=public.erp27_mcp_fiscal_read(c,k.actor);
 IF action='consultar_cuentas' THEN
   IF args-ARRAY['prefix','cursor','limit','dataVersion']<>'{}' OR coalesce(args->>'prefix','') !~ '^[0-9.-]{0,32}$'
     THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
   scope_:='{"kind":"traditional"}';
 ELSE
   IF y IS NULL OR y NOT BETWEEN 2000 AND 2200 OR (NOT legacy AND (lo IS NULL OR hi IS NULL
      OR lo NOT BETWEEN 1 AND 13 OR hi NOT BETWEEN lo AND 13 OR (action='consultar_cfdi' AND hi>12)))
     OR args ?| ARRAY['company','companyId','actor','scope','userId','skip','offset']
     OR (action='consultar_auxiliar' AND NOT args?'accountId')
     OR (args?'detail' AND (action<>'consultar_cfdi' OR args->>'detail'<>'payments' OR NOT args?'uuid'))
     OR (action='consultar_hallazgos' AND NOT args?'dataVersion')
     OR ((args->>'minAmount')::numeric>(args->>'maxAmount')::numeric)
     THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
   scope_:=public.erp27_mcp_bank_book(c,k.actor,y,CASE WHEN legacy THEN args||'{"book":"reconstructed"}' ELSE args END);
   IF NOT legacy THEN
     IF b IS NULL AND args ?| ARRAY['generation','revision'] THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
     IF b IS NOT NULL AND ((args->'generation') IS DISTINCT FROM scope_->'generation'
       OR (args->'revision') IS DISTINCT FROM scope_->'revision') THEN RAISE EXCEPTION 'MCP_CUT'; END IF;
     IF args?'accountId' AND NOT EXISTS(SELECT FROM public.erp27_mcp_catalog(c,b) a WHERE a.id=args->>'accountId')
       THEN RAISE EXCEPTION 'MCP_ACCOUNT'; END IF;
     IF b IS NOT NULL AND (EXISTS (
       SELECT FROM public.rebuild_lines l LEFT JOIN public.rebuild_accounts a ON a.book_id=b AND a.id=l.account_id
       LEFT JOIN public.rebuild_journals j ON j.book_id=b AND j.source_id=l.journal_id
       WHERE l.book_id=b AND (a.postable IS NOT TRUE OR j.source_id IS NULL))
       OR EXISTS (SELECT FROM public.rebuild_posted t CROSS JOIN LATERAL jsonb_array_elements(t.movements) m
         LEFT JOIN public.rebuild_accounts a ON a.book_id=b AND a.id::text=m->>'account_id'
         WHERE t.book=b AND (a.postable IS NOT TRUE OR m#>>'{polizas,company_id}' IS DISTINCT FROM c
           OR m#>>'{polizas,ejercicio}' IS DISTINCT FROM y::text))
       OR EXISTS (SELECT FROM public.erp27_mcp_moves(c,b) m GROUP BY m.mid HAVING count(*)>1))
       THEN RAISE EXCEPTION 'MCP_EVIDENCE'; END IF;
   END IF;
 END IF;
 ledger_id:=public.erp27_mcp_cut(c,scope_,fiscal);
 version_id:=CASE WHEN review THEN public.erp27_mcp_hash(jsonb_build_array('revision-v1',ledger_id,lo,hi,
    args->'accountId',args->'rules')::text) ELSE ledger_id END;
 pg:=public.erp27_mcp_page(k,action,args,version_id);
 n:=(pg->>'size')::int; off_:=(pg->>'skip')::int;

 IF action='consultar_cuentas' THEN
   WITH matches AS MATERIALIZED (
     SELECT a.id,a.code,public.erp27_mcp_excerpt(a.name) AS name,a.currency,a.parent_code AS "parentCode",a.sat_group_code AS "satGroupCode"
     FROM public.accounts a WHERE a.company_id=c AND a.is_affectable AND a.currency='MXN'
       AND a.code !~ '^10[12]([.-]|$)' AND a.code LIKE coalesce(args->>'prefix','')||'%'
   )
   SELECT jsonb_build_object('matchedCount',(SELECT count(*) FROM matches),
     'accounts',coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.code,t.id),'[]')) INTO result
     FROM (SELECT * FROM matches ORDER BY code,id OFFSET off_ LIMIT n) t;
 ELSIF action='candidatos_reconstruccion' THEN
   result:=public.erp27_mcp_rebuild_page(c,k.actor,args-ARRAY['cursor','limit','dataVersion'],off_,n);
 ELSIF action='consultar_polizas' THEN
   result:=public.erp27_mcp_find_journals(c,b,args,off_,n);
 ELSIF action='consultar_cfdi' THEN
   result:=public.erp27_mcp_find_docs(c,b,args,off_,n);
 ELSIF action IN ('consultar_balanza','consultar_auxiliar','estados_financieros') THEN
   result:=jsonb_build_object('finance',public.erp27_mcp_finance(c,b,args));
   IF action='consultar_auxiliar' THEN result:=result||jsonb_build_object('ledger',public.erp27_mcp_ledger(c,b,args,off_,n)); END IF;
 ELSIF review THEN
   result:=jsonb_build_object('audit',public.erp27_mcp_audit_sources(c,b,args,fiscal));
 ELSE RAISE EXCEPTION 'MCP_TOOL';
 END IF;
 IF legacy THEN
   RETURN result||jsonb_build_object('dataVersion',version_id,'asOf',now_,
     'nextCursor',CASE WHEN (result->>'matchedCount')::int>off_+n THEN pg->>'next' END);
 END IF;
 RETURN jsonb_build_object('scope',scope_||jsonb_build_object('company',c,'fromPeriod',lo,'toPeriod',hi,
    'simulation',b IS NOT NULL,'unit','MXN'),'asOf',now_,'dataVersion',version_id,'ledgerVersion',ledger_id,'page',pg,'payload',result);
EXCEPTION WHEN data_exception THEN RAISE EXCEPTION 'MCP_INPUT';
END $$;

-- Ampliar exclusivamente la lista de lectura. Las operaciones de preparación no cambian.
DO $upgrade$
DECLARE
 api text:=pg_get_functiondef('public.erp27_mcp_call(text,text,jsonb)'::regprocedure);
 oauth text:=pg_get_functiondef('public.erp27_mcp_oauth_call(text,text,text,boolean,text,jsonb)'::regprocedure);
 anchor text:=$s$IF p_tool='expediente_poliza' THEN$s$;
 item text:=$s$'expediente_poliza','estado_recepcion','access'$s$;
 names text:=$s$'consultar_polizas','consultar_cfdi','consultar_balanza','consultar_auxiliar','estados_financieros','auditar_periodo','consultar_hallazgos'$s$;
BEGIN
 IF cardinality(string_to_array(api,anchor))<>2 OR cardinality(string_to_array(oauth,item))<>2
   OR strpos(api,'erp27_mcp_read(k,')>0 THEN RAISE EXCEPTION 'Cambió la entrada del conector'; END IF;
 EXECUTE replace(api,anchor,'IF p_tool IN ('||names||$s$) OR
   (p_tool IN ('consultar_cuentas','candidatos_reconstruccion') AND p_args ?| ARRAY['cursor','limit','dataVersion'])
   THEN RETURN public.erp27_mcp_read(k,p_tool,p_args); END IF;
  $s$||anchor);
 EXECUTE replace(oauth,item,names||','||item);
END $upgrade$;

REVOKE ALL ON FUNCTION public.erp27_mcp_read(public.erp27_mcp_keys,text,jsonb) FROM PUBLIC,anon,authenticated,service_role,authenticator;
