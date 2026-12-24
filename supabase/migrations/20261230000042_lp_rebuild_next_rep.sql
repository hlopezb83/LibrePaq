-- Aplicación de un REP del nuevo ejercicio contra cartera de la apertura.
-- La apertura trae cartera a tipo de cierre, pero los impuestos pendientes
-- siguen al valor histórico. No repetir la valuación reconocida al 31/12.
CREATE FUNCTION public.rebuild_next_rep_terms(co text,yr int,d public.cfdi_documents,portfolio jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $$
DECLARE
 data jsonb; raw jsonb; part jsonb; carry jsonb; original jsonb; alloc jsonb; invoice public.cfdi_documents;
 dt date; incoming boolean; side int; applied numeric; due numeric; prior_mxn numeric; book_amount numeric;
 paid_rate numeric; closing_rate numeric; historical_rate numeric; historical numeric; paid numeric;
 vat numeric; held numeric; old_vat numeric; old_held numeric; change numeric; recognized numeric;
 items jsonb:='[]'; entries jsonb:='[]'; gain numeric:=0; loss numeric:=0; vat_sum numeric:=0; held_sum numeric:=0;
BEGIN
 IF d.company_id IS DISTINCT FROM co OR d.tipo_comprobante IS DISTINCT FROM 'P' OR d.is_foreign_no_cfdi
    OR d.status_sat IS DISTINCT FROM 'VIGENTE' OR d.direction NOT IN ('EMITIDO','RECIBIDO') OR d.poliza_id IS NOT NULL
    OR d.tipo_cambio_invalido OR d.uuid !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    OR extract(year FROM public.rebuild_doc_day(d)) IS DISTINCT FROM yr
    OR EXISTS(SELECT FROM public.lc_rep_applications a WHERE a.company_id=co AND upper(a.rep_uuid)=upper(d.uuid))
    OR EXISTS(SELECT FROM public.polizas j WHERE j.company_id=co AND (upper(j.cfdi_uuid)=upper(d.uuid)
       OR EXISTS(SELECT FROM public.poliza_movements m WHERE m.poliza_id=j.id AND upper(m.cfdi_uuid)=upper(d.uuid))))
    THEN RAISE EXCEPTION 'Comprueba que el REP esté vigente, en este ejercicio y sin póliza previa.' USING ERRCODE='22023'; END IF;
 data:=public.rebuild_receipt_data(d);
 dt:=(data->>'date')::date; incoming:=d.direction='EMITIDO'; side:=CASE WHEN incoming THEN 1 ELSE -1 END;
 paid_rate:=(data->>'rate')::numeric;
 IF data IS NULL OR extract(year FROM dt) IS DISTINCT FROM yr OR NOT EXISTS(SELECT FROM public.companies c
   WHERE c.id=co AND upper(btrim(c.rfc))=upper(CASE WHEN incoming THEN d.emisor_rfc ELSE d.receptor_rfc END))
   THEN RAISE EXCEPTION 'Revisa el REP 2.0, sus impuestos, RFC, divisa y fecha de pago.' USING ERRCODE='22023'; END IF;
 -- El lector de un solo DR devuelve los campos al nivel del pago.
 raw:=coalesce(data->'items',jsonb_build_array(data||jsonb_build_object('amount',data->'nominal','retained',data->'withheldVat')));
 FOR part IN SELECT x FROM jsonb_array_elements(raw) x LOOP
   SELECT x INTO carry FROM jsonb_array_elements(portfolio) x WHERE upper(x->>'invoice')=part->>'invoice';
   IF NOT FOUND OR carry->'foreign' IS DISTINCT FROM 'false'::jsonb
     OR carry->>'currency' IS DISTINCT FROM data->>'currency' OR carry->>'direction' IS DISTINCT FROM d.direction
     OR (carry->>'lastDate')::date>dt OR (carry->>'partial')::int+1 IS DISTINCT FROM (part->>'partial')::int
     OR (carry->>'balance')::numeric IS DISTINCT FROM (part->>'before')::numeric
     THEN RAISE EXCEPTION 'El REP no coincide con una factura pendiente de la apertura o con su última parcialidad.'
         USING ERRCODE='22023'; END IF;
   original:=public.rebuild_next_original(co,yr,carry->>'invoice');
   SELECT * INTO invoice FROM public.cfdi_documents f WHERE f.company_id=co AND f.id=original#>>'{detail,source,id}';
   IF NOT FOUND OR invoice.is_foreign_no_cfdi OR invoice.tipo_comprobante<>'I' OR invoice.metodo_pago IS DISTINCT FROM 'PPD'
      OR invoice.status_sat IS DISTINCT FROM 'VIGENTE' OR public.rebuild_doc_digest(invoice) IS DISTINCT FROM original#>>'{detail,source,hash}'
      OR upper(invoice.uuid) IS DISTINCT FROM part->>'invoice' OR invoice.moneda IS DISTINCT FROM data->>'currency'
      OR invoice.direction IS DISTINCT FROM d.direction OR upper(invoice.emisor_rfc)<>upper(d.emisor_rfc)
      OR upper(invoice.receptor_rfc)<>upper(d.receptor_rfc) OR coalesce(invoice.isr_retenido,0)<>0
      THEN RAISE EXCEPTION 'Verifica el origen, RFC, divisa y vigencia de la factura de la apertura.' USING ERRCODE='22023'; END IF;
   due:=(carry->>'balance')::numeric; applied:=(part->>'amount')::numeric;
   historical_rate:=(original#>>'{detail,rate}')::numeric; closing_rate:=(carry->>'closingRate')::numeric;
   -- Prorrateo respecto de todo el ejercicio de la factura, incluidas las
   -- parcialidades y notas previas al cierre y los pagos del nuevo año.
   alloc:=public.rebuild_allocation(original||jsonb_build_object('balance',due::text),applied);
   historical:=(alloc#>>'{1,mxn}')::numeric; paid:=round(applied*paid_rate,2);
   prior_mxn:=(carry->>'bookBalance')::numeric;
   book_amount:=prior_mxn-round((due-applied)*closing_rate,2);
   IF NOT coalesce(alloc#>>'{1,account}'=carry->>'account' AND closing_rate>0 AND closing_rate<=999999
      AND closing_rate=round(closing_rate,8) AND (invoice.moneda='USD' OR closing_rate=1)
      AND prior_mxn=round(due*closing_rate,2) AND book_amount=round(applied*closing_rate,2)
      AND book_amount>0 AND book_amount<=prior_mxn AND (book_amount=prior_mxn)=(applied=due)
      AND paid>0 AND (part->>'after')::numeric=due-applied,false)
      OR EXISTS(SELECT FROM jsonb_array_elements(alloc) x WHERE (x->>'mxn')::numeric<=0
          OR (x->>'mxn')::numeric IS DISTINCT FROM round((x->>'nominal')::numeric*historical_rate,2))
      THEN RAISE EXCEPTION 'Revisa el saldo de apertura y el redondeo de la cartera antes de aplicar el REP.'
        USING ERRCODE='22023'; END IF;
   vat:=round((part->>'vat')::numeric*paid_rate,2); held:=round((part->>'retained')::numeric*paid_rate,2);
   old_vat:=coalesce((alloc#>>'{2,mxn}')::numeric,0); old_held:=coalesce((alloc#>>'{3,mxn}')::numeric,0);
   IF jsonb_array_length(alloc)<>2+(vat>0)::int+(held>0)::int
     OR (coalesce(invoice.iva_trasladado,0)>0)<>(vat>0) OR (coalesce(invoice.iva_retenido,0)>0)<>(held>0)
     OR (alloc#>>'{0,nominal}')::numeric IS DISTINCT FROM (part->>'base')::numeric
     OR (vat>0 AND (alloc#>>'{2,nominal}')::numeric IS DISTINCT FROM (part->>'vat')::numeric)
     OR (held>0 AND (alloc#>>'{3,nominal}')::numeric IS DISTINCT FROM (part->>'retained')::numeric)
     OR historical IS DISTINCT FROM (alloc#>>'{0,mxn}')::numeric+old_vat-old_held
     OR paid<>round((part->>'base')::numeric*paid_rate,2)+vat-held
     THEN RAISE EXCEPTION 'El desglose de impuestos del REP no reproduce al centavo la factura de origen.'
       USING ERRCODE='22023'; END IF;
   -- Ejemplo: cartera de 112 USD a 18, valuada a 19 y cobrada a 20, IVA 16
   -- y retención 4. La ganancia total de 200 ya incluye 112 al cierre. En
   -- el nuevo ejercicio sólo corresponden 88, liberando el IVA a 18.
   recognized:=side*(book_amount-historical);
   change:=side*(paid-vat+held-historical+old_vat-old_held)-recognized;
   gain:=gain+greatest(change,0); loss:=loss+greatest(-change,0);
   vat_sum:=vat_sum+vat; held_sum:=held_sum+held;
   entries:=entries||jsonb_build_array(jsonb_build_object('account',carry->'account','net',-side*book_amount,
      'nominal',applied,'rate',closing_rate));
   IF old_vat>0 THEN entries:=entries||jsonb_build_array(
      jsonb_build_object('account',alloc#>'{2,account}','net',side*old_vat)); END IF;
   IF old_held>0 THEN entries:=entries||jsonb_build_array(
      jsonb_build_object('account',alloc#>'{3,account}','net',-side*old_held)); END IF;
   items:=items||jsonb_build_array(jsonb_build_object('invoice',invoice.uuid,'amount',applied::text,
     'before',part->>'before','after',part->>'after','partial',part->'partial',
     'bookAmount',book_amount::text,'bookRate',trim_scale(closing_rate)::text,'paidMxn',paid::text,
     'historicalAmount',historical::text,'historicalRate',trim_scale(historical_rate)::text,
     'fx',change::text,'vat',vat::text,'withheldVat',held::text,'bookVat',old_vat::text,'bookWithheldVat',old_held::text));
 END LOOP;
 IF vat_sum IS DISTINCT FROM (data->>'vatMxn')::numeric OR held_sum IS DISTINCT FROM (data->>'withheldVatMxn')::numeric THEN
   RAISE EXCEPTION 'El IVA de las aplicaciones no concuerda con el total del pago.' USING ERRCODE='22023'; END IF;
 RETURN jsonb_build_object('info',jsonb_build_object('id',d.id,'uuid',d.uuid,'folio',coalesce(d.folio,''),
      'name',CASE WHEN incoming THEN d.receptor_nombre ELSE d.emisor_nombre END,'date',dt,'currency',data->'currency',
      'amount',data->>'nominal','rate',data->>'rate','incoming',incoming),
    'items',items,'entries',entries,'gain',gain,'loss',loss,'paidMxn',data->>'mxn','vat',vat_sum,'held',held_sum);
END $$;
REVOKE ALL ON FUNCTION public.rebuild_next_rep_terms(text,int,public.cfdi_documents,jsonb)
 FROM PUBLIC,anon,authenticated,authenticator,service_role;

-- Tanto el identificador ADD como el UUID fiscal se consumen una sola vez.
CREATE UNIQUE INDEX rebuild_next_rep_once ON public.rebuild_next_events(company_id,upper(detail#>>'{payment,rep,uuid}'))
 WHERE step='approve' AND detail#>>'{payment,kind}'='rep';
CREATE UNIQUE INDEX rebuild_next_rep_document ON public.rebuild_next_events(company_id,(detail#>>'{payment,rep,id}'))
 WHERE step='approve' AND detail#>>'{payment,kind}'='rep';

CREATE FUNCTION public.rebuild_next_rep_changed(co text,yr int) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS(SELECT FROM public.rebuild_next_events e LEFT JOIN public.cfdi_documents d
   ON d.company_id=e.company_id AND d.id=e.detail#>>'{payment,rep,id}'
   WHERE e.company_id=co AND e.fiscal_year=yr AND e.step='approve' AND e.detail#>>'{payment,kind}'='rep'
     AND (d.id IS NULL OR d.status_sat IS DISTINCT FROM 'VIGENTE' OR d.poliza_id IS NOT NULL
       OR d.uuid IS DISTINCT FROM e.detail#>>'{payment,rep,uuid}'
       OR public.rebuild_doc_digest(d) IS DISTINCT FROM e.detail#>>'{payment,rep,hash}'
       OR EXISTS(SELECT FROM public.lc_rep_applications a WHERE a.company_id=co AND upper(a.rep_uuid)=upper(d.uuid))
       OR EXISTS(SELECT FROM public.polizas j WHERE j.company_id=co AND (upper(j.cfdi_uuid)=upper(d.uuid)
          OR EXISTS(SELECT FROM public.poliza_movements m WHERE m.poliza_id=j.id AND upper(m.cfdi_uuid)=upper(d.uuid))))))
$$;

CREATE FUNCTION public.rebuild_next_rep_choices(co text,yr int) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $$
DECLARE d public.cfdi_documents; portfolio jsonb:=public.rebuild_next_portfolio(co,yr); options jsonb:='[]'; terms jsonb;
BEGIN
 IF portfolio='[]' OR public.rebuild_next_rep_changed(co,yr) THEN RETURN options; END IF;
 FOR d IN SELECT c.* FROM public.cfdi_documents c WHERE c.company_id=co AND c.tipo_comprobante='P'
    AND c.status_sat='VIGENTE' AND c.poliza_id IS NULL AND extract(year FROM public.rebuild_doc_day(c))=yr
    AND NOT EXISTS(SELECT FROM public.rebuild_next_events e WHERE e.company_id=co AND e.step='approve'
      AND e.detail#>>'{payment,kind}'='rep' AND (e.detail#>>'{payment,rep,id}'=c.id
        OR upper(e.detail#>>'{payment,rep,uuid}')=upper(c.uuid)))
    ORDER BY c.fecha_pago,c.id LOOP
   BEGIN
     terms:=public.rebuild_next_rep_terms(co,yr,d,portfolio);
     options:=options||jsonb_build_array(terms->'info');
   EXCEPTION WHEN invalid_parameter_value THEN
     -- Los REP fuera de alcance y las parcialidades futuras no son elegibles.
     CONTINUE;
   END;
 END LOOP;
 RETURN options;
END $$;
REVOKE ALL ON FUNCTION public.rebuild_next_rep_choices(text,int),public.rebuild_next_rep_changed(text,int)
 FROM PUBLIC,anon,authenticated,authenticator,service_role;

-- Calcular desde la apertura y la evidencia vigentes tanto al preparar como al
-- aprobar. El cliente nunca proporciona importes, tipos de cambio ni auxiliares.
CREATE FUNCTION public.rebuild_next_rep_plan(co text,yr int,rep_id text,bank jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $$
DECLARE
 d public.cfdi_documents; terms jsonb; info jsonb; dt date; incoming boolean; side int; accounts jsonb;
 raw_entries jsonb; lines jsonb:='[]'; line jsonb; item record; grouped record; target text;
 paid numeric; vat numeric; held numeric; gain numeric; loss numeric; nominal numeric; fx numeric; balance numeric:=0;
BEGIN
 SELECT * INTO d FROM public.cfdi_documents c WHERE c.company_id=co AND c.id=rep_id;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 IF public.rebuild_next_rep_changed(co,yr) OR EXISTS(SELECT FROM public.rebuild_next_events e
      WHERE e.company_id=co AND e.step='approve' AND e.detail#>>'{payment,kind}'='rep'
      AND (e.detail#>>'{payment,rep,id}'=d.id OR upper(e.detail#>>'{payment,rep,uuid}')=upper(d.uuid)))
    THEN RAISE EXCEPTION 'El REP ya se utilizó o hay pagos aprobados que requieren revisión.' USING ERRCODE='22023'; END IF;
 terms:=public.rebuild_next_rep_terms(co,yr,d,public.rebuild_next_portfolio(co,yr));
 info:=terms->'info'; dt:=(info->>'date')::date; incoming:=(info->>'incoming')::boolean;
 side:=CASE WHEN incoming THEN 1 ELSE -1 END;
 paid:=(terms->>'paidMxn')::numeric; vat:=(terms->>'vat')::numeric; held:=(terms->>'held')::numeric;
 gain:=(terms->>'gain')::numeric; loss:=(terms->>'loss')::numeric;
 IF NOT EXISTS(SELECT FROM jsonb_array_elements(public.rebuild_next_bank_lines(co,yr)) verified WHERE verified=bank)
    OR bank->'currency' IS DISTINCT FROM info->'currency' OR bank->'date' IS DISTINCT FROM info->'date'
    OR (bank->>'amount')::numeric IS DISTINCT FROM side*(info->>'amount')::numeric
    THEN RAISE EXCEPTION 'Comprueba el estado vigente, la fecha, divisa, sentido e importe de la transferencia.'
      USING ERRCODE='22023'; END IF;
 SELECT ledger->'accounts' INTO STRICT accounts FROM public.rebuild_next_origin(co,yr);
 raw_entries:=jsonb_build_array(jsonb_build_object('account',bank->'account','net',side*paid,
   'nominal',info->'amount','rate',info->'rate'))||(terms->'entries');
 -- La retención de la compra queda pendiente de entero. Una pérdida no se
 -- oculta con la utilidad de otra factura incluida en el mismo REP.
 FOR item IN SELECT * FROM (VALUES
    (CASE WHEN incoming THEN '208-01-001' ELSE '118-01-001' END,CASE WHEN incoming THEN '208.01' ELSE '118.01' END,
      CASE WHEN incoming THEN 'PASIVO' ELSE 'ACTIVO' END,CASE WHEN incoming THEN -vat ELSE vat-held END),
    ('119-01-002','119.01','ACTIVO',CASE WHEN NOT incoming THEN held ELSE 0 END),
    (CASE WHEN incoming THEN '113-01-002' ELSE '216-01-002' END,CASE WHEN incoming THEN '113.01' ELSE '216.10' END,
      CASE WHEN incoming THEN 'ACTIVO' ELSE 'PASIVO' END,side*held),
    ('702-01-001','702.01','INGRESOS',-gain),('701-01-001','701.01','GASTOS',loss)
   ) t(code,grp,category,pesos) WHERE pesos<>0 LOOP
   SELECT min(a->>'id') INTO target FROM jsonb_array_elements(accounts) a
     WHERE a->>'company_id'=co AND a->'is_affectable'='true' AND a->>'currency'='MXN'
       AND a->>'code'=item.code AND a->>'sat_group_code'=item.grp AND a->>'type'=item.category
       AND a->>'nature'=CASE WHEN item.pesos>0 THEN 'DEUDORA' ELSE 'ACREEDORA' END
     HAVING count(*)=1;
   IF target IS NULL THEN RAISE EXCEPTION 'Revisa el auxiliar de impuestos o diferencia cambiaria %.',item.code
      USING ERRCODE='22023'; END IF;
   raw_entries:=raw_entries||jsonb_build_array(jsonb_build_object('account',target,'net',item.pesos));
 END LOOP;
 FOR grouped IN SELECT x->>'account' AS account,sum((x->>'net')::numeric) AS net,
     sum((x->>'nominal')::numeric) AS nominal,min((x->>'rate')::numeric) AS rate,
     count(DISTINCT sign((x->>'net')::numeric)) AS signs,count(DISTINCT x->>'rate') AS rates,
     count(DISTINCT (x ? 'nominal')) AS kinds
   FROM jsonb_array_elements(raw_entries) WITH ORDINALITY t(x,pos)
   GROUP BY x->>'account' ORDER BY min(pos) LOOP
   SELECT a INTO line FROM jsonb_array_elements(accounts) a
      WHERE a->>'id'=grouped.account AND a->>'company_id'=co AND a->'is_affectable'='true';
   IF NOT FOUND OR grouped.signs<>1 OR grouped.rates>1 OR grouped.kinds<>1 OR grouped.net=0
     OR abs(grouped.net)>9999999999999.99 OR grouped.account IS NULL
     OR line->>'currency' IS DISTINCT FROM (CASE WHEN grouped.nominal IS NULL THEN 'MXN' ELSE info->>'currency' END)
     OR (line->>'sat_group_code' ~ '^102([.-]|$)') IS DISTINCT FROM (grouped.account=bank->>'account')
     THEN RAISE EXCEPTION 'Revisa el auxiliar, divisa e importe de cada partida de la apertura.' USING ERRCODE='22023'; END IF;
   nominal:=coalesce(grouped.nominal,abs(grouped.net)); fx:=coalesce(grouped.rate,1);
   IF round(nominal*fx,2)<>abs(grouped.net) THEN
     RAISE EXCEPTION 'No se pudo consolidar el auxiliar sin perder centavos.' USING ERRCODE='22023'; END IF;
   lines:=lines||jsonb_build_array(jsonb_build_object('account',grouped.account,'currency',line->'currency',
      'nominal',nominal::text,'rate',trim_scale(fx)::text,'debit',greatest(0,grouped.net)::text,
      'credit',greatest(0,-grouped.net)::text));
   balance:=balance+grouped.net;
 END LOOP;
 IF balance<>0 OR jsonb_array_length(lines) NOT BETWEEN 2 AND 100 THEN RAISE invalid_parameter_value; END IF;
 RETURN jsonb_build_object('date',dt,'period',extract(month FROM dt)::int,'lines',lines,
   'payment',jsonb_build_object('kind','rep','bank',bank,'rep',jsonb_build_object(
      'id',d.id,'uuid',d.uuid,'hash',public.rebuild_doc_digest(d),'name',info->'name','folio',info->'folio'),
     'incoming',incoming,'currency',info->'currency','amount',info->'amount','rate',info->'rate',
     'paidMxn',paid::text,'fx',(gain-loss)::text,'items',terms->'items'));
END $$;
REVOKE ALL ON FUNCTION public.rebuild_next_rep_plan(text,int,text,jsonb)
 FROM PUBLIC,anon,authenticated,authenticator,service_role;
