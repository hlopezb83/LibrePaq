-- El lote no introduce otra ruta de contabilización. lc_review sigue siendo
-- el único punto de decisión y cualquier excepción revierte el conjunto.
CREATE TABLE public.lc_batch_receipts (
  company_id text NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  actor uuid NOT NULL,
  payload_hash text NOT NULL,
  receipt jsonb NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(company_id,request_id)
);
ALTER TABLE public.lc_batch_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lc_batch_receipts FROM PUBLIC,anon,authenticated,service_role;

-- Usar filas completas y ordenadas incluye columnas nuevas de las reglas sin
-- filtrar datos de otros clientes ni devolver catálogos o documentos al navegador.
CREATE FUNCTION public.lc_batch_catalog(c text,supplier text) RETURNS text
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT encode(sha256(convert_to(jsonb_build_array(
    (SELECT jsonb_agg(t ORDER BY t.key) FROM public.lc_mappings t WHERE t.company_id=c),
    (SELECT jsonb_agg(t ORDER BY t.id) FROM public.accounts t WHERE t.company_id=c),
    (SELECT jsonb_agg(t ORDER BY t.id) FROM public.business_segments t WHERE t.company_id=c),
    (SELECT jsonb_agg(t ORDER BY t.id,t.version) FROM public.lc_classification_rules t WHERE t.company_id=c),
    (SELECT jsonb_agg(t ORDER BY t.id) FROM public.accounting_rules t WHERE t.company_id=c),
    (SELECT jsonb_agg(t ORDER BY t.id) FROM public.third_parties t WHERE t.company_id=c AND upper(trim(t.rfc))=supplier),
    (SELECT to_jsonb(t) FROM public.sat_efos_69b t WHERE t.rfc=supplier)
  )::text,'UTF8')),'hex')
$$;

-- La interfaz solicita la huella antes y después de calcular cada conjunto.
-- El servidor la vuelve a calcular bajo los mismos bloqueos de la aprobación.
CREATE FUNCTION public.lc_batch_fingerprint(p_company text,p_events uuid[]) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
DECLARE
  link public.lc_links;
  e public.lc_proposals;
  d public.cfdi_documents;
  supplier text;
  day0 date;
  scope jsonb;
  current_scope jsonb;
  identities text[]:='{}';
  events jsonb:='[]';
BEGIN
  PERFORM public.lc_reclass_actor(p_company);
  IF coalesce(cardinality(p_events),0) NOT BETWEEN 2 AND 20 OR array_ndims(p_events)<>1
    THEN RAISE EXCEPTION 'LC_BATCH_SIZE'; END IF;
  IF (SELECT count(DISTINCT id) FROM unnest(p_events) ids(id))<>cardinality(p_events)
    THEN RAISE EXCEPTION 'LC_BATCH_DUPLICATE'; END IF;
  SELECT l.* INTO link FROM public.lc_links l JOIN public.companies c ON c.id=l.company_id
    WHERE l.company_id=p_company AND l.active AND upper(trim(c.rfc))=l.rfc;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_NOT_CONNECTED'; END IF;
  FOR e IN SELECT * FROM public.lc_proposals WHERE company_id=p_company AND id=ANY(p_events) ORDER BY id LOOP
    IF e.status<>'pending' OR e.poliza_id IS NOT NULL OR e.previous_poliza_id IS NOT NULL OR e.reviewed_by IS NOT NULL
      OR e.kind NOT IN ('accrual_cost','accrual_income','purchase') OR e.data->>'state' IS DISTINCT FROM 'active'
      OR nullif(trim(e.reason),'') IS NOT NULL OR nullif(e.data->>'issue','') IS NOT NULL
      OR e.data->>'opening'='true' OR e.data->>'foreign'='true' OR e.source LIKE 'opening:%'
      OR coalesce(e.data->>'currency','') NOT IN ('MXN','USD','EUR') OR coalesce((e.data->>'amount')::numeric,0)<=0
      OR e.data->>'cancelledOn' IS NOT NULL OR e.data->>'replacesUuid' IS NOT NULL OR e.data->>'relatedUuid' IS NOT NULL
      OR EXISTS (SELECT FROM jsonb_array_elements(coalesce(nullif(e.data->'allocations','null'),'[]')) x
        WHERE x->>'thirdParty'='true')
      OR EXISTS (SELECT FROM public.lc_proposals p WHERE p.company_id=p_company AND p.kind=e.kind
        AND lower(p.source)=lower(e.source) AND p.id<>e.id AND (p.version>e.version OR p.poliza_id IS NOT NULL))
      THEN RAISE EXCEPTION 'LC_BATCH_UNSAFE'; END IF;
    day0:=(e.data->>'date')::date;
    IF day0 IS NULL OR day0<link.cutoff OR public.is_period_locked(p_company,extract(year FROM day0)::int,extract(month FROM day0)::int)
      OR public.is_period_locked(p_company,extract(year FROM day0)::int,13) THEN RAISE EXCEPTION 'LC_PERIOD_LOCKED'; END IF;
    IF lower(e.source)=ANY(identities) THEN RAISE EXCEPTION 'LC_BATCH_DUPLICATE'; END IF;
    identities:=array_append(identities,lower(e.source));
    current_scope:=jsonb_build_array(e.kind,date_trunc('month',day0::timestamp),e.data->>'currency');
    IF e.kind='purchase' THEN
      supplier:=upper(trim(e.data->>'rfc'));
      current_scope:=current_scope||jsonb_build_array(supplier,e.data->>'thirdParty');
      IF e.data->>'currency'<>'MXN' OR (e.data->>'rate')::numeric IS DISTINCT FROM 1
        OR upper(coalesce(nullif(trim(e.data->>'method'),''),'PPD'))<>'PPD' OR nullif(trim(e.data->>'thirdParty'),'') IS NULL
        OR supplier IS NULL OR supplier !~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$'
        OR supplier IN ('XAXX010101000','XEXX010101000') OR supplier=link.rfc
        OR EXISTS (SELECT FROM public.lc_proposals p WHERE p.company_id=p_company AND p.id<>e.id
          AND p.status<>'superseded' AND (upper(p.data->>'replacesUuid')=upper(e.data->>'uuid')
            OR p.kind='purchase' AND upper(p.data->>'uuid')=upper(e.data->>'uuid')))
        THEN RAISE EXCEPTION 'LC_BATCH_UNSAFE'; END IF;
      SELECT * INTO STRICT d FROM public.cfdi_documents WHERE company_id=p_company AND upper(uuid)=upper(e.data->>'uuid');
      IF d.poliza_id IS NOT NULL OR d.status_sat<>'VIGENTE' OR d.tipo_comprobante<>'I' OR d.metodo_pago<>'PPD'
        OR d.descuento<>0 OR d.iva_retenido<>0 OR d.isr_retenido<>0 OR d.subtotal<=0 OR d.deductible_pct<>100
        OR d.iva_trasladado NOT IN (0,round(d.subtotal*0.16,2)) OR d.total<>d.subtotal+d.iva_trasladado
        OR d.total IS DISTINCT FROM (e.data->>'amount')::numeric OR d.uuid_relacionado IS NOT NULL
        OR d.tipo_cambio_invalido IS TRUE OR coalesce(nullif(d.related_docs,'null'),'[]')<>'[]'
        OR NOT public.lc_fiscal_matches(e.kind,e.source,e.data,link.rfc,d)
        OR xml_is_well_formed_document(d.xml_raw) IS NOT TRUE
        OR upper(d.validacion_efos) IN ('PRESUNTO','DEFINITIVO')
        OR EXISTS (SELECT FROM public.sat_efos_69b t WHERE t.rfc=supplier AND upper(t.situacion) IN ('PRESUNTO','DEFINITIVO'))
        OR EXISTS (SELECT FROM public.third_parties t WHERE t.company_id=p_company AND upper(trim(t.rfc))=supplier
          AND upper(t.estatus_69b) IN ('PRESUNTO','DEFINITIVO'))
        THEN RAISE EXCEPTION 'LC_BATCH_UNSAFE'; END IF;
    END IF;
    IF scope IS NOT NULL AND scope<>current_scope THEN RAISE EXCEPTION 'LC_BATCH_MIXED'; END IF;
    scope:=current_scope;
    events:=events||jsonb_build_array(encode(sha256(convert_to(jsonb_build_array(e,d)::text,'UTF8')),'hex'));
  END LOOP;
  IF jsonb_array_length(events)<>cardinality(p_events) THEN RAISE EXCEPTION 'LC_UNKNOWN_EVENT'; END IF;
  RETURN encode(sha256(convert_to(jsonb_build_array(auth.uid(),p_company,link.org_id,link.rfc,link.cutoff,
    link.linked_at,events,public.lc_batch_catalog(p_company,supplier))::text,'UTF8')),'hex');
EXCEPTION WHEN no_data_found OR too_many_rows THEN RAISE EXCEPTION 'LC_BATCH_UNSAFE';
END $$;

-- Sólo compras simples ya cotejables en Bóveda. Ningún tratamiento nuevo de
-- impuestos: si no se demuestra el desglose exacto, se revisa una por una.
CREATE FUNCTION public.lc_batch_purchase(e public.lc_proposals,h jsonb,lines jsonb) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  c text:=e.company_id;
  d public.cfdi_documents;
  rule_ref jsonb:=h#>'{reclassRules,0}';
  concepts jsonb;
  label text;
  sat text;
  alloc jsonb:=coalesce(nullif(e.data->'allocations','null'),'[]');
  seg text;
  payable text;
  expense text;
  vat text;
  match_count int;
BEGIN
  SELECT * INTO STRICT d FROM public.cfdi_documents WHERE company_id=c AND upper(uuid)=upper(e.data->>'uuid');
  SELECT x.lines INTO concepts FROM public.lc_reclass_xml(d.xml_raw) x;
  label:=upper(trim(concepts#>>'{0,description}'));
  sat:=concepts#>>'{0,satCode}';
  IF h->'reclassRules' IS DISTINCT FROM jsonb_build_array(rule_ref) OR rule_ref IS NULL
    OR upper(h->>'cfdiUuid') IS DISTINCT FROM upper(d.uuid)
    OR jsonb_array_length(concepts) IS DISTINCT FROM 1 OR nullif(label,'') IS NULL
    OR coalesce(sat,'') !~ '^[0-9]{8}$' OR sat='84121603' OR label ~ '(POR CUENTA|COMITENTE)'
    OR (concepts#>>'{0,discount}')::numeric IS DISTINCT FROM 0
    OR (concepts#>>'{0,amount}')::numeric IS DISTINCT FROM d.subtotal
    OR (xpath('/*[local-name()="Comprobante"]/@MetodoPago',xmlparse(document d.xml_raw)))[1]::text IS DISTINCT FROM 'PPD'
    OR upper((xpath('//*[local-name()="TimbreFiscalDigital"]/@UUID',xmlparse(document d.xml_raw)))[1]::text)
      IS DISTINCT FROM upper(d.uuid)
    OR xpath_exists('//*[local-name()="Retencion" or local-name()="CfdiRelacionado" or @Impuesto="003"]',xmlparse(document d.xml_raw))
    OR jsonb_array_length(alloc)>1 OR nullif(alloc#>>'{0,category}','') IS NOT NULL
    OR EXISTS (SELECT FROM public.lc_mappings WHERE company_id=c AND key='category:purchase:'||(e.data->>'category'))
    THEN RAISE EXCEPTION 'LC_BATCH_UNSAFE'; END IF;
  IF jsonb_array_length(alloc)=1 THEN
    SELECT segment_id INTO seg FROM public.lc_mappings WHERE company_id=c AND key IN
      ('segment:'||(alloc#>>'{0,shipmentId}'),'mode:'||(alloc#>>'{0,mode}')) ORDER BY key LIKE 'segment:%' DESC LIMIT 1;
    IF seg IS NULL OR nullif(alloc#>>'{0,shipmentId}','') IS NULL
      OR coalesce((alloc#>>'{0,amount}')::numeric,0) NOT IN (d.subtotal,d.total)
      THEN RAISE EXCEPTION 'LC_BATCH_UNSAFE'; END IF;
  END IF;
  -- No aceptar una elección arbitraria entre dos reglas, aunque coincidan sus cuentas.
  WITH current_rules AS (
    SELECT DISTINCT ON (r.id) r.* FROM public.lc_classification_rules r WHERE r.company_id=c
      ORDER BY r.id,r.version DESC
  )
  SELECT count(*),max(r.target_id) FILTER (WHERE
      r.id::text=rule_ref->>'id' AND r.version::text=rule_ref->>'version' AND r.target_id=rule_ref->>'targetId'
      AND r.rfc=upper(trim(d.emisor_rfc)) AND upper(trim(r.concept))=label)
    INTO match_count,expense FROM current_rules r WHERE r.active AND r.kind='purchase'
      AND r.valid_from<=(e.data->>'date')::date AND (r.valid_to IS NULL OR r.valid_to>=(e.data->>'date')::date)
      AND (r.rfc IS NULL OR r.rfc=upper(trim(d.emisor_rfc))) AND (r.segment_id IS NULL OR r.segment_id=seg)
      AND (r.concept IS NULL OR position(upper(trim(r.concept)) IN label)>0)
      AND (to_jsonb(r)->>'sat_code' IS NULL OR (to_jsonb(r)->>'sat_code'=sat AND upper(trim(r.concept))=label));
  IF match_count<>1 OR expense IS NULL THEN RAISE EXCEPTION 'LC_BATCH_UNSAFE'; END IF;
  payable:=public.lc_opening_account(c,e.kind,e.data->>'thirdParty',e.data->>'rfc');
  PERFORM 1 FROM public.accounts WHERE company_id=c AND id=payable AND is_affectable AND type='PASIVO' AND currency='MXN';
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_BATCH_UNSAFE'; END IF;
  IF d.iva_trasladado>0 THEN
    SELECT id INTO vat FROM public.accounts WHERE company_id=c AND code='119-01-001'
      AND type='ACTIVO' AND currency='MXN' AND is_affectable;
    IF vat IS NULL THEN RAISE EXCEPTION 'LC_BATCH_UNSAFE'; END IF;
  END IF;
  IF jsonb_array_length(lines)<>2+(CASE WHEN vat IS NULL THEN 0 ELSE 1 END)
    OR NOT EXISTS (SELECT FROM jsonb_array_elements(lines) m WHERE m->>'accountId'=expense
      AND m->'reclassRule'=rule_ref AND (m->>'cargo')::numeric=d.subtotal
      AND m->>'businessSegmentId' IS NOT DISTINCT FROM seg AND m->>'shipmentId' IS NOT DISTINCT FROM alloc#>>'{0,shipmentId}')
    OR NOT EXISTS (SELECT FROM jsonb_array_elements(lines) m WHERE m->>'accountId'=payable AND (m->>'abono')::numeric=d.total)
    OR (vat IS NOT NULL AND NOT EXISTS (SELECT FROM jsonb_array_elements(lines) m
      WHERE m->>'accountId'=vat AND (m->>'cargo')::numeric=d.iva_trasladado))
    OR EXISTS (SELECT FROM jsonb_array_elements(lines) m WHERE
      (m->>'accountId'<>expense AND (m->>'shipmentId' IS NOT NULL OR m->>'businessSegmentId' IS NOT NULL OR m ? 'reclassRule'))
      OR coalesce((m->>'cargoMe')::numeric,0)<>0 OR coalesce((m->>'abonoMe')::numeric,0)<>0)
    THEN RAISE EXCEPTION 'LC_BATCH_UNSAFE'; END IF;
END $$;

CREATE FUNCTION public.lc_review_batch(p_company text,p_request uuid,p_fingerprint text,p_items jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
DECLARE
  prior public.lc_batch_receipts;
  payload text;
  ids uuid[];
  e public.lc_proposals;
  supplier text;
  catalog_hash text;
  entry jsonb;
  h jsonb;
  lines jsonb;
  side jsonb;
  expected jsonb;
  ack jsonb;
  results jsonb:='[]';
BEGIN
  PERFORM public.lc_reclass_actor(p_company,true);
  IF p_request IS NULL OR coalesce(p_fingerprint,'') !~ '^[0-9a-f]{64}$'
    OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'LC_BATCH_UNSAFE'; END IF;
  IF jsonb_array_length(p_items) NOT BETWEEN 2 AND 20 THEN RAISE EXCEPTION 'LC_BATCH_SIZE'; END IF;
  PERFORM 1 FROM public.lc_links l JOIN public.companies c ON c.id=l.company_id AND upper(trim(c.rfc))=l.rfc
    WHERE l.company_id=p_company AND l.active FOR UPDATE OF l;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_NOT_CONNECTED'; END IF;

  -- Recuperar el acuse aunque las propuestas ya no estén pendientes. Nunca
  -- ejecutar de nuevo ni entregar un acuse a otro contador o para otra carga.
  payload:=encode(sha256(convert_to(jsonb_build_array(p_fingerprint,p_items)::text,'UTF8')),'hex');
  SELECT * INTO prior FROM public.lc_batch_receipts WHERE company_id=p_company AND request_id=p_request;
  IF FOUND THEN
    IF prior.actor<>auth.uid() OR prior.payload_hash<>payload THEN RAISE EXCEPTION 'LC_BATCH_CONFLICT'; END IF;
    RETURN prior.receipt;
  END IF;

  SELECT array_agg((v->>'id')::uuid) INTO ids FROM jsonb_array_elements(p_items) v;
  PERFORM 1 FROM public.lc_proposals WHERE company_id=p_company AND id=ANY(ids) ORDER BY id FOR UPDATE;
  SELECT upper(trim(data->>'rfc')) INTO supplier FROM public.lc_proposals
    WHERE company_id=p_company AND id=ANY(ids) AND kind='purchase' LIMIT 1;
  IF supplier IS NOT NULL THEN
    PERFORM 1 FROM public.cfdi_documents d WHERE d.company_id=p_company AND upper(d.uuid) IN
      (SELECT upper(data->>'uuid') FROM public.lc_proposals WHERE company_id=p_company AND id=ANY(ids))
      ORDER BY d.id FOR UPDATE;
  END IF;
  -- La misma empresa comparte un bloqueo con lc_reclass_rule y el cierre.
  -- La segunda lectura del catálogo cubre también inserciones durante el lote.
  catalog_hash:=public.lc_batch_catalog(p_company,supplier);
  IF public.lc_batch_fingerprint(p_company,ids) IS DISTINCT FROM p_fingerprint
    THEN RAISE EXCEPTION 'LC_BATCH_STALE'; END IF;

  FOR entry IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    SELECT * INTO STRICT e FROM public.lc_proposals WHERE id=(entry->>'id')::uuid AND company_id=p_company;
    h:=entry->'poliza';
    lines:=entry->'movements';
    IF jsonb_typeof(h) IS DISTINCT FROM 'object' OR jsonb_typeof(lines) IS DISTINCT FROM 'array'
      OR nullif(entry->'cfdi','null') IS NOT NULL OR h->>'tipo' IS DISTINCT FROM 'DIARIO'
      OR h ?| ARRAY['openingVerified','openingSourceAmount','repUuid','supplierBatchId','evidenceOnly','foreignSupplierId']
      OR coalesce(h->>'fecha','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      OR left(h->>'fecha',7) IS DISTINCT FROM left(e.data->>'date',7)
      OR (h ? 'reviewStatus' AND h->>'reviewStatus' IS DISTINCT FROM 'APROBADA')
      OR (h ? 'periodo' AND (h->>'periodo')::int IS DISTINCT FROM extract(month FROM (h->>'fecha')::date))
      OR (h ? 'ejercicio' AND (h->>'ejercicio')::int IS DISTINCT FROM extract(year FROM (h->>'fecha')::date))
      THEN RAISE EXCEPTION 'LC_BATCH_UNSAFE'; END IF;
    IF jsonb_array_length(lines)<2 THEN RAISE EXCEPTION 'LC_BATCH_UNSAFE'; END IF;
    IF e.kind='purchase' THEN
      PERFORM public.lc_batch_purchase(e,h,lines);
    ELSIF h ?| ARRAY['reclassRules','cfdiUuid'] OR EXISTS (
      SELECT FROM jsonb_array_elements(lines) m WHERE m ? 'reclassRule' OR m->>'cfdiUuid' IS NOT NULL
    ) THEN RAISE EXCEPTION 'LC_BATCH_UNSAFE'; END IF;

    SELECT jsonb_build_array(
      array_agg(DISTINCT m->>'accountId' ORDER BY m->>'accountId') FILTER (WHERE (m->>'cargo')::numeric>0),
      array_agg(DISTINCT m->>'accountId' ORDER BY m->>'accountId') FILTER (WHERE (m->>'abono')::numeric>0),
      h->'reclassRules') INTO side FROM jsonb_array_elements(lines) m;
    IF expected IS NOT NULL AND side<>expected THEN RAISE EXCEPTION 'LC_BATCH_MIXED'; END IF;
    expected:=side;
    ack:=public.lc_review(p_company,e.id,'approve',NULL,h,lines,NULL);
    IF ack->>'status' IS DISTINCT FROM 'approved' OR nullif(ack->>'poliza_id','') IS NULL
      OR ack->>'reverse_id' IS NOT NULL THEN RAISE EXCEPTION 'LC_BATCH_STALE'; END IF;
    results:=results||jsonb_build_array(jsonb_build_object('id',e.id,'status','approved','poliza_id',ack->>'poliza_id'));
  END LOOP;
  IF public.lc_batch_catalog(p_company,supplier) IS DISTINCT FROM catalog_hash THEN RAISE EXCEPTION 'LC_BATCH_STALE'; END IF;
  PERFORM public.lc_reclass_actor(p_company);
  ack:=jsonb_build_object('requestId',p_request,'count',jsonb_array_length(results),'results',results);
  INSERT INTO public.lc_batch_receipts(company_id,request_id,actor,payload_hash,receipt)
    VALUES(p_company,p_request,auth.uid(),payload,ack);
  RETURN ack;
END $$;

REVOKE ALL ON FUNCTION public.lc_batch_catalog(text,text),public.lc_batch_purchase(public.lc_proposals,jsonb,jsonb),
  public.lc_batch_fingerprint(text,uuid[]),public.lc_review_batch(text,uuid,text,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.lc_batch_fingerprint(text,uuid[]),public.lc_review_batch(text,uuid,text,jsonb)
  TO authenticated;
NOTIFY pgrst,'reload schema';
