-- Extiende lc_review (09) tras comprobar permisos, empresa, versión y periodo.
-- Validar antes de revertir, insertar una póliza o vincular un REP como evidencia.
CREATE OR REPLACE FUNCTION public.lc_review(p_company text,p_event uuid,p_action text,p_reason text,
  p_poliza jsonb,p_movements jsonb,p_cfdi jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  item public.lc_proposals;
  link public.lc_links;
  header jsonb;
  movements jsonb;
  day date;
  period integer;
  yr integer;
  document_id text;
  document_uuid text;
  new_id text;
  reverse_id text;
  evidence boolean := coalesce((p_poliza->>'evidenceOnly')::boolean,false);
  opening boolean;
  cancelled boolean;
  source_amount numeric;
  source_balance numeric;
  account text;
  opening_account text;
  bank_day date;
  bank_difference numeric;
  bank_posted numeric;
  posted numeric;
  supplier_rep boolean;
  ack jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_company_role(p_company,'CONTADOR') THEN
    RAISE EXCEPTION 'LC_FORBIDDEN';
  END IF;
  SELECT l.* INTO link FROM public.lc_links l JOIN public.companies c ON c.id=l.company_id
    AND upper(trim(c.rfc))=l.rfc WHERE l.company_id=p_company AND l.active FOR UPDATE OF l;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_NOT_CONNECTED'; END IF;
  SELECT * INTO item FROM public.lc_proposals WHERE id=p_event AND company_id=p_company FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_UNKNOWN_EVENT'; END IF;
  IF item.status IN ('approved','linked','rejected') THEN
    RETURN jsonb_build_object('status',item.status,'poliza_id',item.poliza_id);
  END IF;
  IF item.status NOT IN ('pending','blocked') THEN RAISE EXCEPTION 'LC_OUTDATED'; END IF;
  IF p_action='reject' AND nullif(trim(p_reason),'') IS NOT NULL THEN
    UPDATE public.lc_proposals SET status='rejected',reviewed_by=auth.uid(),reason=left(p_reason,500) WHERE id=p_event;
    RETURN jsonb_build_object('status','rejected');
  END IF;
  supplier_rep:=item.kind='rep' AND item.source LIKE 'supplier:%' AND nullif(p_poliza->>'repUuid','') IS NOT NULL;
  IF p_action IS DISTINCT FROM 'approve' OR p_poliza IS NULL OR (item.status='blocked' AND NOT supplier_rep)
    THEN RAISE EXCEPTION 'LC_REVIEW_BLOCKED'; END IF;
  cancelled:=item.data->>'state'='cancelled';
  opening:=coalesce((item.data->>'opening')::boolean,false);
  day:=left(p_poliza->>'fecha',10)::date;
  yr:=extract(year FROM day)::integer;
  period:=extract(month FROM day)::integer;
  IF day IS NULL OR day<link.cutoff OR public.is_period_locked(p_company,yr,period) THEN RAISE EXCEPTION 'LC_PERIOD_LOCKED'; END IF;
  IF item.source LIKE 'opening:%' AND NOT cancelled AND NOT opening THEN RAISE EXCEPTION 'LC_VERIFY_BANK'; END IF;
  IF cancelled AND item.kind='payment' AND item.source NOT LIKE 'bank:%' AND item.source NOT LIKE 'opening:%'
    AND nullif(item.data->>'cancelledOn','') IS NULL THEN
    RAISE EXCEPTION 'LC_REVERSAL_DATE_MISSING';
  END IF;
  IF NOT cancelled AND NOT opening THEN
    -- El REP del proveedor se identifica con el propio pago. En el emitido, date
    -- conserva el timbrado y sirve como límite conservador en eventos anteriores.
    IF item.kind='rep' AND day<coalesce(
      CASE WHEN item.source NOT LIKE 'supplier:%' THEN (item.data->>'paymentOn')::date END,
      (item.data->>'date')::date) THEN RAISE EXCEPTION 'LC_DATE_MISMATCH'; END IF;
    IF item.kind IN ('accrual_income','accrual_cost') AND day<(item.data->>'date')::date
      THEN RAISE EXCEPTION 'LC_DATE_MISMATCH'; END IF;
    IF item.source LIKE 'bank:%' AND item.kind IN ('receipt','payment')
      AND item.data->>'category'='banco_sin_aplicacion'
      AND day<greatest((item.data->>'date')::date,(item.data->>'reclassifiedOn')::date)
      THEN RAISE EXCEPTION 'LC_DATE_MISMATCH'; END IF;
  END IF;
  IF NOT opening AND NOT cancelled AND item.previous_poliza_id IS NULL AND day<>(item.data->>'date')::date
    AND NOT (item.source LIKE 'bank:%' AND item.kind IN ('receipt','payment')
      AND coalesce(item.data->>'category','')='banco_sin_aplicacion'
      AND item.source='bank:'||coalesce(item.data->>'support','') AND day>(item.data->>'date')::date)
    AND item.kind NOT IN ('accrual_cost','accrual_income','rep') THEN RAISE EXCEPTION 'LC_DATE_MISMATCH'; END IF;
  IF coalesce(p_poliza->>'tipo','') NOT IN ('DIARIO','INGRESO','EGRESO') THEN RAISE EXCEPTION 'LC_INVALID_TYPE'; END IF;
  header:=jsonb_build_object('fecha',day::text||'T12:00:00-06:00','ejercicio',yr,'periodo',period,
    'tipo',p_poliza->>'tipo','concepto',coalesce(p_poliza->>'concepto',item.data->>'reference'),'origin','LIBRECARGA',
    'reviewStatus','APROBADA','systemJobKey','LIBRECARGA:'||p_event);
  IF item.previous_poliza_id IS NOT NULL THEN
    reverse_id:=public.lc_reverse(item,header);
  END IF;
  IF cancelled THEN
    IF reverse_id IS NULL THEN RAISE EXCEPTION 'LC_REVIEW_ORIGINAL'; END IF;
    new_id:=reverse_id;
  ELSE
    IF opening THEN
      IF (p_poliza->>'openingVerified')::boolean IS DISTINCT FROM true THEN RAISE EXCEPTION 'LC_VERIFY_OPENING'; END IF;
      source_amount:=(p_poliza->>'openingSourceAmount')::numeric;
      SELECT sum(round((m->>'cargo')::numeric,2)) INTO posted FROM jsonb_array_elements(p_movements) m;
      IF item.source LIKE 'opening:%' THEN
        SELECT account_id INTO account FROM public.lc_mappings WHERE company_id=p_company AND key='bank:'||(item.data->>'bankId');
        SELECT account_id INTO opening_account FROM public.lc_mappings WHERE company_id=p_company AND key='role:opening';
        bank_day:=greatest(link.cutoff,(item.data->>'date')::date);
        source_balance:=public.lc_bank_baseline(p_company,account,bank_day,item.source);
        bank_difference:=round((item.data->>'openAmount')::numeric*(item.data->>'rate')::numeric,2)
          * CASE WHEN item.kind='payment' THEN -1 ELSE 1 END - source_balance;
        SELECT coalesce(sum(round((m->>'cargo')::numeric,2)-round((m->>'abono')::numeric,2))
          FILTER (WHERE m->>'accountId'=account),0) INTO bank_posted FROM jsonb_array_elements(p_movements) m;
        IF day<bank_day OR source_balance IS NULL OR bank_difference IS NULL
          OR source_balance IS DISTINCT FROM (item.data->>'existingBalance')::numeric
          OR (item.data ? 'openingAccount' AND item.data->>'openingAccount' IS DISTINCT FROM account)
          OR bank_posted IS DISTINCT FROM bank_difference OR abs(bank_difference)<>coalesce(posted,0)
          OR evidence IS DISTINCT FROM (bank_difference=0)
          OR (NOT evidence AND (opening_account IS NULL OR account=opening_account OR EXISTS (
            SELECT FROM jsonb_array_elements(p_movements) m WHERE m->>'accountId' NOT IN (account,opening_account))))
          THEN RAISE EXCEPTION 'LC_VERIFY_BANK'; END IF;
      ELSIF NOT evidence AND (source_amount IS NULL OR source_amount<=0 OR source_amount>(item.data->>'openAmount')::numeric
        OR round(source_amount*(item.data->>'rate')::numeric,2) IS DISTINCT FROM posted)
        THEN RAISE EXCEPTION 'LC_VERIFY_OPENING'; END IF;
      IF EXISTS (SELECT FROM public.cfdi_documents WHERE company_id=p_company AND upper(uuid)=upper(item.data->>'uuid')
        AND poliza_id IS NOT NULL AND poliza_id IS DISTINCT FROM item.previous_poliza_id) THEN RAISE EXCEPTION 'LC_ALREADY_POSTED'; END IF;
    ELSIF item.kind IN ('sale','purchase','sale_credit','purchase_credit','rep') THEN
      IF supplier_rep THEN item.data:=public.lc_supplier_rep_scope(item,p_poliza); END IF;
      document_id:=public.lc_document(item,p_cfdi,p_poliza->>'repUuid');
      SELECT uuid INTO document_uuid FROM public.cfdi_documents WHERE id=document_id AND company_id=p_company;
    END IF;
    IF evidence THEN
      IF jsonb_array_length(p_movements)<>0 OR (NOT opening AND item.kind<>'rep' AND NOT EXISTS(
        SELECT FROM public.cfdi_documents WHERE id=document_id AND tipo_comprobante='T'))
        THEN RAISE EXCEPTION 'LC_EVIDENCE_ONLY'; END IF;
    ELSE
      IF jsonb_typeof(p_movements) IS DISTINCT FROM 'array' OR jsonb_array_length(p_movements)<2 THEN RAISE EXCEPTION 'LC_MOVEMENTS'; END IF;
      IF item.kind IN ('accrual_income','accrual_cost','insurance','commission','commission_payment')
        AND (SELECT sum(round((m->>'cargo')::numeric,2)) FROM jsonb_array_elements(p_movements) m)
          IS DISTINCT FROM round((item.data->>'amount')::numeric*(item.data->>'rate')::numeric,2)
        THEN RAISE EXCEPTION 'LC_TOTAL_MISMATCH'; END IF;
      IF EXISTS (SELECT FROM jsonb_array_elements(p_movements) m WHERE
        coalesce((m->>'cargo')::numeric,-1)<0 OR coalesce((m->>'abono')::numeric,-1)<0 OR
        ((m->>'cargo')::numeric>0) IS NOT DISTINCT FROM ((m->>'abono')::numeric>0)
        OR (m->>'businessSegmentId' IS NOT NULL AND NOT EXISTS(SELECT FROM public.business_segments s
          WHERE s.id=m->>'businessSegmentId' AND s.company_id=p_company AND s.is_active))
        OR (m->>'shipmentId' IS NOT NULL AND NOT EXISTS(SELECT FROM jsonb_array_elements(item.data->'allocations') x
          WHERE x->>'shipmentId'=m->>'shipmentId'))) THEN RAISE EXCEPTION 'LC_INVALID_MOVEMENT'; END IF;
      new_id:='pol_'||gen_random_uuid();
      SELECT jsonb_agg((m - ARRAY['accountCode','accountName','account_code','account_name','cfdi_uuid','business_segment_id'])
          ||jsonb_build_object('id',new_id||':'||n,'cfdiUuid',document_uuid) ORDER BY n)
        INTO movements FROM jsonb_array_elements(p_movements) WITH ORDINALITY AS list(m,n);
      IF document_id IS NOT NULL AND reverse_id IS NOT NULL THEN
        UPDATE public.cfdi_documents SET poliza_id=NULL WHERE company_id=p_company AND id=document_id AND poliza_id=item.previous_poliza_id;
      END IF;
      ack:=public.upsert_poliza_atomic(p_company,header||jsonb_build_object('id',new_id,'cfdiUuid',document_uuid),
        movements,ARRAY[]::text[],CASE WHEN document_id IS NULL THEN NULL ELSE ARRAY[document_id] END,NULL);
      UPDATE public.polizas SET approved_at=now(),approved_by=auth.uid()::text WHERE id=new_id AND company_id=p_company;
      INSERT INTO public.lc_foreign_currency(movement_id,company_id,currency)
        SELECT m->>'id',p_company,m->>'monedaOrigen' FROM jsonb_array_elements(movements) m
        WHERE m->>'monedaOrigen' IS NOT NULL;
      INSERT INTO public.lc_shipments(movement_id,company_id,event_id,shipment_id,reference,mode)
        SELECT m->>'id',p_company,p_event,x->>'shipmentId',x->>'reference',x->>'mode'
        FROM jsonb_array_elements(movements) m CROSS JOIN LATERAL (
          SELECT value AS x FROM jsonb_array_elements(item.data->'allocations') WHERE value->>'shipmentId'=m->>'shipmentId' LIMIT 1
        ) a;
    END IF;
  END IF;
  UPDATE public.lc_proposals SET status=CASE WHEN evidence AND NOT cancelled THEN 'linked' ELSE 'approved' END,
    reviewed_by=auth.uid(),reason=nullif(left(p_reason,500),''),poliza_id=new_id
    WHERE id=p_event RETURNING * INTO item;
  IF supplier_rep AND NOT cancelled THEN PERFORM public.lc_supplier_rep_link(item); END IF;
  RETURN jsonb_build_object('status',item.status,'poliza_id',new_id,'folio',ack->'folio','reverse_id',reverse_id);
END $$;
REVOKE ALL ON FUNCTION public.lc_review(text,uuid,text,text,jsonb,jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.lc_review(text,uuid,text,text,jsonb,jsonb,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
