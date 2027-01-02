-- Evidencia documental explícita de LibreCarga. La recepción no modifica la cola,
-- no crea pólizas y no incorpora ni concilia estados de cuenta.
CREATE TABLE public.lc_reconciliation_dossiers (
  company_id text NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  shipment_id uuid NOT NULL,
  reference text NOT NULL,
  captured_at timestamptz NOT NULL,
  evidence jsonb NOT NULL,
  PRIMARY KEY (company_id, shipment_id)
);
CREATE INDEX lc_reconciliation_dossiers_reference
  ON public.lc_reconciliation_dossiers(company_id, reference);
ALTER TABLE public.lc_reconciliation_dossiers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lc_reconciliation_dossiers FROM PUBLIC,anon,authenticated,service_role,authenticator;

CREATE FUNCTION public.lc_store_reconciliation_dossier(p_hash text,p_org uuid,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $fn$
DECLARE
  link public.lc_links;
  old public.lc_reconciliation_dossiers;
  capture timestamptz;
  shipment uuid;
  ref text;
  items jsonb;
  apps jsonb;
  nonce_pattern constant text:='^[a-fA-F0-9]{8}(-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$';
  amount_pattern constant text:='^[0-9]{1,14}(\.[0-9]{1,6})?$';
  rate_pattern constant text:='^[0-9]{1,14}(\.[0-9]{1,8})?$';
BEGIN
  IF jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR octet_length(p_data::text)>200000
    OR p_data-ARRAY['org','shipmentId','reference','capturedAt','documents','applications']<>'{}'
    OR p_data->>'org' IS DISTINCT FROM p_org::text
    OR coalesce(p_data->>'shipmentId','')!~nonce_pattern
    OR coalesce(p_data->>'reference','')!~'^[A-Za-z0-9][A-Za-z0-9_-]{0,59}$'
    OR coalesce(p_data->>'capturedAt','')!~'^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$'
    OR jsonb_typeof(p_data->'documents') IS DISTINCT FROM 'array'
    OR jsonb_typeof(p_data->'applications') IS DISTINCT FROM 'array'
    THEN RAISE EXCEPTION 'LC_DOSSIER_INPUT'; END IF;
  capture:=(p_data->>'capturedAt')::timestamptz;
  shipment:=(p_data->>'shipmentId')::uuid;
  ref:=upper(p_data->>'reference');
  items:=p_data->'documents';
  apps:=p_data->'applications';
  IF capture<now()-interval '1 hour' OR capture>now()+interval '1 minute'
    OR jsonb_array_length(items)>100 OR jsonb_array_length(apps)>200
    THEN RAISE EXCEPTION 'LC_DOSSIER_INPUT'; END IF;
  IF EXISTS (SELECT FROM jsonb_array_elements(items) d WHERE
    jsonb_typeof(d)<>'object' OR d-ARRAY['kind','sourceId','eventId','version','uuid','reference','date','currency','amount','relatedUuid']<>'{}'
    OR coalesce(d->>'kind','') NOT IN ('sale','purchase','sale_credit','purchase_credit','rep','receipt','payment')
    OR coalesce(d->>'sourceId','')!~nonce_pattern
    OR (d->>'eventId' IS NULL)<>(d->>'version' IS NULL)
    OR (d->>'eventId' IS NOT NULL AND (d->>'eventId'!~nonce_pattern OR d->>'version'!~'^[1-9][0-9]{0,14}$'
       OR jsonb_typeof(d->'version')<>'number'))
    OR (d->>'uuid' IS NOT NULL AND d->>'uuid'!~nonce_pattern)
    OR (d->>'relatedUuid' IS NOT NULL AND d->>'relatedUuid'!~nonce_pattern)
    OR (d->>'reference' IS NOT NULL AND (jsonb_typeof(d->'reference')<>'string' OR length(d->>'reference')>80
       OR d->>'reference'~'[[:cntrl:]]'))
    OR coalesce(d->>'date','')!~'^\d{4}-\d{2}-\d{2}$' OR (d->>'date')::date::text<>d->>'date'
    OR coalesce(d->>'currency','') NOT IN ('MXN','USD','EUR','XXX')
    OR (d->>'amount' IS NOT NULL AND (jsonb_typeof(d->'amount')<>'string' OR d->>'amount'!~amount_pattern))
  ) OR EXISTS (SELECT FROM jsonb_array_elements(items) d GROUP BY d->>'kind',lower(d->>'sourceId'),upper(d->>'relatedUuid') HAVING count(*)>1)
    THEN RAISE EXCEPTION 'LC_DOSSIER_INPUT'; END IF;
  IF EXISTS (SELECT FROM jsonb_array_elements(apps) a WHERE
    jsonb_typeof(a)<>'object' OR a-ARRAY['id','statementId','statementVersion','lineId','bankId','movementId','documentUuid','paymentId','direction','date','currency','amount','rate']<>'{}'
    OR coalesce(a->>'id','')!~nonce_pattern OR coalesce(a->>'statementId','')!~nonce_pattern
    OR coalesce(a->>'lineId','')!~nonce_pattern OR coalesce(a->>'bankId','')!~nonce_pattern
    OR coalesce(a->>'movementId','')!~nonce_pattern OR coalesce(a->>'documentUuid','')!~nonce_pattern
    OR coalesce(a->>'paymentId','')!~nonce_pattern
    OR coalesce(a->>'statementVersion','')!~'^[1-9][0-9]{0,8}$'
    OR jsonb_typeof(a->'statementVersion') IS DISTINCT FROM 'number'
    OR coalesce(a->>'direction','') NOT IN ('deposit','withdrawal')
    OR coalesce(a->>'date','')!~'^\d{4}-\d{2}-\d{2}$' OR (a->>'date')::date::text<>a->>'date'
    OR coalesce(a->>'currency','') NOT IN ('MXN','USD')
    OR coalesce(a->>'amount','')!~amount_pattern OR jsonb_typeof(a->'amount') IS DISTINCT FROM 'string' OR (a->>'amount')::numeric<=0
    OR (a->>'rate' IS NOT NULL AND (a->>'rate'!~rate_pattern OR jsonb_typeof(a->'rate')<>'string' OR (a->>'rate')::numeric<=0))
    OR NOT EXISTS (SELECT FROM jsonb_array_elements(items) d
       WHERE upper(d->>'uuid')=upper(a->>'documentUuid'))
  ) OR EXISTS (SELECT FROM jsonb_array_elements(apps) a
       GROUP BY lower(a->>'id'),lower(a->>'paymentId'),upper(a->>'documentUuid') HAVING count(*)>1)
    THEN RAISE EXCEPTION 'LC_DOSSIER_INPUT'; END IF;

  link:=public.lc_lock_delivery(p_hash,p_org);
  IF link.receive_suspended OR link.source_suspended THEN RAISE EXCEPTION 'LC_SUSPENDED'; END IF;
  SELECT * INTO old FROM public.lc_reconciliation_dossiers d
    WHERE d.company_id=link.company_id AND d.shipment_id=shipment;
  IF FOUND AND (old.captured_at>capture OR (old.captured_at=capture AND old.evidence IS DISTINCT FROM p_data))
    THEN RAISE EXCEPTION 'LC_DOSSIER_STALE'; END IF;
  INSERT INTO public.lc_reconciliation_dossiers(company_id,shipment_id,reference,captured_at,evidence)
    VALUES (link.company_id,shipment,ref,capture,p_data)
    ON CONFLICT(company_id,shipment_id) DO UPDATE
    SET reference=excluded.reference,captured_at=excluded.captured_at,evidence=excluded.evidence
    WHERE lc_reconciliation_dossiers.captured_at<excluded.captured_at;
  RETURN jsonb_build_object('shipmentId',shipment,'capturedAt',p_data->>'capturedAt',
    'documents',jsonb_array_length(items),'applications',jsonb_array_length(apps));
EXCEPTION WHEN data_exception THEN RAISE EXCEPTION 'LC_DOSSIER_INPUT';
END $fn$;

CREATE FUNCTION public.lc_reconciliation_dossier_read(c text,p_lookup text)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $fn$
DECLARE
  record_ public.lc_reconciliation_dossiers;
  link public.lc_links;
  docs jsonb;
  apps jsonb;
BEGIN
  IF coalesce(p_lookup,'')!~'^[A-Za-z0-9][A-Za-z0-9_-]{0,59}$'
    THEN RAISE EXCEPTION 'LC_DOSSIER_INPUT'; END IF;
  SELECT l.* INTO link FROM public.lc_links l JOIN public.companies co ON co.id=l.company_id
    WHERE l.company_id=c AND l.active AND co.librecarga_enabled AND upper(trim(co.rfc))=l.rfc;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_NOT_CONNECTED'; END IF;
  SELECT d.* INTO record_ FROM public.lc_reconciliation_dossiers d
    WHERE d.company_id=c AND d.evidence->>'org'=link.org_id::text
      AND (d.shipment_id::text=lower(p_lookup) OR d.reference=upper(p_lookup))
  ORDER BY (d.shipment_id::text=lower(p_lookup)) DESC,d.captured_at DESC,d.shipment_id LIMIT 1;
  IF NOT FOUND THEN RETURN jsonb_build_object('view','shipment_dossier','company',c,'found',false); END IF;
  IF p_lookup !~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' AND
    (SELECT count(*) FROM public.lc_reconciliation_dossiers d WHERE d.company_id=c
       AND d.evidence->>'org'=link.org_id::text AND d.reference=upper(p_lookup))>1
    THEN RAISE EXCEPTION 'LC_DOSSIER_AMBIGUOUS'; END IF;

  SELECT coalesce(jsonb_agg(d.item || jsonb_build_object(
    'ack',CASE WHEN p.id IS NULL THEN NULL ELSE
      jsonb_build_object('eventId',p.id,'version',p.version,'status',p.status,'journalId',CASE WHEN p.poliza_id=j.id THEN j.id END,'asOf',p.updated_at)
    END,
    'vaultStatus',CASE WHEN v.copies=1 AND v.type_matches THEN v.sat_status END,
    'vaultUnique',coalesce(v.copies=1 AND v.type_matches,false),
    'journal',CASE WHEN j.id IS NOT NULL THEN jsonb_build_object(
      'journalId',j.id,'type',j.tipo,'folio',j.folio,'year',j.ejercicio,'month',j.periodo,
      'approved',public.lc_posted(c,j.id,d.item->>'uuid'),
      'temporary',EXISTS(SELECT FROM public.poliza_movements m WHERE m.poliza_id=j.id AND m.account_code='999-99-999'))
    END,
    'journalConflict',p.poliza_id IS NOT NULL AND v.poliza_id IS NOT NULL AND p.poliza_id<>v.poliza_id
  ) ORDER BY d.item->>'date', d.position),'[]') INTO docs
  FROM jsonb_array_elements(record_.evidence->'documents') WITH ORDINALITY d(item,position)
  LEFT JOIN public.lc_proposals p ON p.company_id=c AND p.id=(d.item->>'eventId')::uuid
    AND p.version=(d.item->>'version')::bigint AND p.kind=d.item->>'kind'
    AND (p.source=lower(d.item->>'sourceId') OR (p.kind IN ('rep','receipt','payment') AND p.source='lot:'||lower(d.item->>'sourceId')))
    AND upper(p.data->>'uuid') IS NOT DISTINCT FROM upper(d.item->>'uuid')
    AND (d.item->>'relatedUuid' IS NULL OR upper(p.data->>'relatedUuid')=upper(d.item->>'relatedUuid')
      OR (p.kind='rep' AND p.source LIKE 'lot:%' AND d.item->>'uuid' IS NOT NULL))
  LEFT JOIN LATERAL (
    SELECT count(*) OVER() copies,x.status_sat AS sat_status,x.poliza_id,
      CASE d.item->>'kind'
        WHEN 'sale' THEN x.tipo_comprobante='I' AND x.direction='EMITIDO'
        WHEN 'purchase' THEN x.tipo_comprobante='I' AND x.direction='RECIBIDO'
        WHEN 'sale_credit' THEN x.tipo_comprobante='E' AND x.direction='EMITIDO'
        WHEN 'purchase_credit' THEN x.tipo_comprobante='E' AND x.direction='RECIBIDO'
        WHEN 'rep' THEN x.tipo_comprobante='P' ELSE false END AS type_matches
      FROM public.cfdi_documents x
      WHERE x.company_id=c AND upper(x.uuid)=upper(d.item->>'uuid')
    ORDER BY x.id LIMIT 1
  ) v ON true
  LEFT JOIN public.polizas j ON j.company_id=c AND j.id=coalesce(CASE WHEN p.status IN ('approved','linked') THEN p.poliza_id END,CASE WHEN v.copies=1 AND v.type_matches THEN v.poliza_id END)
    AND NOT (p.poliza_id IS NOT NULL AND v.poliza_id IS NOT NULL AND p.poliza_id<>v.poliza_id);

  SELECT coalesce(jsonb_agg(a.item || jsonb_build_object(
    'bank',jsonb_build_object('version',s.version,'status',CASE
      WHEN s.statement_id IS NULL THEN 'missing'
      WHEN s.version<>(a.item->>'statementVersion')::int THEN 'outdated'
      WHEN s.payload->>'status' IS DISTINCT FROM 'verified' THEN 'unverified'
      WHEN l.item IS NULL THEN 'unconfirmed'
      WHEN b.id IS NULL THEN 'not_incorporated'
      ELSE 'incorporated' END,
    'lineId',b.id,'accountId',b.account_id,
    'hasLedgerMatch',coalesce(b.matched_movement_id IS NOT NULL OR EXISTS (
      SELECT FROM public.bank_statement_matches m WHERE m.company_id=c AND m.bank_line_id=b.id),false)
  )) ORDER BY a.item->>'date',a.position),'[]') INTO apps
  FROM jsonb_array_elements(record_.evidence->'applications') WITH ORDINALITY a(item,position)
  LEFT JOIN LATERAL (
    SELECT s.statement_id,s.version,s.payload,s.document_only
    FROM public.erp27_bank_evidence s
    WHERE s.company_id=c AND s.statement_id=(a.item->>'statementId')::uuid
    ORDER BY s.version DESC LIMIT 1
  ) s ON true
  LEFT JOIN LATERAL (
    SELECT item FROM jsonb_array_elements(CASE WHEN jsonb_typeof(s.payload->'lines')='array' THEN s.payload->'lines' ELSE '[]' END) r(item)
      WHERE item->>'id'=a.item->>'lineId'
        AND abs((item->>'amount')::numeric)>=(a.item->>'amount')::numeric
        AND CASE WHEN a.item->>'direction'='deposit' THEN (item->>'amount')::numeric>0 ELSE (item->>'amount')::numeric<0 END
  ) l ON s.version=(a.item->>'statementVersion')::int AND s.payload->>'status'='verified'
    AND s.payload->>'org'=link.org_id::text AND s.payload->>'bankId'=a.item->>'bankId' AND s.payload->>'currency'=a.item->>'currency'
  LEFT JOIN public.erp27_bank_origin o ON o.company_id=c AND o.statement_id=s.statement_id AND o.source_id=(l.item->>'id')::uuid
  LEFT JOIN public.bank_statement_lines b ON b.company_id=c AND b.id=o.line_id
    AND b.abono_banco-b.cargo_banco=(l.item->>'amount')::numeric
    AND (NOT s.document_only OR EXISTS(SELECT FROM public.erp27_bank_imports i WHERE i.company_id=c
      AND i.statement_id=s.statement_id AND i.version=s.version AND i.account_id=b.account_id))
    AND EXISTS(SELECT FROM public.lc_mappings m WHERE m.company_id=c AND m.key='bank:'||(a.item->>'bankId')
       AND m.account_id=b.account_id);
  RETURN jsonb_build_object('view','shipment_dossier','company',c,'found',true,
    'shipmentId',record_.shipment_id,'reference',record_.reference,'capturedAt',record_.captured_at,
    'originStale',record_.captured_at<now()-interval '24 hours','sourcePaused',link.source_paused,
    'documents',docs,'applications',apps);
END $fn$;

CREATE FUNCTION public.lc_reconciliation_dossier(p_company text,p_lookup text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $fn$
BEGIN
  IF public.fiscal_dossier_staff(p_company,'CONTADOR') IS NOT TRUE THEN RAISE EXCEPTION 'LC_FORBIDDEN'; END IF;
  RETURN public.lc_reconciliation_dossier_read(p_company,p_lookup);
END $fn$;

DO $upgrade$
DECLARE
  api text:=pg_get_functiondef('public.erp27_mcp_call(text,text,jsonb)'::regprocedure);
  oauth text:=pg_get_functiondef('public.erp27_mcp_oauth_call(text,text,text,boolean,text,jsonb)'::regprocedure);
  anchor text:=$s$IF p_tool='expediente_poliza' THEN$s$;
  item text:=$s$'expediente_poliza','estado_recepcion','access'$s$;
BEGIN
  IF cardinality(string_to_array(api,anchor))<>2 OR cardinality(string_to_array(oauth,item))<>2
    THEN RAISE EXCEPTION 'Cambió la entrada MCP'; END IF;
  EXECUTE replace(api,anchor,$s$IF p_tool='expediente_conciliacion' THEN
    IF public.erp27_mcp_fiscal_read(k.company_id,k.actor) IS NOT TRUE THEN RAISE EXCEPTION 'MCP_ACCESS'; END IF;
    IF p_args-ARRAY['expediente']<>'{}' THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
    RETURN public.lc_reconciliation_dossier_read(k.company_id,p_args->>'expediente');
  END IF;
  $s$||anchor);
  EXECUTE replace(oauth,item,$s$'expediente_conciliacion',$s$||item);
END $upgrade$;

REVOKE ALL ON FUNCTION public.lc_store_reconciliation_dossier(text,uuid,jsonb),
  public.lc_reconciliation_dossier_read(text,text),public.lc_reconciliation_dossier(text,text)
  FROM PUBLIC,anon,authenticated,service_role,authenticator;
GRANT EXECUTE ON FUNCTION public.lc_store_reconciliation_dossier(text,uuid,jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.lc_reconciliation_dossier(text,text) TO authenticated;
NOTIFY pgrst,'reload schema';
