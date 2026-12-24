-- El pasivo que se libera equivale al valor anterior menos el saldo
-- pendiente al mismo TC. El ajuste de redondeo es sólo en pesos y queda
-- en el propio auxiliar, sin cambiar el banco ni fabricar dólares.
CREATE FUNCTION public.rebuild_foreign_supplier_lines(items jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE item record; residual numeric; converted numeric; lines jsonb:='[]';
BEGIN
 IF jsonb_typeof(items) IS DISTINCT FROM 'array' OR jsonb_array_length(items) NOT BETWEEN 1 AND 50
    OR EXISTS(SELECT FROM jsonb_array_elements(items) v WHERE NOT coalesce(
       jsonb_typeof(v->'account')='string' AND v->>'currency' IN ('USD','MXN')
       AND (v->>'bookRate')::numeric>0 AND (v->>'bookRate')::numeric<=999999
       AND ((v->>'currency'='MXN')=((v->>'bookRate')::numeric=1))
       AND (v->>'amount')::numeric>0 AND (v->>'bookAmount')::numeric>0 AND (v->>'after')::numeric>=0
       AND (v->>'before')::numeric=(v->>'amount')::numeric+(v->>'after')::numeric
       AND (v->>'bookAmount')::numeric=round((v->>'before')::numeric*(v->>'bookRate')::numeric,2)
             -round((v->>'after')::numeric*(v->>'bookRate')::numeric,2),false))
 THEN RAISE invalid_parameter_value; END IF;
 FOR item IN SELECT i->>'account' acc,min(i->>'currency') curr,min((i->>'bookRate')::numeric) rate,
      count(DISTINCT i->>'currency') currencies,count(DISTINCT (i->>'bookRate')::numeric) rates,
      sum((i->>'amount')::numeric) nominal,sum((i->>'bookAmount')::numeric) value_mxn,count(*) parts
    FROM jsonb_array_elements(items) i GROUP BY i->>'account' ORDER BY 1 LOOP
    converted:=round(item.nominal*item.rate,2);
    residual:=item.value_mxn-converted;
    IF item.currencies<>1 OR item.rates<>1 OR converted<=0 OR abs(residual)>item.parts*0.01
       OR (residual<>0 AND item.curr<>'USD') THEN RAISE invalid_parameter_value; END IF;
    lines:=lines||jsonb_build_array(jsonb_build_object('account',item.acc,'currency',item.curr,'nominal',item.nominal::text,
      'rate',item.rate::text,'debit',CASE WHEN residual=0 THEN item.value_mxn::text ELSE converted::text END,'credit','0'));
    IF residual<>0 THEN
      lines:=lines||jsonb_build_array(jsonb_build_object('account',item.acc,'currency','MXN','nominal',abs(residual)::text,
        'rate','1','bookRounding',true,'debit',greatest(residual,0)::text,'credit',greatest(-residual,0)::text));
    END IF;
 END LOOP;
 RETURN lines;
END $$;
REVOKE ALL ON FUNCTION public.rebuild_foreign_supplier_lines(jsonb) FROM PUBLIC,anon,authenticated,authenticator,service_role;

DO $patch$
DECLARE fn regprocedure; src text; rec record;
BEGIN
 PERFORM set_config('search_path','public',true);
 FOR rec IN SELECT * FROM (VALUES
 ('rebuild_next_foreign_principal(text,int,jsonb,jsonb,jsonb)',
   $o$AND carrying=round(applied*closing,2)$o$,
   $n$AND (inv->>'bookBalance')::numeric=round(due*closing,2)$n$),
 ('rebuild_next_foreign_principal(text,int,jsonb,jsonb,jsonb)',
   $o$  FOR item IN SELECT i->>'account' acc,min(i->>'currency') curr,min((i->>'bookRate')::numeric) rate,
      count(DISTINCT (i->>'bookRate')::numeric) rates,sum((i->>'amount')::numeric) nominal,sum((i->>'bookAmount')::numeric) value_mxn
    FROM jsonb_array_elements(items) i GROUP BY i->>'account' ORDER BY 1 LOOP
    IF item.rates<>1 OR round(item.nominal*item.rate,2)<>item.value_mxn THEN RAISE invalid_parameter_value; END IF;
    lines:=lines||jsonb_build_array(jsonb_build_object('account',item.acc,'currency',item.curr,'nominal',item.nominal::text,
      'rate',item.rate::text,'debit',item.value_mxn::text,'credit','0'));
  END LOOP;$o$,
   $n$  lines:=lines||public.rebuild_foreign_supplier_lines(items);$n$),
 ('rebuild_next_payment(text,int,jsonb,jsonb,jsonb,jsonb)',
   $o$ON a->'id'=l->'account' AND a->'currency'=l->'currency'$o$,
   $n$ON a->'id'=l->'account' AND CASE WHEN l ? 'bookRounding' THEN
          plan#>>'{payment,kind}'='foreign' AND l->'bookRounding'='true' AND a->>'currency'='USD'
          AND l->>'currency'='MXN' AND a->'id'<>bank->'account'
          AND EXISTS(SELECT FROM jsonb_array_elements(public.rebuild_foreign_supplier_lines(plan#>'{payment,items}')) t WHERE t=l)
        ELSE a->'currency'=l->'currency' END$n$),
 ('rebuild_next_payment(text,int,jsonb,jsonb,jsonb,jsonb)',
   $o$count(*)<>count(DISTINCT l->>'account')$o$,
   $n$count(*)<>count(DISTINCT (l->>'account',l ? 'bookRounding'))$n$)
 ) t(sig,prev,next) LOOP
  fn:=('public.'||rec.sig)::regprocedure;
  src:=replace(pg_get_functiondef(fn),chr(13),'');
  IF cardinality(string_to_array(src,rec.prev))<>2 THEN RAISE EXCEPTION 'Revisa el redondeo de %',rec.sig; END IF;
  EXECUTE replace(src,rec.prev,rec.next);
 END LOOP;
END $patch$;
NOTIFY pgrst,'reload schema';
