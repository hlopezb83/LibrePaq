-- Un renglón ya conciliado genera un solo traspaso, incluso después de recuperar
-- el ejercicio en C. Los borradores y rechazos no consumen el renglón.
CREATE UNIQUE INDEX rebuild_settlement_line_once ON public.rebuild_post_events
 (run_id,(detail#>>'{settlement,line}'))
 WHERE step='approve' AND detail#>>'{settlement,line}' IS NOT NULL;

-- Solo REP 2.0 con un pago y un documento. Los saldos y los impuestos provienen
-- del XML y deben coincidir con la proyección del ADD. Leer XML sin DTD ni
-- entidades. Las variantes no cubiertas quedan fuera de la propuesta.
CREATE FUNCTION public.rebuild_receipt_data(doc public.cfdi_documents) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $$
DECLARE
 x record; dr jsonb; day_paid date; fx numeric; vat numeric; retained numeric;
BEGIN
 IF doc.tipo_comprobante='I' AND doc.metodo_pago='PUE' THEN
   RETURN jsonb_build_object('date',public.rebuild_doc_day(doc),'currency',doc.moneda,'rate',coalesce(doc.tipo_cambio,1),
     'nominal',doc.total,'mxn',round(doc.total*coalesce(doc.tipo_cambio,1),2));
 END IF;
 IF doc.tipo_comprobante IS DISTINCT FROM 'P' OR doc.is_foreign_no_cfdi OR doc.xml_raw IS NULL
    OR octet_length(doc.xml_raw)>5242880 OR doc.xml_raw ~* '<![[:space:]]*(DOCTYPE|ENTITY)'
    OR jsonb_typeof(doc.related_docs) IS DISTINCT FROM 'array' OR NOT xml_is_well_formed_document(doc.xml_raw)
    THEN RETURN NULL; END IF;
 IF jsonb_array_length(doc.related_docs)<>1 THEN RETURN NULL; END IF;
 dr:=doc.related_docs->0;
 SELECT * INTO x FROM XMLTABLE(
    XMLNAMESPACES('http://www.sat.gob.mx/cfd/4' AS c, 'http://www.sat.gob.mx/Pagos20' AS p,
        'http://www.sat.gob.mx/TimbreFiscalDigital' AS t),
    '/c:Comprobante[@TipoDeComprobante="P" and @Version="4.0" and @Moneda="XXX" and @Total=0 and @SubTotal=0
       and count(c:Complemento)=1 and count(c:Complemento/t:TimbreFiscalDigital)=1
       and count(c:Complemento/p:Pagos)=1 and count(c:Emisor)=1 and count(c:Receptor)=1]
     /c:Complemento/p:Pagos[@Version="2.0" and count(p:Pago)=1 and count(p:Totales)=1]
     /p:Pago[count(p:DoctoRelacionado)=1 and count(p:ImpuestosP)<=1]
     /p:DoctoRelacionado[count(p:ImpuestosDR)<=1]'
    PASSING XMLPARSE(DOCUMENT doc.xml_raw)
    COLUMNS
      signer text PATH '../../../t:TimbreFiscalDigital/@UUID',
      sender text PATH '../../../../c:Emisor/@Rfc', recipient text PATH '../../../../c:Receptor/@Rfc',
      day_time text PATH '../@FechaPago', method text PATH '../@FormaDePagoP',
      currency text PATH '../@MonedaP', rate numeric PATH '../@TipoCambioP', paid numeric PATH '../@Monto',
      invoice text PATH '@IdDocumento', dr_currency text PATH '@MonedaDR', equivalence numeric PATH '@EquivalenciaDR',
      installment int PATH '@NumParcialidad', prior numeric PATH '@ImpSaldoAnt', amount numeric PATH '@ImpPagado',
      outstanding numeric PATH '@ImpSaldoInsoluto', tax_type text PATH '@ObjetoImpDR',
      total numeric PATH '../../p:Totales/@MontoTotalPagos',
      vat_base numeric PATH '../../p:Totales/@TotalTrasladosBaseIVA16',
      vat_mxn numeric PATH '../../p:Totales/@TotalTrasladosImpuestoIVA16',
      retained_mxn numeric PATH '../../p:Totales/@TotalRetencionesIVA',
      attr_count int PATH 'count(../../p:Totales/@*)',
      dr_count int PATH 'count(p:ImpuestosDR/*/*)',
      pay_count int PATH 'count(../p:ImpuestosP/*/*)',
      dr_base numeric PATH 'p:ImpuestosDR/p:TrasladosDR/p:TrasladoDR[@ImpuestoDR="002" and @TipoFactorDR="Tasa" and @TasaOCuotaDR=0.16]/@BaseDR',
      dr_vat numeric PATH 'p:ImpuestosDR/p:TrasladosDR/p:TrasladoDR/@ImporteDR',
      pay_base numeric PATH '../p:ImpuestosP/p:TrasladosP/p:TrasladoP[@ImpuestoP="002" and @TipoFactorP="Tasa" and @TasaOCuotaP=0.16]/@BaseP',
      pay_vat numeric PATH '../p:ImpuestosP/p:TrasladosP/p:TrasladoP/@ImporteP',
      dr_retained numeric PATH 'p:ImpuestosDR/p:RetencionesDR/p:RetencionDR[@ImpuestoDR="002" and @TipoFactorDR="Tasa"]/@ImporteDR',
      dr_retained_base numeric PATH 'p:ImpuestosDR/p:RetencionesDR/p:RetencionDR/@BaseDR',
      dr_retained_rate numeric PATH 'p:ImpuestosDR/p:RetencionesDR/p:RetencionDR/@TasaOCuotaDR',
      pay_retained numeric PATH '../p:ImpuestosP/p:RetencionesP/p:RetencionP[@ImpuestoP="002"]/@ImporteP'
 ) rep;
 IF NOT FOUND THEN RETURN NULL; END IF;
 day_paid:=x.day_time::timestamp::date;
 fx:=coalesce(x.rate,CASE WHEN x.currency='MXN' THEN 1 END);
 vat:=coalesce(x.dr_vat,0); retained:=coalesce(x.dr_retained,0);
 IF NOT coalesce(
   upper(x.signer)=upper(doc.uuid) AND upper(x.sender)=upper(doc.emisor_rfc) AND upper(x.recipient)=upper(doc.receptor_rfc)
   AND x.invoice ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
   AND upper(x.invoice)=upper(doc.uuid_relacionado) AND upper(x.invoice)=upper(dr->>'idDocumento')
   AND x.day_time ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}$'
   AND day_paid::text=doc.fecha_pago AND day_paid::text=dr->>'fechaPago' AND day_paid<=public.rebuild_doc_day(doc)
   AND x.method='03' AND x.currency IN ('MXN','USD') AND x.currency=x.dr_currency AND x.dr_currency=dr->>'monedaDr'
   AND coalesce(x.equivalence,1)=1 AND coalesce((dr->>'equivalenciaDr')::numeric,1)=1
   AND coalesce(dr->>'pagoMoneda','MXN')=x.currency AND coalesce((dr->>'pagoTipoCambio')::numeric,1)=fx
   AND (x.currency='USD' OR fx=1) AND fx>0 AND fx<=999999 AND fx=round(fx,8)
   AND NOT coalesce((dr->>'saldoInsolutoInconsistente')::boolean,false) AND NOT coalesce((dr->>'equivalenciaDrInvalida')::boolean,false)
   AND x.installment>0 AND x.installment=(dr->>'numParcialidad')::integer
   AND x.prior=(dr->>'impSaldoAnt')::numeric AND x.outstanding=(dr->>'impSaldoInsoluto')::numeric
   AND x.amount=(dr->>'impPagado')::numeric AND x.amount=x.paid AND x.amount>0 AND x.amount=round(x.amount,2)
   AND x.prior<=9999999999999.99 AND x.prior=round(x.prior,2) AND x.prior-x.amount=x.outstanding AND x.outstanding>=0
   AND x.total=round(x.amount*fx,2) AND x.total>0 AND x.total<=9999999999999.99
   AND doc.total IN (0,x.total) AND coalesce(doc.moneda,'MXN') IN ('MXN','XXX') AND coalesce(doc.tipo_cambio,1)=1
   AND ((doc.total=0 AND coalesce(doc.iva_trasladado,0)=0 AND coalesce(doc.iva_retenido,0)=0)
     OR (coalesce(doc.iva_trasladado,0)=coalesce(x.vat_mxn,0) AND coalesce(doc.iva_retenido,0)=coalesce(x.retained_mxn,0)))
   AND coalesce(doc.isr_retenido,0)=0 AND coalesce(doc.ieps_retenido,0)=0 AND coalesce(doc.ieps_trasladado,0)=0
   AND coalesce(doc.iva_8,0)=0 AND coalesce(doc.base_iva_8,0)=0
   AND x.dr_count=x.pay_count AND x.dr_count=(vat>0)::int+(retained>0)::int
   AND x.attr_count=1+2*(vat>0)::int+(retained>0)::int
   AND ((vat=0 AND x.tax_type='01') OR
     (vat>0 AND x.tax_type='02' AND x.dr_base>0 AND x.dr_base=x.pay_base AND vat=round(x.dr_base*0.16,2)
       AND vat=x.pay_vat AND x.vat_mxn=round(vat*fx,2) AND x.vat_base=round(x.dr_base*fx,2)
       AND x.amount=x.dr_base+vat-retained))
   AND (retained=0 OR (retained>0 AND retained<=vat AND x.dr_retained_base=x.dr_base
       AND retained=round(x.dr_retained_base*x.dr_retained_rate,2) AND retained=x.pay_retained
       AND x.retained_mxn=round(retained*fx,2))),false)
   THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('date',day_paid,'currency',x.currency,'rate',trim_scale(fx),'nominal',round(x.amount,2),'mxn',round(x.total,2),
    'invoice',upper(x.invoice),'partial',x.installment,'before',round(x.prior,2),'after',round(x.outstanding,2),
    'base',coalesce(x.dr_base,x.amount),'vat',vat,'withheldVat',retained,
    'vatMxn',round(coalesce(x.vat_mxn,0),2),'withheldVatMxn',round(coalesce(x.retained_mxn,0),2));
EXCEPTION WHEN data_exception OR cardinality_violation THEN RETURN NULL;
END $$;

-- Para un pago PUE o un REP, el efectivo ya está en el diario. Exigimos una
-- aplicación completa contra un auxiliar explícito de importes sin identificar.
-- C hereda las conciliaciones de B solo si su banco corresponde al del estado.
CREATE FUNCTION public.rebuild_receipt_candidates(r public.rebuild_runs,bk uuid,doc public.cfdi_documents)
RETURNS SETOF jsonb LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $$
DECLARE
 data jsonb; incoming boolean:=doc.direction='EMITIDO'; b uuid; today date;
BEGIN
 IF doc.company_id IS DISTINCT FROM r.company_id OR public.rebuild_doc_day(doc) IS NULL OR
   extract(year FROM public.rebuild_doc_day(doc))<>r.fiscal_year OR doc.status_sat IS DISTINCT FROM 'VIGENTE'
   OR doc.poliza_id IS NOT NULL OR doc.tipo_cambio_invalido OR doc.direction NOT IN ('EMITIDO','RECIBIDO')
   OR doc.uuid IS NULL OR EXISTS(SELECT FROM public.rebuild_post_events e WHERE e.run_id=r.id AND e.step='approve'
      AND (e.detail#>>'{source,id}'=doc.id OR upper(e.detail#>>'{source,uuid}')=upper(doc.uuid)))
   OR EXISTS(SELECT FROM public.lc_rep_applications a WHERE a.company_id=r.company_id AND upper(a.rep_uuid)=upper(doc.uuid))
   OR EXISTS(SELECT FROM public.polizas j WHERE j.company_id=r.company_id AND upper(j.cfdi_uuid)=upper(doc.uuid))
   OR EXISTS(SELECT FROM public.poliza_movements m JOIN public.polizas j ON j.id=m.poliza_id
       WHERE j.company_id=r.company_id AND upper(m.cfdi_uuid)=upper(doc.uuid))
    THEN RETURN; END IF;
 data:=public.rebuild_receipt_data(doc); today:=(data->>'date')::date;
 IF data IS NULL OR extract(year FROM today) IS DISTINCT FROM r.fiscal_year THEN RETURN; END IF;
 SELECT id INTO b FROM public.rebuild_books WHERE run_id=r.id AND kind='draft';
 IF b IS NULL OR NOT EXISTS(SELECT FROM public.rebuild_books WHERE run_id=r.id AND id=bk AND kind IN ('draft','recovery'))
   THEN RETURN; END IF;
 RETURN QUERY
 SELECT jsonb_build_object('line',l.id,'clearing',c.source_id,'account',a.id,'journal',j.source_id,
   'statement',o.statement_id,'version',o.version,'support',l.evidence,'date',l.value_date,'currency',bank.currency,
   'nominal',p.nominal::text,'rate',p.rate::text,'mxn',p.mxn::text,
   'label',concat_ws(' · ',bank.bank_source->>'bank','•••• '||(bank.bank_source->>'last4'),l.value_date,
      l.amount::text||' '||bank.currency,'Folio '||(j.original->>'folio'),a.code,
      left(coalesce(src->>'reference',''),60)))
 FROM public.rebuild_cash_lines l
 JOIN public.rebuild_bridge_origins o ON o.book_id=b AND o.line_id=l.id
 JOIN public.rebuild_accounts bank ON bank.book_id=b AND bank.id=l.account_id
 JOIN public.rebuild_parts p ON p.book_id=b AND p.line_id=l.id
 JOIN public.rebuild_groups g ON g.book_id=b AND g.proposal=p.proposal AND g.status='approved'
 JOIN public.rebuild_lines m ON m.book_id=bk AND m.source_id=CASE WHEN bk=b THEN 'part:'||p.id ELSE p.movement END
 JOIN public.rebuild_accounts active ON active.book_id=bk AND active.id=m.account_id
 JOIN public.rebuild_journals j ON j.book_id=bk AND j.source_id=m.journal_id
 JOIN public.rebuild_lines c ON c.book_id=bk AND c.journal_id=j.source_id AND c.source_id<>m.source_id
 JOIN public.rebuild_accounts a ON a.book_id=bk AND a.id=c.account_id
 JOIN public.lc_mappings mapping ON mapping.company_id=r.company_id AND mapping.account_id=a.source_id AND
   mapping.key=CASE WHEN incoming THEN 'role:unapplied_receipt' ELSE 'role:unapplied_payment' END
 JOIN LATERAL public.rebuild_bridge_candidates(b,o.statement_id) evidence ON evidence.statement_id=o.statement_id
   AND evidence.reason IS NULL AND evidence.version=o.version AND evidence.account_id=l.account_id AND evidence.source_account=o.source_account
 JOIN LATERAL jsonb_array_elements(evidence.payload->'lines') src ON src->>'id'=o.source_id::text
 WHERE l.book_id=b AND l.value_date=today AND (l.amount>0)=incoming AND abs(l.amount)=(data->>'nominal')::numeric
   AND bank.currency=data->>'currency' AND p.nominal=abs(l.amount) AND p.rate=(data->>'rate')::numeric AND p.mxn=(data->>'mxn')::numeric
   AND l.evidence=evidence.payload->>'support' AND (src->>'amount')::numeric=l.amount AND src->>'date'=l.value_date::text
   AND m.debit-m.credit=sign(l.amount)*p.mxn AND c.credit-c.debit=m.debit-m.credit
   AND active.is_bank AND active.postable AND active.currency=bank.currency
   AND ((bk=b AND m.account_id=l.account_id AND m.allocation_id=p.id) OR (bk<>b AND active.source_id=o.source_account))
   AND j.original->>'review_status'='APROBADA' AND (j.original->>'fecha')::timestamptz::date=l.value_date
   AND j.period=extract(month FROM l.value_date)
   AND nullif(btrim(j.original->>'cfdi_uuid'),'') IS NULL AND nullif(btrim(c.original->>'cfdi_uuid'),'') IS NULL
   AND nullif(btrim(m.original->>'cfdi_uuid'),'') IS NULL
   AND NOT EXISTS(SELECT FROM public.rebuild_lines other WHERE other.book_id=bk AND other.journal_id=j.source_id
        AND other.source_id NOT IN (m.source_id,c.source_id))
   AND a.postable AND NOT a.is_bank AND a.currency IN ('MXN',bank.currency)
   AND a.nature=CASE WHEN incoming THEN 'ACREEDORA' ELSE 'DEUDORA' END
   AND a.sat_group !~ '^(10[125]|11[389]|201|20[89]|216)([.]|$)' AND a.code !~ '^(10[125]|11[389]|201|20[89]|216)([-.]|$)'
   AND EXISTS(SELECT FROM jsonb_array_elements(r.source_catalog->'accounts') s WHERE s->>'id'=a.source_id
      AND s->>'type'=CASE WHEN incoming THEN 'PASIVO' ELSE 'ACTIVO' END)
   AND ((a.currency='MXN' AND coalesce((c.original->>'cargo_me')::numeric,0)=0 AND coalesce((c.original->>'abono_me')::numeric,0)=0)
       OR (bank.currency='USD' AND (c.original->>'tipo_cambio')::numeric=p.rate
          AND coalesce((c.original->>'abono_me')::numeric,0)-coalesce((c.original->>'cargo_me')::numeric,0)=l.amount))
   AND NOT EXISTS(SELECT FROM public.lc_mappings other WHERE other.company_id=r.company_id AND other.account_id=a.source_id
      AND other.key<>mapping.key AND other.key ~ '^(bank|party|cash|clearing|role):')
   AND NOT EXISTS(SELECT FROM public.rebuild_post_events used WHERE used.run_id=r.id AND used.step='approve'
      AND used.detail#>>'{settlement,line}'=l.id::text);
END $$;

CREATE FUNCTION public.rebuild_receipt_choices(r public.rebuild_runs,bk uuid,doc public.cfdi_documents) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('line',v->'line','clearing',v->'clearing','label',v->'label')
   ORDER BY v->>'label',v->>'line'),'[]') FROM public.rebuild_receipt_candidates(r,bk,doc) v
$$;

CREATE FUNCTION public.rebuild_receipt_bank(r public.rebuild_runs,bk uuid,doc public.cfdi_documents,choice jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE selected jsonb;
BEGIN
 IF jsonb_typeof(choice) IS DISTINCT FROM 'object' OR choice-ARRAY['id','line','clearing']<>'{}' OR
     choice->'id' IS DISTINCT FROM to_jsonb(doc.id) THEN RAISE invalid_parameter_value; END IF;
 SELECT v INTO selected FROM public.rebuild_receipt_candidates(r,bk,doc) v
    WHERE v->'line'=choice->'line' AND v->'clearing'=choice->'clearing';
 IF NOT FOUND THEN
   RAISE EXCEPTION 'Verifica la línea conciliada, la cuenta de importes por identificar y el estado de cuenta vigente.'
      USING ERRCODE='22023';
 END IF;
 RETURN selected;
END $$;

-- Liquidación de una PPD. El auxiliar de cartera y los impuestos pendientes
-- salen al valor histórico prorrateado, los impuestos cobrados o pagados al
-- valor del REP. Solo la diferencia demostrable de la base va a resultados.
CREATE FUNCTION public.rebuild_receipt_plan(r public.rebuild_runs,bk uuid,choice jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $$
DECLARE
 d public.cfdi_documents; invoice public.cfdi_documents; data jsonb; bank jsonb;
 state jsonb; alloc jsonb; items jsonb:='[]'; line jsonb; item record; target uuid;
 incoming boolean; dt date; amount numeric; old_rate numeric; new_rate numeric;
 vat numeric; withheld numeric; old_vat numeric:=0; old_withheld numeric:=0;
 gain numeric; historical numeric; net numeric; check_line jsonb;
BEGIN
 IF jsonb_typeof(choice) IS DISTINCT FROM 'object' OR jsonb_typeof(choice->'id') IS DISTINCT FROM 'string'
   OR choice-ARRAY['id','line','clearing']<>'{}' OR NOT (choice ?& ARRAY['id','line','clearing'])
   THEN RAISE invalid_parameter_value; END IF;
 SELECT * INTO d FROM public.cfdi_documents WHERE company_id=r.company_id AND id=choice->>'id';
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 data:=public.rebuild_receipt_data(d);
 IF d.tipo_comprobante<>'P' OR data IS NULL OR d.uuid !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
   THEN RAISE EXCEPTION 'Revisa el XML del REP 2.0, sus impuestos y su relación única con la factura.' USING ERRCODE='22023'; END IF;
 state:=public.rebuild_outstanding(r,bk,data->>'invoice');
 SELECT * INTO STRICT invoice FROM public.cfdi_documents WHERE company_id=r.company_id AND id=state#>>'{detail,source,id}';
 dt:=(data->>'date')::date; amount:=(data->>'nominal')::numeric; incoming:=d.direction='EMITIDO';
 IF invoice.is_foreign_no_cfdi OR upper(invoice.uuid) IS DISTINCT FROM data->>'invoice'
   OR invoice.direction IS DISTINCT FROM d.direction OR invoice.moneda IS DISTINCT FROM data->>'currency'
   OR upper(invoice.emisor_rfc)<>upper(d.emisor_rfc) OR upper(invoice.receptor_rfc)<>upper(d.receptor_rfc)
   OR dt<(state->>'lastDate')::date OR (data->>'before')::numeric IS DISTINCT FROM (state->>'balance')::numeric
   OR (data->>'partial')::int IS DISTINCT FROM (state->>'paymentCount')::int+1
   THEN RAISE EXCEPTION 'Verifica RFC, fecha, moneda, saldo y número de parcialidad contra el historial de la PPD.'
      USING ERRCODE='22023'; END IF;
 bank:=public.rebuild_receipt_bank(r,bk,d,choice);
 alloc:=public.rebuild_allocation(state,amount);
 old_rate:=(state#>>'{detail,rate}')::numeric; new_rate:=(data->>'rate')::numeric;
 historical:=(alloc#>>'{1,mxn}')::numeric;
 vat:=(data->>'vatMxn')::numeric; withheld:=(data->>'withheldVatMxn')::numeric;
 IF coalesce(invoice.isr_retenido,0)<>0 OR jsonb_array_length(alloc)<>2+(vat>0)::int+(withheld>0)::int
   OR (coalesce(invoice.iva_trasladado,0)>0)<>(vat>0) OR (coalesce(invoice.iva_retenido,0)>0)<>(withheld>0)
   OR (alloc#>>'{0,nominal}')::numeric IS DISTINCT FROM (data->>'base')::numeric
   OR (vat>0 AND (alloc#>>'{2,nominal}')::numeric IS DISTINCT FROM (data->>'vat')::numeric)
   OR (withheld>0 AND (alloc#>>'{3,nominal}')::numeric IS DISTINCT FROM (data->>'withheldVat')::numeric)
   THEN RAISE EXCEPTION 'Los impuestos de la PPD y el REP requieren revisión del despacho.' USING ERRCODE='22023'; END IF;
 FOR check_line IN SELECT x FROM jsonb_array_elements(alloc) x LOOP
    IF (check_line->>'mxn')::numeric IS DISTINCT FROM round((check_line->>'nominal')::numeric*old_rate,2)
       OR (check_line->>'mxn')::numeric<=0 THEN
       RAISE EXCEPTION 'Revisa el redondeo de la aplicación histórica antes de continuar.' USING ERRCODE='22023';
    END IF;
 END LOOP;
 IF vat>0 THEN old_vat:=(alloc#>>'{2,mxn}')::numeric; END IF;
 IF withheld>0 THEN old_withheld:=(alloc#>>'{3,mxn}')::numeric; END IF;
 gain:=(round((data->>'base')::numeric*new_rate,2)-(alloc#>>'{0,mxn}')::numeric)*CASE WHEN incoming THEN 1 ELSE -1 END;
 IF historical IS DISTINCT FROM (alloc#>>'{0,mxn}')::numeric+old_vat-old_withheld
    OR (data->>'mxn')::numeric IS DISTINCT FROM round((data->>'base')::numeric*new_rate,2)+vat-withheld
    OR (gain<>0 AND (old_rate=new_rate OR invoice.moneda<>'USD')) THEN
   RAISE EXCEPTION 'El redondeo no se puede cargar como diferencia cambiaria.' USING ERRCODE='22023'; END IF;

 -- El IVA retenido en una compra queda por enterar, separado del acreditable.
 FOR item IN SELECT * FROM (VALUES
    ((bank->>'account')::uuid,NULL::text,NULL::text,NULL::text,(bank->>'mxn')::numeric,incoming,amount,new_rate),
    ((alloc#>>'{1,account}')::uuid,NULL,NULL,NULL,historical,NOT incoming,amount,old_rate),
    ((alloc#>>'{2,account}')::uuid,NULL,NULL,NULL,old_vat,incoming,NULL,NULL),
    ((alloc#>>'{3,account}')::uuid,NULL,NULL,NULL,old_withheld,NOT incoming,NULL,NULL),
    (NULL::uuid,CASE WHEN incoming THEN '208-01-001' ELSE '118-01-001' END,CASE WHEN incoming THEN '208.01' ELSE '118.01' END,
      CASE WHEN incoming THEN 'PASIVO' ELSE 'ACTIVO' END,CASE WHEN incoming THEN vat ELSE vat-withheld END,NOT incoming,NULL,NULL),
    (NULL::uuid,'119-01-002','119.01','ACTIVO',CASE WHEN NOT incoming THEN withheld ELSE 0 END,true,NULL,NULL),
    (NULL::uuid,CASE WHEN incoming THEN '113-01-002' ELSE '216-01-002' END,CASE WHEN incoming THEN '113.01' ELSE '216.10' END,
      CASE WHEN incoming THEN 'ACTIVO' ELSE 'PASIVO' END,withheld,incoming,NULL,NULL),
    (NULL::uuid,CASE WHEN gain>0 THEN '702-01-001' ELSE '701-01-001' END,CASE WHEN gain>0 THEN '702.01' ELSE '701.01' END,
      CASE WHEN gain>0 THEN 'INGRESOS' ELSE 'GASTOS' END,abs(gain),gain<0,NULL,NULL)
   ) t(account,code,grp,category,pesos,dr,nominal,rate) WHERE pesos>0 LOOP
   target:=item.account;
   IF item.code IS NOT NULL THEN
     SELECT a.id INTO target FROM public.rebuild_accounts a
      JOIN LATERAL jsonb_array_elements(r.source_catalog->'accounts') x ON x->>'id'=a.source_id
     WHERE a.book_id=bk AND a.postable AND NOT a.is_bank AND a.currency='MXN'
       AND a.code=item.code AND a.sat_group=item.grp AND x->>'type'=item.category
       AND a.nature=CASE WHEN item.dr THEN 'DEUDORA' ELSE 'ACREEDORA' END;
   END IF;
   IF target IS NULL OR item.pesos>9999999999999.99 THEN
     RAISE EXCEPTION 'Falta un auxiliar compatible para impuestos o diferencia cambiaria (%).',item.code USING ERRCODE='22023';
   END IF;
   line:=jsonb_build_object('account',target,'debit',CASE WHEN item.dr THEN item.pesos ELSE 0 END::text,
     'credit',CASE WHEN item.dr THEN 0 ELSE item.pesos END::text);
   IF invoice.moneda='USD' AND item.nominal IS NOT NULL THEN
     line:=line||jsonb_build_object('nominal',item.nominal::text,'rate',item.rate::text);
   END IF;
   items:=items||jsonb_build_array(line);
 END LOOP;
 SELECT sum((t->>'debit')::numeric-(t->>'credit')::numeric) INTO net FROM jsonb_array_elements(items) t
   HAVING count(*)=count(DISTINCT t->>'account');
 IF net IS DISTINCT FROM 0 THEN RAISE invalid_parameter_value; END IF;
 RETURN jsonb_build_object('date',dt,'period',extract(month FROM dt)::int,'currency',invoice.moneda,'rate',new_rate::text,
   'lines',items,'source',jsonb_build_object('id',d.id,'uuid',d.uuid,'folio',coalesce(d.folio,''),'direction',d.direction,
     'foreign',false,'name',CASE WHEN incoming THEN d.receptor_nombre ELSE d.emisor_nombre END,'decision',NULL,
     'total',amount::text,'totalMxn',data->>'mxn','hash',public.rebuild_doc_digest(d)),
   'settlement',jsonb_build_object('kind','payment','invoice',invoice.uuid,'amount',amount::text,'bookAmount',historical::text,
     'before',state->'balance','after',data->>'after','partial',data->'partial','fx',gain::text,
     'paidMxn',data->>'mxn','vat',vat::text,'withheldVat',withheld::text,'bookVat',old_vat::text,'bookWithheldVat',old_withheld::text,
     'line',bank->'line','clearing',bank->'clearing','statement',bank->'statement','support',bank->'support',
     'label',bank->'label','journal',bank->'journal','version',bank->'version'));
END $$;

-- Recuperar B sobre el catálogo original de A solo es válido si cada cobro
-- y pago contabilizado conserva una única equivalencia bancaria completa.
CREATE FUNCTION public.rebuild_receipt_recoverable(r public.rebuild_runs,a uuid,b uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT NOT EXISTS (
   SELECT FROM public.rebuild_post_events e
   WHERE e.run_id=r.id AND e.step='approve' AND e.detail#>>'{settlement,line}' IS NOT NULL
    AND NOT EXISTS (
     SELECT FROM public.rebuild_bridge_origins o
     JOIN public.rebuild_cash_lines l ON l.book_id=b AND l.id=o.line_id
     JOIN public.rebuild_accounts bank ON bank.id=l.account_id AND bank.book_id=b
     JOIN public.rebuild_parts p ON p.book_id=b AND p.line_id=o.line_id AND p.source_book=a
     JOIN public.rebuild_groups g ON g.book_id=b AND g.proposal=p.proposal AND g.status='approved'
     JOIN public.rebuild_lines m ON m.book_id=a AND m.source_id=p.movement
     JOIN public.rebuild_accounts original ON original.book_id=a AND original.id=m.account_id
     JOIN public.rebuild_lines c ON c.book_id=a AND c.journal_id=m.journal_id AND c.source_id<>m.source_id
     JOIN public.rebuild_accounts counterpart ON counterpart.book_id=a AND counterpart.id=c.account_id
     JOIN public.lc_mappings mapping ON mapping.company_id=r.company_id AND mapping.account_id=counterpart.source_id
     WHERE o.book_id=b AND e.book=b AND o.line_id::text=e.detail#>>'{settlement,line}'
       AND o.statement_id::text=e.detail#>>'{settlement,statement}' AND l.evidence=e.detail#>>'{settlement,support}'
       AND original.source_id=o.source_account AND original.currency=bank.currency AND original.postable AND original.is_bank
       AND p.nominal=abs(l.amount) AND m.debit-m.credit=sign(l.amount)*p.mxn AND c.credit-c.debit=m.debit-m.credit
       AND c.source_id=e.detail#>>'{settlement,clearing}' AND counterpart.postable AND NOT counterpart.is_bank
       AND mapping.key=CASE WHEN l.amount>0 THEN 'role:unapplied_receipt' ELSE 'role:unapplied_payment' END
       AND NOT EXISTS(SELECT FROM public.rebuild_lines other WHERE other.book_id=a AND other.journal_id=m.journal_id
             AND other.source_id NOT IN (m.source_id,c.source_id))
    )
 )
$$;

REVOKE ALL ON FUNCTION public.rebuild_receipt_data(public.cfdi_documents),
 public.rebuild_receipt_candidates(public.rebuild_runs,uuid,public.cfdi_documents),
 public.rebuild_receipt_choices(public.rebuild_runs,uuid,public.cfdi_documents),
 public.rebuild_receipt_bank(public.rebuild_runs,uuid,public.cfdi_documents,jsonb),
 public.rebuild_receipt_plan(public.rebuild_runs,uuid,jsonb),
 public.rebuild_receipt_recoverable(public.rebuild_runs,uuid,uuid)
 FROM PUBLIC,anon,authenticated,authenticator,service_role;
