-- Pólizas aprobadas del corte sin partidas bancarias. Una confirmación es atómica,
-- con referencias individuales por póliza y un acuse común para el reintento.
CREATE TABLE public.rebuild_journal_batches (
  run_id uuid NOT NULL, request_id uuid NOT NULL,
  actor uuid NOT NULL, payload jsonb NOT NULL, receipt jsonb NOT NULL,
  PRIMARY KEY(run_id,request_id),
  FOREIGN KEY(run_id,request_id) REFERENCES public.rebuild_events(run_id,request_id)
);
ALTER TABLE public.rebuild_journal_batches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rebuild_journal_batches FROM PUBLIC,anon,authenticated,authenticator,service_role;

CREATE FUNCTION public.rebuild_journal_candidates(a uuid,b uuid)
RETURNS TABLE(journal text,period integer,kind text,folio text,value_date date,lines integer,debit numeric,credit numeric)
LANGUAGE sql STABLE SET search_path='' SET timezone='UTC' AS $$
  SELECT j.source_id,j.period,j.original->>'tipo',j.original->>'folio',
    (j.original->>'fecha')::timestamptz::date,count(*)::int,sum(l.debit),sum(l.credit)
  FROM public.rebuild_journals j JOIN public.rebuild_lines l ON l.book_id=a AND l.journal_id=j.source_id
  JOIN public.rebuild_accounts x ON x.book_id=a AND x.id=l.account_id
  LEFT JOIN public.rebuild_accounts d ON d.book_id=b AND d.source_id=x.source_id
  WHERE j.book_id=a AND j.original->>'review_status'='APROBADA'
    AND NOT EXISTS(SELECT FROM public.rebuild_journals old WHERE old.book_id=b AND old.source_id=j.source_id)
  GROUP BY j.book_id,j.source_id
  HAVING count(*)>=2 AND sum(l.debit)=sum(l.credit) AND sum(l.debit)>0
    AND bool_and((l.debit>0 AND l.credit=0) OR (l.credit>0 AND l.debit=0))
    AND bool_and(x.postable AND NOT x.is_bank AND d.id IS NOT NULL AND d.postable AND NOT d.is_bank
      AND x.code=d.code AND x.currency=d.currency AND x.nature=d.nature AND x.sat_group=d.sat_group)
$$;

-- La vía de una sola póliza tampoco permite ingresar borradores sin revisión.
ALTER FUNCTION public.rebuild_propose(uuid,uuid,jsonb) RENAME TO rebuild_propose_core;
CREATE FUNCTION public.rebuild_propose(a uuid,b uuid,data jsonb) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF data->'accounts'='{}'::jsonb AND EXISTS(
    SELECT FROM public.rebuild_journals j WHERE j.book_id=a AND j.source_id=data->>'journal'
      AND j.original->>'review_status' IS DISTINCT FROM 'APROBADA')
    THEN RAISE EXCEPTION 'Falta la aprobación de la póliza original.' USING ERRCODE='22023'; END IF;
  PERFORM public.rebuild_propose_core(a,b,data);
END $$;

CREATE FUNCTION public.exercise_journals(p_company text,p_year int,p_action text,p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
DECLARE
  who uuid:=auth.uid(); mode text; r public.rebuild_runs; a uuid; b uuid;
  id_batch uuid; prior public.rebuild_journal_batches; docs jsonb; items jsonb; blocked boolean;
  document uuid; n int; j text; event_id uuid; command jsonb; output jsonb; first_revision integer;
BEGIN
  SELECT permission INTO mode FROM public.rebuild_access
    WHERE company_id=p_company AND fiscal_year=p_year AND actor=who FOR SHARE;
  IF auth.role() IS DISTINCT FROM 'authenticated' OR mode IS NULL
    OR public.fiscal_dossier_staff(p_company,CASE WHEN mode='review' THEN 'CONTADOR' ELSE 'AUXILIAR' END) IS NOT TRUE
    OR (p_action='confirm' AND mode<>'prepare') THEN RAISE insufficient_privilege; END IF;
  IF p_action IS NULL OR p_action NOT IN ('preview','confirm') OR jsonb_typeof(p_data) IS DISTINCT FROM 'object'
    OR octet_length(p_data::text)>16384 OR jsonb_typeof(p_data->'run') IS DISTINCT FROM 'string'
    OR jsonb_typeof(p_data->'revision') IS DISTINCT FROM 'number'
    OR (p_action='preview' AND p_data-ARRAY['run','revision']<>'{}')
    OR (p_action='confirm' AND (p_data-ARRAY['run','revision','request','journals','evidence']<>'{}'
      OR jsonb_typeof(p_data->'request') IS DISTINCT FROM 'string'
      OR jsonb_typeof(p_data->'journals') IS DISTINCT FROM 'array'
      OR jsonb_typeof(p_data->'evidence') IS DISTINCT FROM 'string'))
    THEN RAISE invalid_parameter_value; END IF;
  IF p_action='confirm' THEN
    id_batch:=(p_data->>'request')::uuid;
    n:=jsonb_array_length(p_data->'journals');
    IF n NOT BETWEEN 1 AND 100 OR n<>(SELECT count(DISTINCT x) FROM jsonb_array_elements(p_data->'journals') x
      WHERE jsonb_typeof(x)='string') THEN RAISE invalid_parameter_value; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('rebuild:'||p_company||':'||p_year,0));
    PERFORM pg_advisory_xact_lock(hashtextextended('fiscal-evidence:'||p_company,0));
  END IF;
  SELECT * INTO r FROM public.rebuild_runs WHERE id=(p_data->>'run')::uuid
    AND company_id=p_company AND fiscal_year=p_year FOR SHARE;
  IF NOT FOUND THEN RAISE serialization_failure; END IF;
  SELECT id INTO STRICT a FROM public.rebuild_books WHERE run_id=r.id AND kind='snapshot';
  SELECT id INTO STRICT b FROM public.rebuild_books WHERE run_id=r.id AND kind='draft';
  IF p_action='confirm' THEN
    PERFORM public.rebuild_bridge_guard(b);
    IF public.fiscal_dossier_staff(p_company,'AUXILIAR') IS NOT TRUE THEN RAISE insufficient_privilege; END IF;
    SELECT * INTO prior FROM public.rebuild_journal_batches WHERE run_id=r.id AND request_id=id_batch;
    IF FOUND THEN
      IF prior.actor<>who OR prior.payload<>p_data THEN RAISE invalid_parameter_value; END IF;
      RETURN prior.receipt;
    END IF;
    IF EXISTS(SELECT FROM public.rebuild_events WHERE run_id=r.id AND request_id=id_batch)
      THEN RAISE invalid_parameter_value; END IF;
  END IF;
  IF to_jsonb(r.revision) IS DISTINCT FROM p_data->'revision' THEN RAISE serialization_failure; END IF;
  docs:=public.rebuild_documents(p_company,p_year);
  blocked:=r.source_digest<>encode(sha256(convert_to(public.rebuild_source(p_company,p_year)::text,'UTF8')),'hex')
    OR public.rebuild_links(r.id,docs) @> '[{"valid":false}]' OR public.rebuild_bridge_changed(b)
    OR EXISTS(SELECT FROM public.rebuild_years WHERE run_id=r.id AND generation>0);
  output:=jsonb_build_object('company',p_company,'year',p_year,'run',r.id,'permission',mode);
  IF p_action='preview' THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.journal,'period',c.period,'kind',c.kind,'folio',c.folio,
      'date',c.value_date,'lines',c.lines,'debit',c.debit::text,'credit',c.credit::text)
      ORDER BY c.period,c.value_date,c.kind,c.folio,c.journal),'[]') INTO items
      FROM public.rebuild_journal_candidates(a,b) c;
    RETURN output||jsonb_build_object('revision',r.revision,'blocked',blocked,'items',items);
  END IF;
  IF blocked THEN RAISE serialization_failure; END IF;
  SELECT (d->>'id')::uuid INTO document FROM jsonb_array_elements(docs) d
    WHERE d->>'digest'=p_data->>'evidence' AND (d->>'month')::int/100=p_year;
  IF NOT FOUND OR n<>(SELECT count(*) FROM public.rebuild_journal_candidates(a,b) c
    JOIN jsonb_array_elements_text(p_data->'journals') f ON f=c.journal)
    THEN RAISE invalid_parameter_value; END IF;

  first_revision:=r.revision+1;
  FOR j IN SELECT value FROM jsonb_array_elements_text(p_data->'journals') LOOP
    event_id:=CASE WHEN r.revision+1=first_revision THEN id_batch ELSE gen_random_uuid() END;
    command:=jsonb_build_object('run',r.id,'revision',r.revision,'request',event_id,'journal',j,
      'accounts','{}'::jsonb,'evidence',p_data->>'evidence');
    PERFORM public.rebuild_propose(a,b,command);
    r.revision:=r.revision+1;
    INSERT INTO public.rebuild_events(run_id,revision,actor,operation,request_id,payload)
      VALUES(r.id,r.revision,who,'propose',event_id,command);
    INSERT INTO public.rebuild_supports(run_id,revision,document_id,digest)
      VALUES(r.id,r.revision,document,p_data->>'evidence');
  END LOOP;
  UPDATE public.rebuild_runs SET revision=r.revision WHERE id=r.id;
  output:=output||jsonb_build_object('revision',r.revision,'firstRevision',first_revision,
    'request',id_batch,'journals',p_data->'journals','evidence',p_data->>'evidence');
  INSERT INTO public.rebuild_journal_batches(run_id,request_id,actor,payload,receipt)
    VALUES(r.id,id_batch,who,p_data,output);
  RETURN output;
END $$;
REVOKE ALL ON FUNCTION public.rebuild_journal_candidates(uuid,uuid),public.rebuild_propose_core(uuid,uuid,jsonb),
  public.rebuild_propose(uuid,uuid,jsonb),public.exercise_journals(text,integer,text,jsonb)
  FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION public.exercise_journals(text,integer,text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
