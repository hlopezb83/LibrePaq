-- P2-02. Una aplicación de pago no puede acreditar dos REP. Una sola aprobación
-- resuelve todas las aplicaciones del complemento agrupado, incluso sin IVA.
CREATE TABLE public.lc_rep_applications (
  company_id text NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  source text NOT NULL,
  event_id uuid NOT NULL UNIQUE REFERENCES public.lc_proposals(id) ON DELETE CASCADE,
  lead_id uuid NOT NULL REFERENCES public.lc_proposals(id) ON DELETE CASCADE,
  rep_uuid text NOT NULL,
  PRIMARY KEY(company_id,source)
);
CREATE INDEX lc_rep_document ON public.lc_rep_applications(company_id,rep_uuid);
CREATE INDEX lc_rep_lead ON public.lc_rep_applications(lead_id);
ALTER TABLE public.lc_rep_applications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lc_rep_applications FROM PUBLIC,anon,authenticated,service_role;

-- lc_review tiene el bloqueo de la empresa. Las reservas y la póliza se confirman
-- en la misma transacción. Un documento incompleto o un fallo contable no consume pagos.
CREATE OR REPLACE FUNCTION public.lc_supplier_rep_scope(item public.lc_proposals,header jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  batch jsonb:=item.data->'supplierBatch';
  grouped boolean:=header->>'supplierBatchId' IS NOT NULL;
  fiscal text:=upper(header->>'repUuid');
  rep public.cfdi_documents;
  payment public.lc_proposals;
  a jsonb;
  ids uuid[]:=ARRAY[]::uuid[];
  total numeric:=0;
  drs jsonb;
BEGIN
  IF item.data->>'state' IS DISTINCT FROM 'pending' OR item.data->>'uuid' IS NOT NULL THEN
    RAISE EXCEPTION 'LC_REP_BATCH';
  END IF;
  SELECT * INTO rep FROM public.cfdi_documents
    WHERE company_id=item.company_id AND upper(uuid)=fiscal FOR UPDATE;
  IF NOT FOUND OR rep.direction<>'RECIBIDO' OR rep.tipo_comprobante<>'P' OR rep.status_sat='CANCELADO'
    THEN RAISE EXCEPTION 'LC_DOCUMENT_MISMATCH'; END IF;
  drs:=coalesce(nullif(rep.related_docs,'null'::jsonb),'[]');
  IF grouped THEN
    IF nullif(batch->>'id','') IS DISTINCT FROM header->>'supplierBatchId'
      OR jsonb_typeof(batch->'applications') IS DISTINCT FROM 'array' OR jsonb_array_length(batch->'applications')<2
      OR jsonb_array_length(drs)<>jsonb_array_length(batch->'applications')
      THEN RAISE EXCEPTION 'LC_REP_BATCH'; END IF;
    FOR a IN SELECT value FROM jsonb_array_elements(batch->'applications') LOOP
      SELECT * INTO payment FROM public.lc_proposals
        WHERE company_id=item.company_id AND kind='rep' AND source='supplier:'||(a->>'id')
        ORDER BY version DESC LIMIT 1 FOR UPDATE;
      IF NOT FOUND OR payment.status NOT IN ('blocked','pending') OR payment.id=ANY(ids)
        OR payment.data->>'state' IS DISTINCT FROM 'pending' OR payment.data->'supplierBatch' IS DISTINCT FROM batch
        OR payment.data->>'thirdParty' IS DISTINCT FROM item.data->>'thirdParty'
        OR payment.data->>'currency' IS DISTINCT FROM item.data->>'currency'
        OR payment.data->>'date' IS DISTINCT FROM item.data->>'date'
        OR payment.data->'rate' IS DISTINCT FROM item.data->'rate'
        OR nullif(payment.data->>'rfc','') IS NULL OR upper(payment.data->>'rfc')<>upper(rep.emisor_rfc)
        OR payment.data->'amount' IS DISTINCT FROM a->'amount' OR coalesce((a->>'amount')::numeric,0)<=0
        OR upper(payment.data->>'relatedUuid') IS DISTINCT FROM upper(a->>'uuid')
        OR NOT EXISTS(SELECT FROM jsonb_array_elements(drs) dr
           WHERE upper(dr->>'idDocumento')=upper(a->>'uuid') AND dr->>'monedaDr'=a->>'currency'
             AND (dr->>'impPagado')::numeric=(a->>'applied')::numeric
             AND coalesce(dr->>'fechaPago',rep.fecha_pago)=item.data->>'date')
        THEN RAISE EXCEPTION 'LC_REP_BATCH'; END IF;
      ids:=array_append(ids,payment.id);
      total:=total+(a->>'amount')::numeric;
    END LOOP;
    IF NOT item.id=ANY(ids) OR (SELECT count(DISTINCT upper(dr->>'idDocumento')) FROM jsonb_array_elements(drs) dr)<>cardinality(ids)
      OR (SELECT count(DISTINCT upper(app->>'uuid')) FROM jsonb_array_elements(batch->'applications') app)<>cardinality(ids)
      THEN RAISE EXCEPTION 'LC_REP_BATCH'; END IF;
    item.data:=item.data||jsonb_build_object('amount',total);
  ELSE
    IF jsonb_array_length(drs)>1 AND batch IS NOT NULL THEN RAISE EXCEPTION 'LC_REP_BATCH'; END IF;
    ids:=ARRAY[item.id];
  END IF;
  IF NOT public.lc_amount_matches('rep',item.data,rep.moneda,rep.total)
    THEN RAISE EXCEPTION 'LC_DOCUMENT_MISMATCH'; END IF;
  IF EXISTS(SELECT FROM public.lc_rep_applications c
      WHERE c.company_id=item.company_id AND (c.rep_uuid=fiscal OR c.source IN (
        SELECT p.source FROM public.lc_proposals p WHERE p.id=ANY(ids))))
    THEN RAISE EXCEPTION 'LC_REP_POSTED'; END IF;
  INSERT INTO public.lc_rep_applications(company_id,source,event_id,lead_id,rep_uuid)
    SELECT item.company_id,p.source,p.id,item.id,fiscal FROM public.lc_proposals p
      WHERE p.company_id=item.company_id AND p.id=ANY(ids);
  RETURN item.data;
END $$;
REVOKE ALL ON FUNCTION public.lc_supplier_rep_scope(public.lc_proposals,jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- Un reenvío sin cambios puede traer otra versión del mismo pago, incluso cuando
-- LibreCarga sigue sin recibir el XML. Conservar el acuse si el REP sigue vigente.
CREATE FUNCTION public.lc_rep_replay() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  prior public.lc_proposals;
BEGIN
  SELECT p.* INTO prior FROM public.lc_rep_applications a
    JOIN public.lc_proposals p ON p.id=a.event_id AND p.company_id=a.company_id
    JOIN public.cfdi_documents d ON d.company_id=a.company_id AND upper(d.uuid)=a.rep_uuid
      AND d.status_sat='VIGENTE' AND d.poliza_id IS NOT DISTINCT FROM p.poliza_id
    WHERE a.company_id=NEW.company_id AND a.source=NEW.source AND p.digest=NEW.digest
      AND (p.poliza_id IS NULL OR public.lc_posted(p.company_id,p.poliza_id,a.rep_uuid));
  IF FOUND THEN
    NEW.status:='linked'; NEW.poliza_id:=prior.poliza_id; NEW.reason:='REP del pago ya verificado';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.lc_rep_replay() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER lc_rep_replay BEFORE INSERT ON public.lc_proposals FOR EACH ROW
  WHEN (NEW.kind='rep' AND NEW.source LIKE 'supplier:%' AND NEW.data->>'state'='pending' AND NEW.status='blocked')
  EXECUTE FUNCTION public.lc_rep_replay();

CREATE OR REPLACE FUNCTION public.lc_supplier_rep_link(item public.lc_proposals) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  UPDATE public.lc_proposals p SET status='linked',poliza_id=item.poliza_id,reviewed_by=auth.uid(),
    reason='REP agrupado aprobado con las aplicaciones del lote'
    FROM public.lc_rep_applications a WHERE a.company_id=item.company_id AND a.lead_id=item.id
      AND a.event_id=p.id AND p.company_id=item.company_id AND p.id<>item.id;
END $$;
REVOKE ALL ON FUNCTION public.lc_supplier_rep_link(public.lc_proposals) FROM PUBLIC,anon,authenticated,service_role;
NOTIFY pgrst,'reload schema';
