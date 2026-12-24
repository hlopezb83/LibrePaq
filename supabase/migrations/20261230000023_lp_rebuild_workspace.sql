-- Relación inmutable con el original autorizado en el momento de confirmar.
-- Una huella histórica por sí sola nunca se convierte en un vínculo retroactivo.
ALTER TABLE public.rebuild_events DROP CONSTRAINT rebuild_events_operation_check;
ALTER TABLE public.rebuild_events ADD CONSTRAINT rebuild_events_operation_check
  CHECK(operation IN ('start','bank','propose','opening','reviewOpening','record','allocate','reviewGroup',
    'clearTransit','reviewTransit','importBridge'));

CREATE TABLE public.rebuild_supports (
  run_id uuid NOT NULL,
  revision integer NOT NULL,
  document_id uuid NOT NULL REFERENCES public.fiscal_evidence(id),
  digest text NOT NULL CHECK (digest ~ '^sha256:[0-9a-f]{64}$'),
  PRIMARY KEY(run_id,revision,digest),
  FOREIGN KEY(run_id,revision) REFERENCES public.rebuild_events(run_id,revision)
);
ALTER TABLE public.rebuild_supports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rebuild_supports FROM PUBLIC,anon,authenticated,authenticator,service_role;

-- La autorización se comprueba en rebuild_exercise. Nunca se entregan los bytes,
-- referencias bancarias, importes de impuestos ni los documentos de otros ejercicios.
CREATE FUNCTION public.rebuild_documents(co text,yr integer) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id',d.id,'month',d.month,'name',d.payload->>'name','kind',d.payload->>'kind',
    'digest','sha256:'||d.digest,
    'label',concat(d.month/100,'-',lpad((d.month%100)::text,2,'0'),' · ',
      CASE d.payload->>'kind' WHEN 'receipt' THEN 'Recibo' ELSE 'Soporte' END,
      ' · ',d.payload->>'folio',' · ',d.payload->>'name',' · ',left(d.digest,8))
    ) ORDER BY d.month DESC,d.seq DESC),'[]')
  FROM public.fiscal_evidence d JOIN public.companies c ON c.id=d.company_id
  WHERE d.company_id=co AND d.target IS NULL
    AND (d.month BETWEEN yr*100+1 AND yr*100+12 OR d.month=(yr-1)*100+12)
    AND d.payload->>'kind' IN ('support','receipt') AND d.payload->>'rfc'=upper(trim(c.rfc))
    AND d.payload->>'id'=d.id::text AND d.payload->>'hash'=d.digest
    AND encode(sha256(d.pdf),'hex')=d.digest
    AND NOT EXISTS(SELECT FROM public.fiscal_evidence n WHERE n.company_id=co AND n.target IS NULL
      AND n.payload->>'replaces'=d.id::text)
$$;

-- El respaldo de cada partida en tránsito se valida aunque sea distinto del de la apertura.
CREATE FUNCTION public.rebuild_refs(op text,data jsonb) RETURNS SETOF text
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT data->>'evidence'
  UNION
  SELECT item->>'evidence' FROM jsonb_array_elements(
    CASE WHEN op='opening' AND jsonb_typeof(data->'transit')='array' THEN data->'transit' ELSE '[]' END) item
$$;

CREATE FUNCTION public.rebuild_links(batch uuid,docs jsonb) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
  WITH authorized AS MATERIALIZED (SELECT d->>'id' AS id,d->>'digest' AS digest FROM jsonb_array_elements(docs) d)
  SELECT coalesce(jsonb_agg(jsonb_build_object('revision',e.revision,'operation',e.operation,
    'request',e.request_id,'documentId',s.document_id,'valid',d.id IS NOT NULL)
    ORDER BY e.revision DESC,r.digest),'[]')
  FROM public.rebuild_events e CROSS JOIN LATERAL public.rebuild_refs(e.operation,e.payload) r(digest)
  LEFT JOIN public.rebuild_supports s ON s.run_id=e.run_id AND s.revision=e.revision AND s.digest=r.digest
  LEFT JOIN authorized d ON d.id=s.document_id::text AND d.digest=s.digest
  WHERE e.run_id=batch AND e.operation NOT IN ('start','importBridge')
$$;

REVOKE ALL ON FUNCTION public.rebuild_documents(text,integer),public.rebuild_refs(text,jsonb),
  public.rebuild_links(uuid,jsonb) FROM PUBLIC,anon,authenticated,authenticator,service_role;

CREATE OR REPLACE FUNCTION public.rebuild_exercise(p_company text,p_year integer,p_action text,p_data jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
DECLARE
  actor_id uuid:=auth.uid(); access_mode text; batch public.rebuild_runs; src jsonb; digest text;
  a uuid; b uuid; req uuid; prior public.rebuild_events; changed boolean; repeat_request boolean:=false;
  docs jsonb; links jsonb; blocked boolean; response jsonb:='{}';
BEGIN
  SELECT permission INTO access_mode FROM public.rebuild_access
    WHERE company_id=p_company AND fiscal_year=p_year AND actor=actor_id FOR SHARE;
  IF auth.role() IS DISTINCT FROM 'authenticated' OR access_mode IS NULL
     OR public.fiscal_dossier_staff(p_company,CASE WHEN access_mode='review' THEN 'CONTADOR' ELSE 'AUXILIAR' END) IS NOT TRUE
     OR (p_action IN ('start','propose','opening','record','allocate','clearTransit','importBridge') AND access_mode<>'prepare')
     OR (p_action IN ('bank','reviewOpening','reviewGroup','reviewTransit') AND access_mode<>'review')
  THEN RAISE EXCEPTION 'Sin autorización vigente para este ejercicio.' USING ERRCODE='42501'; END IF;
  IF p_action IS NULL OR p_action NOT IN ('start','read','access','workspace','importBridge','bank','propose','opening','reviewOpening','record','allocate','reviewGroup',
       'clearTransit','reviewTransit')
     OR jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR octet_length(p_data::text)>16384
     OR (p_action='start' AND p_data-'request'<>'{}') OR (p_action IN ('read','workspace','access') AND p_data<>'{}')
  THEN RAISE EXCEPTION 'Solicitud de reconstrucción inválida.'; END IF;
  -- Con el panel cerrado no leer pólizas, movimientos, documentos ni estados bancarios.
  IF p_action='access' THEN
    RETURN jsonb_build_object('company',p_company,'year',p_year,'permission',access_mode);
  END IF;
  IF p_action NOT IN ('read','workspace') THEN
    req:=(p_data->>'request')::uuid;
    IF req IS NULL THEN RAISE EXCEPTION 'Se requiere identificador de solicitud.'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('rebuild:'||p_company||':'||p_year,0));
    PERFORM pg_advisory_xact_lock(hashtextextended('fiscal-evidence:'||p_company,0));
    IF public.fiscal_dossier_staff(p_company,CASE WHEN access_mode='review' THEN 'CONTADOR' ELSE 'AUXILIAR' END) IS NOT TRUE
      THEN RAISE EXCEPTION 'Acreditación vencida.' USING ERRCODE='42501'; END IF;
  END IF;
  SELECT * INTO batch FROM public.rebuild_runs WHERE company_id=p_company AND fiscal_year=p_year FOR SHARE;
  docs:=public.rebuild_documents(p_company,p_year);
  response:=jsonb_build_object('company',p_company,'year',p_year,'permission',access_mode,
    'documents',docs,'links','[]'::jsonb,'blocked',false,'banks',
      CASE WHEN access_mode='review' THEN public.bank_registry_sources(p_company) ELSE '[]'::jsonb END,
    'statements','[]'::jsonb);
  IF batch.id IS NULL AND p_action='workspace' THEN RETURN jsonb_build_object('workspace',response); END IF;
  IF batch.id IS NULL AND p_action<>'start' THEN RAISE EXCEPTION 'No se ha preparado un corte.'; END IF;
  SELECT id INTO b FROM public.rebuild_books WHERE run_id=batch.id AND kind='draft';
  IF req IS NOT NULL AND b IS NOT NULL THEN PERFORM public.rebuild_bridge_guard(b); END IF;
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
  links:=public.rebuild_links(batch.id,docs);
  blocked:=links @> '[{"valid":false}]' OR public.rebuild_bridge_changed(b);
  changed:=digest<>batch.source_digest OR blocked;
  IF p_action NOT IN ('start','read','workspace') AND NOT repeat_request THEN
    IF changed OR (p_data->>'run')::uuid IS DISTINCT FROM batch.id
      OR p_data->'revision' IS DISTINCT FROM to_jsonb(batch.revision)
    THEN RAISE EXCEPTION 'Cambió el corte o la revisión. Actualiza el comparativo.' USING ERRCODE='40001'; END IF;
    IF coalesce(p_data->>'evidence','') !~ '^sha256:[0-9a-f]{64}$'
      THEN RAISE EXCEPTION 'Se requiere una referencia de evidencia.'; END IF;
    IF p_action<>'importBridge' AND EXISTS (
      SELECT FROM public.rebuild_refs(p_action,p_data) r(digest)
      WHERE NOT EXISTS(SELECT FROM jsonb_array_elements(docs) d WHERE d->>'digest'=r.digest
        AND ((d->>'month')::int/100=p_year OR p_action IN ('bank','opening','reviewOpening','clearTransit','reviewTransit')))
    ) THEN RAISE EXCEPTION 'Selecciona un soporte vigente del expediente para el ejercicio y la operación.'; END IF;
    CASE p_action
      WHEN 'importBridge' THEN PERFORM public.rebuild_bridge_import(b,p_data);
      WHEN 'bank' THEN PERFORM public.rebuild_bank(p_company,p_year,b,p_data);
      WHEN 'opening','reviewOpening' THEN
        PERFORM public.rebuild_opening(b,p_year,p_data,actor_id,p_action='reviewOpening');
      WHEN 'record' THEN
        PERFORM public.rebuild_bridge_manual(b,p_data);
        PERFORM public.rebuild_record_line(b,p_year,p_data);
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
    IF p_action NOT IN ('start','importBridge') THEN
      INSERT INTO public.rebuild_supports(run_id,revision,document_id,digest)
        SELECT batch.id,batch.revision,(d->>'id')::uuid,r.digest
        FROM public.rebuild_refs(p_action,p_data) r(digest)
        JOIN jsonb_array_elements(docs) d ON d->>'digest'=r.digest;
      links:=public.rebuild_links(batch.id,docs);
    END IF;
  END IF;
  IF p_action='read' THEN
    response:='{}';
  ELSE
    response:=jsonb_build_object('workspace',response||jsonb_build_object(
      'links',links,'blocked',blocked,'statements',public.rebuild_bridge_summary(b)));
  END IF;
  RETURN response||jsonb_build_object('company',p_company,'year',p_year,'run',batch.id,'revision',batch.revision,
    'permission',access_mode,'capturedAt',batch.captured_at,'sourceDigest',batch.source_digest,
    'sourceChanged',changed,'simulation',true,'request',req,
    'receiptRevision',CASE WHEN repeat_request THEN prior.revision WHEN req IS NOT NULL THEN batch.revision END,
    'books',public.rebuild_summary(batch.id),'cash',public.rebuild_cash_summary(a,b));
END $$;
