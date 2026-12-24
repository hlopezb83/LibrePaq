-- El comprobante de diciembre acredita una salida pendiente, nunca un
-- abono futuro. Sólo una entrada verificada del nuevo libro la puede saldar.
-- Alcance deliberado: dos bancos propios MXN y un auxiliar exclusivo 121.
CREATE FUNCTION public.rebuild_year_transfer_route(co text,yr int,settled boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE targets jsonb; pending jsonb:='[]';
BEGIN
 SELECT coalesce(jsonb_agg(jsonb_build_object('account',b.account,'bankId',b.bank_id,'previous',b.previous,
    'bank',b.bank_info->'bank','last4',b.bank_info->'last4') ORDER BY b.account),'[]') INTO targets
 FROM public.rebuild_next_bank_catalog(co,yr) b
 WHERE b.bank_info->>'currency'='MXN' AND b.valid_from<=make_date(yr,12,31)
   AND coalesce(b.valid_to,make_date(yr+1,1,31))>=make_date(yr+1,1,31);
 IF EXISTS(SELECT FROM public.rebuild_next_events e WHERE e.company_id=co AND e.fiscal_year=yr-1
   AND e.step='approve' AND e.detail#>>'{payment,yearTransfer,direction}'='out') THEN
   -- El UUID contable cambia con la apertura. Verificar la identidad bancaria
   -- permanente y el linaje de ambos auxiliares, además del saldo trasladado.
   WITH origins AS (
     SELECT e.*,e.detail#>'{payment,yearTransfer}' AS t,e.detail#>'{payment,bank}' AS bank,
       e.detail#>'{payment,paidMxn}' AS amount,o.ledger
     FROM public.rebuild_next_events e JOIN public.rebuild_next_openings o
       ON o.company_id=e.company_id AND o.previous_year=e.fiscal_year AND o.fiscal_year=yr
     WHERE e.company_id=co AND e.fiscal_year=yr-1 AND e.step='approve' AND e.kind='entry'
       AND e.detail#>>'{payment,yearTransfer,direction}'='out'
       AND (settled OR NOT EXISTS(SELECT FROM public.rebuild_next_events n WHERE n.company_id=co AND n.fiscal_year=yr
          AND n.step='approve' AND n.detail#>>'{payment,yearTransfer,packet}'=e.packet::text))
   ), incoming AS MATERIALIZED (SELECT * FROM public.rebuild_next_bank_catalog(co,yr)),
   inherited AS MATERIALIZED (SELECT x FROM jsonb_array_elements(public.rebuild_next_accounts(co,yr)) x),
   original AS MATERIALIZED (SELECT x FROM jsonb_array_elements(public.rebuild_next_accounts(co,yr-1)) x),
   previous_rows AS MATERIALIZED (SELECT x FROM public.rebuild_next_bank_evidence(co,yr-1) x)
   SELECT coalesce(jsonb_agg(jsonb_build_object('packet',s.packet,'reference',s.t->'reference',
     'amount',s.amount,'transit',a->'id','destination',b.account,'bankId',b.bank_id,'previous',b.previous,
     'sourceDate',s.bank->'date','sourceBankId',s.bank->'bankId') ORDER BY s.packet),'[]') INTO pending
   FROM origins s
   JOIN incoming b ON b.previous::text=s.t->>'previous' AND b.bank_id::text=s.t->>'bankId'
     AND b.bank_info->>'currency'='MXN' AND b.account::text<>s.t->>'destination'
   JOIN original p ON p.x->'account'=s.t->'transit'
   JOIN inherited i ON i.x->'previous'=p.x->'previous'
   JOIN jsonb_array_elements(s.ledger->'accounts') a ON a->'id'=i.x->'account'
     AND (a->>'initial_balance')::numeric=(s.amount#>>'{}')::numeric
     AND public.rebuild_transit_eligible(co,a||'{"initial_balance":0}'::jsonb)
   WHERE EXISTS(SELECT FROM previous_rows r WHERE r.x=s.bank)
     AND EXISTS(SELECT FROM public.rebuild_next_origin(co,yr-1) v
        WHERE v.ledger->>'book'=s.book::text)
     AND EXISTS(SELECT FROM public.rebuild_mixed_holds h WHERE h.scope='bank:'||co AND h.kind='line'
        AND h.k=s.bank->>'line' AND h.book=s.book AND h.packet=s.packet)
     AND EXISTS(SELECT FROM jsonb_array_elements(public.rebuild_documents(co,yr-1)) d WHERE d->>'id'=s.evidence::text
        AND d->>'digest'=s.support AND d->>'kind'='support' AND (d->>'month')::int=(yr-1)*100+12);
 END IF;
 RETURN jsonb_build_object('destinations',targets,'pending',pending);
END $$;

CREATE FUNCTION public.rebuild_year_transfer_frame(b jsonb,info jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 WITH v AS (SELECT info->>'direction'='in' AS arrives,abs((b->>'amount')::numeric)::numeric(15,2)::text AS amount)
 SELECT jsonb_build_object('date',b->'date','period',CASE WHEN arrives THEN 1 ELSE 12 END,
   'payment',jsonb_build_object('kind','transfer','bank',b,'items','[]'::jsonb,'yearTransfer',info,
     'incoming',arrives,'currency','MXN','amount',amount,'rate','1','paidMxn',amount,'fx','0.00'),
   'lines',jsonb_build_array(
    jsonb_build_object('account',b->'account','currency','MXN','rate','1','nominal',amount,
       'credit',CASE WHEN arrives THEN '0.00' ELSE amount END,'debit',CASE WHEN arrives THEN amount ELSE '0.00' END),
    jsonb_build_object('account',info->'transit','currency','MXN','rate','1','nominal',amount,
       'debit',CASE WHEN arrives THEN '0.00' ELSE amount END,'credit',CASE WHEN arrives THEN amount ELSE '0.00' END)))
 FROM v
$$;

CREATE FUNCTION public.rebuild_year_transfer_plan(co text,yr int,choice jsonb,available jsonb,portfolio jsonb,catalog jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE b jsonb; route jsonb; info jsonb; cmd jsonb:=choice->'yearTransfer'; ref text; incoming boolean;
BEGIN
 IF public.erp27_access(co)->>'bank' IS DISTINCT FROM 'true' THEN RAISE insufficient_privilege; END IF;
 IF choice-ARRAY['line','statement','version','yearTransfer']<>'{}'
   OR jsonb_typeof(cmd) IS DISTINCT FROM 'object' OR cmd->'confirmed' IS DISTINCT FROM 'true'
   OR coalesce(cmd->>'direction','') NOT IN ('out','in') THEN RAISE invalid_parameter_value; END IF;
 SELECT jsonb_agg(l)->0 INTO b FROM jsonb_array_elements(available) l WHERE l->'line'=choice->'line'
   HAVING count(*)=1 AND bool_and(l->'statement'=choice->'statement' AND l->'version'=choice->'version');
 IF b IS NULL OR choice->'statement' IS DISTINCT FROM b->'statement' OR choice->'version' IS DISTINCT FROM b->'version'
    THEN RAISE serialization_failure; END IF;
 incoming:=cmd->>'direction'='in';
 IF b->>'currency' IS DISTINCT FROM 'MXN' OR (b->>'amount')::numeric=0 OR abs((b->>'amount')::numeric)>=1e12
    OR ((b->>'amount')::numeric>0)<>incoming OR left(b->>'date',7)<>yr||(CASE WHEN incoming THEN '-01' ELSE '-12' END)
    OR NOT EXISTS(SELECT FROM jsonb_array_elements(catalog) a WHERE a->'id'=b->'account' AND a->'selectable'='false'
       AND a->>'code' ~ '^102([.-]|$)' AND a->>'currency'='MXN')
    THEN RAISE EXCEPTION 'Selecciona una salida de diciembre o un abono de enero en MXN.' USING ERRCODE='22023'; END IF;
 SELECT upper(btrim(l->>'reference')) INTO ref FROM public.erp27_bank_evidence e
   CROSS JOIN jsonb_array_elements(e.payload->'lines') l
   WHERE e.company_id=co AND e.statement_id=(b->>'statement')::uuid AND e.version=(b->>'version')::int
      AND lower(l->>'id')=b->>'line';
 IF ref IS NULL OR ref !~ '^[A-Z0-9][A-Z0-9._/-]{3,63}$'
   THEN RAISE EXCEPTION 'Se requiere un folio bancario comprobable de 4 a 64 caracteres.' USING ERRCODE='22023'; END IF;
 route:=public.rebuild_year_transfer_route(co,yr,false);
 IF incoming THEN
   IF cmd-ARRAY['confirmed','direction','packet']<>'{}' THEN RAISE invalid_parameter_value; END IF;
   SELECT jsonb_agg(v)->0 INTO info FROM jsonb_array_elements(route->'pending') v
     WHERE v->'packet'=cmd->'packet' AND v->'destination'=b->'account' AND v->'amount'=b->'amount'
       AND v->'bankId'=b->'bankId' AND v->'previous'=b->'previous' AND v->>'reference'=ref
       AND v->'sourceBankId'<>b->'bankId'
       AND EXISTS(SELECT FROM jsonb_array_elements(catalog) a WHERE a->'id'=v->'transit'
            AND a->'selectable'='true' AND a->>'currency'='MXN' AND (a->>'balance')::numeric=(b->>'amount')::numeric)
     HAVING count(*)=1;
 ELSE
   IF yr>=9998 OR cmd-ARRAY['confirmed','direction','destination','transit','reference']<>'{}'
      OR cmd->>'reference' IS DISTINCT FROM ref OR jsonb_typeof(cmd->'reference') IS DISTINCT FROM 'string'
      OR NOT EXISTS(SELECT FROM jsonb_array_elements(catalog) a WHERE a->'id'=cmd->'transit'
          AND a->'selectable'='true' AND a->'transitEligible'='true' AND (a->>'balance')::numeric=0)
      OR EXISTS(SELECT FROM public.rebuild_next_events e WHERE e.company_id=co AND e.fiscal_year=yr AND e.step='approve'
          AND e.detail#>>'{payment,yearTransfer,reference}'=ref)
      THEN RAISE invalid_parameter_value; END IF;
   SELECT jsonb_agg(jsonb_build_object('transit',cmd->'transit','reference',ref,'destination',v->'account',
         'bankId',v->'bankId','previous',v->'previous'))->0 INTO info
     FROM jsonb_array_elements(route->'destinations') v
     WHERE v->'account'=cmd->'destination' AND v->'account'<>b->'account' AND v->'previous'<>b->'previous'
       AND v->'bankId'<>b->'bankId' HAVING count(*)=1;
   IF EXISTS(SELECT FROM public.rebuild_next_bank_evidence(co,yr) m
       JOIN public.erp27_bank_evidence e ON e.statement_id=(m->>'statement')::uuid AND e.company_id=co
         AND e.version=(m->>'version')::int
       CROSS JOIN jsonb_array_elements(e.payload->'lines') l
       WHERE m->'account'=info->'destination' AND lower(l->>'id')=m->>'line'
          AND (m->>'amount')::numeric=-(b->>'amount')::numeric AND upper(btrim(l->>'reference'))=ref)
       THEN RAISE EXCEPTION 'El abono ya figura en este ejercicio. Usa el traspaso del mismo año.' USING ERRCODE='22023'; END IF;
 END IF;
 IF info IS NULL OR EXISTS(SELECT FROM jsonb_array_elements(portfolio) t WHERE t->'account'=info->'transit')
    THEN RAISE EXCEPTION 'Verifica el folio, el auxiliar en tránsito, las dos cuentas y el importe exacto en MXN.' USING ERRCODE='22023'; END IF;
 RETURN public.rebuild_year_transfer_frame(b,info||jsonb_build_object('direction',cmd->>'direction'));
END $$;

-- Una póliza por libro. El segundo uso de la misma salida no puede
-- liquidarse ni siquiera si llega otra línea bancaria de igual importe.
CREATE UNIQUE INDEX rebuild_year_transfer_receipt ON public.rebuild_next_events
 (company_id,(detail#>>'{payment,yearTransfer,packet}'))
 WHERE step='approve' AND detail#>>'{payment,yearTransfer,direction}'='in';

CREATE FUNCTION public.rebuild_year_transfer_valid(co text,yr int,pack uuid,d jsonb,m jsonb)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE info jsonb:=d#>'{payment,yearTransfer}'; b jsonb:=d#>'{payment,bank}'; expected jsonb;
 entry text:='next:'||pack; state jsonb:=public.rebuild_year_transfer_route(co,yr,true);
BEGIN
 IF d IS DISTINCT FROM public.rebuild_year_transfer_frame(b,info) OR b->>'currency'<>'MXN'
    OR b->>'date' NOT LIKE yr||'-%' OR (b->>'amount')::numeric=0
    OR NOT EXISTS(SELECT FROM public.erp27_bank_evidence e CROSS JOIN jsonb_array_elements(e.payload->'lines') l
       WHERE e.company_id=co AND e.statement_id=(b->>'statement')::uuid AND e.version=(b->>'version')::int
         AND lower(l->>'id')=b->>'line' AND upper(btrim(l->>'reference'))=info->>'reference')
    THEN RETURN false; END IF;
 IF info->>'direction'='in' THEN
   IF (b->>'amount')::numeric<=0 OR b->'amount'<>info->'amount' OR b->'account'<>info->'destination'
        OR b->'bankId'<>info->'bankId' OR b->'previous'<>info->'previous'
        OR NOT EXISTS(SELECT FROM jsonb_array_elements(state->'pending') p WHERE p=info-'direction')
        THEN RETURN false; END IF;
 ELSIF info->>'direction'='out' THEN
   IF (b->>'amount')::numeric>=0 OR NOT EXISTS(SELECT FROM jsonb_array_elements(state->'destinations') t
        WHERE t->'account'=info->'destination' AND t->'bankId'=info->'bankId' AND t->'previous'=info->'previous'
          AND b->'account'<>t->'account' AND b->'bankId'<>t->'bankId' AND b->'previous'<>t->'previous')
      OR NOT EXISTS(SELECT FROM public.rebuild_next_origin(co,yr) o
        CROSS JOIN jsonb_array_elements(public.rebuild_next_catalog(o.ledger)) a WHERE a->'id'=info->'transit'
         AND a->'selectable'='true' AND a->'transitEligible'='true') THEN RETURN false; END IF;
 ELSE RETURN false;
 END IF;
 SELECT jsonb_agg(jsonb_build_object('account_id',x->'account','poliza_id',entry,'source',entry||':'||n,
    'cargo',x->'debit','abono',x->'credit','polizas',jsonb_build_object('company_id',co,'ejercicio',yr,
      'periodo',d->'period','fecha',d->'date','origin','TRASPASO_PROPIO')) ORDER BY n) INTO expected
 FROM jsonb_array_elements(d->'lines') WITH ORDINALITY t(x,n);
 RETURN expected IS NOT DISTINCT FROM m AND (d->>'period')::int=extract(month FROM (b->>'date')::date);
EXCEPTION WHEN data_exception THEN RETURN false;
END $$;

CREATE FUNCTION public.rebuild_year_transfer_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
DECLARE co text:=NEW.company_id; yr int:=NEW.fiscal_year; item jsonb:=NEW.detail#>'{payment,yearTransfer}';
BEGIN
 IF NEW.step NOT IN ('prepare','approve') OR NEW.kind<>'entry' THEN RETURN NEW; END IF;
 -- Reservar el auxiliar hasta que se liquide el abono, incluso frente a
 -- asientos manuales que no llevan una línea bancaria.
 IF EXISTS(
   SELECT FROM public.rebuild_next_events v CROSS JOIN jsonb_array_elements(NEW.movements) l
   WHERE v.company_id=co AND v.fiscal_year=yr AND v.step='approve'
      AND v.detail#>>'{payment,yearTransfer,direction}'='out'
      AND v.detail#>'{payment,yearTransfer,transit}'=l->'account_id'
 ) THEN RAISE EXCEPTION 'Este auxiliar respalda una salida pendiente de enero.' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT FROM public.rebuild_next_events e WHERE e.company_id=co AND e.fiscal_year=yr-1
    AND e.step='approve' AND e.detail#>>'{payment,yearTransfer,direction}'='out'
    AND NOT EXISTS(SELECT FROM public.rebuild_next_events a WHERE a.company_id=co AND a.fiscal_year=yr
        AND a.step='approve' AND a.detail#>>'{payment,yearTransfer,packet}'=e.packet::text)) THEN
   -- La reserva debe funcionar también cuando este operador no puede consultar diciembre.
   IF EXISTS(
     WITH reserved AS (
       SELECT e.packet,e.detail#>'{payment,yearTransfer}' AS info,e.detail#>'{payment,paidMxn}' AS amount
       FROM public.rebuild_next_events e WHERE e.company_id=co AND e.fiscal_year=yr-1
         AND e.step='approve' AND e.detail#>>'{payment,yearTransfer,direction}'='out'
         AND item->>'packet' IS DISTINCT FROM e.packet::text
         AND NOT EXISTS(SELECT FROM public.rebuild_next_events a WHERE a.company_id=co AND a.fiscal_year=yr
           AND a.step='approve' AND a.detail#>>'{payment,yearTransfer,packet}'=e.packet::text)
     )
     SELECT FROM reserved p WHERE (
       EXISTS(SELECT FROM jsonb_array_elements(NEW.movements) m
         JOIN jsonb_array_elements(public.rebuild_next_accounts(co,yr)) t ON t->'account'=m->'account_id'
         JOIN jsonb_array_elements(public.rebuild_next_accounts(co,yr-1)) old_acct ON old_acct->'previous'=t->'previous'
         WHERE old_acct->'account'=p.info->'transit')
       OR EXISTS(SELECT FROM public.rebuild_mixed_holding(co,NULL,NEW.book,NEW.packet,NEW.detail) h
         JOIN public.erp27_bank_evidence b ON b.company_id=co AND b.payload->'bankId'=p.info->'bankId'
           AND b.starts BETWEEN make_date(yr,1,1) AND make_date(yr,1,31)
         CROSS JOIN jsonb_array_elements(b.payload->'lines') l WHERE h.kind='line' AND lower(l->>'id')=h.k
           AND upper(btrim(l->>'reference'))=p.info->>'reference' AND (l->>'amount')::numeric=(p.amount#>>'{}')::numeric)
     )
   ) THEN RAISE EXCEPTION 'Aplica el abono a la salida del ejercicio anterior.' USING ERRCODE='22023'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER rebuild_year_transfer_reserve BEFORE INSERT ON public.rebuild_next_events
 FOR EACH ROW EXECUTE FUNCTION public.rebuild_year_transfer_guard();

REVOKE ALL ON FUNCTION public.rebuild_year_transfer_route(text,int,boolean),
  public.rebuild_year_transfer_frame(jsonb,jsonb),public.rebuild_year_transfer_plan(text,int,jsonb,jsonb,jsonb,jsonb),
  public.rebuild_year_transfer_valid(text,int,uuid,jsonb,jsonb),public.rebuild_year_transfer_guard()
 FROM PUBLIC,anon,authenticated,authenticator,service_role;

DO $patch$
DECLARE rec record; fn regprocedure; src text;
BEGIN
 PERFORM set_config('search_path','public',true);
 FOR rec IN SELECT * FROM (VALUES
 ('rebuild_next_payment(text,int,jsonb,jsonb,jsonb,jsonb)',
   $o$  IF choice ? 'manifest' THEN$o$,
   $n$  IF choice ? 'yearTransfer' THEN
    RETURN public.rebuild_year_transfer_plan(co,yr,choice,available,portfolio,catalog);
  END IF;
  IF choice ? 'manifest' THEN$n$),
 ('rebuild_transfer_valid(text,int,uuid,jsonb,jsonb)',
   $o$ IF d#>'{payment,transit}' IS NOT NULL THEN$o$,
   $n$ IF d#>'{payment,yearTransfer}' IS NOT NULL THEN
   RETURN public.rebuild_year_transfer_valid(co,yr,pack,d,m);
 END IF;
 IF d#>'{payment,transit}' IS NOT NULL THEN$n$),
 ('rebuild_next_bank_state(text,int)',
   $o$WHERE CASE WHEN e.detail#>>'{payment,kind}'='transfer' THEN$o$,
   $n$WHERE CASE WHEN e.detail#>'{payment,yearTransfer}' IS NOT NULL THEN
       d.item IS DISTINCT FROM e.bank OR e.kind<>'entry' OR e.book::text IS DISTINCT FROM (SELECT ledger->>'book' FROM public.rebuild_next_origin(co,yr))
       OR jsonb_array_length(e.items) IS DISTINCT FROM 1
       OR NOT public.rebuild_year_transfer_valid(co,yr,e.packet,e.detail,e.movements)
       OR NOT EXISTS(SELECT FROM public.rebuild_mixed_holds h WHERE h.scope='bank:'||co AND h.book=e.book
             AND h.packet=e.packet AND h.kind='line' AND h.k=e.bank->>'line')
     WHEN e.detail#>>'{payment,kind}'='transfer' THEN$n$),
 ('exercise_next(text,int,text,jsonb)',
   $o$'digest',seal,'accounts',catalog$o$,
   $n$'yearTransfers',CASE WHEN see_bank AND enabled AND NOT closed
         THEN public.rebuild_year_transfer_route(p_company,p_year,false) ELSE '{"destinations":[],"pending":[]}'::jsonb END,
      'digest',seal,'accounts',catalog$n$),
 ('exercise_next(text,int,text,jsonb)',
   $o$moves:=public.rebuild_transfer_split(detail,moves);$o$,
   $n$moves:=public.rebuild_transfer_split(detail,moves);
        IF detail#>'{payment,yearTransfer}' IS NOT NULL THEN
          SELECT jsonb_agg(jsonb_set(row,'{polizas,fecha}',detail->'date') ORDER BY pos) INTO moves
          FROM jsonb_array_elements(moves) WITH ORDINALITY v(row,pos);
        END IF;$n$),
 ('rebuild_next_close_reasons(text,int,uuid,jsonb,jsonb,jsonb)',
   $o$RETURN to_jsonb(reasons);$o$,
   $n$IF EXISTS(SELECT FROM public.rebuild_next_events e WHERE e.company_id=co AND e.fiscal_year=yr-1
    AND e.step='approve' AND e.detail#>>'{payment,yearTransfer,direction}'='out'
    AND NOT EXISTS(SELECT FROM public.rebuild_next_events a WHERE a.company_id=co AND a.fiscal_year=yr
        AND a.step='approve' AND a.detail#>>'{payment,yearTransfer,packet}'=e.packet::text)) THEN
    reasons:=array_append(reasons,'Liquida cada salida en tránsito del ejercicio anterior con el abono de enero. Revisa ambos permisos y los comprobantes.');
 END IF;
 RETURN to_jsonb(reasons);$n$)
 ) t(sig,prev,next) LOOP
   fn:=('public.'||rec.sig)::regprocedure;
   src:=replace(pg_get_functiondef(fn),chr(13),'');
   IF cardinality(string_to_array(src,rec.prev))<>2 OR has_function_privilege('anon',fn,'EXECUTE')
     OR has_function_privilege('service_role',fn,'EXECUTE') OR has_function_privilege('authenticated',fn,'EXECUTE')<>(rec.sig LIKE 'exercise_%')
     THEN RAISE EXCEPTION 'Revisa el contrato del traspaso interanual en %',fn; END IF;
   EXECUTE replace(src,rec.prev,rec.next);
 END LOOP;
END $patch$;
NOTIFY pgrst,'reload schema';
