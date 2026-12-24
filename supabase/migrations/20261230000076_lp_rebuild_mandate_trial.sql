-- Ensayo cerrado de fondos de terceros. El despliegue no da de alta a ninguna empresa.
-- La matriz interna fija la instrucción ANTES del cruce, nunca se deduce del saldo.
-- Sólo pares íntegros del mismo día y divisa sin honorarios, impuestos ni diferencias.
CREATE TABLE public.rebuild_mandate_sources (
 company_id text NOT NULL, fiscal_year int NOT NULL, book uuid NOT NULL,
 document uuid NOT NULL REFERENCES public.fiscal_evidence(id), digest text NOT NULL CHECK(digest ~ '^sha256:[0-9a-f]{64}$'),
 orders jsonb NOT NULL CHECK(jsonb_typeof(orders)='array' AND jsonb_array_length(orders) BETWEEN 1 AND 30),
 PRIMARY KEY(company_id,fiscal_year,book,document), UNIQUE(company_id,digest)
);
ALTER TABLE public.rebuild_mandate_sources ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rebuild_mandate_sources FROM PUBLIC,anon,authenticated,authenticator,service_role;
CREATE TRIGGER rebuild_mandate_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public.rebuild_mandate_sources
 FOR EACH STATEMENT EXECUTE FUNCTION public.rebuild_next_guard();

CREATE FUNCTION public.rebuild_mandate_plan(co text,yr int,doc uuid,bank_map jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE batch public.rebuild_mandate_sources; accounts jsonb; m int; rows_json jsonb; valid boolean; last_day text;
BEGIN
 SELECT s.* INTO STRICT batch FROM public.rebuild_mandate_sources s
 JOIN public.rebuild_next_origin(co,yr) o ON o.ledger->>'book'=s.book::text
 WHERE s.company_id=co AND s.fiscal_year=yr AND s.document=doc AND o.ledger->'simulation'='true';
 SELECT d.month INTO STRICT m FROM public.fiscal_evidence d WHERE d.id=doc AND d.company_id=co
   AND d.target IS NULL AND d.payload->>'kind'='support' AND 'sha256:'||d.digest=batch.digest
   AND d.month BETWEEN yr*100+1 AND yr*100+12;
 SELECT ledger->'accounts' INTO STRICT accounts FROM public.rebuild_next_origin(co,yr);
 WITH input AS MATERIALIZED (
   SELECT o,n,bank_map->(o->>'deposit') incoming,bank_map->(o->>'payout') outgoing,
    (o->>'rate')::numeric rate,(o->>'amount')::numeric amount,
    round((o->>'amount')::numeric*(o->>'rate')::numeric,2) mxn
   FROM jsonb_array_elements(batch.orders) WITH ORDINALITY q(o,n)
 ), verified AS (
   SELECT i.*,
     (jsonb_typeof(o)='object' AND o-ARRAY['ref','client','supplier','date','currency','amount','rate','deposit','payout','account','depositHash','payoutHash']='{}'
      AND NOT EXISTS(SELECT FROM jsonb_each(o) f WHERE jsonb_typeof(f.value)<>'string')
      AND o->>'ref' ~ '^[A-Z0-9][A-Z0-9/_-]{2,59}$'
      AND length(btrim(o->>'client')) BETWEEN 3 AND 100 AND length(btrim(o->>'supplier')) BETWEEN 3 AND 100
      AND lower(btrim(o->>'client'))<>lower(btrim(o->>'supplier'))
      AND o->>'currency' IN ('MXN','USD') AND o->>'date' LIKE (yr::text||'-'||lpad((m%100)::text,2,'0')||'-%')
      AND o->>'amount' ~ '^(0|[1-9][0-9]{0,11})[.][0-9]{2}$' AND amount>0
      AND o->>'rate' ~ '^(0|[1-9][0-9]{0,5})([.][0-9]{1,8})?$' AND rate>0
      AND (o->>'currency'='MXN')=(rate=1) AND mxn>0 AND mxn<1e13
      AND incoming->'line'=o->'deposit' AND outgoing->'line'=o->'payout'
      AND incoming->'hash'=o->'depositHash' AND outgoing->'hash'=o->'payoutHash'
      AND incoming->'date'=o->'date' AND outgoing->'date'=o->'date'
      AND incoming->'currency'=o->'currency' AND outgoing->'currency'=o->'currency'
      AND (incoming->>'amount')::numeric=amount AND (outgoing->>'amount')::numeric=-amount
      AND EXISTS(SELECT FROM jsonb_array_elements(accounts) a WHERE a->'id'=o->'account'
        AND a->>'company_id'=co AND a->>'type'='PASIVO' AND a->>'nature'='ACREEDORA'
        AND a->'currency'=o->'currency' AND a->'is_affectable'='true' AND a->>'code' ~ '^205[.-]'
        AND a->>'sat_group_code'='205.02' AND a->>'name'='Fondos de terceros en administración '||(o->>'currency'))
     ) IS TRUE ok
   FROM input i
 )
 SELECT bool_and(ok) AND count(*)=count(DISTINCT o->>'ref') AND count(*)=count(DISTINCT o->>'deposit')
     AND count(*)=count(DISTINCT o->>'payout') AND sum(mxn)<1e13,
   max(o->>'date'),jsonb_agg((o-ARRAY['depositHash','payoutHash'])||jsonb_build_object('mxn',mxn::text,
     'depositBank',incoming,'payoutBank',outgoing) ORDER BY n)
 INTO valid,last_day,rows_json FROM verified;
 IF valid IS NOT TRUE THEN RAISE EXCEPTION 'Revisa instrucciones, cuentas, fechas y renglones vigentes del encargo.' USING ERRCODE='22023'; END IF;
 RETURN jsonb_build_object('date',last_day,'period',m%100,'lines','[]'::jsonb,'mandates',rows_json,'manifest',doc);
EXCEPTION WHEN no_data_found OR too_many_rows THEN RAISE invalid_parameter_value;
END $$;

CREATE FUNCTION public.rebuild_mandate_moves(co text,yr int,pack uuid,d jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 WITH pairs AS (
   SELECT x,n,leg,side,CASE WHEN leg=1 THEN x#>'{depositBank,account}' ELSE x#>'{payoutBank,account}' END bank,
      'next:'||pack||':'||n||':'||leg AS journal
   FROM jsonb_array_elements(d->'mandates') WITH ORDINALITY q(x,n)
   CROSS JOIN (VALUES(1),(2)) v(leg) CROSS JOIN (VALUES(1),(2)) t(side)
 )
 SELECT jsonb_agg(jsonb_build_object('account_id',CASE WHEN leg=side THEN bank ELSE x->'account' END,
    'poliza_id',journal,'source',journal||':'||side,
    'cargo',CASE WHEN side=1 THEN x->>'mxn' ELSE '0' END,'abono',CASE WHEN side=2 THEN x->>'mxn' ELSE '0' END,
    'polizas',jsonb_build_object('company_id',co,'ejercicio',yr,'periodo',d->'period','fecha',x->'date',
      'origin',CASE WHEN leg=1 THEN 'FONDOS_RECIBIDOS' ELSE 'FONDOS_ENTREGADOS' END))
    ||CASE WHEN x->>'currency'='USD' THEN jsonb_build_object('moneda','USD','tipo_cambio',x->'rate',
       'cargo_me',CASE WHEN side=1 THEN x->>'amount' ELSE '0' END,
       'abono_me',CASE WHEN side=2 THEN x->>'amount' ELSE '0' END) ELSE '{}' END ORDER BY n,leg,side)
 FROM pairs
$$;

CREATE FUNCTION public.rebuild_mandate_changed(co text,yr int,bank_map jsonb)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE e public.rebuild_next_events;
BEGIN
 FOR e IN SELECT * FROM public.rebuild_next_events WHERE company_id=co AND fiscal_year=yr
   AND step='approve' AND detail ? 'mandates' LOOP
   IF e.kind<>'entry' OR e.book::text IS DISTINCT FROM (SELECT ledger->>'book' FROM public.rebuild_next_origin(co,yr))
     OR e.detail IS DISTINCT FROM public.rebuild_mandate_plan(co,yr,e.evidence,bank_map)
     OR e.movements IS DISTINCT FROM public.rebuild_mandate_moves(co,yr,e.packet,e.detail)
     OR EXISTS(SELECT FROM public.rebuild_mixed_holding(co,NULL,e.book,e.packet,e.detail) k
        WHERE NOT EXISTS(SELECT FROM public.rebuild_mixed_holds h WHERE h.book=e.book AND h.packet=e.packet
          AND h.scope=k.scope AND h.kind=k.kind AND h.k=k.k))
     THEN RETURN true; END IF;
 END LOOP;
 RETURN false;
EXCEPTION WHEN data_exception THEN RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.rebuild_mandate_plan(text,int,uuid,jsonb),
 public.rebuild_mandate_moves(text,int,uuid,jsonb),public.rebuild_mandate_changed(text,int,jsonb)
 FROM PUBLIC,anon,authenticated,authenticator,service_role;

-- Conservar la máquina de estados y las firmas del diario. La aplicación es
-- atómica y reserva cada identidad por separado, incluso con referencias iguales.
DO $patch$
DECLARE rec record; fn regprocedure; src text;
BEGIN
 PERFORM set_config('search_path','public',true);
 FOR rec IN SELECT * FROM (VALUES
   ('rebuild_mixed_holding(text,uuid,uuid,uuid,jsonb)',$o$WHERE NOT entry ? 'mixedService' AND l.id IS NOT NULL$o$,
    $n$WHERE NOT entry ? 'mixedService' AND l.id IS NOT NULL
   UNION ALL
   SELECT t.kind,t.k FROM jsonb_array_elements(entry->'mandates') x
   CROSS JOIN LATERAL (VALUES ('line',x->>'deposit'),('line',x->>'payout'),
      ('item','mandate:'||(x->>'ref'))) t(kind,k) WHERE run IS NULL$n$),
   ('rebuild_next_bank_state(text,int)',$o$WHERE e.detail ? 'payment' OR (p.items IS NOT NULL AND NOT (e.kind='close' AND e.detail ? 'bankFx'))$o$,
    $n$WHERE NOT e.detail ? 'mandates' AND
      (e.detail ? 'payment' OR (p.items IS NOT NULL AND NOT (e.kind='close' AND e.detail ? 'bankFx')))$n$),
   ('rebuild_next_bank_state(text,int)',$o$) AS changed$o$,
    $n$) OR CASE WHEN EXISTS(SELECT FROM events m WHERE m.detail ? 'mandates') THEN
    public.rebuild_mandate_changed(co,yr,(SELECT jsonb_object_agg(item->>'line',item) FROM evidence))
    ELSE false END AS changed$n$),
   ('rebuild_next_payment(text,int,jsonb,jsonb,jsonb,jsonb)',$o$SELECT l INTO bank FROM jsonb_array_elements(available) l$o$,
    $n$IF choice ? 'manifest' THEN
    IF public.erp27_access(co)->>'bank' IS DISTINCT FROM 'true' THEN RAISE insufficient_privilege; END IF;
    IF choice-'manifest'<>'{}' OR jsonb_typeof(choice->'manifest') IS DISTINCT FROM 'string'
       THEN RAISE invalid_parameter_value; END IF;
    IF NOT EXISTS(SELECT FROM jsonb_array_elements(public.rebuild_documents(co,yr)) doc
       WHERE doc->'id'=choice->'manifest' AND doc->>'kind'='support') THEN RAISE invalid_parameter_value; END IF;
    plan:=public.rebuild_mandate_plan(co,yr,(choice->>'manifest')::uuid,
      (SELECT jsonb_object_agg(v->>'line',v) FROM jsonb_array_elements(available) v));
    IF EXISTS(SELECT FROM jsonb_array_elements(plan->'mandates') x
      WHERE NOT EXISTS(SELECT FROM jsonb_array_elements(catalog) a WHERE a->'id'=x->'account'
        AND a->'selectable'='true' AND a->'currency'=x->'currency')
      OR EXISTS(SELECT FROM public.rebuild_mixed_holds h WHERE h.scope='company:'||co AND h.kind='item'
        AND h.k='mandate:'||(x->>'ref'))) THEN RAISE invalid_parameter_value; END IF;
    RETURN plan;
  END IF;
  SELECT l INTO bank FROM jsonb_array_elements(available) l$n$),
   ('rebuild_next_fee_guard()',$o$IF NEW.detail#>>'{payment,kind}'='transfer' AND ($o$,
    $n$IF (NEW.detail#>>'{payment,kind}'='transfer' OR NEW.detail ? 'mandates') AND ($n$),
   ('rebuild_next_fee_guard()',$o$AND v.detail#>>'{payment,kind}'='transfer' AND v.support=NEW.support)$o$,
    $n$AND (v.detail#>>'{payment,kind}'='transfer' OR v.detail ? 'mandates') AND v.support=NEW.support)
    OR EXISTS(SELECT FROM public.rebuild_mandate_sources s WHERE s.company_id=NEW.company_id
       AND (s.document=proof OR (s.digest=NEW.support AND (NOT NEW.detail ? 'mandates' OR s.document<>NEW.evidence))))$n$),
   ('rebuild_next_fee_guard()',$o$Elige un soporte exclusivo del traspaso, distinto de ambos estados de cuenta.$o$,
    $n$Elige un soporte exclusivo de la operación, distinto de los estados de cuenta.$n$),
   ('rebuild_fee_used(text,uuid,boolean)',$o$(NOT fee_only OR e.detail#>>'{payment,kind}'='transfer')$o$,
    $n$(NOT fee_only OR e.detail#>>'{payment,kind}'='transfer' OR e.detail ? 'mandates')$n$),
   ('exercise_next(text,int,text,jsonb)',$o$WHEN NOT see_bank AND e.detail ? 'payment'$o$,
    $n$WHEN NOT see_bank AND e.detail ? 'mandates'
          THEN (e.detail-ARRAY['mandates','manifest'])||'{"restricted":true,"batch":true}'::jsonb
        WHEN NOT see_bank AND e.detail ? 'payment'$n$),
   ('exercise_next(text,int,text,jsonb)',$o$WHEN NOT see_bank AND original.detail ? 'payment'$o$,
    $n$WHEN NOT see_bank AND original.detail ? 'mandates'
          THEN (original.detail-ARRAY['mandates','manifest'])||'{"restricted":true,"batch":true}'::jsonb
          WHEN NOT see_bank AND original.detail ? 'payment'$n$),
   ('exercise_next(text,int,text,jsonb)',$o$'digest',seal,'accounts',catalog$o$,
    $n$'manifests',CASE WHEN see_bank AND NOT closed THEN coalesce((
         SELECT jsonb_agg(s.document ORDER BY s.document) FROM public.rebuild_mandate_sources s
         JOIN jsonb_array_elements(docs) d ON d->>'id'=s.document::text AND d->>'digest'=s.digest
         WHERE s.company_id=p_company AND s.fiscal_year=p_year AND s.book=active_book
           AND NOT EXISTS(SELECT FROM public.rebuild_next_events u WHERE u.company_id=p_company
            AND u.step='approve' AND u.support=s.digest)
       ),'[]'::jsonb) ELSE '[]'::jsonb END,
      'digest',seal,'accounts',catalog$n$),
   ('exercise_next(text,int,text,jsonb)',$o$IF NOT EXISTS(SELECT FROM jsonb_array_elements(docs) d WHERE d->>'id'=proof::text$o$,
    $n$IF detail ? 'mandates' AND detail->>'manifest' IS DISTINCT FROM proof::text THEN RAISE invalid_parameter_value; END IF;
      IF NOT EXISTS(SELECT FROM jsonb_array_elements(docs) d WHERE d->>'id'=proof::text$n$),
   ('exercise_next(text,int,text,jsonb)',$o$p_data-ARRAY['generation','book','revision','digest','request','reason','packet']<>'{}'$o$,
    $n$p_data-ARRAY['generation','book','revision','digest','request','reason','packet'] IS DISTINCT FROM
       (CASE WHEN original.detail ? 'mandates' AND p_action='approve' THEN '{"verified":true}'::jsonb ELSE '{}'::jsonb END)$n$),
   ('exercise_next(text,int,text,jsonb)',$o$IF detail#>'{payment,splitDates}' IS NOT NULL THEN$o$,
    $n$IF detail ? 'mandates' THEN
        IF public.erp27_access(p_company)->>'review' IS DISTINCT FROM 'true' OR NOT see_bank THEN RAISE insufficient_privilege; END IF;
        moves:=public.rebuild_mandate_moves(p_company,p_year,pack,detail);
      END IF;
      IF detail#>'{payment,splitDates}' IS NOT NULL THEN$n$),
   ('rebuild_issuer_supports(text,int)',$o$WHERE d->>'kind'='support' AND (d->>'month')::int/100=yr$o$,
    $n$WHERE d->>'kind'='support' AND (d->>'month')::int/100=yr
   AND NOT EXISTS(SELECT FROM public.rebuild_mandate_sources s WHERE s.company_id=co AND s.digest=d->>'digest')$n$),
   ('rebuild_fee_breakdown(text,date,jsonb,text,numeric,numeric,jsonb,boolean)',$o$IF fingerprint IS NULL OR public.rebuild_fee_used(co,proof,false)$o$,
    $n$IF fingerprint IS NULL OR public.rebuild_fee_used(co,proof,false)
    OR EXISTS(SELECT FROM public.rebuild_mandate_sources s WHERE s.company_id=co AND s.digest=fingerprint)$n$),
   ('rebuild_next_close_reasons(text,int,uuid,jsonb,jsonb,jsonb)',$o$RETURN to_jsonb(reasons);$o$,
    $n$IF EXISTS(SELECT FROM public.rebuild_mandate_sources s WHERE s.company_id=co AND s.book=bk AND s.fiscal_year=yr
      AND NOT EXISTS(SELECT FROM public.rebuild_next_events v WHERE v.company_id=co AND v.book=bk
        AND v.step='approve' AND v.evidence=s.document AND v.detail ? 'mandates')) THEN
   reasons:=array_append(reasons,'Revisa los encargos de terceros pendientes de autorización.');
 END IF;
 RETURN to_jsonb(reasons);$n$),
   ('rebuild_mixed_hold()',$o$IF NEW.detail ? 'mixedService' THEN$o$,
    $n$IF run IS NULL AND NOT NEW.detail ? 'mandates' AND EXISTS(
   SELECT FROM public.rebuild_mandate_sources s CROSS JOIN LATERAL jsonb_array_elements(s.orders) o
   JOIN public.rebuild_mixed_holding(co,run,NEW.book,NEW.packet,NEW.detail) k
     ON k.kind='line' AND k.k IN (o->>'deposit',o->>'payout')
   WHERE s.company_id=co AND s.book=NEW.book
 ) THEN RAISE EXCEPTION 'Hay una instrucción vigente para este renglón.' USING ERRCODE='22023'; END IF;
 IF NEW.detail ? 'mixedService' THEN$n$)
 ) t(sig,prev,next) LOOP
   fn:=('public.'||rec.sig)::regprocedure;
   src:=replace(pg_get_functiondef(fn),chr(13),'');
   IF cardinality(string_to_array(src,rec.prev))<>2 OR has_function_privilege('anon',fn,'EXECUTE')
     OR has_function_privilege('service_role',fn,'EXECUTE') OR has_function_privilege('authenticated',fn,'EXECUTE')<>(rec.sig LIKE 'exercise_%')
     THEN RAISE EXCEPTION 'Revisa el contrato del ensayo de encargos en %',fn; END IF;
   EXECUTE replace(src,rec.prev,rec.next);
 END LOOP;
END $patch$;
NOTIFY pgrst,'reload schema';
