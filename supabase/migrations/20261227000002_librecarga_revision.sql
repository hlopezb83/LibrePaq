CREATE TABLE public.lc_foreign_currency (
  movement_id text PRIMARY KEY REFERENCES public.poliza_movements(id) ON DELETE CASCADE,
  company_id text NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  currency text NOT NULL CHECK(currency IN ('MXN','USD','EUR'))
);
ALTER TABLE public.lc_foreign_currency ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lc_foreign_currency FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.lc_foreign_currency TO authenticated;
CREATE POLICY lc_currency_reader ON public.lc_foreign_currency FOR SELECT TO authenticated
  USING(public.has_company_role(company_id,'CONTADOR'));

CREATE VIEW public.lc_profit WITH(security_invoker=true) AS
SELECT s.company_id,s.shipment_id,s.reference,s.mode,m.business_segment_id,p.ejercicio,p.periodo,
  coalesce(sum(m.abono-m.cargo) FILTER(WHERE a.type='INGRESOS'),0) AS revenue,
  coalesce(sum(m.cargo-m.abono) FILTER(WHERE a.type IN ('COSTOS','GASTOS')),0) AS costs,
  sum(m.abono-m.cargo) AS profit
FROM public.lc_shipments s JOIN public.poliza_movements m ON m.id=s.movement_id
JOIN public.polizas p ON p.id=m.poliza_id AND p.company_id=s.company_id
JOIN public.accounts a ON a.id=m.account_id AND a.company_id=p.company_id
WHERE a.type IN ('INGRESOS','COSTOS','GASTOS')
GROUP BY s.company_id,s.shipment_id,s.reference,s.mode,m.business_segment_id,p.ejercicio,p.periodo;
REVOKE ALL ON public.lc_profit FROM PUBLIC,anon;
GRANT SELECT ON public.lc_profit TO authenticated;

-- Construcción de una inversa exacta de los movimientos del documento en el periodo elegido.
CREATE FUNCTION public.lc_reverse(p_event public.lc_proposals,p_header jsonb)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  inv text := 'pol_'||gen_random_uuid();
  original text := p_event.previous_poliza_id;
  company text := p_event.company_id;
  movements jsonb;
  fiscal text := upper(p_event.data->>'uuid');
  partial boolean;
  job text;
BEGIN
  PERFORM 1 FROM public.polizas WHERE id=original AND company_id=company FOR UPDATE;
  IF NOT FOUND OR EXISTS(SELECT FROM public.polizas WHERE company_id=company AND reversed_poliza_id=original)
    THEN RAISE EXCEPTION 'LC_REVIEW_ORIGINAL'; END IF;
  SELECT count(DISTINCT upper(cfdi_uuid))>1 INTO partial FROM public.poliza_cfdis
    WHERE company_id=company AND poliza_id=original;
  IF partial AND fiscal IS NULL THEN RAISE EXCEPTION 'LC_REVIEW_GROUP'; END IF;
  job:=CASE WHEN partial THEN 'REVERSE_PARTIAL:'||original||':'||fiscal ELSE 'REVERSE:'||original END;
  IF EXISTS (SELECT FROM public.polizas WHERE company_id=company AND system_job_key LIKE 'REVERSE_PARTIAL:'||original||':%'
    AND (NOT partial OR position(fiscal IN system_job_key)>0)) THEN RAISE EXCEPTION 'LC_REVIEW_GROUP'; END IF;
  SELECT jsonb_agg(jsonb_build_object('id',inv||':'||m.id,'accountId',m.account_id,'cargo',m.abono,'abono',m.cargo,
    'cargoMe',m.abono_me,'abonoMe',m.cargo_me,'tipoCambio',m.tipo_cambio,'businessSegmentId',m.business_segment_id,
    'referencia',m.referencia,'concepto','Reversión '||m.concepto,'cfdiUuid',m.cfdi_uuid)) INTO movements
    FROM public.poliza_movements m WHERE m.poliza_id=original AND (NOT partial OR upper(m.cfdi_uuid)=fiscal);
  IF movements IS NULL THEN RAISE EXCEPTION 'LC_REVIEW_GROUP'; END IF;
  PERFORM public.upsert_poliza_atomic(company,p_header||jsonb_build_object('tipo','DIARIO','id',inv,
    'systemJobKey',job,'reversedPolizaId',CASE WHEN NOT partial THEN original END,'concepto','Reversión LibreCarga '||original),movements);
  UPDATE public.polizas SET approved_at=now(),approved_by=auth.uid()::text WHERE id=inv;
  INSERT INTO public.lc_foreign_currency
    SELECT inv||':'||f.movement_id,company,f.currency FROM public.lc_foreign_currency f
      JOIN public.poliza_movements m ON m.id=f.movement_id
    WHERE m.poliza_id=original AND f.company_id=company AND (NOT partial OR upper(m.cfdi_uuid)=fiscal);
  INSERT INTO public.lc_shipments SELECT inv||':'||s.movement_id,company,p_event.id,s.shipment_id,s.reference,s.mode
    FROM public.lc_shipments s JOIN public.poliza_movements m ON m.id=s.movement_id
    WHERE m.poliza_id=original AND s.company_id=company AND (NOT partial OR upper(m.cfdi_uuid)=fiscal);
  RETURN inv;
END $$;
REVOKE ALL ON FUNCTION public.lc_reverse(public.lc_proposals,jsonb) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.lc_document(p_event public.lc_proposals,p_cfdi jsonb,p_rep text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  doc public.cfdi_documents;
  company text := p_event.company_id;
  own_rfc text;
  supplier boolean := p_event.kind IN ('purchase','purchase_credit') OR p_event.source LIKE 'supplier:%';
  fiscal text := upper(coalesce(nullif(p_event.data->>'uuid',''),nullif(p_rep,'')));
  foreign_doc boolean := coalesce((p_event.data->>'foreign')::boolean,false);
BEGIN
  IF foreign_doc THEN fiscal:=upper(p_cfdi->>'uuid'); END IF;
  IF fiscal IS NULL THEN RAISE EXCEPTION 'LC_MISSING_UUID'; END IF;
  SELECT upper(trim(rfc)) INTO own_rfc FROM public.companies WHERE id=company;
  SELECT * INTO doc FROM public.cfdi_documents WHERE company_id=company AND upper(uuid)=fiscal FOR UPDATE;
  IF NOT FOUND THEN
    IF p_cfdi IS NULL OR upper(p_cfdi->>'uuid') IS DISTINCT FROM fiscal OR
       (NOT foreign_doc AND (nullif(p_event.data->>'xml','') IS NULL OR p_cfdi->>'xml_raw' IS DISTINCT FROM p_event.data->>'xml'))
      THEN RAISE EXCEPTION 'LC_DOCUMENT_REQUIRED'; END IF;
    IF public.is_period_locked(company,extract(year FROM (p_event.data->>'date')::date)::int,
      extract(month FROM (p_event.data->>'date')::date)::int) THEN RAISE EXCEPTION 'LC_PERIOD_LOCKED'; END IF;
    INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,fecha_pago,tipo_comprobante,direction,serie,folio,
      emisor_rfc,emisor_nombre,receptor_rfc,receptor_nombre,concepto_principal,clave_prod_serv,moneda,tipo_cambio,
      subtotal,descuento,iva_trasladado,isr_retenido,iva_retenido,total,metodo_pago,forma_pago,uso_cfdi,
      uuid_relacionado,tax_breakdown,related_docs,xml_raw,is_foreign_no_cfdi)
    VALUES ('cfdi_'||gen_random_uuid(),company,fiscal,(p_cfdi->>'fecha')::timestamptz,p_cfdi->>'fecha_pago',
      p_cfdi->>'tipo_comprobante',p_cfdi->>'direction',coalesce(p_cfdi->>'serie',''),coalesce(p_cfdi->>'folio',''),
      p_cfdi->>'emisor_rfc',p_cfdi->>'emisor_nombre',p_cfdi->>'receptor_rfc',p_cfdi->>'receptor_nombre',
      p_cfdi->>'concepto_principal',coalesce(p_cfdi->>'clave_prod_serv','01010101'),p_cfdi->>'moneda',
      (p_cfdi->>'tipo_cambio')::numeric,(p_cfdi->>'subtotal')::numeric,coalesce((p_cfdi->>'descuento')::numeric,0),
      coalesce((p_cfdi->>'iva_trasladado')::numeric,0),coalesce((p_cfdi->>'isr_retenido')::numeric,0),
      coalesce((p_cfdi->>'iva_retenido')::numeric,0),(p_cfdi->>'total')::numeric,p_cfdi->>'metodo_pago',
      p_cfdi->>'forma_pago',p_cfdi->>'uso_cfdi',p_cfdi->>'uuid_relacionado',p_cfdi->'tax_breakdown',
      p_cfdi->'related_docs',coalesce(p_cfdi->>'xml_raw',''),foreign_doc) RETURNING * INTO doc;
  END IF;
  IF doc.status_sat='CANCELADO' OR doc.tipo_cambio_invalido OR doc.is_foreign_no_cfdi<>foreign_doc
     OR (CASE WHEN supplier THEN upper(doc.receptor_rfc) ELSE upper(doc.emisor_rfc) END)<>own_rfc
     OR doc.direction<>(CASE WHEN supplier THEN 'RECIBIDO' ELSE 'EMITIDO' END)
     OR NOT public.lc_amount_matches(p_event.kind,p_event.data,doc.moneda,doc.total)
     OR (doc.moneda<>'MXN' AND (doc.tipo_cambio IS NULL OR (p_event.data->>'rate') IS NULL
       OR abs(doc.tipo_cambio-(p_event.data->>'rate')::numeric)>0.0001))
     OR (nullif(p_event.data->>'rfc','') IS NOT NULL AND NOT foreign_doc AND
       upper(CASE WHEN supplier THEN doc.emisor_rfc ELSE doc.receptor_rfc END) IS DISTINCT FROM upper(trim(p_event.data->>'rfc')))
     OR (p_event.kind='rep' AND doc.tipo_comprobante<>'P')
     OR (p_event.kind LIKE '%credit' AND doc.tipo_comprobante<>'E')
     OR (p_event.kind IN ('sale','purchase') AND doc.tipo_comprobante NOT IN ('I','T'))
     OR (doc.poliza_id IS NOT NULL AND doc.poliza_id IS DISTINCT FROM p_event.previous_poliza_id)
     OR (nullif(doc.xml_raw,'') IS NOT NULL AND p_event.data->>'xml' IS NOT NULL AND trim(doc.xml_raw)<>trim(p_event.data->>'xml'))
    THEN RAISE EXCEPTION 'LC_DOCUMENT_MISMATCH'; END IF;
  IF p_event.kind='rep' AND p_event.data->>'relatedUuid' IS NOT NULL
    AND upper(doc.uuid_relacionado) IS DISTINCT FROM upper(p_event.data->>'relatedUuid')
    AND NOT EXISTS(SELECT FROM jsonb_array_elements(coalesce(nullif(doc.related_docs,'null'::jsonb),'[]')) x
      WHERE upper(x->>'idDocumento')=upper(p_event.data->>'relatedUuid')) THEN RAISE EXCEPTION 'LC_REP_MISMATCH'; END IF;
  RETURN doc.id;
END $$;
REVOKE ALL ON FUNCTION public.lc_document(public.lc_proposals,jsonb,text) FROM PUBLIC,anon,authenticated;
