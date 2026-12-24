-- Sólo dictámenes vigentes que se pueden atribuir a una póliza ya visible en MCP.
CREATE FUNCTION public.erp27_mcp_journal_fiscal(c text,yr int,b uuid,journal text) RETURNS text
LANGUAGE sql STABLE SET search_path='' AS $fn$
  WITH journal_origin AS (
    SELECT p.id,p.cfdi_uuid FROM public.polizas p
    WHERE p.company_id=c AND p.ejercicio=yr AND p.id=journal AND p.review_status='APROBADA'
    AND (b IS NULL OR EXISTS(
      SELECT FROM public.rebuild_books selected
      JOIN public.rebuild_runs r ON r.id=selected.run_id AND r.company_id=c AND r.fiscal_year=yr
      JOIN public.rebuild_books source ON source.run_id=r.id AND source.kind='snapshot'
      JOIN public.rebuild_journals copy ON copy.book_id=selected.id AND copy.source_id=p.id
      JOIN public.rebuild_journals original ON original.book_id=source.id AND original.source_id=p.id
      WHERE selected.id=b AND copy.original=original.original AND original.original->>'id'=p.id
        AND original.original->>'company_id'=c))
  ), reviews AS (
    SELECT latest.decision FROM journal_origin j JOIN public.cfdi_documents d
      ON d.poliza_id=j.id AND d.company_id=c AND d.is_foreign_no_cfdi AND d.direction='RECIBIDO'
    LEFT JOIN LATERAL (
      SELECT v.decision FROM public.erp27_reviews v
      WHERE v.company_id=c AND v.document_id=d.id AND v.document_uuid=d.uuid
      ORDER BY v.id DESC LIMIT 1
    ) latest ON true
  ), references_without_primary_link AS (
    SELECT upper(j.cfdi_uuid) AS uuid FROM journal_origin j WHERE j.cfdi_uuid IS NOT NULL
    UNION
    SELECT upper(l.cfdi_uuid) FROM journal_origin j JOIN public.poliza_cfdis l
      ON l.company_id=c AND l.poliza_id=j.id
    UNION
    SELECT upper(l.cfdi_uuid) FROM journal_origin j JOIN public.poliza_movements l
      ON l.poliza_id=j.id WHERE l.cfdi_uuid IS NOT NULL
  )
  SELECT CASE
    WHEN bool_or(v.decision='Pendiente') THEN 'pending'
    WHEN count(v.decision)=0 OR count(v.decision)<>count(*) OR EXISTS(
      SELECT FROM references_without_primary_link x
      LEFT JOIN public.cfdi_documents d ON d.company_id=c AND upper(d.uuid)=x.uuid
      WHERE NULLIF(x.uuid,'') IS NOT NULL AND (d.id IS NULL OR
        (d.is_foreign_no_cfdi AND d.direction='RECIBIDO' AND d.poliza_id IS DISTINCT FROM journal))
    ) THEN 'unknown'
    WHEN bool_and(v.decision='No aplica') THEN 'not_applicable'
    ELSE 'resolved'
  END FROM reviews v
$fn$;
REVOKE ALL ON FUNCTION public.erp27_mcp_journal_fiscal(text,int,uuid,text)
  FROM PUBLIC,anon,authenticated,authenticator,service_role;

-- El corte de paginación incluye los estados fiscales proyectados, sin datos del expediente.
DO $read$
DECLARE ddl text:=pg_get_functiondef('public.erp27_mcp_bank_read(text,uuid,text,jsonb)'::regprocedure);
  old_start text:=$old$    SELECT coalesce(jsonb_agg(jsonb_build_object('sourceId',r.source_id,'lineId',r.local_id,$old$;
  old_end text:=$old$      'reserved',r.nominal_reserved::text,'journalIds',r.journals)
      ORDER BY r.value_date,r.source_id),'[]')
    INTO line_rows FROM public.erp27_mcp_bank_rows(doc,b,make_date(yr,1,1),make_date(yr,12,31)) r;$old$;
BEGIN
  IF cardinality(string_to_array(ddl,old_start))<>2 OR cardinality(string_to_array(ddl,old_end))<>2
    THEN RAISE EXCEPTION 'Revisa la proyección del libro antes de agregar el estado del dictamen.'; END IF;
  ddl:=replace(ddl,old_start,$new$    WITH reconciliation_rows AS MATERIALIZED (
      SELECT * FROM public.erp27_mcp_bank_rows(doc,b,make_date(yr,1,1),make_date(yr,12,31))
    ), journal_status AS MATERIALIZED (
      SELECT q.id,public.erp27_mcp_journal_fiscal(c,yr,b,q.id) AS status FROM (
        SELECT DISTINCT j.id FROM reconciliation_rows r
        CROSS JOIN LATERAL jsonb_array_elements_text(r.journals) j(id)
      ) q
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object('sourceId',r.source_id,'lineId',r.local_id,$new$);
  EXECUTE replace(ddl,old_end,$new$      'reserved',r.nominal_reserved::text,'journalIds',r.journals,
      'journalFiscal',coalesce((SELECT jsonb_agg(jsonb_build_object('journalId',j.id,'status',s.status) ORDER BY j.id)
        FROM jsonb_array_elements_text(r.journals) j(id) JOIN journal_status s ON s.id=j.id),'[]'))
      ORDER BY r.value_date,r.source_id),'[]')
    INTO line_rows FROM reconciliation_rows r;$new$);
END $read$;
NOTIFY pgrst,'reload schema';
