-- El egreso del banco puede ser exclusivamente una comisión, sin factura del
-- proveedor ni saldo de cartera. Separar esta opción explícita del desglose
-- de una transferencia, que siempre requiere un principal positivo.
CREATE FUNCTION public.rebuild_fee_breakdown(co text,dt date,cmd jsonb,currency text,rate numeric,gross numeric,accounts jsonb,standalone boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE
  yr integer:=extract(year FROM dt); proof uuid; fingerprint text; expense text; vat_account text;
  fee numeric; tax numeric; principal numeric; pesos numeric; tax_pesos numeric; principal_pesos numeric;
BEGIN
  IF jsonb_typeof(cmd) IS DISTINCT FROM 'object' OR cmd-ARRAY['amount','vat','document']<>'{}'
     OR jsonb_typeof(cmd->'document') IS DISTINCT FROM 'string'
     OR EXISTS(SELECT FROM unnest(ARRAY['amount','vat']) k WHERE jsonb_typeof(cmd->k) IS DISTINCT FROM 'string'
       OR cmd->>k !~ '^(0|[1-9][0-9]{0,12})([.][0-9]{1,2})?$')
     OR NOT coalesce(currency IN ('USD','MXN') AND rate>0 AND rate<=999999 AND round(rate,8)=rate
       AND (currency='USD' OR rate=1) AND gross>0 AND gross<1e13 AND round(gross,2)=gross,false)
     THEN RAISE invalid_parameter_value; END IF;
  proof:=(cmd->>'document')::uuid;
  SELECT d->>'digest' INTO fingerprint FROM jsonb_array_elements(public.rebuild_documents(co,yr)) d
    WHERE d->>'id'=proof::text AND d->>'kind'='support'
      AND (d->>'month')::int=yr*100+extract(month FROM dt)::int;
  IF fingerprint IS NULL OR public.rebuild_fee_used(co,proof,false)
    OR EXISTS(SELECT FROM public.erp27_bank_evidence e WHERE e.company_id=co AND e.payload->>'support'=fingerprint)
    THEN RAISE EXCEPTION 'Elige un desglose de comisión vigente, exclusivo y del mismo mes, distinto del estado.'
      USING ERRCODE='22023'; END IF;

  fee:=(cmd->>'amount')::numeric; tax:=(cmd->>'vat')::numeric; principal:=gross-fee-tax;
  pesos:=round(fee*rate,2); tax_pesos:=round(tax*rate,2); principal_pesos:=round(principal*rate,2);
  IF fee<=0 OR tax>fee OR pesos<=0
     OR (CASE WHEN standalone THEN principal<>0 ELSE principal<=0 OR principal_pesos<=0 END) OR (tax>0 AND tax_pesos<=0)
     OR pesos+tax_pesos+principal_pesos<>round(gross*rate,2) OR round(gross*rate,2)>=1e13
     THEN RAISE EXCEPTION 'El desglose de la comisión, el IVA y el pago debe coincidir al centavo en ambas monedas.'
       USING ERRCODE='22023'; END IF;

  SELECT min(a->>'id') INTO expense FROM jsonb_array_elements(accounts) a
    WHERE a->>'company_id'=co AND a->'is_affectable'='true' AND a->>'currency'='MXN'
      AND a->>'code'='601-01-005' AND a->>'sat_group_code'='701.10'
      AND a->>'nature'='DEUDORA' AND a->>'type'='GASTOS' HAVING count(*)=1;
  IF tax>0 THEN
    SELECT min(a->>'id') INTO vat_account FROM jsonb_array_elements(accounts) a
      WHERE a->>'company_id'=co AND a->'is_affectable'='true' AND a->>'currency'='MXN'
        AND a->>'code'='119-01-001' AND a->>'sat_group_code'='119.01'
        AND a->>'nature'='DEUDORA' AND a->>'type'='ACTIVO' HAVING count(*)=1;
  END IF;
  IF expense IS NULL OR (tax>0 AND (vat_account IS NULL OR vat_account=expense)) THEN
    RAISE EXCEPTION 'Revisa los auxiliares de comisiones bancarias e IVA pendiente en el libro actual.'
      USING ERRCODE='22023'; END IF;
  RETURN jsonb_build_object('amount',fee::text,'vat',tax::text,'document',proof,'digest',fingerprint,
    'currency',currency,'amountMxn',pesos::text,'vatMxn',tax_pesos::text,'principal',principal::text,
    'principalMxn',principal_pesos::text,'expense',expense::uuid,'vatAccount',vat_account::uuid,'status','pending');
END $$;

CREATE OR REPLACE FUNCTION public.rebuild_payment_fee(co text,dt date,cmd jsonb,currency text,rate numeric,gross numeric,accounts jsonb)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT public.rebuild_fee_breakdown(co,dt,cmd,currency,rate,gross,accounts,false)
$$;

-- En B/C el banco ya salió en la conciliación del movimiento. Solo se
-- abona la transitoria. En el diario de apertura se abona el banco real.
-- El auxiliar, el saldo y el importe de la línea nunca llegan del navegador.
CREATE FUNCTION public.rebuild_standalone_fee(co text,yr integer,choice jsonb,bank jsonb,accounts jsonb,opening boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $$
DECLARE
 dt date:=(bank->>'date')::date; curr text:=bank->>'currency'; fx numeric; gross numeric; mxn numeric;
 fee jsonb; counterpart jsonb; lines jsonb; data jsonb;
BEGIN
 IF public.erp27_access(co)->>'bank' IS DISTINCT FROM 'true' THEN RAISE insufficient_privilege; END IF;
 IF jsonb_typeof(choice) IS DISTINCT FROM 'object' OR choice->'standalone' IS DISTINCT FROM 'true'
   OR choice->'line' IS DISTINCT FROM bank->'line' OR extract(year FROM dt) IS DISTINCT FROM yr
   OR choice->'statement' IS DISTINCT FROM bank->'statement' OR choice->'version' IS DISTINCT FROM bank->'version'
   OR bank->>'account' IS NULL OR bank->>'line' IS NULL OR bank->>'support' IS NULL
   THEN RAISE invalid_parameter_value; END IF;
 IF opening THEN
   IF choice-ARRAY['standalone','line','statement','version','rate','fee']<>'{}'
     OR jsonb_typeof(choice->'rate') IS DISTINCT FROM 'string'
     OR choice->>'rate' !~ '^(0|[1-9][0-9]{0,5})([.][0-9]{1,8})?$'
     THEN RAISE invalid_parameter_value; END IF;
   fx:=(choice->>'rate')::numeric; gross:=-(bank->>'amount')::numeric;
   IF (curr='MXN')<>(fx=1) THEN RAISE invalid_parameter_value; END IF;
 ELSE
   IF choice-ARRAY['standalone','line','statement','version','clearing','fee']<>'{}'
      OR choice->'clearing' IS DISTINCT FROM bank->'clearing'
     THEN RAISE invalid_parameter_value; END IF;
   fx:=(bank->>'rate')::numeric; gross:=(bank->>'nominal')::numeric;
 END IF;
 fee:=public.rebuild_fee_breakdown(co,dt,choice->'fee',curr,fx,gross,accounts,true);
 mxn:=round(gross*fx,2);
 IF fee->>'digest'=bank->>'support' OR (NOT opening AND (bank->>'mxn')::numeric IS DISTINCT FROM mxn)
    OR public.rebuild_fee_prior(co,yr,extract(month FROM dt)::int)
    THEN RAISE EXCEPTION 'Comprueba la línea, el soporte y las comisiones ya contabilizadas en el periodo.'
      USING ERRCODE='22023'; END IF;
 counterpart:=jsonb_build_object('account',bank->'account','debit','0','credit',mxn::text);
 IF opening OR bank->>'accountCurrency'='USD' THEN
   counterpart:=counterpart||jsonb_build_object('nominal',gross::text,'rate',fx::text);
 END IF;
 IF opening THEN counterpart:=counterpart||jsonb_build_object('currency',curr); END IF;
 lines:=jsonb_build_array(counterpart);
 FOR data IN SELECT i FROM (VALUES
   (jsonb_build_object('account',fee->'expense','debit',fee->'amountMxn','credit','0')),
   (jsonb_build_object('account',fee->'vatAccount','debit',fee->'vatMxn','credit','0'))) entries(i)
   WHERE (i->>'debit')::numeric>0 LOOP
   IF opening THEN data:=data||jsonb_build_object('nominal',data->'debit','rate','1','currency','MXN'); END IF;
   lines:=lines||jsonb_build_array(data);
 END LOOP;
 IF EXISTS(SELECT FROM jsonb_array_elements(lines) t HAVING count(*)<>count(DISTINCT t->>'account')
   OR sum((t->>'debit')::numeric)<>sum((t->>'credit')::numeric)) THEN RAISE invalid_parameter_value; END IF;
 data:=jsonb_build_object('date',dt,'period',extract(month FROM dt)::int,'lines',lines);
 IF opening THEN
   RETURN data||jsonb_build_object('payment',jsonb_build_object('kind','standalone','fee',fee,'bank',bank,
     'incoming',false,'currency',curr,'amount',gross::text,'rate',fx::text,'paidMxn',mxn::text,'fx','0','items','[]'::jsonb));
 END IF;
 RETURN data||jsonb_build_object('currency',curr,'rate',fx::text,'settlement',jsonb_build_object(
   'kind','standalone','fee',fee,'line',bank->'line','statement',bank->'statement','version',bank->'version',
   'support',bank->'support','label',bank->'label','clearing',bank->'clearing','journal',bank->'journal',
   'paidMxn',mxn::text,'bankCurrency',curr,'bankRate',fx::text,'bankAmount',gross::text));
END $$;

CREATE FUNCTION public.rebuild_fee_outflows(r public.rebuild_runs,bk uuid,chosen text)
RETURNS SETOF jsonb LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $$
BEGIN
 IF public.erp27_access(r.company_id)->>'bank' IS DISTINCT FROM 'true' OR NOT EXISTS(
    SELECT FROM public.rebuild_books k JOIN public.rebuild_years y ON y.active_book=k.id AND y.run_id=r.id
    WHERE k.run_id=r.id AND k.id=bk AND k.kind IN ('draft','recovery') AND y.enabled AND y.generation>0)
   THEN RAISE insufficient_privilege; END IF;
 -- Reutiliza los controles sobre el origen, la versión del PDF, la partida
 -- conciliada, la transitoria, la moneda y el consumo de la línea.
 RETURN QUERY SELECT value FROM public.rebuild_foreign_candidates(r,bk,NULL::public.cfdi_documents,
   jsonb_build_object('includesFee',true,'lastDate',make_date(r.fiscal_year,1,1)),chosen) value;
END $$;

CREATE FUNCTION public.rebuild_annual_fee(r public.rebuild_runs,bk uuid,choice jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $$
DECLARE bank jsonb; accounts jsonb;
BEGIN
 IF jsonb_typeof(choice->'line') IS DISTINCT FROM 'string' THEN RAISE invalid_parameter_value; END IF;
 SELECT jsonb_agg(b)->0 INTO bank FROM public.rebuild_fee_outflows(r,bk,choice->>'line') b
   WHERE b->'clearing'=choice->'clearing' HAVING count(*)=1;
 IF bank IS NULL THEN RAISE EXCEPTION 'Verifica el cargo disponible y la cuenta de pagos por identificar.'
    USING ERRCODE='22023'; END IF;
 SELECT jsonb_agg(jsonb_build_object('id',a.id,'company_id',r.company_id,'code',a.code,
   'sat_group_code',a.sat_group,'nature',a.nature,'currency',a.currency,'type',s->'type','is_affectable',a.postable))
 INTO accounts FROM public.rebuild_accounts a JOIN jsonb_array_elements(r.source_catalog->'accounts') s
   ON s->>'id'=a.source_id WHERE a.book_id=bk AND NOT a.is_bank AND a.code IN ('601-01-005','119-01-001');
 RETURN public.rebuild_standalone_fee(r.company_id,r.fiscal_year,choice,bank,accounts,false);
END $$;
REVOKE ALL ON FUNCTION public.rebuild_fee_breakdown(text,date,jsonb,text,numeric,numeric,jsonb,boolean),
 public.rebuild_payment_fee(text,date,jsonb,text,numeric,numeric,jsonb),
 public.rebuild_standalone_fee(text,integer,jsonb,jsonb,jsonb,boolean),
 public.rebuild_fee_outflows(public.rebuild_runs,uuid,text),
 public.rebuild_annual_fee(public.rebuild_runs,uuid,jsonb) FROM PUBLIC,anon,authenticated,authenticator,service_role;

-- Cada cambio se aplica sobre un único punto del contrato existente. Las
-- funciones conservan ACL, transacciones, acuses y validación de revisores.
DO $patch$
DECLARE edit record; fn regprocedure; ddl text;
BEGIN
 PERFORM set_config('search_path','public',true);
 FOR edit IN SELECT * FROM (VALUES
 ('exercise_documents(text,int,jsonb)',
   $o$IF p_data ? 'document' AND selected='foreign' THEN$o$,
   $n$IF selected='standalone' THEN
   IF p_data-'kind' IS DISTINCT FROM result OR x->'owner'='true' THEN RAISE invalid_parameter_value; END IF;
   SELECT coalesce(jsonb_agg(b ORDER BY b->>'date',b->>'line'),'[]') INTO options
     FROM public.rebuild_fee_outflows(r,bk,NULL) b;
   RETURN result||jsonb_build_object('options',options);
 END IF;
 IF p_data ? 'document' AND selected='foreign' THEN$n$),
 ('rebuild_doc_plan(rebuild_runs,uuid,jsonb)',
   $o$IF choice ? 'valuation' THEN$o$,
   $n$IF choice ? 'standalone' THEN RETURN public.rebuild_annual_fee(r,bk,choice); END IF;
 IF choice ? 'valuation' THEN$n$),
 ('exercise_posting(text,int,text,jsonb)',
   $o$IF details ?| ARRAY['source','invoiceSource','valuation'] AND$o$,
   $n$IF (details ?| ARRAY['source','invoiceSource','valuation'] OR coalesce(details#>>'{settlement,kind}'='standalone',false)) AND$n$),
 ('exercise_posting(text,int,text,jsonb)',
   $o$WHEN details ? 'invoiceSource' THEN 'PAGO_EXTERIOR'$o$,
   $n$WHEN details#>>'{settlement,kind}'='standalone' THEN 'COMISION_BANCARIA'
             WHEN details ? 'invoiceSource' THEN 'PAGO_EXTERIOR'$n$),
 ('exercise_posting(text,int,text,jsonb)',
   $o$'settlement',detail->'settlement','source'$o$,
   $n$'settlement',CASE WHEN detail#>>'{settlement,kind}'='standalone' AND
       public.erp27_access(p_company)->>'bank' IS DISTINCT FROM 'true' THEN NULL ELSE detail->'settlement' END,'source'$n$),
 ('exercise_posting(text,int,text,jsonb)',
   $o$'detail',original.detail,'document',original.evidence$o$,
   $n$'detail',CASE WHEN original.detail#>>'{settlement,kind}'='standalone' AND
         public.erp27_access(p_company)->>'bank' IS DISTINCT FROM 'true'
         THEN (original.detail-'settlement')||'{"restricted":true}' ELSE original.detail END,'document',original.evidence$n$),
 ('rebuild_next_payment(text,int,jsonb,jsonb,jsonb,jsonb)',
   $o$IF choice ? 'rep' THEN$o$,
   $n$IF choice ? 'standalone' THEN
    plan:=public.rebuild_standalone_fee(co,yr,choice,bank,
      (SELECT ledger->'accounts' FROM public.rebuild_next_origin(co,yr)),true);
  ELSIF choice ? 'rep' THEN$n$),
 ('rebuild_next_portfolio_state(text,int)',
   $o$OR e.detail#>'{payment,items}'='[]'$o$,
   $n$OR ((e.detail#>'{payment,items}'='[]') IS DISTINCT FROM (e.detail#>>'{payment,kind}'='standalone'))$n$),
 ('exercise_next(text,int,text,jsonb)',
   $o$WHEN detail ? 'payment' THEN 'PAGO_CARTERA'$o$,
   $n$WHEN detail#>>'{payment,kind}'='standalone' THEN 'COMISION_BANCARIA'
             WHEN detail ? 'payment' THEN 'PAGO_CARTERA'$n$),
 ('rebuild_fee_source_guard()',
   $o$IF data->>'kind' IS DISTINCT FROM 'foreign' OR NOT reserved$o$,
   $n$IF data->>'kind'='standalone' AND (
     (fee->>'principal')::numeric IS DISTINCT FROM 0 OR (fee->>'principalMxn')::numeric IS DISTINCT FROM 0
     OR NOT EXISTS(SELECT FROM jsonb_array_elements(public.rebuild_documents(co,yr)) d
        WHERE d->>'id'=NEW.evidence::text AND d->>'kind'='support'
          AND (d->>'month')::int=yr*100+(NEW.detail->>'period')::int))
     THEN RAISE invalid_parameter_value; END IF;
   IF coalesce(data->>'kind','') NOT IN ('foreign','standalone') OR NOT reserved$n$),
 ('rebuild_fee_source_guard()',
   $o$Revisa los cargos separados con el despacho.$o$,
   $n$Para un cargo separado, elige Comisión bancaria independiente.$n$),
 ('rebuild_fee_sources(text,int,uuid)',
   $o$AND e.detail#>>'{settlement,kind}'='foreign'$o$,
   $n$AND e.detail#>>'{settlement,kind}' IN ('foreign','standalone')$n$),
 ('rebuild_fee_sources(text,int,uuid)',
   $o$AND e.detail#>>'{payment,kind}'='foreign'$o$,
   $n$AND e.detail#>>'{payment,kind}' IN ('foreign','standalone')$n$),
 ('rebuild_fee_sources(text,int,uuid)',
   $o$AND EXISTS(SELECT FROM public.cfdi_documents i WHERE i.company_id=co AND i.id=e.detail#>>'{invoiceSource,id}'
       AND i.uuid=e.detail#>>'{settlement,invoice}' AND public.rebuild_doc_digest(i)=e.detail#>>'{invoiceSource,hash}')
     AND EXISTS(SELECT FROM supports WHERE d->'id'=e.detail#>'{settlement,invoiceSupport}')$o$,
   $n$AND (e.detail#>>'{settlement,kind}'='standalone' OR (
       EXISTS(SELECT FROM public.cfdi_documents i WHERE i.company_id=co AND i.id=e.detail#>>'{invoiceSource,id}'
         AND i.uuid=e.detail#>>'{settlement,invoice}' AND public.rebuild_doc_digest(i)=e.detail#>>'{invoiceSource,hash}')
       AND EXISTS(SELECT FROM supports WHERE d->'id'=e.detail#>'{settlement,invoiceSupport}')))$n$)
 ) replacements(signature,old_text,new_text) LOOP
   fn:=('public.'||edit.signature)::regprocedure;
   ddl:=replace(pg_get_functiondef(fn),chr(13),'');
   IF cardinality(string_to_array(ddl,edit.old_text))<>2 OR has_function_privilege('anon',fn,'EXECUTE')
      OR has_function_privilege('service_role',fn,'EXECUTE')
      OR has_function_privilege('authenticated',fn,'EXECUTE')<>(edit.signature LIKE 'exercise_%')
      THEN RAISE EXCEPTION 'Verifica la definición y los permisos de %.',edit.signature; END IF;
   ddl:=replace(ddl,edit.old_text,edit.new_text);
   EXECUTE ddl;
   IF replace(pg_get_functiondef(fn),chr(13),'') IS DISTINCT FROM ddl
      THEN RAISE EXCEPTION 'Definición inesperada en %.',edit.signature; END IF;
 END LOOP;
END $patch$;
NOTIFY pgrst,'reload schema';
