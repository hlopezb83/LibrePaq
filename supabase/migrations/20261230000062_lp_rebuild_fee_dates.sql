-- En MXN se admiten fechas distintas del mismo mes y del mismo estado,
-- siempre con confirmación explícita y doble autorización del paquete.
-- La vista previa agrupa el total. El mayor conserva la fecha de cada par.
CREATE FUNCTION public.rebuild_next_fee_dates(d jsonb,m jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE b jsonb:=d#>'{payment,bank}'; t jsonb:=d#>'{payment,vatBank}';
 base numeric:=-(b->>'amount')::numeric; tax numeric:=-(t->>'amount')::numeric;
 result jsonb;
BEGIN
 IF d#>'{payment,splitDates}' IS NULL THEN RETURN m; END IF;
 IF d#>'{payment,splitDates}' IS DISTINCT FROM 'true' OR d#>>'{payment,kind}' IS DISTINCT FROM 'standalone'
   OR jsonb_array_length(m) IS DISTINCT FROM 3 OR b->>'currency' IS DISTINCT FROM 'MXN'
   OR t->>'currency' IS DISTINCT FROM 'MXN' OR b->>'date'=t->>'date'
   OR left(b->>'date',7) IS DISTINCT FROM left(t->>'date',7) OR b->'account' IS DISTINCT FROM t->'account'
   OR m#>'{0,account_id}' IS DISTINCT FROM b->'account' OR m#>'{1,account_id}' IS DISTINCT FROM d#>'{payment,fee,expense}'
   OR m#>'{2,account_id}' IS DISTINCT FROM d#>'{payment,fee,vatAccount}' OR m#>>'{0,poliza_id}' IS NULL
   OR (m#>>'{0,abono}')::numeric IS DISTINCT FROM base+tax OR (m#>>'{1,cargo}')::numeric IS DISTINCT FROM base
   OR (m#>>'{2,cargo}')::numeric IS DISTINCT FROM tax OR NOT coalesce(base>0 AND tax>0,false)
   THEN RAISE invalid_parameter_value; END IF;
 SELECT jsonb_agg(r||jsonb_build_object('poliza_id',m#>>'{0,poliza_id}'||suffix,
    'polizas',(r->'polizas')||jsonb_build_object('fecha',day)) ORDER BY i) INTO result
 FROM (VALUES
   (1,(m->0)||jsonb_build_object('abono',base::text),b->'date',''),
   (2,m->1,b->'date',''),
   (3,(m->0)||jsonb_build_object('abono',tax::text,'source',(m#>>'{0,source}')||':iva'),t->'date',':iva'),
   (4,m->2,t->'date',':iva')) x(i,r,day,suffix);
 RETURN result;
END $$;

-- Reconstruir el total únicamente para el validador de evidencia. Exigir que
-- el diario esté compuesto por exactamente las dos pólizas esperadas.
CREATE FUNCTION public.rebuild_fee_bank_check(d jsonb,m jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE combined jsonb; bill text:=m#>>'{0,poliza_id}';
BEGIN
 IF d#>'{payment,splitDates}' IS NULL THEN RETURN m; END IF;
 IF jsonb_array_length(m) IS DISTINCT FROM 4 THEN RETURN '[]'; END IF;
 SELECT jsonb_agg(jsonb_set(r||jsonb_build_object('poliza_id',bill),'{polizas}',(r->'polizas')-'fecha') ORDER BY i)
 INTO combined FROM (VALUES
   (1,(m->0)||jsonb_build_object('abono',d#>>'{payment,paidMxn}')),(2,m->1),(3,m->3)) x(i,r);
 IF public.rebuild_next_fee_dates(d,combined) IS DISTINCT FROM m THEN RETURN '[]'; END IF;
 RETURN combined;
END $$;
REVOKE ALL ON FUNCTION public.rebuild_next_fee_dates(jsonb,jsonb),public.rebuild_fee_bank_check(jsonb,jsonb)
 FROM PUBLIC,anon,authenticated,authenticator,service_role;

DO $patch$
DECLARE fn regprocedure; ddl text; row record;
BEGIN
 PERFORM set_config('search_path','public',true);
 FOR row IN SELECT * FROM (VALUES
  ('rebuild_fee_pair(text,int,jsonb,jsonb,jsonb,jsonb,boolean)',
    $old$ IF jsonb_typeof(choice->'vatLine')$old$,
    $new$ IF bank->'date' IS DISTINCT FROM vat_bank->'date' THEN
   IF choice->'confirmVatDate' IS DISTINCT FROM 'true' OR bank->>'currency' IS DISTINCT FROM 'MXN'
      OR left(bank->>'date',7) IS DISTINCT FROM left(vat_bank->>'date',7)
      OR to_char((vat_bank->>'date')::date,'YYYY-MM-DD') IS DISTINCT FROM vat_bank->>'date' THEN
     RAISE EXCEPTION 'Verifica ambas fechas del mismo mes y confirma los dos renglones en MXN.' USING ERRCODE='22023';
   END IF;
 ELSIF choice ? 'confirmVatDate' THEN RAISE invalid_parameter_value;
 END IF;
 IF jsonb_typeof(choice->'vatLine')$new$),
  ('rebuild_fee_pair(text,int,jsonb,jsonb,jsonb,jsonb,boolean)',
    $old$'support','date','currency'$old$,
    $new$'support','currency'$new$),
  ('rebuild_fee_pair(text,int,jsonb,jsonb,jsonb,jsonb,boolean)',
    $old$plan:=public.rebuild_standalone_fee(co,yr,choice-'vatLine',full_bank,accounts,opening);$old$,
    $new$plan:=public.rebuild_standalone_fee(co,yr,choice-'vatLine'-'confirmVatDate',full_bank,accounts,opening);
 IF choice ? 'confirmVatDate' THEN
   IF opening THEN
     plan:=jsonb_set(plan,'{payment,splitDates}','true');
   ELSE
     -- Los dos egresos ya están en bancos. La transitoria se cancela
     -- únicamente cuando se dispone de ambos cargos.
     plan:=jsonb_set(jsonb_set(plan,'{settlement,bankDate}',bank->'date'),'{date}',
        to_jsonb(greatest(bank->>'date',vat_bank->>'date')));
   END IF;
 END IF;$new$),
  ('rebuild_fee_sources(text,int,uuid)',
    $old$AND s.day=e.detail->'date' AND -(s.amount::numeric$old$,
    $new$AND s.day=coalesce(e.detail#>'{settlement,bankDate}',e.detail->'date') AND -(s.amount::numeric$new$),
  ('rebuild_fee_sources(text,int,uuid)',
    $old$AND st.day=s.day AND to_jsonb(ct.value_date)=st.day$old$,
    $new$AND st.day=e.detail#>'{settlement,vatBank,date}' AND to_jsonb(ct.value_date)=st.day
       AND left(st.day#>>'{}',7)=left(s.day#>>'{}',7)
       AND e.detail->'date'=greatest(s.day,st.day)$new$),
  ('exercise_next(text,int,text,jsonb)',
    $old$      live:=jsonb_set(live,'{movements}',(live->'movements')||moves);$old$,
    $new$      IF detail#>'{payment,splitDates}' IS NOT NULL THEN
        moves:=public.rebuild_next_fee_dates(detail,moves);
      END IF;
      live:=jsonb_set(live,'{movements}',(live->'movements')||moves);$new$),
  ('rebuild_next_bank_state(text,int)',
    $old$SELECT jsonb_agg(m) AS items FROM jsonb_array_elements(e.movements) m$old$,
    $new$SELECT jsonb_agg(m) AS items FROM jsonb_array_elements(public.rebuild_fee_bank_check(e.detail,e.movements)) m$new$)
 ) x(sig,prev,next) LOOP
   fn:=('public.'||row.sig)::regprocedure;
   ddl:=replace(pg_get_functiondef(fn),chr(13),'');
   IF cardinality(string_to_array(ddl,row.prev))<>2 THEN
     RAISE EXCEPTION 'Cambió el contrato de % para fechas de IVA',row.sig;
   END IF;
   EXECUTE replace(ddl,row.prev,row.next);
 END LOOP;
END $patch$;
NOTIFY pgrst,'reload schema';
