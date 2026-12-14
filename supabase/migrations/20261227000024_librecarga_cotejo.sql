-- Misma precedencia que trade(): equivalencia explícita, RFC único y cuenta general.
CREATE FUNCTION public.lc_opening_account(c text,k text,party text,fiscal text) RETURNS text
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE
  supplier boolean:=k LIKE 'purchase%';
  acc text;
  matches integer;
BEGIN
  IF k NOT LIKE 'sale%' AND NOT supplier THEN RETURN public.lc_opening_account(c,k,party); END IF;
  SELECT account_id INTO acc FROM public.lc_mappings WHERE company_id=c AND
    key=CASE WHEN supplier THEN 'party:supplier:' ELSE 'party:customer:' END||party;
  IF FOUND THEN RETURN acc; END IF;
  SELECT count(*),min(a.id) INTO matches,acc FROM public.third_parties t
    LEFT JOIN public.accounts a ON a.company_id=t.company_id AND a.code=t.cuenta_contrapartida_code AND a.is_affectable
    WHERE t.company_id=c AND upper(trim(t.rfc))=upper(nullif(trim(fiscal),''))
      AND coalesce(t.rol,'PROVEEDOR')<>CASE WHEN supplier THEN 'CLIENTE' ELSE 'PROVEEDOR' END;
  IF matches>1 THEN RETURN NULL; END IF;
  RETURN coalesce(acc,public.lc_opening_account(c,k,party));
END $$;
REVOKE ALL ON FUNCTION public.lc_opening_account(text,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.lc_capture_opening() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE acc text;
BEGIN
  acc:=public.lc_opening_account(NEW.company_id,NEW.kind,NEW.data->>'thirdParty',NEW.data->>'rfc');
  IF acc IS NULL THEN
    NEW.status:='blocked'; NEW.reason:='Asigna un auxiliar específico al tercero y reprocesa la apertura.';
  ELSE
    NEW.status:='pending'; NEW.reason:=NULL;
  END IF;
  NEW.data:=NEW.data||jsonb_build_object('openingAccount',acc,
    'existingBalance',public.lc_balances(NEW.company_id,(NEW.data->>'cutoff')::date-1)->'accounts'->acc);
  RETURN NEW;
END $$;
DROP TRIGGER lc_capture_opening ON public.lc_proposals;
CREATE TRIGGER lc_capture_opening BEFORE INSERT ON public.lc_proposals FOR EACH ROW
  WHEN (NEW.data->>'opening'='true' AND NEW.source NOT LIKE 'opening:%' AND
       (NEW.status='pending' OR (NEW.status='blocked' AND NEW.reason='Asigna la cuenta de apertura y reprocesa el movimiento')))
  EXECUTE FUNCTION public.lc_capture_opening();

-- CIE-01. Consultar el trabajo vigente sin eliminar la decisión histórica.
-- Las versiones superseded que llegaron tarde no resuelven un rechazo.
CREATE OR REPLACE VIEW public.lc_closing_exceptions WITH (security_invoker=true) AS
SELECT p.company_id,p.id AS event_id,p.version,p.kind,p.data->>'reference' AS reference,
       CASE WHEN p.data->>'state'='cancelled'
         THEN coalesce(nullif(p.data->>'cancelledOn',''),p.data->>'date')
         WHEN p.kind='rep' THEN coalesce(nullif(p.data->>'paymentOn',''),p.data->>'date')
         ELSE greatest(p.data->>'date',p.data->>'reclassifiedOn',p.data->>'cutoff') END AS day,p.data->>'uuid' AS uuid,p.reason,p.status,p.poliza_id
  FROM public.lc_proposals p
 WHERE p.status IN ('blocked','pending','rejected')
   AND NOT EXISTS (
     SELECT FROM public.lc_proposals n
      WHERE n.company_id=p.company_id AND n.source=p.source
        AND (n.kind=p.kind OR (p.source LIKE 'opening:%' AND p.kind IN ('receipt','payment')
          AND n.kind IN ('receipt','payment')))
        AND n.version>p.version AND n.status<>'superseded'
   );
REVOKE ALL ON public.lc_closing_exceptions FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.lc_closing_exceptions TO service_role;
NOTIFY pgrst,'reload schema';
CREATE OR REPLACE FUNCTION public.lc_review(p_company text,p_event uuid,p_action text,p_reason text,
  p_poliza jsonb,p_movements jsonb,p_cfdi jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  ctx jsonb;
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
    ctx:=public.lc_review_context(p_company,p_event);
    IF ctx ? 'advanceAccount' AND NOT EXISTS(
      SELECT FROM jsonb_array_elements(p_movements) m WHERE m->>'accountId'=ctx->>'advanceAccount'
        AND (CASE WHEN e.data->>'currency'='MXN' THEN (m->>'abono')::numeric ELSE (m->>'abonoMe')::numeric END)
          =(e.data->>'amount')::numeric
    ) THEN RAISE EXCEPTION 'LC_ADVANCE_PENDING'; END IF;
    IF ctx ? 'bankNominal' THEN
      nominal:=(e.data->>'openAmount')::numeric*CASE WHEN e.kind='payment' THEN -1 ELSE 1 END-(ctx->>'bankNominal')::numeric;
      IF nominal=0 AND jsonb_array_length(p_movements)>0 OR nominal<>0 AND NOT EXISTS (
        SELECT FROM jsonb_array_elements(p_movements) m WHERE m->>'accountId'=e.data->>'openingAccount'
          AND m->>'monedaOrigen'=e.data->>'currency' AND (m->>'tipoCambio')::numeric=(e.data->>'rate')::numeric
          AND (m->>'cargoMe')::numeric-(m->>'abonoMe')::numeric=nominal
          AND (m->>'cargo')::numeric-(m->>'abono')::numeric=round(nominal*(e.data->>'rate')::numeric,2)
      ) THEN RAISE EXCEPTION 'LC_BANK_NOMINAL'; END IF;
    END IF;
    IF EXISTS (
      SELECT FROM jsonb_array_elements_text(ctx->'applicationAccounts') WITH ORDINALITY AS a(id,i)
        WHERE a.id IS NOT NULL AND (p_movements->(i::int-CASE WHEN e.kind='advance_apply' THEN 1 ELSE 0 END)->>'accountId')
        IS DISTINCT FROM a.id
    ) THEN
      IF e.kind IN ('payment','advance_apply') THEN RAISE EXCEPTION 'LC_SUPPLIER_ACCOUNT_CHANGED'; END IF;
      RAISE EXCEPTION 'LC_DOCUMENT_ACCOUNT';
    END IF;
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
      account:=public.lc_opening_account(p_company,e.kind,e.data->>'thirdParty',e.data->>'rfc');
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

NOTIFY pgrst,'reload schema';
