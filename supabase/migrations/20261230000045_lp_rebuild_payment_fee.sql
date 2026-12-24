-- Comisión desglosada dentro de una sola transferencia verificada.
-- No se infiere del sobrante, ni se utiliza para cuadrar automáticamente el asiento.
CREATE FUNCTION public.rebuild_fee_used(co text,proof uuid,fee_only boolean)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT EXISTS(SELECT FROM public.rebuild_post_events e JOIN public.rebuild_runs r ON r.id=e.run_id
    WHERE r.company_id=co AND e.step='approve'
      AND (e.detail#>>'{settlement,fee,document}'=proof::text OR (NOT fee_only AND e.evidence=proof)))
  OR EXISTS(SELECT FROM public.rebuild_next_events e WHERE e.company_id=co AND e.step='approve'
    AND (e.detail#>>'{payment,fee,document}'=proof::text OR (NOT fee_only AND e.evidence=proof)))
$$;

CREATE FUNCTION public.rebuild_payment_fee(co text,dt date,cmd jsonb,currency text,rate numeric,gross numeric,accounts jsonb)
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
  IF fee<=0 OR tax>fee OR principal<=0 OR pesos<=0 OR principal_pesos<=0 OR (tax>0 AND tax_pesos<=0)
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

-- Conservar el plan probado para la porción del pago que corresponde al proveedor.
-- Después se restaura la línea bancaria íntegra, sin alterar los datos de evidencia.
ALTER FUNCTION public.rebuild_next_foreign_plan(text,int,jsonb,jsonb,jsonb) RENAME TO rebuild_next_foreign_principal;
CREATE FUNCTION public.rebuild_next_foreign_plan(co text,yr int,choice jsonb,bank jsonb,portfolio jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $$
DECLARE
  ledger_accounts jsonb; fee jsonb; plan jsonb; main jsonb; added jsonb; rate numeric;
  gross numeric:=-(bank->>'amount')::numeric; total_mxn numeric;
BEGIN
  IF NOT choice ? 'fee' THEN
    RETURN public.rebuild_next_foreign_principal(co,yr,choice,bank,portfolio);
  END IF;
  IF jsonb_typeof(choice->'rate') IS DISTINCT FROM 'string'
     OR choice->>'rate' !~ '^(0|[1-9][0-9]{0,5})([.][0-9]{1,8})?$'
     THEN RAISE invalid_parameter_value; END IF;
  rate:=(choice->>'rate')::numeric;
  SELECT ledger->'accounts' INTO STRICT ledger_accounts FROM public.rebuild_next_origin(co,yr);
  fee:=public.rebuild_payment_fee(co,(bank->>'date')::date,choice->'fee',bank->>'currency',rate,gross,ledger_accounts);
  main:=jsonb_set(bank,'{amount}',to_jsonb((-(fee->>'principal')::numeric)::text));
  plan:=public.rebuild_next_foreign_principal(co,yr,choice-'fee',main,portfolio);
  IF (plan#>>'{payment,paidMxn}')::numeric IS DISTINCT FROM (fee->>'principalMxn')::numeric
    THEN RAISE invalid_parameter_value; END IF;
  total_mxn:=round(gross*rate,2);
  added:=jsonb_build_array(jsonb_build_object('account',fee->'expense','currency','MXN','nominal',fee->'amountMxn',
    'rate','1','debit',fee->'amountMxn','credit','0'));
  IF (fee->>'vat')::numeric>0 THEN
    added:=added||jsonb_build_array(jsonb_build_object('account',fee->'vatAccount','currency','MXN',
      'nominal',fee->'vatMxn','rate','1','debit',fee->'vatMxn','credit','0'));
  END IF;
  plan:=jsonb_set(plan,'{lines,0,nominal}',to_jsonb(gross::text));
  plan:=jsonb_set(plan,'{lines,0,credit}',to_jsonb(total_mxn::text));
  RETURN plan||jsonb_build_object('lines',(plan->'lines')||added,
    'payment',(plan->'payment')||jsonb_build_object('bank',bank,'amount',gross::text,
       'paidMxn',total_mxn::text,'fee',fee));
END $$;

CREATE UNIQUE INDEX rebuild_next_fee_support ON public.rebuild_next_events
  (company_id,(detail#>>'{payment,fee,document}'))
  WHERE step='approve' AND detail#>>'{payment,fee,document}' IS NOT NULL;

CREATE FUNCTION public.rebuild_next_fee_guard() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
DECLARE proof uuid:=(NEW.detail#>>'{payment,fee,document}')::uuid;
BEGIN
  IF NEW.step='reject' THEN RETURN NEW; END IF;
  IF NEW.evidence=proof OR public.rebuild_fee_used(NEW.company_id,NEW.evidence,true)
     OR (proof IS NOT NULL AND public.rebuild_fee_used(NEW.company_id,proof,false))
     THEN RAISE EXCEPTION 'El respaldo de la comisión debe ser exclusivo y distinto del soporte principal.'
       USING ERRCODE='22023'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER rebuild_next_fee_guard BEFORE INSERT ON public.rebuild_next_events
 FOR EACH ROW EXECUTE FUNCTION public.rebuild_next_fee_guard();

REVOKE ALL ON FUNCTION public.rebuild_fee_used(text,uuid,boolean),
 public.rebuild_payment_fee(text,date,jsonb,text,numeric,numeric,jsonb),
 public.rebuild_next_foreign_principal(text,integer,jsonb,jsonb,jsonb),
 public.rebuild_next_foreign_plan(text,integer,jsonb,jsonb,jsonb),public.rebuild_next_fee_guard()
 FROM PUBLIC,anon,authenticated,authenticator,service_role;

-- Anclar dos cambios de lectura a la versión comprobada de la función.
-- Una evidencia sustituida invalida la propuesta y permite devolverla.
-- Una comisión aprobada se muestra pendiente de dictamen, sin bloquear otros pagos.
DO $patch$
DECLARE fn regprocedure:='public.exercise_next(text,integer,text,jsonb)'::regprocedure;
 ddl text; point text:='  IF pending THEN'; flag text:=$tag$'closeBlocked',close_blocked,$tag$;
BEGIN
 PERFORM set_config('search_path','public',true);
 ddl:=replace(pg_get_functiondef(fn),chr(13),'');
 IF md5(ddl)<>'91752b0c48553263f06b5475d8e00c97'
   OR cardinality(string_to_array(ddl,point))<>2 OR cardinality(string_to_array(ddl,flag))<>2
   OR NOT has_function_privilege('authenticated',fn,'EXECUTE') OR has_function_privilege('anon',fn,'EXECUTE')
   OR has_function_privilege('service_role',fn,'EXECUTE') THEN
   RAISE EXCEPTION 'Revisa el contrato y los permisos del diario de apertura.'; END IF;
 ddl:=replace(ddl,point,$body$  IF EXISTS(SELECT FROM public.rebuild_next_events e
    WHERE e.company_id=p_company AND e.fiscal_year=p_year AND e.book=active_book
      AND (e.step='approve' OR (pending AND e.request=last_row.packet))
      AND e.detail#>'{payment,fee}' IS NOT NULL
      AND NOT EXISTS(SELECT FROM jsonb_array_elements(docs) d
        WHERE d->'id'=e.detail#>'{payment,fee,document}' AND d->'digest'=e.detail#>'{payment,fee,digest}'
          AND (d->>'month')::int=p_year*100+(e.detail->>'period')::int))
    THEN issues:=issues||'["Cambió el respaldo de una comisión bancaria. Revisa el expediente antes de continuar."]'; END IF;
$body$||point);
 ddl:=replace(ddl,flag,flag||$body$
      'feesPending',see_bank AND EXISTS(SELECT FROM public.rebuild_next_events e WHERE e.company_id=p_company
        AND e.fiscal_year=p_year AND e.book=active_book AND e.step='approve'
        AND e.detail#>>'{payment,fee,status}'='pending'),$body$);
 EXECUTE ddl;
 IF replace(pg_get_functiondef(fn),chr(13),'') IS DISTINCT FROM ddl
   THEN RAISE EXCEPTION 'El diario no coincide con la definición revisada.'; END IF;
END $patch$;
NOTIFY pgrst,'reload schema';
