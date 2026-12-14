-- Construcción de una inversa exacta de los movimientos del documento en el periodo elegido.
CREATE OR REPLACE FUNCTION public.lc_reverse(p_event public.lc_proposals,p_header jsonb)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  inv text := 'pol_'||gen_random_uuid();
  original text := p_event.previous_poliza_id;
  company text := p_event.company_id;
  movements jsonb;
  fiscal text := upper(p_event.data->>'uuid');
  partial boolean;
  job text;
  original_day date;
  effective_day date;
  posting_day date := left(p_header->>'fecha',10)::date;
BEGIN
  -- Misma fecha civil que lc_ledger. Conservar el bloqueo hasta completar el asiento.
  SELECT (fecha AT TIME ZONE 'America/Mexico_City')::date INTO original_day
    FROM public.polizas WHERE id=original AND company_id=company FOR UPDATE;
  IF NOT FOUND OR EXISTS(SELECT FROM public.polizas WHERE company_id=company AND reversed_poliza_id=original)
    THEN RAISE EXCEPTION 'LC_REVIEW_ORIGINAL'; END IF;
  -- lc_review ya comprueba corte y período. Una baja tardía admite una fecha
  -- posterior abierta, respetando la emisión y el asiento que se revierte.
  IF p_event.data->>'state'='cancelled' AND p_event.data->>'cancelledOn' IS NOT NULL THEN
    IF p_event.data->>'cancelledOn' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
      RAISE EXCEPTION 'LC_REVERSAL_DATE';
    END IF;
    effective_day:=(p_event.data->>'cancelledOn')::date;
  END IF;
  IF posting_day IS NULL OR posting_day < greatest(original_day,(p_event.data->>'date')::date,effective_day)
    THEN RAISE EXCEPTION 'LC_REVERSAL_DATE'; END IF;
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
