-- El borrador puede liberar una distribución aprobada sin sustituir el PDF.
-- Los cruces ajenos se conservan y el mismo circuito de reversión deja el acuse.
CREATE FUNCTION public.rebuild_unapply_group_plan(b uuid, co text, target uuid)
RETURNS TABLE(details jsonb, archive jsonb) LANGUAGE sql STABLE SET search_path='' AS $$
  WITH chosen AS MATERIALIZED (
    SELECT g.* FROM public.rebuild_groups g JOIN public.rebuild_books k ON k.id=g.book_id AND k.kind='draft'
    JOIN public.rebuild_runs r ON r.id=k.run_id AND r.company_id=co
    WHERE g.book_id=b AND g.proposal=target AND g.status='approved'
  ), selected AS MATERIALIZED (
    SELECT p.*,l.account_id,l.value_date,l.amount,l.evidence,a.bank_id,a.currency,a.code||' · '||a.name AS account_label,
      o.statement_id,o.version,o.source_id,o.source_account,m.journal_id
    FROM chosen g JOIN public.rebuild_parts p USING(book_id,proposal)
    JOIN public.rebuild_cash_lines l ON l.book_id=p.book_id AND l.id=p.line_id
    JOIN public.rebuild_accounts a ON a.book_id=l.book_id AND a.id=l.account_id AND a.is_bank AND a.postable
    JOIN public.rebuild_bridge_origins o ON o.book_id=p.book_id AND o.line_id=p.line_id
    JOIN public.rebuild_lines m ON m.book_id=p.source_book AND m.source_id=p.movement
  ), header AS (
    SELECT statement_id,s.version,bank_id,currency,account_label
    FROM selected s GROUP BY statement_id,s.version,source_account,bank_id,currency,account_id,account_label
    HAVING count(*)=(SELECT count(*) FROM chosen g JOIN public.rebuild_parts p USING(book_id,proposal))
  ), verified AS MATERIALIZED (
    SELECT h.*,e.payload->>'support' AS support
    FROM header h JOIN public.erp27_bank_evidence e ON e.company_id=co AND e.statement_id=h.statement_id
      AND e.version=(SELECT max(n.version) FROM public.erp27_bank_evidence n
        WHERE n.company_id=co AND n.statement_id=h.statement_id)
    JOIN public.erp27_pilot p ON p.company_id=e.company_id
    JOIN public.lc_links l ON l.company_id=e.company_id AND l.active AND l.revoked_at IS NULL
      AND NOT l.receive_suspended AND NOT l.source_suspended AND l.org_id::text=e.payload->>'org' AND e.starts>=l.cutoff
    WHERE e.version=h.version AND e.payload->>'status'='verified' AND public.erp27_mcp_document_current(e)
      AND e.payload->>'bankId'=h.bank_id::text AND e.payload->>'currency'=h.currency
      AND NOT EXISTS(SELECT FROM public.rebuild_rectifications r JOIN public.rebuild_books k ON k.run_id=r.run_id
        WHERE k.id=b AND r.kind='statement' AND r.status='pending' AND r.target=h.statement_id)
      AND NOT EXISTS(SELECT FROM selected p WHERE p.evidence IS DISTINCT FROM e.payload->>'support'
        OR NOT EXISTS(SELECT FROM jsonb_array_elements(e.payload->'lines') v WHERE v->>'id'=p.source_id::text
          AND (v->>'date')::date=p.value_date AND (v->>'amount')::numeric=p.amount))
  ), affected_lines AS MATERIALIZED (
    SELECT line_id,value_date,currency,amount,sum(nominal) AS removed FROM selected
    GROUP BY line_id,value_date,currency,amount
  ), affected_moves AS (
    SELECT DISTINCT source_book,movement FROM selected
  ), survivors AS MATERIALIZED (
    SELECT p.*,g.status FROM public.rebuild_parts p JOIN public.rebuild_groups g USING(book_id,proposal)
    WHERE p.book_id=b AND p.proposal<>target AND g.status IN ('pending','approved')
      AND (p.line_id IN (SELECT line_id FROM affected_lines) OR (p.source_book,p.movement) IN (SELECT * FROM affected_moves))
  ), by_line AS MATERIALIZED (
    SELECT l.*,coalesce(s.applied,0) AS applied,coalesce(s.nominal,0) AS nominal,
      coalesce(s.mxn,0) AS mxn,s.lo,s.hi FROM affected_lines l CROSS JOIN LATERAL (
        SELECT sum(p.nominal) FILTER(WHERE p.status='approved') AS applied,sum(p.nominal) AS nominal,
          sum(p.mxn) AS mxn,min(p.rate) AS lo,max(p.rate) AS hi
        FROM survivors p WHERE p.line_id=l.line_id
      ) s
  ), by_move AS (
    SELECT m.debit+m.credit AS total,a.currency,s.*,
      coalesce((m.original->>(CASE WHEN m.debit>0 THEN 'cargo_me' ELSE 'abono_me' END))::numeric,0) AS foreign_amount,
      coalesce((m.original->>(CASE WHEN m.debit>0 THEN 'abono_me' ELSE 'cargo_me' END))::numeric,0) AS opposite,
      (m.original->>'tipo_cambio')::numeric AS original_rate
    FROM affected_moves t JOIN public.rebuild_lines m ON m.book_id=t.source_book AND m.source_id=t.movement
    JOIN public.rebuild_accounts a ON a.book_id=m.book_id AND a.id=m.account_id
    CROSS JOIN LATERAL (
      SELECT sum(p.nominal) AS nominal,sum(p.mxn) AS mxn,min(p.rate) AS lo,max(p.rate) AS hi,
        bool_and(d.currency='USD') AS all_usd FROM survivors p
      JOIN public.rebuild_cash_lines l ON l.book_id=p.book_id AND l.id=p.line_id
      JOIN public.rebuild_accounts d ON d.book_id=l.book_id AND d.id=l.account_id
      WHERE p.source_book=t.source_book AND p.movement=t.movement HAVING count(*)>0
    ) s
  ), posted AS MATERIALIZED (
    SELECT DISTINCT l.journal_id FROM public.rebuild_lines l JOIN selected p ON p.id=l.allocation_id
    WHERE l.book_id=b
  ), copies AS (
    SELECT v.*,jsonb_build_object('statement',jsonb_build_object('id',v.statement_id,'version',v.version,'support',v.support),
       'groups',(SELECT jsonb_agg(to_jsonb(g)) FROM chosen g),
       'parts',(SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.rebuild_parts p WHERE p.book_id=b AND p.proposal=target),
       'transit','[]'::jsonb,
       'cash',(SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM public.rebuild_cash_lines l
         JOIN affected_lines a ON a.line_id=l.id WHERE l.book_id=b),
       'journals',coalesce((SELECT jsonb_agg(to_jsonb(j) ORDER BY j.source_id) FROM public.rebuild_journals j
         JOIN posted p ON p.journal_id=j.source_id WHERE j.book_id=b),'[]'),
       'lines',coalesce((SELECT jsonb_agg(to_jsonb(l) ORDER BY l.source_id) FROM public.rebuild_lines l
         JOIN posted p USING(journal_id) WHERE l.book_id=b),'[]')
    ) AS snapshot FROM verified v
    -- Conservar exactamente la valuación de las aplicaciones que quedan.
    WHERE NOT EXISTS(SELECT FROM by_line l WHERE l.lo IS NOT NULL AND
      (l.nominal>abs(l.amount) OR l.lo<>l.hi OR l.mxn+round((abs(l.amount)-l.nominal)*l.lo,2)<>round(abs(l.amount)*l.lo,2)
       OR (l.nominal=abs(l.amount))<>(l.mxn=round(abs(l.amount)*l.lo,2))))
    AND NOT EXISTS(SELECT FROM by_move m WHERE m.mxn>m.total OR m.opposite<>0 OR m.foreign_amount<0
      OR (m.currency='USD' AND m.foreign_amount=0) OR (m.foreign_amount>0 AND (NOT m.all_usd OR m.nominal>m.foreign_amount
       OR (m.mxn=m.total)<>(m.nominal=m.foreign_amount) OR m.lo<>m.hi OR round(m.foreign_amount*m.lo,2)<>m.total
       OR round((m.foreign_amount-m.nominal)*m.lo,2)<>m.total-m.mxn OR (m.original_rate IS NOT NULL AND
         (m.original_rate<=0 OR m.original_rate=1 OR round(m.lo,6)<>m.original_rate OR round(m.foreign_amount*m.original_rate,2)<>m.total)))))
  )
  SELECT jsonb_build_object('kind','allocation_group','targetGroup',target,'bookId',b,
    'statement',c.statement_id,'version',c.version,'support',c.support,'account',c.account_label,'currency',c.currency,
    'signature',encode(sha256(convert_to(jsonb_build_array(c.snapshot,
      (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.id) FROM survivors s))::text,'UTF8')),'hex'),
    'changes','[]'::jsonb,'transit','[]'::jsonb,
    'parts',(SELECT jsonb_agg(jsonb_build_object('proposal',p.proposal,'status','approved','journal',p.journal_id,
      'movement',p.movement,'line',p.line_id,'date',p.value_date,'amount',p.amount::text,'currency',p.currency,
      'nominal',p.nominal::text,'rate',p.rate::text,'mxn',p.mxn::text) ORDER BY p.id) FROM selected p),
    'impact',(SELECT jsonb_agg(jsonb_build_object('line',l.line_id,'date',l.value_date,'amount',l.amount::text,
      'currency',l.currency,'appliedBefore',(l.applied+l.removed)::numeric(18,2)::text,
      'appliedAfter',l.applied::numeric(18,2)::text,'remainingBefore',(abs(l.amount)-l.applied-l.removed)::numeric(18,2)::text,
      'remainingAfter',(abs(l.amount)-l.applied)::numeric(18,2)::text) ORDER BY l.line_id) FROM by_line l),
    'journals',coalesce((SELECT jsonb_agg(journal_id ORDER BY journal_id) FROM posted),'[]')),
    c.snapshot FROM copies c
$$;
REVOKE ALL ON FUNCTION public.rebuild_unapply_group_plan(uuid,text,uuid)
  FROM PUBLIC,anon,authenticated,authenticator,service_role;

DO $extend$
DECLARE
  ddl text:=pg_get_functiondef('public.unapply_exercise(text,integer,text,jsonb)'::regprocedure);
  old_list text:=$old$  IF p_action<>'list' THEN
    reason_text:=$old$;
  old_options text:=$old$    FOR entry IN SELECT p.* FROM public.rebuild_rectify_statements(b) s
      CROSS JOIN LATERAL public.rebuild_unapply_plan(b,p_company,s) p
      WHERE s->'reserved'='true' AND NOT EXISTS(SELECT FROM public.rebuild_rectifications r
        WHERE r.run_id=batch.id AND r.kind='statement' AND r.status='pending' AND r.target=(s->>'target')::uuid)
      ORDER BY p.details->>'statement'$old$;
BEGIN
  IF cardinality(string_to_array(ddl,old_list))<>2 OR cardinality(string_to_array(ddl,old_options))<>2
    OR cardinality(string_to_array(ddl,'statement_id uuid; decision boolean;'))<>2
    OR cardinality(string_to_array(ddl,$old$p_data-ARRAY['run','revision']<>'{}'$old$))<>2
    OR cardinality(string_to_array(ddl,$old$p_data-ARRAY['run','revision','request','reason','signature','evidence']<>'{}'$old$))<>2
    THEN RAISE EXCEPTION 'Revisa el contrato de desaplicación antes de añadir la selección por grupo.'; END IF;
  ddl:=replace(ddl,'statement_id uuid; decision boolean;','statement_id uuid; decision boolean; target_group uuid;');
  ddl:=replace(ddl,$old$p_data-ARRAY['run','revision']<>'{}'$old$,$new$p_data-ARRAY['run','revision','targetGroup']<>'{}'$new$);
  ddl:=replace(ddl,$old$p_data-ARRAY['run','revision','request','reason','signature','evidence']<>'{}'$old$,
    $new$p_data-ARRAY['run','revision','request','reason','signature','evidence','targetGroup']<>'{}'$new$);
  ddl:=replace(ddl,old_list,$new$  IF p_data?'targetGroup' THEN
    IF jsonb_typeof(p_data->'targetGroup') IS DISTINCT FROM 'string' OR
      p_data->>'targetGroup' !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' THEN RAISE invalid_parameter_value; END IF;
    target_group:=(p_data->>'targetGroup')::uuid;
  END IF;
  IF p_action<>'list' THEN
    reason_text:=$new$);
  ddl:=replace(ddl,old_options,$new$    FOR entry IN
      SELECT plans.* FROM (
        SELECT p.* FROM public.rebuild_rectify_statements(b) s
        CROSS JOIN LATERAL public.rebuild_unapply_plan(b,p_company,s) p
        WHERE target_group IS NULL AND chosen.details->>'kind' IS DISTINCT FROM 'allocation_group'
          AND s->'reserved'='true' AND NOT EXISTS(SELECT FROM public.rebuild_rectifications r
            WHERE r.run_id=batch.id AND r.kind='statement' AND r.status='pending' AND r.target=(s->>'target')::uuid)
        UNION ALL
        SELECT p.* FROM (
          SELECT target_group AS id WHERE target_group IS NOT NULL
          UNION
          SELECT (q.details->>'targetGroup')::uuid FROM public.rebuild_unapply_log q
          WHERE p_action='list' AND target_group IS NULL AND q.run_id=batch.id AND q.step='prepare'
            AND q.details->>'kind'='allocation_group' AND NOT EXISTS(SELECT FROM public.rebuild_unapply_log d
              WHERE d.run_id=q.run_id AND d.proposal=q.proposal AND d.step<>'prepare')
          UNION
          SELECT (chosen.details->>'targetGroup')::uuid WHERE p_action='approve' AND chosen.details->>'kind'='allocation_group'
        ) g CROSS JOIN LATERAL public.rebuild_unapply_group_plan(b,p_company,g.id) p
      ) plans ORDER BY plans.details->>'statement',plans.details->>'targetGroup'$new$);
  EXECUTE ddl;
END $extend$;

-- Mantener el acuse original de MCP y explicar la decisión posterior sin
-- exponer los archivos, motivaciones u otros datos de la bitácora.
CREATE FUNCTION public.erp27_mcp_rebuild_group_state(b uuid, g uuid) RETURNS text
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT coalesce((SELECT a.status FROM public.rebuild_groups a WHERE a.book_id=b AND a.proposal=g),
    (SELECT 'reverted' FROM public.rebuild_books k JOIN public.rebuild_unapply_log q ON q.run_id=k.run_id
      JOIN public.rebuild_unapply_log d ON d.run_id=q.run_id AND d.proposal=q.proposal AND d.step='approve'
      WHERE k.id=b AND q.step='prepare' AND q.details->>'kind'='allocation_group'
        AND q.details->>'targetGroup'=g::text LIMIT 1))
$$;
REVOKE ALL ON FUNCTION public.erp27_mcp_rebuild_group_state(uuid,uuid)
  FROM PUBLIC,anon,authenticated,authenticator,service_role;

DO $ack$
DECLARE ddl text:=pg_get_functiondef('public.erp27_mcp_call(text,text,jsonb)'::regprocedure);
  anchor text:=$old$'groupState',(SELECT g.status FROM public.rebuild_groups g
        WHERE g.book_id=(r.snapshot#>>'{rebuild,bookId}')::uuid AND g.proposal=r.id),'receipt',r.receipt$old$;
BEGIN
  IF cardinality(string_to_array(ddl,anchor))<>2 THEN RAISE EXCEPTION 'Revisa el acuse de distribución reconstruida.'; END IF;
  EXECUTE replace(ddl,anchor,$new$'groupState',public.erp27_mcp_rebuild_group_state((r.snapshot#>>'{rebuild,bookId}')::uuid,r.id),
      'receipt',r.receipt$new$);
END $ack$;
NOTIFY pgrst,'reload schema';
