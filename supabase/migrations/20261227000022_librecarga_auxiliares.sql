-- AF-01 a AF-04. El vínculo serializa validación, consumo y asiento.
CREATE FUNCTION public.lc_bank_unique() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NEW.key LIKE 'bank:%' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.company_id||':bank:'||NEW.account_id,0));
    IF EXISTS (SELECT FROM public.lc_mappings WHERE company_id=NEW.company_id
         AND key LIKE 'bank:%' AND key<>NEW.key AND account_id=NEW.account_id)
    THEN RAISE EXCEPTION 'LC_BANK_SHARED'; END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.lc_bank_unique() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER lc_bank_unique BEFORE INSERT OR UPDATE ON public.lc_mappings
FOR EACH ROW EXECUTE FUNCTION public.lc_bank_unique();

-- No reasignar equivalencias históricas. El contador debe separar las que ya colisionan.
CREATE FUNCTION public.lc_review_context(p_company text,p_event uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  e public.lc_proposals;
  origin public.lc_proposals;
  acc text;
  unit text;
  taken numeric;
  capacity numeric;
  bank_key text;
  app jsonb;
  ids jsonb:='[]';
  answer jsonb:='{}';
  doc_type text;
  account_count integer;
  nominal numeric;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_company_role(p_company,'CONTADOR') THEN RAISE EXCEPTION 'LC_FORBIDDEN'; END IF;
  PERFORM 1 FROM public.lc_links l JOIN public.companies c ON c.id=l.company_id AND c.librecarga_enabled
    AND upper(trim(c.rfc))=l.rfc WHERE l.company_id=p_company AND l.active FOR UPDATE OF l;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_NOT_CONNECTED'; END IF;
  SELECT * INTO e FROM public.lc_proposals WHERE company_id=p_company AND id=p_event;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_UNKNOWN_EVENT'; END IF;
  IF e.status<>'pending' THEN RETURN answer; END IF;

  IF e.kind='advance' AND e.previous_poliza_id IS NOT NULL AND EXISTS (
    SELECT FROM public.lc_proposals x WHERE x.company_id=p_company AND x.status IN ('approved','linked')
      AND x.data->>'state'='active' AND ((x.kind='advance_apply' AND x.data->>'support'=e.source)
        OR (x.kind='advance_refund' AND x.source=e.source))
      AND public.lc_posted(p_company,x.poliza_id,NULL)
  ) THEN RAISE EXCEPTION 'LC_ADVANCE_USED'; END IF;
  IF e.data->>'state'<>'active' THEN RETURN answer; END IF;
  FOREACH bank_key IN ARRAY ARRAY['bank:'||(e.data->>'bankId'),'bank:'||(e.data->>'targetBankId')] LOOP
    CONTINUE WHEN bank_key IS NULL;
    SELECT m.account_id,a.currency INTO acc,unit FROM public.lc_mappings m
      JOIN public.accounts a ON a.id=m.account_id AND a.company_id=m.company_id
      WHERE m.company_id=p_company AND m.key=bank_key FOR SHARE OF m,a;
    CONTINUE WHEN NOT FOUND;
    PERFORM pg_advisory_xact_lock(hashtextextended(p_company||':bank:'||acc,0));
    IF EXISTS (SELECT FROM public.lc_mappings WHERE company_id=p_company AND account_id=acc
       AND key LIKE 'bank:%' AND key<>bank_key) THEN RAISE EXCEPTION 'LC_BANK_SHARED'; END IF;
    IF e.source LIKE 'opening:%' THEN
      IF unit IS DISTINCT FROM e.data->>'currency' AND NOT (unit='MXN' AND e.data->>'currency'='EUR')
        THEN RAISE EXCEPTION 'LC_BANK_CURRENCY'; END IF;
      IF e.data->>'currency'<>'MXN' THEN
        -- Una base en pesos sin importe nominal verificable no permite inferir divisas.
        SELECT CASE WHEN coalesce(a.initial_balance,0)=0
           AND count(*) FILTER(WHERE m.id IS NOT NULL AND (coalesce(m.cargo_me,0)+coalesce(m.abono_me,0)=0
             OR coalesce(f.currency,a.currency)<>e.data->>'currency'))=0
           AND coalesce(sum(m.cargo-m.abono),0)=(e.data->>'existingBalance')::numeric
          THEN coalesce(sum(coalesce(m.cargo_me,0)-coalesce(m.abono_me,0)),0) END INTO nominal
        FROM public.accounts a LEFT JOIN (
          SELECT pm.* FROM public.poliza_movements pm JOIN public.polizas p ON p.id=pm.poliza_id
          WHERE p.company_id=p_company AND p.fecha::date<(e.data->>'cutoff')::date
            AND p.review_status IN ('APROBADA','REVISADA') AND pm.account_id=acc
        ) m ON m.account_id=a.id LEFT JOIN public.lc_foreign_currency f ON f.movement_id=m.id
        WHERE a.company_id=p_company AND a.id=acc GROUP BY a.initial_balance;
        IF nominal IS NULL THEN RAISE EXCEPTION 'LC_BANK_NOMINAL'; END IF;
        answer:=jsonb_build_object('bankNominal',nominal);
      END IF;
    END IF;
  END LOOP;
  IF e.data->>'opening'='true' THEN RETURN answer; END IF;

  IF e.kind IN ('advance_apply','advance_refund') THEN
    SELECT * INTO origin FROM public.lc_proposals x
    WHERE x.company_id=p_company AND x.kind='advance'
      AND x.source=CASE WHEN e.kind='advance_apply' THEN e.data->>'support' ELSE e.source END
      AND x.data->>'state'='active' AND x.status IN ('approved','linked')
      AND public.lc_posted(p_company,x.poliza_id,NULL)
      ORDER BY x.version DESC LIMIT 1;
    IF NOT FOUND OR origin.data->>'currency' IS DISTINCT FROM e.data->>'currency'
       OR origin.data->>'thirdParty' IS DISTINCT FROM e.data->>'thirdParty'
       OR (origin.data->>'date')::date>(e.data->>'date')::date
      THEN RAISE EXCEPTION 'LC_ADVANCE_PENDING'; END IF;
    SELECT CASE WHEN count(*)=1 THEN min(account_id) END,
      sum(CASE WHEN e.data->>'currency'='MXN' THEN cargo ELSE cargo_me END)
      INTO acc,capacity FROM public.poliza_movements WHERE poliza_id=origin.poliza_id AND cargo>0;
    IF acc IS NULL OR capacity IS NULL THEN RAISE EXCEPTION 'LC_ADVANCE_PENDING'; END IF;
    SELECT coalesce(sum(amount),0) INTO taken FROM (
      SELECT DISTINCT ON (x.poliza_id) (x.data->>'amount')::numeric amount
        FROM public.lc_proposals x WHERE x.company_id=p_company
        AND ((x.kind='advance_apply' AND x.data->>'support'=origin.source)
          OR (x.kind='advance_refund' AND x.source=origin.source))
        AND x.status IN ('approved','linked') AND x.data->>'state'='active'
        AND x.poliza_id IS DISTINCT FROM e.previous_poliza_id AND public.lc_posted(p_company,x.poliza_id,NULL)
        ORDER BY x.poliza_id,x.version DESC
    ) used;
    IF (e.data->>'amount')::numeric<=0 OR taken+(e.data->>'amount')::numeric>capacity
      THEN RAISE EXCEPTION 'LC_ADVANCE_BALANCE'; END IF;
    answer:=jsonb_build_object('advanceAccount',acc);
  END IF;

  IF e.kind IN ('receipt','payment','advance_apply') AND e.source NOT LIKE 'bank:%' THEN
    doc_type:=CASE WHEN e.kind='receipt' THEN 'sale' ELSE 'purchase' END;
    FOR app IN SELECT value FROM jsonb_array_elements(coalesce(nullif(e.data->'applications','[]'),
      jsonb_build_array(jsonb_build_object('uuid',e.data->>'relatedUuid')))) LOOP
      SELECT * INTO origin FROM public.lc_proposals x WHERE x.company_id=p_company AND x.kind=doc_type
        AND (x.source=app->>'id' OR (nullif(app->>'id','') IS NULL AND upper(x.data->>'uuid')=upper(app->>'uuid')))
        AND x.status IN ('approved','linked') AND x.data->>'state'='active'
        AND public.lc_posted(p_company,x.poliza_id,x.data->>'uuid') ORDER BY x.version DESC LIMIT 1;
      acc:=NULL;
      IF FOUND THEN
        SELECT count(DISTINCT pm.account_id),min(pm.account_id) INTO account_count,acc
          FROM public.poliza_movements pm JOIN public.accounts a ON a.id=pm.account_id AND a.company_id=p_company
          WHERE pm.poliza_id=origin.poliza_id AND a.is_affectable AND
            CASE WHEN doc_type='sale' THEN pm.cargo>0 ELSE pm.abono>0 END
            AND (a.type=CASE WHEN doc_type='sale' THEN 'ACTIVO' ELSE 'PASIVO' END
              OR EXISTS (SELECT FROM public.lc_mappings mm WHERE mm.company_id=p_company AND mm.account_id=a.id
                AND mm.key IN ('clearing:payment','clearing:receipt')));
        IF account_count<>1 THEN RAISE EXCEPTION 'LC_DOCUMENT_ACCOUNT'; END IF;
      END IF;
      ids:=ids||jsonb_build_array(acc);
    END LOOP;
    answer:=answer||jsonb_build_object('applicationAccounts',ids);
  END IF;
  RETURN answer;
END $$;
REVOKE ALL ON FUNCTION public.lc_review_context(text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.lc_review_context(text,uuid) TO authenticated;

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

NOTIFY pgrst,'reload schema';
