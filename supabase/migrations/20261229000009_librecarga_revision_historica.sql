-- En BEFORE el orden es alfabético. Un bloqueo fiscal de último momento
-- debe aparecer idéntico en el acuse inmediato y en /changes.
ALTER TRIGGER track_lc_event ON public.lc_proposals RENAME TO zzz_track_lc_event;

-- Las coincidencias por folio son pistas. Nunca se usan para enlazar o
-- completar un UUID. Se conservan los ceros y se compara la serie completa.
CREATE FUNCTION public.lc_history_candidates(
  p_company text,p_rfc text,p_kind text,p_data jsonb
) RETURNS text[] LANGUAGE sql STABLE SET search_path='' AS $$
  WITH args AS (
    SELECT p_kind IN ('purchase','purchase_credit') AS received,
      nullif(regexp_replace(upper(p_data->>'reference'),'[^A-Z0-9]','','g'),'') AS ref,
      nullif(upper(trim(p_data->>'rfc')),'') AS party
  )
  SELECT ARRAY(
    SELECT d.uuid FROM public.cfdi_documents d CROSS JOIN args
      WHERE d.company_id=p_company AND NOT coalesce(d.is_foreign_no_cfdi,false)
        AND d.direction=CASE WHEN received THEN 'RECIBIDO' ELSE 'EMITIDO' END
        AND d.tipo_comprobante=CASE WHEN p_kind LIKE '%credit' THEN 'E' ELSE 'I' END
        AND regexp_replace(upper(coalesce(d.serie,'')||d.folio),'[^A-Z0-9]','','g')=ref
        AND upper(trim(CASE WHEN received THEN d.receptor_rfc ELSE d.emisor_rfc END))=p_rfc
        AND (party IS NULL OR upper(trim(CASE WHEN received THEN d.emisor_rfc ELSE d.receptor_rfc END))=party)
        AND (d.fecha AT TIME ZONE 'UTC')::date=(p_data->>'date')::date
        AND public.lc_amount_matches(p_kind,p_data,d.moneda,d.total)
      ORDER BY d.uuid
  )
$$;
REVOKE ALL ON FUNCTION public.lc_history_candidates(text,text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- Completar el control histórico de compras para ventas y notas emitidas.
-- Verificar también cambios de la Bóveda entre la recepción y la decisión.
CREATE FUNCTION public.lc_history_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  fiscal text:=nullif(upper(trim(NEW.data->>'uuid')),'');
  replaced text:=nullif(upper(trim(NEW.data->>'replacesUuid')),'');
  proof text;
  choices text[];
  problem text;
BEGIN
  IF fiscal IS NULL THEN
    IF NEW.kind NOT IN ('sale','sale_credit') THEN RETURN NEW; END IF;
    choices:=public.lc_history_candidates(NEW.company_id,
      (SELECT upper(trim(rfc)) FROM public.companies WHERE id=NEW.company_id),NEW.kind,NEW.data);
    IF cardinality(choices)>1 THEN
      problem:='Varios CFDI emitidos coinciden. Revisa RFC, serie y folio antes de confirmar el UUID en LibreCarga.';
    ELSIF cardinality(choices)=1 THEN
      problem:='Posible CFDI emitido '||choices[1]||'. Confirma el XML y el UUID en LibreCarga antes de reprocesar.';
    END IF;
  ELSIF NEW.status IN ('linked','approved','pending') THEN
    IF EXISTS (SELECT FROM public.cfdi_documents d WHERE d.company_id=NEW.company_id
               AND upper(d.uuid)=fiscal OFFSET 1) THEN
      problem:='Hay más de un registro del UUID en la Bóveda. Revisa la identidad del comprobante.';
    ELSIF NEW.status='linked' AND NEW.poliza_id IS NOT NULL AND EXISTS (
      SELECT FROM public.cfdi_documents d WHERE d.company_id=NEW.company_id AND upper(d.uuid)=fiscal
        AND (nullif(trim(d.xml_raw),'') IS NULL OR xml_is_well_formed_document(d.xml_raw) IS NOT TRUE)
    ) THEN
      problem:='Falta un XML válido en la Bóveda para confirmar el vínculo histórico.';
    END IF;
  END IF;
  -- Las facturas ya pasan por lc_guard_invoice. REP y notas deben demostrar
  -- la misma relación. Una mención del UUID en la addenda no basta.
  IF NEW.status<>'blocked' AND replaced IS NOT NULL AND NEW.kind IN ('rep','sale_credit','purchase_credit') THEN
    SELECT nullif(trim(d.xml_raw),'') INTO proof FROM public.cfdi_documents d
      WHERE d.company_id=NEW.company_id AND upper(d.uuid)=fiscal FOR SHARE;
    proof:=coalesce(proof,NEW.data->>'xml');
    IF xml_is_well_formed_document(proof) IS NOT TRUE THEN
      problem:='Falta el XML que acredita la sustitución.';
    ELSIF NOT EXISTS (
      SELECT FROM unnest(xpath(
        '/*[local-name()="Comprobante"]/*[local-name()="CfdiRelacionados" and @TipoRelacion="04"]/*[local-name()="CfdiRelacionado"]/@UUID',
        xmlparse(document proof))) AS refs(previous_uuid)
      WHERE upper(refs.previous_uuid::text)=replaced
    ) THEN
      problem:='El CFDI no acredita el UUID sustituido con relación 04.';
    END IF;
  END IF;
  IF problem IS NOT NULL THEN
    IF TG_OP='UPDATE' THEN RAISE EXCEPTION 'LC_ALREADY_POSTED: %',problem; END IF;
    NEW.status:='blocked'; NEW.reason:=concat_ws(' ',NEW.reason,problem);
    NEW.poliza_id:=NULL; NEW.previous_poliza_id:=NULL;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.lc_history_guard() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER zz_lc_history_guard BEFORE INSERT OR UPDATE OF status ON public.lc_proposals
  FOR EACH ROW WHEN (NEW.kind IN ('sale','sale_credit','purchase','purchase_credit','rep')
    AND NEW.data->>'state'='active' AND NEW.data->>'opening' IS DISTINCT FROM 'true'
    AND NEW.status IN ('pending','linked','blocked','approved'))
  EXECUTE FUNCTION public.lc_history_guard();

-- El informe lee la última versión por fuente antes de aplicar fechas.
-- Los CFDI solo de Bóveda se incluyen una vez, incluso si su folio se sugiere
-- como candidato en un evento sin UUID. Ninguna asociación es persistida.
CREATE FUNCTION public.lc_history_report(
  p_company text,p_year integer,p_month integer DEFAULT 0,p_filter text DEFAULT 'all',
  p_page integer DEFAULT 0,p_search text DEFAULT ''
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
  company_rfc text;
  start_day date;
  end_day date;
  output jsonb;
BEGIN
  IF public.lc_customer_actor() IS NOT TRUE OR public.has_company_role(p_company,'CONTADOR') IS NOT TRUE
    THEN RAISE EXCEPTION 'LC_FORBIDDEN'; END IF;
  SELECT upper(trim(rfc)) INTO company_rfc FROM public.companies WHERE id=p_company AND librecarga_enabled;
  IF company_rfc IS NULL THEN RAISE EXCEPTION 'LC_FORBIDDEN'; END IF;
  IF p_year IS NULL OR p_year NOT BETWEEN 1900 AND 9998 OR p_month IS NULL OR p_month NOT BETWEEN 0 AND 12
    OR p_page IS NULL OR p_page NOT BETWEEN 0 AND 1000000 OR p_search IS NULL OR length(p_search)>128
    OR p_filter IS NULL OR p_filter NOT IN ('all','linked','candidate','ambiguous','mismatch','pending',
      'missing','vault_only','cancelled','cancellation_conflict','foreign_pdf','review')
    THEN RAISE EXCEPTION 'LC_INVALID_REQUEST'; END IF;
  start_day:=make_date(p_year,greatest(1,p_month),1);
  end_day:=start_day+CASE WHEN p_month=0 THEN interval '1 year' ELSE interval '1 month' END;
  WITH latest AS (
    SELECT DISTINCT ON (p.kind,p.source) p.id,p.kind,p.source,p.version,p.data,p.status,p.reason,p.poliza_id
    FROM public.lc_proposals p
    WHERE p.company_id=p_company AND p.kind IN ('sale','purchase','sale_credit','purchase_credit','rep')
    ORDER BY p.kind,p.source,p.version DESC
  ), events AS (
    SELECT e.*,nullif(upper(trim(e.data->>'uuid')),'') AS fiscal,
      count(*) FILTER (WHERE e.data->>'state'='active') OVER by_uuid AS active_uses,
      count(*) FILTER (WHERE e.data->>'state'='cancelled') OVER by_uuid AS cancelled_uses
    FROM latest e WHERE e.status<>'superseded'
    WINDOW by_uuid AS (PARTITION BY nullif(upper(trim(e.data->>'uuid')),''))
  ), vault AS (
    SELECT d AS doc,upper(d.uuid) AS fiscal,count(*) OVER (PARTITION BY upper(d.uuid)) AS copies
    FROM public.cfdi_documents d WHERE d.company_id=p_company AND NOT coalesce(d.is_foreign_no_cfdi,false)
      AND d.tipo_comprobante IN ('I','E','P','T')
  ), pairs AS (
    SELECT e.*,v.doc,v.copies,coalesce((e.data->>'date')::date,((v.doc).fecha AT TIME ZONE 'UTC')::date) AS day,
      coalesce(e.fiscal,v.fiscal) AS uuid_key,
      coalesce((v.doc).poliza_id,e.poliza_id) AS journal,
      coalesce(e.data->>'reference',concat((v.doc).serie,(v.doc).folio)) AS reference
    FROM events e FULL JOIN vault v ON e.fiscal=v.fiscal
  ), period_rows AS MATERIALIZED (
    SELECT p.*,CASE WHEN p.fiscal IS NULL AND p.kind IN ('sale','purchase','sale_credit','purchase_credit')
        AND p.data->>'state'='active'
      THEN public.lc_history_candidates(p_company,company_rfc,p.kind,p.data)
      ELSE ARRAY[]::text[] END AS candidates
    FROM pairs p WHERE p.day>=start_day AND p.day<end_day
  ), classified AS MATERIALIZED (
    SELECT p.id,p.kind,p.version,p.day,p.reference,p.uuid_key,p.status,p.reason,p.candidates,
      CASE WHEN p.fiscal IS NOT NULL THEN p.active_uses ELSE 0 END AS active_uses,
      CASE WHEN p.fiscal IS NOT NULL THEN p.cancelled_uses ELSE 0 END AS cancelled_uses,
      (p.doc).id AS doc_id,(p.doc).status_sat AS sat,j.folio AS journal_folio,j.tipo AS journal_type,
      w.checked_at,w.verified,
      CASE WHEN p.data->>'state'='cancelled' THEN
        coalesce(p.data->'fiscalCancellationConfirmed'='true'::jsonb AND
          (p.data->>'cancelledOn')::date>=(p.data->>'date')::date,false)
      END AS confirmed,
      CASE WHEN nullif(trim((p.doc).xml_raw),'') IS NULL THEN
          CASE WHEN nullif(trim(p.data->>'xml'),'') IS NULL THEN 'none' ELSE 'origin' END
        WHEN nullif(trim(p.data->>'xml'),'') IS NULL THEN 'vault'
        WHEN trim((p.doc).xml_raw)=trim(p.data->>'xml') THEN 'same' ELSE 'different' END AS xml,
      CASE
        WHEN p.copies>1 THEN 'ambiguous'
        WHEN p.id IS NULL THEN 'vault_only'
        WHEN p.data->>'state'='cancelled' THEN
          CASE WHEN (p.doc).status_sat='CANCELADO' AND (p.doc).poliza_id IS NULL
            AND p.status IN ('linked','approved') THEN 'cancelled' ELSE 'cancellation_conflict' END
        WHEN (p.doc).status_sat='CANCELADO' THEN 'cancellation_conflict'
        WHEN p.data->>'state'='pending' THEN 'pending'
        WHEN cardinality(p.candidates)>1 THEN 'ambiguous'
        WHEN cardinality(p.candidates)=1 THEN 'candidate'
        WHEN p.fiscal IS NULL AND p.data->>'foreign'='true' AND p.kind IN ('purchase','purchase_credit')
          AND p.data->>'support' ~ '^sha256:[a-f0-9]{64}$' AND p.status NOT IN ('blocked','rejected') THEN 'foreign_pdf'
        WHEN p.fiscal IS NULL THEN 'review'
        WHEN (p.doc).id IS NULL THEN 'missing'
        WHEN (p.doc).status_sat IS DISTINCT FROM 'VIGENTE'
          OR NOT public.lc_fiscal_matches(p.kind,p.source,p.data,company_rfc,p.doc)
          OR ((p.doc).poliza_id IS NOT NULL AND p.poliza_id IS NOT NULL AND (p.doc).poliza_id<>p.poliza_id)
          OR (p.journal IS NOT NULL AND NOT public.lc_posted(p_company,p.journal,p.fiscal)) THEN 'mismatch'
        WHEN p.status IN ('blocked','rejected') OR nullif(trim((p.doc).xml_raw),'') IS NULL THEN 'review'
        WHEN p.status IN ('approved','linked') AND p.poliza_id IS NOT NULL THEN 'linked'
        WHEN p.status='linked' AND p.kind='rep' AND p.poliza_id IS NULL THEN 'review'
        WHEN p.journal IS NOT NULL THEN 'review'
        ELSE 'pending'
      END AS category
    FROM period_rows p
    LEFT JOIN public.polizas j ON j.company_id=p_company AND j.id=p.journal
    LEFT JOIN public.sat_watch w ON w.company_id=p_company AND w.doc=(p.doc).id AND w.uuid=p.uuid_key
    WHERE trim(p_search)='' OR position(upper(trim(p_search)) IN upper(concat_ws(' ',p.reference,p.uuid_key,
      array_to_string(p.candidates,' '),j.folio::text)))>0
  ), filtered AS (
    SELECT * FROM classified WHERE p_filter='all' OR category=p_filter
  ), page AS (
    SELECT * FROM filtered ORDER BY day,id,doc_id LIMIT 25 OFFSET p_page*25
  )
  SELECT jsonb_build_object(
    'total',(SELECT count(*) FROM filtered),
    'uniqueUuids',(SELECT count(DISTINCT uuid_key) FROM filtered),
    'counts',coalesce((SELECT jsonb_object_agg(category,n) FROM
      (SELECT category,count(*) n FROM classified GROUP BY category) t),'{}'::jsonb),
    'rows',coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id',id,'kind',kind,'version',version,'date',day,'reference',reference,'uuid',uuid_key,
      'status',status,'reason',reason,'category',category,'candidates',candidates[1:3],
      'activeUses',active_uses,'cancelledUses',cancelled_uses,
      'candidateCount',cardinality(candidates),'sat',sat,'verified',verified,'checkedAt',checked_at,
      'confirmed',confirmed,'xml',xml,'journalFolio',journal_folio,'journalType',journal_type
    ) ORDER BY day,id,doc_id) FROM page),'[]'::jsonb)
  ) INTO output;
  RETURN output;
END $$;
REVOKE ALL ON FUNCTION public.lc_history_report(text,integer,integer,text,integer,text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.lc_history_report(text,integer,integer,text,integer,text) TO authenticated;
NOTIFY pgrst,'reload schema';
