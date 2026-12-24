-- La selección se hace por UUID en el catálogo de apertura vigente. Nunca
-- se crea una cuenta ni se toman bancos, caja, impuestos o cartera.
CREATE FUNCTION public.rebuild_transit_eligible(co text,a jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT coalesce(a->>'company_id'=co AND a->>'type'='ACTIVO' AND a->>'nature'='DEUDORA'
   AND a->>'currency'='MXN' AND a->'is_affectable'='true' AND (a->>'initial_balance')::numeric=0
   AND btrim(a->>'sat_group_code') ~ '^121([.-]|$)' AND btrim(a->>'code') ~ '^121([.-]|$)'
   AND translate(lower(btrim(a->>'name')),'áÁ','aa') ~ '^(fondos|traspasos|transferencias|dinero) en transito( |$)',false)
$$;

-- Ambos asientos se comprueban a partir de los dos estados originales.
CREATE FUNCTION public.rebuild_transfer_frame(yr int,src jsonb,dst jsonb,fx text,via jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE
 outgoing numeric; received numeric; from_rate text; into_rate text; mxn numeric; principal text; paid text;
BEGIN
 IF yr IS NULL OR src IS NULL OR dst IS NULL OR fx IS NULL OR fx !~ '^(0|[1-9][0-9]{0,5})([.][0-9]{1,8})?$'
   OR EXISTS(SELECT FROM unnest(ARRAY['line','account','previous','bankId','statement','support']) k
      WHERE nullif(src->>k,'') IS NULL OR nullif(dst->>k,'') IS NULL OR src->k=dst->k)
   OR NOT coalesce(src->>'currency' IN ('MXN','USD') AND dst->>'currency' IN ('MXN','USD')
      AND src->>'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND dst->>'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      AND (dst->>'date')::date>=(src->>'date')::date
      AND extract(year FROM (src->>'date')::date)=yr
      AND extract(year FROM (dst->>'date')::date)=yr
      AND (left(src->>'date',7)=left(dst->>'date',7))=(via IS NULL)
      AND (via IS NULL OR (via->>'account' IS NOT NULL AND via->'account' NOT IN (src->'account',dst->'account')) )
      AND src->>'amount' ~ '^-[0-9]{1,12}[.][0-9]{2}$' AND dst->>'amount' ~ '^[0-9]{1,12}[.][0-9]{2}$',false)
   THEN RAISE EXCEPTION 'Elige un egreso y un ingreso posterior o simultáneo en cuentas propias distintas del mismo año. Para meses distintos, indica el auxiliar de fondos en tránsito.'
     USING ERRCODE='22023'; END IF;
 outgoing:=-(src->>'amount')::numeric; received:=(dst->>'amount')::numeric;
 from_rate:=CASE WHEN src->>'currency'='USD' THEN fx ELSE '1' END;
 -- Para MXN→MXN se conserva el texto original de la paridad unitaria.
 into_rate:=CASE WHEN src->>'currency'='USD' AND dst->>'currency'='MXN' THEN '1' ELSE fx END;
 mxn:=round(outgoing*from_rate::numeric,2);
 IF fx::numeric<=0 OR (src->>'currency'='MXN' AND dst->>'currency'='MXN')<>(fx::numeric=1)
   OR outgoing<=0 OR received<=0 OR mxn<=0 OR mxn>=1e13 OR mxn<>round(received*into_rate::numeric,2)
   OR (src->'currency'=dst->'currency' AND outgoing<>received)
   THEN RAISE EXCEPTION 'Verifica los importes exactos y el tipo de cambio del traspaso. Registra por separado cada comisión.'
     USING ERRCODE='22023'; END IF;
 principal:=outgoing::numeric(16,2)::text; paid:=mxn::numeric(16,2)::text;
 RETURN jsonb_build_object('date',src->'date','period',substring(src->>'date',6,2)::int,
   'payment',jsonb_build_object('kind','transfer','bank',src,'targetBank',dst,'items','[]'::jsonb,
     'incoming',false,'currency',src->'currency','amount',principal,'rate',from_rate,'paidMxn',paid,'fx','0.00')
     ||CASE WHEN via IS NULL THEN '{}' ELSE jsonb_build_object('transit',via) END,
   'lines',jsonb_build_array(
      jsonb_build_object('account',src->'account','currency',src->'currency','nominal',principal,'rate',from_rate,
        'credit',paid,'debit','0.00'),
      jsonb_build_object('account',dst->'account','currency',dst->'currency','nominal',dst->'amount','rate',into_rate,
        'credit','0.00','debit',paid)));
END $$;

CREATE OR REPLACE FUNCTION public.rebuild_transfer_plan(yr int,src jsonb,dst jsonb,fx text)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT public.rebuild_transfer_frame(yr,src,dst,fx,NULL)
$$;

CREATE FUNCTION public.rebuild_transfer_route(yr int,src jsonb,dst jsonb,cmd jsonb,catalog jsonb,portfolio jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE via jsonb;
BEGIN
 IF cmd ?| ARRAY['transit','confirmTransit'] THEN
   IF cmd->'confirmTransit' IS DISTINCT FROM 'true' OR jsonb_typeof(cmd->'transit') IS DISTINCT FROM 'string'
      OR EXISTS(SELECT FROM jsonb_array_elements(portfolio) x WHERE x->'account'=cmd->'transit')
      THEN RAISE invalid_parameter_value; END IF;
   SELECT jsonb_agg(jsonb_build_object('account',a->'id','code',a->'code','name',a->'name'))->0
     INTO via FROM jsonb_array_elements(catalog) a WHERE a->'id'=cmd->'transit'
     HAVING count(*)=1 AND bool_and(a->'transitEligible'='true' AND a->'selectable'='true'
       AND a->>'currency'='MXN' AND (a->>'balance')::numeric=0);
   IF via IS NULL THEN RAISE EXCEPTION 'Selecciona el auxiliar disponible de fondos en tránsito del ejercicio.'
     USING ERRCODE='22023'; END IF;
 END IF;
 RETURN public.rebuild_transfer_frame(yr,src,dst,cmd->>'rate',via);
END $$;

-- Cada póliza lleva la fecha y el periodo del banco que la origina, y
-- comparte el identificador del paquete. Sólo el banco lleva el nominal USD.
CREATE FUNCTION public.rebuild_transfer_split(d jsonb,m jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE via jsonb:=d#>'{payment,transit,account}'; paid jsonb:=d#>'{payment,paidMxn}';
 first_id text:=m#>>'{0,poliza_id}'; bank_row jsonb; journal jsonb; stamp jsonb; journal_id text; result jsonb:='[]';
BEGIN
 IF d#>'{payment,transit}' IS NULL THEN RETURN m; END IF;
 IF jsonb_array_length(m) IS DISTINCT FROM 2 OR first_id IS NULL OR first_id IS DISTINCT FROM m#>>'{1,poliza_id}'
   OR m#>'{0,abono}' IS DISTINCT FROM paid OR m#>'{1,cargo}' IS DISTINCT FROM paid
   OR via IS NULL OR d#>>'{payment,kind}' IS DISTINCT FROM 'transfer' THEN RAISE invalid_parameter_value; END IF;
 FOR i IN 0..1 LOOP
   bank_row:=m->i;
   stamp:=CASE i WHEN 0 THEN d#>'{payment,bank,date}' ELSE d#>'{payment,targetBank,date}' END;
   journal_id:=CASE i WHEN 0 THEN first_id ELSE first_id||':recepcion' END;
   journal:=(bank_row->'polizas')||jsonb_build_object('fecha',stamp,'periodo',substring(stamp#>>'{}',6,2)::int);
   result:=result||jsonb_build_array(
     bank_row||jsonb_build_object('polizas',journal,'poliza_id',journal_id),
     jsonb_build_object('account_id',via,'poliza_id',journal_id,'source',first_id||':transito:'||(i+1),
       'cargo',bank_row->'abono','abono',bank_row->'cargo','polizas',journal));
 END LOOP;
 RETURN result;
END $$;

-- El cierre revisa en ambos sentidos la cuenta, el renglón original, el
-- asiento en pesos y, cuando corresponda, la moneda y el tipo de cambio.
CREATE OR REPLACE FUNCTION public.rebuild_transfer_valid(co text,yr int,pack uuid,d jsonb,m jsonb)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE line jsonb; via jsonb; journal jsonb:='[]'; expected jsonb; entry text:='next:'||pack;
BEGIN
 IF d#>'{payment,transit}' IS NOT NULL THEN
   SELECT jsonb_agg(jsonb_build_object('account',a->'id','code',a->'code','name',a->'name'))->0 INTO via
   FROM public.rebuild_next_origin(co,yr) o CROSS JOIN jsonb_array_elements(public.rebuild_next_catalog(o.ledger)) a
   WHERE a->'id'=d#>'{payment,transit,account}' AND a->'transitEligible'='true' AND a->'selectable'='true'
     AND o.ledger->>'company'=co AND o.ledger->>'year'=yr::text
   HAVING count(*)=1;
   IF via IS NULL OR via IS DISTINCT FROM d#>'{payment,transit}' THEN RETURN false; END IF;
 END IF;
 IF d IS DISTINCT FROM public.rebuild_transfer_frame(yr,d#>'{payment,bank}',d#>'{payment,targetBank}',
      CASE WHEN d#>>'{payment,bank,currency}'='USD' THEN d#>>'{lines,0,rate}' ELSE d#>>'{lines,1,rate}' END,via)
   THEN RETURN false; END IF;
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
   journal:=journal||jsonb_build_array(expected);
 END LOOP;
 RETURN m IS NOT DISTINCT FROM public.rebuild_transfer_split(d,journal);
EXCEPTION WHEN data_exception THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION public.rebuild_transit_eligible(text,jsonb),
 public.rebuild_transfer_frame(int,jsonb,jsonb,text,jsonb),public.rebuild_transfer_route(int,jsonb,jsonb,jsonb,jsonb,jsonb),
 public.rebuild_transfer_split(jsonb,jsonb),public.rebuild_transfer_plan(int,jsonb,jsonb,text),
 public.rebuild_transfer_valid(text,int,uuid,jsonb,jsonb) FROM PUBLIC,anon,authenticated,authenticator,service_role;

DO $patch$
DECLARE rec record; fn regprocedure; src text;
BEGIN
 PERFORM set_config('search_path','public',true);
 FOR rec IN SELECT * FROM (VALUES
  ('rebuild_next_catalog(jsonb)',
    $o$'selectable',b.code IS NULL AND a.acc->>'currency'$o$,
    $n$'transitEligible',b.code IS NULL AND public.rebuild_transit_eligible(data->>'company',a.acc),
    'selectable',b.code IS NULL AND a.acc->>'currency'$n$),
  ('rebuild_next_payment(text,int,jsonb,jsonb,jsonb,jsonb)',
    $o$(choice->'transfer')-ARRAY['line','statement','version','rate']$o$,
    $n$(choice->'transfer')-ARRAY['line','statement','version','rate','transit','confirmTransit']$n$),
  ('rebuild_next_payment(text,int,jsonb,jsonb,jsonb,jsonb)',
    $o$plan:=public.rebuild_transfer_plan(yr,bank,$o$,
    $n$plan:=public.rebuild_transfer_route(yr,bank,$n$),
  ('rebuild_next_payment(text,int,jsonb,jsonb,jsonb,jsonb)',
    $o$choice#>>'{transfer,rate}');$o$,
    $n$choice->'transfer',catalog,portfolio);$n$),
  ('exercise_next(text,int,text,jsonb)',
    $o$        IF NOT public.rebuild_transfer_valid(p_company,p_year,pack,detail,moves)$o$,
    $n$        moves:=public.rebuild_transfer_split(detail,moves);
        IF NOT public.rebuild_transfer_valid(p_company,p_year,pack,detail,moves)$n$)
 ) t(sig,prev,next) LOOP
   fn:=('public.'||rec.sig)::regprocedure;
   src:=replace(pg_get_functiondef(fn),chr(13),'');
   IF cardinality(string_to_array(src,rec.prev))<>2 OR has_function_privilege('anon',fn,'EXECUTE')
     OR has_function_privilege('service_role',fn,'EXECUTE') OR has_function_privilege('authenticated',fn,'EXECUTE')<>(rec.sig LIKE 'exercise_%')
     THEN RAISE EXCEPTION 'Revisa el contrato de tránsito en %',fn; END IF;
   EXECUTE replace(src,rec.prev,rec.next);
 END LOOP;
END $patch$;
NOTIFY pgrst,'reload schema';
