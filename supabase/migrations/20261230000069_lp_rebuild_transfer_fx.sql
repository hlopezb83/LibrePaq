-- La paridad se expresa en pesos por un dólar para ambos sentidos. Sólo
-- el renglón en USD lleva TC. Las pólizas 65 conservan su forma original.
CREATE OR REPLACE FUNCTION public.rebuild_transfer_plan(yr int,src jsonb,dst jsonb,fx text)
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
      AND left(src->>'date',7)=left(dst->>'date',7)
      AND src->>'amount' ~ '^-[0-9]{1,12}[.][0-9]{2}$' AND dst->>'amount' ~ '^[0-9]{1,12}[.][0-9]{2}$',false)
   THEN RAISE EXCEPTION 'Elige un egreso y un ingreso posterior o simultáneo en cuentas propias distintas del mismo mes.'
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
     'incoming',false,'currency',src->'currency','amount',principal,'rate',from_rate,'paidMxn',paid,'fx','0.00'),
   'lines',jsonb_build_array(
      jsonb_build_object('account',src->'account','currency',src->'currency','nominal',principal,'rate',from_rate,
        'credit',paid,'debit','0.00'),
      jsonb_build_object('account',dst->'account','currency',dst->'currency','nominal',dst->'amount','rate',into_rate,
        'credit','0.00','debit',paid)));
END $$;

-- El cierre revisa en ambos sentidos la cuenta, el renglón original, el
-- asiento en pesos y, cuando corresponda, la moneda y el tipo de cambio.
CREATE OR REPLACE FUNCTION public.rebuild_transfer_valid(co text,yr int,pack uuid,d jsonb,m jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE line jsonb; expected jsonb; entry text:='next:'||pack;
BEGIN
 IF d IS DISTINCT FROM public.rebuild_transfer_plan(yr,d#>'{payment,bank}',d#>'{payment,targetBank}',
      CASE WHEN d#>>'{payment,bank,currency}'='USD' THEN d#>>'{lines,0,rate}' ELSE d#>>'{lines,1,rate}' END)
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
NOTIFY pgrst,'reload schema';
