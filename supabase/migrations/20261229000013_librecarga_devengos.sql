-- Verificar el saldo vivo y su desglose bajo el mismo bloqueo de empresa
-- que recibe los cambios. El diario y sus reversiones siguen en lc_review.
CREATE FUNCTION public.lc_accrual_mapping(c text,keys text[],types text[]) RETURNS text
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE a public.accounts;
BEGIN
  SELECT acct.* INTO a FROM public.lc_mappings m JOIN public.accounts acct
    ON acct.company_id=m.company_id AND acct.id=m.account_id
    WHERE m.company_id=c AND m.key=ANY(keys)
    ORDER BY array_position(keys,m.key) LIMIT 1 FOR SHARE OF m,acct;
  IF NOT FOUND OR a.is_affectable IS NOT TRUE OR NOT a.type::text=ANY(types)
    OR a.code ~ '^10[12]([.-]|$)' THEN RAISE EXCEPTION 'LC_ACCRUAL_ACCOUNT'; END IF;
  RETURN a.id;
END $$;

-- Los comprobantes bancarios sólo prueban la salida de dinero. También
-- debe existir cada comisión, del mismo beneficiario y aún sin liquidar.
CREATE FUNCTION public.lc_commission_check(e public.lc_proposals,payable text) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  d jsonb:=e.data;
  item jsonb;
  src text;
  amt numeric;
  total numeric:=0;
  seen text[]:='{}';
  original public.lc_proposals;
  pattern text:='[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}';
BEGIN
  IF d->>'category' IS NULL OR d->>'category' NOT IN ('broker','vendedor')
    OR e.source !~* ('^'||CASE WHEN d->>'category'='broker' THEN 'broker:' ELSE '' END||pattern||'$')
    OR coalesce(d->>'thirdParty','') !~* ('^'||pattern||'$')
    OR d->>'currency' IS DISTINCT FROM 'MXN' THEN RAISE EXCEPTION 'LC_COMMISSION_SOURCE'; END IF;
  IF e.kind='commission' THEN
    IF coalesce(d->>'support','') !~* ('^'||pattern||'$') THEN RAISE EXCEPTION 'LC_COMMISSION_SOURCE'; END IF;
    RETURN;
  END IF;
  IF jsonb_typeof(d->'commissions') IS DISTINCT FROM 'array' OR d->'commissions'='[]'
    THEN RAISE EXCEPTION 'LC_COMMISSION_SOURCE'; END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(d->'commissions') LOOP
    src:=item->>'source';
    amt:=(item->>'amount')::numeric;
    IF src IS NULL OR lower(src)=ANY(seen) OR amt IS NULL OR amt<=0 OR amt<>round(amt,2)
      THEN RAISE EXCEPTION 'LC_COMMISSION_SOURCE'; END IF;
    seen:=array_append(seen,lower(src));
    total:=total+amt;
    SELECT * INTO original FROM public.lc_proposals p WHERE p.company_id=e.company_id
      AND p.kind='commission' AND p.source=src ORDER BY p.version DESC LIMIT 1;
    IF NOT FOUND OR original.status NOT IN ('approved','linked') OR original.data->>'state' IS DISTINCT FROM 'active'
      OR original.data->>'currency' IS DISTINCT FROM 'MXN'
      OR original.data->>'category' IS DISTINCT FROM d->>'category'
      OR original.data->>'thirdParty' IS DISTINCT FROM d->>'thirdParty'
      OR (original.data->>'amount')::numeric IS DISTINCT FROM amt
      OR NOT public.lc_posted(e.company_id,original.poliza_id,NULL)
      OR NOT EXISTS (SELECT FROM public.poliza_movements m WHERE m.poliza_id=original.poliza_id
        AND m.account_id=payable AND m.abono=amt)
      OR EXISTS (SELECT FROM public.lc_proposals p WHERE p.company_id=e.company_id
        AND p.kind=e.kind AND p.status='approved' AND p.data->>'state'='active'
        AND p.poliza_id IS DISTINCT FROM e.previous_poliza_id
        AND p.data->'commissions' @> jsonb_build_array(jsonb_build_object('source',src))
        AND public.lc_posted(e.company_id,p.poliza_id,NULL))
      THEN RAISE EXCEPTION 'LC_COMMISSION_SOURCE'; END IF;
  END LOOP;
  IF total IS DISTINCT FROM (d->>'amount')::numeric THEN RAISE EXCEPTION 'LC_COMMISSION_AMOUNT'; END IF;
END $$;

-- Cruce exacto con los movimientos propuestos, no sólo con el total del diario.
-- El importe convertido se distribuye por mayor residuo, igual que reparto.ts.
CREATE FUNCTION public.lc_accrual_distribution(e public.lc_proposals,lines jsonb,contra text) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  c text:=e.company_id;
  d jsonb:=e.data;
  income boolean:=e.kind='accrual_income';
  signum int:=CASE WHEN income THEN -1 ELSE 1 END;
  amount numeric:=(d->>'amount')::numeric;
  rate numeric:=(d->>'rate')::numeric;
  cents numeric:=round(amount*rate*100);
  part record;
  seg text;
  cat text;
  account text;
  pos int;
  line jsonb;
  pattern text:='^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$';
BEGIN
  IF jsonb_typeof(d->'allocations') IS DISTINCT FROM 'array' OR
    (SELECT sum((a->>'amount')::numeric) FROM jsonb_array_elements(d->'allocations') a) IS DISTINCT FROM amount
    OR EXISTS (SELECT FROM jsonb_array_elements(d->'allocations') a WHERE
      coalesce(a->>'shipmentId','') !~* pattern OR coalesce(trim(a->>'reference'),'')=''
      OR coalesce(trim(a->>'mode'),'')='' OR coalesce((a->>'amount')::numeric,0)<=0
      OR (a->>'amount')::numeric<>round((a->>'amount')::numeric,2))
    OR EXISTS (SELECT FROM jsonb_array_elements(d->'allocations') a GROUP BY a->>'shipmentId'
      HAVING count(DISTINCT (a->>'mode',a->>'reference'))>1)
    THEN RAISE EXCEPTION 'LC_ACCRUAL_SUPPORT'; END IF;
  IF jsonb_array_length(lines)<>1+jsonb_array_length(d->'allocations') THEN RAISE EXCEPTION 'LC_ACCRUAL_ACCOUNT'; END IF;

  FOR part IN
    WITH shares AS (
      SELECT a,i,div(cents*(a->>'amount')::numeric,amount) AS base,
        mod(cents*(a->>'amount')::numeric,amount) AS remainder
        FROM jsonb_array_elements(d->'allocations') WITH ORDINALITY AS t(a,i)
    )
    SELECT a,(base+CASE WHEN row_number() OVER (ORDER BY remainder DESC,i)<=cents-sum(base) OVER ()
        THEN 1 ELSE 0 END)*signum/100 AS pesos FROM shares
  LOOP
    SELECT m.segment_id INTO seg FROM public.lc_mappings m
      WHERE m.company_id=c AND m.key IN ('segment:'||(part.a->>'shipmentId'),'mode:'||(part.a->>'mode'))
      ORDER BY m.key LIKE 'segment:%' DESC LIMIT 1 FOR SHARE;
    PERFORM 1 FROM public.business_segments WHERE company_id=c AND id=seg AND is_active FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'LC_ACCRUAL_ACCOUNT'; END IF;
    cat:='category:'||e.kind||':'||coalesce(nullif(part.a->>'category',''),nullif(d->>'category',''));
    IF (part.a->>'thirdParty')::boolean IS TRUE THEN
      account:=public.lc_accrual_mapping(c,ARRAY['role:third_party'],ARRAY['ACTIVO','PASIVO']);
    ELSE
      account:=public.lc_accrual_mapping(c,
        CASE WHEN nullif(part.a->>'category','') IS NOT NULL THEN ARRAY[cat]
          ELSE ARRAY[cat,CASE WHEN income THEN 'role:revenue' ELSE 'role:cost' END] END,
        CASE WHEN income THEN ARRAY['INGRESOS'] ELSE ARRAY['COSTOS','GASTOS'] END);
    END IF;
    SELECT (i-1)::int,m INTO pos,line FROM jsonb_array_elements(lines) WITH ORDINALITY AS t(m,i)
      WHERE m->>'accountId'=account AND m->>'businessSegmentId'=seg
        AND m->>'shipmentId'=part.a->>'shipmentId'
        AND (m->>'cargo')::numeric-(m->>'abono')::numeric=part.pesos
        AND (d->>'currency'='MXN' OR (m->>'cargoMe')::numeric-(m->>'abonoMe')::numeric=(part.a->>'amount')::numeric*signum)
      LIMIT 1;
    IF NOT FOUND OR account=contra THEN RAISE EXCEPTION 'LC_ACCRUAL_ACCOUNT'; END IF;
    PERFORM public.lc_money_line(line,account,d->>'currency',part.pesos,(part.a->>'amount')::numeric*signum,rate);
    lines:=lines-pos;
  END LOOP;
  IF lines->0->>'accountId' IS DISTINCT FROM contra OR lines->0->>'shipmentId' IS NOT NULL
    OR lines->0->>'businessSegmentId' IS NOT NULL
    OR (lines->0->>'cargo')::numeric-(lines->0->>'abono')::numeric IS DISTINCT FROM -signum*cents/100
    THEN RAISE EXCEPTION 'LC_ACCRUAL_ACCOUNT'; END IF;
END $$;

CREATE FUNCTION public.lc_accrual_check(e public.lc_proposals,day0 date,lines jsonb) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  c text:=e.company_id;
  d jsonb:=e.data;
  amount numeric:=(d->>'amount')::numeric;
  original numeric:=(d->>'originalAmount')::numeric;
  covered numeric:=(d->>'coveredAmount')::numeric;
  is_commission boolean:=e.kind IN ('commission','commission_payment');
  contra text;
  credit text;
  prior text[];
BEGIN
  -- lc_customer_review ya comprobó actor, rol y conexión. No invertir el
  -- orden de espera del cierre por compañía cuando el enlace ya está tomado.
  IF NOT pg_try_advisory_xact_lock(hashtextextended(c||':lc_reclass',0)) OR day0 IS NULL
    OR public.is_period_locked(c,extract(year FROM day0)::int,extract(month FROM day0)::int)
    OR public.is_period_locked(c,extract(year FROM day0)::int,13) THEN RAISE EXCEPTION 'LC_PERIOD_LOCKED'; END IF;
  SELECT array_agg(DISTINCT p.poliza_id) INTO prior FROM public.lc_proposals p
    WHERE p.company_id=c AND p.kind=e.kind AND lower(p.source)=lower(e.source)
      AND p.status IN ('approved','linked') AND p.data->>'state'='active'
      AND public.lc_posted(c,p.poliza_id,NULL);
  IF prior IS DISTINCT FROM (CASE WHEN e.previous_poliza_id IS NOT NULL THEN ARRAY[e.previous_poliza_id] END)
    OR EXISTS (SELECT FROM public.lc_proposals p WHERE p.company_id=c AND p.kind=e.kind
      AND lower(p.source)=lower(e.source) AND p.version>e.version)
    OR nullif(d->>'issue','') IS NOT NULL OR (d->>'opening')::boolean IS TRUE
    THEN RAISE EXCEPTION 'LC_ACCRUAL_STALE'; END IF;
  IF e.kind='commission' AND e.previous_poliza_id IS NOT NULL AND EXISTS (
    SELECT FROM public.lc_proposals p WHERE p.company_id=c AND p.kind='commission_payment'
      AND p.status='approved' AND p.data->>'state'='active'
      AND p.data->'commissions' @> jsonb_build_array(jsonb_build_object('source',e.source))
      AND public.lc_posted(c,p.poliza_id,NULL)
  ) THEN RAISE EXCEPTION 'LC_COMMISSION_SETTLED'; END IF;
  IF d->>'state'='cancelled' THEN
    IF e.previous_poliza_id IS NULL THEN RAISE EXCEPTION 'LC_ACCRUAL_STALE'; END IF;
    RETURN; -- lc_reverse usa el asiento previo, incluso si ya cambió el catálogo.
  END IF;
  IF d->>'state' IS DISTINCT FROM 'active' THEN RAISE EXCEPTION 'LC_ACCRUAL_STALE'; END IF;
  IF day0<(d->>'date')::date OR day0<(d->>'coveredOn')::date THEN RAISE EXCEPTION 'LC_DATE_MISMATCH'; END IF;
  IF amount IS NULL OR amount<=0 OR amount<>round(amount,2) THEN
    IF is_commission THEN RAISE EXCEPTION 'LC_COMMISSION_AMOUNT'; END IF;
    RAISE EXCEPTION 'LC_ACCRUAL_SUPPORT';
  END IF;
  IF jsonb_typeof(lines) IS DISTINCT FROM 'array' OR d->>'date' IS NULL
    OR (d->>'currency'='MXN' AND (d->>'rate')::numeric=1 OR
        d->>'currency' IN ('USD','EUR') AND (d->>'rate')::numeric>1) IS NOT TRUE
    THEN RAISE EXCEPTION 'LC_ACCRUAL_SUPPORT'; END IF;
  IF NOT is_commission AND (
    e.source !~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' OR d->>'support' IS DISTINCT FROM e.source
    OR original-covered IS DISTINCT FROM amount OR covered<0 OR covered<>round(covered,2)
    OR covered>0 AND coalesce(d->>'coveredOn','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  ) THEN RAISE EXCEPTION 'LC_ACCRUAL_SUPPORT'; END IF;
  contra:=public.lc_accrual_mapping(c,ARRAY[CASE WHEN is_commission THEN 'role:commission_payable' ELSE 'role:'||e.kind END],
    ARRAY[CASE WHEN e.kind='accrual_income' THEN 'ACTIVO' ELSE 'PASIVO' END]);
  IF is_commission THEN PERFORM public.lc_commission_check(e,contra); END IF;
  IF e.kind='commission_payment' THEN
    IF d->>'bankId' IS NOT NULL THEN
      credit:=public.lc_accrual_mapping(c,ARRAY['role:unapplied_payment'],ARRAY['ACTIVO']);
    ELSIF upper(d->>'method') IN ('01','EFECTIVO') AND nullif(d->>'support','') IS NULL THEN
      credit:=public.lc_money_account(c,'cash:MXN','MXN');
    ELSE RAISE EXCEPTION 'LC_COMMISSION_BANK_PENDING'; END IF;
    IF jsonb_array_length(lines)<>2 OR NOT EXISTS (SELECT FROM jsonb_array_elements(lines) m
        WHERE m->>'accountId'=contra AND (m->>'cargo')::numeric=amount)
      OR NOT EXISTS (SELECT FROM jsonb_array_elements(lines) m WHERE m->>'accountId'=credit AND (m->>'abono')::numeric=amount)
      THEN RAISE EXCEPTION 'LC_ACCRUAL_ACCOUNT'; END IF;
  ELSE
    PERFORM public.lc_accrual_distribution(e,lines,contra);
  END IF;
END $$;

-- Si después de un dato incompleto se reenvía el último saldo idéntico,
-- recuperar su acuse, sin crear una reversión y una provisión innecesarias.
CREATE FUNCTION public.lc_accrual_receive() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF coalesce((NEW.data->>'amount')::numeric,0)<=0 THEN
    NEW.status:='blocked';
    NEW.reason:='El importe debe ser positivo. Confirma el saldo o envía una baja desde LibreCarga.';
  ELSIF NEW.previous_poliza_id IS NOT NULL AND EXISTS (
    SELECT FROM public.lc_proposals p WHERE p.company_id=NEW.company_id AND p.kind=NEW.kind
      AND p.source=NEW.source AND p.status='approved' AND p.poliza_id=NEW.previous_poliza_id AND p.digest=NEW.digest
      AND public.lc_posted(p.company_id,p.poliza_id,NULL)
  ) THEN
    NEW.status:='linked';
    NEW.poliza_id:=NEW.previous_poliza_id;
    NEW.previous_poliza_id:=NULL;
    NEW.reason:='Mismo contenido, sin nuevo asiento';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER lc_accrual_receive BEFORE INSERT ON public.lc_proposals
  FOR EACH ROW WHEN (NEW.kind IN ('accrual_income','accrual_cost','commission','commission_payment')
    AND NEW.status='pending' AND NEW.data->>'state'='active') EXECUTE FUNCTION public.lc_accrual_receive();

REVOKE ALL ON FUNCTION public.lc_accrual_mapping(text,text[],text[]),
  public.lc_accrual_distribution(public.lc_proposals,jsonb,text),
  public.lc_commission_check(public.lc_proposals,text),public.lc_accrual_check(public.lc_proposals,date,jsonb),
  public.lc_accrual_receive() FROM PUBLIC,anon,authenticated,service_role;

DO $guard$
DECLARE
  body text:=pg_get_functiondef('public.lc_customer_review(text,uuid,text,text,jsonb,jsonb,jsonb)'::regprocedure);
  anchor text:='SELECT * INTO e FROM public.lc_proposals WHERE company_id=p_company AND id=p_event FOR UPDATE;';
  bank text:=pg_get_functiondef('public.lc_check_commission_bank()'::regprocedure);
  old_status text:='statement.status<>''approved''';
BEGIN
  IF array_length(string_to_array(body,anchor),1)<>2 OR position('lc_rep_check' IN body)=0
    OR array_length(string_to_array(bank,old_status),1)<>2 THEN
    RAISE EXCEPTION 'Revisar el punto de control de provisiones y liquidaciones';
  END IF;
  EXECUTE replace(body,anchor,anchor||$addition$
    IF e.status='pending' AND e.kind IN ('accrual_income','accrual_cost','commission','commission_payment') THEN
      PERFORM public.lc_accrual_check(e,left(p_poliza->>'fecha',10)::date,p_movements);
    END IF;
$addition$);
  -- Un reenvío idéntico de la cartola queda linked a la misma póliza vigente.
  EXECUTE replace(bank,old_status,'statement.status NOT IN (''approved'',''linked'')');
END $guard$;
NOTIFY pgrst,'reload schema';
