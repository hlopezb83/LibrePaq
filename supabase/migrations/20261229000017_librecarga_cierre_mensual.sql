-- Una póliza histórica guardada como día civil a las 00:00 UTC conserva
-- ese día si concuerda con el ejercicio y periodo registrados. Para instantes
-- reales, o si el periodo corresponde a la víspera, rige la hora de México.
CREATE FUNCTION public.lc_posting_day(stamp timestamptz,yr integer,mo integer) RETURNS date
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT CASE WHEN (stamp AT TIME ZONE 'UTC')::time=time '00:00:00'
      AND extract(year FROM stamp AT TIME ZONE 'UTC')=yr
      AND extract(month FROM stamp AT TIME ZONE 'UTC')=mo
    THEN (stamp AT TIME ZONE 'UTC')::date
    ELSE (stamp AT TIME ZONE 'America/Mexico_City')::date END
$$;
REVOKE ALL ON FUNCTION public.lc_posting_day(timestamptz,integer,integer) FROM PUBLIC,anon,authenticated,service_role;

-- Conservar las definiciones y permisos vigentes. El auxiliar, las aperturas
-- y la restricción de fecha de reversión deben leer el mismo día de póliza.
DO $posting$
DECLARE
  target regprocedure;
  definition text;
  prefix text;
  previous text;
  replacement text;
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'public.lc_ledger(text,date)'::regprocedure,
    'public.lc_reverse(public.lc_proposals,jsonb)'::regprocedure,
    'public.lc_opening_check(public.lc_proposals,jsonb,jsonb,text)'::regprocedure
  ] LOOP
    definition:=pg_get_functiondef(target);
    prefix:=CASE WHEN target='public.lc_reverse(public.lc_proposals,jsonb)'::regprocedure THEN '' ELSE 'p.' END;
    previous:='('||prefix||'fecha AT TIME ZONE ''America/Mexico_City'')::date';
    replacement:=format('public.lc_posting_day(%1$sfecha,%1$sejercicio,%1$speriodo)',prefix);
    IF array_length(string_to_array(definition,previous),1) IS DISTINCT FROM 2 THEN
      RAISE EXCEPTION 'Revisar lector de fecha de póliza en %',target;
    END IF;
    EXECUTE replace(definition,previous,replacement);
  END LOOP;
END $posting$;

-- La consulta no registra nada. Sólo una petición explícita del origen
-- guarda los cinco totales y los contadores de una fecha, sin documentos.
CREATE TABLE public.lc_monthly_snapshots (
  company_id text NOT NULL REFERENCES public.lc_links(company_id) ON DELETE CASCADE,
  period date NOT NULL,
  connection_key bytea NOT NULL,
  generated_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expected jsonb NOT NULL,
  sources int NOT NULL CHECK (sources>=0),
  covered int NOT NULL CHECK (covered>=0),
  unacknowledged int NOT NULL CHECK (unacknowledged>=0),
  incomplete int NOT NULL CHECK (incomplete>=0),
  PRIMARY KEY(company_id,period),
  CHECK (sources=covered::bigint+unacknowledged+incomplete)
);
ALTER TABLE public.lc_monthly_snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lc_monthly_snapshots FROM PUBLIC,anon,authenticated,service_role;

-- Dos entradas separadas: cliente autenticado de LibrePaq o Edge con la
-- credencial del vínculo. Ninguna consulta reutiliza el corte de una revinculación.
CREATE FUNCTION public.lc_monthly_scope(c text,h text,org uuid,day0 date) RETURNS public.lc_links
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE link public.lc_links;
BEGIN
  IF c IS NOT NULL THEN
    PERFORM public.lc_reclass_actor(c);
  ELSIF auth.role() IS DISTINCT FROM 'service_role' OR org IS NULL OR coalesce(h,'') !~ '^[a-f0-9]{64}$'
    THEN RAISE EXCEPTION 'LC_NOT_CONNECTED'; END IF;
  SELECT l.* INTO link FROM public.lc_links l JOIN public.companies f ON f.id=l.company_id
    WHERE l.active AND f.librecarga_enabled AND upper(trim(f.rfc))=l.rfc
      AND (CASE WHEN c IS NULL THEN l.token_hash=h AND l.org_id=org ELSE l.company_id=c END)
    FOR SHARE OF l,f;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_NOT_CONNECTED'; END IF;
  IF day0 IS NULL OR day0<link.cutoff OR day0>(statement_timestamp() AT TIME ZONE 'America/Mexico_City')::date
    THEN RAISE EXCEPTION 'LC_MONTHLY_PERIOD'; END IF;
  RETURN link;
END $$;

CREATE FUNCTION public.lc_monthly_key(link public.lc_links) RETURNS bytea
LANGUAGE sql STABLE SET search_path='' SET timezone='UTC' AS $$
  SELECT sha256(convert_to(jsonb_build_array(link.company_id,link.org_id,link.rfc,link.cutoff,
    link.linked_at,link.token_hash)::text,'UTF8'))
$$;

CREATE FUNCTION public.lc_monthly_store(link public.lc_links,day0 date,origin jsonb) RETURNS void
LANGUAGE plpgsql SET search_path='' SET timezone='UTC' AS $$
DECLARE
  fields text[]:=ARRAY['org','period','asOf','cutoff','expected','sources','covered','unacknowledged','incomplete'];
  metrics text[]:=ARRAY['cxc','cxp','banks','revenue','costs'];
  totals jsonb:=origin->'expected';
  generated timestamptz;
  current_key bytea:=public.lc_monthly_key(link);
  previous public.lc_monthly_snapshots;
BEGIN
  IF link.receive_suspended THEN RAISE EXCEPTION 'LC_SUSPENDED'; END IF;
  IF jsonb_typeof(origin) IS DISTINCT FROM 'object' OR jsonb_typeof(totals) IS DISTINCT FROM 'object'
    THEN RAISE EXCEPTION 'LC_MONTHLY_INVALID'; END IF;
  IF NOT (origin ?& fields) OR origin-fields<>'{}' OR NOT (totals ?& metrics) OR totals-metrics<>'{}'
    OR origin->>'org' IS DISTINCT FROM link.org_id::text OR origin->>'period' IS DISTINCT FROM day0::text
    OR origin->>'cutoff' IS DISTINCT FROM link.cutoff::text
    OR coalesce(origin->>'asOf','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]([.][0-9]{1,6})?(Z|[+]00:00)$'
    OR NOT pg_input_is_valid(origin->>'asOf','timestamp with time zone')
    OR EXISTS (SELECT FROM jsonb_each(totals) v WHERE CASE jsonb_typeof(v.value)
      WHEN 'null' THEN false WHEN 'number' THEN abs(v.value::numeric)>90071992547409.91
        OR round(v.value::numeric,2)<>v.value::numeric ELSE true END)
    OR EXISTS (SELECT FROM unnest(ARRAY['sources','covered','unacknowledged','incomplete']) k
      WHERE jsonb_typeof(origin->k) IS DISTINCT FROM 'number' OR NOT pg_input_is_valid(origin->>k,'integer')
        OR left(origin->>k,1)='-')
    THEN RAISE EXCEPTION 'LC_MONTHLY_INVALID'; END IF;
  IF (origin->>'sources')::bigint<>(origin->>'covered')::bigint+(origin->>'unacknowledged')::bigint+(origin->>'incomplete')::bigint
    THEN RAISE EXCEPTION 'LC_MONTHLY_INVALID'; END IF;
  generated:=(origin->>'asOf')::timestamptz;
  IF generated<date_trunc('milliseconds',link.linked_at) OR generated<clock_timestamp()-interval '24 hours'
    OR generated>clock_timestamp()+interval '5 minutes' THEN RAISE EXCEPTION 'LC_MONTHLY_STALE'; END IF;

  INSERT INTO public.lc_monthly_snapshots AS s(company_id,period,connection_key,generated_at,expected,
    sources,covered,unacknowledged,incomplete)
  VALUES(link.company_id,day0,current_key,generated,totals,(origin->>'sources')::int,(origin->>'covered')::int,
    (origin->>'unacknowledged')::int,(origin->>'incomplete')::int)
  ON CONFLICT(company_id,period) DO UPDATE SET connection_key=excluded.connection_key,generated_at=excluded.generated_at,
    received_at=excluded.received_at,expected=excluded.expected,sources=excluded.sources,covered=excluded.covered,
    unacknowledged=excluded.unacknowledged,incomplete=excluded.incomplete
    WHERE s.connection_key<>excluded.connection_key OR s.generated_at<excluded.generated_at;
  IF NOT FOUND THEN
    -- Reintentar el mismo corte conserva incluso la hora de recepción.
    SELECT * INTO STRICT previous FROM public.lc_monthly_snapshots WHERE company_id=link.company_id AND period=day0;
    IF previous.generated_at<>generated THEN RAISE EXCEPTION 'LC_MONTHLY_STALE'; END IF;
    IF (previous.expected,previous.sources,previous.covered,previous.unacknowledged,previous.incomplete) IS DISTINCT FROM
      (totals,(origin->>'sources')::int,(origin->>'covered')::int,(origin->>'unacknowledged')::int,(origin->>'incomplete')::int)
      THEN RAISE EXCEPTION 'LC_MONTHLY_CONFLICT'; END IF;
  END IF;
END $$;

-- Se evalúa una sola vez el mismo auxiliar de lc_balances. Así se distingue
-- una cuenta clasificada con saldo cero de una métrica sin cuenta disponible.
CREATE FUNCTION public.lc_monthly_result(link public.lc_links,day0 date) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $$
DECLARE
  c text:=link.company_id;
  snap public.lc_monthly_snapshots;
  actual jsonb;
  missing jsonb;
  coverage jsonb;
  difference jsonb;
  origin jsonb;
  stale boolean;
  yr int:=extract(year FROM day0);
BEGIN
  SELECT * INTO snap FROM public.lc_monthly_snapshots WHERE company_id=c AND period=day0
    AND connection_key=public.lc_monthly_key(link);

  WITH totals AS (
    SELECT category,round(sum(amount),2) AS balance FROM public.lc_ledger(c,day0)
      WHERE category IS NOT NULL GROUP BY category
  )
  SELECT jsonb_object_agg(k,coalesce(t.balance,0)),
    coalesce(jsonb_agg(k ORDER BY k) FILTER(WHERE t.category IS NULL),'[]'),
    jsonb_object_agg(k,round((snap.expected->>k)::numeric-t.balance,2))
    INTO actual,missing,difference
    FROM unnest(ARRAY['cxc','cxp','banks','revenue','costs']) k LEFT JOIN totals t ON t.category=k;

  -- El universo pendiente coincide con el auxiliar de incidencias ya publicado.
  -- Una versión reemplazada nunca cuenta como otro acuse.
  WITH statuses AS (
    SELECT x.status FROM public.lc_closing_exceptions x WHERE x.company_id=c AND x.day<=day0::text
    UNION ALL
    SELECT p.status FROM public.lc_proposals p WHERE p.company_id=c AND p.status IN ('approved','linked')
      AND CASE WHEN p.data->>'state'='cancelled' THEN coalesce(p.data->>'cancelledOn',p.data->>'date')
        WHEN p.kind='rep' THEN coalesce(p.data->>'paymentOn',p.data->>'date')
        ELSE greatest(p.data->>'date',p.data->>'reclassifiedOn',p.data->>'cutoff') END<=day0::text
      AND NOT EXISTS (SELECT FROM public.lc_proposals n WHERE n.company_id=c AND n.source=p.source
        AND (n.kind=p.kind OR (p.source LIKE 'opening:%' AND p.kind IN ('receipt','payment') AND n.kind IN ('receipt','payment')))
        AND n.status<>'superseded' AND n.version>p.version)
  )
  SELECT jsonb_build_object('pending',count(*) FILTER(WHERE status='pending'),
    'blocked',count(*) FILTER(WHERE status='blocked'),'rejected',count(*) FILTER(WHERE status='rejected'),
    'approved',count(*) FILTER(WHERE status='approved'),'linked',count(*) FILTER(WHERE status='linked'),
    'unmapped',missing) INTO coverage FROM statuses;

  IF snap.company_id IS NOT NULL THEN
    stale:=snap.generated_at<statement_timestamp()-interval '24 hours' OR EXISTS (
      SELECT FROM public.lc_proposals p WHERE p.company_id=c
        AND p.updated_at>least(snap.generated_at,snap.received_at)
        AND least(p.data->>'date',p.data->>'paymentOn',p.data->>'cancelledOn')<=day0::text
    );
    origin:=jsonb_build_object('period',day0,'cutoff',link.cutoff,'asOf',snap.generated_at,'expected',snap.expected,
      'sources',snap.sources,'covered',snap.covered,'unacknowledged',snap.unacknowledged,
      'incomplete',snap.incomplete,'stale',stale);
  ELSE
    difference:=NULL;
  END IF;
  RETURN jsonb_build_object('period',day0,'cutoff',link.cutoff,'closed',public.is_period_locked(c,yr,extract(month FROM day0)::int),
    'yearClosed',public.is_period_locked(c,yr,13),'actual',actual,'coverage',coverage,'origin',origin,'difference',difference);
END $$;

CREATE FUNCTION public.lc_monthly_exchange(p_hash text,p_org uuid,p_period date,p_origin jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE link public.lc_links;
BEGIN
  link:=public.lc_monthly_scope(NULL,p_hash,p_org,p_period);
  IF p_origin IS NOT NULL THEN PERFORM public.lc_monthly_store(link,p_period,p_origin); END IF;
  RETURN public.lc_monthly_result(link,p_period);
END $$;

CREATE FUNCTION public.lc_monthly_close(p_company text,p_period date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE link public.lc_links;
BEGIN
  link:=public.lc_monthly_scope(p_company,NULL,NULL,p_period);
  RETURN public.lc_monthly_result(link,p_period);
END $$;

CREATE FUNCTION public.lc_monthly_detail(p_company text,p_period date,p_metric text,p_page int DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE items jsonb;
BEGIN
  PERFORM public.lc_monthly_scope(p_company,NULL,NULL,p_period);
  IF p_page IS NULL OR p_page NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'LC_PAGE'; END IF;
  IF p_metric='exceptions' THEN
    SELECT coalesce(jsonb_agg(t),'[]') INTO items FROM (
      SELECT event_id,kind,reference,day,uuid,reason,status,poliza_id FROM public.lc_closing_exceptions
        WHERE company_id=p_company AND day<=p_period::text
        ORDER BY version DESC,event_id OFFSET p_page*50 LIMIT 51
    ) t;
  ELSIF p_metric IN ('cxc','cxp','banks','revenue','costs') THEN
    SELECT coalesce(jsonb_agg(t),'[]') INTO items FROM (
      SELECT code,amount,day,reference,uuid,shipment,poliza_id,event_id FROM public.lc_ledger(p_company,p_period)
        WHERE category=p_metric AND amount<>0
        ORDER BY day DESC NULLS LAST,poliza_id,code,amount,reference,shipment,uuid,event_id OFFSET p_page*50 LIMIT 51
    ) t;
  ELSE RAISE EXCEPTION 'LC_CATEGORY'; END IF;
  RETURN jsonb_build_object('rows',items-50,'more',jsonb_array_length(items)>50);
END $$;

-- El cruce de ingresos y costos sí tiene identidad estable por documento.
-- Se suman todas sus pólizas del mes antes de devolver la página solicitada.
-- Una línea manual sin event_id o una factura sin asiento no son saldo cero.
CREATE FUNCTION public.lc_monthly_sources(p_hash text,p_org uuid,p_period date,p_metric text,p_sources jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE link public.lc_links; result jsonb;
BEGIN
  link:=public.lc_monthly_scope(NULL,p_hash,p_org,p_period);
  IF p_metric IS NULL OR p_metric NOT IN ('revenue','costs') OR jsonb_typeof(p_sources) IS DISTINCT FROM 'array'
    THEN RAISE EXCEPTION 'LC_MONTHLY_INVALID'; END IF;
  IF jsonb_array_length(p_sources) NOT BETWEEN 1 AND 50 OR EXISTS (
    SELECT FROM jsonb_array_elements(p_sources) x WHERE jsonb_typeof(x) IS DISTINCT FROM 'object'
      OR x-ARRAY['kind','source']<>'{}' OR coalesce(x->>'source','') !~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
      OR CASE WHEN p_metric='costs' THEN coalesce(x->>'kind','') NOT IN ('purchase','purchase_credit')
        ELSE coalesce(x->>'kind','') NOT IN ('sale','sale_credit') END
  ) OR EXISTS (SELECT FROM jsonb_array_elements(p_sources) x GROUP BY x->>'kind',lower(x->>'source') HAVING count(*)>1)
    THEN RAISE EXCEPTION 'LC_MONTHLY_INVALID'; END IF;
  WITH requested AS (
    SELECT x->>'kind' AS kind,x->>'source' AS source,i FROM jsonb_array_elements(p_sources) WITH ORDINALITY AS t(x,i)
  ), totals AS (
    SELECT r.i,round(sum(m.amount),2) AS amount,array_agg(DISTINCT m.poliza_id ORDER BY m.poliza_id) AS journals
      FROM public.lc_ledger(link.company_id,p_period) m
      JOIN public.lc_proposals e ON e.id=m.event_id AND e.company_id=link.company_id AND e.status IN ('approved','linked')
      JOIN requested r ON e.kind=r.kind AND lower(e.source)=lower(r.source)
      WHERE m.category=p_metric AND m.poliza_id IS NOT NULL GROUP BY r.i
  )
  SELECT jsonb_build_object('rows',jsonb_agg(jsonb_build_object('kind',r.kind,'source',r.source,
    'amount',t.amount,'polizas',coalesce(t.journals,'{}'::text[])) ORDER BY r.i))
    INTO result FROM requested r LEFT JOIN totals t ON t.i=r.i;
  RETURN result;
END $$;

REVOKE ALL ON FUNCTION public.lc_monthly_scope(text,text,uuid,date),public.lc_monthly_key(public.lc_links),
  public.lc_monthly_store(public.lc_links,date,jsonb),public.lc_monthly_result(public.lc_links,date),
  public.lc_monthly_exchange(text,uuid,date,jsonb),public.lc_monthly_close(text,date),
  public.lc_monthly_detail(text,date,text,int),public.lc_monthly_sources(text,uuid,date,text,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.lc_monthly_close(text,date),public.lc_monthly_detail(text,date,text,int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.lc_monthly_exchange(text,uuid,date,jsonb),public.lc_monthly_sources(text,uuid,date,text,jsonb)
  TO service_role;
NOTIFY pgrst,'reload schema';
