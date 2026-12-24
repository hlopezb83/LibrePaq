-- MCP puede preparar una distribución bancaria. Sólo una confirmación
-- interactiva crea la reserva nativa y el segundo operador conserva su revisión.
CREATE FUNCTION public.erp27_mcp_rebuild_candidates(c text,u uuid,args jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $fn$
DECLARE yr int; first_month int; last_month int; book jsonb; doc public.erp27_bank_evidence;
  link public.lc_links; result jsonb;
BEGIN
  IF args-ARRAY['year','bookId','statementId','version','fromMonth','toMonth']<>'{}' OR
    jsonb_typeof(args->'year') IS DISTINCT FROM 'number' OR args->>'year' !~ '^(20[0-9]{2}|21[0-9]{2}|2200)$'
    OR jsonb_typeof(args->'statementId') IS DISTINCT FROM 'string'
    OR args->>'statementId' !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
    OR jsonb_typeof(args->'version') IS DISTINCT FROM 'number' OR args->>'version' !~ '^[1-9][0-9]{0,8}$'
    OR EXISTS(SELECT FROM unnest(ARRAY['fromMonth','toMonth']) m WHERE args?m
      AND (jsonb_typeof(args->m)<>'number' OR args->>m !~ '^([1-9]|1[0-2])$'))
    THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
  IF public.erp27_mcp_binding(c,u) IS NULL THEN RAISE EXCEPTION 'MCP_ACCESS'; END IF;
  yr:=(args->>'year')::int;
  book:=public.erp27_mcp_bank_book(c,u,yr,args||'{"book":"reconstructed"}');
  SELECT * INTO STRICT link FROM public.lc_links WHERE company_id=c AND active AND revoked_at IS NULL;
  SELECT * INTO doc FROM public.erp27_bank_evidence e
    WHERE e.company_id=c AND e.statement_id=(args->>'statementId')::uuid AND e.payload->>'org'=link.org_id::text
      AND e.starts>=link.cutoff AND e.starts>=make_date(yr,1,1) AND e.ends<=make_date(yr,12,31)
    ORDER BY e.version DESC LIMIT 1;
  IF NOT FOUND OR doc.version<>(args->>'version')::int THEN RAISE EXCEPTION 'MCP_VERSION'; END IF;
  IF doc.payload->>'status' IS DISTINCT FROM 'verified' OR NOT public.erp27_mcp_document_current(doc)
    THEN RAISE EXCEPTION 'MCP_EVIDENCE'; END IF;
  first_month:=coalesce((args->>'fromMonth')::int,extract(month FROM doc.starts)::int);
  last_month:=coalesce((args->>'toMonth')::int,extract(month FROM doc.ends)::int);
  IF last_month<first_month THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;

  WITH original AS (
    SELECT m.source_id AS movement,j.source_id AS journal,a.currency,m.debit-m.credit AS signed,
      (j.original->>'fecha')::timestamptz::date AS day,coalesce(g.reserved,0) AS reserved,
      abs(m.debit-m.credit)-coalesce(g.reserved,0) AS remaining,
      CASE WHEN a.currency='USD' THEN m.original->'tipo_cambio' END AS rate
    FROM public.rebuild_books selected JOIN public.rebuild_books prior ON prior.run_id=selected.run_id AND prior.kind='snapshot'
    JOIN public.rebuild_lines m ON m.book_id=prior.id
    JOIN public.rebuild_accounts a ON a.book_id=m.book_id AND a.id=m.account_id AND a.is_bank AND a.postable
    JOIN public.rebuild_journals j ON j.book_id=m.book_id AND j.source_id=m.journal_id
    LEFT JOIN LATERAL (
      SELECT sum(p.mxn) AS reserved FROM public.rebuild_parts p JOIN public.rebuild_groups g USING(book_id,proposal)
        WHERE p.book_id=selected.id AND p.source_book=prior.id AND p.movement=m.source_id AND g.status<>'rejected'
    ) g ON true
    WHERE selected.id=(book->>'id')::uuid AND j.original->>'review_status'='APROBADA'
      AND a.currency IN ('USD','MXN') AND (doc.payload->>'currency'='USD' OR a.currency='MXN')
      AND NOT EXISTS(SELECT FROM public.rebuild_journals q WHERE q.book_id=selected.id AND q.source_id=j.source_id)
  ), bounded AS (
    SELECT * FROM original WHERE remaining>0 AND day>=make_date(yr,first_month,1)
      AND day<make_date(yr,last_month,1)+interval '1 month'
    ORDER BY day,movement LIMIT 101
  )
  SELECT jsonb_build_object('book',book,'statementId',doc.statement_id,'version',doc.version,
    'truncated',(SELECT count(*)>100 FROM bounded),'candidates',coalesce((
      SELECT jsonb_agg(jsonb_build_object('movement',x.movement,'journalId',x.journal,'date',x.day,'currency',x.currency,
        'direction',CASE WHEN x.signed>0 THEN 'in' ELSE 'out' END,'remainingMxn',x.remaining::text,'sourceRate',x.rate)
        ORDER BY x.day,x.movement)
      FROM (SELECT * FROM bounded LIMIT 100) x),'[]'),
    'acceptedSupport',coalesce((SELECT jsonb_agg(jsonb_build_object('id',x->>'id','month',x->>'month')
      ORDER BY x->>'month',x->>'id')
      FROM (SELECT x FROM jsonb_array_elements(public.rebuild_documents(c,yr)) x
        WHERE (x->>'month')::int BETWEEN yr*100+1 AND yr*100+12 LIMIT 100) available),'[]'),
    'view','reconstruction') INTO result;
  RETURN result;
END $fn$;

CREATE FUNCTION public.erp27_mcp_rebuild_plan(c text,u uuid,args jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $fn$
DECLARE yr int; b uuid; a uuid; state jsonb; batch public.rebuild_runs; doc public.erp27_bank_evidence;
  link public.lc_links; proof text; bank_currency text; part jsonb; raw jsonb; line_id uuid; source text;
  row_data record; old_line public.rebuild_lines; original public.rebuild_journals;
  amount numeric; fx numeric; mxn numeric; line_rest numeric; move_rest numeric;
  parts jsonb:='[]'; preview jsonb:='[]'; first_month int; value_date date; bank_code text; last4 text;
BEGIN
  IF jsonb_typeof(args) IS DISTINCT FROM 'object' OR args-ARRAY[
      'requestId','year','bookId','revision','statementId','version','supportId','parts'
    ]<>'{}'
    OR jsonb_typeof(args->'year') IS DISTINCT FROM 'number' OR args->>'year' !~ '^(20[0-9]{2}|21[0-9]{2}|2200)$'
    OR jsonb_typeof(args->'revision') IS DISTINCT FROM 'number' OR args->>'revision' !~ '^[0-9]{1,9}$'
    OR jsonb_typeof(args->'version') IS DISTINCT FROM 'number' OR args->>'version' !~ '^[1-9][0-9]{0,8}$'
    OR EXISTS(SELECT FROM unnest(ARRAY['requestId','statementId','supportId']) k
      WHERE jsonb_typeof(args->k) IS DISTINCT FROM 'string'
      OR args->>k !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$')
    OR jsonb_typeof(args->'parts') IS DISTINCT FROM 'array'
    THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
  IF jsonb_array_length(args->'parts') NOT BETWEEN 1 AND 40 THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
  yr:=(args->>'year')::int;
  IF public.erp27_mcp_binding(c,u) IS NULL OR NOT EXISTS(SELECT FROM public.rebuild_access
    WHERE company_id=c AND fiscal_year=yr AND actor=u AND permission='prepare') THEN RAISE EXCEPTION 'MCP_ACCESS'; END IF;
  state:=public.erp27_mcp_bank_book(c,u,yr,args||'{"book":"reconstructed"}');
  b:=(state->>'id')::uuid;
  IF state->>'bookKind'<>'draft' OR (state->>'generation')::int<>0
    OR state->'revision'<>args->'revision' THEN RAISE EXCEPTION 'MCP_VERSION'; END IF;
  SELECT r.* INTO STRICT batch FROM public.rebuild_runs r JOIN public.rebuild_books k ON k.run_id=r.id WHERE k.id=b;
  SELECT id INTO STRICT a FROM public.rebuild_books WHERE run_id=batch.id AND kind='snapshot';
  SELECT * INTO STRICT link FROM public.lc_links WHERE company_id=c AND active AND revoked_at IS NULL;
  SELECT * INTO doc FROM public.erp27_bank_evidence e WHERE e.company_id=c AND e.statement_id=(args->>'statementId')::uuid
    AND e.payload->>'org'=link.org_id::text AND e.starts>=link.cutoff AND e.starts>=make_date(yr,1,1)
    AND e.ends<=make_date(yr,12,31) ORDER BY e.version DESC LIMIT 1;
  IF NOT FOUND OR doc.version<>(args->>'version')::int THEN RAISE EXCEPTION 'MCP_VERSION'; END IF;
  IF doc.payload->>'status' IS DISTINCT FROM 'verified' OR NOT public.erp27_mcp_document_current(doc)
    THEN RAISE EXCEPTION 'MCP_EVIDENCE'; END IF;
  bank_currency:=doc.payload->>'currency';
  first_month:=extract(month FROM doc.starts)::int;
  SELECT d->>'digest' INTO proof FROM jsonb_array_elements(public.rebuild_documents(c,yr)) d
    WHERE d->'id'=args->'supportId' AND (d->>'month')::int BETWEEN yr*100+1 AND yr*100+12;
  IF proof IS NULL THEN RAISE EXCEPTION 'MCP_EVIDENCE'; END IF;
  IF public.is_period_locked(c,yr,13) OR EXISTS(
    SELECT FROM generate_series(date_trunc('month',doc.starts::timestamp),doc.ends::timestamp,interval '1 month') day
      WHERE public.is_period_locked(c,yr,extract(month FROM day)::int))
    THEN RAISE EXCEPTION 'MCP_PERIOD'; END IF;

  -- El estado de los dos libros se valida por identidad. El tipo de cambio
  -- documentado es un insumo de Tesorería, y el servidor calcula su equivalente.
  FOR part IN SELECT x FROM jsonb_array_elements(args->'parts') x ORDER BY x->>'lineId',x->>'movement'
  LOOP
    IF jsonb_typeof(part) IS DISTINCT FROM 'object' OR part-ARRAY['lineId','movement','nominal','rate']<>'{}'
      OR EXISTS(SELECT FROM unnest(ARRAY['lineId','movement','nominal','rate']) k
        WHERE jsonb_typeof(part->k) IS DISTINCT FROM 'string')
      OR part->>'lineId' !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
      OR part->>'movement' !~ '^[a-zA-Z0-9._:-]{1,120}$'
      OR part->>'nominal' !~ '^[0-9]{1,12}(\.[0-9]{1,2})?$'
      OR part->>'rate' !~ '^[0-9]{1,8}(\.[0-9]{1,8})?$'
      THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
    line_id:=(part->>'lineId')::uuid;
    source:=part->>'movement';
    amount:=(part->>'nominal')::numeric;
    fx:=(part->>'rate')::numeric;
    IF amount<=0 OR (bank_currency='MXN' AND fx<>1) OR (bank_currency='USD' AND (fx<=0 OR fx=1))
      THEN RAISE EXCEPTION 'MCP_LINE'; END IF;
    mxn:=round(amount*fx,2);
    IF mxn<=0 OR mxn>=1e15 THEN RAISE EXCEPTION 'MCP_LINE'; END IF;

    SELECT r.*,acc.code,acc.bank_source->>'last4' AS last4 INTO row_data
      FROM public.erp27_mcp_bank_rows(doc,b,doc.starts,doc.ends) r
      JOIN public.rebuild_cash_lines cl ON cl.book_id=b AND cl.id::text=r.local_id
      JOIN public.rebuild_accounts acc ON acc.book_id=b AND acc.id=cl.account_id AND acc.is_bank AND acc.postable
      WHERE cl.id=line_id AND EXISTS(SELECT FROM public.rebuild_openings o
        WHERE o.book_id=b AND o.account_id=acc.id AND o.status='approved' AND o.currency=bank_currency);
    IF NOT FOUND THEN RAISE EXCEPTION 'MCP_LINE'; END IF;
    SELECT m.* INTO old_line FROM public.rebuild_lines m JOIN public.rebuild_accounts acc
      ON acc.book_id=m.book_id AND acc.id=m.account_id AND acc.is_bank AND acc.postable
      AND (acc.currency=bank_currency OR (acc.currency='MXN' AND bank_currency='USD'))
      WHERE m.book_id=a AND m.source_id=source AND sign(m.debit-m.credit)=sign(row_data.amount);
    IF NOT FOUND THEN RAISE EXCEPTION 'MCP_LINE'; END IF;
    SELECT * INTO original FROM public.rebuild_journals j WHERE j.book_id=a AND j.source_id=old_line.journal_id
      AND j.original->>'review_status'='APROBADA'
      AND NOT EXISTS(SELECT FROM public.rebuild_journals copied WHERE copied.book_id=b AND copied.source_id=j.source_id);
    IF NOT FOUND OR public.is_period_locked(c,yr,original.period)
      OR extract(year FROM (original.original->>'fecha')::timestamptz::date)<>yr
      THEN RAISE EXCEPTION 'MCP_LINE'; END IF;
    IF jsonb_typeof(old_line.original->'tipo_cambio')='number' AND bank_currency='USD'
      AND round(fx,6) IS DISTINCT FROM (old_line.original->>'tipo_cambio')::numeric
      THEN RAISE EXCEPTION 'MCP_LINE'; END IF;

    SELECT abs(row_data.amount)-row_data.nominal_applied-row_data.nominal_reserved
      -coalesce(sum((item->>'nominal')::numeric) FILTER(WHERE item->>'line'=line_id::text),0)
    INTO line_rest FROM jsonb_array_elements(parts) item;
    SELECT abs(old_line.debit-old_line.credit)-coalesce(sum(p.mxn),0) INTO move_rest
      FROM public.rebuild_parts p JOIN public.rebuild_groups g USING(book_id,proposal)
      WHERE p.book_id=b AND p.source_book=a AND p.movement=source AND g.status<>'rejected';
    move_rest:=move_rest-coalesce((SELECT sum((item->>'mxn')::numeric)
      FROM jsonb_array_elements(parts) item WHERE item->>'movement'=source),0);
    IF line_rest<amount OR move_rest<mxn OR EXISTS(
      SELECT FROM jsonb_array_elements(parts) item WHERE item->>'line'=line_id::text AND item->>'movement'=source)
      OR (bank_currency='USD' AND EXISTS(SELECT FROM jsonb_array_elements(parts) item
        WHERE item->>'line'=line_id::text AND (item->>'rate')::numeric<>fx))
      OR (bank_currency='USD' AND row_data.nominal_reserved<>0)
      THEN RAISE EXCEPTION 'MCP_LINE'; END IF;

    bank_code:=coalesce(bank_code,row_data.code);
    last4:=coalesce(last4,row_data.last4);
    value_date:=coalesce(least(value_date,row_data.value_date),row_data.value_date);
    raw:=jsonb_build_object('line',line_id,'movement',source,'nominal',amount::text,'rate',fx::text,'mxn',mxn::text);
    parts:=parts||jsonb_build_array(raw);
    preview:=preview||jsonb_build_array(raw||jsonb_build_object('date',row_data.value_date,
      'sourceId',row_data.source_id,'journalId',original.source_id,'bankAmount',row_data.amount::text,
      'bankRemainingBefore',line_rest::text,'bankRemainingAfter',(line_rest-amount)::text,
      'journalRemainingMxn',(move_rest-mxn)::text));
  END LOOP;

  RETURN jsonb_build_object('intent','rebuild','reason',NULL,'bankId',doc.account_id,'bankCode',bank_code,
    'currency',bank_currency,'date',value_date,'year',yr,'month',first_month,
    'amount',(SELECT sum((item->>'nominal')::numeric) FROM jsonb_array_elements(parts) item),
    'reference','','description','','page',1,'last4',coalesce(doc.receipt->>'last4',last4),
    'receipt',jsonb_build_object('id',doc.statement_id,'version',doc.version,'support',doc.payload->>'support'),
    'proposals','[]'::jsonb,'balances','[]'::jsonb,'journals','[]'::jsonb,'movements','[]'::jsonb,'documents','[]'::jsonb,
    'rebuild',jsonb_build_object('bookId',b,'run',batch.id,'revision',batch.revision,'support',proof,
      'parts',parts,'preview',preview));
END $fn$;

-- El mismo actor acreditado confirma en la interfaz. La RPC nativa vuelve a
-- validar cerraduras, evidencias, redondeo, saldos, cuenta y partida doble.
CREATE FUNCTION public.erp27_mcp_confirm_rebuild(c text,id uuid,plan jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path='' AS $fn$
DECLARE r jsonb:=plan->'rebuild'; yr int:=(plan->>'year')::int; receipt jsonb;
BEGIN
  IF auth.role() IS DISTINCT FROM 'authenticated' OR auth.uid() IS NULL THEN RAISE EXCEPTION 'MCP_ACCESS'; END IF;
  receipt:=public.rebuild_exercise(c,yr,'allocate',jsonb_build_object(
    'request',id,'run',r->'run','revision',r->'revision','evidence',r->'support',
    'reason','Distribución bancaria confirmada en LibrePaq','parts',r->'parts'));
  IF receipt->>'request' IS DISTINCT FROM id::text THEN RAISE EXCEPTION 'MCP_VERSION'; END IF;
  RETURN jsonb_build_object('group',id,'book',r->'bookId','revision',receipt->'receiptRevision');
EXCEPTION WHEN serialization_failure THEN RAISE EXCEPTION 'MCP_VERSION';
  WHEN invalid_parameter_value THEN RAISE EXCEPTION 'MCP_LINE';
  WHEN insufficient_privilege THEN RAISE EXCEPTION 'MCP_ACCESS';
END $fn$;

REVOKE ALL ON FUNCTION public.erp27_mcp_rebuild_candidates(text,uuid,jsonb),
  public.erp27_mcp_rebuild_plan(text,uuid,jsonb),public.erp27_mcp_confirm_rebuild(text,uuid,jsonb)
  FROM PUBLIC,anon,authenticated,authenticator,service_role;

DO $dispatch$
DECLARE ddl text:=pg_get_functiondef('public.erp27_mcp_call(text,text,jsonb)'::regprocedure);
  branch text:=$a$  ELSIF p_tool='preparar_poliza' AND k.permission='prepare' THEN$a$;
  make_plan text:=$a$      plan:=public.erp27_mcp_plan(k.company_id,p_args);$a$;
  read_candidate text:=$a$  IF p_tool='consultar_cuentas' THEN$a$;
  response text:=$a$  RETURN jsonb_build_object('id',r.id,'version',r.version,'expiresAt',r.expires_at,'intent',r.snapshot->>'intent',$a$;
BEGIN
  IF cardinality(string_to_array(ddl,branch))<>2 OR cardinality(string_to_array(ddl,make_plan))<>2
    OR cardinality(string_to_array(ddl,read_candidate))<>2 OR cardinality(string_to_array(ddl,response))<>2
    THEN RAISE EXCEPTION 'Revisa el despachador de MCP.'; END IF;
  ddl:=replace(ddl,read_candidate,$b$  IF p_tool='candidatos_reconstruccion' THEN
    RETURN public.erp27_mcp_rebuild_candidates(k.company_id,k.actor,p_args);
  END IF;
$b$||read_candidate);
  ddl:=replace(ddl,branch,$b$  ELSIF p_tool IN ('preparar_poliza','preparar_cruce_reconstruido') AND k.permission='prepare' THEN$b$);
  -- Mantener intacto el contrato de la póliza tradicional.
  ddl:=replace(ddl,$a$    IF nonce IS NULL OR p_args-ARRAY['requestId','lineId','counterCode']<>'{}'
      OR nullif(trim(p_args->>'lineId'),'') IS NULL OR length(p_args->>'lineId')>120
      OR length(p_args->>'counterCode')>80 THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;$a$,
    $b$    IF nonce IS NULL OR (p_tool='preparar_poliza' AND (
      p_args-ARRAY['requestId','lineId','counterCode']<>'{}' OR nullif(trim(p_args->>'lineId'),'') IS NULL
      OR length(p_args->>'lineId')>120 OR length(p_args->>'counterCode')>80))
      THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;$b$);
  ddl:=replace(ddl,make_plan,$b$      IF p_tool='preparar_cruce_reconstruido' THEN
        plan:=public.erp27_mcp_rebuild_plan(k.company_id,k.actor,p_args);
        PERFORM pg_advisory_xact_lock(hashtextextended('mcp-rebuild:'||(plan#>>'{rebuild,bookId}'),0));
        IF EXISTS(SELECT
          FROM public.erp27_mcp_requests other JOIN public.erp27_mcp_keys access ON access.id=other.key_id
          CROSS JOIN LATERAL jsonb_array_elements(other.snapshot#>'{rebuild,parts}') p
          CROSS JOIN LATERAL jsonb_array_elements(plan#>'{rebuild,parts}') q
          WHERE access.company_id=k.company_id AND access.revoked_at IS NULL AND access.expires_at>clock_timestamp()
            AND public.erp27_mcp_binding(access.company_id,access.actor)=access.binding
            AND other.snapshot#>'{rebuild,bookId}'=plan#>'{rebuild,bookId}'
            AND other.snapshot#>'{rebuild,revision}'=plan#>'{rebuild,revision}'
            AND other.receipt IS NULL AND other.expires_at>clock_timestamp()
            AND (p->'line'=q->'line' OR p->'movement'=q->'movement'))
          THEN RAISE EXCEPTION 'MCP_LINE'; END IF;
      ELSE
$b$||make_plan||E'\n      END IF;');
  EXECUTE replace(ddl,response,$b$  IF r.snapshot->>'intent'='rebuild' THEN
    PERFORM public.erp27_mcp_bank_book(k.company_id,k.actor,(r.args->>'year')::int,r.args||'{"book":"reconstructed"}');
    RETURN jsonb_build_object('id',r.id,'version',r.version,'expiresAt',r.expires_at,'intent','rebuild',
      'bookId',r.snapshot#>'{rebuild,bookId}','partCount',jsonb_array_length(r.snapshot#>'{rebuild,parts}'),
      'groupState',(SELECT g.status FROM public.rebuild_groups g
        WHERE g.book_id=(r.snapshot#>>'{rebuild,bookId}')::uuid AND g.proposal=r.id),'receipt',r.receipt);
  END IF;
$b$||response);
END $dispatch$;

DO $interactive$
DECLARE ddl text:=pg_get_functiondef('public.erp27_mcp_user(text,text,uuid,uuid,text)'::regprocedure);
  make_plan text:='plan:=public.erp27_mcp_plan(p_company,r.args);';
  decide text:=$a$    IF plan->>'intent'='link' THEN$a$;
  receipt text:=$a$    'actor',actor_id,'journal',result->>'id','intent',r.snapshot->>'intent');$a$;
  detail text:=$a$  IF p_action='get' THEN$a$;
  request_list text:=$a$        AND t.revoked_at IS NULL AND a.expires_at>clock_timestamp()),'[]'));$a$;
BEGIN
  IF cardinality(string_to_array(ddl,make_plan))<>3 OR cardinality(string_to_array(ddl,decide))<>2
    OR cardinality(string_to_array(ddl,receipt))<>2 OR cardinality(string_to_array(ddl,detail))<>2
    OR cardinality(string_to_array(ddl,request_list))<>2
    THEN RAISE EXCEPTION 'Revisa la autorización interactiva de MCP.'; END IF;
  ddl:=replace(ddl,make_plan,$b$plan:=CASE WHEN r.snapshot->>'intent'='rebuild'
    THEN public.erp27_mcp_rebuild_plan(p_company,actor_id,r.args) ELSE public.erp27_mcp_plan(p_company,r.args) END;$b$);
  ddl:=replace(ddl,$a$NOT IN ('MCP_LINE','MCP_EVIDENCE','MCP_PERIOD','MCP_ACCOUNT')$a$,
    $b$NOT IN ('MCP_LINE','MCP_EVIDENCE','MCP_PERIOD','MCP_ACCOUNT','MCP_ACCESS','MCP_VERSION')$b$);
  ddl:=replace(ddl,decide,$b$    IF plan->>'intent'='rebuild' THEN
      result:=public.erp27_mcp_confirm_rebuild(p_company,r.id,plan);
    ELS$b$||ltrim(decide));
  ddl:=replace(ddl,detail,$b$  IF r.snapshot->>'intent'='rebuild' THEN
    PERFORM public.erp27_mcp_bank_book(p_company,actor_id,(r.args->>'year')::int,r.args||'{"book":"reconstructed"}');
  END IF;
$b$||detail);
  ddl:=replace(ddl,request_list,$b$        AND t.revoked_at IS NULL AND a.expires_at>clock_timestamp()
        AND (a.snapshot->>'intent'<>'rebuild' OR EXISTS(SELECT FROM public.rebuild_access entitled
          WHERE entitled.actor=actor_id AND entitled.company_id=p_company
            AND entitled.fiscal_year=(a.args->>'year')::int))),'[]'));$b$);
  EXECUTE replace(ddl,receipt,$b$    'actor',actor_id,'journal',result->>'id','intent',r.snapshot->>'intent','group',result->>'group');$b$);
END $interactive$;
NOTIFY pgrst,'reload schema';
