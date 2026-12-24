-- Lecturas de la recepción documental y del libro expresamente seleccionado.
-- El intérprete nunca recibe descripciones de banco, objetos privados ni XML.
CREATE FUNCTION public.erp27_mcp_document_current(e public.erp27_bank_evidence) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $fn$
  SELECT coalesce(e.receipt @> jsonb_build_object('id',e.statement_id,'version',e.version,
    'status',e.payload->>'status','support',e.payload->>'support'),false)
    AND e.object_name=(e.payload->>'org')||'/'||e.statement_id||'/'||substr(e.payload->>'support',8)||'.pdf'
    AND EXISTS(SELECT FROM storage.objects o WHERE o.bucket_id='librecarga-bank' AND o.name=e.object_name
      AND o.metadata->>'mimetype'='application/pdf'
      AND CASE WHEN o.metadata->>'size' ~ '^[0-9]{1,10}$'
        THEN (o.metadata->>'size')::bigint BETWEEN 16 AND 10485760 ELSE false END)
$fn$;

-- Un importe sólo se aplica con una póliza aprobada de la misma empresa,
-- cuenta, moneda y sentido. Los vínculos deshechos ya no existen en el auxiliar.
CREATE FUNCTION public.erp27_mcp_legacy_applied(c text,id text,account text,currency text,amount numeric)
RETURNS TABLE(nominal numeric,journals jsonb) LANGUAGE sql STABLE SET search_path='' AS $fn$
  WITH applications AS (
    SELECT abs(amount) AS nominal,j.id AS journal_id
    FROM public.bank_statement_lines b JOIN public.poliza_movements m ON m.id=b.matched_movement_id
    JOIN public.polizas j ON j.id=m.poliza_id
    WHERE b.company_id=c AND b.id=$2 AND m.account_id=account
      AND j.company_id=c AND j.review_status='APROBADA'
      AND (CASE WHEN currency='USD' THEN public.erp27_usd_amount(m.cargo_me,m.abono_me,m.tipo_cambio,m.cargo,m.abono)
        ELSE m.cargo-m.abono END)=amount
    UNION ALL
    SELECT bm.matched_amount,j.id
    FROM public.bank_statement_matches bm JOIN public.poliza_movements m ON m.id=bm.movement_id
    JOIN public.polizas j ON j.id=m.poliza_id AND j.id=bm.poliza_id
    WHERE bm.company_id=c AND bm.bank_line_id=$2 AND m.account_id=account
      AND j.company_id=c AND j.review_status='APROBADA' AND bm.matched_amount>0
      AND sign(CASE WHEN currency='USD' THEN public.erp27_usd_amount(m.cargo_me,m.abono_me,m.tipo_cambio,m.cargo,m.abono)
        ELSE m.cargo-m.abono END)=sign(amount)
  )
  SELECT coalesce(sum(a.nominal),0),coalesce(jsonb_agg(DISTINCT a.journal_id ORDER BY a.journal_id),'[]')
  FROM applications a
$fn$;

-- En el reconstruido las propuestas no consumen el saldo. Una reversión
-- confirmada retira sus asignaciones. La liberación de tránsito es un cruce
-- contra la apertura, no una nueva póliza.
CREATE FUNCTION public.erp27_mcp_rebuilt_applied(b uuid,id uuid,amount numeric)
RETURNS TABLE(nominal numeric,posted numeric,reserved numeric,journals jsonb)
LANGUAGE sql STABLE SET search_path='' AS $fn$
  WITH applications AS (
    SELECT g.status,p.nominal,(l.source_id IS NOT NULL) AS posted,l.journal_id
    FROM public.rebuild_parts p
    JOIN public.rebuild_groups g USING(book_id,proposal)
    LEFT JOIN public.rebuild_lines l ON l.book_id=p.book_id AND l.allocation_id=p.id
    WHERE p.book_id=b AND p.line_id=$2 AND g.status IN ('approved','pending')
    UNION ALL
    SELECT c.status,abs(amount),false,NULL
    FROM public.rebuild_clearances c
    JOIN public.rebuild_openings o ON o.book_id=c.book_id AND o.proposal=c.opening AND o.status='approved'
    WHERE c.book_id=b AND c.line_id=$2 AND c.status IN ('approved','pending')
  )
  SELECT coalesce(sum(a.nominal) FILTER(WHERE a.status='approved'),0),
    coalesce(sum(a.nominal) FILTER(WHERE a.status='approved' AND a.posted),0),
    coalesce(sum(a.nominal) FILTER(WHERE a.status='pending'),0),
    coalesce(jsonb_agg(DISTINCT a.journal_id ORDER BY a.journal_id)
      FILTER(WHERE a.status='approved' AND a.journal_id IS NOT NULL),'[]')
  FROM applications a
$fn$;

CREATE FUNCTION public.erp27_mcp_bank_rows(e public.erp27_bank_evidence,b uuid,start_day date,end_day date)
RETURNS TABLE(source_id uuid,local_id text,value_date date,settlement_date date,amount numeric,
  nominal_applied numeric,nominal_posted numeric,nominal_reserved numeric,journals jsonb,page int)
LANGUAGE sql STABLE SET search_path='' AS $fn$
  WITH source AS (
    SELECT (v->>'id')::uuid AS id,(v->>'date')::date AS day,(v->>'amount')::numeric AS amount,v
    FROM jsonb_array_elements(CASE WHEN e.payload->>'status'='verified' THEN e.payload->'lines' ELSE '[]' END) v
    WHERE (v->>'date')::date BETWEEN start_day AND end_day
  )
  SELECT s.id,coalesce(d.id,cl.id::text),s.day,
    CASE WHEN s.v->>'settlementDate' ~ '^\d{4}-\d{2}-\d{2}$' THEN (s.v->>'settlementDate')::date END,s.amount,
    CASE WHEN d.id IS NOT NULL THEN legacy.nominal WHEN cl.id IS NOT NULL THEN rebuilt.nominal END,
    CASE WHEN d.id IS NOT NULL THEN legacy.nominal WHEN cl.id IS NOT NULL THEN rebuilt.posted END,
    CASE WHEN cl.id IS NOT NULL THEN rebuilt.reserved END,
    coalesce(legacy.journals,rebuilt.journals,'[]'),(s.v->>'page')::int
  FROM source s
  LEFT JOIN public.erp27_bank_origin o ON b IS NULL AND o.company_id=e.company_id
    AND o.statement_id=e.statement_id AND o.source_id=s.id AND o.detail=s.v
  LEFT JOIN public.bank_statement_lines d ON d.id=o.line_id AND d.company_id=e.company_id
    AND d.account_id=e.account_id AND (d.fecha AT TIME ZONE 'UTC')::date=s.day
    AND d.abono_banco-d.cargo_banco=s.amount
    AND (NOT e.document_only OR EXISTS(SELECT FROM public.erp27_bank_imports i
      WHERE i.company_id=e.company_id AND i.statement_id=e.statement_id AND i.version=e.version AND i.account_id=d.account_id))
  LEFT JOIN LATERAL public.erp27_mcp_legacy_applied(e.company_id,d.id,d.account_id,e.payload->>'currency',s.amount) legacy
    ON d.id IS NOT NULL
  LEFT JOIN public.rebuild_bridge_origins r ON r.book_id=b AND r.statement_id=e.statement_id
    AND r.version=e.version AND r.source_id=s.id AND r.source_account=e.account_id
  LEFT JOIN public.rebuild_cash_lines cl ON cl.book_id=r.book_id AND cl.id=r.line_id
    AND cl.value_date=s.day AND cl.amount=s.amount AND cl.evidence=e.payload->>'support'
    AND EXISTS(SELECT FROM public.rebuild_accounts a WHERE a.book_id=cl.book_id AND a.id=cl.account_id
      AND a.bank_id::text=e.payload->>'bankId' AND a.currency=e.payload->>'currency')
  LEFT JOIN LATERAL public.erp27_mcp_rebuilt_applied(b,cl.id,s.amount) rebuilt ON cl.id IS NOT NULL
$fn$;

CREATE FUNCTION public.erp27_mcp_bank_book(c text,u uuid,y int,args jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $fn$
DECLARE chosen text:=args->>'book'; b uuid; result jsonb;
BEGIN
  IF chosen='traditional' AND NOT args?'bookId' THEN
    RETURN jsonb_build_object('kind',chosen,'year',y,'historical',public.rebuild_protected(c,y));
  END IF;
  IF chosen IS DISTINCT FROM 'reconstructed' OR jsonb_typeof(args->'bookId') IS DISTINCT FROM 'string'
    OR args->>'bookId' !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
    THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
  b:=(args->>'bookId')::uuid;

  SELECT jsonb_build_object('kind',chosen,'year',r.fiscal_year,'id',k.id,
    'revision',r.revision,'generation',coalesce(v.generation,0),
    'active',coalesce(v.enabled AND v.generation>0 AND v.active_book=k.id,false),
    'bookKind',k.kind)
  INTO result
  FROM public.rebuild_access a JOIN public.rebuild_runs r ON r.company_id=a.company_id AND r.fiscal_year=a.fiscal_year
  JOIN public.rebuild_books k ON k.run_id=r.id AND k.kind IN ('draft','recovery')
  LEFT JOIN public.rebuild_years v ON v.run_id=r.id
  WHERE a.company_id=c AND a.fiscal_year=y AND a.actor=u AND k.id=b;
  IF result IS NULL THEN RAISE EXCEPTION 'MCP_ACCESS'; END IF;
  RETURN result;
END $fn$;

-- Un original es observable aunque sus líneas todavía no lleguen al libro.
-- Los controles del mes se calculan por cuenta en moneda nominal.
CREATE FUNCTION public.erp27_mcp_bank_month(c text,l public.lc_links,yr int,mon int,bank uuid,b uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $fn$
  WITH bounds AS (SELECT make_date(yr,mon,1) AS first,(make_date(yr,mon,1)+interval '1 month -1 day')::date AS last),
  catalog AS MATERIALIZED (
    SELECT cat.received_at,item->>'bankId' AS bank_id,item->>'bank' AS name,
      item->>'last4' AS last4,item->>'currency' AS currency
    FROM public.erp27_bank_catalogs cat CROSS JOIN LATERAL jsonb_array_elements(cat.accounts) item
    WHERE cat.company_id=c AND cat.org_id=l.org_id AND (bank IS NULL OR item->>'bankId'=bank::text)
  ), latest AS MATERIALIZED (
    SELECT DISTINCT ON(e.statement_id) e AS document
    FROM public.erp27_bank_evidence e CROSS JOIN bounds
    WHERE e.company_id=c AND e.payload->>'org'=l.org_id::text AND e.starts>=l.cutoff
      AND e.starts<=bounds.last AND e.ends>=bounds.first
      AND (bank IS NULL OR e.payload->>'bankId'=bank::text)
    ORDER BY e.statement_id,e.version DESC
  ), docs AS MATERIALIZED (
    SELECT (e).payload->>'bankId' AS bank_id,(e).starts AS start_day,(e).ends AS end_day,(e).statement_id,
      (e).payload->>'status' AS status,proof.valid,
      jsonb_build_object('statementId',(e).statement_id,'version',(e).version,'from',(e).starts,'to',(e).ends,
        'currency',(e).payload->>'currency','bankId',(e).payload->>'bankId',
        'bank',cat.name,'last4',cat.last4,'documentStatus',(e).payload->>'status',
        'support',(e).payload->>'support','receivedAt',(e).receipt->'receivedAt',
        'receiptMatches',proof.valid,
        'readingState',CASE WHEN (e).payload->>'status'='verified' AND NOT proof.valid THEN 'proof_incomplete'
          WHEN (e).payload->>'status'='verified' AND (e).payload->'lines'='[]' THEN 'verified_empty'
          WHEN (e).payload->>'status'='verified' THEN 'verified_with_rows'
          ELSE (e).payload->>'status' END,
        'opening',(e).payload->'opening','closing',(e).payload->'closing',
        'verifiedRows',jsonb_array_length((e).payload->'lines'),
        'integrated',CASE WHEN (e).payload->>'status' IS DISTINCT FROM 'verified' THEN false
          WHEN b IS NULL THEN (e).account_id IS NOT NULL AND (NOT (e).document_only OR EXISTS(
            SELECT FROM public.erp27_bank_imports i WHERE i.company_id=c AND i.statement_id=(e).statement_id
            AND i.version=(e).version AND i.account_id=(e).account_id))
            AND totals.integrated=totals.verified
          ELSE totals.verified>0 AND totals.integrated=totals.verified END,
        'hasMapping',CASE WHEN b IS NULL THEN EXISTS(
          SELECT FROM public.lc_mappings m JOIN public.accounts a ON a.id=m.account_id AND a.company_id=m.company_id
          WHERE m.company_id=c AND m.key='bank:'||((e).payload->>'bankId') AND a.is_affectable
            AND a.type='ACTIVO' AND a.nature='DEUDORA' AND a.code ~ '^102([.-]|$)'
            AND NOT public.bank_registry_generic(a.code) AND a.currency=(e).payload->>'currency')
          ELSE EXISTS(SELECT FROM public.rebuild_accounts a WHERE a.book_id=b AND a.bank_id::text=(e).payload->>'bankId'
            AND a.is_bank AND a.postable AND a.currency=(e).payload->>'currency'
            AND a.valid_from<=greatest((e).starts,bounds.first) AND coalesce(a.valid_to,(e).ends)>=least((e).ends,bounds.last))
          END,
        'monthTotals',CASE WHEN (e).payload->>'status'='verified' THEN to_jsonb(totals) END) AS item
    FROM latest x CROSS JOIN bounds CROSS JOIN LATERAL (SELECT x.document AS e) doc_alias
    LEFT JOIN catalog cat ON cat.bank_id=(e).payload->>'bankId' AND cat.currency=(e).payload->>'currency'
    CROSS JOIN LATERAL (SELECT public.erp27_mcp_document_current(e) AS valid) proof
    CROSS JOIN LATERAL (
      SELECT count(*) AS verified,
        count(r.local_id) AS integrated,
        count(*) FILTER(WHERE r.local_id IS NULL) AS "awaitingIncorporation",
        count(*) FILTER(WHERE r.nominal_applied=abs(r.amount)) AS reconciled,
        count(*) FILTER(WHERE r.local_id IS NOT NULL AND r.nominal_applied<abs(r.amount)) AS "awaitingApplication",
        count(*) FILTER(WHERE r.nominal_posted=abs(r.amount)) AS posted,
        count(*) FILTER(WHERE r.nominal_applied>abs(r.amount)) AS overapplied,
        count(*) FILTER(WHERE r.amount>0) AS "creditRows",
        count(*) FILTER(WHERE r.amount<0) AS "debitRows",
        coalesce(sum(r.amount) FILTER(WHERE r.amount>0),0)::text AS credits,
        coalesce(sum(-r.amount) FILTER(WHERE r.amount<0),0)::text AS debits,
        coalesce(sum(r.nominal_applied) FILTER(WHERE r.amount>0),0)::text AS "appliedCredits",
        coalesce(sum(r.nominal_applied) FILTER(WHERE r.amount<0),0)::text AS "appliedDebits",
        coalesce(sum(r.amount-coalesce(r.nominal_applied,0)) FILTER(WHERE r.amount>0),0)::text AS "unappliedCredits",
        coalesce(sum(-r.amount-coalesce(r.nominal_applied,0)) FILTER(WHERE r.amount<0),0)::text AS "unappliedDebits"
      FROM public.erp27_mcp_bank_rows(e,b,bounds.first,bounds.last) r
    ) totals
  ), coverage AS (
    SELECT cat.bank_id,jsonb_build_object('bankId',cat.bank_id,'bank',cat.name,'last4',cat.last4,
      'currency',cat.currency,'catalogReceivedAt',cat.received_at,'missingDays',days.missing,
      'status',CASE WHEN bounds.last<l.cutoff THEN 'before_cutoff'
        WHEN days.missing=0 THEN 'verified'
        WHEN NOT EXISTS(SELECT FROM docs d WHERE d.bank_id=cat.bank_id AND d.status IS DISTINCT FROM 'withdrawn')
          THEN 'missing'
        ELSE 'incomplete' END) AS account
    FROM catalog cat CROSS JOIN bounds
    CROSS JOIN LATERAL (
      SELECT count(*) AS missing FROM generate_series(greatest(bounds.first,l.cutoff)::timestamp,
          bounds.last::timestamp,interval '1 day') day
      WHERE NOT EXISTS(SELECT FROM docs d WHERE d.bank_id=cat.bank_id AND d.status='verified' AND d.valid
        AND d.item->>'currency'=cat.currency AND day::date BETWEEN d.start_day AND d.end_day)
    ) days
  ), withdrawals AS (
    SELECT w.statement_id,jsonb_build_object('statementId',w.statement_id,'version',w.payload->'version',
      'from',w.payload->>'from','to',w.payload->>'to','currency',w.payload->>'currency',
      'bankId',w.payload->>'bankId','support',w.payload->>'support','documentStatus','withdrawn',
      'receivedAt',w.receipt->'receivedAt','receiptMatches',w.receipt @> jsonb_build_object(
        'id',w.statement_id,'version',w.payload->'version','status','withdrawn','support',w.payload->>'support'),
      'integrated',false) AS item
    FROM public.erp27_bank_withdrawals w CROSS JOIN bounds
    WHERE w.company_id=c AND w.payload->>'org'=l.org_id::text
      AND (w.payload->>'from')::date<=bounds.last AND (w.payload->>'to')::date>=bounds.first
      AND (bank IS NULL OR w.payload->>'bankId'=bank::text)
      AND NOT EXISTS(SELECT FROM docs d WHERE d.statement_id=w.statement_id)
  )
  SELECT jsonb_build_object('month',mon,'catalogAvailable',EXISTS(SELECT FROM catalog),
    'afterCutoff',bounds.first>=l.cutoff,'localCoverageComplete',bounds.first>=l.cutoff
      AND EXISTS(SELECT FROM coverage) AND NOT EXISTS(SELECT FROM coverage WHERE account->>'status'<>'verified')
      AND NOT EXISTS(SELECT FROM docs WHERE status<>'withdrawn' AND (NOT valid OR NOT EXISTS(
        SELECT FROM catalog WHERE catalog.bank_id=docs.bank_id AND catalog.currency=docs.item->>'currency'))),
    'accounts',coalesce((SELECT jsonb_agg(account ORDER BY bank_id) FROM coverage),'[]'),
    'documents',coalesce((SELECT jsonb_agg(item ORDER BY item->>'bankId',item->>'from',statement_id)
      FROM (SELECT d.statement_id,d.item FROM docs d UNION ALL SELECT w.statement_id,w.item FROM withdrawals w) listed),'[]'))
  FROM bounds
$fn$;

CREATE FUNCTION public.erp27_mcp_bank_read(c text,u uuid,tool text,args jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $fn$
DECLARE yr int; mon int; b uuid; result jsonb; selection jsonb;
  bridge public.lc_links; doc public.erp27_bank_evidence;
  cursor_value text:=args->>'cursor'; cursor_skip int:=0; snapshot text; line_rows jsonb; current int;
BEGIN
  IF public.erp27_mcp_binding(c,u) IS NULL THEN RAISE EXCEPTION 'MCP_ACCESS'; END IF;
  IF jsonb_typeof(args) IS DISTINCT FROM 'object' OR jsonb_typeof(args->'year') IS DISTINCT FROM 'number'
    OR args->>'year' !~ '^(20[0-9]{2}|21[0-9]{2}|2200)$' THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
  yr:=(args->>'year')::int;
  SELECT * INTO STRICT bridge FROM public.lc_links WHERE company_id=c AND active AND revoked_at IS NULL;

  IF tool='recepcion_bancaria' THEN
    IF args-ARRAY['year','month','bankId']<>'{}' THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
    selection:=public.erp27_mcp_bank_book(c,u,yr,'{"book":"traditional"}');
  ELSIF tool='control_periodo' THEN
    IF args-ARRAY['year','month','bankId','book','bookId']<>'{}' THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
    selection:=public.erp27_mcp_bank_book(c,u,yr,args);
  ELSIF tool='conciliacion_libro' THEN
    IF args-ARRAY['year','statementId','version','book','bookId','cursor']<>'{}'
      OR jsonb_typeof(args->'statementId') IS DISTINCT FROM 'string'
      OR args->>'statementId' !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
      OR jsonb_typeof(args->'version') IS DISTINCT FROM 'number' OR args->>'version' !~ '^[1-9][0-9]{0,8}$'
      OR (args?'cursor' AND (jsonb_typeof(args->'cursor')<>'string' OR cursor_value !~ '^[a-f0-9]{64}:[1-9][0-9]{0,3}$'))
      THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
    selection:=public.erp27_mcp_bank_book(c,u,yr,args);
  ELSE RAISE EXCEPTION 'MCP_TOOL'; END IF;
  b:=(selection->>'id')::uuid;

  IF tool IN ('recepcion_bancaria','control_periodo') THEN
    IF jsonb_typeof(args->'month') IS DISTINCT FROM 'number' OR args->>'month' !~ '^([1-9]|1[0-2])$'
      OR (args?'bankId' AND (jsonb_typeof(args->'bankId')<>'string'
      OR args->>'bankId' !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'))
      THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
    mon:=(args->>'month')::int;
    result:=public.erp27_mcp_bank_month(c,bridge,yr,mon,(args->>'bankId')::uuid,b);
    IF tool='recepcion_bancaria' THEN
      result:=result||jsonb_build_object('authorizedReconstructedBooks',coalesce((
        SELECT jsonb_agg(public.erp27_mcp_bank_book(c,u,yr,jsonb_build_object('book','reconstructed','bookId',k.id)) ORDER BY k.id)
        FROM public.rebuild_access a JOIN public.rebuild_runs r ON r.company_id=a.company_id AND r.fiscal_year=a.fiscal_year
        JOIN public.rebuild_books k ON k.run_id=r.id AND k.kind IN ('draft','recovery')
        WHERE a.company_id=c AND a.fiscal_year=yr AND a.actor=u),'[]'));
    END IF;
  ELSE
    SELECT * INTO doc FROM public.erp27_bank_evidence e
    WHERE e.company_id=c AND e.payload->>'org'=bridge.org_id::text AND e.statement_id=(args->>'statementId')::uuid
      AND e.starts>=bridge.cutoff AND e.starts<=make_date(yr,12,31) AND e.ends>=make_date(yr,1,1)
    ORDER BY e.version DESC LIMIT 1;
    IF NOT FOUND OR doc.version<>(args->>'version')::int THEN RAISE EXCEPTION 'MCP_VERSION'; END IF;
    IF doc.payload->>'status' IS DISTINCT FROM 'verified' OR NOT public.erp27_mcp_document_current(doc)
      THEN RAISE EXCEPTION 'MCP_EVIDENCE'; END IF;

    SELECT coalesce(jsonb_agg(jsonb_build_object('sourceId',r.source_id,'lineId',r.local_id,
      'date',r.value_date,'settlementDate',r.settlement_date,'page',r.page,'amount',r.amount::text,
      'incorporated',r.local_id IS NOT NULL,'applied',r.nominal_applied::text,
      'remaining',(abs(r.amount)-r.nominal_applied)::text,'posted',r.nominal_posted::text,
      'reserved',r.nominal_reserved::text,'journalIds',r.journals)
      ORDER BY r.value_date,r.source_id),'[]')
    INTO line_rows FROM public.erp27_mcp_bank_rows(doc,b,make_date(yr,1,1),make_date(yr,12,31)) r;
    snapshot:=encode(sha256(convert_to(jsonb_build_array(c,u,selection,doc.statement_id,doc.version,
      doc.payload->>'support',line_rows)::text,'UTF8')),'hex');
    IF cursor_value IS NOT NULL THEN
      IF split_part(cursor_value,':',1)<>snapshot THEN RAISE EXCEPTION 'MCP_VERSION'; END IF;
      cursor_skip:=split_part(cursor_value,':',2)::int;
    END IF;
    current:=jsonb_array_length(line_rows);
    result:=jsonb_build_object('statementId',doc.statement_id,'version',doc.version,'support',doc.payload->>'support',
      'currency',doc.payload->>'currency','bankId',doc.payload->>'bankId','from',doc.starts,'to',doc.ends,
      'receiptMatches',true,'verifiedRows',current,'offset',cursor_skip,
      'nextCursor',CASE WHEN cursor_skip+100<current THEN snapshot||':'||(cursor_skip+100) END,
      'lines',coalesce((SELECT jsonb_agg(v ORDER BY idx)
        FROM jsonb_array_elements(line_rows) WITH ORDINALITY q(v,idx)
        WHERE idx>cursor_skip AND idx<=cursor_skip+100),'[]'));
  END IF;

  RETURN result||jsonb_build_object('book',selection,'asOf',statement_timestamp(),
    'bridgeLastContactAt',bridge.last_contact_at,'sourcePaused',bridge.source_paused,
    'sourceInventoryConfirmed',false,'fiscalCloseEvaluated',false,
    'view',CASE WHEN b IS NOT NULL THEN 'reconstruction' WHEN tool='recepcion_bancaria' THEN 'reception'
      ELSE 'reconciliation' END);
END $fn$;

REVOKE ALL ON FUNCTION public.erp27_mcp_document_current(public.erp27_bank_evidence),
  public.erp27_mcp_legacy_applied(text,text,text,text,numeric),public.erp27_mcp_rebuilt_applied(uuid,uuid,numeric),
  public.erp27_mcp_bank_rows(public.erp27_bank_evidence,uuid,date,date),
  public.erp27_mcp_bank_book(text,uuid,int,jsonb),
  public.erp27_mcp_bank_month(text,public.lc_links,int,int,uuid,uuid),
  public.erp27_mcp_bank_read(text,uuid,text,jsonb)
  FROM PUBLIC,anon,authenticated,authenticator,service_role;

-- Conservar el contrato de la consulta heredada. Un cruce parcial deja
-- `matched=false` aunque ya existan aplicaciones aprobadas.
DO $report$
DECLARE ddl text:=pg_get_functiondef('public.erp27_mcp_report(text,jsonb)'::regprocedure);
  old_match text:=$a$b.matched_movement_id IS NOT NULL OR EXISTS(SELECT FROM public.bank_statement_matches bm
        WHERE bm.company_id=c AND bm.bank_line_id=b.id) AS matched$a$;
BEGIN
  IF cardinality(string_to_array(ddl,old_match))<>2
    THEN RAISE EXCEPTION 'Revisa la definición de la consulta MCP tradicional.'; END IF;
  EXECUTE replace(ddl,old_match,$b$(
        SELECT applied.nominal FROM public.erp27_mcp_legacy_applied(c,b.id,b.account_id,a.currency,b.abono_banco-b.cargo_banco) applied
      )=abs(b.abono_banco-b.cargo_banco) AS matched$b$);
END $report$;

-- Extender el despacho sólo después de autenticar la clave y validar su
-- acreditación. Las nuevas consultas también se ofrecen con permiso de lectura.
DO $dispatch$
DECLARE fn regprocedure:='public.erp27_mcp_call(text,text,jsonb)'::regprocedure;
  ddl text:=pg_get_functiondef(fn);
  anchor text:='  IF p_tool=''consultar_estados'' THEN RETURN public.erp27_mcp_report(k.company_id,p_args); END IF;';
BEGIN
  IF cardinality(string_to_array(ddl,anchor))<>2
    OR has_function_privilege('authenticated',fn,'EXECUTE') OR has_function_privilege('anon',fn,'EXECUTE')
    OR NOT has_function_privilege('service_role',fn,'EXECUTE')
    THEN RAISE EXCEPTION 'Revisa el despachador MCP antes de incorporar las consultas documentales.'; END IF;
  EXECUTE replace(ddl,anchor,anchor||E'\n'||$read$  IF p_tool IN ('recepcion_bancaria','conciliacion_libro','control_periodo') THEN
    RETURN public.erp27_mcp_bank_read(k.company_id,k.actor,p_tool,p_args);
  END IF;$read$);
END $dispatch$;
NOTIFY pgrst,'reload schema';
