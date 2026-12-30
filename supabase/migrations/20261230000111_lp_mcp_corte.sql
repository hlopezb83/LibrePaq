-- Corte de lectura. Única entrada externa por erp27_mcp_call y la variante OAuth.
-- La misma instantánea STABLE se conserva durante filtros, sumas y detalle.
CREATE FUNCTION public.erp27_mcp_hash(input text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
 SELECT encode(sha256(convert_to(input,'UTF8')),'hex')
$$;

CREATE FUNCTION public.erp27_mcp_fiscal_read(c text, actor_id uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 -- Los datos fiscales requieren la vinculación del despacho y una autorización expresa.
 SELECT EXISTS (SELECT FROM public.companies co JOIN public.user_profiles p ON p.id=actor_id::text
   WHERE co.id=c AND p.status='ACTIVO' AND NOT coalesce(p.is_superadmin,false)
     AND coalesce(p.platform_role,'NONE')='NONE' AND public.fiscal_firm_owner(c) IS NOT NULL
     AND (public.fiscal_firm_owner(c)=actor_id::text OR EXISTS (
       SELECT FROM public.fiscal_firm_team(c) t WHERE t.user_id=actor_id::text AND t.authorized AND t.can_approve)))
$$;

-- No se usa count/max como versión. Incluir también cambios sin alta ni baja, revisiones
-- de soporte y apertura. No incluir actividad de sesiones o marcas de último uso.
CREATE FUNCTION public.erp27_mcp_cut(c text, scope_book jsonb, fiscal boolean) RETURNS text
LANGUAGE sql STABLE SET search_path='' SET timezone='UTC' AS $$
 WITH rows(src,val) AS (
   SELECT 'a',to_jsonb(a) FROM public.accounts a WHERE a.company_id=c
   UNION ALL SELECT 'p',to_jsonb(p)-'created_at' FROM public.polizas p WHERE p.company_id=c
   UNION ALL SELECT 'm',to_jsonb(m) FROM public.poliza_movements m JOIN public.polizas p ON p.id=m.poliza_id WHERE p.company_id=c
   UNION ALL SELECT 'd',to_jsonb(d)-'created_at' FROM public.cfdi_documents d WHERE d.company_id=c
   UNION ALL SELECT 'x',to_jsonb(x)-'created_at' FROM public.poliza_cfdis x WHERE x.company_id=c
   UNION ALL SELECT 's',to_jsonb(s) FROM public.sat_checks s WHERE s.company_id=c
   UNION ALL SELECT 'v',to_jsonb(v) FROM public.bank_registry_settings v WHERE v.company_id=c
   UNION ALL SELECT 'a0',to_jsonb(a) FROM public.lc_mappings a WHERE a.company_id=c
   UNION ALL SELECT 'a1',to_jsonb(a) FROM public.lc_account_roles a WHERE a.company_id=c
   UNION ALL SELECT 'a2',to_jsonb(a)-'received_at' FROM public.erp27_bank_catalogs a WHERE a.company_id=c
   UNION ALL SELECT 'b',to_jsonb(b) FROM public.bank_statement_lines b WHERE b.company_id=c
   UNION ALL SELECT 'z',to_jsonb(z)-'created_at' FROM public.bank_statement_matches z WHERE z.company_id=c
   UNION ALL SELECT 'e',jsonb_build_array(to_jsonb(e)-'receipt',public.erp27_mcp_document_current(e)) FROM public.erp27_bank_evidence e WHERE e.company_id=c
   UNION ALL SELECT 'imports',to_jsonb(i)-ARRAY['imported_at','imported_by'] FROM public.erp27_bank_imports i WHERE i.company_id=c
   UNION ALL SELECT 'o',to_jsonb(o) FROM public.erp27_bank_origin o WHERE o.company_id=c
   UNION ALL SELECT 'w',to_jsonb(w) FROM public.erp27_bank_withdrawals w WHERE w.company_id=c
   UNION ALL SELECT 'r',to_jsonb(r) FROM public.erp27_reviews r WHERE r.company_id=c
   UNION ALL SELECT 'l',to_jsonb(l)-ARRAY['created_at','updated_at'] FROM public.lc_proposals l WHERE l.company_id=c
   UNION ALL SELECT 'role',to_jsonb(i) FROM public.lc_line_roles i WHERE i.company_id=c
   UNION ALL SELECT 'shipment',to_jsonb(i) FROM public.lc_shipments i WHERE i.company_id=c
   UNION ALL SELECT 't',jsonb_build_array(to_jsonb(t)-ARRAY['received_at','connection_key'],
     t.connection_key=public.lc_monthly_key(l), t.generated_at<statement_timestamp()-interval '24 hours',
     EXISTS(SELECT FROM public.lc_proposals p WHERE p.company_id=c AND p.updated_at>least(t.received_at,t.generated_at)
      AND least(p.data->>'date',p.data->>'paymentOn',p.data->>'cancelledOn')<=t.period::text))
      FROM public.lc_monthly_snapshots t JOIN public.lc_links l USING(company_id) WHERE t.company_id=c
   UNION ALL SELECT 'f',jsonb_build_array(f.id,f.month,f.target,f.digest,f.payload,f.bank_ref)
     FROM public.fiscal_evidence f WHERE fiscal AND f.company_id=c
   UNION ALL SELECT 'u',jsonb_build_array(u.org_id,u.cutoff,u.source_paused,u.source_suspended,u.receive_suspended)
     FROM public.lc_links u WHERE u.company_id=c
   UNION ALL SELECT 'ra',to_jsonb(a) FROM public.rebuild_accounts a WHERE a.book_id=(scope_book->>'id')::uuid
   UNION ALL SELECT 'rj',to_jsonb(a) FROM public.rebuild_journals a WHERE a.book_id=(scope_book->>'id')::uuid
   UNION ALL SELECT 'rm',to_jsonb(a) FROM public.rebuild_lines a WHERE a.book_id=(scope_book->>'id')::uuid
   UNION ALL SELECT 'rg',to_jsonb(a) FROM public.rebuild_groups a WHERE a.book_id=(scope_book->>'id')::uuid
   UNION ALL SELECT 'rp',to_jsonb(a) FROM public.rebuild_parts a WHERE a.book_id=(scope_book->>'id')::uuid
   UNION ALL SELECT 'rc',to_jsonb(a) FROM public.rebuild_cash_lines a WHERE a.book_id=(scope_book->>'id')::uuid
   UNION ALL SELECT 'rb',to_jsonb(a) FROM public.rebuild_bridge_origins a WHERE a.book_id=(scope_book->>'id')::uuid
   UNION ALL SELECT 'rl',to_jsonb(a) FROM public.rebuild_posted a WHERE a.book=(scope_book->>'id')::uuid
 ), marks AS (SELECT src||public.erp27_mcp_hash(val::text) h FROM rows)
 SELECT public.erp27_mcp_hash(jsonb_build_array('v1',c,scope_book,fiscal,string_agg(h,'' ORDER BY h COLLATE "C"))::text) FROM marks
$$;

CREATE FUNCTION public.erp27_mcp_page(k public.erp27_mcp_keys, action text, args jsonb, version_id text)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE n int:=coalesce((args->>'limit')::int,50); pos int:=0; token text:=args->>'cursor'; binding_ text;
BEGIN
 IF n NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
 IF args?'dataVersion' AND args->>'dataVersion' IS DISTINCT FROM version_id THEN RAISE EXCEPTION 'MCP_CUT'; END IF;
 binding_:=jsonb_build_array(k.id,k.actor,k.company_id,k.digest,k.binding,action,args-ARRAY['cursor','dataVersion'],version_id)::text;
 IF args?'cursor' THEN
   IF token IS NULL OR token !~ '^[1-9][0-9]{0,8}[.][a-f0-9]{64}[.][a-f0-9]{64}$' THEN RAISE EXCEPTION 'MCP_CURSOR'; END IF;
   IF split_part(token,'.',2)<>version_id THEN RAISE EXCEPTION 'MCP_CUT'; END IF;
   pos:=split_part(token,'.',1)::int;
   IF split_part(token,'.',3)<>public.erp27_mcp_hash(binding_||':'||pos) THEN RAISE EXCEPTION 'MCP_CURSOR'; END IF;
 END IF;
 RETURN jsonb_build_object('skip',pos,'size',n,'next',
    (pos+n)||'.'||version_id||'.'||public.erp27_mcp_hash(binding_||':'||(pos+n)));
END $$;

CREATE FUNCTION public.erp27_mcp_catalog(c text, b uuid)
RETURNS TABLE(id text,code text,name text,nature text,category text,currency text,parent_code text,
  sat text,level integer,postable boolean,opening numeric)
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT a.id,a.code,a.name,a.nature,a.type,a.currency,a.parent_code,a.sat_group_code,a.level,a.is_affectable,a.initial_balance
 FROM public.accounts a WHERE b IS NULL AND a.company_id=c
 UNION ALL
 SELECT a.id::text,a.code,a.name,a.nature,coalesce(src.type,'ACTIVO'),a.currency,p.code,a.sat_group,
   coalesce(src.level,3),a.postable,CASE WHEN a.is_bank AND a.postable THEN a.opening ELSE coalesce(a.opening,src.initial_balance,0) END
 FROM public.rebuild_accounts a JOIN public.rebuild_books k ON k.id=a.book_id
 JOIN public.rebuild_runs r ON r.id=k.run_id AND r.company_id=c
 LEFT JOIN public.rebuild_accounts p ON p.book_id=b AND p.id=a.parent_id
 LEFT JOIN LATERAL jsonb_to_recordset(r.source_catalog->'accounts') src(id text,type text,level int,initial_balance numeric)
   ON src.id=a.source_id WHERE a.book_id=b
$$;

CREATE FUNCTION public.erp27_mcp_accounts_in(c text, b uuid, selected text, descendants boolean)
RETURNS TABLE(id text) LANGUAGE sql STABLE SET search_path='' AS $$
 WITH RECURSIVE catalog AS MATERIALIZED (SELECT * FROM public.erp27_mcp_catalog(c,b)),
 tree AS (SELECT a.id,a.code FROM catalog a WHERE selected IS NULL OR a.id=selected
   UNION SELECT child.id,child.code FROM catalog child JOIN tree p ON child.parent_code=p.code
     WHERE selected IS NOT NULL AND descendants)
 SELECT tree.id FROM tree
$$;

-- Los borradores conservan su identidad. Las partidas posteriores a la captura siguen
-- la misma fuente que rebuild_live. Nunca se mezclan movimientos de ambos libros.
CREATE FUNCTION public.erp27_mcp_journals(c text, b uuid)
RETURNS TABLE(jid text,yr int,period int,day date,kind text,number_ int,memo text,origin text,
  status text,affects boolean,doc text,reverses text)
LANGUAGE sql STABLE SET search_path='' SET timezone='UTC' AS $$
 SELECT p.id,p.ejercicio,p.periodo,p.fecha::date,p.tipo,p.folio,p.concepto,p.origin,p.review_status,
    p.review_status='APROBADA' OR NOT (SELECT public.bank_registry_active(c)),upper(p.cfdi_uuid),p.reversed_poliza_id
 FROM public.polizas p WHERE b IS NULL AND p.company_id=c
 UNION ALL
 SELECT j.source_id,r.fiscal_year,j.period,(j.original->>'fecha')::timestamptz::date,j.original->>'tipo',
   (j.original->>'folio')::int,j.original->>'concepto',j.original->>'origin',j.original->>'review_status',
   j.original->>'review_status'='APROBADA',upper(j.original->>'cfdi_uuid'),j.original->>'reversed_poliza_id'
 FROM public.rebuild_journals j JOIN public.rebuild_books k ON k.id=j.book_id
 JOIN public.rebuild_runs r ON r.id=k.run_id AND r.company_id=c WHERE j.book_id=b
 UNION ALL
 SELECT DISTINCT x->>'poliza_id',r.fiscal_year,(x#>>'{polizas,periodo}')::int,
   (x#>>'{polizas,fecha}')::timestamptz::date,x#>>'{polizas,tipo}',(x#>>'{polizas,folio}')::int,
   x#>>'{polizas,concepto}',x#>>'{polizas,origin}','APROBADA',true,NULL,NULL
 FROM public.rebuild_posted a JOIN public.rebuild_runs r ON r.id=a.run_id AND r.company_id=c
 CROSS JOIN LATERAL jsonb_array_elements(a.movements) x
 WHERE a.book=b AND x#>>'{polizas,company_id}'=c AND (x#>>'{polizas,ejercicio}')::int=r.fiscal_year
$$;

CREATE FUNCTION public.erp27_mcp_moves(c text, b uuid)
RETURNS TABLE(mid text,jid text,aid text,dr numeric,cr numeric,reference text,memo text,doc text,
   dr_me numeric,cr_me numeric,rate numeric,seq int)
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT m.id,p.id,m.account_id,m.cargo,m.abono,m.referencia,m.concepto,upper(m.cfdi_uuid),
   m.cargo_me,m.abono_me,m.tipo_cambio,m.line_position::int
 FROM public.polizas p JOIN public.poliza_movements m ON m.poliza_id=p.id
 JOIN public.accounts a ON a.id=m.account_id AND a.company_id=c WHERE b IS NULL AND p.company_id=c
 UNION ALL
 SELECT l.source_id,l.journal_id,a.id::text,l.debit,l.credit,l.original->>'referencia',l.original->>'concepto',
   upper(l.original->>'cfdi_uuid'),(l.original->>'cargo_me')::numeric,(l.original->>'abono_me')::numeric,
   (l.original->>'tipo_cambio')::numeric,(l.original->>'line_position')::int
 FROM public.rebuild_lines l JOIN public.rebuild_accounts a ON a.id=l.account_id AND a.book_id=b
 JOIN public.rebuild_books k ON k.id=l.book_id JOIN public.rebuild_runs r ON r.id=k.run_id AND r.company_id=c
 WHERE l.book_id=b
 UNION ALL
 SELECT x->>'source',x->>'poliza_id',a.id::text,(x->>'cargo')::numeric,(x->>'abono')::numeric,x->>'referencia',
    x->>'concepto',upper(x->>'cfdi_uuid'),(x->>'cargo_me')::numeric,(x->>'abono_me')::numeric,
    (x->>'tipo_cambio')::numeric,(x->>'line_position')::int
 FROM public.rebuild_posted p JOIN public.rebuild_runs r ON r.id=p.run_id AND r.company_id=c
 CROSS JOIN LATERAL jsonb_array_elements(p.movements) x
 JOIN public.rebuild_accounts a ON a.book_id=b AND a.id::text=x->>'account_id'
 WHERE p.book=b AND x#>>'{polizas,company_id}'=c AND (x#>>'{polizas,ejercicio}')::int=r.fiscal_year
$$;

CREATE FUNCTION public.erp27_mcp_links(c text,b uuid)
RETURNS TABLE(jid text,doc text,via text[]) LANGUAGE sql STABLE SET search_path='' AS $$
 WITH journals AS MATERIALIZED (SELECT * FROM public.erp27_mcp_journals(c,b)),
 edges AS (
   SELECT j.jid,j.doc,'header' AS via FROM journals j WHERE j.doc IS NOT NULL
   UNION ALL SELECT m.jid,m.doc,'line' FROM public.erp27_mcp_moves(c,b) m WHERE m.doc IS NOT NULL
   UNION ALL SELECT x.poliza_id,upper(x.cfdi_uuid),'relation' FROM public.poliza_cfdis x WHERE x.company_id=c AND b IS NULL
   UNION ALL SELECT d.poliza_id,upper(d.uuid),'vault' FROM public.cfdi_documents d WHERE d.company_id=c AND b IS NULL
 )
 SELECT e.jid,e.doc,array_agg(DISTINCT e.via ORDER BY e.via)
 FROM edges e JOIN journals j ON j.jid=e.jid WHERE nullif(e.doc,'') IS NOT NULL
 GROUP BY e.jid,e.doc
$$;

-- Referencias operativas breves. No transmitir números completos de cuentas o tarjetas.
CREATE FUNCTION public.erp27_mcp_excerpt(v text) RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
 SELECT left(regexp_replace(regexp_replace(v,'[[:cntrl:]]',' ','g'),'([0-9][ -]?){10,19}','…','g'),160)
$$;

REVOKE ALL ON FUNCTION public.erp27_mcp_hash(text) FROM PUBLIC,anon,authenticated,service_role,authenticator;
REVOKE ALL ON FUNCTION public.erp27_mcp_fiscal_read(text,uuid) FROM PUBLIC,anon,authenticated,service_role,authenticator;
REVOKE ALL ON FUNCTION public.erp27_mcp_cut(text,jsonb,boolean) FROM PUBLIC,anon,authenticated,service_role,authenticator;
REVOKE ALL ON FUNCTION public.erp27_mcp_page(public.erp27_mcp_keys,text,jsonb,text) FROM PUBLIC,anon,authenticated,service_role,authenticator;
REVOKE ALL ON FUNCTION public.erp27_mcp_catalog(text,uuid) FROM PUBLIC,anon,authenticated,service_role,authenticator;
REVOKE ALL ON FUNCTION public.erp27_mcp_accounts_in(text,uuid,text,boolean) FROM PUBLIC,anon,authenticated,service_role,authenticator;
REVOKE ALL ON FUNCTION public.erp27_mcp_journals(text,uuid) FROM PUBLIC,anon,authenticated,service_role,authenticator;
REVOKE ALL ON FUNCTION public.erp27_mcp_moves(text,uuid) FROM PUBLIC,anon,authenticated,service_role,authenticator;
REVOKE ALL ON FUNCTION public.erp27_mcp_links(text,uuid) FROM PUBLIC,anon,authenticated,service_role,authenticator;
REVOKE ALL ON FUNCTION public.erp27_mcp_excerpt(text) FROM PUBLIC,anon,authenticated,service_role,authenticator;
