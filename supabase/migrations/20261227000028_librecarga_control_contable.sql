-- H01. Comprobar el efecto firmado, incluida la distribución por documento.
-- El orden del contrato es banco, aplicaciones, redondeo y diferencial.
CREATE FUNCTION public.lc_check_settlement(e public.lc_proposals, lines jsonb)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  d jsonb:=e.data;
  signum int:=CASE WHEN e.kind='receipt' THEN 1 ELSE -1 END;
  total numeric:=(d->>'amount')::numeric;
  rate numeric:=CASE WHEN d->>'currency'='MXN' THEN 1 ELSE (d->>'rate')::numeric END;
  base numeric:=round(total*rate,2);
  apps jsonb:=d->'applications';
  item jsonb;
  entry jsonb:=lines->0;
  bank text;
  bank_key text:=coalesce('bank:'||(d->>'bankId'),'cash:'||(d->>'currency'));
  unit text:=coalesce(d->>'bankCurrency',d->>'currency');
  nominal numeric:=coalesce((d->>'bankAmount')::numeric,total);
  fx numeric:=coalesce((d->>'bankRate')::numeric,rate);
  applied numeric;
  part numeric;
  debt numeric;
  valued numeric;
  conversion numeric;
  remaining numeric:=total;
  diff numeric:=base;
  rounding numeric:=-base;
  pos int:=1;
  expected record;
BEGIN
  SELECT m.account_id INTO bank FROM public.lc_mappings m
    WHERE m.company_id=e.company_id AND m.key=bank_key FOR SHARE;
  IF base IS NULL OR base<=0 OR total<=0 OR rate<=0
    OR (d->>'bankId' IS NOT NULL AND bank IS NULL)
    OR (bank IS NOT NULL AND bank IS DISTINCT FROM entry->>'accountId')
    OR (entry->>'cargo')::numeric-(entry->>'abono')::numeric IS DISTINCT FROM signum*base
    OR (unit<>'MXN' AND ((entry->>'cargoMe')::numeric-(entry->>'abonoMe')::numeric IS DISTINCT FROM signum*nominal
        OR (entry->>'tipoCambio')::numeric IS DISTINCT FROM fx OR entry->>'monedaOrigen' IS DISTINCT FROM unit))
    OR EXISTS (SELECT FROM jsonb_array_elements(lines) WITH ORDINALITY m(v,i)
               WHERE i>1 AND v->>'accountId'=entry->>'accountId')
    THEN RAISE EXCEPTION 'LC_SETTLEMENT_MISMATCH'; END IF;
  IF apps IS NULL OR apps='null' OR apps='[]' THEN
    apps:=jsonb_build_array(jsonb_build_object('currency',d->>'currency','amount',total,'applied',total,'rate',rate));
  END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(apps) LOOP
    entry:=lines->pos;
    pos:=pos+1;
    unit:=item->>'currency';
    conversion:=CASE WHEN unit='MXN' THEN 1 ELSE (item->>'rate')::numeric END;
    applied:=(item->>'applied')::numeric;
    part:=(item->>'amount')::numeric;
    valued:=round(applied*conversion,2);
    debt:=coalesce((item->>'appliedMxn')::numeric,valued);
    IF applied IS NULL OR part IS NULL OR applied<=0 OR part<=0 OR valued IS NULL OR debt<=0
      OR (unit=d->>'currency' AND round(applied,2)<>round(part,2))
      OR abs(debt-valued)>(CASE WHEN unit='MXN' THEN 0 ELSE 0.01 END)
      OR (entry->>'cargo')::numeric-(entry->>'abono')::numeric IS DISTINCT FROM -signum*debt
      OR (unit<>'MXN' AND ((entry->>'cargoMe')::numeric-(entry->>'abonoMe')::numeric IS DISTINCT FROM -signum*applied
        OR (entry->>'tipoCambio')::numeric IS DISTINCT FROM conversion OR entry->>'monedaOrigen' IS DISTINCT FROM unit))
      THEN RAISE EXCEPTION 'LC_SETTLEMENT_MISMATCH'; END IF;
    remaining:=remaining-part;
    rounding:=rounding+round(part*rate,2)+debt-valued;
    diff:=diff-debt;
  END LOOP;
  diff:=signum*(diff+rounding);
  IF round(remaining,2)<>0 OR abs(diff-signum*coalesce((d->>'fx')::numeric,0))>0.01
    THEN RAISE EXCEPTION 'LC_SETTLEMENT_MISMATCH'; END IF;
  FOR expected IN SELECT * FROM (VALUES
      ('role:rounding',signum*rounding),
      (CASE WHEN diff>0 THEN 'role:fx_gain' ELSE 'role:fx_loss' END,-diff)
    ) t(key,amount) WHERE t.amount<>0 LOOP
    entry:=lines->pos;
    pos:=pos+1;
    IF (entry->>'cargo')::numeric-(entry->>'abono')::numeric IS DISTINCT FROM expected.amount
      OR NOT EXISTS (SELECT FROM public.lc_mappings m WHERE m.company_id=e.company_id
        AND m.key=expected.key AND m.account_id=entry->>'accountId')
      THEN RAISE EXCEPTION 'LC_SETTLEMENT_MISMATCH'; END IF;
  END LOOP;
  IF pos<>jsonb_array_length(lines) THEN RAISE EXCEPTION 'LC_SETTLEMENT_MISMATCH'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.lc_check_settlement(public.lc_proposals,jsonb) FROM PUBLIC,anon,authenticated,service_role;


-- H02/H03. Una póliza integrada conserva el rubro de cada partida, incluso
-- cuando el cliente cambia su catálogo. Las cuentas sin rubro también se fijan.
CREATE TABLE public.lc_line_roles (
  movement_id text PRIMARY KEY REFERENCES public.poliza_movements(id) ON DELETE CASCADE,
  company_id text NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  category text, is_receipt boolean NOT NULL, is_payment boolean NOT NULL
);
ALTER TABLE public.lc_line_roles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lc_line_roles FROM PUBLIC,anon,authenticated,service_role;

CREATE VIEW public.lc_account_roles WITH (security_invoker=true) AS
  SELECT a.id,a.company_id,
      EXISTS(SELECT FROM public.lc_mappings x WHERE x.company_id=a.company_id AND x.account_id=a.id AND x.key='clearing:receipt') AS is_receipt,
      EXISTS(SELECT FROM public.lc_mappings x WHERE x.company_id=a.company_id AND x.account_id=a.id AND x.key='clearing:payment') AS is_payment,
      CASE
      WHEN EXISTS(SELECT FROM public.lc_mappings x WHERE x.company_id=a.company_id AND x.account_id=a.id AND x.key LIKE 'bank:%') THEN 'banks'
      WHEN EXISTS(SELECT FROM public.lc_mappings x WHERE x.company_id=a.company_id AND x.account_id=a.id AND (x.key='role:receivable' OR x.key LIKE 'party:customer:%')) THEN 'cxc'
      WHEN EXISTS(SELECT FROM public.lc_mappings x WHERE x.company_id=a.company_id AND x.account_id=a.id AND (x.key='role:payable' OR x.key LIKE 'party:supplier:%')) THEN 'cxp'
      WHEN a.code LIKE '105%' THEN 'cxc' WHEN a.code LIKE '201%' THEN 'cxp' WHEN a.code LIKE '102%' THEN 'banks'
      WHEN a.type='INGRESOS' THEN 'revenue' WHEN a.type='COSTOS' THEN 'costs' END AS category
  FROM public.accounts a;
REVOKE ALL ON public.lc_account_roles FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.lc_pin_lines(p_company text,p_journal text) RETURNS void
LANGUAGE sql SET search_path='' AS $$
  INSERT INTO public.lc_line_roles(movement_id,company_id,category,is_receipt,is_payment)
  SELECT m.id,p_company,
    CASE WHEN orig.movement_id IS NOT NULL THEN orig.category ELSE a.category END,
    coalesce(orig.is_receipt,a.is_receipt),coalesce(orig.is_payment,a.is_payment)
  FROM public.polizas p JOIN public.poliza_movements m ON m.poliza_id=p.id
    JOIN public.lc_account_roles a ON a.id=m.account_id AND a.company_id=p_company
    LEFT JOIN public.lc_line_roles orig ON orig.company_id=p_company
      AND (p.reversed_poliza_id IS NOT NULL OR p.system_job_key LIKE 'REVERSE_PARTIAL:%')
      AND orig.movement_id=substr(m.id,length(p.id)+2)
  WHERE p.company_id=p_company AND p.id=p_journal
  ON CONFLICT(movement_id) DO NOTHING;
$$;
REVOKE ALL ON FUNCTION public.lc_pin_lines(text,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.lc_pin_journal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE inverse_id text;
BEGIN
  IF NEW.previous_poliza_id IS NOT NULL THEN
    FOR inverse_id IN SELECT p.id FROM public.polizas p WHERE p.company_id=NEW.company_id
      AND (p.reversed_poliza_id=NEW.previous_poliza_id OR
        p.system_job_key='REVERSE_PARTIAL:'||NEW.previous_poliza_id||':'||upper(NEW.data->>'uuid')) LOOP
      PERFORM public.lc_pin_lines(NEW.company_id,inverse_id);
    END LOOP;
  END IF;
  PERFORM public.lc_pin_lines(NEW.company_id,NEW.poliza_id);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.lc_pin_journal() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER lc_pin_journal AFTER INSERT OR UPDATE OF poliza_id,status ON public.lc_proposals
  FOR EACH ROW WHEN (NEW.poliza_id IS NOT NULL AND NEW.status IN ('approved','linked'))
  EXECUTE FUNCTION public.lc_pin_journal();

-- Para historia previa solo existe la clasificación disponible al migrar.
DO $$
DECLARE rec record;
BEGIN
  FOR rec IN SELECT p.company_id,p.id FROM public.polizas p
    WHERE EXISTS(SELECT FROM public.lc_proposals e WHERE e.company_id=p.company_id
      AND e.poliza_id IN (p.id,p.reversed_poliza_id) AND e.status IN ('linked','approved'))
    ORDER BY p.reversed_poliza_id IS NOT NULL LOOP
    PERFORM public.lc_pin_lines(rec.company_id,rec.id);
  END LOOP;
END $$;


CREATE OR REPLACE FUNCTION public.lc_ledger(p_company text,p_period date)
RETURNS TABLE(account_id text,category text,amount numeric,day date,poliza_id text,reference text,
  uuid text,event_id uuid,shipment text,code text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  WITH classified AS (
    SELECT a.*,r.category
    FROM public.accounts a JOIN public.lc_account_roles r ON r.id=a.id AND r.company_id=a.company_id
    WHERE a.company_id=p_company AND (a.is_affectable OR coalesce(a.initial_balance,0)<>0 OR EXISTS (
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
    JOIN public.accounts acct ON acct.id=m.account_id AND acct.company_id=p_company
    LEFT JOIN public.lc_line_roles snap ON snap.company_id=p_company AND snap.movement_id=m.id
    JOIN public.lc_account_roles curr ON curr.id=acct.id AND curr.company_id=p_company
    CROSS JOIN LATERAL (SELECT acct.id,acct.type,acct.code,acct.nature,
      CASE WHEN snap.movement_id IS NULL THEN curr.category ELSE snap.category END AS category,
      coalesce(snap.is_receipt,curr.is_receipt) AS is_receipt,
      coalesce(snap.is_payment,curr.is_payment) AS is_payment) a
    LEFT JOIN public.lc_shipments s ON s.company_id=p_company AND s.movement_id=m.id
    LEFT JOIN LATERAL (SELECT z.* FROM public.lc_proposals z WHERE z.company_id=p_company
      AND (z.poliza_id=p.id OR z.poliza_id=p.reversed_poliza_id
        OR (z.previous_poliza_id=p.reversed_poliza_id AND z.status='approved')
        OR p.system_job_key='REVERSE_PARTIAL:'||z.previous_poliza_id||':'||upper(z.data->>'uuid'))
      AND z.status IN ('approved','linked')
      ORDER BY (z.poliza_id=p.id) DESC,(z.previous_poliza_id IS NOT DISTINCT FROM p.reversed_poliza_id) DESC,z.version LIMIT 1) e ON true
    WHERE p.company_id=p_company AND p.periodo<>13 AND p.review_status='APROBADA'
      AND (a.category IS NULL OR a.category NOT IN ('costs','revenue') OR
        e.kind IN ('sale','purchase','sale_credit','purchase_credit') OR e.id IS NULL)
  )
  SELECT a.id,a.category,CASE WHEN a.category IN ('revenue','costs') THEN 0 ELSE coalesce(a.initial_balance,0) END,
    NULL::date,NULL::text,'Saldo inicial',NULL::text,NULL::uuid,NULL::text,a.code FROM classified a
  UNION ALL SELECT j.* FROM journal j WHERE j.day<=p_period
    AND (j.category IS NULL OR j.category NOT IN ('costs','revenue') OR j.day>=date_trunc('month',p_period)::date)
$$;

CREATE OR REPLACE FUNCTION public.lc_customer_context(p_company text,p_event uuid) RETURNS jsonb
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
        -- Las cuentas de retención suelen tener el mismo tipo y signo que el tercero.
        -- Preferir el rubro registrado, nunca elegir arbitrariamente entre dos auxiliares.
        WITH candidates AS (
          SELECT pm.account_id,CASE
            WHEN (doc_type='sale' AND (r.category='cxc' OR r.is_receipt))
              OR (doc_type='purchase' AND (r.category='cxp' OR r.is_payment)) THEN 1
            WHEN abs(pm.cargo-pm.abono)=round((origin.data->>'amount')::numeric*
              coalesce((origin.data->>'rate')::numeric,1),2) THEN 2
            ELSE 3 END AS priority
          FROM public.poliza_movements pm JOIN public.accounts a ON a.id=pm.account_id AND a.company_id=p_company
          LEFT JOIN public.lc_line_roles r ON r.movement_id=pm.id AND r.company_id=p_company
          WHERE pm.poliza_id=origin.poliza_id AND a.is_affectable
            AND (pm.cfdi_uuid IS NULL OR origin.data->>'uuid' IS NULL OR upper(pm.cfdi_uuid)=upper(origin.data->>'uuid'))
            AND CASE WHEN doc_type='sale' THEN pm.cargo>0 ELSE pm.abono>0 END
            AND (a.type=CASE WHEN doc_type='sale' THEN 'ACTIVO' ELSE 'PASIVO' END
              OR (doc_type='sale' AND r.is_receipt) OR (doc_type='purchase' AND r.is_payment))
        )
        SELECT count(DISTINCT account_id),min(account_id) INTO account_count,acc FROM candidates
          WHERE priority=(SELECT min(priority) FROM candidates);
        IF account_count<>1 THEN RAISE EXCEPTION 'LC_DOCUMENT_ACCOUNT'; END IF;
      END IF;
      ids:=ids||jsonb_build_array(acc);
    END LOOP;
    answer:=answer||jsonb_build_object('applicationAccounts',ids);
  END IF;
  RETURN answer;
END $$;

CREATE OR REPLACE FUNCTION public.lc_customer_review(p_company text,p_event uuid,p_action text,p_reason text,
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
  IF p_action='approve' AND e.status='pending' AND e.kind IN ('receipt','payment')
    AND e.data->>'state'='active' AND e.source NOT LIKE 'opening:%' AND e.data->>'opening' IS DISTINCT FROM 'true'
    THEN PERFORM public.lc_check_settlement(e,p_movements); END IF;
  result:=public.lc_review_fin19(p_company,p_event,p_action,p_reason,p_poliza,p_movements,p_cfdi);
  IF e.previous_poliza_id IS NOT NULL THEN
    DELETE FROM public.lc_review_scope s WHERE s.xid=pg_current_xact_id() AND s.company_id=p_company AND s.original=e.previous_poliza_id;
  END IF;
  -- La aplicación posterior a un cambio de equivalencia sigue al auxiliar original.
  IF p_action='approve' AND e.status='pending' AND e.kind IN ('receipt','payment','advance_apply')
    AND e.data->>'state'='active' AND ctx ? 'applicationAccounts' THEN
    UPDATE public.lc_line_roles r SET category=CASE WHEN e.kind='receipt' THEN 'cxc' ELSE 'cxp' END
    FROM jsonb_array_elements_text(ctx->'applicationAccounts') WITH ORDINALITY AS v(account_id,i)
      JOIN public.poliza_movements m ON m.account_id=v.account_id
        AND m.id=(result->>'poliza_id')||':'||(v.i+CASE WHEN e.kind='advance_apply' THEN 0 ELSE 1 END)
    WHERE r.company_id=p_company AND r.movement_id=m.id;
  END IF;
  RETURN result;
END $$;

-- H07. Los estados de pausa y suspensión también pueden tener alertas abiertas.
CREATE OR REPLACE FUNCTION public.lc_admin_panel(p_query text DEFAULT '',p_state text DEFAULT 'all',
  p_page integer DEFAULT 1,p_company text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb; detail jsonb; history jsonb; incidents jsonb;
BEGIN
  PERFORM public.lc_require_admin();
  IF p_page IS NULL OR p_page NOT BETWEEN 1 AND 1000000 OR p_query IS NULL OR length(p_query)>180
    OR p_state IS NULL OR p_state NOT IN ('all','waiting','active','paused','suspended','error','revoked','disabled')
    THEN RAISE EXCEPTION 'LC_INVALID_REQUEST'; END IF;
  PERFORM public.lc_refresh_incidents(p_company);
  WITH roster AS MATERIALIZED (SELECT * FROM public.lc_admin_rows),
  filtered AS (
    SELECT * FROM roster WHERE (p_state='all' OR state=p_state OR (p_state='error' AND cardinality(alerts)>0)) AND
      (trim(p_query)='' OR strpos(lower(name),lower(trim(p_query)))>0 OR strpos(lower(rfc),lower(trim(p_query)))>0)
  ), page AS (SELECT * FROM filtered ORDER BY lower(name),"companyId" OFFSET (p_page-1)*20 LIMIT 20)
  SELECT jsonb_build_object(
    'summary',jsonb_build_object('total',count(*),'active',count(*) FILTER(WHERE state='active'),
      'paused',count(*) FILTER(WHERE state='paused'),'suspended',count(*) FILTER(WHERE state='suspended'),
      'errors',count(*) FILTER(WHERE state='error' OR cardinality(alerts)>0),'alerts',coalesce(sum(cardinality(alerts)),0),
      'queued',coalesce(sum(queued),0),'pending',coalesce(sum(pending),0)),
    'total',(SELECT count(*) FROM filtered),'page',p_page,'pageSize',20,
    'items',coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY lower(x.name),x."companyId") FROM page x),'[]'::jsonb)),
    (SELECT to_jsonb(d) FROM roster d WHERE d."companyId"=p_company)
    INTO result,detail FROM roster;
  IF detail IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.at DESC),'[]'::jsonb) INTO history
    FROM (
      SELECT action,recorded_at AS at,actor,reason FROM public.lc_admin_log WHERE company_id=p_company
      UNION ALL
      SELECT status,created_at,actor,NULL::text FROM public.lc_changes
        WHERE company_id=p_company AND event_id IS NULL AND status IN ('enabled','disabled','connected','revoked')
      ORDER BY at DESC LIMIT 50
    ) t;
    SELECT coalesce(jsonb_agg(to_jsonb(i) ORDER BY i."openedAt" DESC),'[]'::jsonb) INTO incidents
    FROM (
      SELECT code,opened_at AS "openedAt",resolved_at AS "resolvedAt" FROM public.lc_incidents
        WHERE company_id=p_company ORDER BY opened_at DESC LIMIT 50
    ) i;
    detail:=detail||jsonb_build_object('history',history,'incidents',incidents);
  END IF;
  RETURN result||jsonb_build_object('detail',detail);
END $$;

-- H09 y H10. Sugerencias de toda la empresa, sin cargar los XML en la interfaz.
-- Se aplican las políticas del lector de propuestas y se conserva el origen del REP.
CREATE VIEW public.lc_mapping_options WITH (security_invoker=true) AS
  SELECT DISTINCT p.company_id,option.key
  FROM public.lc_proposals p
  CROSS JOIN LATERAL (
    VALUES ('bank:'||(p.data->>'bankId')),('bank:'||(p.data->>'targetBankId')),
      ('category:'||p.kind||':'||(p.data->>'category')),
      ('party:'||CASE WHEN p.kind IN ('sale','sale_credit','receipt','accrual_income')
        OR (p.kind='rep' AND p.source NOT LIKE 'supplier:%') THEN 'customer' ELSE 'supplier' END
        ||':'||(p.data->>'thirdParty'))
    UNION ALL
    SELECT v.key FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p.data->'allocations')='array'
      THEN p.data->'allocations' ELSE '[]'::jsonb END) a
    CROSS JOIN LATERAL (VALUES ('segment:'||(a->>'shipmentId')),('mode:'||(a->>'mode')),
      ('category:'||p.kind||':'||(a->>'category'))) v(key)
  ) option(key)
  WHERE option.key IS NOT NULL AND right(option.key,1)<>':';
REVOKE ALL ON public.lc_mapping_options FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.lc_mapping_options TO authenticated;
