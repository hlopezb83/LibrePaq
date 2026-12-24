-- Dos renglones de un mismo estado. El usuario identifica ambos. El servidor
-- obtiene cada importe del movimiento y valida el desglose antes de sumar.
CREATE FUNCTION public.rebuild_fee_pair(co text,yr int,choice jsonb,bank jsonb,vat_bank jsonb,accounts jsonb,opening boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE charge numeric; tax numeric; full_bank jsonb; plan jsonb; fx numeric;
BEGIN
 IF public.erp27_access(co)->>'bank' IS DISTINCT FROM 'true' THEN RAISE insufficient_privilege; END IF;
 IF jsonb_typeof(choice->'vatLine') IS DISTINCT FROM 'string' OR choice->'vatLine' IS DISTINCT FROM vat_bank->'line'
    OR bank->'line'=vat_bank->'line' OR EXISTS(
      SELECT FROM unnest(ARRAY['statement','version','support','date','currency','account']) k
       WHERE bank->>k IS NULL OR bank->k IS DISTINCT FROM vat_bank->k)
    OR (opening AND (bank->>'bankId' IS NULL OR bank->'bankId' IS DISTINCT FROM vat_bank->'bankId'
       OR bank->'previous' IS DISTINCT FROM vat_bank->'previous'))
    OR (NOT opening AND (bank->'accountCurrency' IS DISTINCT FROM vat_bank->'accountCurrency'
       OR bank->>'clearing'=vat_bank->>'clearing' OR vat_bank->>'clearing' IS NULL
       OR bank->>'journal'=vat_bank->>'journal' OR vat_bank->>'journal' IS NULL
       OR (bank->>'rate')::numeric IS DISTINCT FROM (vat_bank->>'rate')::numeric))
    THEN RAISE EXCEPTION 'Elige dos egresos distintos del mismo estado, cuenta, fecha y moneda.' USING ERRCODE='22023'; END IF;
 IF opening THEN
   charge:=-(bank->>'amount')::numeric; tax:=-(vat_bank->>'amount')::numeric;
   full_bank:=jsonb_set(bank,'{amount}',to_jsonb((-(charge+tax))::text));
 ELSE
   charge:=(bank->>'nominal')::numeric; tax:=(vat_bank->>'nominal')::numeric; fx:=(bank->>'rate')::numeric;
   IF round(charge*fx,2) IS DISTINCT FROM (bank->>'mxn')::numeric OR round(tax*fx,2) IS DISTINCT FROM (vat_bank->>'mxn')::numeric
     THEN RAISE invalid_parameter_value; END IF;
   full_bank:=bank||jsonb_build_object('nominal',(charge+tax)::text,'mxn',((bank->>'mxn')::numeric+(vat_bank->>'mxn')::numeric)::text);
 END IF;
 IF NOT coalesce(charge>0 AND tax>0 AND charge=round(charge,2) AND tax=round(tax,2)
     AND (choice#>>'{fee,amount}')::numeric=charge AND (choice#>>'{fee,vat}')::numeric=tax
     AND tax=round(charge*CASE WHEN choice#>>'{fee,vatRate}'='8' THEN 0.08 ELSE 0.16 END,2),false)
    THEN RAISE EXCEPTION 'Verifica el importe de cada cargo y su tasa de IVA.' USING ERRCODE='22023'; END IF;
 plan:=public.rebuild_standalone_fee(co,yr,choice-'vatLine',full_bank,accounts,opening);
 -- En apertura guardar el comprobante primario exacto, no el valor agregado.
 IF opening THEN
    RETURN jsonb_set(jsonb_set(plan,'{payment,bank}',bank),'{payment,vatBank}',vat_bank);
 END IF;
 RETURN jsonb_set(plan,'{settlement,vatBank}',vat_bank);
END $$;

-- Las RPC serializan el ejercicio. Verificar también usos cruzados entre
-- egreso principal, servicio, pago a proveedor e IVA, en cualquier orden.
CREATE FUNCTION public.rebuild_fee_pair_guard() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
DECLARE first_id text; second_id text; taken boolean; item jsonb;
BEGIN
 IF TG_TABLE_NAME='rebuild_post_events' THEN
   item:=NEW.detail->'settlement'; first_id:=item->>'line'; second_id:=item#>>'{vatBank,line}';
   IF first_id IS NULL AND second_id IS NULL THEN RETURN NEW; END IF;
   SELECT EXISTS(SELECT FROM public.rebuild_post_events p
     WHERE p.run_id=NEW.run_id AND p.step='approve' AND
       (p.detail#>>'{settlement,vatBank,line}' IN (first_id,second_id)
          OR p.detail#>>'{settlement,line}'=second_id)) INTO taken;
 ELSE
   item:=NEW.detail->'payment'; first_id:=item#>>'{bank,line}'; second_id:=item#>>'{vatBank,line}';
   IF first_id IS NULL AND second_id IS NULL THEN RETURN NEW; END IF;
   SELECT EXISTS(SELECT FROM public.rebuild_next_events p
     WHERE p.company_id=NEW.company_id AND p.step='approve' AND
       (p.detail#>>'{payment,vatBank,line}' IN (first_id,second_id)
          OR p.detail#>>'{payment,bank,line}'=second_id)) INTO taken;
 END IF;
 IF second_id IS NOT NULL AND (first_id IS NULL OR first_id=second_id OR item->>'kind' IS DISTINCT FROM 'standalone'
    OR item->'fee' IS NULL OR (item#>>'{fee,vat}')::numeric<=0) THEN RAISE invalid_parameter_value; END IF;
 IF taken THEN RAISE EXCEPTION 'Uno de los renglones ya se aplicó. Actualiza el diario.' USING ERRCODE='22023'; END IF;
 RETURN NEW;
END $$;
CREATE UNIQUE INDEX rebuild_post_vat_line ON public.rebuild_post_events(run_id,(detail#>>'{settlement,vatBank,line}'))
 WHERE step='approve' AND detail#>>'{settlement,vatBank,line}' IS NOT NULL;
CREATE UNIQUE INDEX rebuild_next_vat_line ON public.rebuild_next_events(company_id,(detail#>>'{payment,vatBank,line}'))
 WHERE step='approve' AND detail#>>'{payment,vatBank,line}' IS NOT NULL;
CREATE TRIGGER rebuild_post_pair BEFORE INSERT ON public.rebuild_post_events
 FOR EACH ROW WHEN (NEW.step IN ('prepare','approve')) EXECUTE FUNCTION public.rebuild_fee_pair_guard();
CREATE TRIGGER rebuild_next_pair BEFORE INSERT ON public.rebuild_next_events
 FOR EACH ROW WHEN (NEW.step IN ('prepare','approve')) EXECUTE FUNCTION public.rebuild_fee_pair_guard();
REVOKE ALL ON FUNCTION public.rebuild_fee_pair(text,int,jsonb,jsonb,jsonb,jsonb,boolean),
 public.rebuild_fee_pair_guard() FROM PUBLIC,anon,authenticated,authenticator,service_role;

-- Verificar la versión de cada contrato y mantener ACL privadas.
DO $patch$
DECLARE line record; fn regprocedure; ddl text; item record;
BEGIN
 PERFORM set_config('search_path','public',true);
 FOR line IN SELECT * FROM (VALUES
   ('rebuild_annual_fee(rebuild_runs,uuid,jsonb)','27e75320e7fab188cbb672e6e97ad85f'),
   ('rebuild_foreign_candidates(rebuild_runs,uuid,cfdi_documents,jsonb,text)','d8955178ea9bc115ff0e42c0185d4207'),
   ('rebuild_next_payment(text,int,jsonb,jsonb,jsonb,jsonb)','79a809e6dcf24282ff1b6f93c334b8e2'),
   ('rebuild_next_bank_state(text,int)','4f89e5d7caf398d2ae7a93058e179338'),
   ('rebuild_receipt_recoverable(rebuild_runs,uuid,uuid)','feb8c0a5ed0a349a55e7d850b4cc2b56'),
   ('rebuild_fee_sources(text,int,uuid)','9679d480ddaf03264af7abf05bcf1eb3')
 ) q(signature,expected) LOOP
   fn:=('public.'||line.signature)::regprocedure;
   ddl:=replace(pg_get_functiondef(fn),chr(13),'');
   IF md5(ddl)<>line.expected OR has_function_privilege('anon',fn,'EXECUTE')
     OR has_function_privilege('service_role',fn,'EXECUTE') OR has_function_privilege('authenticated',fn,'EXECUTE')
     THEN RAISE EXCEPTION 'Revisa la definición y permisos de %',fn; END IF;
   FOR item IN SELECT * FROM (VALUES
   ('rebuild_annual_fee',
     $o$ RETURN public.rebuild_standalone_fee($o$,
     $n$ IF choice ? 'vatLine' THEN
   RETURN public.rebuild_fee_pair(r.company_id,r.fiscal_year,choice,bank,
     (SELECT jsonb_agg(b)->0 FROM public.rebuild_fee_outflows(r,bk,choice->>'vatLine') b
        WHERE b->'line'=choice->'vatLine' HAVING count(*)=1),accounts,false);
 END IF;
 RETURN public.rebuild_standalone_fee($n$),
   ('rebuild_foreign_candidates',
     $o$AND used.detail#>>'{settlement,line}'=l.id::text$o$,
     $n$AND l.id::text IN (used.detail#>>'{settlement,line}',used.detail#>>'{settlement,vatBank,line}')$n$),
   ('rebuild_next_payment',
     $o$IF choice ? 'standalone' THEN$o$,
     $n$IF choice ? 'standalone' AND choice ? 'vatLine' THEN
    plan:=public.rebuild_fee_pair(co,yr,choice,bank,
      (SELECT jsonb_agg(l)->0 FROM jsonb_array_elements(available) l WHERE l->'line'=choice->'vatLine' HAVING count(*)=1),
      (SELECT ledger->'accounts' FROM public.rebuild_next_origin(co,yr)),true);
  ELSIF choice ? 'standalone' THEN$n$),
   ('rebuild_next_payment',
     $o$round((bank->>'amount')::numeric*(plan#>>'{payment,rate}')::numeric,2)$o$,
     $n$round(((bank->>'amount')::numeric+coalesce((plan#>>'{payment,vatBank,amount}')::numeric,0))
         *(plan#>>'{payment,rate}')::numeric,2)$n$),
   ('rebuild_next_bank_state',
     $o$WHERE d.item IS NULL OR d.item<>e.bank$o$,
     $n$LEFT JOIN evidence tax ON tax.item->'line'=e.detail#>'{payment,vatBank,line}'
     WHERE d.item IS NULL OR d.item<>e.bank
       OR (e.detail#>'{payment,vatBank}' IS NOT NULL AND (tax.item IS DISTINCT FROM e.detail#>'{payment,vatBank}'
          OR e.bank->'line'=tax.item->'line' OR e.bank->'account'<>tax.item->'account'
          OR -(tax.item->>'amount')::numeric IS DISTINCT FROM (e.detail#>>'{payment,fee,vat}')::numeric
          OR -(e.bank->>'amount')::numeric IS DISTINCT FROM (e.detail#>>'{payment,fee,amount}')::numeric))$n$),
   ('rebuild_next_bank_state',
     $o$IS DISTINCT FROM (e.bank->>'amount')::numeric$o$,
     $n$IS DISTINCT FROM ((e.bank->>'amount')::numeric+coalesce((tax.item->>'amount')::numeric,0))$n$),
   ('rebuild_next_bank_state',
     $o$lower(e.detail#>>'{payment,bank,line}')=d.item->>'line'$o$,
     $n$d.item->>'line' IN (lower(e.detail#>>'{payment,bank,line}'),lower(e.detail#>>'{payment,vatBank,line}'))$n$),
   ('rebuild_receipt_recoverable',
     $o$SELECT FROM public.rebuild_post_events e$o$,
     $n$SELECT FROM public.rebuild_post_events e
     CROSS JOIN LATERAL (VALUES (e.detail->'settlement'),(e.detail#>'{settlement,vatBank}')) v(src)$n$),
   ('rebuild_receipt_recoverable',$o$e.detail#>>'{settlement,line}' IS NOT NULL$o$,$n$v.src->>'line' IS NOT NULL$n$),
   ('rebuild_receipt_recoverable',$o$o.line_id::text=e.detail#>>'{settlement,line}'$o$,$n$o.line_id::text=v.src->>'line'$n$),
   ('rebuild_receipt_recoverable',$o$c.source_id=e.detail#>>'{settlement,clearing}'$o$,$n$c.source_id=v.src->>'clearing'$n$),
   ('rebuild_fee_sources',
     $o$e.detail#>>'{settlement,label}' AS label,o.source_id AS line$o$,
     $n$e.detail#>>'{settlement,label}' AS label,o.source_id AS line,ot.source_id AS vat_line$n$),
   ('rebuild_fee_sources',
     $o$e.detail#>>'{payment,bank,label}' AS label,(e.detail#>>'{payment,bank,line}')::uuid AS line$o$,
     $n$e.detail#>>'{payment,bank,label}' AS label,(e.detail#>>'{payment,bank,line}')::uuid AS line,
     (e.detail#>>'{payment,vatBank,line}')::uuid AS vat_line$n$),
   ('rebuild_fee_sources',
     $o$LEFT JOIN bank_rows s ON s.statement_id=o.statement_id AND s.source_id=o.source_id::text$o$,
     $n$LEFT JOIN bank_rows s ON s.statement_id=o.statement_id AND s.source_id=o.source_id::text
   LEFT JOIN public.rebuild_bridge_origins ot ON ot.book_id=h.draft
     AND ot.line_id::text=e.detail#>>'{settlement,vatBank,line}' AND ot.statement_id=o.statement_id
   LEFT JOIN public.rebuild_cash_lines ct ON ct.book_id=h.draft AND ct.id=ot.line_id
   LEFT JOIN bank_rows st ON st.statement_id=ot.statement_id AND st.source_id=ot.source_id::text$n$),
   ('rebuild_fee_sources',
     $o$AND -(s.amount::numeric)=(e.detail#>>'{settlement,bankAmount}')::numeric$o$,
     $n$AND -(s.amount::numeric+coalesce(st.amount::numeric,0))=(e.detail#>>'{settlement,bankAmount}')::numeric
     AND (e.detail#>'{settlement,vatBank}' IS NULL OR (
       st.version=o.version AND ot.version=o.version AND ot.source_account=o.source_account
       AND ot.source_id<>o.source_id AND st.account_id=c.account_id AND ct.account_id=c.account_id
       AND st.support=s.support AND st.currency=s.currency AND st.day=s.day AND to_jsonb(ct.value_date)=st.day
       AND ct.amount=st.amount::numeric AND -(st.amount::numeric)=(e.detail#>>'{settlement,fee,vat}')::numeric
       AND -(s.amount::numeric)=(e.detail#>>'{settlement,fee,amount}')::numeric))$n$),
   ('rebuild_fee_sources',
     $o$ FROM entries e JOIN periods$o$,
     $n$ || CASE WHEN e.vat_line IS NOT NULL THEN jsonb_build_object('vatLine',e.vat_line) ELSE '{}'::jsonb END
 FROM entries e JOIN periods$n$)
   ) t(name,original,replacement) WHERE t.name=split_part(line.signature,'(',1) LOOP
     IF cardinality(string_to_array(ddl,item.original))<>2 THEN RAISE EXCEPTION 'Cambió el contrato de % en %',fn,item.original; END IF;
     ddl:=replace(ddl,item.original,item.replacement);
   END LOOP;
   EXECUTE ddl;
   IF replace(pg_get_functiondef(fn),chr(13),'') IS DISTINCT FROM ddl THEN RAISE EXCEPTION 'Verifica %',fn; END IF;
 END LOOP;
END $patch$;
NOTIFY pgrst,'reload schema';
