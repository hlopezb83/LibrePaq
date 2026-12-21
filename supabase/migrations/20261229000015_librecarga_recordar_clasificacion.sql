-- Instantánea de una decisión explícita. Las reglas manuales conservan su comparación por texto.
ALTER TABLE public.lc_classification_rules
  ADD COLUMN source_event uuid,
  ADD COLUMN sat_code text,
  ADD CONSTRAINT lc_source_rule_fields CHECK (
    (source_event IS NULL AND sat_code IS NULL) OR
    (source_event IS NOT NULL AND rfc IS NOT NULL AND concept IS NOT NULL AND sat_code IS NOT NULL
     AND sat_code ~ '^[0-9]{8}$' AND kind='purchase'));

-- Sólo se muestra la evidencia necesaria para confirmar una regla. Sin XML ni importes.
CREATE FUNCTION public.lc_reclass_origin(p_company text,p_event uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  e public.lc_proposals;
  d public.cfdi_documents;
  concepts jsonb;
  mixed boolean;
  a public.accounts;
  target text;
  segment text;
  choices integer;
  supplier text;
BEGIN
  PERFORM public.lc_reclass_actor(p_company);
  SELECT x.* INTO e FROM public.lc_proposals x
    JOIN public.lc_links l ON l.company_id=x.company_id AND l.active
    JOIN public.companies c ON c.id=x.company_id AND l.rfc=upper(trim(c.rfc))
    WHERE x.company_id=p_company AND x.id=p_event AND x.kind='purchase' AND x.status='approved'
      AND x.data->>'state'='active' AND (x.data->>'date')::date>=l.cutoff
      AND x.data->>'foreign' IS DISTINCT FROM 'true' AND x.data->>'opening' IS DISTINCT FROM 'true'
      AND NOT EXISTS (SELECT FROM jsonb_array_elements(coalesce(nullif(x.data->'allocations','null'),'[]')) t
        WHERE t->>'thirdParty'='true')
      AND NOT EXISTS (SELECT FROM public.lc_proposals v WHERE v.company_id=p_company AND v.kind=x.kind
        AND (v.source=x.source AND v.version>x.version OR v.status<>'superseded' AND
          (upper(v.data->>'replacesUuid')=upper(x.data->>'uuid') OR
           upper(v.data->>'uuid')=upper(x.data->>'uuid') AND v.data->>'state'='cancelled'))) FOR SHARE OF x;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_RECLASS_ORIGIN'; END IF;
  supplier:=upper(trim(e.data->>'rfc'));
  SELECT x.* INTO STRICT d FROM public.cfdi_documents x
    WHERE x.company_id=p_company AND upper(x.uuid)=upper(e.data->>'uuid') FOR SHARE;
  IF d.poliza_id IS DISTINCT FROM e.poliza_id OR NOT public.lc_posted(p_company,e.poliza_id,d.uuid)
    OR d.status_sat IS DISTINCT FROM 'VIGENTE' OR d.tipo_comprobante IS DISTINCT FROM 'I'
    OR supplier IS NULL OR supplier !~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$'
    OR supplier IN ('XAXX010101000','XEXX010101000')
    OR NOT public.lc_fiscal_matches(e.kind,e.source,e.data,
      (SELECT upper(trim(c.rfc)) FROM public.companies c WHERE c.id=p_company),d)
    OR xml_is_well_formed_document(d.xml_raw) IS NOT TRUE THEN RAISE EXCEPTION 'LC_RECLASS_ORIGIN'; END IF;
  SELECT x.lines,x.mixed INTO concepts,mixed FROM public.lc_reclass_xml(d.xml_raw) x;
  IF mixed OR concepts IS NULL OR EXISTS (SELECT FROM jsonb_array_elements(concepts) t
    WHERE coalesce(length(trim(t->>'description')),0) NOT BETWEEN 3 AND 200
      OR coalesce(t->>'satCode','') !~ '^[0-9]{8}$' OR coalesce((t->>'amount')::numeric,0)<=(t->>'discount')::numeric)
    THEN RAISE EXCEPTION 'LC_RECLASS_ORIGIN'; END IF;
  SELECT count(DISTINCT (m.account_id,m.business_segment_id)),min(m.account_id),min(m.business_segment_id)
    INTO choices,target,segment FROM public.poliza_movements m JOIN public.accounts b
    ON b.company_id=p_company AND b.id=m.account_id
    WHERE m.poliza_id=e.poliza_id AND b.type IN ('COSTOS','GASTOS') AND m.cargo>0
      AND upper(coalesce(nullif(m.cfdi_uuid,''),d.uuid))=upper(d.uuid);
  IF choices<>1 THEN RAISE EXCEPTION 'LC_RECLASS_ORIGIN'; END IF;
  PERFORM public.lc_reclass_target(p_company,target);
  SELECT * INTO a FROM public.accounts WHERE id=target AND company_id=p_company;
  RETURN jsonb_build_object('sourceEvent',p_event,'companyId',p_company,'kind',e.kind,
    'date',e.data->>'date','rfc',supplier,'supplier',d.emisor_nombre,'concept',trim(concepts#>>'{0,description}'),
    'satCode',concepts#>>'{0,satCode}','segmentId',segment,'targetId',target,'targetCode',a.code,'targetName',a.name);
EXCEPTION WHEN no_data_found OR too_many_rows THEN RAISE EXCEPTION 'LC_RECLASS_ORIGIN';
END $$;

REVOKE ALL ON FUNCTION public.lc_reclass_origin(text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.lc_reclass_origin(text,uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.lc_reclass_rules(p_company text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
  PERFORM public.lc_reclass_actor(p_company);
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id',r.id,'companyId',r.company_id,'version',r.version,'kind',r.kind,
    'concept',r.concept,'rfc',r.rfc,'category',r.category,'segmentId',r.segment_id,
    'targetId',r.target_id,'validFrom',r.valid_from,'validTo',r.valid_to,'active',r.active
  ) || CASE WHEN r.source_event IS NOT NULL THEN jsonb_build_object(
    'sourceEvent',r.source_event,'satCode',r.sat_code) ELSE '{}'::jsonb END ORDER BY r.id),'[]'::jsonb) INTO result
  FROM (SELECT DISTINCT ON(id) * FROM public.lc_classification_rules
    WHERE company_id=p_company ORDER BY id,version DESC) r;
  RETURN result;
END $$;

-- La decisión se coteja otra vez dentro del bloqueo de la empresa. Nunca se sustituye
-- una versión manual ni se crea una segunda regla si ya existe una aplicable.
CREATE OR REPLACE FUNCTION public.lc_reclass_rule(p_company text,p_rule jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  rule_id uuid:= (p_rule->>'id')::uuid;
  previous integer:= (p_rule->>'version')::integer;
  segment text:=nullif(trim(p_rule->>'segmentId'),'');
  target text:=p_rule->>'targetId';
  enabled boolean:=coalesce((p_rule->>'active')::boolean,true);
  origin uuid:=(p_rule->>'sourceEvent')::uuid;
  prior public.lc_classification_rules;
  proof jsonb;
  result jsonb;
BEGIN
  PERFORM public.lc_reclass_actor(p_company,true);
  IF coalesce(p_rule->>'companyId',p_company)<>p_company THEN RAISE EXCEPTION 'LC_FORBIDDEN'; END IF;
  IF rule_id IS NULL AND previous IS NULL THEN
    rule_id:=gen_random_uuid(); previous:=0;
  ELSE
    SELECT * INTO prior FROM public.lc_classification_rules WHERE company_id=p_company AND id=rule_id
      ORDER BY version DESC LIMIT 1;
    IF previous IS NULL OR previous IS DISTINCT FROM prior.version THEN RAISE EXCEPTION 'LC_RECLASS_STALE'; END IF;
    IF prior.source_event IS DISTINCT FROM origin THEN RAISE EXCEPTION 'LC_RECLASS_RULE'; END IF;
  END IF;
  IF origin IS NOT NULL THEN
    IF previous>0 THEN
      IF enabled OR NOT prior.active OR (p_rule-'active') IS DISTINCT FROM
        (SELECT r-'active' FROM jsonb_array_elements(public.lc_reclass_rules(p_company)) r WHERE r->>'id'=rule_id::text)
        THEN RAISE EXCEPTION 'LC_RECLASS_STALE'; END IF;
    ELSE
      proof:=public.lc_reclass_origin(p_company,origin);
      IF NOT enabled OR (p_rule->>'validFrom')::date<(proof->>'date')::date OR
        NOT (p_rule @> (proof-ARRAY['supplier','date','targetCode','targetName']))
        THEN RAISE EXCEPTION 'LC_RECLASS_ORIGIN'; END IF;
      IF EXISTS (SELECT FROM jsonb_array_elements(public.lc_reclass_rules(p_company)) r
        WHERE r->>'active'='true' AND r->>'kind'=proof->>'kind'
          AND (r->>'rfc' IS NULL OR r->>'rfc'=proof->>'rfc')
          AND (r->>'segmentId' IS NULL OR segment IS NULL OR r->>'segmentId'=segment)
          AND (r->>'concept' IS NULL OR CASE WHEN r->>'sourceEvent' IS NULL
            THEN position(upper(r->>'concept') IN upper(proof->>'concept'))>0
            ELSE upper(r->>'concept')=upper(proof->>'concept') AND r->>'satCode'=proof->>'satCode' END)
          AND daterange((r->>'validFrom')::date,(r->>'validTo')::date,'[]') &&
              daterange((p_rule->>'validFrom')::date,nullif(p_rule->>'validTo','')::date,'[]'))
        THEN RAISE EXCEPTION 'LC_RECLASS_OVERLAP'; END IF;
    END IF;
  END IF;
  IF enabled OR origin IS NULL THEN
    PERFORM public.lc_reclass_target(p_company,target);
    IF segment IS NOT NULL THEN
      PERFORM 1 FROM public.business_segments WHERE id=segment AND company_id=p_company AND is_active FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'LC_RECLASS_RULE'; END IF;
    END IF;
  END IF;
  INSERT INTO public.lc_classification_rules(company_id,id,version,kind,concept,rfc,category,segment_id,
    target_id,valid_from,valid_to,active,source_event,sat_code)
  VALUES(p_company,rule_id,previous+1,p_rule->>'kind',nullif(trim(p_rule->>'concept'),''),
    nullif(upper(trim(p_rule->>'rfc')),''),trim(p_rule->>'category'),segment,target,
    (p_rule->>'validFrom')::date,nullif(p_rule->>'validTo','')::date,enabled,origin,p_rule->>'satCode');
  SELECT r INTO result FROM jsonb_array_elements(public.lc_reclass_rules(p_company)) r WHERE r->>'id'=rule_id::text;
  RETURN result;
EXCEPTION WHEN check_violation OR not_null_violation THEN RAISE EXCEPTION 'LC_RECLASS_RULE';
END $$;

-- Comprobar el concepto completo también en la confirmación, incluido el camino histórico.
CREATE FUNCTION public.lc_exact_rule_guard() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  r public.lc_classification_rules;
  proof jsonb;
  evidence text;
  sat text;
  description text;
BEGIN
  IF NEW.rule_id IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO r FROM public.lc_classification_rules WHERE company_id=NEW.company_id AND id=NEW.rule_id
    AND version=coalesce(to_jsonb(NEW)->>'rule_version',to_jsonb(NEW)->>'version')::int;
  IF r.source_event IS NULL THEN RETURN NEW; END IF;
  proof:=public.lc_reclass_origin(NEW.company_id,r.source_event);
  IF proof->>'targetId' IS DISTINCT FROM r.target_id OR proof->>'rfc' IS DISTINCT FROM r.rfc
    OR proof->>'satCode' IS DISTINCT FROM r.sat_code OR upper(proof->>'concept') IS DISTINCT FROM upper(r.concept)
    OR proof->>'segmentId' IS DISTINCT FROM r.segment_id THEN RAISE EXCEPTION 'LC_RECLASS_STALE'; END IF;
  IF TG_TABLE_NAME='lc_approval_rules' THEN
    proof:=public.lc_reclass_origin(NEW.company_id,NEW.event_id);
    IF proof->>'targetId' IS DISTINCT FROM r.target_id THEN RAISE EXCEPTION 'LC_RECLASS_RULE'; END IF;
    sat:=proof->>'satCode'; description:=proof->>'concept';
  ELSE
    SELECT x.xml_raw INTO evidence FROM public.cfdi_documents x WHERE x.company_id=NEW.company_id
      AND x.poliza_id=NEW.journal_id AND upper(x.uuid)=upper(NEW.fiscal_uuid);
    SELECT x.lines#>>'{0,satCode}',trim(x.lines#>>'{0,description}') INTO sat,description
      FROM public.lc_reclass_xml(evidence) x WHERE NOT x.mixed;
  END IF;
  IF sat IS DISTINCT FROM r.sat_code OR upper(description) IS DISTINCT FROM upper(r.concept)
    THEN RAISE EXCEPTION 'LC_RECLASS_RULE'; END IF;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.lc_exact_rule_guard() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER lc_exact_approval BEFORE INSERT ON public.lc_approval_rules FOR EACH ROW
  EXECUTE FUNCTION public.lc_exact_rule_guard();
CREATE TRIGGER lc_exact_adjustment BEFORE INSERT ON public.lc_reclassifications FOR EACH ROW
  EXECUTE FUNCTION public.lc_exact_rule_guard();
