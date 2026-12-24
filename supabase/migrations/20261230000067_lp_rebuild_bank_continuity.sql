-- Cada apertura recibe UUID nuevos. La identidad bancaria sigue siendo
-- la del libro B/C de origen, respaldada por el primer arrastre sellado.
-- En ejercicios posteriores únicamente se sustituye el UUID del auxiliar.
CREATE OR REPLACE FUNCTION public.rebuild_next_accounts(co text,yr integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE root public.rebuild_carry_items; first_ledger jsonb; current_ledger jsonb;
 batch_id uuid; previous_book text; expected_year int; item record; matched jsonb; previous_accounts jsonb;
BEGIN
 SELECT o.batch,o.ledger INTO STRICT batch_id,current_ledger FROM public.rebuild_next_origin(co,yr) o;
 SELECT * INTO STRICT root FROM public.rebuild_carry_items i
   WHERE i.company_id=co AND i.run_id=batch_id AND i.fiscal_year<=yr;
 SELECT c.ledger INTO STRICT first_ledger FROM public.rebuild_carry c
   WHERE c.company_id=co AND c.fiscal_year=root.fiscal_year AND c.run_id=batch_id AND c.packet=root.packet
     AND c.ledger->>'book'=root.book::text
     AND root.ledger_hash=encode(sha256(convert_to(c.ledger::text,'UTF8')),'hex');
 IF yr=root.fiscal_year THEN RETURN root.accounts; END IF;
 IF NOT EXISTS(SELECT FROM public.rebuild_runs r JOIN public.rebuild_years y ON y.run_id=r.id
    WHERE r.id=batch_id AND r.company_id=co AND r.fiscal_year=root.fiscal_year-1
      AND y.active_book=root.source_book AND y.generation>0) THEN RETURN '[]'; END IF;
 previous_book:=root.book::text;
 previous_accounts:=root.accounts;
 expected_year:=root.fiscal_year;
 -- No se deduce identidad a partir de un número de cuenta aislado. Debe
 -- existir el cierre autorizado para cada eslabón del mismo ejercicio base.
 FOR item IN
    SELECT n.fiscal_year,n.ledger,e.book,e.receipt FROM public.rebuild_next_openings n
    JOIN public.rebuild_next_events e ON e.company_id=n.company_id AND e.fiscal_year=n.previous_year
      AND e.request=n.decision AND e.step='approve' AND e.kind='close'
    WHERE n.company_id=co AND n.run_id=batch_id AND n.fiscal_year BETWEEN root.fiscal_year+1 AND yr
    ORDER BY n.fiscal_year
 LOOP
   expected_year:=expected_year+1;
   IF item.fiscal_year<>expected_year OR item.book::text IS DISTINCT FROM previous_book
      OR item.ledger->>'book' IS NULL OR item.ledger->>'book'=previous_book
      OR item.receipt->'nextBook' IS DISTINCT FROM item.ledger->'book'
      OR item.ledger->>'company' IS DISTINCT FROM co OR item.ledger->>'year' IS DISTINCT FROM expected_year::text
      OR item.ledger->'generation' IS DISTINCT FROM first_ledger->'generation'
      OR item.ledger->'movements' IS DISTINCT FROM '[]' OR item.ledger->'active' IS DISTINCT FROM 'true'
      OR item.ledger->'simulation' IS DISTINCT FROM 'true' THEN RETURN '[]'; END IF;
   -- Se conservan dueño, código, moneda, naturaleza, tipo, jerarquía y
   -- clasificación SAT. Cambian únicamente el ID y el saldo de apertura.
   SELECT jsonb_agg(jsonb_set(m,'{account}',a->'id') ORDER BY pos) INTO matched
   FROM jsonb_array_elements(root.accounts) WITH ORDINALITY v(m,pos)
   JOIN jsonb_array_elements(first_ledger->'accounts') original ON original->'id'=m->'account'
   JOIN jsonb_array_elements(item.ledger->'accounts') a ON a->'code'=original->'code'
     AND a->'currency'=original->'currency' AND a->>'company_id'=co
     AND a-ARRAY['id','initial_balance']=original-ARRAY['id','initial_balance']
   WHERE a->>'id' IS NOT NULL AND a->'id'<>original->'id'
     AND (m->>'bankId' IS NULL OR (m->'bankId'=m#>'{bankSource,bankId}' AND m->>'source' IS NOT NULL
        AND m#>'{bankSource,currency}'=a->'currency' AND a->>'code' ~ '^102([.-]|$)'))
   HAVING count(*)=jsonb_array_length(root.accounts) AND count(*)=jsonb_array_length(item.ledger->'accounts')
     AND count(*)=jsonb_array_length(first_ledger->'accounts') AND count(*)=count(DISTINCT a->'id')
     AND count(*)=count(DISTINCT a->'code') AND count(*)=count(DISTINCT m->'account')
     AND count(m->>'bankId')=count(DISTINCT m->>'bankId');
   IF matched IS NULL OR EXISTS(SELECT FROM jsonb_array_elements(matched) m
      JOIN jsonb_array_elements(previous_accounts) p ON p->'account'=m->'account')
      THEN RETURN '[]'; END IF;
   previous_accounts:=matched;
   previous_book:=item.ledger->>'book';
 END LOOP;
 IF expected_year<>yr OR previous_book IS DISTINCT FROM current_ledger->>'book' THEN RETURN '[]'; END IF;
 RETURN coalesce(matched,'[]');
EXCEPTION WHEN no_data_found OR too_many_rows OR data_exception THEN RETURN '[]';
END $$;
REVOKE ALL ON FUNCTION public.rebuild_next_accounts(text,int) FROM PUBLIC,anon,authenticated,service_role,authenticator;

DO $continuity$
DECLARE line record; fn regprocedure; ddl text;
BEGIN
 PERFORM set_config('search_path','public',true);
 FOR line IN SELECT * FROM (VALUES
 ('rebuild_fee_sources(text,int,uuid)',
   $o$SELECT i.accounts,y.enabled AND NOT public.rebuild_next_bank_changed(co,yr)$o$,
   $n$SELECT public.rebuild_next_accounts(co,yr) accounts,y.enabled AND NOT public.rebuild_next_bank_changed(co,yr)$n$),
 ('rebuild_fee_sources(text,int,uuid)',
   $o$JOIN public.rebuild_carry_items i ON i.company_id=co AND i.fiscal_year=yr AND i.run_id=o.batch AND i.book=bk
   JOIN public.rebuild_years y ON y.run_id=o.batch AND y.active_book=i.source_book AND y.generation>0
   JOIN public.rebuild_runs r ON r.id=y.run_id AND r.company_id=co AND r.fiscal_year=yr-1$o$,
   $n$JOIN public.rebuild_carry_items i ON i.company_id=co AND i.fiscal_year<=yr AND i.run_id=o.batch
   JOIN public.rebuild_years y ON y.run_id=o.batch AND y.active_book=i.source_book AND y.generation>0
   JOIN public.rebuild_runs r ON r.id=y.run_id AND r.company_id=co AND r.fiscal_year=i.fiscal_year-1$n$),
 ('rebuild_next_source_issue(text,int)',
   $o$ IF NOT FOUND THEN$o$,
   $n$ IF NOT FOUND THEN
   IF EXISTS(SELECT FROM public.rebuild_next_openings o WHERE o.company_id=co AND o.fiscal_year=yr)
      AND public.rebuild_next_accounts(co,yr)='[]' THEN
     RETURN 'Revisa la secuencia de cierres y las cuentas del arrastre original.';
   END IF;$n$),
 ('rebuild_next_bank_close(text,int,jsonb,jsonb)',
   $o$ WITH latest AS MATERIALIZED ($o$,
   $n$ IF EXISTS(SELECT FROM public.rebuild_next_origin(co,yr) o
     JOIN public.rebuild_carry_items i ON i.company_id=co AND i.run_id=o.batch
     CROSS JOIN LATERAL jsonb_array_elements(i.accounts) original
     WHERE original->>'bankId' IS NOT NULL AND NOT EXISTS(
       SELECT FROM jsonb_array_elements(public.rebuild_next_accounts(co,yr)) m
       JOIN jsonb_array_elements(live->'accounts') a ON m->'account'=a->'id'
       WHERE m->'bankId'=original->'bankId' AND m#>'{bankSource,currency}'=a->'currency'
         AND a->>'company_id'=co AND a->'is_affectable'='true' AND a->>'code' ~ '^102([.-]|$)'))
   THEN RETURN 'Falta la identidad de una cuenta bancaria del ejercicio. Revisa el arrastre y su catálogo.'; END IF;
 WITH latest AS MATERIALIZED ($n$),
 ('rebuild_next_bank_close(text,int,jsonb,jsonb)',
   $o$AND EXISTS(SELECT FROM mapped m WHERE m.bank_info->>'currency'='USD')
 ), balances AS MATERIALIZED ($o$,
   $n$AND EXISTS(SELECT FROM mapped m WHERE m.bank_info->>'currency'='USD')
     AND EXISTS(SELECT FROM public.rebuild_carry c WHERE c.company_id=co AND c.fiscal_year=$2 AND c.run_id=o.batch)
   UNION ALL
   SELECT m.bank_id,(v->>'nominal')::numeric FROM mapped m
   JOIN jsonb_array_elements(public.rebuild_next_fx_opening(co,yr,(live->>'book')::uuid)) v ON v->>'account'=m.account::text
   WHERE m.bank_info->>'currency'='USD' AND (v->>'rate')::numeric>0
     AND round((v->>'nominal')::numeric*(v->>'rate')::numeric,2)=(v->>'bookMxn')::numeric
 ), balances AS MATERIALIZED ($n$)
 ) q(signature,old_part,new_part) LOOP
   fn:=('public.'||line.signature)::regprocedure;
   ddl:=replace(pg_get_functiondef(fn),chr(13),'');
   IF cardinality(string_to_array(ddl,line.old_part))<>2 OR has_function_privilege('anon',fn,'EXECUTE')
     OR has_function_privilege('service_role',fn,'EXECUTE') OR has_function_privilege('authenticated',fn,'EXECUTE')
     THEN RAISE EXCEPTION 'Revisa la continuidad de %',fn; END IF;
   EXECUTE replace(ddl,line.old_part,line.new_part);
 END LOOP;
END $continuity$;
NOTIFY pgrst,'reload schema';
