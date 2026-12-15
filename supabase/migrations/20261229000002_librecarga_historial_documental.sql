-- La póliza de una descarga anterior puede existir sin el enlace inverso en Bóveda.
-- No modificar la póliza ni el CFDI durante la recepción.
CREATE INDEX IF NOT EXISTS lc_hist_poliza_uuid ON public.polizas(company_id,upper(cfdi_uuid));
CREATE INDEX IF NOT EXISTS lc_hist_rel_uuid ON public.poliza_cfdis(company_id,upper(cfdi_uuid));
CREATE INDEX IF NOT EXISTS lc_hist_line_uuid ON public.poliza_movements(upper(cfdi_uuid),poliza_id);
CREATE INDEX IF NOT EXISTS lc_hist_reference ON public.cfdi_documents
  (company_id,regexp_replace(upper(coalesce(serie,'')||folio),'[^A-Z0-9]','','g'));

CREATE FUNCTION public.lc_hist_document() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  fiscal text:=nullif(upper(trim(NEW.data->>'uuid')),'');
  ref text:=nullif(regexp_replace(upper(NEW.data->>'reference'),'[^A-Z0-9]','','g'),'');
  seller text:=nullif(upper(trim(NEW.data->>'rfc')),'');
  company_rfc text;
  matches integer;
  candidate text;
  direct boolean;
  reason text;
  doc public.cfdi_documents;
BEGIN
  SELECT upper(trim(rfc)) INTO STRICT company_rfc FROM public.companies WHERE id=NEW.company_id;
  IF fiscal IS NULL THEN
    IF NEW.kind NOT IN ('purchase','purchase_credit') OR ref IS NULL THEN RETURN NEW; END IF;
    -- El folio puede incluir separadores entre serie y número. Los ceros sí cuentan.
    -- Sin el UUID original incluso un candidato único necesita confirmación humana.
    SELECT count(*),min(d.uuid) INTO matches,candidate FROM public.cfdi_documents d
    WHERE d.company_id=NEW.company_id AND d.direction='RECIBIDO'
      AND NOT coalesce(d.is_foreign_no_cfdi,false)
      AND d.tipo_comprobante=CASE WHEN NEW.kind='purchase_credit' THEN 'E' ELSE 'I' END
      AND upper(trim(d.receptor_rfc))=company_rfc
      AND (seller IS NULL OR upper(trim(d.emisor_rfc))=seller)
      AND regexp_replace(upper(coalesce(d.serie,'')||d.folio),'[^A-Z0-9]','','g')=ref
      AND (d.fecha AT TIME ZONE 'UTC')::date=(NEW.data->>'date')::date
      AND public.lc_amount_matches(NEW.kind,NEW.data,d.moneda,d.total);
    IF matches>1 THEN
      reason:='Varios CFDI coinciden con el gasto. Verifica RFC, serie, folio y UUID en la Bóveda.';
    ELSIF matches=1 THEN
      reason:='Posible CFDI existente '||candidate||'. Confirma RFC y UUID en LibreCarga antes de reprocesar.';
    END IF;
  ELSE
    IF TG_OP='INSERT' AND NEW.status='blocked' THEN RETURN NEW; END IF;
    -- Una partida puede citar la factura pagada. Por sí sola nunca acredita el devengo.
    SELECT count(*),min(p.id),bool_or(upper(p.cfdi_uuid)=fiscal OR p.id=docs.poliza_id)
      INTO matches,candidate,direct
      FROM public.polizas p
      LEFT JOIN public.cfdi_documents docs ON docs.company_id=p.company_id
        AND upper(docs.uuid)=fiscal AND docs.poliza_id=p.id
      WHERE p.company_id=NEW.company_id AND p.id IN (
        SELECT j.id FROM public.polizas j WHERE j.company_id=NEW.company_id AND upper(j.cfdi_uuid)=fiscal
        UNION ALL SELECT r.poliza_id FROM public.poliza_cfdis r WHERE r.company_id=NEW.company_id AND upper(r.cfdi_uuid)=fiscal
        UNION ALL SELECT m.poliza_id FROM public.poliza_movements m WHERE upper(m.cfdi_uuid)=fiscal
        UNION ALL SELECT d.poliza_id FROM public.cfdi_documents d WHERE d.company_id=NEW.company_id AND upper(d.uuid)=fiscal
      ) AND p.reversed_poliza_id IS NULL
      AND NOT EXISTS (SELECT FROM public.polizas r WHERE r.company_id=p.company_id AND r.reversed_poliza_id=p.id);
    IF matches>1 THEN
      reason:='Varias pólizas citan el UUID. Revisa las aplicaciones y el asiento original antes de contabilizar.';
    ELSIF matches=1 AND candidate IS DISTINCT FROM NEW.poliza_id AND candidate IS DISTINCT FROM NEW.previous_poliza_id THEN
      SELECT * INTO doc FROM public.cfdi_documents d WHERE d.company_id=NEW.company_id AND upper(d.uuid)=fiscal FOR SHARE;
      IF TG_OP='INSERT' AND NEW.status='pending' AND NEW.previous_poliza_id IS NULL AND direct
        AND doc.status_sat='VIGENTE' AND public.lc_posted(NEW.company_id,candidate,fiscal)
        AND public.lc_fiscal_matches(NEW.kind,NEW.source,NEW.data,company_rfc,doc) THEN
        NEW.status:='linked'; NEW.poliza_id:=candidate;
        NEW.reason:='UUID verificado en la Bóveda y en la póliza existente.';
      ELSE
        reason:='Una póliza ya cita el UUID. Verifica la Bóveda y el asiento antes de contabilizar.';
      END IF;
    END IF;
  END IF;
  IF reason IS NOT NULL THEN
    IF TG_OP='UPDATE' THEN RAISE EXCEPTION 'LC_ALREADY_POSTED: %',reason; END IF;
    NEW.status:='blocked'; NEW.reason:=concat_ws(' ',NEW.reason,reason);
    NEW.poliza_id:=NULL; NEW.previous_poliza_id:=NULL;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.lc_hist_document() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER lc_hist_document BEFORE INSERT OR UPDATE OF status ON public.lc_proposals
  FOR EACH ROW WHEN (NEW.kind IN ('sale','purchase','sale_credit','purchase_credit')
    AND NEW.data->>'state'='active' AND NEW.status IN ('pending','linked','blocked','approved'))
  EXECUTE FUNCTION public.lc_hist_document();
