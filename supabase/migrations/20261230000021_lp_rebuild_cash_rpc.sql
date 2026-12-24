-- Un solo punto de autorización y serialización para el corte, los bancos y los cruces.
ALTER TABLE public.rebuild_events DROP CONSTRAINT rebuild_events_operation_check;
ALTER TABLE public.rebuild_events ADD CONSTRAINT rebuild_events_operation_check
  CHECK(operation IN ('start','bank','propose','opening','reviewOpening','record','allocate','reviewGroup',
    'clearTransit','reviewTransit'));

CREATE FUNCTION public.rebuild_cash_summary(a uuid,b uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
  WITH items AS (
    SELECT p.*,g.status FROM public.rebuild_parts p JOIN public.rebuild_groups g USING(book_id,proposal)
    WHERE p.source_book=a AND p.book_id=b
  ), uses AS (
    SELECT line_id,status,nominal FROM items
    UNION ALL
    SELECT c.line_id,c.status,abs(l.amount) FROM public.rebuild_clearances c
      JOIN public.rebuild_cash_lines l ON l.book_id=b AND l.id=c.line_id WHERE c.book_id=b
  ), sums_line AS (
    SELECT line_id,coalesce(sum(nominal) FILTER(WHERE status='pending'),0) reserved,
      coalesce(sum(nominal) FILTER(WHERE status='approved'),0) applied
    FROM uses GROUP BY line_id
  ), sums_movement AS (
    SELECT movement,coalesce(sum(mxn) FILTER(WHERE status='pending'),0) reserved,
      coalesce(sum(mxn) FILTER(WHERE status='approved'),0) applied
    FROM items GROUP BY movement
  ), by_group AS (
    SELECT proposal,jsonb_agg(jsonb_build_object('line',line_id,'movement',movement,'nominal',nominal::text,
      'rate',rate::text,'mxn',mxn::text) ORDER BY line_id,movement) parts
    FROM items GROUP BY proposal
  )
  SELECT jsonb_build_object(
    'openings',public.rebuild_opening_summary(b),
    'clearances',public.rebuild_transit_summary(b),
    'lines',coalesce((
      SELECT jsonb_agg(jsonb_build_object('id',l.id,'accountId',l.account_id,'sourceKey',l.source_key,
        'date',to_char(l.value_date,'YYYY-MM-DD'),'currency',acc.currency,'amount',l.amount::text,
        'reserved',coalesce(s.reserved,0)::text,'applied',coalesce(s.applied,0)::text,
        'remaining',(abs(l.amount)-coalesce(s.reserved,0)-coalesce(s.applied,0))::text)
        ORDER BY l.value_date,acc.code,l.source_key)
      FROM public.rebuild_cash_lines l JOIN public.rebuild_accounts acc ON acc.book_id=b AND acc.id=l.account_id
      LEFT JOIN sums_line s ON s.line_id=l.id WHERE l.book_id=b
    ),'[]'),
    'groups',coalesce((
      SELECT jsonb_agg(jsonb_build_object('proposal',g.proposal,'status',g.status,
        'reason',g.reason,'reviewReason',g.review_reason,'parts',p.parts) ORDER BY e.revision)
      FROM public.rebuild_groups g JOIN by_group p ON p.proposal=g.proposal
        JOIN public.rebuild_books k ON k.id=g.book_id
        JOIN public.rebuild_events e ON e.run_id=k.run_id AND e.request_id=g.proposal
      WHERE g.book_id=b
    ),'[]'),
    'movements',coalesce((
      SELECT jsonb_agg(jsonb_build_object('id',m.source_id,'journal',m.journal_id,
        'direction',CASE WHEN m.debit>0 THEN 'in' ELSE 'out' END,'period',src.period,
        'amount',(m.debit+m.credit)::text,'reserved',coalesce(s.reserved,0)::text,
        'applied',coalesce(s.applied,0)::text,
        'remaining',(m.debit+m.credit-coalesce(s.reserved,0)-coalesce(s.applied,0))::text,'posted',j.source_id IS NOT NULL)
        ORDER BY m.journal_id,m.source_id)
      FROM public.rebuild_lines m JOIN public.rebuild_accounts origin ON origin.book_id=a AND origin.id=m.account_id
      JOIN public.rebuild_journals src ON src.book_id=m.book_id AND src.source_id=m.journal_id
      LEFT JOIN sums_movement s ON s.movement=m.source_id
      LEFT JOIN public.rebuild_journals j ON j.book_id=b AND j.source_id=m.journal_id
      WHERE m.book_id=a AND origin.is_bank AND origin.postable
    ),'[]')
  )
$$;
REVOKE ALL ON FUNCTION public.rebuild_cash_summary(uuid,uuid)
  FROM PUBLIC,anon,authenticated,authenticator,service_role;

CREATE OR REPLACE FUNCTION public.rebuild_exercise(p_company text,p_year integer,p_action text,p_data jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
DECLARE
  actor_id uuid:=auth.uid(); access_mode text; batch public.rebuild_runs; src jsonb; digest text;
  a uuid; b uuid; req uuid; prior public.rebuild_events; changed boolean; repeat_request boolean:=false;
BEGIN
  SELECT permission INTO access_mode FROM public.rebuild_access
    WHERE company_id=p_company AND fiscal_year=p_year AND actor=actor_id FOR SHARE;
  IF auth.role() IS DISTINCT FROM 'authenticated' OR access_mode IS NULL
     OR public.fiscal_dossier_staff(p_company,CASE WHEN access_mode='review' THEN 'CONTADOR' ELSE 'AUXILIAR' END) IS NOT TRUE
     OR (p_action IN ('start','propose','opening','record','allocate','clearTransit') AND access_mode<>'prepare')
     OR (p_action IN ('bank','reviewOpening','reviewGroup','reviewTransit') AND access_mode<>'review')
  THEN RAISE EXCEPTION 'Sin autorización vigente para este ejercicio.' USING ERRCODE='42501'; END IF;
  IF p_action IS NULL OR p_action NOT IN ('start','read','bank','propose','opening','reviewOpening','record','allocate','reviewGroup',
       'clearTransit','reviewTransit')
     OR jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR octet_length(p_data::text)>16384
     OR (p_action='start' AND p_data-'request'<>'{}') OR (p_action='read' AND p_data<>'{}')
  THEN RAISE EXCEPTION 'Solicitud de reconstrucción inválida.'; END IF;
  IF p_action<>'read' THEN
    req:=(p_data->>'request')::uuid;
    IF req IS NULL THEN RAISE EXCEPTION 'Se requiere identificador de solicitud.'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('rebuild:'||p_company||':'||p_year,0));
  END IF;
  SELECT * INTO batch FROM public.rebuild_runs WHERE company_id=p_company AND fiscal_year=p_year FOR SHARE;
  IF batch.id IS NULL AND p_action<>'start' THEN RAISE EXCEPTION 'No se ha preparado un corte.'; END IF;
  src:=public.rebuild_source(p_company,p_year);
  digest:=encode(sha256(convert_to(src::text,'UTF8')),'hex');
  IF batch.id IS NOT NULL AND req IS NOT NULL THEN
    SELECT * INTO prior FROM public.rebuild_events WHERE run_id=batch.id AND request_id=req;
    repeat_request:=FOUND;
    IF repeat_request AND (prior.actor<>actor_id OR prior.payload<>p_data OR prior.operation<>p_action)
      THEN RAISE EXCEPTION 'El identificador ya corresponde a otra solicitud.'; END IF;
  END IF;
  IF p_action='start' AND NOT repeat_request THEN
    IF batch.id IS NOT NULL THEN RAISE EXCEPTION 'Ya hay una reconstrucción para este ejercicio.'; END IF;
    INSERT INTO public.rebuild_runs(company_id,fiscal_year,captured_by,source_digest,source_catalog)
      VALUES(p_company,p_year,actor_id,digest,src-ARRAY['journals','lines']) RETURNING * INTO batch;
    PERFORM public.rebuild_capture(batch.id,src);
  END IF;
  SELECT id INTO a FROM public.rebuild_books WHERE run_id=batch.id AND kind='snapshot';
  SELECT id INTO b FROM public.rebuild_books WHERE run_id=batch.id AND kind='draft';
  changed:=digest<>batch.source_digest;
  IF p_action NOT IN ('start','read') AND NOT repeat_request THEN
    IF changed OR (p_data->>'run')::uuid IS DISTINCT FROM batch.id
      OR p_data->'revision' IS DISTINCT FROM to_jsonb(batch.revision)
    THEN RAISE EXCEPTION 'Cambió el corte o la revisión. Actualiza el comparativo.' USING ERRCODE='40001'; END IF;
    IF coalesce(p_data->>'evidence','') !~ '^sha256:[0-9a-f]{64}$'
      THEN RAISE EXCEPTION 'Se requiere una referencia de evidencia.'; END IF;
    CASE p_action
      WHEN 'bank' THEN PERFORM public.rebuild_bank(p_company,p_year,b,p_data);
      WHEN 'opening','reviewOpening' THEN
        PERFORM public.rebuild_opening(b,p_year,p_data,actor_id,p_action='reviewOpening');
      WHEN 'record' THEN PERFORM public.rebuild_record_line(b,p_year,p_data);
      WHEN 'allocate' THEN PERFORM public.rebuild_allocate(a,b,p_data,actor_id);
      WHEN 'reviewGroup' THEN PERFORM public.rebuild_review_group(a,b,p_data,actor_id);
      WHEN 'clearTransit','reviewTransit' THEN
        PERFORM public.rebuild_clear_transit(b,p_data,actor_id,p_action='reviewTransit');
      WHEN 'propose' THEN
        -- La vía de propuesta individual tampoco puede saltarse una reserva de grupo.
        IF EXISTS(SELECT FROM public.rebuild_parts p JOIN public.rebuild_groups g USING(book_id,proposal)
            JOIN public.rebuild_lines m ON m.book_id=a AND m.source_id=p.movement
            WHERE p.book_id=b AND m.journal_id=p_data->>'journal' AND g.status<>'rejected')
          THEN RAISE EXCEPTION 'La póliza ya tiene aplicaciones reservadas o aprobadas.' USING ERRCODE='22023'; END IF;
        PERFORM public.rebuild_propose(a,b,p_data);
    END CASE;
    UPDATE public.rebuild_runs SET revision=revision+1 WHERE id=batch.id RETURNING * INTO batch;
  END IF;
  IF req IS NOT NULL AND NOT repeat_request THEN
    INSERT INTO public.rebuild_events(run_id,revision,actor,operation,request_id,payload)
      VALUES(batch.id,batch.revision,actor_id,p_action,req,p_data);
  END IF;
  RETURN jsonb_build_object('company',p_company,'year',p_year,'run',batch.id,'revision',batch.revision,
    'permission',access_mode,'capturedAt',batch.captured_at,'sourceDigest',batch.source_digest,
    'sourceChanged',changed,'simulation',true,'request',req,
    'receiptRevision',CASE WHEN repeat_request THEN prior.revision WHEN req IS NOT NULL THEN batch.revision END,
    'books',public.rebuild_summary(batch.id),'cash',public.rebuild_cash_summary(a,b));
END $$;
