-- Inmutabilidad de asientos aprobados. Sólo la revisión de otro evento puede
-- invertirlos. No se cambian las RPC ni las pólizas del diario independiente.
CREATE TABLE public.lc_review_scope (
  xid xid8 NOT NULL,
  company_id text NOT NULL,
  original text NOT NULL,
  PRIMARY KEY(xid,company_id,original)
);
ALTER TABLE public.lc_review_scope ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lc_review_scope FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.lc_protect_journal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  previous text;
  target text;
  company text;
  target_origin text;
  target_key text;
BEGIN
  IF TG_TABLE_NAME='polizas' THEN
    IF TG_OP<>'DELETE' THEN
      previous:=NEW.reversed_poliza_id;
      IF previous IS NULL AND NEW.system_job_key LIKE 'REVERSE_PARTIAL:%' THEN
        previous:=split_part(NEW.system_job_key,':',2);
      END IF;
      IF previous IS NOT NULL AND EXISTS (
        SELECT FROM public.lc_proposals e WHERE e.company_id=NEW.company_id AND e.poliza_id=previous
          AND e.status IN ('approved','linked')
      ) AND NOT EXISTS (
        SELECT FROM public.lc_review_scope s WHERE s.xid=pg_current_xact_id()
          AND s.company_id=NEW.company_id AND s.original=previous
      ) THEN RAISE EXCEPTION 'LC_JOURNAL_LINKED'; END IF;
    END IF;
    IF TG_OP='INSERT' THEN RETURN NEW; END IF;
    target:=OLD.id;
    company:=OLD.company_id;
    target_origin:=OLD.origin;
    target_key:=OLD.system_job_key;
  ELSE
    target:=CASE WHEN TG_OP='INSERT' THEN NEW.poliza_id ELSE OLD.poliza_id END;
    SELECT p.company_id,p.origin,p.system_job_key INTO company,target_origin,target_key
      FROM public.polizas p WHERE p.id=target;
    IF TG_OP='UPDATE' AND NEW.poliza_id IS DISTINCT FROM OLD.poliza_id AND EXISTS (
      SELECT FROM public.lc_proposals e WHERE e.poliza_id=NEW.poliza_id AND e.status IN ('approved','linked')
    ) THEN RAISE EXCEPTION 'LC_JOURNAL_LINKED'; END IF;
  END IF;
  IF company IS NOT NULL AND EXISTS (SELECT FROM public.companies c WHERE c.id=company) AND (
    EXISTS (SELECT FROM public.lc_proposals e WHERE e.company_id=company AND e.poliza_id=target
      AND e.status IN ('approved','linked'))
    OR (target_origin='LIBRECARGA' AND target_key LIKE 'REVERSE%' AND NOT EXISTS (
      SELECT FROM public.lc_review_scope s WHERE s.xid=pg_current_xact_id() AND s.company_id=company
        AND s.original=split_part(target_key,':',2)
    ))
  ) THEN RAISE EXCEPTION 'LC_JOURNAL_LINKED'; END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.lc_protect_journal() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER lc_protect_header BEFORE INSERT OR UPDATE OR DELETE ON public.polizas
 FOR EACH ROW EXECUTE FUNCTION public.lc_protect_journal();
CREATE TRIGGER lc_protect_rows BEFORE INSERT OR UPDATE OR DELETE ON public.poliza_movements
 FOR EACH ROW EXECUTE FUNCTION public.lc_protect_journal();

-- Un acuse anterior huérfano debe aparecer en excepciones. No recrear la
-- póliza automáticamente ni marcar como huérfana una baja normal del puente.
UPDATE public.lc_proposals e SET status='blocked',
  reason='Póliza ausente o revertida en el diario. Revisa el auxiliar y reprocesa el origen.'
WHERE e.status IN ('approved','linked') AND e.poliza_id IS NOT NULL
  AND e.data->>'state'='active'
  AND NOT public.lc_posted(e.company_id,e.poliza_id,e.data->>'uuid')
  AND NOT EXISTS (SELECT FROM public.lc_proposals n WHERE n.company_id=e.company_id
    AND n.source=e.source AND n.status IN ('approved','linked') AND n.version>e.version
    AND (n.kind=e.kind OR e.source LIKE 'opening:%'));

-- La cuenta y el saldo usados para cotejar una apertura quedan en la propuesta.
CREATE FUNCTION public.lc_opening_account(c text,k text,party text) RETURNS text
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT m.account_id FROM public.lc_mappings m
 WHERE m.company_id=c AND m.key IN (
   CASE WHEN k LIKE 'sale%' THEN 'role:receivable' WHEN k LIKE 'purchase%' THEN 'role:payable'
        WHEN k='advance' THEN 'role:advance_supplier' END,
   CASE WHEN k LIKE 'sale%' THEN 'party:customer:'||party WHEN k LIKE 'purchase%' THEN 'party:supplier:'||party END)
 ORDER BY (m.key LIKE 'party:%') DESC LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.lc_opening_account(text,text,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.lc_capture_opening() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE acc text;
BEGIN
  acc:=public.lc_opening_account(NEW.company_id,NEW.kind,NEW.data->>'thirdParty');
  NEW.data:=NEW.data||jsonb_build_object('openingAccount',acc,
    'existingBalance',public.lc_balances(NEW.company_id,(NEW.data->>'cutoff')::date-1)->'accounts'->acc);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.lc_capture_opening() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER lc_capture_opening BEFORE INSERT ON public.lc_proposals FOR EACH ROW
  WHEN (NEW.data->>'opening'='true' AND NEW.source NOT LIKE 'opening:%' AND NEW.status='pending')
  EXECUTE FUNCTION public.lc_capture_opening();

-- Conciliar el diario definitivo sin cambiar el resumen nativo de otros clientes.
-- Las cuentas de tránsito PUE se comparan con la deuda hasta su aplicación.
CREATE OR REPLACE FUNCTION public.lc_ledger(p_company text,p_period date)
RETURNS TABLE(account_id text,category text,amount numeric,day date,poliza_id text,reference text,
  uuid text,event_id uuid,shipment text,code text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  WITH classified AS (
    SELECT a.*,
      EXISTS(SELECT FROM public.lc_mappings x WHERE x.company_id=p_company AND x.account_id=a.id AND x.key='clearing:receipt') AS is_receipt,
      EXISTS(SELECT FROM public.lc_mappings x WHERE x.company_id=p_company AND x.account_id=a.id AND x.key='clearing:payment') AS is_payment,
      CASE
      WHEN EXISTS(SELECT FROM public.lc_mappings x WHERE x.company_id=p_company AND x.account_id=a.id AND x.key LIKE 'bank:%') THEN 'banks'
      WHEN EXISTS(SELECT FROM public.lc_mappings x WHERE x.company_id=p_company AND x.account_id=a.id AND (x.key='role:receivable' OR x.key LIKE 'party:customer:%')) THEN 'cxc'
      WHEN EXISTS(SELECT FROM public.lc_mappings x WHERE x.company_id=p_company AND x.account_id=a.id AND (x.key='role:payable' OR x.key LIKE 'party:supplier:%')) THEN 'cxp'
      WHEN a.code LIKE '105%' THEN 'cxc' WHEN a.code LIKE '201%' THEN 'cxp' WHEN a.code LIKE '102%' THEN 'banks'
      WHEN a.type='INGRESOS' THEN 'revenue' WHEN a.type='COSTOS' THEN 'costs' END AS category
    FROM public.accounts a WHERE a.company_id=p_company AND (a.is_affectable OR coalesce(a.initial_balance,0)<>0 OR EXISTS (
      SELECT FROM public.poliza_movements m WHERE m.account_id=a.id))
  ), journal AS (
    SELECT a.id,CASE
      WHEN a.type='GASTOS' AND e.kind IN ('purchase','purchase_credit') AND s.shipment_id IS NOT NULL
        THEN 'costs'
      WHEN e.kind IN ('sale','sale_credit','receipt') AND a.is_receipt THEN 'cxc'
      WHEN e.kind IN ('purchase','purchase_credit','payment') AND a.is_payment THEN 'cxp'
      ELSE a.category END AS category, (m.cargo-m.abono) *
      CASE WHEN e.kind IN ('sale','sale_credit','receipt') AND a.is_receipt THEN 1
        WHEN e.kind IN ('purchase','purchase_credit','payment') AND a.is_payment THEN -1
        WHEN a.category='revenue' THEN -1 WHEN a.category='costs' THEN 1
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
    WHERE p.company_id=p_company AND p.periodo<>13 AND p.review_status='APROBADA'
      AND (a.category IS NULL OR a.category NOT IN ('costs','revenue') OR
        e.kind IN ('sale','purchase','sale_credit','purchase_credit') OR e.id IS NULL)
  )
  SELECT a.id,a.category,CASE WHEN a.category IN ('revenue','costs') THEN 0 ELSE coalesce(a.initial_balance,0) END,
    NULL::date,NULL::text,'Saldo inicial',NULL::text,NULL::uuid,NULL::text,a.code FROM classified a
  UNION ALL SELECT j.* FROM journal j WHERE j.day<=p_period
    AND (j.category IS NULL OR j.category NOT IN ('costs','revenue') OR j.day>=date_trunc('month',p_period)::date)
$$;

-- Conservar el motor de revisión, incluidos sus candados de periodo, partida doble
-- y aprobaciones concurrentes. Las comprobaciones comparten el bloqueo de empresa.
ALTER FUNCTION public.lc_review(text,uuid,text,text,jsonb,jsonb,jsonb) RENAME TO lc_review_fin19;
REVOKE ALL ON FUNCTION public.lc_review_fin19(text,uuid,text,text,jsonb,jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.lc_review(p_company text,p_event uuid,p_action text,p_reason text,
  p_poliza jsonb,p_movements jsonb,p_cfdi jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  e public.lc_proposals;
  cutoff date;
  account text;
  balance numeric;
  nominal numeric;
  signed_amount numeric;
  result jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_company_role(p_company,'CONTADOR') THEN
    RAISE EXCEPTION 'LC_FORBIDDEN';
  END IF;
  SELECT l.cutoff INTO cutoff FROM public.lc_links l JOIN public.companies c ON c.id=l.company_id
    AND upper(trim(c.rfc))=l.rfc AND c.librecarga_enabled WHERE l.company_id=p_company AND l.active FOR UPDATE OF l;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_NOT_CONNECTED'; END IF;
  SELECT * INTO e FROM public.lc_proposals WHERE id=p_event AND company_id=p_company FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_UNKNOWN_EVENT'; END IF;
  IF e.status IN ('approved','linked') AND e.poliza_id IS NOT NULL AND e.data->>'state'='active'
     AND NOT public.lc_posted(p_company,e.poliza_id,e.data->>'uuid') THEN
    RAISE EXCEPTION 'LC_JOURNAL_OUTDATED';
  END IF;
  IF p_action='approve' AND e.status='pending' THEN
    IF e.kind IN ('transfer','advance') AND e.data->>'state'='cancelled'
       AND nullif(e.data->>'cancelledOn','') IS NULL THEN RAISE EXCEPTION 'LC_REVERSAL_DATE_MISSING'; END IF;
    IF e.kind='payment' AND e.source LIKE 'bank:%' AND e.previous_poliza_id IS NOT NULL THEN
      PERFORM pg_advisory_xact_lock(hashtextextended(p_company||':commission:'||e.source,0));
      IF EXISTS (SELECT FROM public.lc_proposals c WHERE c.company_id=p_company
        AND c.kind='commission_payment' AND c.status='approved' AND c.data->>'state'='active'
        AND c.data->>'support'=e.source AND public.lc_posted(p_company,c.poliza_id,NULL))
        THEN RAISE EXCEPTION 'LC_COMMISSION_STILL_APPLIED'; END IF;
    END IF;
    IF e.data->>'opening'='true' AND e.source NOT LIKE 'opening:%' AND e.data->>'state'='active' THEN
      PERFORM 1 FROM public.lc_mappings m WHERE m.company_id=p_company
        AND m.account_id=e.data->>'openingAccount' FOR SHARE;
      account:=public.lc_opening_account(p_company,e.kind,e.data->>'thirdParty');
      PERFORM 1 FROM public.accounts a WHERE a.id=account AND a.company_id=p_company AND a.is_affectable FOR UPDATE;
      IF NOT FOUND OR account IS DISTINCT FROM e.data->>'openingAccount'
        OR cutoff IS DISTINCT FROM (e.data->>'cutoff')::date THEN RAISE EXCEPTION 'LC_OPENING_CHANGED'; END IF;
      balance:=(public.lc_balances(p_company,cutoff-1)->'accounts'->>account)::numeric;
      IF balance IS NULL OR balance IS DISTINCT FROM (e.data->>'existingBalance')::numeric
        THEN RAISE EXCEPTION 'LC_OPENING_CHANGED'; END IF;
      nominal:=(p_poliza->>'openingSourceAmount')::numeric;
      IF nominal IS NULL OR nominal<0 OR (nominal=0) IS DISTINCT FROM coalesce((p_poliza->>'evidenceOnly')::boolean,false)
        THEN RAISE EXCEPTION 'LC_VERIFY_OPENING'; END IF;
      signed_amount:=nominal*CASE WHEN e.kind IN ('purchase','sale_credit') THEN -1 ELSE 1 END;
      IF nominal>0 AND NOT EXISTS (
        SELECT FROM jsonb_array_elements(p_movements) m WHERE m->>'accountId'=account
          AND (m->>'cargo')::numeric-(m->>'abono')::numeric=round(signed_amount*(e.data->>'rate')::numeric,2)
          AND (e.data->>'currency'='MXN' OR (m->>'monedaOrigen'=e.data->>'currency'
            AND (m->>'tipoCambio')::numeric=(e.data->>'rate')::numeric
            AND (m->>'cargoMe')::numeric-(m->>'abonoMe')::numeric=signed_amount))
      ) THEN RAISE EXCEPTION 'LC_VERIFY_OPENING'; END IF;
    END IF;
    -- Incluso si después cambió el catálogo, la deuda se descarga en el
    -- auxiliar acreditado en la factura extranjera. Una discrepancia requiere cotejo.
    IF e.kind IN ('payment','advance_apply') AND e.data->>'state'='active' AND EXISTS (
      SELECT FROM jsonb_array_elements(e.data->'applications') a
      JOIN public.lc_proposals invoice ON invoice.company_id=p_company AND invoice.kind='purchase'
        AND invoice.source=a->>'id' AND invoice.status IN ('approved','linked')
        AND invoice.data->>'foreign'='true' AND invoice.data->>'state'='active'
        AND public.lc_posted(p_company,invoice.poliza_id,NULL)
      WHERE NOT EXISTS (
        SELECT FROM public.poliza_movements pm JOIN jsonb_array_elements(p_movements) m
          ON pm.account_id=m->>'accountId' AND (m->>'cargo')::numeric>0
        WHERE pm.poliza_id=invoice.poliza_id AND pm.abono>0
      )
    ) THEN RAISE EXCEPTION 'LC_SUPPLIER_ACCOUNT_CHANGED'; END IF;
    IF e.previous_poliza_id IS NOT NULL THEN
      INSERT INTO public.lc_review_scope VALUES(pg_current_xact_id(),p_company,e.previous_poliza_id);
    END IF;
  END IF;
  result:=public.lc_review_fin19(p_company,p_event,p_action,p_reason,p_poliza,p_movements,p_cfdi);
  IF e.previous_poliza_id IS NOT NULL THEN
    DELETE FROM public.lc_review_scope s WHERE s.xid=pg_current_xact_id() AND s.company_id=p_company AND s.original=e.previous_poliza_id;
  END IF;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.lc_review(text,uuid,text,text,jsonb,jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.lc_review(text,uuid,text,text,jsonb,jsonb,jsonb) TO authenticated;
-- El error también distingue el corte cuando el emisor perdió su estado local.
CREATE OR REPLACE FUNCTION public.lc_connect(p_code text,p_org uuid,p_rfc text,p_cutoff date,p_hash text) RETURNS text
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
  IF EXISTS (SELECT FROM public.lc_links l WHERE l.company_id=company AND l.org_id=p_org
    AND l.rfc=p_rfc AND NOT l.active AND l.cutoff<>p_cutoff) THEN RAISE EXCEPTION 'LC_CUTOFF_MISMATCH'; END IF;
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash)
    VALUES(company,p_org,p_rfc,p_cutoff,p_hash)
  ON CONFLICT(company_id) DO UPDATE SET token_hash=p_hash,active=true,revoked_at=null,linked_at=now()
    WHERE NOT lc_links.active AND lc_links.org_id=p_org AND lc_links.rfc=p_rfc AND lc_links.cutoff=p_cutoff;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_ALREADY_CONNECTED'; END IF;
  INSERT INTO public.lc_changes(company_id,status) VALUES(company,'connected');
  RETURN company;
END $$;
NOTIFY pgrst,'reload schema';
