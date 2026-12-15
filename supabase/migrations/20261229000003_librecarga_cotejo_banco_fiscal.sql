-- No inferir una aplicación o una reversión bancaria sólo por coincidencia.
CREATE FUNCTION public.lc_historical_payment_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  problem text;
  replaced text:=upper(nullif(trim(NEW.data->>'replacesUuid'),''));
  doc_uuid text:=upper(nullif(trim(NEW.data->>'uuid'),''));
  fiscal public.cfdi_documents;
  refs text[];
  bank text;
  mxn numeric;
  day0 date;
BEGIN
  IF NEW.status NOT IN ('pending','linked','approved')
     OR NEW.source LIKE 'opening:%' THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' AND NEW.status=OLD.status THEN RETURN NEW; END IF;
  IF NEW.kind IN ('payment','receipt') AND NEW.data->>'state'='active'
      AND NEW.data->>'opening' IS DISTINCT FROM 'true' AND NEW.status<>'linked' AND NEW.previous_poliza_id IS NULL THEN
    -- La cartola vuelve a quedar sin aplicar antes de aprobar el reverso del cobro.
    -- Mantenerla pendiente y volver a cotejar el banco al aprobar, en cualquier orden de entrega.
    IF TG_OP='INSERT' AND NEW.status='pending' AND NEW.source='bank:'||(NEW.data->>'support')
       AND NEW.data->>'category'='banco_sin_aplicacion'
       AND nullif(NEW.data->>'reclassifiedOn','') IS NOT NULL THEN
      RETURN NEW;
    END IF;
    SELECT account_id INTO bank FROM public.lc_mappings
      WHERE company_id=NEW.company_id AND key='bank:'||(NEW.data->>'bankId');
    day0:=(NEW.data->>'date')::date;
    mxn:=round((NEW.data->>'amount')::numeric*
      CASE WHEN NEW.data->>'currency'='MXN' THEN 1 ELSE (NEW.data->>'rate')::numeric END,2);
    SELECT array_agg(DISTINCT upper(trim(ref))) INTO refs FROM (
      SELECT NEW.data->>'relatedUuid' AS ref
      UNION ALL SELECT x->>'uuid' FROM jsonb_array_elements(
        CASE WHEN jsonb_typeof(NEW.data->'applications')='array' THEN NEW.data->'applications' ELSE '[]' END) x
    ) r WHERE nullif(trim(ref),'') IS NOT NULL;
    -- La Bóveda puede traer la aplicación a una factura como REP o el propio
    -- CFDI PUE contabilizado contra bancos, incluso sin equivalencias.
    IF EXISTS (
      SELECT FROM public.polizas p
      JOIN public.poliza_movements m ON m.poliza_id=p.id
      WHERE p.company_id=NEW.company_id AND p.id IS DISTINCT FROM NEW.poliza_id
        AND (m.account_id=bank OR m.account_code ~ '^102([.]|$)')
        AND (CASE WHEN NEW.kind='payment' THEN m.abono ELSE m.cargo END)>0
        AND p.reversed_poliza_id IS NULL
        AND NOT EXISTS(SELECT FROM public.polizas rev WHERE rev.company_id=p.company_id AND rev.reversed_poliza_id=p.id)
        AND (
          (p.fecha::date=day0 AND (
            round((CASE WHEN NEW.kind='payment' THEN m.abono ELSE m.cargo END)::numeric,2)=mxn
            OR (NEW.data->>'currency' IN ('USD','EUR') AND
              round((CASE WHEN NEW.kind='payment' THEN m.abono_me ELSE m.cargo_me END)::numeric,2)
                =round((NEW.data->>'amount')::numeric,2))))
          OR upper(p.cfdi_uuid)=ANY(refs) OR upper(m.cfdi_uuid)=ANY(refs)
          OR EXISTS (
            SELECT FROM public.cfdi_documents d WHERE d.company_id=p.company_id
              AND (d.poliza_id=p.id OR upper(d.uuid)=upper(p.cfdi_uuid))
              AND (upper(d.uuid)=ANY(refs) OR
                (d.tipo_comprobante='P' AND (
                  (upper(d.uuid_relacionado)=ANY(refs) AND p.fecha::date=day0) OR EXISTS(
                    SELECT FROM jsonb_array_elements(CASE WHEN jsonb_typeof(d.related_docs::jsonb)='array'
                      THEN d.related_docs::jsonb ELSE '[]' END) dr
                    WHERE upper(dr->>'idDocumento')=ANY(refs) AND (dr->>'fechaPago'=day0::text OR p.fecha::date=day0)))))
          )
        )
    ) THEN
      problem:='Posible movimiento bancario ya contabilizado. Concilia el banco, la factura y el REP antes de reprocesar.';
    END IF;
  ELSIF NEW.kind IN ('sale','purchase','sale_credit','purchase_credit','rep') THEN
    IF doc_uuid IS NOT NULL AND NEW.data->>'state'='active' THEN
      SELECT * INTO fiscal FROM public.cfdi_documents
        WHERE company_id=NEW.company_id AND upper(uuid)=doc_uuid FOR UPDATE;
      IF fiscal.status_sat='CANCELADO' THEN
        problem:='El CFDI figura cancelado en la Bóveda. Concilia su vigencia y cualquier sustitución antes de continuar.';
      END IF;
    END IF;
    IF replaced IS NOT NULL AND NEW.data->>'state'='active' THEN
      SELECT * INTO fiscal FROM public.cfdi_documents
        WHERE company_id=NEW.company_id AND upper(uuid)=replaced FOR UPDATE;
      IF replaced=doc_uuid OR fiscal.id IS NULL OR fiscal.status_sat IS DISTINCT FROM 'CANCELADO'
         OR fiscal.poliza_id IS NOT NULL OR EXISTS (
           SELECT FROM public.polizas p WHERE p.company_id=NEW.company_id AND upper(p.cfdi_uuid)=replaced
           AND NOT EXISTS(SELECT FROM public.polizas r WHERE r.company_id=p.company_id AND r.reversed_poliza_id=p.id)
         ) THEN
        problem:='Confirma la baja fiscal y la reversión del CFDI sustituido antes de contabilizar el nuevo.';
      END IF;
    END IF;
    IF doc_uuid IS NOT NULL AND NEW.data->>'state'='cancelled' THEN
      SELECT * INTO fiscal FROM public.cfdi_documents
        WHERE company_id=NEW.company_id AND upper(uuid)=doc_uuid FOR UPDATE;
      IF EXISTS (
        SELECT FROM public.polizas p JOIN public.poliza_movements m ON m.poliza_id=p.id
          WHERE p.company_id=NEW.company_id AND (p.id=fiscal.poliza_id OR upper(p.cfdi_uuid)=doc_uuid)
          AND m.account_code ~ '^102([.]|$)' AND (m.cargo>0 OR m.abono>0)
          AND NOT EXISTS(SELECT FROM public.polizas r WHERE r.company_id=p.company_id AND r.reversed_poliza_id=p.id)
      ) THEN
        problem:='La baja fiscal afecta una póliza bancaria. Verifica el estado SAT y separa el movimiento de dinero antes de revertir.';
      END IF;
    END IF;
  END IF;
  IF problem IS NOT NULL THEN
    -- En aprobación, revertir también el asiento creado en esta transacción.
    IF TG_OP='UPDATE' THEN RAISE EXCEPTION '%',problem; END IF;
    NEW.status:='blocked';
    NEW.reason:=problem;
    NEW.poliza_id:=NULL;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.lc_historical_payment_guard() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER zz_lc_payment_fiscal BEFORE INSERT OR UPDATE OF status ON public.lc_proposals
FOR EACH ROW EXECUTE FUNCTION public.lc_historical_payment_guard();
