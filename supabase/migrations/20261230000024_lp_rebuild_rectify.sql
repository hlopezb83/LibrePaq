-- La bitácora conserva la propuesta exacta y ambas identidades. A no se edita.
CREATE TABLE public.rebuild_rectifications (
  run_id uuid NOT NULL REFERENCES public.rebuild_runs(id),
  proposal uuid NOT NULL, kind text NOT NULL CHECK(kind IN ('support','statement')), target uuid NOT NULL,
  prepared_by uuid NOT NULL, prepared_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 8 AND 300),
  details jsonb NOT NULL CHECK(jsonb_typeof(details)='object'),
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
  reviewed_by uuid, reviewed_at timestamptz, decision uuid,
  review_reason text CHECK(length(btrim(review_reason)) BETWEEN 8 AND 300),
  PRIMARY KEY(run_id,proposal),
  FOREIGN KEY(run_id,proposal) REFERENCES public.rebuild_events(run_id,request_id),
  FOREIGN KEY(run_id,decision) REFERENCES public.rebuild_events(run_id,request_id),
  CHECK ((status='pending' AND num_nonnulls(reviewed_by,reviewed_at,decision,review_reason)=0)
    OR (status<>'pending' AND num_nonnulls(reviewed_by,reviewed_at,decision,review_reason)=4 AND reviewed_by<>prepared_by))
);
CREATE UNIQUE INDEX rebuild_one_pending_fix ON public.rebuild_rectifications(run_id,kind,target) WHERE status='pending';
CREATE UNIQUE INDEX rebuild_one_successor ON public.rebuild_rectifications(run_id,target)
  WHERE kind='support' AND status='approved';
ALTER TABLE public.rebuild_rectifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rebuild_rectifications FROM PUBLIC,anon,authenticated,authenticator,service_role;
ALTER TABLE public.rebuild_events DROP CONSTRAINT rebuild_events_operation_check;
ALTER TABLE public.rebuild_events ADD CONSTRAINT rebuild_events_operation_check
  CHECK(operation IN ('start','bank','propose','opening','reviewOpening','record','allocate','reviewGroup',
    'clearTransit','reviewTransit','importBridge','prepareRectification','approveRectification','rejectRectification'));

-- El vínculo original nunca se modifica. Cada revisión se resuelve a través de los
-- sucesores expresamente aprobados para este ejercicio, incluso al sustituir dos veces.
CREATE FUNCTION public.rebuild_current_supports(batch uuid)
RETURNS TABLE(revision int,original text,document_id uuid,digest text)
LANGUAGE sql STABLE SET search_path='' AS $$
  WITH RECURSIVE chain(revision,original,doc,hash) AS (
    SELECT s.revision,s.digest,s.document_id,s.digest FROM public.rebuild_supports s WHERE s.run_id=batch
    UNION
    SELECT c.revision,c.original,(r.details->>'replacement')::uuid,r.details->>'newDigest'
    FROM chain c JOIN public.rebuild_rectifications r ON r.run_id=batch AND r.target=c.doc
      AND r.details->>'oldDigest'=c.hash AND r.kind='support' AND r.status='approved'
  )
  SELECT * FROM chain c WHERE NOT EXISTS(
    SELECT FROM public.rebuild_rectifications r WHERE r.run_id=batch AND r.target=c.doc
      AND r.kind='support' AND r.status='approved' AND r.details->>'oldDigest'=c.hash)
$$;
CREATE OR REPLACE FUNCTION public.rebuild_links(batch uuid,docs jsonb) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
  WITH authorized AS MATERIALIZED (SELECT d->>'id' AS id,d->>'digest' AS digest FROM jsonb_array_elements(docs) d)
  SELECT coalesce(jsonb_agg(jsonb_build_object('revision',e.revision,'operation',e.operation,
    'request',e.request_id,'documentId',s.document_id,'valid',d.id IS NOT NULL)
    ORDER BY e.revision DESC,r.digest),'[]')
  FROM public.rebuild_events e CROSS JOIN LATERAL public.rebuild_refs(e.operation,e.payload) r(digest)
  LEFT JOIN public.rebuild_current_supports(batch) s ON s.revision=e.revision AND s.original=r.digest
  LEFT JOIN authorized d ON d.id=s.document_id::text AND d.digest=s.digest
  WHERE e.run_id=batch AND e.operation NOT IN ('start','importBridge','prepareRectification','approveRectification','rejectRectification')
$$;

-- Sólo el sucesor activo de la misma cadena fiscal. Ni un documento de otra empresa
-- ni uno arbitrario del mismo mes pueden legitimar una referencia sin respaldo.
CREATE FUNCTION public.rebuild_rectify_documents(batch uuid,co text,yr int) RETURNS SETOF jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
  WITH RECURSIVE used AS (
    SELECT s.document_id,s.digest,array_agg(DISTINCT s.revision ORDER BY s.revision) AS revisions
      FROM public.rebuild_current_supports(batch) s GROUP BY s.document_id,s.digest
  ), eligible AS (
    SELECT * FROM public.fiscal_evidence d WHERE d.company_id=co AND d.target IS NULL
      AND d.payload->>'id'=d.id::text AND d.payload->>'hash'=d.digest
      AND d.payload->>'kind' IN ('support','receipt')
      AND d.payload->>'rfc'=(SELECT upper(trim(c.rfc)) FROM public.companies c WHERE c.id=co)
      AND d.digest=encode(sha256(d.pdf),'hex')
  ), chain(root,child,seq,month,kind) AS (
    SELECT u.document_id,d.id,d.seq,d.month,d.payload->>'kind' FROM used u
      JOIN eligible d ON d.id=u.document_id AND 'sha256:'||d.digest=u.digest
    UNION ALL
    SELECT c.root,d.id,d.seq,c.month,c.kind FROM chain c JOIN eligible d ON d.payload->>'replaces'=c.child::text
      AND d.seq>c.seq AND d.month=c.month AND d.payload->>'kind'=c.kind
  )
  SELECT jsonb_build_object('kind','support','target',u.document_id,'revisions',u.revisions,'oldDigest',u.digest,
      'before',d.payload->>'name','replacement',c.child,'newDigest',v->>'digest','after',v->>'label')
    FROM used u JOIN eligible d ON d.id=u.document_id JOIN chain c ON c.root=d.id AND c.child<>d.id
      JOIN jsonb_array_elements(public.rebuild_documents(co,yr)) v ON v->>'id'=c.child::text
$$;

-- Las líneas se emparejan por UUID de ocurrencia. Al faltar una referencia se
-- propone retirarla de B y queda el original en la bitácora. Las líneas nuevas
-- de LibreCarga se incorporan después mediante la selección habitual.
CREATE FUNCTION public.rebuild_rectify_statements(b uuid) RETURNS SETOF jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
  WITH docs AS MATERIALIZED (
    SELECT d.*,k.company_id FROM public.rebuild_bridge_candidates(b) d
      JOIN public.rebuild_books f ON f.id=b JOIN public.rebuild_runs k ON k.id=f.run_id
    WHERE d.payload->>'status'='verified' AND d.needs_review AND d.account_id IS NOT NULL
      AND EXISTS(SELECT FROM public.rebuild_bridge_origins x WHERE x.book_id=b
        AND x.statement_id=d.statement_id AND x.version<d.version)
  ), before_rows AS MATERIALIZED (
    SELECT e.statement_id,e.version,(item->>'id')::uuid AS occurrence,item
    FROM public.erp27_bank_evidence e JOIN docs d ON d.company_id=e.company_id AND d.statement_id=e.statement_id
    CROSS JOIN LATERAL jsonb_array_elements(e.payload->'lines') item
    WHERE e.payload->>'status'='verified' AND e.payload->>'support'=d.payload->>'support'
      AND e.account_id=d.source_account AND e.version<d.version AND EXISTS(
        SELECT FROM public.rebuild_bridge_origins x WHERE x.book_id=b AND x.statement_id=e.statement_id AND x.version=e.version)
  ), after_rows AS MATERIALIZED (
    SELECT d.statement_id,(item->>'id')::uuid AS occurrence,item
    FROM docs d CROSS JOIN LATERAL jsonb_array_elements(d.payload->'lines') item
    WHERE extract(year FROM (item->>'date')::date)=d.yr
  ), matched AS (
    SELECT x.statement_id,x.version,x.source_id,x.line_id,l.amount,l.value_date,
      p.item AS prior,n.item AS incoming,
      (p.item IS NOT NULL AND (p.item->>'date')::date=l.value_date AND (p.item->>'amount')::numeric=l.amount
        AND x.source_account=d.source_account AND l.account_id=d.account_id AND l.evidence=d.payload->>'support') AS consistent,
      (p.item IS DISTINCT FROM n.item AND (
        EXISTS(SELECT FROM public.rebuild_parts y JOIN public.rebuild_groups g USING(book_id,proposal)
          WHERE y.book_id=b AND y.line_id=x.line_id AND (g.status<>'rejected' OR n.item IS NULL))
        OR EXISTS(SELECT FROM public.rebuild_clearances z WHERE z.book_id=b AND z.line_id=x.line_id
          AND (z.status<>'rejected' OR n.item IS NULL)))) AS reserved
    FROM public.rebuild_bridge_origins x JOIN public.rebuild_cash_lines l ON l.book_id=b AND l.id=x.line_id
    JOIN docs d ON d.statement_id=x.statement_id
    LEFT JOIN before_rows p ON p.statement_id=x.statement_id AND p.version=x.version AND p.occurrence=x.source_id
    LEFT JOIN after_rows n ON n.statement_id=x.statement_id AND n.occurrence=x.source_id WHERE x.book_id=b
  ), grouped AS (
    SELECT statement_id,bool_or(reserved) AS reserved,
      jsonb_agg(jsonb_build_object('id',source_id,'line',line_id,'version',version,
        'date',value_date,'amount',amount::text,'reference',prior->>'reference','page',prior->'page',
        'nextDate',incoming->>'date','nextAmount',((incoming->>'amount')::numeric(18,2))::text,
        'nextReference',incoming->>'reference','nextPage',incoming->'page') ORDER BY value_date,source_id) AS lines
    FROM matched GROUP BY statement_id HAVING bool_and(consistent IS TRUE)
  )
  SELECT jsonb_build_object('kind','statement','target',d.statement_id,'version',d.version,
      'support',d.payload->>'support','currency',d.payload->>'currency','lines',g.lines,
      'reserved',g.reserved,'account',a.code||' · '||a.name)
    FROM docs d JOIN grouped g ON g.statement_id=d.statement_id
      JOIN public.rebuild_accounts a ON a.book_id=b AND a.id=d.account_id
$$;

CREATE FUNCTION public.rebuild_rectify_options(batch uuid,b uuid,co text,yr int) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT coalesce(jsonb_agg(item||jsonb_build_object('signature',encode(sha256(convert_to(item::text,'UTF8')),'hex'))
    ORDER BY item->>'kind',item->>'target'),'[]')
  FROM (SELECT public.rebuild_rectify_documents(batch,co,yr) item
    UNION ALL SELECT public.rebuild_rectify_statements(b)) items
$$;

-- Sólo una revisión independiente puede reconciliar la proyección de B. Las
-- referencias antiguas permanecen en el acuse del puente y en la propuesta.
CREATE FUNCTION public.rebuild_rectify_apply(b uuid,details jsonb) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE sid uuid:=(details->>'target')::uuid; affected int; v int:=(details->>'version')::int;
BEGIN
  IF details->'reserved' IS DISTINCT FROM 'false'::jsonb
    THEN RAISE EXCEPTION 'Hay aplicaciones o partidas en tránsito que requieren revisión.' USING ERRCODE='22023'; END IF;
  WITH retired AS (
    DELETE FROM public.rebuild_bridge_origins x USING jsonb_array_elements(details->'lines') u
      WHERE x.book_id=b AND x.statement_id=sid AND x.line_id=(u->>'line')::uuid AND u->>'nextDate' IS NULL
      RETURNING x.line_id
  )
  DELETE FROM public.rebuild_cash_lines l USING retired r WHERE l.book_id=b AND l.id=r.line_id;
  GET DIAGNOSTICS affected=ROW_COUNT;
  UPDATE public.rebuild_cash_lines l SET value_date=(u->>'nextDate')::date, amount=(u->>'nextAmount')::numeric
    FROM jsonb_array_elements(details->'lines') u WHERE l.book_id=b AND l.id=(u->>'line')::uuid
      AND u->>'nextDate' IS NOT NULL;
  UPDATE public.rebuild_bridge_origins SET version=v WHERE book_id=b AND statement_id=sid;
  IF affected+(SELECT count(*) FROM public.rebuild_bridge_origins WHERE book_id=b AND statement_id=sid)
        <>jsonb_array_length(details->'lines')
     OR NOT EXISTS(SELECT FROM public.rebuild_bridge_candidates(b,sid) d WHERE d.version=v AND d.reason IS NULL
         AND d.payload->>'support'=details->>'support')
    THEN RAISE EXCEPTION 'Verifica la cuenta, el periodo y el acuse de la lectura.' USING ERRCODE='40001'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.rebuild_bridge_changed(b uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT EXISTS(
    SELECT FROM (SELECT DISTINCT statement_id FROM public.rebuild_bridge_origins WHERE book_id=b) x
    LEFT JOIN LATERAL public.rebuild_bridge_candidates(b,x.statement_id) d ON true
    WHERE d.statement_id IS NULL OR d.reason IS NOT NULL
  ) OR EXISTS(SELECT FROM public.rebuild_rectifications r JOIN public.rebuild_books k ON k.run_id=r.run_id
    WHERE k.id=b AND k.kind='draft' AND r.status='pending')
$$;

CREATE FUNCTION public.rectify_exercise(p_company text,p_year integer,p_action text,p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
DECLARE
  actor_id uuid:=auth.uid(); access_mode text; batch public.rebuild_runs; b uuid;
  operation_id text; motive text; req uuid; previous public.rebuild_events;
  chosen jsonb; options_data jsonb; prior public.rebuild_rectifications; history jsonb;
  source_changed boolean;
BEGIN
  SELECT permission INTO access_mode FROM public.rebuild_access
    WHERE company_id=p_company AND fiscal_year=p_year AND actor=actor_id FOR SHARE;
  IF auth.role() IS DISTINCT FROM 'authenticated' OR access_mode IS NULL
    OR public.fiscal_dossier_staff(p_company,CASE WHEN access_mode='review' THEN 'CONTADOR' ELSE 'AUXILIAR' END) IS NOT TRUE
    OR (p_action='prepare' AND access_mode<>'prepare') OR (p_action IN ('approve','reject') AND access_mode<>'review')
    THEN RAISE EXCEPTION 'No tienes autorización para esta rectificación.' USING ERRCODE='42501'; END IF;
  IF p_action IS NULL OR p_action NOT IN ('list','prepare','approve','reject')
    OR jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR octet_length(p_data::text)>2048
    OR jsonb_typeof(p_data->'run') IS DISTINCT FROM 'string' OR jsonb_typeof(p_data->'revision') IS DISTINCT FROM 'number'
    OR (p_action='list' AND p_data-ARRAY['run','revision']<>'{}')
    OR (p_action='prepare' AND (p_data-ARRAY['run','revision','request','reason','signature']<>'{}'
      OR jsonb_typeof(p_data->'signature') IS DISTINCT FROM 'string'))
    OR (p_action IN ('approve','reject') AND (p_data-ARRAY['run','revision','request','reason','proposal']<>'{}'
      OR jsonb_typeof(p_data->'proposal') IS DISTINCT FROM 'string'))
    THEN RAISE EXCEPTION 'Solicitud de rectificación inválida.' USING ERRCODE='22023'; END IF;
  IF p_action<>'list' THEN
    motive:=btrim(p_data->>'reason');
    IF jsonb_typeof(p_data->'request') IS DISTINCT FROM 'string' OR jsonb_typeof(p_data->'reason') IS DISTINCT FROM 'string'
      OR length(motive) NOT BETWEEN 8 AND 300 OR motive ~ '[[:cntrl:]]'
      THEN RAISE EXCEPTION 'Indica el motivo y la solicitud.' USING ERRCODE='22023'; END IF;
    req:=(p_data->>'request')::uuid;
    operation_id:=p_action||'Rectification';
    PERFORM pg_advisory_xact_lock(hashtextextended('rebuild:'||p_company||':'||p_year,0));
    PERFORM pg_advisory_xact_lock(hashtextextended('fiscal-evidence:'||p_company,0));
  END IF;
  SELECT * INTO batch FROM public.rebuild_runs WHERE company_id=p_company AND fiscal_year=p_year
    AND id=(p_data->>'run')::uuid FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Revisa el corte y el ejercicio.' USING ERRCODE='40001'; END IF;
  SELECT id INTO STRICT b FROM public.rebuild_books WHERE run_id=batch.id AND kind='draft';
  IF req IS NOT NULL THEN
    PERFORM public.rebuild_bridge_guard(b);
    IF public.fiscal_dossier_staff(p_company,CASE WHEN access_mode='review' THEN 'CONTADOR' ELSE 'AUXILIAR' END) IS NOT TRUE
      THEN RAISE EXCEPTION 'Acreditación vencida.' USING ERRCODE='42501'; END IF;
    SELECT * INTO previous FROM public.rebuild_events WHERE run_id=batch.id AND request_id=req;
    IF FOUND AND (previous.operation<>operation_id OR previous.actor<>actor_id OR previous.payload<>p_data)
      THEN RAISE EXCEPTION 'La solicitud ya tiene otra operación.' USING ERRCODE='22023'; END IF;
  END IF;
  IF previous.request_id IS NULL AND p_data->'revision' IS DISTINCT FROM to_jsonb(batch.revision)
    THEN RAISE EXCEPTION 'Actualiza el ejercicio antes de continuar.' USING ERRCODE='40001'; END IF;
  source_changed:=batch.source_digest<>encode(sha256(convert_to(public.rebuild_source(p_company,p_year)::text,'UTF8')),'hex');
  options_data:=public.rebuild_rectify_options(batch.id,b,p_company,p_year);
  IF req IS NOT NULL AND previous.request_id IS NULL THEN
    IF p_action<>'reject' AND source_changed THEN
      RAISE EXCEPTION 'Cambió el diario o el catálogo de origen.' USING ERRCODE='40001'; END IF;
    IF p_action='prepare' THEN
      SELECT item INTO chosen FROM jsonb_array_elements(options_data) item WHERE item->'signature'=p_data->'signature';
      IF NOT FOUND OR EXISTS(SELECT FROM public.rebuild_rectifications r WHERE r.run_id=batch.id
        AND r.kind=chosen->>'kind' AND r.target=(chosen->>'target')::uuid AND r.status='pending')
        THEN RAISE EXCEPTION 'Revisa las versiones y la propuesta pendiente.' USING ERRCODE='40001'; END IF;
      IF chosen->'reserved'='true'::jsonb THEN
        RAISE EXCEPTION 'Existen aplicaciones que requieren revisión previa.' USING ERRCODE='22023'; END IF;
    ELSE
      SELECT * INTO prior FROM public.rebuild_rectifications WHERE run_id=batch.id
        AND proposal=(p_data->>'proposal')::uuid AND status='pending' FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'La propuesta dejó de estar pendiente.' USING ERRCODE='40001'; END IF;
      IF prior.prepared_by=actor_id THEN RAISE EXCEPTION 'Debe revisar otra persona.' USING ERRCODE='42501'; END IF;
      IF p_action='approve' THEN
        IF NOT EXISTS(SELECT FROM jsonb_array_elements(options_data) item WHERE item=prior.details)
          THEN RAISE EXCEPTION 'Cambió el respaldo. Rechaza la propuesta y revisa la nueva versión.' USING ERRCODE='40001'; END IF;
        IF prior.kind='statement' THEN PERFORM public.rebuild_rectify_apply(b,prior.details); END IF;
      END IF;
    END IF;
    UPDATE public.rebuild_runs SET revision=revision+1 WHERE id=batch.id RETURNING * INTO batch;
    INSERT INTO public.rebuild_events(run_id,revision,actor,operation,request_id,payload)
      VALUES(batch.id,batch.revision,actor_id,operation_id,req,p_data);
    IF p_action='prepare' THEN
      INSERT INTO public.rebuild_rectifications(run_id,proposal,kind,target,prepared_by,reason,details)
        VALUES(batch.id,req,chosen->>'kind',(chosen->>'target')::uuid,actor_id,motive,chosen);
    ELSE
      UPDATE public.rebuild_rectifications SET status=CASE p_action WHEN 'approve' THEN 'approved' ELSE 'rejected' END,
        reviewed_by=actor_id,reviewed_at=clock_timestamp(),decision=req,review_reason=motive
        WHERE run_id=batch.id AND proposal=prior.proposal;
    END IF;
    options_data:=public.rebuild_rectify_options(batch.id,b,p_company,p_year);
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('proposal',r.proposal,'status',r.status,'reason',r.reason,
    'reviewReason',r.review_reason,'decision',r.decision,'details',r.details,'preparedAt',r.prepared_at,
    'reviewedAt',r.reviewed_at,'preparedBy',r.prepared_by,'reviewedBy',r.reviewed_by,
    'canApprove',r.status='pending' AND NOT source_changed AND access_mode='review' AND r.prepared_by<>actor_id
      AND EXISTS(SELECT FROM jsonb_array_elements(options_data) item WHERE item=r.details))
    ORDER BY e.revision DESC),'[]') INTO history
    FROM public.rebuild_rectifications r JOIN public.rebuild_events e ON e.run_id=r.run_id AND e.request_id=r.proposal
    WHERE r.run_id=batch.id;
  RETURN jsonb_build_object('company',p_company,'year',p_year,'run',batch.id,'revision',batch.revision,'permission',access_mode,
    'request',req,'receiptRevision',CASE WHEN req IS NOT NULL THEN coalesce(previous.revision,batch.revision) END,
    'sourceChanged',source_changed,'options',options_data,'history',history);
END $$;
REVOKE ALL ON FUNCTION public.rebuild_current_supports(uuid),public.rebuild_rectify_documents(uuid,text,integer),
  public.rebuild_rectify_statements(uuid),public.rebuild_rectify_options(uuid,uuid,text,integer),
  public.rebuild_rectify_apply(uuid,jsonb),public.rectify_exercise(text,integer,text,jsonb)
FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION public.rectify_exercise(text,integer,text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
