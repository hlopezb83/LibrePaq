-- El saldo del estado está en moneda de la cuenta. La balanza se lleva en MXN.
-- Antes de cancelar resultados, valuar sólo auxiliares bancarios conciliados.
-- El tipo de cierre se respalda con el documento de diciembre firmado por el equipo.
CREATE FUNCTION public.rebuild_next_fx_basis(co text,yr int,live jsonb)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' SET timezone='UTC' AS $$
 WITH usd AS (
    SELECT m.account, m.bank_id, least(m.valid_to,make_date(yr,12,31)) last_day
    FROM public.rebuild_next_bank_catalog(co,yr) m
    WHERE m.bank_info->>'currency'='USD' AND m.valid_from<=make_date(yr,12,31)
       AND coalesce(m.valid_to,make_date(yr,12,31))>=make_date(yr,1,1)
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('account',u.account,'code',b.acc->>'code',
     'nominal',s.closing_amount::text,'bookMxn',b.net::text) ORDER BY b.acc->>'code'),'[]')
 FROM usd u JOIN public.rebuild_balances(live) b ON b.acc->>'id'=u.account::text
 JOIN public.rebuild_next_verified_statements(co,yr) s ON s.account=u.account AND s.bank_id=u.bank_id AND s.ends=u.last_day
 WHERE b.acc->>'currency'='USD' AND b.acc->>'company_id'=co
$$;

-- Una sola tasa de cierre por ejercicio. No consumir otra línea bancaria,
-- compensar cuentas entre sí ni convertir el ajuste en un movimiento en USD.
CREATE FUNCTION public.rebuild_next_fx_plan(live jsonb,basis jsonb,input jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE row_item jsonb; rate numeric; nominal numeric; before_mxn numeric; expected numeric; change numeric;
 gain numeric:=0; loss numeric:=0; item record; target text; adjustments jsonb:='[]'; entries jsonb:='[]'; posted jsonb;
BEGIN
 IF basis='[]' THEN
   IF input IS NOT NULL THEN RAISE invalid_parameter_value; END IF;
   RETURN public.rebuild_close_rows(live);
 END IF;
 IF jsonb_typeof(basis) IS DISTINCT FROM 'array' OR jsonb_typeof(input) IS DISTINCT FROM 'object'
   OR input-ARRAY['rate','checked']<>'{}' OR input->'checked' IS DISTINCT FROM 'true'
   OR jsonb_typeof(input->'rate') IS DISTINCT FROM 'string'
   OR input->>'rate' !~ '^(0|[1-9][0-9]{0,5})([.][0-9]{1,8})?$' THEN RAISE invalid_parameter_value; END IF;
 rate:=(input->>'rate')::numeric;
 IF rate<=0 OR rate=1 OR rate>999999 OR EXISTS(SELECT FROM jsonb_array_elements(basis) u
     HAVING count(*)<>count(DISTINCT u->>'account') OR count(*)<>count(DISTINCT u->>'code'))
   THEN RAISE invalid_parameter_value; END IF;
 FOR row_item IN SELECT value FROM jsonb_array_elements(basis) LOOP
   nominal:=(row_item->>'nominal')::numeric;
   before_mxn:=(row_item->>'bookMxn')::numeric;
   expected:=round(nominal*rate,2);
   change:=expected-before_mxn;
   IF change IS NULL OR nominal<>round(nominal,2) OR before_mxn<>round(before_mxn,2)
      OR abs(change)>=1e13 OR abs(expected)>=1e13 OR (nominal<>0 AND expected=0)
      OR NOT EXISTS(SELECT FROM public.rebuild_balances(live) b
       WHERE b.acc->'id'=row_item->'account' AND b.acc->'code'=row_item->'code' AND b.acc->>'currency'='USD'
         AND b.acc->>'nature'='DEUDORA' AND b.acc->>'type'='ACTIVO' AND b.net=before_mxn
         AND b.acc->>'sat_group_code' ~ '^102([.-]|$)' AND b.acc->>'company_id'=live->>'company')
     THEN RAISE invalid_parameter_value; END IF;
   entries:=entries||jsonb_build_array(row_item||jsonb_build_object('finalMxn',expected::text,'delta',change::text));
   IF change<>0 THEN
     adjustments:=adjustments||jsonb_build_array(jsonb_build_object('account',row_item->'account',
        'debit',greatest(0,change)::text,'credit',greatest(0,-change)::text));
     gain:=gain+greatest(0,change); loss:=loss+greatest(0,-change);
   END IF;
 END LOOP;
 FOR item IN SELECT * FROM (VALUES ('702-01-001','702.01','INGRESOS','ACREEDORA',-gain),
     ('701-01-001','701.01','GASTOS','DEUDORA',loss)) j(code,grp,kind,nature,amount) WHERE amount<>0 LOOP
   SELECT min(a->>'id') INTO target FROM jsonb_array_elements(live->'accounts') a
     WHERE a->>'company_id'=live->>'company' AND a->>'code'=item.code AND a->>'sat_group_code'=item.grp
       AND a->>'type'=item.kind AND a->>'nature'=item.nature AND a->>'currency'='MXN' AND a->>'is_affectable'='true'
     HAVING count(*)=1;
   IF target IS NULL OR abs(item.amount)>=1e13 THEN
     RAISE EXCEPTION 'Revisa los auxiliares de utilidad y pérdida cambiaria del libro.' USING ERRCODE='22023'; END IF;
   adjustments:=adjustments||jsonb_build_array(jsonb_build_object('account',target,
      'debit',greatest(0,item.amount)::text,'credit',greatest(0,-item.amount)::text));
 END LOOP;
 SELECT coalesce(jsonb_agg(jsonb_build_object('account_id',v->'account','cargo',v->'debit','abono',v->'credit')),'[]')
    INTO posted FROM jsonb_array_elements(adjustments) v;
 RETURN public.rebuild_close_rows(jsonb_set(live,'{movements}',(live->'movements')||posted))
   ||jsonb_build_object('bankFx',jsonb_build_object('rate',input->'rate','items',entries,'lines',adjustments));
END $$;

CREATE FUNCTION public.rebuild_next_fx_rows(co text,yr int,pack uuid,detail jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('account_id',x.row->'account','poliza_id','next:'||pack||':fx',
   'source','next:'||pack||':fx:'||x.n,'cargo',x.row->'debit','abono',x.row->'credit',
   'polizas',jsonb_build_object('company_id',co,'ejercicio',yr,'periodo',13,
      'origin','VALUACION_BANCARIA')) ORDER BY x.n),'[]')
 FROM jsonb_array_elements(detail#>'{bankFx,lines}') WITH ORDINALITY x(row,n)
$$;

REVOKE ALL ON FUNCTION public.rebuild_next_fx_basis(text,int,jsonb),public.rebuild_next_fx_plan(jsonb,jsonb,jsonb),
 public.rebuild_next_fx_rows(text,int,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role,authenticator;

CREATE FUNCTION public.rebuild_next_fx_opening(co text,yr int,bk uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('account',a->'id','code',a->'code',
    'nominal',item->'nominal','rate',e.detail#>'{bankFx,rate}','bookMxn',item->'finalMxn') ORDER BY a->>'code'),'[]')
 FROM public.rebuild_next_openings o
 JOIN public.rebuild_next_events e ON e.company_id=o.company_id AND e.fiscal_year=o.previous_year
    AND e.request=o.decision AND e.step='approve' AND e.kind='close'
 CROSS JOIN LATERAL jsonb_array_elements(e.detail#>'{bankFx,items}') item
 JOIN LATERAL jsonb_array_elements(o.ledger->'accounts') a ON a->'code'=item->'code'
    AND a->>'currency'='USD' AND a->>'company_id'=co AND a->>'nature'='DEUDORA'
    AND (a->>'initial_balance')::numeric=(item->>'finalMxn')::numeric
 WHERE o.company_id=co AND o.fiscal_year=yr AND o.ledger->>'book'=bk::text
$$;
REVOKE ALL ON FUNCTION public.rebuild_next_fx_opening(text,int,uuid) FROM PUBLIC,anon,authenticated,service_role,authenticator;

DO $patch$
DECLARE fn regprocedure; src text; rec record;
BEGIN
 PERFORM set_config('search_path','public',true);
 FOR rec IN SELECT * FROM (VALUES
 ('exercise_next(text,int,text,jsonb)',
   $o$  see_bank boolean;$o$,
   $n$  see_bank boolean; fx_basis jsonb:='[]';$n$),
 ('exercise_next(text,int,text,jsonb)',
   $o$  head:=jsonb_build_object($o$,
   $n$  IF NOT closed AND see_bank AND (p_action='list' OR action_close) THEN
    fx_basis:=public.rebuild_next_fx_basis(p_company,p_year,live);
  END IF;
  head:=jsonb_build_object($n$),
 ('exercise_next(text,int,text,jsonb)',
   $o$'closeBlocked',close_blocked,$o$,
   $n$'fxBalances',fx_basis,'openingFx',CASE WHEN see_bank THEN public.rebuild_next_fx_opening(p_company,p_year,active_book) ELSE '[]'::jsonb END,
      'closeBlocked',close_blocked,$n$),
 ('exercise_next(text,int,text,jsonb)',
   $o$CASE WHEN e.detail ? 'mixedService'$o$,
   $n$CASE WHEN NOT see_bank AND e.detail ? 'bankFx' THEN (e.detail-'bankFx')||'{"restricted":true}'::jsonb
        WHEN e.detail ? 'mixedService'$n$),
 ('exercise_next(text,int,text,jsonb)',
   $o$CASE WHEN NOT see_bank AND original.detail ? 'payment'$o$,
   $n$CASE WHEN NOT see_bank AND original.detail ? 'bankFx' THEN (original.detail-'bankFx')||'{"restricted":true}'::jsonb
          WHEN NOT see_bank AND original.detail ? 'payment'$n$),
 ('exercise_next(text,int,text,jsonb)',
   $o$'date','period','lines','choice']$o$,
   $n$'date','period','lines','choice','bankFx']$n$),
 ('exercise_next(text,int,text,jsonb)',
   $o$op:=p_data->>'kind'; proof:=(p_data->>'document')::uuid; pack:=req;$o$,
   $n$op:=p_data->>'kind'; proof:=(p_data->>'document')::uuid; pack:=req;
    IF p_data ? 'bankFx' AND (op IS DISTINCT FROM 'close' OR NOT see_bank OR EXISTS(
      SELECT FROM public.rebuild_next_events e WHERE e.company_id=p_company AND e.fiscal_year=p_year
        AND e.step='approve' AND (e.evidence=proof OR e.detail#>>'{payment,fee,document}'=proof::text)
    )) THEN RAISE invalid_parameter_value; END IF;$n$),
 ('exercise_next(text,int,text,jsonb)',
   $o$ELSE detail:=public.rebuild_close_rows(live)||$o$,
   $n$ELSE detail:=public.rebuild_next_fx_plan(live,fx_basis,p_data->'bankFx')||$n$),
 ('exercise_next(text,int,text,jsonb)',
   $o$IF public.rebuild_close_rows(live) IS DISTINCT FROM (detail-'date'-'period')$o$,
   $n$IF public.rebuild_next_fx_plan(live,fx_basis,original.payload->'bankFx') IS DISTINCT FROM (detail-'date'-'period')$n$),
 ('exercise_next(text,int,text,jsonb)',
   $o$    IF p_action='review' AND (op<>'close'$o$,
   $n$    IF p_action='review' AND op='close' AND public.rebuild_next_fx_plan(live,fx_basis,original.payload->'bankFx')
      IS DISTINCT FROM (detail-'date'-'period') THEN RAISE serialization_failure; END IF;
    IF p_action='review' AND (op<>'close'$n$),
 ('exercise_next(text,int,text,jsonb)',
   $o$      live:=jsonb_set(live,'{movements}',(live->'movements')||moves);$o$,
   $n$      IF op='close' AND detail ? 'bankFx' THEN
        moves:=public.rebuild_next_fx_rows(p_company,p_year,pack,detail)||moves;
      END IF;
      live:=jsonb_set(live,'{movements}',(live->'movements')||moves);$n$),
 ('rebuild_next_bank_state(text,int)',
   $o$WHERE e.detail ? 'payment' OR p.items IS NOT NULL$o$,
   $n$WHERE e.detail ? 'payment' OR (p.items IS NOT NULL AND NOT (e.kind='close' AND e.detail ? 'bankFx'))$n$)
 ) t(sig,prev,next) LOOP
  fn:=('public.'||rec.sig)::regprocedure;
  src:=replace(pg_get_functiondef(fn),chr(13),'');
  IF cardinality(string_to_array(src,rec.prev))<>2 THEN
    RAISE EXCEPTION 'No se pudo incorporar la valuación en % (%).',rec.sig,rec.prev;
  END IF;
  EXECUTE replace(src,rec.prev,rec.next);
 END LOOP;
END $patch$;
NOTIFY pgrst,'reload schema';
