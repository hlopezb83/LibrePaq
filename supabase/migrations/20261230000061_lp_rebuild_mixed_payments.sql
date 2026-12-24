-- Un expediente, una autorización, un solo asiento. Los importes del CFDI
-- y los renglones provienen del servidor. Sólo el TC del diario de apertura
-- se captura en el formulario con respaldo documental.
CREATE FUNCTION public.rebuild_mixed_payment_banks(co text,yr int,bk uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE r public.rebuild_runs; results jsonb;
BEGIN
 SELECT t.* INTO r FROM public.rebuild_runs t JOIN public.rebuild_years y ON y.run_id=t.id
   WHERE t.company_id=co AND t.fiscal_year=yr AND y.active_book=bk AND y.enabled;
 IF FOUND THEN
   SELECT jsonb_agg(b||jsonb_build_object('bankId',a.bank_id,'amount',(b->>'nominal')::numeric(16,2)::text,'opening',false)
      ORDER BY b->>'date',b->>'line') INTO results
   FROM public.rebuild_fee_outflows(r,bk,NULL) b JOIN public.rebuild_books k ON k.run_id=r.id AND k.kind='draft'
   JOIN public.rebuild_cash_lines l ON l.book_id=k.id AND l.id::text=b->>'line'
   JOIN public.rebuild_accounts a ON a.book_id=k.id AND a.id=l.account_id AND a.is_bank
   WHERE a.bank_id IS NOT NULL AND b->>'currency' IN ('MXN','USD') AND b->>'accountCurrency' IN ('MXN',b->>'currency');
 ELSE
   SELECT jsonb_agg(b||jsonb_build_object('amount',(-(b->>'amount')::numeric)::numeric(16,2)::text,'opening',true)
      ORDER BY b->>'date',b->>'line') INTO results
   FROM jsonb_array_elements(public.rebuild_next_bank_state(co,yr)->'lines') b
   WHERE b->>'currency' IN ('MXN','USD') AND (b->>'amount')::numeric<0;
 END IF;
 RETURN coalesce(results,'[]');
END $$;

-- No quedan remanentes abiertos. Un pago fraccionado sólo se registra
-- cuando la suma en pesos cubre exactamente los servicios seleccionados.
CREATE FUNCTION public.rebuild_mixed_payments_plan(cmd jsonb,basis jsonb,ledger jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE
 spec jsonb:=cmd->'special'; proof jsonb; first_item jsonb; first_bank jsonb; service jsonb; acc jsonb;
 b jsonb; c jsonb; rows jsonb:='[]'; services jsonb:='[]'; banks jsonb:='[]'; pending text;
 gross numeric:=0; settled numeric:=0; nominal numeric:=0; rate numeric; converted numeric;
 foreign_line boolean; account_currency text;
BEGIN
 IF cmd ?| ARRAY['n','line','expense','reverse'] OR jsonb_typeof(spec) IS DISTINCT FROM 'object'
   OR spec-ARRAY['banks','services']<>'{}' OR jsonb_typeof(spec->'banks') IS DISTINCT FROM 'array'
   OR jsonb_typeof(spec->'services') IS DISTINCT FROM 'array' THEN RAISE invalid_parameter_value; END IF;
 IF jsonb_array_length(spec->'banks') NOT BETWEEN 1 AND 20 OR jsonb_array_length(spec->'services') NOT BETWEEN 1 AND 20
   OR (SELECT count(DISTINCT x->'line') FROM jsonb_array_elements(spec->'banks') x)<>jsonb_array_length(spec->'banks')
   OR (SELECT count(DISTINCT x->'n') FROM jsonb_array_elements(spec->'services') x)<>jsonb_array_length(spec->'services')
   THEN RAISE invalid_parameter_value; END IF;
 SELECT jsonb_agg(d)->0 INTO proof FROM jsonb_array_elements(basis->'documents') d WHERE d->'id'=cmd->'document'
    HAVING count(*)=1;
 IF proof IS NULL THEN RAISE invalid_parameter_value; END IF;

 FOR c IN SELECT value FROM jsonb_array_elements(spec->'services') ORDER BY value->'n'
 LOOP
   IF jsonb_typeof(c) IS DISTINCT FROM 'object' OR c-ARRAY['n','expense']<>'{}' THEN RAISE invalid_parameter_value; END IF;
   SELECT jsonb_agg(i)->0 INTO service FROM jsonb_array_elements(basis->'services') i
     WHERE i->'invoice'=cmd->'invoice' AND i->'n'=c->'n' HAVING count(*)=1;
   SELECT jsonb_agg(a)->0 INTO acc FROM jsonb_array_elements(basis->'accounts') a
     WHERE a->'id'=c->'expense' HAVING count(*)=1;
   first_item:=coalesce(first_item,service);
   IF service IS NULL OR acc IS NULL OR service->'other' IS DISTINCT FROM 'true'
      OR service-ARRAY['description','base','vat','vatRate','n'] IS DISTINCT FROM
         first_item-ARRAY['description','base','vat','vatRate','n']
      OR service->>'vatRate' IS NULL OR service->>'vatRate' NOT IN ('0','8','16')
      OR (service->>'base')::numeric<=0
      OR (service->>'vat')::numeric IS DISTINCT FROM round((service->>'base')::numeric*(service->>'vatRate')::numeric/100,2)
      THEN RAISE EXCEPTION 'Revisa los conceptos y auxiliares de un mismo CFDI.' USING ERRCODE='22023'; END IF;
   gross:=gross+(service->>'base')::numeric+(service->>'vat')::numeric;
   services:=services||jsonb_build_array(jsonb_build_object('item',service,'account',acc));
   rows:=rows||jsonb_build_array(jsonb_build_object('account',acc->'id','debit',service->'base'));
   IF (service->>'vat')::numeric>0 THEN
     SELECT min(a->>'id') INTO pending FROM jsonb_array_elements(ledger->'accounts') a
       WHERE a->'company_id'=ledger->'company' AND a->'is_affectable'='true' AND a->>'nature'='DEUDORA'
       AND a->>'type'='ACTIVO' AND a->>'currency'='MXN' AND a->>'sat_group_code'='119.01'
       AND a->>'code'=CASE service->>'vatRate' WHEN '8' THEN '119-01-008' WHEN '16' THEN '119-01-001' END
       HAVING count(*)=1;
     IF pending IS NULL THEN RAISE EXCEPTION 'Falta el auxiliar de IVA de esta tasa.' USING ERRCODE='22023'; END IF;
     rows:=rows||jsonb_build_array(jsonb_build_object('account',pending,'debit',service->'vat'));
   END IF;
 END LOOP;

 FOR c IN SELECT value FROM jsonb_array_elements(spec->'banks') ORDER BY value->>'line'
 LOOP
   IF jsonb_typeof(c) IS DISTINCT FROM 'object' OR c-ARRAY['line','rate']<>'{}'
     OR jsonb_typeof(c->'rate') IS DISTINCT FROM 'string' OR c->>'rate' !~ '^[0-9]{1,6}([.][0-9]{1,8})?$'
     THEN RAISE invalid_parameter_value; END IF;
   SELECT jsonb_agg(t)->0 INTO b FROM jsonb_array_elements(basis->'paymentBanks') t
     WHERE t->'line'=c->'line' HAVING count(*)=1;
   rate:=(c->>'rate')::numeric;
   converted:=round((b->>'amount')::numeric*rate,2);
   first_bank:=coalesce(first_bank,b);
   IF b IS NULL OR b->'bankId' IS DISTINCT FROM first_item->'bankId'
     OR b->'account' IS DISTINCT FROM first_bank->'account' OR b->'opening' IS DISTINCT FROM first_bank->'opening'
     OR b->'accountCurrency' IS DISTINCT FROM first_bank->'accountCurrency' OR b->'currency' IS DISTINCT FROM first_bank->'currency'
     OR left(b->>'date',7) IS DISTINCT FROM left(first_item->>'day',7)
     OR replace(left(b->>'date',7),'-','') IS DISTINCT FROM proof->>'month' OR proof->>'digest'=b->>'support'
     OR rate<=0 OR rate>999999 OR converted<=0 OR (rate=1)<>(b->>'currency'='MXN') OR b->>'currency' NOT IN ('MXN','USD')
     OR (b->'opening'='false' AND ((b->>'rate')::numeric IS DISTINCT FROM rate OR (b->>'mxn')::numeric IS DISTINCT FROM converted))
     OR NOT EXISTS(SELECT FROM jsonb_array_elements(basis->'issuers') i WHERE i->'packet'=first_item->'issuerPacket'
       AND i->'bankId'=b->'bankId' AND i->'rfc'=first_item->'issuer' AND b->>'date' BETWEEN i->>'from' AND i->>'to'
       AND first_item->>'day' BETWEEN i->>'from' AND i->>'to')
     THEN RAISE EXCEPTION 'Revisa cuenta, fecha, tipo de cambio documentado y autorización del emisor.' USING ERRCODE='22023'; END IF;
   nominal:=nominal+(b->>'amount')::numeric; settled:=settled+converted;
   banks:=banks||jsonb_build_array(jsonb_build_object('bank',b,'rate',c->'rate','mxn',converted::numeric(16,2)::text));
 END LOOP;
 account_currency:=coalesce(first_bank->>'accountCurrency',first_bank->>'currency');
 foreign_line:=account_currency='USD';
 IF gross IS DISTINCT FROM settled OR gross<=0 OR gross>=1e13 OR nominal>=1e13
   OR (jsonb_array_length(services)=1 AND jsonb_array_length(banks)=1 AND first_bank->>'currency'='MXN')
   OR (foreign_line AND (round(nominal*rate,2)<>settled OR EXISTS(
        SELECT FROM jsonb_array_elements(banks) t WHERE (t->>'rate')::numeric<>rate)))
   OR EXISTS(SELECT FROM jsonb_array_elements(rows) q WHERE q->'account'=first_bank->'account')
   THEN RAISE EXCEPTION 'La suma de los cargos debe liquidar los servicios al centavo y conservar el tipo del auxiliar.'
       USING ERRCODE='22023'; END IF;
 SELECT jsonb_agg(t ORDER BY t#>>'{bank,date}' DESC,t#>>'{bank,line}') INTO banks FROM jsonb_array_elements(banks) t;
 first_bank:=banks#>'{0,bank}';
 SELECT jsonb_build_array(jsonb_build_object('account',first_bank->'account','credit',settled::numeric(16,2)::text,
    'debit','0','currency',account_currency,'rate',CASE WHEN foreign_line THEN rate::text ELSE '1' END,
    'nominal',CASE WHEN foreign_line THEN nominal ELSE settled END::numeric(16,2)::text))
   ||jsonb_agg(jsonb_build_object('account',q.id,'credit','0','debit',q.pesos,'currency','MXN','rate','1','nominal',q.pesos)
      ORDER BY q.id) INTO rows
 FROM (SELECT p->'account' id,sum((p->>'debit')::numeric)::numeric(16,2)::text pesos
       FROM jsonb_array_elements(rows) p GROUP BY 1) q;
 RETURN jsonb_build_object('item',first_item,'account',services#>'{0,account}','bank',first_bank,'document',proof,
   'date',first_bank->'date','period',substring(first_bank->>'date',6,2)::int,'lines',rows,
   'special',jsonb_build_object('services',services,'banks',banks));
END $$;

CREATE OR REPLACE FUNCTION public.rebuild_mixed_keys(data jsonb) RETURNS TABLE(kind text,k text)
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT 'proof',data#>>'{document,digest}'
 UNION ALL SELECT 'line',x#>>'{bank,line}' FROM jsonb_array_elements(coalesce(data#>'{special,banks}',jsonb_build_array(data))) x
 UNION ALL SELECT 'item',(x#>>'{item,uuid}')||':'||(x#>>'{item,n}')
    FROM jsonb_array_elements(coalesce(data#>'{special,services}',jsonb_build_array(data))) x
$$;

CREATE FUNCTION public.rebuild_mixed_evidence(bank jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT (bank-'opening')||jsonb_build_object('amount','-'||(bank->>'amount'))
$$;

-- El IVA se calcula por concepto, incluyendo tasas distintas en el mismo pago.
CREATE FUNCTION public.rebuild_mixed_vat_items(plan jsonb,pack uuid) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT jsonb_agg(jsonb_build_object('n',x#>'{item,n}','fee',jsonb_build_object(
   'packet',pack,'amountMxn',x#>'{item,base}','vatMxn',x#>'{item,vat}')||
    CASE WHEN x#>>'{item,vatRate}'='8' THEN '{"vatRate":"8"}' ELSE '{}' END::jsonb) ORDER BY n)
 FROM jsonb_array_elements(coalesce(plan#>'{special,services}',jsonb_build_array(plan))) WITH ORDINALITY t(x,n)
$$;

-- Los diarios conservan el primer identificador para el historial y la
-- lista íntegra de servicios y cargos para la auditoría y la reversión.
CREATE FUNCTION public.rebuild_mixed_payment_summary(plan jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT jsonb_build_object('special',plan->'special',
   'base',sum((s#>>'{item,base}')::numeric)::numeric(16,2)::text,
   'vat',sum((s#>>'{item,vat}')::numeric)::numeric(16,2)::text)
 FROM jsonb_array_elements(plan#>'{special,services}') s
$$;
DO $patch$
DECLARE line record; fn regprocedure; ddl text;
BEGIN
 PERFORM set_config('search_path','public',true);
 FOR line IN SELECT * FROM (VALUES
  ('exercise_mixed_services(text,int,text,jsonb)',
   $o$'invoice','n','expense','line','document','reverse'$o$,
   $n$'invoice','n','expense','line','document','reverse','special'$n$),
  ('exercise_mixed_services(text,int,text,jsonb)',
   $o$'issuers',state->'issuers'$o$,
   $n$'paymentBanks',public.rebuild_mixed_payment_banks(p_company,p_year,bk),'issuers',state->'issuers'$n$),
  ('rebuild_mixed_plan(jsonb,jsonb,jsonb)',
   $o$ IF cmd ? 'reverse' THEN$o$,
   $n$ IF cmd ? 'special' THEN RETURN public.rebuild_mixed_payments_plan(cmd,basis,ledger); END IF;
 IF cmd ? 'reverse' THEN$n$),
  ('rebuild_mixed_valid(text,int,uuid,uuid,jsonb)',
   $o$ IF r.id IS NULL THEN$o$,
   $n$ IF plan ? 'special' THEN
   IF r.id IS NULL THEN
     IF EXISTS(SELECT FROM jsonb_array_elements(plan#>'{special,banks}') q
       WHERE NOT EXISTS(SELECT FROM public.rebuild_next_bank_evidence(co,yr) v
         WHERE v=public.rebuild_mixed_evidence(q->'bank'))) THEN RETURN false; END IF;
   ELSE
     IF EXISTS(SELECT FROM jsonb_array_elements(plan#>'{special,banks}') q
       WHERE NOT EXISTS(SELECT FROM public.rebuild_foreign_eligible(r,bk,NULL,
          jsonb_build_object('includesFee',true,'lastDate',make_date(yr,1,1)),q#>>'{bank,line}') v
         WHERE v=(q->'bank')-ARRAY['opening','bankId','amount'])) THEN RETURN false; END IF;
   END IF;
 END IF;
 IF r.id IS NULL THEN$n$),
  ('rebuild_mixed_post(rebuild_mixed_events,rebuild_mixed_events,jsonb)',
   $o$ SELECT jsonb_agg(jsonb_build_object('account_id',l->'account'$o$,
   $n$ IF plan ? 'special' THEN
   details:=jsonb_set(details,'{mixedService}',(details->'mixedService')||public.rebuild_mixed_payment_summary(plan));
   IF batch IS NOT NULL AND NOT plan ? 'reverse' THEN
     details:=jsonb_set(details,'{settlement}',(details->'settlement')||jsonb_build_object(
       'bankCurrency',plan#>'{bank,currency}','bankRate',plan#>'{special,banks,0,rate}',
       'paidMxn',plan#>'{special,banks,0,mxn}'));
   END IF;
 END IF;
 SELECT jsonb_agg(jsonb_build_object('account_id',l->'account'$n$),
  ('rebuild_mixed_post(rebuild_mixed_events,rebuild_mixed_events,jsonb)',
   $o$    ORDER BY i) INTO line_items$o$,
   $n$    ||CASE WHEN l->>'currency'='USD' THEN jsonb_build_object('moneda','USD','tipo_cambio',l->'rate',
        'cargo_me',CASE WHEN (l->>'debit')::numeric>0 THEN l->>'nominal' ELSE '0' END,
        'abono_me',CASE WHEN (l->>'credit')::numeric>0 THEN l->>'nominal' ELSE '0' END)
      ELSE '{}'::jsonb END ORDER BY i) INTO line_items$n$),
  ('rebuild_next_bank_state(text,int)',
   $o$WHERE d.item IS NULL OR d.item<>e.bank$o$,
   $n$WHERE d.item IS NULL OR d.item<>e.bank
       OR EXISTS(SELECT FROM jsonb_array_elements(e.detail#>'{mixedService,special,banks}') x
          WHERE NOT EXISTS(SELECT FROM evidence v WHERE v.item=public.rebuild_mixed_evidence(x->'bank'))
            OR x#>'{bank,account}' IS DISTINCT FROM e.bank->'account'
            OR x#>'{bank,currency}' IS DISTINCT FROM e.bank->'currency'
            OR (x->>'mxn')::numeric IS DISTINCT FROM round((x#>>'{bank,amount}')::numeric*(x->>'rate')::numeric,2))
       OR (e.detail#>'{mixedService,special}' IS NOT NULL AND
         (e.items#>>'{0,abono}')::numeric IS DISTINCT FROM
           (SELECT sum((x->>'mxn')::numeric) FROM jsonb_array_elements(e.detail#>'{mixedService,special,banks}') x))$n$),
  ('rebuild_next_bank_state(text,int)',
   $o$IS DISTINCT FROM ((e.bank->>'amount')::numeric+coalesce((tax.item->>'amount')::numeric,0))$o$,
   $n$IS DISTINCT FROM coalesce((SELECT -sum((x#>>'{bank,amount}')::numeric)
            FROM jsonb_array_elements(e.detail#>'{mixedService,special,banks}') x),
            (e.bank->>'amount')::numeric+coalesce((tax.item->>'amount')::numeric,0))$n$),
  ('rebuild_receipt_recoverable(rebuild_runs,uuid,uuid)',
   $o$CROSS JOIN LATERAL (VALUES (e.detail->'settlement'),(e.detail#>'{settlement,vatBank}')) v(src)$o$,
   $n$CROSS JOIN LATERAL (SELECT e.detail->'settlement' WHERE e.detail#>'{mixedService,special}' IS NULL
       UNION ALL SELECT e.detail#>'{settlement,vatBank}'
       UNION ALL SELECT x->'bank' FROM jsonb_array_elements(e.detail#>'{mixedService,special,banks}') x
          WHERE e.detail ? 'settlement') v(src)$n$),
  ('rebuild_receipt_recoverable(rebuild_runs,uuid,uuid)',
   $o$o.statement_id::text=e.detail#>>'{settlement,statement}' AND l.evidence=e.detail#>>'{settlement,support}'$o$,
   $n$o.statement_id::text=v.src->>'statement' AND l.evidence=v.src->>'support'$n$),
  ('rebuild_vat_options(text,jsonb)',
   $o$m.packet,m.detail,l#>'{detail,invoice}' doc,m.fiscal_year$o$,
   $n$m.packet,m.detail,l#>'{detail,invoice}' doc,m.fiscal_year,m.book$n$),
  ('rebuild_vat_options(text,jsonb)',
   $o$'valid',public.rebuild_issuer_supports(co,m.fiscal_year) @> jsonb_build_array(m.detail->'document')$o$,
   $n$'valid',CASE WHEN m.detail ? 'special' THEN public.rebuild_mixed_valid(co,m.fiscal_year,m.book,m.packet,m.detail)
        ELSE public.rebuild_issuer_supports(co,m.fiscal_year) @> jsonb_build_array(m.detail->'document') END$n$),
  ('rebuild_vat_options(text,jsonb)',
   $o$'items',jsonb_build_array(jsonb_build_object(
       'n',m.detail#>'{item,n}','fee',jsonb_build_object('packet',m.packet,'amountMxn',m.detail#>'{item,base}',
       'vatMxn',m.detail#>'{item,vat}')||CASE WHEN m.detail#>>'{item,vatRate}'='8'
          THEN '{"vatRate":"8"}' ELSE '{}' END::jsonb))$o$,
   $n$'items',public.rebuild_mixed_vat_items(m.detail,m.packet)$n$)
 ) q(signature,old_part,new_part) LOOP
   fn:=('public.'||line.signature)::regprocedure;
   ddl:=replace(pg_get_functiondef(fn),chr(13),'');
   IF cardinality(string_to_array(ddl,line.old_part))<>2 OR has_function_privilege('anon',fn,'EXECUTE')
      OR has_function_privilege('service_role',fn,'EXECUTE') OR has_function_privilege('authenticated',fn,'EXECUTE')<>(line.signature LIKE 'exercise_%')
     THEN RAISE EXCEPTION 'Revisa el contrato de % en %',fn,line.old_part; END IF;
   EXECUTE replace(ddl,line.old_part,line.new_part);
 END LOOP;
END $patch$;
REVOKE ALL ON FUNCTION public.rebuild_mixed_payment_banks(text,int,uuid),public.rebuild_mixed_keys(jsonb),
 public.rebuild_mixed_payments_plan(jsonb,jsonb,jsonb),public.rebuild_mixed_evidence(jsonb),
 public.rebuild_mixed_vat_items(jsonb,uuid),public.rebuild_mixed_payment_summary(jsonb)
 FROM PUBLIC,anon,authenticated,authenticator,service_role;
NOTIFY pgrst,'reload schema';
