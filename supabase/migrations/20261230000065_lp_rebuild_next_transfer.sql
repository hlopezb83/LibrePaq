-- Traspasos de apertura. Las dos líneas se leen del mismo catálogo bancario
-- del ejercicio. El comando sólo puede elegir sus identidades y el TC.
CREATE FUNCTION public.rebuild_transfer_plan(yr int,src jsonb,dst jsonb,fx text)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE
 outgoing numeric; received numeric; from_rate text; mxn numeric; principal text; paid text;
BEGIN
 IF src IS NULL OR dst IS NULL OR fx IS NULL OR fx !~ '^(0|[1-9][0-9]{0,5})([.][0-9]{1,8})?$'
   OR EXISTS(SELECT FROM unnest(ARRAY['line','account','previous','bankId','statement','support']) k
      WHERE nullif(src->>k,'') IS NULL OR nullif(dst->>k,'') IS NULL OR src->k=dst->k)
   OR NOT coalesce(src->>'currency' IN ('MXN','USD') AND dst->>'currency' IN ('MXN','USD')
      AND (src->'currency'=dst->'currency' OR src->>'currency'='MXN')
      AND extract(year FROM (src->>'date')::date)=yr AND src->>'date'<=dst->>'date'
      AND left(src->>'date',7)=left(dst->>'date',7)
      AND src->>'amount' ~ '^-[0-9]{1,12}[.][0-9]{2}$' AND dst->>'amount' ~ '^[0-9]{1,12}[.][0-9]{2}$',false)
   THEN RAISE EXCEPTION 'Elige un egreso y un ingreso posterior o simultáneo en cuentas propias distintas del mismo mes.'
     USING ERRCODE='22023'; END IF;
 outgoing:=-(src->>'amount')::numeric; received:=(dst->>'amount')::numeric;
 from_rate:=CASE WHEN src->>'currency'='USD' THEN fx ELSE '1' END;
 mxn:=round(outgoing*from_rate::numeric,2);
 IF fx::numeric<=0 OR (dst->>'currency'='MXN')<>(fx::numeric=1)
   OR outgoing<=0 OR received<=0 OR mxn<=0 OR mxn>=1e13 OR mxn<>round(received*fx::numeric,2)
   OR (src->'currency'=dst->'currency' AND outgoing<>received)
   THEN RAISE EXCEPTION 'Verifica los importes exactos y el tipo de cambio del traspaso. Registra por separado cada comisión.'
     USING ERRCODE='22023'; END IF;
 principal:=outgoing::numeric(16,2)::text; paid:=mxn::numeric(16,2)::text;
 RETURN jsonb_build_object('date',src->'date','period',substring(src->>'date',6,2)::int,
   'payment',jsonb_build_object('kind','transfer','bank',src,'targetBank',dst,'items','[]'::jsonb,
     'incoming',false,'currency',src->'currency','amount',principal,'rate',from_rate,'paidMxn',paid,'fx','0.00'),
   'lines',jsonb_build_array(
      jsonb_build_object('account',src->'account','currency',src->'currency','nominal',principal,'rate',from_rate,
        'credit',paid,'debit','0.00'),
      jsonb_build_object('account',dst->'account','currency',dst->'currency','nominal',dst->'amount','rate',fx,
        'credit','0.00','debit',paid)));
END $$;

-- El cierre revisa en ambos sentidos la cuenta, el renglón original, el
-- asiento en pesos y, cuando corresponda, la moneda y el tipo de cambio.
CREATE FUNCTION public.rebuild_transfer_valid(co text,yr int,pack uuid,d jsonb,m jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE line jsonb; expected jsonb; entry text:='next:'||pack;
BEGIN
 IF d IS DISTINCT FROM public.rebuild_transfer_plan(yr,d#>'{payment,bank}',d#>'{payment,targetBank}',d#>>'{lines,1,rate}')
   OR jsonb_array_length(m) IS DISTINCT FROM 2 THEN RETURN false; END IF;
 FOR i IN 0..1 LOOP
   line:=d->'lines'->i;
   expected:=jsonb_build_object('account_id',line->'account','poliza_id',entry,'source',entry||':'||(i+1),
     'cargo',line->'debit','abono',line->'credit','polizas',jsonb_build_object('company_id',co,'ejercicio',yr,
       'periodo',d->'period','origin','TRASPASO_PROPIO'));
   IF line->>'currency'='USD' THEN
     expected:=expected||jsonb_build_object('moneda','USD','tipo_cambio',line->'rate',
       'cargo_me',CASE WHEN i=1 THEN line->>'nominal' ELSE '0' END,
       'abono_me',CASE WHEN i=0 THEN line->>'nominal' ELSE '0' END);
   END IF;
   IF m->i IS DISTINCT FROM expected THEN RETURN false; END IF;
 END LOOP;
 RETURN true;
EXCEPTION WHEN data_exception THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION public.rebuild_transfer_plan(int,jsonb,jsonb,text),
 public.rebuild_transfer_valid(text,int,uuid,jsonb,jsonb) FROM PUBLIC,anon,authenticated,authenticator,service_role;

DO $transfer$
DECLARE line record; fn regprocedure; ddl text;
BEGIN
 PERFORM set_config('search_path','public',true);
 FOR line IN SELECT * FROM (VALUES
  ('rebuild_next_payment(text,int,jsonb,jsonb,jsonb,jsonb)',
    $o$IF choice ? 'standalone' AND choice ? 'vatLine' THEN$o$,
    $n$IF choice ? 'transfer' THEN
    IF public.erp27_access(co)->>'bank' IS DISTINCT FROM 'true' THEN RAISE insufficient_privilege; END IF;
    IF choice-ARRAY['line','statement','version','transfer']<>'{}'
      OR jsonb_typeof(choice->'transfer') IS DISTINCT FROM 'object'
      OR (choice->'transfer')-ARRAY['line','statement','version','rate']<>'{}'
      OR jsonb_typeof(choice#>'{transfer,rate}') IS DISTINCT FROM 'string'
      OR (SELECT count(*) FROM jsonb_array_elements(available) b WHERE b->'line'=bank->'line')<>1
      THEN RAISE invalid_parameter_value; END IF;
    plan:=public.rebuild_transfer_plan(yr,bank,(SELECT jsonb_agg(b)->0 FROM jsonb_array_elements(available) b
       WHERE b->'line'=choice#>'{transfer,line}' HAVING count(*)=1
        AND bool_and(b->'statement' IS NOT DISTINCT FROM choice#>'{transfer,statement}'
          AND b->'version' IS NOT DISTINCT FROM choice#>'{transfer,version}')),choice#>>'{transfer,rate}');
    IF EXISTS(SELECT FROM jsonb_array_elements(plan->'lines') t
       WHERE NOT EXISTS(SELECT FROM jsonb_array_elements(catalog) a WHERE a->'id'=t->'account'
         AND a->'selectable'='false' AND a->'currency'=t->'currency' AND a->>'code' ~ '^102([.-]|$)'))
      THEN RAISE invalid_parameter_value; END IF;
  ELSIF choice ? 'standalone' AND choice ? 'vatLine' THEN$n$),
  ('rebuild_next_portfolio_state(text,int)',
    $o$coalesce(e.detail#>>'{payment,kind}'='standalone',false)$o$,
    $n$coalesce(e.detail#>>'{payment,kind}' IN ('standalone','transfer'),false)$n$),
  ('rebuild_mixed_holding(text,uuid,uuid,uuid,jsonb)',
    $o$(entry#>>'{payment,vatBank,line}')) l(id)$o$,
    $n$(entry#>>'{payment,vatBank,line}'),(entry#>>'{payment,targetBank,line}')) l(id)$n$),
  ('rebuild_next_bank_state(text,int)',
    $o$WHERE d.item IS NULL OR d.item<>e.bank$o$,
    $n$LEFT JOIN evidence incoming ON incoming.item->'line'=e.detail#>'{payment,targetBank,line}'
     WHERE CASE WHEN e.detail#>>'{payment,kind}'='transfer' THEN
       d.item IS DISTINCT FROM e.bank OR incoming.item IS DISTINCT FROM e.detail#>'{payment,targetBank}'
       OR e.kind<>'entry' OR e.book::text IS DISTINCT FROM (SELECT ledger->>'book' FROM public.rebuild_next_origin(co,yr))
       OR jsonb_array_length(e.items) IS DISTINCT FROM 2
       OR NOT public.rebuild_transfer_valid(co,yr,e.packet,e.detail,e.movements)
       OR EXISTS(SELECT FROM (VALUES(e.bank->>'line'),(incoming.item->>'line')) v(id)
         WHERE NOT EXISTS(SELECT FROM public.rebuild_mixed_holds h WHERE h.scope='bank:'||co AND h.book=e.book
             AND h.packet=e.packet AND h.kind='line' AND h.k=v.id))
     ELSE d.item IS NULL OR d.item<>e.bank OR e.detail#>'{payment,targetBank}' IS NOT NULL$n$),
  ('exercise_next(text,int,text,jsonb)',
    $o$'bankLines',banks->'lines'$o$,
    $n$'bankLines',CASE WHEN see_bank THEN banks->'lines' ELSE '[]'::jsonb END$n$),
  ('exercise_next(text,int,text,jsonb)',
    $o$WHEN detail#>>'{payment,kind}'='standalone' THEN 'COMISION_BANCARIA'$o$,
    $n$WHEN detail#>>'{payment,kind}'='transfer' THEN 'TRASPASO_PROPIO'
             WHEN detail#>>'{payment,kind}'='standalone' THEN 'COMISION_BANCARIA'$n$),
  ('exercise_next(text,int,text,jsonb)',
    $o$      IF detail#>'{payment,splitDates}' IS NOT NULL THEN$o$,
    $n$      IF detail#>>'{payment,kind}'='transfer' THEN
        IF public.erp27_access(p_company)->>'review' IS DISTINCT FROM 'true' THEN RAISE insufficient_privilege; END IF;
        IF NOT public.rebuild_transfer_valid(p_company,p_year,pack,detail,moves) THEN RAISE invalid_parameter_value; END IF;
      END IF;
      IF detail#>'{payment,splitDates}' IS NOT NULL THEN$n$),
  ('rebuild_fee_used(text,uuid,boolean)',
    $o$e.detail#>>'{payment,fee,document}'=proof::text OR (NOT fee_only AND e.evidence=proof)$o$,
    $n$e.detail#>>'{payment,fee,document}'=proof::text OR
       ((NOT fee_only OR e.detail#>>'{payment,kind}'='transfer') AND e.evidence=proof)$n$),
  ('rebuild_next_fee_guard()',
    $o$  IF NEW.evidence=proof OR$o$,
    $n$  IF NEW.detail#>>'{payment,kind}'='transfer' AND (
     public.rebuild_fee_used(NEW.company_id,NEW.evidence,false)
     OR EXISTS(SELECT FROM public.rebuild_next_events v WHERE v.company_id=NEW.company_id AND v.step='approve'
       AND v.support=NEW.support AND NOT public.rebuild_mixed_released(v.book,v.packet) AND v.detail#>'{mixedService,reverse}' IS NULL)
     OR EXISTS(SELECT FROM public.erp27_bank_evidence b WHERE b.company_id=NEW.company_id AND b.payload->>'support'=NEW.support)
     OR EXISTS(SELECT FROM public.rebuild_issuer_events i WHERE i.company_id=NEW.company_id
       AND i.step='approve' AND i.detail#>>'{support,digest}'=NEW.support))
    OR EXISTS(SELECT FROM public.rebuild_next_events v WHERE v.company_id=NEW.company_id AND v.step='approve'
       AND v.detail#>>'{payment,kind}'='transfer' AND v.support=NEW.support)
     THEN RAISE EXCEPTION 'Elige un soporte exclusivo del traspaso, distinto de ambos estados de cuenta.'
       USING ERRCODE='22023'; END IF;
  IF NEW.evidence=proof OR$n$)
 ) q(signature,old_part,new_part) LOOP
   fn:=('public.'||line.signature)::regprocedure;
   ddl:=replace(pg_get_functiondef(fn),chr(13),'');
   IF cardinality(string_to_array(ddl,line.old_part))<>2 OR has_function_privilege('anon',fn,'EXECUTE')
      OR has_function_privilege('service_role',fn,'EXECUTE') OR has_function_privilege('authenticated',fn,'EXECUTE')<>(line.signature LIKE 'exercise_%')
     THEN RAISE EXCEPTION 'Revisa el contrato de % en %',fn,line.old_part; END IF;
   IF line.signature='rebuild_next_bank_state(text,int)' THEN
     IF cardinality(string_to_array(ddl,'   ) AS changed'))<>2 THEN RAISE EXCEPTION 'Revisa el control de evidencia'; END IF;
     ddl:=replace(ddl,'   ) AS changed','     END
   ) AS changed');
   END IF;
   EXECUTE replace(ddl,line.old_part,line.new_part);
 END LOOP;
END $transfer$;
NOTIFY pgrst,'reload schema';
