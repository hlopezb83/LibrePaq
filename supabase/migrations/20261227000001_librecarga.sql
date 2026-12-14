-- Conexiones y propuestas separadas del diario hasta la aprobación humana.
CREATE TABLE public.lc_links (
  company_id text PRIMARY KEY REFERENCES public.companies ON DELETE CASCADE,
  org_id uuid NOT NULL UNIQUE,
  rfc text NOT NULL,
  cutoff date NOT NULL,
  active boolean NOT NULL DEFAULT true,
  token_hash text NOT NULL UNIQUE,
  linked_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
CREATE TABLE public.lc_codes (
  company_id text PRIMARY KEY REFERENCES public.companies ON DELETE CASCADE,
  code_hash text NOT NULL UNIQUE,
  issued_by uuid NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE TABLE public.lc_mappings (
  company_id text NOT NULL REFERENCES public.companies ON DELETE CASCADE,
  key text NOT NULL CHECK (length(trim(key)) BETWEEN 1 AND 240),
  account_id text REFERENCES public.accounts(id),
  segment_id text REFERENCES public.business_segments(id),
  PRIMARY KEY(company_id,key),
  CHECK (num_nonnulls(account_id,segment_id)=1)
);
CREATE TABLE public.lc_proposals (
  id uuid PRIMARY KEY,
  company_id text NOT NULL REFERENCES public.companies ON DELETE CASCADE,
  kind text NOT NULL,
  source text NOT NULL,
  version bigint NOT NULL CHECK(version>0),
  digest text NOT NULL,
  data jsonb NOT NULL,
  status text NOT NULL CHECK(status IN ('pending','blocked','rejected','approved','linked','superseded')),
  reason text,
  poliza_id text,
  previous_poliza_id text,
  reviewed_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(company_id,kind,source,version)
);
CREATE INDEX lc_inbox ON public.lc_proposals(company_id,status,created_at);
CREATE INDEX lc_document ON public.lc_proposals(company_id,upper(data->>'uuid'));
CREATE TABLE public.lc_changes (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  company_id text NOT NULL REFERENCES public.companies ON DELETE CASCADE,
  event_id uuid,
  status text NOT NULL,
  reason text,
  poliza_id text,
  actor uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX lc_changes_by_company ON public.lc_changes(company_id,seq);
ALTER TABLE public.lc_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lc_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lc_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lc_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lc_mappings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lc_codes,public.lc_links,public.lc_proposals,public.lc_changes,public.lc_mappings FROM public, anon, authenticated;
GRANT ALL ON public.lc_codes,public.lc_links,public.lc_proposals,public.lc_changes,public.lc_mappings TO service_role;
GRANT SELECT(company_id,org_id,rfc,cutoff,active,linked_at,revoked_at) ON public.lc_links TO authenticated;
GRANT SELECT ON public.lc_proposals,public.lc_changes TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.lc_mappings TO authenticated;
CREATE POLICY lc_link_reader ON public.lc_links FOR SELECT TO authenticated
  USING(public.has_company_role(company_id,'CONTADOR'));
CREATE POLICY lc_proposal_reader ON public.lc_proposals FOR SELECT TO authenticated
  USING(public.has_company_role(company_id,'CONTADOR'));
CREATE POLICY lc_change_reader ON public.lc_changes FOR SELECT TO authenticated
  USING(public.has_company_role(company_id,'CONTADOR'));
CREATE POLICY lc_mapping_admin ON public.lc_mappings FOR ALL TO authenticated
  USING(public.has_company_role(company_id,'CONTADOR'))
  WITH CHECK(public.has_company_role(company_id,'CONTADOR') AND
    (account_id IS NULL OR EXISTS (SELECT 1 FROM public.accounts a WHERE a.id=account_id AND a.company_id=lc_mappings.company_id AND a.is_affectable))
    AND (segment_id IS NULL OR EXISTS (SELECT 1 FROM public.business_segments s WHERE s.id=segment_id AND s.company_id=lc_mappings.company_id AND s.is_active)));

CREATE FUNCTION public.lc_issue_code(p_company text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  code text := replace(gen_random_uuid()::text,'-','');
BEGIN
  IF NOT public.has_company_role(p_company,'SOCIO') THEN RAISE EXCEPTION 'LC_FORBIDDEN'; END IF;
  IF EXISTS (SELECT FROM public.lc_links WHERE company_id=p_company AND active) THEN
    RAISE EXCEPTION 'LC_ALREADY_CONNECTED';
  END IF;
  INSERT INTO public.lc_codes VALUES(p_company,encode(sha256(convert_to(code,'UTF8')),'hex'),auth.uid(),now()+interval '10 minutes')
  ON CONFLICT(company_id) DO UPDATE SET code_hash=excluded.code_hash,issued_by=excluded.issued_by,expires_at=excluded.expires_at;
  RETURN code;
END $$;

CREATE FUNCTION public.lc_connect(p_code text,p_org uuid,p_rfc text,p_cutoff date,p_hash text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  company text;
BEGIN
  IF p_hash !~ '^[0-9a-f]{64}$' OR p_rfc !~ '^[A-ZÑ&]{3,4}[0-9]{6}[0-9A-Z]{3}$' THEN RAISE EXCEPTION 'LC_BAD_LINK'; END IF;
  SELECT company_id INTO company FROM public.lc_links
    WHERE org_id=p_org AND token_hash=p_hash AND rfc=p_rfc AND cutoff=p_cutoff AND active;
  IF FOUND THEN RETURN company; END IF;
  DELETE FROM public.lc_codes WHERE code_hash=encode(sha256(convert_to(p_code,'UTF8')),'hex')
    AND expires_at>clock_timestamp() RETURNING company_id INTO company;
  IF company IS NULL OR NOT EXISTS(SELECT FROM public.companies WHERE id=company AND upper(trim(rfc))=p_rfc) THEN
    RAISE EXCEPTION 'LC_INVALID_CODE_OR_RFC';
  END IF;
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash)
    VALUES(company,p_org,p_rfc,p_cutoff,p_hash)
  ON CONFLICT(company_id) DO UPDATE SET token_hash=p_hash,active=true,revoked_at=null,linked_at=now()
    WHERE NOT lc_links.active AND lc_links.org_id=p_org AND lc_links.rfc=p_rfc AND lc_links.cutoff=p_cutoff;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_ALREADY_CONNECTED'; END IF;
  INSERT INTO public.lc_changes(company_id,status) VALUES(company,'connected');
  RETURN company;
END $$;

CREATE FUNCTION public.lc_revoke(p_company text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND NOT public.has_company_role(p_company,'SOCIO') THEN
    RAISE EXCEPTION 'LC_FORBIDDEN';
  END IF;
  DELETE FROM public.lc_codes WHERE company_id=p_company;
  UPDATE public.lc_links SET active=false,revoked_at=now() WHERE company_id=p_company AND active;
  IF FOUND THEN INSERT INTO public.lc_changes(company_id,status) VALUES(p_company,'revoked'); END IF;
END $$;

CREATE FUNCTION public.lc_track() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  -- Serializar por empresa evita adelantar el cursor a otro acuse sin confirmar.
  PERFORM 1 FROM public.lc_links WHERE company_id=NEW.company_id FOR UPDATE;
  NEW.updated_at := clock_timestamp();
  INSERT INTO public.lc_changes(company_id,event_id,status,reason,poliza_id)
    VALUES(NEW.company_id,NEW.id,NEW.status,NEW.reason,NEW.poliza_id);
  RETURN NEW;
END $$;
CREATE TRIGGER track_lc_event BEFORE INSERT OR UPDATE ON public.lc_proposals
  FOR EACH ROW EXECUTE FUNCTION public.lc_track();

REVOKE ALL ON FUNCTION public.lc_issue_code(text),public.lc_revoke(text),public.lc_connect(text,uuid,text,date,text),public.lc_track() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.lc_issue_code(text),public.lc_revoke(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.lc_connect(text,uuid,text,date,text),public.lc_revoke(text) TO service_role;

-- Las asignaciones sobreviven en la bitácora del evento. Los informes usan los movimientos confirmados.
CREATE TABLE public.lc_shipments (
  movement_id text PRIMARY KEY REFERENCES public.poliza_movements(id) ON DELETE CASCADE,
  company_id text NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  event_id uuid NOT NULL REFERENCES public.lc_proposals(id) ON DELETE CASCADE,
  shipment_id text NOT NULL,
  reference text NOT NULL,
  mode text NOT NULL
);
CREATE INDEX lc_shipment_lookup ON public.lc_shipments(company_id,shipment_id);
ALTER TABLE public.lc_shipments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lc_shipments FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.lc_shipments TO authenticated;
CREATE POLICY lc_shipment_reader ON public.lc_shipments FOR SELECT TO authenticated
  USING(public.has_company_role(company_id,'CONTADOR'));

-- El detalle y el tablero utilizan exactamente las mismas filas, incluida la apertura.
CREATE FUNCTION public.lc_ledger(p_company text,p_period date)
RETURNS TABLE(account_id text,category text,amount numeric,day date,poliza_id text,reference text,
  uuid text,event_id uuid,shipment text,code text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  WITH classified AS (
    SELECT a.*,CASE
      WHEN EXISTS(SELECT FROM public.lc_mappings x WHERE x.company_id=p_company AND x.account_id=a.id AND x.key LIKE 'bank:%') THEN 'banks'
      WHEN EXISTS(SELECT FROM public.lc_mappings x WHERE x.company_id=p_company AND x.account_id=a.id AND (x.key='role:receivable' OR x.key LIKE 'party:customer:%')) THEN 'cxc'
      WHEN EXISTS(SELECT FROM public.lc_mappings x WHERE x.company_id=p_company AND x.account_id=a.id AND (x.key='role:payable' OR x.key LIKE 'party:supplier:%')) THEN 'cxp'
      WHEN a.code LIKE '105%' THEN 'cxc' WHEN a.code LIKE '201%' THEN 'cxp' WHEN a.code LIKE '102%' THEN 'banks'
      WHEN a.type='INGRESOS' THEN 'revenue' WHEN a.type='COSTOS' THEN 'costs' END AS category
    FROM public.accounts a WHERE a.company_id=p_company AND a.is_affectable
  ), journal AS (
    SELECT a.id,a.category, (m.cargo-m.abono) *
      CASE WHEN a.category='revenue' THEN -1 WHEN a.category='costs' THEN 1
        WHEN a.nature='ACREEDORA' THEN -1 ELSE 1 END AS amount,
      (p.fecha AT TIME ZONE 'America/Mexico_City')::date AS day,p.id AS poliza_id,
      coalesce(e.data->>'reference',nullif(m.referencia,''),p.concepto) AS reference,
      coalesce(m.cfdi_uuid,e.data->>'uuid') AS uuid,e.id AS event_id,s.reference AS shipment,a.code
    FROM public.polizas p JOIN public.poliza_movements m ON p.id=m.poliza_id
    JOIN classified a ON a.id=m.account_id
    LEFT JOIN public.lc_shipments s ON s.company_id=p_company AND s.movement_id=m.id
    LEFT JOIN LATERAL (SELECT z.* FROM public.lc_proposals z WHERE z.company_id=p_company
      AND z.poliza_id=coalesce(p.reversed_poliza_id,p.id) AND z.status IN ('approved','linked')
      ORDER BY z.version LIMIT 1) e ON true
    WHERE p.company_id=p_company AND p.periodo<>13
      AND (a.category IS NULL OR a.category NOT IN ('costs','revenue') OR
        e.kind IN ('sale','purchase','sale_credit','purchase_credit') OR e.id IS NULL)
  )
  SELECT a.id,a.category,CASE WHEN a.category IN ('revenue','costs') THEN 0 ELSE coalesce(a.initial_balance,0) END,
    NULL::date,NULL::text,'Saldo inicial',NULL::text,NULL::uuid,NULL::text,a.code FROM classified a
  UNION ALL SELECT j.* FROM journal j WHERE j.day<=p_period
    AND (j.category IS NULL OR j.category NOT IN ('costs','revenue') OR j.day>=date_trunc('month',p_period)::date)
$$;
REVOKE ALL ON FUNCTION public.lc_ledger(text,date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.lc_ledger(text,date) TO service_role;
CREATE INDEX lc_proposals_posted ON public.lc_proposals(company_id,poliza_id,version) WHERE poliza_id IS NOT NULL;

CREATE FUNCTION public.lc_balances(p_company text,p_period date) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  WITH classified AS (
    SELECT account_id AS id,category,sum(amount) AS balance FROM public.lc_ledger(p_company,p_period)
    GROUP BY account_id,category
  )
  SELECT jsonb_build_object(
    'cxc',coalesce(sum(balance) FILTER(WHERE category='cxc'),0),
    'cxp',coalesce(sum(balance) FILTER(WHERE category='cxp'),0),
    'banks',coalesce(sum(balance) FILTER(WHERE category='banks'),0),
    'revenue',coalesce(sum(balance) FILTER(WHERE category='revenue'),0),
    'costs',coalesce(sum(balance) FILTER(WHERE category='costs'),0),
    'accounts',coalesce(jsonb_object_agg(id,balance),'{}'::jsonb))
  FROM classified
$$;
REVOKE ALL ON FUNCTION public.lc_balances(text,date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.lc_balances(text,date) TO service_role;

-- La bóveda normaliza un REP con Totales.MontoTotalPagos a pesos.
-- Conservar la moneda del cobro en la propuesta y comparar una sola vez.
CREATE FUNCTION public.lc_amount_matches(p_kind text,p_item jsonb,p_currency text,p_total numeric) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT coalesce(CASE
    WHEN p_currency=p_item->>'currency' THEN p_total=round((p_item->>'amount')::numeric,2)
    WHEN p_kind='rep' AND p_currency='MXN' AND (p_item->>'rate')::numeric>0
      THEN p_total=round((p_item->>'amount')::numeric*(p_item->>'rate')::numeric,2)
    ELSE false END,false)
$$;
REVOKE ALL ON FUNCTION public.lc_amount_matches(text,jsonb,text,numeric) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.lc_receive(p_hash text,p_event jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  link public.lc_links;
  result public.lc_proposals;
  last_event public.lc_proposals;
  item jsonb := p_event->'data';
  ev_id uuid := (p_event->>'id')::uuid;
  ev_kind text := p_event->>'kind';
  ev_source text := p_event->>'source';
  ev_version bigint := (p_event->>'version')::bigint;
  fingerprint text := encode(sha256(convert_to(item::text,'UTF8')),'hex');
  doc public.cfdi_documents;
  account text;
  balance numeric;
  opening boolean;
  state text := 'pending';
  issue text := nullif(item->>'issue','');
  prior text;
  matched text;
BEGIN
  SELECT l.* INTO link FROM public.lc_links l JOIN public.companies c ON c.id=l.company_id
    WHERE l.token_hash=p_hash AND l.org_id=(p_event->>'org')::uuid AND l.active AND upper(trim(c.rfc))=l.rfc FOR UPDATE OF l;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_NOT_CONNECTED'; END IF;
  SELECT * INTO result FROM public.lc_proposals WHERE id=ev_id;
  IF FOUND THEN
    IF result.company_id<>link.company_id OR result.digest<>fingerprint OR result.kind<>ev_kind
       OR result.source<>ev_source OR result.version<>ev_version THEN RAISE EXCEPTION 'LC_EVENT_CONFLICT'; END IF;
  ELSE
    SELECT * INTO last_event FROM public.lc_proposals WHERE company_id=link.company_id
      AND kind=ev_kind AND source=ev_source ORDER BY version DESC LIMIT 1;
    opening := (item->>'date')::date < link.cutoff;
    IF ev_version=last_event.version THEN RAISE EXCEPTION 'LC_VERSION_CONFLICT'; END IF;
    IF ev_version<last_event.version THEN state:='superseded';
    ELSIF last_event.digest=fingerprint AND last_event.status IN ('approved','linked') THEN
      state:='linked'; matched:=last_event.poliza_id; issue:='Mismo contenido, sin nuevo asiento';
    ELSE
      SELECT p.poliza_id INTO prior FROM public.lc_proposals p
        WHERE p.company_id=link.company_id AND p.kind=ev_kind AND p.source=ev_source AND p.status IN ('approved','linked')
          AND p.poliza_id IS NOT NULL AND p.data->>'state'='active'
          AND NOT EXISTS (SELECT FROM public.polizas z WHERE z.company_id=p.company_id AND z.reversed_poliza_id=p.poliza_id)
        ORDER BY p.version DESC LIMIT 1;
      IF item->>'state'='excluded' AND prior IS NOT NULL THEN
        state:='blocked'; issue:='El movimiento contabilizado quedó excluido. Verificar su baja en el origen.';
      ELSIF opening AND issue IS NOT NULL AND item->>'state'<>'excluded' AND prior IS NULL THEN
        state:='blocked';
      ELSIF item->>'state'='excluded' OR (opening AND coalesce((item->>'openAmount')::numeric,0)<=0 AND prior IS NULL) THEN
        state:='superseded'; issue:='Fuera del alcance del corte';
      ELSIF item->>'state'='cancelled' THEN
        IF prior IS NULL AND opening AND coalesce((item->>'openAmount')::numeric,0)>0 THEN
          state:='blocked'; issue:='Verificar la apertura y la baja posterior al corte antes de ajustar';
        ELSIF prior IS NULL THEN state:='linked'; issue:='Cancelación sin póliza activa'; END IF;
      ELSIF issue IS NOT NULL OR item->>'state'='pending' THEN
        state:='blocked'; issue:=coalesce(issue,'Falta confirmación del origen');
      ELSIF (item->>'rate')::numeric IS NULL OR (item->>'rate')::numeric<=0 THEN
        state:='blocked'; issue:='Tipo de cambio pendiente';
      END IF;
      IF nullif(item->>'uuid','') IS NOT NULL AND ev_kind IN ('sale','purchase','sale_credit','purchase_credit','rep') THEN
        SELECT * INTO doc FROM public.cfdi_documents d WHERE d.company_id=link.company_id AND upper(d.uuid)=upper(item->>'uuid');
        IF FOUND THEN
          IF item->>'state'='cancelled' THEN
            IF doc.poliza_id IS NOT NULL THEN prior:=doc.poliza_id; state:='pending'; issue:=NULL; END IF;
          ELSIF doc.status_sat='CANCELADO' OR NOT public.lc_amount_matches(ev_kind,item,doc.moneda,doc.total)
              OR (ev_kind='rep' AND doc.tipo_comprobante<>'P')
              OR (ev_kind LIKE '%credit' AND doc.tipo_comprobante<>'E')
              OR (ev_kind IN ('sale','purchase') AND doc.tipo_comprobante NOT IN ('I','T'))
              OR doc.direction IS DISTINCT FROM (CASE WHEN ev_kind IN ('purchase','purchase_credit') OR ev_source LIKE 'supplier:%'
                THEN 'RECIBIDO' ELSE 'EMITIDO' END)
              OR (nullif(doc.xml_raw,'') IS NOT NULL AND item->>'xml' IS NOT NULL
              AND trim(doc.xml_raw)<>trim(item->>'xml')) THEN
            state:='blocked'; issue:='CFDI cancelado o discrepancia con la Bóveda';
          ELSIF doc.poliza_id IS NOT NULL AND prior IS NULL THEN
            state:='linked'; matched:=doc.poliza_id; issue:='Ya contabilizado en LibrePaq';
          END IF;
        END IF;
      END IF;
      IF opening AND state='pending' AND item->>'state'='active' THEN
        SELECT account_id INTO account FROM public.lc_mappings WHERE company_id=link.company_id AND key=CASE
          WHEN ev_source LIKE 'opening:%' THEN 'bank:'||(item->>'bankId')
          WHEN ev_kind IN ('sale','sale_credit') THEN 'role:receivable'
          WHEN ev_kind IN ('purchase','purchase_credit') THEN 'role:payable'
          ELSE 'role:advance_supplier' END;
        IF ev_kind IN ('sale','purchase','sale_credit','purchase_credit') AND item->>'thirdParty' IS NOT NULL THEN
          account:=coalesce((SELECT account_id FROM public.lc_mappings WHERE company_id=link.company_id
            AND key='party:'||CASE WHEN ev_kind IN ('sale','sale_credit') THEN 'customer:' ELSE 'supplier:' END
              ||(item->>'thirdParty')),account);
        END IF;
        balance := (public.lc_balances(link.company_id,link.cutoff-1)->'accounts'->>account)::numeric;
        IF account IS NULL THEN state:='blocked'; issue:='Asigna la cuenta de apertura y reprocesa el movimiento'; END IF;
        item:=item||jsonb_build_object('opening',true,'cutoff',link.cutoff,'existingBalance',balance);
      END IF;
      UPDATE public.lc_proposals SET status='superseded' WHERE company_id=link.company_id AND kind=ev_kind
        AND source=ev_source AND status IN ('pending','blocked');
    END IF;
    INSERT INTO public.lc_proposals(id,company_id,kind,source,version,digest,data,status,reason,poliza_id,previous_poliza_id)
      VALUES(ev_id,link.company_id,ev_kind,ev_source,ev_version,fingerprint,item,state,issue,matched,prior) RETURNING * INTO result;
  END IF;
  RETURN jsonb_build_object('id',result.id,'status',result.status,'reason',result.reason,'poliza_id',result.poliza_id);
END $$;
REVOKE ALL ON FUNCTION public.lc_receive(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.lc_receive(text,jsonb) TO service_role;

