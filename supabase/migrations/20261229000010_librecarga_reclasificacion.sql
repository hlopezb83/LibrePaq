-- Reclasificación independiente del CFDI. Solo un contador del cliente puede
-- crear una versión, autorizar una partida concreta o revertir su ajuste.
CREATE TABLE public.lc_classification_rules (
  company_id text NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  version integer NOT NULL CHECK (version>0),
  kind text NOT NULL CHECK (kind IN ('purchase','purchase_credit')),
  concept text CHECK (length(concept) BETWEEN 3 AND 200),
  rfc text CHECK (rfc ~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$'),
  category text NOT NULL CHECK (length(category) BETWEEN 1 AND 80),
  segment_id text,
  target_id text NOT NULL,
  valid_from date NOT NULL,
  valid_to date,
  active boolean NOT NULL,
  actor uuid NOT NULL DEFAULT auth.uid(),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (company_id,id,version),
  CHECK (valid_to>=valid_from AND category<>'gastos_terceros'),
  CHECK (coalesce(concept,rfc,segment_id) IS NOT NULL)
);

CREATE TABLE public.lc_reclassifications (
  company_id text NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  journal_id text NOT NULL,
  movement_id text NOT NULL,
  fiscal_uuid text NOT NULL,
  fingerprint text NOT NULL,
  source_id text NOT NULL,
  target_id text NOT NULL,
  amount numeric NOT NULL CHECK (amount<>0),
  segment_id text,
  rule_id uuid,
  rule_version integer,
  adjustment_journal_id text NOT NULL UNIQUE,
  reason text NOT NULL CHECK (length(reason) BETWEEN 8 AND 500),
  actor uuid NOT NULL DEFAULT auth.uid(),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  reversal_journal_id text UNIQUE,
  reversal_reason text CHECK (length(reversal_reason) BETWEEN 8 AND 500),
  reversed_by uuid,
  reversed_at timestamptz,
  FOREIGN KEY (company_id,rule_id,rule_version)
    REFERENCES public.lc_classification_rules(company_id,id,version),
  CHECK ((rule_id IS NULL)=(rule_version IS NULL)),
  CHECK (num_nonnulls(reversal_journal_id,reversal_reason,reversed_by,reversed_at) IN (0,4))
);
CREATE UNIQUE INDEX lc_one_reclassification ON public.lc_reclassifications(company_id,movement_id)
  WHERE reversal_journal_id IS NULL;
CREATE INDEX lc_reclass_history ON public.lc_reclassifications(company_id,movement_id,recorded_at DESC);
CREATE INDEX lc_reclass_original ON public.lc_reclassifications(journal_id)
  WHERE reversal_journal_id IS NULL;
ALTER TABLE public.lc_classification_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lc_reclassifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lc_classification_rules,public.lc_reclassifications FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.lc_reclass_actor(p_company text,p_write boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF public.lc_customer_actor() IS NOT TRUE OR public.has_company_role(p_company,'CONTADOR') IS NOT TRUE
    THEN RAISE EXCEPTION 'LC_FORBIDDEN'; END IF;
  IF p_write THEN
    -- Una misma empresa serializa cambios de reglas, decisiones y el cierre.
    PERFORM pg_advisory_xact_lock(hashtextextended(p_company||':lc_reclass',0));
    PERFORM 1 FROM public.companies WHERE id=p_company AND librecarga_enabled FOR SHARE;
  ELSE
    PERFORM 1 FROM public.companies WHERE id=p_company AND librecarga_enabled;
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_FORBIDDEN'; END IF;
END $$;

CREATE FUNCTION public.lc_reclass_target(p_company text,p_target text)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  PERFORM 1 FROM public.accounts a WHERE a.company_id=p_company AND a.id=p_target
    AND a.is_affectable AND a.type IN ('COSTOS','GASTOS') AND a.currency='MXN'
    AND a.code ~ '^[56]' AND a.code<>'601-01-003' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_RECLASS_TARGET'; END IF;
END $$;

CREATE FUNCTION public.lc_reclass_rules(p_company text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
  PERFORM public.lc_reclass_actor(p_company);
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id',r.id,'companyId',r.company_id,'version',r.version,'kind',r.kind,
    'concept',r.concept,'rfc',r.rfc,'category',r.category,'segmentId',r.segment_id,
    'targetId',r.target_id,'validFrom',r.valid_from,'validTo',r.valid_to,'active',r.active
  ) ORDER BY r.id),'[]'::jsonb) INTO result
  FROM (SELECT DISTINCT ON(id) * FROM public.lc_classification_rules
    WHERE company_id=p_company ORDER BY id,version DESC) r;
  RETURN result;
END $$;

CREATE FUNCTION public.lc_reclass_rule(p_company text,p_rule jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  rule_id uuid:= (p_rule->>'id')::uuid;
  previous integer:= (p_rule->>'version')::integer;
  segment text:=nullif(trim(p_rule->>'segmentId'),'');
  target text:=p_rule->>'targetId';
  enabled boolean:=coalesce((p_rule->>'active')::boolean,true);
  result jsonb;
BEGIN
  PERFORM public.lc_reclass_actor(p_company,true);
  IF coalesce(p_rule->>'companyId',p_company)<>p_company THEN RAISE EXCEPTION 'LC_FORBIDDEN'; END IF;
  IF rule_id IS NULL AND previous IS NULL THEN
    rule_id:=gen_random_uuid(); previous:=0;
  ELSIF previous IS NULL OR previous IS DISTINCT FROM
    (SELECT max(version) FROM public.lc_classification_rules WHERE company_id=p_company AND id=rule_id)
    THEN RAISE EXCEPTION 'LC_RECLASS_STALE'; END IF;
  PERFORM public.lc_reclass_target(p_company,target);
  IF segment IS NOT NULL THEN
    PERFORM 1 FROM public.business_segments WHERE id=segment AND company_id=p_company AND is_active FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'LC_RECLASS_RULE'; END IF;
  END IF;
  INSERT INTO public.lc_classification_rules(company_id,id,version,kind,concept,rfc,category,segment_id,
    target_id,valid_from,valid_to,active)
  VALUES(p_company,rule_id,previous+1,p_rule->>'kind',nullif(trim(p_rule->>'concept'),''),
    nullif(upper(trim(p_rule->>'rfc')),''),trim(p_rule->>'category'),segment,target,
    (p_rule->>'validFrom')::date,nullif(p_rule->>'validTo','')::date,enabled);
  SELECT r INTO result FROM jsonb_array_elements(public.lc_reclass_rules(p_company)) r WHERE r->>'id'=rule_id::text;
  RETURN result;
EXCEPTION WHEN check_violation OR not_null_violation THEN RAISE EXCEPTION 'LC_RECLASS_RULE';
END $$;

CREATE FUNCTION public.lc_reclass_xml(p_xml text)
RETURNS TABLE(lines jsonb,mixed boolean) LANGUAGE sql IMMUTABLE SET search_path='' AS $$
    SELECT jsonb_agg(jsonb_build_object('description',x.description,'satCode',x.code,
      'amount',x.amount,'discount',coalesce(x.discount,0)) ORDER BY x.pos),
      count(DISTINCT (upper(trim(x.description)),x.code))>1
    FROM XMLTABLE(
      '/*[local-name()="Comprobante"]/*[local-name()="Conceptos"]/*[local-name()="Concepto"]'
      PASSING xmlparse(document p_xml) COLUMNS pos FOR ORDINALITY,
        description text PATH '@Descripcion',code text PATH '@ClaveProdServ',
        amount text PATH '@Importe',discount text PATH '@Descuento'
    ) raw CROSS JOIN LATERAL (
      SELECT raw.pos,raw.description,raw.code,
        CASE WHEN raw.amount ~ '^[0-9]+([.][0-9]+)?$' THEN raw.amount::numeric END AS amount,
        CASE WHEN raw.discount ~ '^[0-9]+([.][0-9]+)?$' THEN raw.discount::numeric END AS discount
    ) x;
$$;

-- Compartir la selección entre informe y aprobación. Una relación ambigua
-- nunca multiplica el saldo ni atribuye el primer CFDI a todas las partidas.
CREATE FUNCTION public.lc_reclass_line(p_company text,p_movement text,rules jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $$
DECLARE
  j public.polizas;
  m public.poliza_movements;
  a public.accounts;
  d public.cfdi_documents;
  r public.lc_reclassifications;
  company_rfc text;
  copies bigint;
  issue text;
  concepts jsonb;
  mixed boolean;
  journal_day date;
  fiscal_day date;
  stamp text;
  cancelled boolean;
  link public.lc_links;
BEGIN
  SELECT * INTO m FROM public.poliza_movements WHERE id=p_movement;
  SELECT * INTO j FROM public.polizas WHERE id=m.poliza_id AND company_id=p_company;
  SELECT * INTO a FROM public.accounts WHERE id=m.account_id AND company_id=p_company AND code='601-01-003';
  IF j.id IS NULL OR a.id IS NULL OR EXISTS (
    SELECT FROM public.lc_reclassifications h WHERE h.company_id=p_company
      AND j.id IN (h.adjustment_journal_id,h.reversal_journal_id)
  ) THEN RAISE EXCEPTION 'LC_RECLASS_STALE'; END IF;
  SELECT upper(trim(rfc)) INTO company_rfc FROM public.companies WHERE id=p_company;
  SELECT * INTO link FROM public.lc_links WHERE company_id=p_company AND active AND rfc=company_rfc;
  SELECT * INTO r FROM public.lc_reclassifications
    WHERE company_id=p_company AND movement_id=p_movement ORDER BY recorded_at DESC,id LIMIT 1;
  SELECT count(*),min(x.id) INTO copies,d.id FROM public.cfdi_documents x
    WHERE x.company_id=p_company AND x.poliza_id=j.id
      AND upper(x.uuid)=upper(coalesce(nullif(m.cfdi_uuid,''),nullif(j.cfdi_uuid,''),x.uuid));
  IF copies=1 THEN
    SELECT * INTO d FROM public.cfdi_documents x WHERE x.id=d.id AND x.company_id=p_company;
  END IF;
  journal_day:=(j.fecha AT TIME ZONE 'UTC')::date;
  fiscal_day:=(d.fecha AT TIME ZONE 'UTC')::date;
  -- La interfaz solo recibe los campos necesarios para revisar la clasificación.
  IF copies=1 AND xml_is_well_formed_document(d.xml_raw) THEN
    SELECT x.lines,x.mixed INTO concepts,mixed FROM public.lc_reclass_xml(d.xml_raw) x;
  END IF;
  cancelled:=coalesce(d.status_sat='CANCELADO',false) OR EXISTS (SELECT FROM public.lc_proposals e WHERE e.company_id=p_company
      AND e.status<>'superseded' AND (
        upper(e.data->>'uuid')=upper(d.uuid) AND e.data->>'state'='cancelled'
        OR upper(e.data->>'replacesUuid')=upper(d.uuid)
      ));
  issue:=CASE
    WHEN public.is_period_locked(j.company_id,j.ejercicio,j.periodo)
      OR public.is_period_locked(j.company_id,j.ejercicio,13) THEN 'period'
    WHEN r.id IS NOT NULL AND r.reversal_journal_id IS NULL THEN 'adjusted'
    WHEN j.periodo NOT BETWEEN 1 AND 12 OR NOT public.lc_posted(j.company_id,j.id,d.uuid)
      OR a.is_affectable IS NOT TRUE OR m.account_code IS DISTINCT FROM a.code THEN 'journal'
    WHEN (m.cargo>0 AND m.abono=0 OR m.abono>0 AND m.cargo=0) IS NOT TRUE THEN 'amount'
    WHEN a.currency IS DISTINCT FROM 'MXN' OR (coalesce(m.cargo_me,0)+coalesce(m.abono_me,0)>0
      AND coalesce(m.tipo_cambio,0)<=0) THEN 'currency'
    WHEN cancelled THEN 'cancelled'
    WHEN EXISTS (SELECT FROM public.lc_proposals e WHERE e.company_id=p_company
      AND e.kind='purchase' AND e.status<>'superseded' AND upper(e.data->>'uuid')=upper(d.uuid)
      AND (nullif(trim(e.data->>'issue'),'') IS NOT NULL OR e.status IN ('blocked','rejected')
        OR e.poliza_id IS NOT NULL AND e.poliza_id<>j.id)) THEN 'document'
    WHEN copies IS DISTINCT FROM 1 OR d.status_sat IS DISTINCT FROM 'VIGENTE'
      OR d.direction IS DISTINCT FROM 'RECIBIDO' OR upper(trim(d.receptor_rfc)) IS DISTINCT FROM company_rfc
      OR nullif(trim(d.uuid),'') IS NULL OR concepts IS NULL OR fiscal_day IS NULL
      OR EXISTS (SELECT FROM jsonb_array_elements(concepts) x WHERE x->>'amount' IS NULL
        OR nullif(trim(x->>'description'),'') IS NULL)
      -- El UUID de una nota por sí solo no acredita a qué concepto se aplica.
      OR d.tipo_comprobante IS DISTINCT FROM 'I'
      THEN 'document'
    WHEN EXISTS (SELECT FROM jsonb_array_elements(concepts) x
      WHERE upper(x->>'description') ~ 'POR[[:space:]]+CUENTA[[:space:]]+(Y[[:space:]]+ORDEN[[:space:]]+)?DEL?[[:space:]]+(TERCER|.*COMITENTE|.*CLIENTE)')
      THEN 'third_party'
    WHEN EXISTS (SELECT FROM jsonb_array_elements(concepts) x
      WHERE x->>'satCode'='84121603' AND upper(x->>'description') ~ '(COMPRA|VENTA)'
        AND upper(x->>'description') LIKE '%USD%' AND upper(x->>'description') LIKE '%MXN%')
      THEN 'fx_trade'
    WHEN mixed THEN 'mixed'
    WHEN link.org_id IS NULL OR least(fiscal_day,journal_day)<link.cutoff THEN 'cutoff'
  END;
  stamp:=encode(sha256(convert_to(jsonb_build_array(j,m,a,d,r.id,r.reversal_journal_id,rules,link.org_id,link.cutoff,link.linked_at,
      (SELECT jsonb_agg(pm ORDER BY pm.id) FROM public.poliza_movements pm WHERE pm.poliza_id=j.id)
    )::text,'UTF8')),'hex');
  RETURN jsonb_build_object(
    'movementId',m.id,'journalId',j.id,'folio',j.folio,'journalType',j.tipo,
    'kind',CASE WHEN d.tipo_comprobante='E' THEN 'purchase_credit' ELSE 'purchase' END,
    'date',coalesce(fiscal_day,journal_day),'journalDate',journal_day,
    'uuid',coalesce(d.uuid,m.cfdi_uuid,j.cfdi_uuid),
    'concept',coalesce(concepts->0->>'description',nullif(d.concepto_principal,''),m.concepto,j.concepto),
    'currency',d.moneda,'rate',d.tipo_cambio,'lines',coalesce(concepts,'[]'::jsonb),'mixed',coalesce(mixed,false),
    'supplier',d.emisor_nombre,'rfc',d.emisor_rfc,'amount',m.cargo-m.abono,
    'accountId',a.id,'accountCode',a.code,'accountName',a.name,'segmentId',m.business_segment_id,
    'satCode',coalesce(concepts->0->>'satCode',d.clave_prod_serv),'fingerprint',stamp,'issue',issue,
    'adjustmentId',r.id,'adjustmentJournalId',r.adjustment_journal_id,'reversalJournalId',r.reversal_journal_id,
    'cancellationPending',cancelled,'reversalReason',r.reversal_reason,
    'adjustmentFolio',(SELECT p.folio FROM public.polizas p WHERE p.company_id=p_company AND p.id=r.adjustment_journal_id),
    'reversalFolio',(SELECT p.folio FROM public.polizas p WHERE p.company_id=p_company AND p.id=r.reversal_journal_id),
    'targetId',r.target_id,'reason',r.reason,'ruleId',r.rule_id,'ruleVersion',r.rule_version
  );
END $$;

CREATE FUNCTION public.lc_reclass_report(
  p_company text,p_year int,p_month int DEFAULT 0,p_page int DEFAULT 0,
  p_search text DEFAULT '',p_filter text DEFAULT 'all'
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
  rules jsonb:=public.lc_reclass_rules(p_company);
  result jsonb;
BEGIN
  IF p_year IS NULL OR p_year NOT BETWEEN 1900 AND 9998 OR p_month IS NULL OR p_month NOT BETWEEN 0 AND 12
    OR p_page IS NULL OR p_page NOT BETWEEN 0 AND 1000000 OR p_search IS NULL OR length(p_search)>128
    OR p_filter IS NULL OR p_filter NOT IN ('all','adjusted','reversed','pending')
    THEN RAISE EXCEPTION 'LC_RECLASS_INVALID'; END IF;
  WITH selected AS MATERIALIZED (
    SELECT p.fecha,p.id AS journal_id,m.id AS movement_id
    FROM public.polizas p
    JOIN public.poliza_movements m ON m.poliza_id=p.id
    JOIN public.accounts a ON a.company_id=p_company AND a.id=m.account_id AND a.code='601-01-003'
    LEFT JOIN LATERAL (
      SELECT h.* FROM public.lc_reclassifications h
      WHERE h.company_id=p_company AND h.movement_id=m.id ORDER BY h.recorded_at DESC,h.id LIMIT 1
    ) r ON true
    WHERE p.company_id=p_company AND p.ejercicio=p_year AND (p_month=0 OR p.periodo=p_month)
      AND NOT EXISTS (SELECT FROM public.lc_reclassifications h WHERE h.company_id=p_company
        AND p.id IN (h.adjustment_journal_id,h.reversal_journal_id))
      AND (p_filter='all' OR p_filter='adjusted' AND r.id IS NOT NULL AND r.reversal_journal_id IS NULL
        OR p_filter='reversed' AND r.reversal_journal_id IS NOT NULL
        OR p_filter='pending' AND (r.id IS NULL OR r.reversal_journal_id IS NOT NULL))
      AND (trim(p_search)='' OR position(upper(trim(p_search)) IN upper(concat_ws(' ',
        p.folio,m.concepto,p.concepto,r.adjustment_journal_id,r.reversal_journal_id)))>0
        OR EXISTS (SELECT FROM public.cfdi_documents d WHERE d.company_id=p_company AND d.poliza_id=p.id
          AND position(upper(trim(p_search)) IN upper(concat_ws(' ',d.emisor_nombre,d.emisor_rfc,
            d.uuid,d.concepto_principal)))>0))
  ), page AS (
    SELECT * FROM selected ORDER BY fecha,journal_id,movement_id LIMIT 25 OFFSET p_page*25
  )
  SELECT jsonb_build_object('journals',(SELECT count(DISTINCT journal_id) FROM selected),
    'total',(SELECT count(*) FROM selected),'rules',rules,
    'rows',coalesce(jsonb_agg(public.lc_reclass_line(p_company,movement_id,rules)
       ORDER BY fecha,journal_id,movement_id),'[]'::jsonb)) INTO result FROM page;
  RETURN result;
END $$;

-- Asegura la versión y vigencia tanto para la nueva propuesta como para
-- el ajuste de una póliza ya contabilizada.
CREATE FUNCTION public.lc_reclass_match(
  p_company text,p_rule uuid,p_version int,p_kind text,p_day date,p_rfc text,p_target text
) RETURNS public.lc_classification_rules LANGUAGE plpgsql SET search_path='' AS $$
DECLARE r public.lc_classification_rules;
BEGIN
  SELECT * INTO r FROM public.lc_classification_rules
    WHERE company_id=p_company AND id=p_rule ORDER BY version DESC LIMIT 1;
  IF NOT FOUND OR r.version IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'LC_RECLASS_STALE'; END IF;
  IF NOT r.active OR r.kind IS DISTINCT FROM p_kind OR r.target_id IS DISTINCT FROM p_target
    OR p_day IS NULL OR p_day<r.valid_from OR p_day>r.valid_to
    OR r.rfc IS NOT NULL AND r.rfc IS DISTINCT FROM upper(trim(p_rfc))
    THEN RAISE EXCEPTION 'LC_RECLASS_RULE'; END IF;
  IF r.segment_id IS NOT NULL THEN
    PERFORM 1 FROM public.business_segments WHERE id=r.segment_id AND company_id=p_company AND is_active FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'LC_RECLASS_RULE'; END IF;
  END IF;
  RETURN r;
END $$;

-- Las dos partidas se derivan del movimiento guardado, en pesos y moneda
-- original. No se vuelve a asociar el CFDI ni se recalculan sus impuestos.
CREATE FUNCTION public.lc_reclass_post(
  p_company text,p_movement text,p_target text,p_reverse boolean,p_reason text
) RETURNS text LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  m public.poliza_movements;
  j public.polizas;
  new_id text:='pol_'||gen_random_uuid();
  lines jsonb;
  label text;
BEGIN
  SELECT pm.* INTO m FROM public.poliza_movements pm JOIN public.polizas p ON p.id=pm.poliza_id
    WHERE p.company_id=p_company AND pm.id=p_movement;
  SELECT * INTO j FROM public.polizas WHERE id=m.poliza_id AND company_id=p_company;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_RECLASS_STALE'; END IF;
  IF public.is_period_locked(p_company,j.ejercicio,j.periodo) OR public.is_period_locked(p_company,j.ejercicio,13)
    THEN RAISE EXCEPTION 'LC_PERIOD_LOCKED'; END IF;
  label:=concat(CASE WHEN p_reverse THEN 'Reversión de reclasificación' ELSE 'Reclasificación' END,
    ' · ',j.tipo,' ',j.folio,' · ',p_reason);
  SELECT jsonb_agg(jsonb_build_object(
    'id',new_id||':'||n,'accountId',CASE WHEN n=1 THEN m.account_id ELSE p_target END,
    'cargo',CASE WHEN invert THEN m.abono ELSE m.cargo END,
    'abono',CASE WHEN invert THEN m.cargo ELSE m.abono END,
    'cargoMe',CASE WHEN invert THEN m.abono_me ELSE m.cargo_me END,
    'abonoMe',CASE WHEN invert THEN m.cargo_me ELSE m.abono_me END,
    'tipoCambio',m.tipo_cambio,'businessSegmentId',m.business_segment_id,'referencia',p_movement
  ) ORDER BY n) INTO lines FROM (VALUES(1,NOT p_reverse),(2,p_reverse)) sides(n,invert);
  PERFORM public.upsert_poliza_atomic(p_company,jsonb_build_object(
    'id',new_id,'fecha',j.fecha,'ejercicio',j.ejercicio,'periodo',j.periodo,'tipo','DIARIO',
    'concepto',label,'origin','LIBRECARGA','reviewStatus','APROBADA',
    'systemJobKey','LIBRECARGA:RECLASS:'||new_id),lines);
  UPDATE public.polizas SET approved_by=auth.uid()::text,approved_at=clock_timestamp()
    WHERE id=new_id AND company_id=p_company;
  INSERT INTO public.lc_foreign_currency(movement_id,company_id,currency)
    SELECT new_id||':'||n,p_company,f.currency FROM public.lc_foreign_currency f CROSS JOIN generate_series(1,2) n
      WHERE f.company_id=p_company AND f.movement_id=p_movement;
  INSERT INTO public.lc_shipments(movement_id,company_id,event_id,shipment_id,reference,mode)
    SELECT new_id||':'||n,p_company,s.event_id,s.shipment_id,s.reference,s.mode
    FROM public.lc_shipments s CROSS JOIN generate_series(1,2) n WHERE s.company_id=p_company AND s.movement_id=p_movement;
  RETURN new_id;
END $$;

CREATE FUNCTION public.lc_reclass_apply(p_company text,p_items jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  item jsonb;
  rules jsonb;
  org uuid;
  movement text;
  journal text;
  target text;
  reason text;
  rule_id uuid;
  rule_version int;
  prior public.lc_reclassifications;
  rule public.lc_classification_rules;
  line jsonb;
  result jsonb:='[]'::jsonb;
BEGIN
  PERFORM public.lc_reclass_actor(p_company,true);
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 25
    OR (SELECT count(DISTINCT x->>'movementId') FROM jsonb_array_elements(p_items) x)<>jsonb_array_length(p_items)
    THEN RAISE EXCEPTION 'LC_RECLASS_INVALID'; END IF;
  SELECT l.org_id INTO org FROM public.lc_links l JOIN public.companies c ON c.id=l.company_id
    WHERE l.company_id=p_company AND l.rfc=upper(trim(c.rfc)) AND l.active FOR SHARE OF l;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_NOT_CONNECTED'; END IF;
  rules:=public.lc_reclass_rules(p_company);
  FOR item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    movement:=item->>'movementId';
    target:=item->>'targetId';
    reason:=trim(item->>'reason');
    rule_id:=(item->>'ruleId')::uuid;
    rule_version:=(item->>'ruleVersion')::int;
    IF reason IS NULL OR length(reason) NOT BETWEEN 8 AND 500 OR (rule_id IS NULL)<>(rule_version IS NULL)
      THEN RAISE EXCEPTION 'LC_RECLASS_INVALID'; END IF;
    SELECT * INTO prior FROM public.lc_reclassifications h
      WHERE h.company_id=p_company AND h.movement_id=movement AND h.reversal_journal_id IS NULL;
    IF FOUND THEN
      IF prior.org_id<>org OR prior.fingerprint IS DISTINCT FROM item->>'fingerprint'
        OR prior.target_id IS DISTINCT FROM target OR prior.reason<>reason
        OR prior.rule_id IS DISTINCT FROM rule_id OR prior.rule_version IS DISTINCT FROM rule_version
        THEN RAISE EXCEPTION 'LC_RECLASS_STALE'; END IF;
    ELSE
      SELECT p.id INTO journal FROM public.polizas p JOIN public.poliza_movements m ON m.poliza_id=p.id
        JOIN public.accounts a ON a.id=m.account_id AND a.company_id=p_company AND a.code='601-01-003'
        WHERE p.company_id=p_company AND m.id=movement FOR UPDATE OF p FOR SHARE OF a;
      IF NOT FOUND THEN RAISE EXCEPTION 'LC_RECLASS_STALE'; END IF;
      PERFORM 1 FROM public.poliza_movements WHERE poliza_id=journal ORDER BY id FOR UPDATE;
      PERFORM 1 FROM public.cfdi_documents WHERE company_id=p_company AND poliza_id=journal FOR SHARE;
      line:=public.lc_reclass_line(p_company,movement,rules);
      IF line->>'fingerprint' IS DISTINCT FROM item->>'fingerprint' THEN RAISE EXCEPTION 'LC_RECLASS_STALE'; END IF;
      IF line->>'issue'='period' THEN RAISE EXCEPTION 'LC_PERIOD_LOCKED'; END IF;
      IF line->>'issue' IS NOT NULL THEN RAISE EXCEPTION 'LC_RECLASS_BLOCKED'; END IF;
      PERFORM public.lc_reclass_target(p_company,target);
      IF rule_id IS NOT NULL THEN
        rule:=public.lc_reclass_match(p_company,rule_id,rule_version,line->>'kind',(line->>'date')::date,line->>'rfc',target);
        IF rule.segment_id IS NOT NULL AND rule.segment_id IS DISTINCT FROM line->>'segmentId'
          OR rule.concept IS NOT NULL AND position(upper(rule.concept) IN upper(line->>'concept'))=0
          THEN RAISE EXCEPTION 'LC_RECLASS_RULE'; END IF;
      END IF;
      INSERT INTO public.lc_reclassifications(company_id,org_id,journal_id,movement_id,fiscal_uuid,fingerprint,
        source_id,target_id,amount,segment_id,rule_id,rule_version,adjustment_journal_id,reason)
      VALUES(p_company,org,journal,movement,line->>'uuid',line->>'fingerprint',line->>'accountId',target,
        (line->>'amount')::numeric,line->>'segmentId',rule_id,rule_version,
        public.lc_reclass_post(p_company,movement,target,false,reason),reason) RETURNING * INTO prior;
    END IF;
    result:=result||jsonb_build_array(jsonb_build_object('movementId',movement,'adjustmentId',prior.id,
      'journalId',prior.adjustment_journal_id));
  END LOOP;
  RETURN result;
END $$;

CREATE FUNCTION public.lc_reclass_reverse(p_company text,p_adjustment uuid,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE adj public.lc_reclassifications; journal text;
BEGIN
  PERFORM public.lc_reclass_actor(p_company,true);
  IF p_reason IS NULL OR length(trim(p_reason)) NOT BETWEEN 8 AND 500 THEN RAISE EXCEPTION 'LC_RECLASS_INVALID'; END IF;
  SELECT * INTO adj FROM public.lc_reclassifications WHERE company_id=p_company AND id=p_adjustment FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_RECLASS_STALE'; END IF;
  journal:=adj.reversal_journal_id;
  IF journal IS NULL THEN
    journal:=public.lc_reclass_post(p_company,adj.movement_id,adj.target_id,true,trim(p_reason));
    UPDATE public.lc_reclassifications SET reversal_journal_id=journal,reversal_reason=trim(p_reason),
      reversed_by=auth.uid(),reversed_at=clock_timestamp() WHERE id=p_adjustment;
  END IF;
  RETURN jsonb_build_object('journalId',journal);
END $$;

-- El mismo candado funciona cuando aún no hay fila de cierre para el mes.
CREATE FUNCTION public.lc_reclass_close() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF EXISTS (SELECT FROM public.companies WHERE id=NEW.company_id AND librecarga_enabled) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.company_id||':lc_reclass',0));
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER lc_reclass_close BEFORE INSERT OR UPDATE ON public.period_locks
  FOR EACH ROW WHEN (NEW.is_locked) EXECUTE FUNCTION public.lc_reclass_close();

-- No permitir editar el ajuste, ni revertir el origen antes de deshacerlo.
-- El diario ordinario sigue utilizando sus controles de siempre.
CREATE FUNCTION public.lc_reclass_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE ids text[]:='{}'; original text;
BEGIN
  IF TG_TABLE_NAME='cfdi_documents' THEN
    IF TG_OP='DELETE' OR (OLD.poliza_id,OLD.company_id,OLD.uuid) IS DISTINCT FROM (NEW.poliza_id,NEW.company_id,NEW.uuid)
      THEN ids:=array_append(ids,OLD.poliza_id); END IF;
  ELSIF TG_TABLE_NAME='polizas' THEN
    IF TG_OP<>'INSERT' THEN ids:=array_append(ids,OLD.id); END IF;
    IF TG_OP<>'DELETE' THEN
      original:=coalesce(NEW.reversed_poliza_id,CASE WHEN NEW.system_job_key LIKE 'REVERSE_PARTIAL:%'
        THEN split_part(NEW.system_job_key,':',2) END);
      IF original IS NOT NULL THEN
        PERFORM 1 FROM public.polizas WHERE company_id=NEW.company_id AND id=original FOR SHARE;
        ids:=array_append(ids,original);
      END IF;
    END IF;
  ELSE
    IF TG_OP<>'INSERT' THEN ids:=array_append(ids,OLD.poliza_id); END IF;
    IF TG_OP<>'DELETE' THEN ids:=array_append(ids,NEW.poliza_id); END IF;
  END IF;
  IF cardinality(ids)>0 AND EXISTS (
    SELECT FROM public.lc_reclassifications r JOIN public.companies c ON c.id=r.company_id
    WHERE r.adjustment_journal_id=ANY(ids) OR r.reversal_journal_id=ANY(ids)
      OR r.journal_id=ANY(ids) AND r.reversal_journal_id IS NULL
  ) THEN RAISE EXCEPTION 'LC_JOURNAL_LINKED'; END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
-- Se aceptan las revalidaciones del SAT aun si el ajuste sigue en revisión.
CREATE TRIGGER lc_reclass_document BEFORE DELETE OR UPDATE OF poliza_id,company_id,uuid ON public.cfdi_documents
  FOR EACH ROW WHEN (OLD.poliza_id IS NOT NULL) EXECUTE FUNCTION public.lc_reclass_guard();
CREATE TRIGGER lc_reclass_header BEFORE INSERT OR UPDATE OR DELETE ON public.polizas
  FOR EACH ROW EXECUTE FUNCTION public.lc_reclass_guard();
CREATE TRIGGER lc_reclass_rows BEFORE INSERT OR UPDATE OR DELETE ON public.poliza_movements
  FOR EACH ROW EXECUTE FUNCTION public.lc_reclass_guard();

-- En propuestas nuevas se mantiene el motor del puente. Se comprueba también
-- en servidor la revisión utilizada y se conserva su referencia al aprobar.
CREATE TABLE public.lc_approval_rules (
  company_id text NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  event_id uuid NOT NULL,
  rule_id uuid NOT NULL,
  version integer NOT NULL,
  journal_id text NOT NULL,
  actor uuid NOT NULL DEFAULT auth.uid(),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(company_id,event_id,rule_id),
  FOREIGN KEY(company_id,rule_id,version) REFERENCES public.lc_classification_rules(company_id,id,version)
);
ALTER TABLE public.lc_approval_rules ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lc_approval_rules FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.lc_review(p_company text,p_event uuid,p_action text,p_reason text,
  p_poliza jsonb,p_movements jsonb,p_cfdi jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  item public.lc_proposals;
  ref jsonb;
  r public.lc_classification_rules;
  ack jsonb;
  evidence text;
  concepts jsonb;
  mixed boolean;
BEGIN
  IF public.lc_customer_actor() IS NOT TRUE THEN RAISE EXCEPTION 'LC_FORBIDDEN'; END IF;
  IF p_action='approve' AND (p_poliza ? 'reclassRules' OR EXISTS (
    SELECT FROM jsonb_array_elements(p_movements) m WHERE m ? 'reclassRule'
  )) THEN
    PERFORM public.lc_reclass_actor(p_company,true);
    PERFORM 1 FROM public.lc_links WHERE company_id=p_company AND active FOR UPDATE;
    SELECT * INTO item FROM public.lc_proposals WHERE company_id=p_company AND id=p_event FOR UPDATE;
    IF item.status='pending' THEN
      IF jsonb_typeof(p_poliza->'reclassRules') IS DISTINCT FROM 'array' OR item.data->>'state'<>'active'
        THEN RAISE EXCEPTION 'LC_RECLASS_RULE'; END IF;
      IF EXISTS (SELECT FROM jsonb_array_elements(p_movements) m
        WHERE m ? 'reclassRule' AND NOT EXISTS (SELECT FROM jsonb_array_elements(p_poliza->'reclassRules') x
          WHERE x=m->'reclassRule')) THEN RAISE EXCEPTION 'LC_RECLASS_RULE'; END IF;
      IF item.data->>'foreign' IS DISTINCT FROM 'true' THEN
        SELECT d.xml_raw INTO evidence FROM public.cfdi_documents d
          WHERE d.company_id=p_company AND upper(d.uuid)=upper(item.data->>'uuid') FOR SHARE;
        evidence:=coalesce(nullif(trim(evidence),''),item.data->>'xml',p_cfdi->>'xml_raw');
        IF xml_is_well_formed_document(evidence) IS NOT TRUE THEN RAISE EXCEPTION 'LC_RECLASS_RULE'; END IF;
        SELECT x.lines,x.mixed INTO concepts,mixed FROM public.lc_reclass_xml(evidence) x;
        IF concepts IS NULL THEN RAISE EXCEPTION 'LC_RECLASS_RULE'; END IF;
      END IF;
      FOR ref IN SELECT value FROM jsonb_array_elements(p_poliza->'reclassRules') LOOP
        r:=public.lc_reclass_match(p_company,(ref->>'id')::uuid,(ref->>'version')::int,item.kind,
          (item.data->>'date')::date,item.data->>'rfc',ref->>'targetId');
        PERFORM public.lc_reclass_target(p_company,r.target_id);
        IF NOT EXISTS (SELECT FROM jsonb_array_elements(p_movements) m
          WHERE m->'reclassRule'=ref) OR EXISTS (
          SELECT FROM jsonb_array_elements(p_movements) m WHERE m->'reclassRule'=ref AND (
            m->>'accountId' IS DISTINCT FROM r.target_id OR r.segment_id IS NOT NULL
              AND m->>'businessSegmentId' IS DISTINCT FROM r.segment_id
            OR CASE WHEN item.data->>'foreign'='true' THEN r.concept IS NOT NULL
              ELSE NOT EXISTS (SELECT FROM jsonb_array_elements(concepts) c
                WHERE (NOT mixed OR c->>'description'=m->>'concepto')
                  AND (r.concept IS NULL OR position(upper(r.concept) IN upper(c->>'description'))>0))
              END
          ))
          THEN RAISE EXCEPTION 'LC_RECLASS_RULE'; END IF;
      END LOOP;
    END IF;
  END IF;
  ack:=public.lc_customer_review(p_company,p_event,p_action,p_reason,p_poliza,p_movements,p_cfdi);
  IF item.status='pending' AND ack->>'status'='approved' THEN
    INSERT INTO public.lc_approval_rules(company_id,event_id,rule_id,version,journal_id)
    SELECT p_company,p_event,(x->>'id')::uuid,(x->>'version')::int,ack->>'poliza_id'
      FROM jsonb_array_elements(p_poliza->'reclassRules') x;
  END IF;
  RETURN ack;
END $$;

REVOKE ALL ON FUNCTION public.lc_reclass_actor(text,boolean),public.lc_reclass_target(text,text),
  public.lc_reclass_xml(text),public.lc_reclass_line(text,text,jsonb),public.lc_reclass_match(text,uuid,int,text,date,text,text),
  public.lc_reclass_post(text,text,text,boolean,text),public.lc_reclass_close(),public.lc_reclass_guard(),
  public.lc_reclass_rules(text),public.lc_reclass_rule(text,jsonb),
  public.lc_reclass_report(text,int,int,int,text,text),public.lc_reclass_apply(text,jsonb),
  public.lc_reclass_reverse(text,uuid,text),public.lc_review(text,uuid,text,text,jsonb,jsonb,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.lc_reclass_rules(text),public.lc_reclass_rule(text,jsonb),
  public.lc_reclass_report(text,int,int,int,text,text),public.lc_reclass_apply(text,jsonb),
  public.lc_reclass_reverse(text,uuid,text),public.lc_review(text,uuid,text,text,jsonb,jsonb,jsonb)
  TO authenticated;
NOTIFY pgrst,'reload schema';
