-- Copia inmutable por organización y huella. La Edge escribe con la credencial
-- local de servidor. Sólo las copias vinculadas a un evento pueden consultarse.
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
VALUES ('librecarga-pdf','librecarga-pdf',false,10485760,ARRAY['application/pdf']);

CREATE TABLE public.lc_pdf_files (
  event_id uuid PRIMARY KEY REFERENCES public.lc_proposals(id) ON DELETE CASCADE,
  company_id text NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  object_name text NOT NULL CHECK (object_name ~ '^[0-9a-f-]{36}/[a-f0-9]{64}[.]pdf$'),
  document_id text UNIQUE REFERENCES public.cfdi_documents(id) ON DELETE SET NULL,
  third_party_id text,
  tax_id text,
  country text,
  folio text,
  kind text NOT NULL CHECK (kind IN ('purchase','purchase_credit'))
);
CREATE INDEX lc_pdf_by_object ON public.lc_pdf_files(object_name);
CREATE INDEX lc_pdf_by_supplier ON public.lc_pdf_files(company_id,kind,country,tax_id,folio);
ALTER TABLE public.lc_pdf_files ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lc_pdf_files FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.lc_pdf_files TO authenticated;
CREATE POLICY lc_pdf_accountant ON public.lc_pdf_files FOR SELECT TO authenticated
  USING (public.has_company_role(company_id,'CONTADOR'));
CREATE POLICY lc_pdf_read ON storage.objects FOR SELECT TO authenticated USING (
  bucket_id='librecarga-pdf' AND EXISTS (
    SELECT 1 FROM public.lc_pdf_files f WHERE f.object_name=storage.objects.name
      AND public.has_company_role(f.company_id,'CONTADOR')
  )
);

CREATE FUNCTION public.lc_pdf(p_company text,p_event uuid DEFAULT NULL,p_document text DEFAULT NULL)
RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
  SELECT f.object_name FROM public.lc_pdf_files f
  WHERE num_nonnulls(p_event,p_document)=1 AND f.company_id=p_company
    AND (f.event_id=p_event OR f.document_id=p_document)
$$;
REVOKE ALL ON FUNCTION public.lc_pdf(text,uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.lc_pdf(text,uuid,text) TO authenticated;

-- Verificar la presencia física al asociar y otra vez en la misma transacción
-- que aprueba. Nunca derivar la ruta de una URL ni de una ruta del cliente.
CREATE FUNCTION public.lc_pdf_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  object_path text;
  posted numeric;
BEGIN
  IF NEW.kind NOT IN ('purchase','purchase_credit') OR NEW.data->>'foreign' IS DISTINCT FROM 'true'
     OR NEW.data->>'state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF TG_OP='INSERT' AND NEW.status IN ('blocked','superseded') AND NEW.data->>'support' IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP='UPDATE' AND NEW.status NOT IN ('approved','linked') THEN RETURN NEW; END IF;
  SELECT l.org_id::text||'/'||substr(NEW.data->>'support',8)||'.pdf' INTO object_path
    FROM public.lc_links l WHERE l.company_id=NEW.company_id AND l.active
      AND NEW.data->>'support' ~ '^sha256:[0-9a-f]{64}$';
  IF NOT EXISTS (SELECT FROM storage.objects o WHERE o.bucket_id='librecarga-pdf' AND o.name=object_path
      AND o.metadata->>'mimetype'='application/pdf' AND (o.metadata->>'size')::bigint BETWEEN 16 AND 10485760)
    THEN RAISE EXCEPTION 'LC_PDF_REQUIRED'; END IF;
  IF TG_OP='INSERT' THEN
    INSERT INTO public.lc_pdf_files(event_id,company_id,object_name,kind)
      VALUES (NEW.id,NEW.company_id,object_path,NEW.kind);
  ELSIF NOT EXISTS (SELECT FROM public.lc_pdf_files f WHERE f.event_id=NEW.id AND f.company_id=NEW.company_id
      AND f.object_name=object_path AND (f.document_id IS NOT NULL OR NEW.data->>'opening'='true')) THEN
    RAISE EXCEPTION 'LC_PDF_REQUIRED';
  ELSIF NEW.status='approved' AND NEW.data->>'opening' IS DISTINCT FROM 'true' THEN
    SELECT sum(m.cargo) INTO posted FROM public.poliza_movements m WHERE m.poliza_id=NEW.poliza_id;
    IF posted IS DISTINCT FROM round((NEW.data->>'amount')::numeric*(NEW.data->>'rate')::numeric,2)
      THEN RAISE EXCEPTION 'LC_TOTAL_MISMATCH'; END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.lc_pdf_guard() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER lc_pdf_guard AFTER INSERT OR UPDATE OF status ON public.lc_proposals
  FOR EACH ROW EXECUTE FUNCTION public.lc_pdf_guard();

-- El motor anterior mantiene todas las validaciones de XML, moneda y periodo.
-- La revisión ya posee el bloqueo de la vinculación por empresa.
ALTER FUNCTION public.lc_document(public.lc_proposals,jsonb,text) RENAME TO lc_document_base;
CREATE FUNCTION public.lc_document(p_event public.lc_proposals,p_cfdi jsonb,p_rep text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  party public.third_parties;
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
  doc_id:=public.lc_document_base(p_event,p_cfdi,p_rep);
  UPDATE public.lc_pdf_files SET document_id=doc_id,third_party_id=party.id,
      tax_id=upper(trim(party.id_fiscal)),country=upper(trim(party.pais)),folio=ref
    WHERE company_id=p_event.company_id AND event_id=p_event.id AND document_id IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_PDF_REQUIRED'; END IF;
  RETURN doc_id;
END $$;
REVOKE ALL ON FUNCTION public.lc_document(public.lc_proposals,jsonb,text) FROM PUBLIC,anon,authenticated;
NOTIFY pgrst,'reload schema';
