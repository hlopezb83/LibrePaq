-- Un reembolso identificado reduce el gasto y, sólo por el importe
-- comprobado, el IVA pendiente. Cada abono se autoriza por separado.
-- Ninguna partida acredita impuestos ni reaplica el pago al proveedor.
CREATE FUNCTION public.rebuild_refunds(co text,yr int,bk uuid)
RETURNS SETOF public.rebuild_next_events LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT e.* FROM public.rebuild_next_events e
 WHERE e.company_id=co AND e.fiscal_year=yr AND e.book=bk AND e.kind='entry' AND e.step='approve'
   AND e.detail#>>'{payment,kind}'='refund' AND e.detail#>'{payment,refund,reverse}' IS NULL
   AND NOT EXISTS(SELECT FROM public.rebuild_next_events x WHERE x.company_id=co AND x.book=bk
      AND x.fiscal_year=yr AND x.step='approve' AND x.detail#>>'{payment,refund,reverse}'=e.packet::text)
$$;

-- Determinar la parte histórica liberada por diferencia de acumulados.
-- Redondear cada abono aislado podría superar el importe contabilizado.
CREATE FUNCTION public.rebuild_refund_amounts(fee jsonb,old_rate numeric,
 used numeric,used_vat numeric,amount numeric,tax numeric)
RETURNS TABLE(base_mxn numeric,tax_mxn numeric) LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
BEGIN
 IF NOT coalesce(old_rate>0 AND old_rate<=999999 AND old_rate=round(old_rate,8)
    AND used>=0 AND used_vat>=0 AND amount>=0 AND tax>=0 AND amount+tax>0
    AND used=round(used,2) AND used_vat=round(used_vat,2) AND amount=round(amount,2) AND tax=round(tax,2)
    AND amount+used<=(fee->>'amount')::numeric AND tax+used_vat<=(fee->>'vat')::numeric
    AND round((fee->>'amount')::numeric*old_rate,2)=(fee->>'amountMxn')::numeric
    AND round((fee->>'vat')::numeric*old_rate,2)=(fee->>'vatMxn')::numeric,false)
    THEN RAISE EXCEPTION 'Revisa el saldo por devolver de la comisión y del IVA por separado.' USING ERRCODE='22023'; END IF;
 base_mxn:=round((used+amount)*old_rate,2)-round(used*old_rate,2);
 tax_mxn:=round((used_vat+tax)*old_rate,2)-round(used_vat*old_rate,2);
 IF (amount>0)<>(base_mxn>0) OR (tax>0)<>(tax_mxn>0)
   OR round(used*old_rate,2)+base_mxn>(fee->>'amountMxn')::numeric
   OR round(used_vat*old_rate,2)+tax_mxn>(fee->>'vatMxn')::numeric THEN RAISE invalid_parameter_value; END IF;
 RETURN NEXT;
END $$;

CREATE FUNCTION public.rebuild_refund_plan(co text,yr int,cmd jsonb,bank jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $$
DECLARE
  ledger jsonb; bk uuid; original public.rebuild_next_events; prior public.rebuild_next_events;
  m record; op jsonb:=cmd->'refund'; packet_id uuid; pay jsonb; fee jsonb;
  amount numeric; tax numeric; rate numeric; mxn numeric; used numeric; used_vat numeric;
  fee_mxn numeric; vat_mxn numeric; difference numeric; exchange text; rows jsonb; line jsonb;
BEGIN
 IF public.erp27_access(co)->>'bank' IS DISTINCT FROM 'true' THEN RAISE insufficient_privilege; END IF;
 SELECT o.ledger INTO STRICT ledger FROM public.rebuild_next_origin(co,yr) o
   WHERE o.ledger->>'company'=co AND o.ledger->>'year'=yr::text AND o.ledger->'simulation'='true';
 bk:=(ledger->>'book')::uuid;
 IF jsonb_typeof(cmd) IS DISTINCT FROM 'object' OR jsonb_typeof(cmd->'version') IS DISTINCT FROM 'number'
    OR jsonb_typeof(cmd->'line') IS DISTINCT FROM 'string' OR jsonb_typeof(cmd->'statement') IS DISTINCT FROM 'string'
    OR EXISTS(SELECT FROM public.rebuild_next_openings n WHERE n.company_id=co AND n.previous_year=yr)
    OR EXISTS(SELECT FROM public.period_locks p WHERE p.company_id=co AND p.ejercicio=yr AND p.is_locked)
    THEN RAISE invalid_parameter_value; END IF;
 IF cmd ? 'undoRefund' THEN
   IF cmd-ARRAY['line','statement','version','undoRefund']<>'{}' OR jsonb_typeof(cmd->'undoRefund') IS DISTINCT FROM 'string'
     THEN RAISE invalid_parameter_value; END IF;
   SELECT * INTO STRICT prior FROM public.rebuild_refunds(co,yr,bk) e
     WHERE e.packet::text=cmd->>'undoRefund';
   packet_id:=(prior.detail#>>'{payment,refund,packet}')::uuid;
   IF EXISTS(SELECT FROM public.rebuild_refunds(co,yr,bk) e
       WHERE e.detail#>>'{payment,refund,packet}'=packet_id::text AND e.revision>prior.revision)
     OR NOT EXISTS(SELECT FROM public.rebuild_mixed_holds h WHERE h.scope='bank:'||co
       AND h.book=bk AND h.kind='line' AND h.packet=prior.packet AND h.k=cmd->>'line')
     OR prior.detail#>'{payment,bank,line}' IS DISTINCT FROM cmd->'line'
     OR prior.detail#>'{payment,bank,version}' IS DISTINCT FROM cmd->'version'
     OR prior.detail#>'{payment,bank,statement}' IS DISTINCT FROM cmd->'statement'
     OR NOT EXISTS(SELECT FROM public.rebuild_next_bank_evidence(co,yr) b WHERE b=prior.detail#>'{payment,bank}')
     THEN RAISE EXCEPTION 'Revierte primero el último abono autorizado de esta comisión.' USING ERRCODE='22023'; END IF;
 ELSE
   IF cmd-ARRAY['line','statement','version','rate','refund']<>'{}'
     OR jsonb_typeof(op) IS DISTINCT FROM 'object' OR op-ARRAY['packet','amount','vat']<>'{}'
     OR jsonb_typeof(op->'packet') IS DISTINCT FROM 'string'
     OR jsonb_typeof(cmd->'rate') IS DISTINCT FROM 'string'
     OR cmd->>'rate' !~ '^(0|[1-9][0-9]{0,5})([.][0-9]{1,8})?$'
     OR EXISTS(SELECT FROM unnest(ARRAY['amount','vat']) k WHERE jsonb_typeof(op->k) IS DISTINCT FROM 'string'
       OR op->>k !~ '^(0|[1-9][0-9]{0,12})[.][0-9]{2}$')
     THEN RAISE invalid_parameter_value; END IF;
   SELECT e.packet INTO STRICT packet_id FROM public.rebuild_next_events e WHERE e.company_id=co AND e.book=bk
      AND e.fiscal_year=yr AND e.step='approve' AND e.packet::text=op->>'packet';
 END IF;
 SELECT e.* INTO STRICT original FROM public.rebuild_next_events e WHERE e.company_id=co AND e.fiscal_year=yr
    AND e.book=bk AND e.step='approve' AND e.kind='entry' AND e.packet=packet_id
    AND e.detail#>>'{payment,kind}' IN ('standalone','foreign')
    AND EXISTS(SELECT FROM public.rebuild_fee_sources(co,yr,bk) f WHERE f->>'packet'=packet_id::text AND f->'valid'='true');
 IF EXISTS(SELECT FROM public.rebuild_vat_active(co,yr,bk) a
    JOIN public.rebuild_fee_events link ON link.company_id=co AND link.fiscal_year=yr AND link.book=bk
      AND link.step='approve' AND a.detail->'links' ? link.packet::text
    CROSS JOIN LATERAL jsonb_array_elements(link.detail->'items') item
    WHERE item#>>'{fee,packet}'=packet_id::text)
    THEN RAISE EXCEPTION 'Primero revierte el dictamen de IVA de la comisión.' USING ERRCODE='22023'; END IF;
 IF cmd ? 'undoRefund' THEN
   RETURN jsonb_set(jsonb_set(jsonb_set(prior.detail,'{lines}',public.rebuild_mixed_flip(prior.detail->'lines')),
      '{payment,incoming}','false'),'{payment,refund,reverse}',to_jsonb(prior.packet));
 END IF;
 pay:=original.detail->'payment'; fee:=pay->'fee'; amount:=(op->>'amount')::numeric; tax:=(op->>'vat')::numeric;
 rate:=(cmd->>'rate')::numeric; mxn:=round((amount+tax)*rate,2);
 IF NOT coalesce(bank->'line'=cmd->'line' AND bank->'statement'=cmd->'statement' AND bank->'version'=cmd->'version'
    AND extract(year FROM (bank->>'date')::date)=yr AND bank->>'date'>=greatest(pay#>>'{bank,date}',pay#>>'{vatBank,date}')
    AND bank->'account'=pay#>'{bank,account}' AND bank->'previous'=pay#>'{bank,previous}'
    AND bank->'bankId'=pay#>'{bank,bankId}' AND bank->'currency'=fee->'currency'
    AND bank->>'currency' IN ('MXN','USD') AND (bank->>'amount')::numeric=amount+tax AND amount+tax>0
    AND (bank->>'currency'='MXN')=(rate=1) AND rate>0 AND rate<=999999 AND mxn>0 AND mxn<1e13,false)
    THEN RAISE EXCEPTION 'Verifica fecha, divisa, cuenta y suma del abono.' USING ERRCODE='22023'; END IF;
 SELECT coalesce(sum((e.detail#>>'{payment,refund,amount}')::numeric),0),
        coalesce(sum((e.detail#>>'{payment,refund,vat}')::numeric),0)
    INTO used,used_vat FROM public.rebuild_refunds(co,yr,bk) e WHERE e.detail#>>'{payment,refund,packet}'=packet_id::text;
 SELECT * INTO STRICT fee_mxn,vat_mxn FROM public.rebuild_refund_amounts(fee,(pay->>'rate')::numeric,used,used_vat,amount,tax);
 difference:=mxn-fee_mxn-vat_mxn;
 IF difference<>0 THEN
   SELECT a->>'id' INTO STRICT exchange FROM jsonb_array_elements(ledger->'accounts') a
   WHERE a->>'company_id'=co AND a->>'currency'='MXN' AND a->'is_affectable'='true'
     AND (a->>'code',a->>'sat_group_code',a->>'type',a->>'nature') IN (
       SELECT code,grp,category,nature FROM (VALUES ('702-01-001','702.01','INGRESOS','ACREEDORA',true),
          ('701-01-001','701.01','GASTOS','DEUDORA',false)) v(code,grp,category,nature,positive)
       WHERE positive=(difference>0));
 END IF;
 rows:=jsonb_build_array(jsonb_build_object('account',bank->'account','currency',bank->'currency',
    'rate',cmd->'rate','nominal',bank->'amount','debit',mxn::text,'credit','0'));
 FOR m IN SELECT * FROM (VALUES (fee->>'expense',fee_mxn),(fee->>'vatAccount',vat_mxn),(exchange,difference)) v(acct,net)
   WHERE net<>0 LOOP
   IF m.acct IS NULL THEN RAISE invalid_parameter_value; END IF;
   line:=jsonb_build_object('account',m.acct,'currency','MXN','rate','1','nominal',abs(m.net)::text,
     'debit',greatest(-m.net,0)::text,'credit',greatest(m.net,0)::text);
   rows:=rows||jsonb_build_array(line);
 END LOOP;
 RETURN jsonb_build_object('date',bank->'date','period',extract(month FROM (bank->>'date')::date)::int,'lines',rows,
    'payment',jsonb_build_object('kind','refund','incoming',true,'bank',bank,'items','[]'::jsonb,
      'currency',bank->'currency','amount',bank->'amount','paidMxn',mxn::text,'fx',difference::text,'rate',cmd->'rate',
      'refund',op||jsonb_build_object('expense',fee->'expense','vatAccount',fee->'vatAccount',
        'amountMxn',fee_mxn::text,'vatMxn',vat_mxn::text,'status','pending')));
EXCEPTION WHEN no_data_found OR too_many_rows THEN
 RAISE EXCEPTION 'Revisa el origen de la comisión, la vigencia y los auxiliares del ejercicio.' USING ERRCODE='22023';
END $$;
REVOKE ALL ON FUNCTION public.rebuild_refunds(text,int,uuid),
 public.rebuild_refund_amounts(jsonb,numeric,numeric,numeric,numeric,numeric),
 public.rebuild_refund_plan(text,int,jsonb,jsonb) FROM PUBLIC,anon,authenticated,authenticator,service_role;

-- Una misma línea se puede corregir y volver a aplicar tras la contrapartida.
-- La reserva activa sigue siendo única para todos los tipos de operación.
CREATE UNIQUE INDEX rebuild_next_bank_without_refund ON public.rebuild_next_events
  (company_id,lower(detail#>>'{payment,bank,line}'))
  WHERE step='approve' AND detail#>>'{payment,bank,line}' IS NOT NULL AND NOT detail ? 'mixedService'
    AND detail#>>'{payment,kind}' IS DISTINCT FROM 'refund';
DROP INDEX public.rebuild_next_bank_once;
ALTER INDEX public.rebuild_next_bank_without_refund RENAME TO rebuild_next_bank_once;
CREATE UNIQUE INDEX rebuild_refund_reverse_once ON public.rebuild_next_events
  (company_id,book,(detail#>>'{payment,refund,reverse}'))
  WHERE step='approve' AND detail#>>'{payment,refund,reverse}' IS NOT NULL;

-- Usar los bloqueos de empresa, año, soportes, periodos y firmas del diario.
-- Al aprobar, el diario vuelve a calcular todo con la elección de la propuesta.
DO $patch$
DECLARE rec record; fn regprocedure; src text;
BEGIN
 PERFORM set_config('search_path','public',true);
 FOR rec IN SELECT * FROM (VALUES
 ('rebuild_next_payment(text,int,jsonb,jsonb,jsonb,jsonb)',
   $o$  IF choice ? 'manifest' THEN$o$,
   $n$  IF choice ? 'undoRefund' THEN
    RETURN public.rebuild_refund_plan(co,yr,choice,NULL);
  END IF;
  IF choice ? 'manifest' THEN$n$),
 ('rebuild_next_payment(text,int,jsonb,jsonb,jsonb,jsonb)',
   $o$  IF choice ? 'transfer' THEN$o$,
   $n$  IF choice ? 'refund' THEN
    plan:=public.rebuild_refund_plan(co,yr,choice,bank);
  ELSIF choice ? 'transfer' THEN$n$),
 ('rebuild_next_portfolio_state(text,int)',
   $o$IN ('standalone','transfer')$o$,$n$IN ('standalone','transfer','refund')$n$),
 ('rebuild_next_bank_state(text,int)',
   $o$AND e.detail#>'{mixedService,reverse}' IS NULL$o$,
   $n$AND e.detail#>'{mixedService,reverse}' IS NULL AND e.detail#>'{payment,refund,reverse}' IS NULL$n$),
 ('rebuild_next_fee_guard()',
   $o$NEW.detail#>>'{payment,kind}'='transfer'$o$,$n$NEW.detail#>>'{payment,kind}' IN ('transfer','refund')$n$),
 ('rebuild_next_fee_guard()',
   $o$v.detail#>>'{payment,kind}'='transfer'$o$,$n$v.detail#>>'{payment,kind}' IN ('transfer','refund')$n$),
 ('rebuild_fee_used(text,uuid,boolean)',
   $o$e.detail#>>'{payment,kind}'='transfer'$o$,$n$e.detail#>>'{payment,kind}' IN ('transfer','refund')$n$),
 ('rebuild_issuer_supports(text,int)',
   $o$WHERE d->>'kind'='support' AND (d->>'month')::int/100=yr$o$,
   $n$WHERE d->>'kind'='support' AND (d->>'month')::int/100=yr
   AND NOT EXISTS(SELECT FROM public.rebuild_next_events v WHERE v.company_id=co AND v.step='approve'
       AND v.detail#>>'{payment,kind}'='refund' AND v.support=d->>'digest')$n$),
 ('rebuild_fee_prior(text,int,int)',
   $o$AND e.detail#>'{payment,fee}' IS NULL AND e.detail->>'period'=mo::text$o$,
   $n$AND e.detail#>'{payment,fee}' IS NULL AND e.detail#>'{payment,refund,reverse}' IS NULL
     AND e.detail->>'period'=mo::text$n$),
 ('rebuild_fee_source_guard()',
   $o$ IF fee IS NULL AND reserved THEN$o$,
   $n$ IF TG_TABLE_NAME='rebuild_next_events' AND data->>'kind'='refund' THEN
   IF fee IS NOT NULL OR NEW.actor IS DISTINCT FROM auth.uid()
      OR NEW.kind<>'entry' OR auth.role() IS DISTINCT FROM 'authenticated'
      OR public.erp27_access(co)->>'bank' IS DISTINCT FROM 'true'
      OR (NEW.step='approve' AND public.erp27_access(co)->>'review' IS DISTINCT FROM 'true')
      THEN RAISE insufficient_privilege; END IF;
   IF (NEW.step='prepare' AND ((NEW.payload->'choice' ?| ARRAY['refund','undoRefund']) IS DISTINCT FROM true
         OR NEW.detail IS DISTINCT FROM public.rebuild_refund_plan(co,yr,NEW.payload->'choice',data->'bank')))
     OR (NEW.step='approve' AND NOT EXISTS(SELECT FROM public.rebuild_next_events e
       WHERE e.company_id=co AND e.fiscal_year=yr AND e.book=NEW.book AND e.packet=NEW.packet
         AND e.step='prepare' AND e.detail=NEW.detail AND e.evidence=NEW.evidence AND e.support=NEW.support
         AND e.actor<>NEW.actor))
     THEN RAISE invalid_parameter_value; END IF;
   RETURN NEW;
 END IF;
 IF fee IS NULL AND reserved THEN$n$),
 ('rebuild_mixed_hold()',
   $o$ IF NEW.detail ? 'mixedService' THEN$o$,
   $n$ IF run IS NULL AND NEW.detail#>>'{payment,refund,reverse}' IS NOT NULL THEN
   original:=(NEW.detail#>>'{payment,refund,reverse}')::uuid;
   SELECT e.detail INTO STRICT prev FROM public.rebuild_next_events e WHERE e.company_id=co
     AND e.book=NEW.book AND e.fiscal_year=NEW.fiscal_year AND e.packet=original AND e.step='approve'
     AND e.detail#>>'{payment,kind}'='refund' AND e.detail#>'{payment,refund,reverse}' IS NULL;
   IF NEW.detail IS DISTINCT FROM jsonb_set(jsonb_set(jsonb_set(prev,'{lines}',public.rebuild_mixed_flip(prev->'lines')),
      '{payment,incoming}','false'),'{payment,refund,reverse}',to_jsonb(original)) THEN RAISE invalid_parameter_value; END IF;
   DELETE FROM public.rebuild_mixed_holds h WHERE h.scope='bank:'||co AND h.kind='line'
     AND h.packet=original AND h.book=NEW.book AND h.k=prev#>>'{payment,bank,line}';
   IF NOT FOUND THEN RAISE serialization_failure; END IF;
   RETURN NEW;
 END IF;
 IF NEW.detail ? 'mixedService' THEN$n$),
 ('exercise_next(text,int,text,jsonb)',
   $o$'origin',CASE WHEN op='close' THEN 'CIERRE_ANUAL'$o$,
   $n$'origin',CASE WHEN detail#>'{payment,refund,reverse}' IS NOT NULL THEN 'REVERSA_REEMBOLSO_COMISION'
             WHEN detail#>>'{payment,kind}'='refund' THEN 'REEMBOLSO_COMISION'
             WHEN op='close' THEN 'CIERRE_ANUAL'$n$),
 ('exercise_next(text,int,text,jsonb)',
   $o$             WHEN detail ? 'payment' THEN 'PAGO_CARTERA' ELSE 'MANUAL' END))$o$,
   $n$             WHEN detail ? 'payment' THEN 'PAGO_CARTERA' ELSE 'MANUAL' END)
          ||CASE WHEN detail#>>'{payment,kind}'='refund' THEN jsonb_build_object('fecha',detail->'date') ELSE '{}' END)$n$),
 -- Se conserva el cotejo del cargo original, pero ya no habilita el dictamen
 -- por su importe bruto. Una corrección íntegra vuelve a habilitar el cotejo.
 ('rebuild_vat_options(text,jsonb)',
   $o$SELECT coalesce(jsonb_agg(o||CASE WHEN o->'complete'='true'$o$,
   $n$SELECT coalesce(jsonb_agg(o||CASE WHEN EXISTS(
    SELECT FROM jsonb_array_elements(links) f
      JOIN public.rebuild_fee_events l ON l.company_id=co AND l.step='approve' AND l.packet::text=f->>'packet'
        AND l.detail=f->'detail'
      CROSS JOIN LATERAL jsonb_array_elements(l.detail->'items') i
      JOIN LATERAL public.rebuild_refunds(co,l.fiscal_year,l.book) r
        ON r.detail#>'{payment,refund,packet}'=i#>'{fee,packet}'
    WHERE l.detail->'invoice'=o->'doc'
   ) THEN '{"intact":false}'::jsonb ELSE '{}'::jsonb END||CASE WHEN o->'complete'='true'$n$),
 ('rebuild_next_close_reasons(text,int,uuid,jsonb,jsonb,jsonb)',
   $o$ RETURN to_jsonb(reasons);$o$,
   $n$ IF EXISTS(SELECT FROM public.rebuild_refunds(co,yr,bk)) THEN
   reasons:=array_append(reasons,'Hay reembolsos con tratamiento fiscal pendiente. Revisa la devolución y su soporte con el despacho.');
 END IF;
 RETURN to_jsonb(reasons);$n$)
 ) v(sig,prev,next) LOOP
   fn:=('public.'||rec.sig)::regprocedure;
   src:=replace(pg_get_functiondef(fn),chr(13),'');
   IF cardinality(string_to_array(src,rec.prev))<>2 OR has_function_privilege('anon',fn,'EXECUTE')
     OR has_function_privilege('service_role',fn,'EXECUTE') OR has_function_privilege('authenticated',fn,'EXECUTE')<>(rec.sig LIKE 'exercise_%')
     THEN RAISE EXCEPTION 'Revisa el control de reembolso de %',fn; END IF;
   EXECUTE replace(src,rec.prev,rec.next);
 END LOOP;
END $patch$;
NOTIFY pgrst,'reload schema';
