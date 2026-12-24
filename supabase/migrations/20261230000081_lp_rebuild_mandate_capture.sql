-- Captura por el auxiliar en la simulación. Ningún borrador aparta renglones.
-- Un solo validador para instrucciones registradas y propuestas sin aprobar.
CREATE FUNCTION public.rebuild_mandate_check(co text,yr int,doc uuid,bank_map jsonb,
  batch public.rebuild_mandate_sources,accounts jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE m int; rows_json jsonb; valid boolean; last_day text;
BEGIN
 IF jsonb_typeof(batch.orders) IS DISTINCT FROM 'array' OR jsonb_array_length(batch.orders) NOT BETWEEN 1 AND 30
    THEN RAISE invalid_parameter_value; END IF;
 SELECT d.month INTO STRICT m FROM public.fiscal_evidence d WHERE d.id=doc AND d.company_id=co
   AND d.target IS NULL AND d.payload->>'kind'='support' AND 'sha256:'||d.digest=batch.digest
   AND d.month BETWEEN yr*100+1 AND yr*100+12;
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

CREATE OR REPLACE FUNCTION public.rebuild_mandate_plan(co text,yr int,doc uuid,bank_map jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE batch public.rebuild_mandate_sources; accounts jsonb;
BEGIN
 SELECT s.* INTO STRICT batch FROM public.rebuild_mandate_sources s
 JOIN public.rebuild_next_origin(co,yr) o ON o.ledger->>'book'=s.book::text
 WHERE s.company_id=co AND s.fiscal_year=yr AND s.document=doc AND o.ledger->'simulation'='true';
 SELECT ledger->'accounts' INTO STRICT accounts FROM public.rebuild_next_origin(co,yr);
 RETURN public.rebuild_mandate_check(co,yr,doc,bank_map,batch,accounts);
EXCEPTION WHEN no_data_found OR too_many_rows THEN RAISE invalid_parameter_value;
END $$;

CREATE FUNCTION public.rebuild_mandate_free(co text,doc uuid,fingerprint text)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT NOT EXISTS(SELECT FROM public.rebuild_mandate_sources s WHERE s.company_id=co
                    AND (s.document=doc OR s.digest=fingerprint))
   AND NOT public.rebuild_fee_used(co,doc,false)
   AND NOT EXISTS(SELECT FROM public.erp27_bank_evidence b WHERE b.company_id=co AND b.payload->>'support'=fingerprint)
   AND NOT EXISTS(SELECT FROM public.rebuild_issuer_events e WHERE e.company_id=co AND e.step='approve'
                    AND e.detail#>>'{support,digest}'=fingerprint)
   AND NOT EXISTS(SELECT FROM public.rebuild_next_events e WHERE e.company_id=co AND e.step='approve'
                    AND (e.support=fingerprint OR e.detail#>>'{payment,fee,digest}'=fingerprint))
$$;

CREATE FUNCTION public.rebuild_mandate_capture(co text,yr int,choice jsonb,bank_map jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE doc uuid:=(choice->>'manifest')::uuid; batch public.rebuild_mandate_sources; ledger_now jsonb;
BEGIN
 IF choice-ARRAY['manifest','orders','checked','support']<>'{}'
    OR choice->'checked' IS DISTINCT FROM 'true' OR jsonb_typeof(choice->'orders') IS DISTINCT FROM 'array'
    OR jsonb_array_length(choice->'orders') NOT BETWEEN 1 AND 30
    OR NOT public.rebuild_mandate_free(co,doc,choice->>'support') THEN RAISE invalid_parameter_value; END IF;
 SELECT ledger INTO STRICT ledger_now FROM public.rebuild_next_origin(co,yr) WHERE ledger->'simulation'='true';
 IF EXISTS(SELECT FROM jsonb_array_elements(choice->'orders') x WHERE jsonb_typeof(x)<>'object'
     OR x ?| ARRAY['depositHash','payoutHash'] OR x->>'client' ~ '[[:cntrl:]]' OR x->>'supplier' ~ '[[:cntrl:]]'
     OR x->>'client'<>btrim(x->>'client') OR x->>'supplier'<>btrim(x->>'supplier')
     OR EXISTS(SELECT FROM public.rebuild_mandate_sources s, jsonb_array_elements(s.orders) v
       WHERE s.company_id=co AND (v->'ref'=x->'ref'
        OR v->'deposit'=x->'deposit' OR v->'payout'=x->'payout'))) THEN RAISE invalid_parameter_value; END IF;
 batch.digest:=choice->>'support';
 SELECT jsonb_agg(x||jsonb_build_object('depositHash',bank_map->(x->>'deposit')->'hash',
    'payoutHash',bank_map->(x->>'payout')->'hash') ORDER BY n)
 INTO batch.orders FROM jsonb_array_elements(choice->'orders') WITH ORDINALITY q(x,n);
 RETURN public.rebuild_mandate_check(co,yr,doc,bank_map,batch,ledger_now->'accounts');
EXCEPTION WHEN no_data_found OR too_many_rows THEN RAISE invalid_parameter_value;
END $$;
REVOKE ALL ON FUNCTION public.rebuild_mandate_check(text,int,uuid,jsonb,public.rebuild_mandate_sources,jsonb),
 public.rebuild_mandate_free(text,uuid,text), public.rebuild_mandate_capture(text,int,jsonb,jsonb)
 FROM PUBLIC,anon,authenticated,authenticator,service_role;

DO $patch$
DECLARE rec record; fn regprocedure; src text;
BEGIN
 PERFORM set_config('search_path','public',true);
 FOR rec IN SELECT * FROM (VALUES
   ('rebuild_next_payment(text,int,jsonb,jsonb,jsonb,jsonb)',
    $o$IF choice-'manifest'<>'{}' OR jsonb_typeof(choice->'manifest')$o$,
    $n$IF (NOT choice ? 'orders' AND choice-'manifest'<>'{}') OR jsonb_typeof(choice->'manifest')$n$),
   ('rebuild_next_payment(text,int,jsonb,jsonb,jsonb,jsonb)',
    $o$plan:=public.rebuild_mandate_plan(co,yr,(choice->>'manifest')::uuid,
      (SELECT jsonb_object_agg(v->>'line',v) FROM jsonb_array_elements(available) v));$o$,
    $n$IF choice ? 'orders' THEN
      plan:=public.rebuild_mandate_capture(co,yr,choice,
        (SELECT jsonb_object_agg(v->>'line',v) FROM jsonb_array_elements(available) v));
    ELSE
      plan:=public.rebuild_mandate_plan(co,yr,(choice->>'manifest')::uuid,
        (SELECT jsonb_object_agg(v->>'line',v) FROM jsonb_array_elements(available) v));
    END IF;$n$),
   ('exercise_next(text,int,text,jsonb)',$o$octet_length(p_data::text)>20000$o$,
    $n$octet_length(p_data::text)>(CASE WHEN p_action IN ('preview','prepare') AND p_data#>'{choice,orders}' IS NOT NULL
       AND p_data#>'{choice,manifest}' IS NOT NULL THEN 48000 ELSE 20000 END)$n$),
   ('exercise_next(text,int,text,jsonb)',$o$'manifests',CASE WHEN see_bank$o$,
    $n$'capturable',CASE WHEN see_bank AND NOT closed AND mode IN ('prepare','review')
        AND jsonb_array_length(banks->'lines')>=2 AND base->'simulation'='true' THEN coalesce((
         SELECT jsonb_agg(d->'id' ORDER BY d->>'id') FROM jsonb_array_elements(docs) d
         WHERE public.rebuild_mandate_free(p_company,(d->>'id')::uuid,d->>'digest')
       ),'[]'::jsonb) ELSE '[]'::jsonb END,
      'manifests',CASE WHEN see_bank$n$),
   ('exercise_next(text,int,text,jsonb)',$o$moves:=public.rebuild_mandate_moves(p_company,p_year,pack,detail);$o$,
    $n$IF original.payload#>'{choice,orders}' IS NOT NULL THEN
          INSERT INTO public.rebuild_mandate_sources(company_id,fiscal_year,book,document,digest,orders)
            SELECT p_company,p_year,active_book,proof,hash,
              jsonb_agg((x-ARRAY['mxn','depositBank','payoutBank'])||jsonb_build_object(
                'depositHash',x#>'{depositBank,hash}','payoutHash',x#>'{payoutBank,hash}') ORDER BY n)
            FROM jsonb_array_elements(detail->'mandates') WITH ORDINALITY q(x,n);
        END IF;
        moves:=public.rebuild_mandate_moves(p_company,p_year,pack,detail);$n$)
 ) t(sig,prev,next) LOOP
   fn:=('public.'||rec.sig)::regprocedure;
   src:=replace(pg_get_functiondef(fn),chr(13),'');
   IF cardinality(string_to_array(src,rec.prev))<>2 OR has_function_privilege('anon',fn,'EXECUTE')
     OR has_function_privilege('service_role',fn,'EXECUTE') OR has_function_privilege('authenticated',fn,'EXECUTE')<>(rec.sig LIKE 'exercise_%')
     THEN RAISE EXCEPTION 'Revisa el contrato de captura de encargos en %',fn; END IF;
   EXECUTE replace(src,rec.prev,rec.next);
 END LOOP;
END $patch$;
NOTIFY pgrst,'reload schema';
