-- Una corrección del puente no autoriza a borrar un cruce. La solicitud y la
-- decisión se agregan por separado. El estado anterior de B queda en la solicitud.
CREATE TABLE public.rebuild_unapply_log (
  run_id uuid NOT NULL, request_id uuid NOT NULL, proposal uuid NOT NULL, statement_id uuid NOT NULL,
  step text NOT NULL CHECK(step IN ('prepare','approve','reject')), actor uuid NOT NULL,
  reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 8 AND 300),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  details jsonb, archive jsonb, receipt jsonb NOT NULL,
  PRIMARY KEY(run_id,request_id),
  FOREIGN KEY(run_id,request_id) REFERENCES public.rebuild_events(run_id,request_id),
  FOREIGN KEY(run_id,proposal) REFERENCES public.rebuild_unapply_log(run_id,request_id),
  CHECK((step='prepare' AND proposal=request_id AND details IS NOT NULL AND archive IS NOT NULL)
     OR (step<>'prepare' AND proposal<>request_id AND details IS NULL AND archive IS NULL))
);
CREATE UNIQUE INDEX rebuild_unapply_decided ON public.rebuild_unapply_log(run_id,proposal) WHERE step<>'prepare';
ALTER TABLE public.rebuild_unapply_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rebuild_unapply_log FROM PUBLIC,anon,authenticated,authenticator,service_role;
CREATE FUNCTION public.rebuild_unapply_immutable() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  RAISE EXCEPTION 'Los antecedentes de una reversión son inmutables.' USING ERRCODE='42501';
END $$;
CREATE TRIGGER rebuild_unapply_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public.rebuild_unapply_log
  FOR EACH STATEMENT EXECUTE FUNCTION public.rebuild_unapply_immutable();

ALTER TABLE public.rebuild_events DROP CONSTRAINT rebuild_events_operation_check;
ALTER TABLE public.rebuild_events ADD CONSTRAINT rebuild_events_operation_check
  CHECK(operation IN ('start','bank','propose','opening','reviewOpening','record','allocate','reviewGroup',
    'clearTransit','reviewTransit','importBridge','prepareRectification','approveRectification','rejectRectification',
    'prepareUnapply','approveUnapply','rejectUnapply'));

-- La evidencia se solicita al preparar. La decisión referencia la propuesta.
CREATE OR REPLACE FUNCTION public.rebuild_refs(op text,data jsonb) RETURNS SETOF text
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT data->>'evidence' WHERE op NOT IN ('approveUnapply','rejectUnapply')
  UNION
  SELECT item->>'evidence' FROM jsonb_array_elements(
    CASE WHEN op='opening' AND jsonb_typeof(data->'transit')='array' THEN data->'transit' ELSE '[]' END) item
$$;

-- Incluso si una versión posterior deja obsoleta la propuesta, el revisor debe
-- devolverla antes de continuar con nuevas aplicaciones o sellar el ejercicio.
ALTER FUNCTION public.rebuild_bridge_changed(uuid) RENAME TO rebuild_bridge_changed_before_unapply;
CREATE FUNCTION public.rebuild_bridge_changed(b uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT EXISTS(SELECT FROM public.rebuild_books k JOIN public.rebuild_unapply_log q ON q.run_id=k.run_id
    WHERE k.id=b AND k.kind='draft' AND q.step='prepare' AND NOT EXISTS(
      SELECT FROM public.rebuild_unapply_log d WHERE d.run_id=q.run_id AND d.proposal=q.proposal AND d.step<>'prepare'))
    OR public.rebuild_bridge_changed_before_unapply(b)
$$;

-- La identidad y la lectura anterior se comprueban en rebuild_rectify_statements.
-- Un cambio de descripción también cuenta aunque no cambien el signo ni el importe.
-- Una línea que desaparece requiere archivar incluso sus propuestas rechazadas.
CREATE FUNCTION public.rebuild_unapply_plan(b uuid,co text,stmt jsonb)
RETURNS TABLE(details jsonb,archive jsonb) LANGUAGE sql STABLE SET search_path='' AS $$
  WITH RECURSIVE incoming AS MATERIALIZED (
    SELECT row_data->>'id' id,row_data FROM public.erp27_bank_evidence e
    CROSS JOIN LATERAL jsonb_array_elements(e.payload->'lines') row_data
    WHERE e.company_id=co AND e.statement_id=(stmt->>'target')::uuid AND e.version=(stmt->>'version')::int
  ), prior AS MATERIALIZED (
    SELECT e.version,row_data->>'id' id,row_data FROM public.erp27_bank_evidence e
    CROSS JOIN LATERAL jsonb_array_elements(e.payload->'lines') row_data
    WHERE e.company_id=co AND e.statement_id=(stmt->>'target')::uuid AND e.version<(stmt->>'version')::int
      AND e.payload->>'status'='verified'
  ), changed AS MATERIALIZED (
    SELECT (l->>'line')::uuid line_id,l->>'nextDate' IS NULL removed,l
    FROM jsonb_array_elements(stmt->'lines') l JOIN prior p ON p.id=l->>'id' AND p.version=(l->>'version')::int
    LEFT JOIN incoming n ON n.id=p.id WHERE p.row_data IS DISTINCT FROM n.row_data OR l->>'nextDate' IS NULL
  ), related AS MATERIALIZED (
    SELECT p.proposal,p.id,p.line_id,p.movement,p.nominal,p.rate,p.mxn,g.status,m.journal_id,
      acc.currency,c.value_date,c.amount,coalesce((m.original->>'cargo_me')::numeric,0)>0
        OR coalesce((m.original->>'abono_me')::numeric,0)>0 foreign_origin
    FROM public.rebuild_parts p JOIN public.rebuild_groups g USING(book_id,proposal)
    JOIN public.rebuild_lines m ON m.book_id=p.source_book AND m.source_id=p.movement
    JOIN public.rebuild_cash_lines c ON c.book_id=b AND c.id=p.line_id
    JOIN public.rebuild_accounts acc ON acc.book_id=b AND acc.id=c.account_id WHERE p.book_id=b
  ), affected(proposal) AS (
    SELECT p.proposal FROM related p JOIN changed c USING(line_id) WHERE p.status<>'rejected' OR c.removed
    UNION
    -- Una misma conversión USD fraccionada puede redondearse a un centavo
    -- distinto si queda un fragmento aislado. Se presentan juntos sus grupos.
    SELECT other.proposal FROM affected a JOIN related p USING(proposal)
    JOIN related other ON (p.currency='USD' AND p.line_id=other.line_id)
      OR (p.foreign_origin AND p.movement=other.movement)
    WHERE p.status<>'rejected' AND other.status<>'rejected'
  ), selected AS MATERIALIZED (
    SELECT p.* FROM related p JOIN affected a USING(proposal)
  ), transit AS MATERIALIZED (
    SELECT t.* FROM public.rebuild_clearances t JOIN changed c USING(line_id)
    WHERE t.book_id=b AND (t.status<>'rejected' OR c.removed)
  ), used AS (
    SELECT line_id FROM selected UNION SELECT line_id FROM transit
  ), posted AS MATERIALIZED (
    SELECT DISTINCT l.journal_id FROM public.rebuild_lines l JOIN selected p ON p.id=l.allocation_id
    WHERE l.book_id=b
  ), copies AS (
    SELECT jsonb_build_object('statement',stmt,
      'groups',coalesce((SELECT jsonb_agg(to_jsonb(g) ORDER BY g.proposal) FROM public.rebuild_groups g
        JOIN affected a USING(proposal) WHERE g.book_id=b),'[]'),
      'parts',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.rebuild_parts p
        JOIN affected a USING(proposal) WHERE p.book_id=b),'[]'),
      'transit',coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.proposal) FROM transit t),'[]'),
      'cash',(SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM public.rebuild_cash_lines l JOIN used u ON l.id=u.line_id
        WHERE l.book_id=b),
      'journals',coalesce((SELECT jsonb_agg(to_jsonb(j) ORDER BY j.source_id) FROM public.rebuild_journals j
        JOIN posted p ON p.journal_id=j.source_id WHERE j.book_id=b),'[]'),
      'lines',coalesce((SELECT jsonb_agg(to_jsonb(l) ORDER BY l.source_id) FROM public.rebuild_lines l
        JOIN posted p USING(journal_id) WHERE l.book_id=b),'[]')
    ) snapshot WHERE EXISTS(SELECT FROM used)
  )
  SELECT jsonb_build_object('statement',stmt->'target','version',stmt->'version','support',stmt->'support',
    'account',stmt->'account','currency',stmt->'currency',
    'signature',encode(sha256(convert_to(snapshot::text,'UTF8')),'hex'),
    'changes',(SELECT jsonb_agg(l ORDER BY line_id) FROM changed),
    'journals',coalesce((SELECT jsonb_agg(journal_id ORDER BY journal_id) FROM posted),'[]'),
    'parts',coalesce((SELECT jsonb_agg(jsonb_build_object('proposal',p.proposal,'status',p.status,'journal',p.journal_id,
      'movement',p.movement,'line',p.line_id,'date',p.value_date,'amount',p.amount::text,'currency',p.currency,
      'nominal',p.nominal::text,'rate',p.rate::text,'mxn',p.mxn::text) ORDER BY p.proposal,p.id) FROM selected p),'[]'),
    'transit',coalesce((SELECT jsonb_agg(jsonb_build_object('proposal',t.proposal,'status',t.status,'line',t.line_id,
      'transit',t.transit_id,'amount',c.amount::text,'date',c.value_date) ORDER BY t.proposal)
      FROM transit t JOIN public.rebuild_cash_lines c ON c.book_id=b AND c.id=t.line_id),'[]')
  ),snapshot FROM copies
$$;

-- Se retira la póliza derivada íntegra, incluidas contrapartidas y particiones.
-- Las otras aplicaciones siguen reservadas y se reutilizan al completar la cobertura.
CREATE FUNCTION public.rebuild_unapply_apply(b uuid,snapshot jsonb) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE affected int;
BEGIN
  IF NOT EXISTS(SELECT FROM public.rebuild_books WHERE id=b AND kind='draft') THEN RAISE invalid_parameter_value; END IF;
  DELETE FROM public.rebuild_lines l USING jsonb_array_elements(snapshot->'journals') j
    WHERE l.book_id=b AND l.journal_id=j->>'source_id';
  GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected<>jsonb_array_length(snapshot->'lines') THEN RAISE serialization_failure; END IF;
  DELETE FROM public.rebuild_journals l USING jsonb_array_elements(snapshot->'journals') j
    WHERE l.book_id=b AND l.source_id=j->>'source_id';
  GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected<>jsonb_array_length(snapshot->'journals') THEN RAISE serialization_failure; END IF;
  DELETE FROM public.rebuild_parts p USING jsonb_array_elements(snapshot->'groups') g
    WHERE p.book_id=b AND p.proposal=(g->>'proposal')::uuid;
  GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected<>jsonb_array_length(snapshot->'parts') THEN RAISE serialization_failure; END IF;
  DELETE FROM public.rebuild_groups p USING jsonb_array_elements(snapshot->'groups') g
    WHERE p.book_id=b AND p.proposal=(g->>'proposal')::uuid;
  GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected<>jsonb_array_length(snapshot->'groups') THEN RAISE serialization_failure; END IF;
  DELETE FROM public.rebuild_clearances t USING jsonb_array_elements(snapshot->'transit') u
    WHERE t.book_id=b AND t.proposal=(u->>'proposal')::uuid;
  GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected<>jsonb_array_length(snapshot->'transit') THEN RAISE serialization_failure; END IF;
END $$;

CREATE FUNCTION public.unapply_exercise(p_company text,p_year integer,p_action text,p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
DECLARE
  who uuid:=auth.uid(); mode text; batch public.rebuild_runs; b uuid; req uuid; prop uuid; doc uuid;
  chosen public.rebuild_unapply_log; old_event public.rebuild_events; entry record;
  scope jsonb; files jsonb; options jsonb:='[]'; history jsonb; plan jsonb; snapshot jsonb; receipt jsonb;
  reason_text text; locked boolean; stop_reason text; statement_id uuid; decision boolean;
BEGIN
  SELECT permission INTO mode FROM public.rebuild_access
    WHERE company_id=p_company AND fiscal_year=p_year AND actor=who FOR SHARE;
  decision:=p_action IN ('approve','reject');
  IF auth.role() IS DISTINCT FROM 'authenticated' OR mode IS NULL
    OR public.fiscal_dossier_staff(p_company,CASE WHEN mode='review' THEN 'CONTADOR' ELSE 'AUXILIAR' END) IS NOT TRUE
    OR (p_action='prepare' AND mode<>'prepare') OR (decision AND mode<>'review') THEN RAISE insufficient_privilege; END IF;
  IF p_action IS NULL OR p_action NOT IN ('list','prepare','approve','reject')
    OR jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR octet_length(p_data::text)>2048
    OR jsonb_typeof(p_data->'run') IS DISTINCT FROM 'string' OR jsonb_typeof(p_data->'revision') IS DISTINCT FROM 'number'
    OR (p_action='list' AND p_data-ARRAY['run','revision']<>'{}')
    OR (p_action='prepare' AND (p_data-ARRAY['run','revision','request','reason','signature','evidence']<>'{}'
      OR jsonb_typeof(p_data->'signature') IS DISTINCT FROM 'string' OR jsonb_typeof(p_data->'evidence') IS DISTINCT FROM 'string'))
    OR (decision AND (p_data-ARRAY['run','revision','request','reason','proposal','signature']<>'{}'
      OR jsonb_typeof(p_data->'proposal') IS DISTINCT FROM 'string' OR jsonb_typeof(p_data->'signature') IS DISTINCT FROM 'string'))
    THEN RAISE invalid_parameter_value; END IF;
  IF p_action<>'list' THEN
    reason_text:=btrim(p_data->>'reason');
    IF jsonb_typeof(p_data->'request') IS DISTINCT FROM 'string' OR jsonb_typeof(p_data->'reason') IS DISTINCT FROM 'string'
      OR length(reason_text) NOT BETWEEN 8 AND 300 OR reason_text ~ '[[:cntrl:]]' THEN RAISE invalid_parameter_value; END IF;
    req:=(p_data->>'request')::uuid;
    prop:=CASE WHEN decision THEN (p_data->>'proposal')::uuid ELSE req END;
    PERFORM pg_advisory_xact_lock(hashtextextended('rebuild:'||p_company||':'||p_year,0));
    PERFORM pg_advisory_xact_lock(hashtextextended('fiscal-evidence:'||p_company,0));
  END IF;
  SELECT * INTO batch FROM public.rebuild_runs WHERE company_id=p_company AND fiscal_year=p_year
    AND id=(p_data->>'run')::uuid FOR SHARE;
  IF NOT FOUND THEN RAISE serialization_failure; END IF;
  SELECT id INTO STRICT b FROM public.rebuild_books WHERE run_id=batch.id AND kind='draft';
  IF req IS NOT NULL THEN
    PERFORM public.rebuild_bridge_guard(b);
    IF public.fiscal_dossier_staff(p_company,CASE WHEN mode='review' THEN 'CONTADOR' ELSE 'AUXILIAR' END) IS NOT TRUE
      THEN RAISE insufficient_privilege; END IF;
    SELECT * INTO old_event FROM public.rebuild_events WHERE run_id=batch.id AND request_id=req;
    IF FOUND THEN
      IF old_event.operation<>p_action||'Unapply' OR old_event.actor<>who OR old_event.payload<>p_data
        THEN RAISE invalid_parameter_value; END IF;
      SELECT l.receipt INTO STRICT receipt FROM public.rebuild_unapply_log l WHERE run_id=batch.id AND request_id=req;
      RETURN receipt;
    END IF;
    LOCK TABLE public.period_locks IN SHARE MODE;
  END IF;
  IF to_jsonb(batch.revision) IS DISTINCT FROM p_data->'revision' THEN RAISE serialization_failure; END IF;
  scope:=jsonb_build_object('company',p_company,'year',p_year,'permission',mode,'run',batch.id);
  files:=public.rebuild_documents(p_company,p_year);
  locked:=EXISTS(SELECT FROM public.rebuild_years WHERE run_id=batch.id AND generation>0)
    OR EXISTS(SELECT FROM public.rebuild_year_events e WHERE e.run_id=batch.id AND e.step='seal'
      AND e.revision=batch.revision AND e.created_at>clock_timestamp()-interval '24 hours'
      AND NOT EXISTS(SELECT FROM public.rebuild_year_events d WHERE d.run_id=batch.id AND d.packet=e.request AND d.step='reject'));
  stop_reason:=CASE
    WHEN locked THEN 'sealed'
    WHEN EXISTS(SELECT FROM public.period_locks WHERE company_id=p_company AND ejercicio=p_year AND is_locked) THEN 'locked'
    WHEN batch.source_digest<>encode(sha256(convert_to(public.rebuild_source(p_company,p_year)::text,'UTF8')),'hex') THEN 'source'
    WHEN public.rebuild_links(batch.id,files) @> '[{"valid":false}]' THEN 'evidence'
  END;
  IF p_action<>'list' AND (locked OR (p_action<>'reject' AND stop_reason IS NOT NULL)) THEN RAISE serialization_failure; END IF;
  IF decision THEN
    SELECT * INTO chosen FROM public.rebuild_unapply_log q WHERE q.run_id=batch.id AND q.request_id=prop AND q.step='prepare'
      AND NOT EXISTS(SELECT FROM public.rebuild_unapply_log d WHERE d.run_id=batch.id AND d.proposal=q.proposal AND d.step<>'prepare');
    IF NOT FOUND OR chosen.details->'signature' IS DISTINCT FROM p_data->'signature' THEN RAISE serialization_failure; END IF;
    IF chosen.actor=who THEN RAISE insufficient_privilege; END IF;
  END IF;
  IF stop_reason IS NULL AND p_action<>'reject' THEN
    FOR entry IN SELECT p.* FROM public.rebuild_rectify_statements(b) s
      CROSS JOIN LATERAL public.rebuild_unapply_plan(b,p_company,s) p
      WHERE s->'reserved'='true' AND NOT EXISTS(SELECT FROM public.rebuild_rectifications r
        WHERE r.run_id=batch.id AND r.kind='statement' AND r.status='pending' AND r.target=(s->>'target')::uuid)
      ORDER BY p.details->>'statement'
    LOOP
      IF p_action='list' THEN options:=options||jsonb_build_array(entry.details);
      ELSIF entry.details->'signature'=p_data->'signature' THEN
        plan:=entry.details;
        snapshot:=entry.archive;
        EXIT;
      END IF;
    END LOOP;
  END IF;
  IF p_action='list' THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('proposal',q.proposal,'details',q.details,'reason',q.reason,
      'preparedBy',q.actor,'preparedAt',q.created_at,'decision',d.request_id,'reviewedBy',d.actor,
      'reviewedAt',d.created_at,'reviewReason',d.reason,'evidence',q.receipt->'evidence',
      'status',CASE d.step WHEN 'approve' THEN 'approved' WHEN 'reject' THEN 'rejected' ELSE 'pending' END,
      'canApprove',mode='review' AND who<>q.actor AND d.step IS NULL AND EXISTS(
        SELECT FROM jsonb_array_elements(options) x WHERE x=q.details)) ORDER BY q.created_at DESC),'[]') INTO history
    FROM public.rebuild_unapply_log q LEFT JOIN public.rebuild_unapply_log d
      ON d.run_id=q.run_id AND d.proposal=q.proposal AND d.step<>'prepare'
    WHERE q.run_id=batch.id AND q.step='prepare';
    RETURN scope||jsonb_build_object('revision',batch.revision,'options',options,'history',history,'stop',stop_reason);
  END IF;
  IF p_action<>'reject' AND plan IS NULL THEN RAISE serialization_failure; END IF;
  IF decision THEN
    statement_id:=chosen.statement_id;
    IF p_action='approve' THEN
      IF snapshot IS DISTINCT FROM chosen.archive OR plan IS DISTINCT FROM chosen.details THEN RAISE serialization_failure; END IF;
      PERFORM public.rebuild_unapply_apply(b,snapshot);
    END IF;
  ELSE
    statement_id:=(plan->>'statement')::uuid;
    IF EXISTS(SELECT FROM public.rebuild_unapply_log q WHERE q.run_id=batch.id AND q.step='prepare'
      AND q.statement_id=(plan->>'statement')::uuid AND NOT EXISTS(
        SELECT FROM public.rebuild_unapply_log d WHERE d.run_id=batch.id AND d.proposal=q.proposal AND d.step<>'prepare'))
      THEN RAISE serialization_failure; END IF;
    SELECT (x->>'id')::uuid INTO doc FROM jsonb_array_elements(files) x
      WHERE x->'digest'=p_data->'evidence' AND (x->>'month')::int/100=p_year;
    IF NOT FOUND THEN RAISE invalid_parameter_value; END IF;
  END IF;
  UPDATE public.rebuild_runs SET revision=revision+1 WHERE id=batch.id RETURNING * INTO batch;
  INSERT INTO public.rebuild_events(run_id,revision,actor,operation,request_id,payload)
    VALUES(batch.id,batch.revision,who,p_action||'Unapply',req,p_data);
  IF NOT decision THEN
    INSERT INTO public.rebuild_supports(run_id,revision,document_id,digest)
      VALUES(batch.id,batch.revision,doc,p_data->>'evidence');
  END IF;
  receipt:=scope||jsonb_build_object('request',req,'proposal',prop,'revision',batch.revision,'action',p_action,
    'signature',p_data->'signature','evidence',coalesce(p_data->'evidence',chosen.receipt->'evidence'));
  INSERT INTO public.rebuild_unapply_log(run_id,request_id,proposal,statement_id,step,actor,reason,details,archive,receipt)
    VALUES(batch.id,req,prop,statement_id,p_action,who,reason_text,
      CASE WHEN NOT decision THEN plan END,CASE WHEN NOT decision THEN snapshot END,receipt);
  RETURN receipt;
END $$;
REVOKE ALL ON FUNCTION public.rebuild_unapply_immutable(),public.rebuild_bridge_changed_before_unapply(uuid),
  public.rebuild_bridge_changed(uuid),public.rebuild_refs(text,jsonb),public.rebuild_unapply_plan(uuid,text,jsonb),
  public.rebuild_unapply_apply(uuid,jsonb),public.unapply_exercise(text,integer,text,jsonb)
  FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION public.unapply_exercise(text,integer,text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
