-- P1-05. Una ficha por compra o nota de crédito extranjera y una evidencia por versión.
CREATE OR REPLACE FUNCTION public.lc_document(p_event public.lc_proposals,p_cfdi jsonb,p_rep text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  party public.third_parties;
  existing public.cfdi_documents;
  previous_file uuid;
  previous_journal text;
  doc_id text;
  ref text := upper(trim(p_event.data->>'reference'));
BEGIN
  IF p_event.data->>'foreign' IS DISTINCT FROM 'true' THEN
    RETURN public.lc_document_base(p_event,p_cfdi,p_rep);
  END IF;
  SELECT * INTO party FROM public.third_parties WHERE company_id=p_event.company_id AND id=p_cfdi->>'third_party_id'
    AND rol<>'CLIENTE' AND nullif(trim(id_fiscal),'') IS NOT NULL AND nullif(trim(pais),'') IS NOT NULL FOR SHARE;
  IF NOT FOUND OR p_event.kind NOT IN ('purchase','purchase_credit')
    OR nullif(trim(p_event.data->>'thirdParty'),'') IS NULL OR nullif(ref,'') IS NULL
    OR p_cfdi->>'emisor_nombre' IS DISTINCT FROM trim(party.nombre)
    OR p_cfdi->>'folio' IS DISTINCT FROM trim(p_event.data->>'reference')
    OR p_cfdi->>'is_foreign_no_cfdi' IS DISTINCT FROM 'true' OR coalesce(p_cfdi->>'xml_raw','')<>''
    OR coalesce(p_cfdi->>'uuid','') !~ '^EXT-LC-[0-9A-F]{64}$'
    THEN RAISE EXCEPTION 'LC_FOREIGN_SUPPLIER'; END IF;
  IF EXISTS (
    SELECT FROM public.lc_pdf_files f JOIN public.lc_proposals p ON p.id=f.event_id
    WHERE f.company_id=p_event.company_id AND f.kind=p_event.kind AND f.folio=ref
      AND f.tax_id=upper(trim(party.id_fiscal)) AND f.country=upper(trim(party.pais))
      AND p.source<>p_event.source AND p.poliza_id IS NOT NULL AND NOT EXISTS (
        SELECT FROM public.polizas z WHERE z.company_id=p.company_id AND z.reversed_poliza_id=p.poliza_id)
  ) OR EXISTS (
    SELECT FROM public.cfdi_documents d WHERE d.company_id=p_event.company_id
      AND d.is_foreign_no_cfdi AND d.direction='RECIBIDO' AND upper(trim(d.folio))=ref
      AND d.tipo_comprobante=CASE WHEN p_event.kind='purchase_credit' THEN 'E' ELSE 'I' END
      AND upper(trim(d.emisor_nombre))=upper(trim(party.nombre))
      AND NOT EXISTS (SELECT FROM public.lc_pdf_files f WHERE f.document_id=d.id)
  ) THEN RAISE EXCEPTION 'LC_ALREADY_POSTED'; END IF;
  -- La referencia EXT-LC es interna. Coincide con JSON.stringify([empresa,clase,origen,versión]).
  IF p_cfdi->>'uuid' IS DISTINCT FROM 'EXT-LC-'||upper(encode(sha256(convert_to(
    '['||to_json(p_event.company_id)::text||','||to_json(p_event.kind)::text||','||
    to_json(p_event.source)::text||','||p_event.version::text||']','UTF8')),'hex'))
    OR p_cfdi->>'fecha' IS DISTINCT FROM p_event.data->>'date'
    OR p_cfdi->>'emisor_rfc' IS DISTINCT FROM 'XEXX010101000'
    THEN RAISE EXCEPTION 'LC_DOCUMENT_MISMATCH'; END IF;
  -- La clave recibida acredita la versión del evento. La ficha de la Bóveda
  -- conserva el id y la referencia de la primera aprobación del mismo origen.
  -- lc_review ya tiene el bloqueo de lc_links y contabilizó la reversión.
  BEGIN
    SELECT f.event_id,p.poliza_id INTO STRICT previous_file,previous_journal
      FROM public.lc_pdf_files f JOIN public.lc_proposals p ON p.id=f.event_id AND p.company_id=f.company_id
      WHERE f.company_id=p_event.company_id AND f.kind=p_event.kind AND p.kind=p_event.kind
        AND p.source=p_event.source AND p.status='approved' AND f.document_id IS NOT NULL
      FOR UPDATE OF f;
  EXCEPTION WHEN no_data_found THEN NULL;
    WHEN too_many_rows THEN RAISE EXCEPTION 'LC_DOCUMENT_MISMATCH';
  END;

  IF previous_file IS NOT NULL THEN
    SELECT d.* INTO existing FROM public.cfdi_documents d JOIN public.lc_pdf_files f
        ON f.company_id=d.company_id AND f.document_id=d.id
      WHERE f.event_id=previous_file AND d.company_id=p_event.company_id
        AND d.is_foreign_no_cfdi AND d.direction='RECIBIDO' AND d.uuid ~ '^EXT-LC-[0-9A-F]{64}$'
        AND d.tipo_comprobante=CASE WHEN p_event.kind='purchase_credit' THEN 'E' ELSE 'I' END
      FOR UPDATE OF d;
    IF NOT FOUND OR previous_journal IS NULL OR existing.poliza_id IS DISTINCT FROM previous_journal
       OR (p_event.previous_poliza_id IS NOT NULL AND previous_journal<>p_event.previous_poliza_id)
       OR NOT EXISTS (SELECT FROM public.polizas z WHERE z.company_id=p_event.company_id
         AND z.reversed_poliza_id=previous_journal)
       THEN RAISE EXCEPTION 'LC_REVIEW_ORIGINAL'; END IF;
    IF p_cfdi->>'direction' IS DISTINCT FROM existing.direction
       OR p_cfdi->>'tipo_comprobante' IS DISTINCT FROM existing.tipo_comprobante
       OR p_cfdi->>'receptor_rfc' IS DISTINCT FROM existing.receptor_rfc
       OR p_cfdi->>'moneda' IS DISTINCT FROM p_event.data->>'currency'
       OR (p_cfdi->>'total')::numeric IS DISTINCT FROM (p_event.data->>'amount')::numeric
       OR (p_cfdi->>'subtotal')::numeric IS DISTINCT FROM (p_event.data->>'amount')::numeric
       OR (p_cfdi->>'tipo_cambio')::numeric IS DISTINCT FROM (p_event.data->>'rate')::numeric
       THEN RAISE EXCEPTION 'LC_DOCUMENT_MISMATCH'; END IF;
    -- Las correcciones de expediente no reescriben los importes. Un cambio
    -- documental real sigue sujeto al bloqueo de periodos de cfdi_documents.
    UPDATE public.cfdi_documents d SET
      fecha=(p_cfdi->>'fecha')::timestamptz,folio=p_cfdi->>'folio',emisor_nombre=p_cfdi->>'emisor_nombre',
      concepto_principal=p_cfdi->>'concepto_principal',moneda=p_cfdi->>'moneda',
      tipo_cambio=(p_cfdi->>'tipo_cambio')::numeric,subtotal=(p_cfdi->>'subtotal')::numeric,
      total=(p_cfdi->>'total')::numeric,metodo_pago=p_cfdi->>'metodo_pago',tax_breakdown=p_cfdi->'tax_breakdown'
      WHERE d.company_id=p_event.company_id AND d.id=existing.id AND
        (d.fecha,d.folio,d.emisor_nombre,d.concepto_principal,d.moneda,d.tipo_cambio,d.subtotal,d.total,d.metodo_pago,d.tax_breakdown)
        IS DISTINCT FROM ((p_cfdi->>'fecha')::timestamptz,p_cfdi->>'folio',p_cfdi->>'emisor_nombre',
          p_cfdi->>'concepto_principal',p_cfdi->>'moneda',(p_cfdi->>'tipo_cambio')::numeric,
          (p_cfdi->>'subtotal')::numeric,(p_cfdi->>'total')::numeric,p_cfdi->>'metodo_pago',p_cfdi->'tax_breakdown');
    IF p_event.previous_poliza_id IS NULL THEN
      -- Reactivación de una compra que ya se había dado de baja.
      UPDATE public.cfdi_documents SET poliza_id=NULL WHERE id=existing.id AND company_id=p_event.company_id;
    END IF;
    p_cfdi:=p_cfdi||jsonb_build_object('uuid',existing.uuid);
  END IF;

  doc_id:=public.lc_document_base(p_event,p_cfdi,p_rep);
  IF previous_file IS NOT NULL THEN
    IF doc_id IS DISTINCT FROM existing.id THEN RAISE EXCEPTION 'LC_DOCUMENT_MISMATCH'; END IF;
    -- La política de almacenamiento por evento mantiene cada PDF histórico
    -- consultable. Sólo la versión aprobada actual resuelve por document_id.
    UPDATE public.lc_pdf_files SET document_id=NULL WHERE company_id=p_event.company_id
      AND event_id=previous_file AND document_id=existing.id;
  END IF;
  UPDATE public.lc_pdf_files SET document_id=doc_id,third_party_id=party.id,
      tax_id=upper(trim(party.id_fiscal)),country=upper(trim(party.pais)),folio=ref
    WHERE company_id=p_event.company_id AND event_id=p_event.id AND document_id IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_PDF_REQUIRED'; END IF;
  RETURN doc_id;
END $$;
REVOKE ALL ON FUNCTION public.lc_document(public.lc_proposals,jsonb,text) FROM PUBLIC,anon,authenticated;
NOTIFY pgrst,'reload schema';
