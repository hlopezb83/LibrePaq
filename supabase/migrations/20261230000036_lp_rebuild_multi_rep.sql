-- Un REP de un Pago puede cancelar varias facturas. La selección bancaria sigue
-- siendo única. La proyección del ADD se compara con cada DR en orden XML, y con
-- los totales del Pago, sin aceptar del navegador importes ni UUID relacionados.
CREATE FUNCTION public.rebuild_multi_data(doc public.cfdi_documents) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $$
DECLARE
 body xml; h record; row_dr record; dr jsonb; paid_on date; fx numeric; seen text[]:='{}';
 amount numeric:=0; taxable numeric:=0; vat numeric:=0; withheld numeric:=0;
 total_mxn numeric:=0; tax_mxn numeric:=0; held_mxn numeric:=0;
 details jsonb:='[]'; tax numeric; held numeric; applied numeric; basis numeric;
BEGIN
 IF doc.tipo_comprobante IS DISTINCT FROM 'P' OR doc.is_foreign_no_cfdi OR doc.tipo_cambio_invalido
   OR doc.xml_raw IS NULL OR octet_length(doc.xml_raw)>5242880 OR doc.xml_raw ~* '<![[:space:]]*(DOCTYPE|ENTITY)'
   OR doc.uuid !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
   OR jsonb_typeof(doc.related_docs) IS DISTINCT FROM 'array' THEN RETURN NULL; END IF;
 IF jsonb_array_length(doc.related_docs)<2 OR NOT xml_is_well_formed_document(doc.xml_raw) THEN RETURN NULL; END IF;
 body:=xmlparse(document doc.xml_raw);
 SELECT * INTO h FROM XMLTABLE(
   XMLNAMESPACES('http://www.sat.gob.mx/cfd/4' AS c, 'http://www.sat.gob.mx/Pagos20' AS p,
     'http://www.sat.gob.mx/TimbreFiscalDigital' AS t),
   '/c:Comprobante[@TipoDeComprobante="P" and @Version="4.0" and @Moneda="XXX" and @Total=0 and @SubTotal=0
      and count(c:Complemento)=1 and count(c:Complemento/t:TimbreFiscalDigital)=1
      and count(c:Complemento/p:Pagos)=1 and count(c:Emisor)=1 and count(c:Receptor)=1]
    /c:Complemento/p:Pagos[@Version="2.0" and count(p:Pago)=1 and count(p:Totales)=1]
    /p:Pago[@FormaDePagoP="03" and count(p:ImpuestosP)<=1]'
   PASSING body COLUMNS
     stamp text PATH '../../t:TimbreFiscalDigital/@UUID',
     sender text PATH '../../../c:Emisor/@Rfc', recipient text PATH '../../../c:Receptor/@Rfc',
     day_time text PATH '@FechaPago', currency text PATH '@MonedaP', rate numeric PATH '@TipoCambioP',
     paid numeric PATH '@Monto', documents int PATH 'count(p:DoctoRelacionado)',
     total numeric PATH '../p:Totales/@MontoTotalPagos',
     vat_base numeric PATH '../p:Totales/@TotalTrasladosBaseIVA16',
     vat_mxn numeric PATH '../p:Totales/@TotalTrasladosImpuestoIVA16',
     held_mxn numeric PATH '../p:Totales/@TotalRetencionesIVA',
     attrs int PATH 'count(../p:Totales/@*)', tax_count int PATH 'count(p:ImpuestosP/*/*)',
     vat_basis numeric PATH 'p:ImpuestosP/p:TrasladosP/p:TrasladoP[@ImpuestoP="002" and @TipoFactorP="Tasa" and @TasaOCuotaP=0.16]/@BaseP',
     vat numeric PATH 'p:ImpuestosP/p:TrasladosP/p:TrasladoP/@ImporteP',
     retained numeric PATH 'p:ImpuestosP/p:RetencionesP/p:RetencionP[@ImpuestoP="002"]/@ImporteP'
 ) header;
 IF NOT FOUND THEN RETURN NULL; END IF;
 paid_on:=h.day_time::timestamp::date;
 fx:=coalesce(h.rate,CASE WHEN h.currency='MXN' THEN 1 END);
 IF NOT coalesce(h.documents=jsonb_array_length(doc.related_docs) AND upper(h.stamp)=upper(doc.uuid)
    AND upper(h.sender)=upper(doc.emisor_rfc) AND upper(h.recipient)=upper(doc.receptor_rfc)
    AND h.day_time ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}$'
    AND paid_on::text=doc.fecha_pago AND paid_on<=public.rebuild_doc_day(doc)
    AND h.currency IN ('MXN','USD') AND (h.currency='USD' OR fx=1)
    AND fx>0 AND fx<=999999 AND fx=round(fx,8)
    AND h.paid>0 AND h.paid=round(h.paid,2) AND h.paid<=9999999999999.99
    AND h.total=round(h.paid*fx,2) AND h.total>0 AND h.total<=9999999999999.99
    AND doc.total IN (0,h.total) AND coalesce(doc.moneda,'MXN') IN ('MXN','XXX') AND coalesce(doc.tipo_cambio,1)=1
    AND coalesce(doc.isr_retenido,0)=0 AND coalesce(doc.ieps_retenido,0)=0 AND coalesce(doc.ieps_trasladado,0)=0
    AND coalesce(doc.iva_8,0)=0 AND coalesce(doc.base_iva_8,0)=0,false)
   THEN RETURN NULL; END IF;
 FOR row_dr IN SELECT * FROM XMLTABLE(
   XMLNAMESPACES('http://www.sat.gob.mx/cfd/4' AS c, 'http://www.sat.gob.mx/Pagos20' AS p),
   '/c:Comprobante/c:Complemento/p:Pagos/p:Pago/p:DoctoRelacionado' PASSING body
   COLUMNS pos FOR ORDINALITY, invoice text PATH '@IdDocumento', currency text PATH '@MonedaDR',
     equivalence numeric PATH '@EquivalenciaDR', installment int PATH '@NumParcialidad',
     prior numeric PATH '@ImpSaldoAnt', paid numeric PATH '@ImpPagado', due numeric PATH '@ImpSaldoInsoluto',
     tax_type text PATH '@ObjetoImpDR', sections int PATH 'count(p:ImpuestosDR)', tax_count int PATH 'count(p:ImpuestosDR/*/*)',
     vat_basis numeric PATH 'p:ImpuestosDR/p:TrasladosDR/p:TrasladoDR[@ImpuestoDR="002" and @TipoFactorDR="Tasa" and @TasaOCuotaDR=0.16]/@BaseDR',
     vat numeric PATH 'p:ImpuestosDR/p:TrasladosDR/p:TrasladoDR/@ImporteDR',
     retained numeric PATH 'p:ImpuestosDR/p:RetencionesDR/p:RetencionDR[@ImpuestoDR="002" and @TipoFactorDR="Tasa"]/@ImporteDR',
     retained_base numeric PATH 'p:ImpuestosDR/p:RetencionesDR/p:RetencionDR/@BaseDR',
     retained_rate numeric PATH 'p:ImpuestosDR/p:RetencionesDR/p:RetencionDR/@TasaOCuotaDR'
 ) related ORDER BY pos LOOP
   dr:=doc.related_docs->(row_dr.pos-1);
   tax:=coalesce(row_dr.vat,0); held:=coalesce(row_dr.retained,0);
   applied:=row_dr.paid; basis:=coalesce(row_dr.vat_basis,applied);
   IF NOT coalesce(
     row_dr.invoice ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
     AND upper(row_dr.invoice)=upper(dr->>'idDocumento') AND upper(row_dr.invoice)<>ALL(seen)
     AND (row_dr.pos>1 OR upper(row_dr.invoice)=upper(doc.uuid_relacionado))
     AND row_dr.currency=h.currency AND row_dr.currency=dr->>'monedaDr'
     AND coalesce(row_dr.equivalence,1)=1 AND coalesce((dr->>'equivalenciaDr')::numeric,1)=1
     AND coalesce(dr->>'pagoMoneda','MXN')=h.currency AND coalesce((dr->>'pagoTipoCambio')::numeric,1)=fx
     AND NOT coalesce((dr->>'saldoInsolutoInconsistente')::boolean,false)
     AND NOT coalesce((dr->>'equivalenciaDrInvalida')::boolean,false)
     AND paid_on::text=dr->>'fechaPago' AND row_dr.installment>0 AND row_dr.installment=(dr->>'numParcialidad')::integer
     AND row_dr.prior=(dr->>'impSaldoAnt')::numeric AND row_dr.due=(dr->>'impSaldoInsoluto')::numeric
     AND applied=(dr->>'impPagado')::numeric AND applied>0 AND applied=round(applied,2)
     AND row_dr.prior<=9999999999999.99 AND row_dr.prior=round(row_dr.prior,2)
     AND row_dr.prior-applied=row_dr.due AND row_dr.due>=0
     AND row_dr.tax_count=(tax>0)::int+(held>0)::int AND row_dr.sections=(tax>0)::int
     AND ((tax=0 AND row_dr.tax_type='01') OR (tax>0 AND row_dr.tax_type='02'
       AND row_dr.vat_basis>0 AND tax=round(basis*0.16,2) AND applied=basis+tax-held))
     AND (held=0 OR (held>0 AND held<=tax AND row_dr.retained_base=basis
       AND held=round(basis*row_dr.retained_rate,2))),false)
      THEN RETURN NULL; END IF;
   seen:=array_append(seen,upper(row_dr.invoice));
   amount:=amount+applied; total_mxn:=total_mxn+round(applied*fx,2);
   IF tax>0 THEN taxable:=taxable+basis; END IF;
   vat:=vat+tax; withheld:=withheld+held;
   tax_mxn:=tax_mxn+round(tax*fx,2); held_mxn:=held_mxn+round(held*fx,2);
   details:=details||jsonb_build_array(jsonb_build_object(
      'invoice',upper(row_dr.invoice),'partial',row_dr.installment,'before',round(row_dr.prior,2),'after',round(row_dr.due,2),
      'amount',round(applied,2),'base',basis,'vat',tax,'retained',held));
 END LOOP;
 -- Evitar que una diferencia de un centavo en el total de impuestos se absorba
 -- como utilidad o pérdida cambiaria al dividir el pago entre facturas.
 IF NOT coalesce(amount=h.paid AND total_mxn=h.total AND tax_mxn=round(vat*fx,2) AND held_mxn=round(withheld*fx,2)
    AND h.attrs=1+2*(vat>0)::int+(withheld>0)::int AND h.tax_count=(vat>0)::int+(withheld>0)::int
    AND (vat=0 OR (h.vat_basis=taxable AND h.vat=vat AND h.vat_base=round(taxable*fx,2) AND h.vat_mxn=tax_mxn))
    AND (withheld=0 OR (h.retained=withheld AND h.held_mxn=held_mxn))
    AND ((doc.total=0 AND coalesce(doc.iva_trasladado,0)=0 AND coalesce(doc.iva_retenido,0)=0)
      OR (coalesce(doc.iva_trasladado,0)=tax_mxn AND coalesce(doc.iva_retenido,0)=held_mxn)),false)
   THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('date',paid_on,'currency',h.currency,'rate',trim_scale(fx),
    'nominal',round(h.paid,2),'mxn',round(h.total,2),'vatMxn',tax_mxn,'withheldVatMxn',held_mxn,'items',details);
EXCEPTION WHEN data_exception OR cardinality_violation THEN RETURN NULL;
END $$;

-- Los selectores bancarios y el índice de consumo único de la migración 34
-- siguen aplicando al pago completo, nunca a sus DR por separado.
ALTER FUNCTION public.rebuild_receipt_data(public.cfdi_documents) RENAME TO rebuild_single_receipt_data;
CREATE FUNCTION public.rebuild_receipt_data(doc public.cfdi_documents) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $$
BEGIN
 IF doc.tipo_comprobante='P' AND jsonb_typeof(doc.related_docs)='array' THEN
   IF jsonb_array_length(doc.related_docs)>1 THEN RETURN public.rebuild_multi_data(doc); END IF;
 END IF;
 RETURN public.rebuild_single_receipt_data(doc);
END $$;

CREATE FUNCTION public.rebuild_multi_plan(r public.rebuild_runs,bk uuid,choice jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $$
DECLARE
 d public.cfdi_documents; inv public.cfdi_documents; data jsonb; bank jsonb;
 part jsonb; state jsonb; alloc jsonb; payable numeric; prior_rate numeric; rate_now numeric; historical numeric;
 old_vat numeric; old_held numeric; vat numeric; held numeric; all_vat numeric; all_held numeric;
 change numeric; gains numeric:=0; losses numeric:=0; paid numeric; basis numeric;
 dt date; incoming boolean; side int; target uuid; tax record; grouped record;
 raw_entries jsonb; items jsonb:='[]'; entries jsonb:='[]'; line jsonb; rate numeric; balance numeric:=0;
BEGIN
 IF jsonb_typeof(choice) IS DISTINCT FROM 'object' OR jsonb_typeof(choice->'id') IS DISTINCT FROM 'string'
   OR choice-ARRAY['id','line','clearing']<>'{}' OR NOT (choice ?& ARRAY['id','line','clearing'])
   THEN RAISE invalid_parameter_value; END IF;
 SELECT * INTO d FROM public.cfdi_documents WHERE company_id=r.company_id AND id=choice->>'id';
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 data:=public.rebuild_multi_data(d);
 IF data IS NULL THEN RAISE EXCEPTION 'Revisa el REP agrupado, las facturas relacionadas y los totales del pago.'
   USING ERRCODE='22023'; END IF;
 bank:=public.rebuild_receipt_bank(r,bk,d,choice);
 dt:=(data->>'date')::date; incoming:=d.direction='EMITIDO'; side:=CASE WHEN incoming THEN 1 ELSE -1 END;
 rate_now:=(data->>'rate')::numeric;
 -- Solo se cancela el auxiliar transitorio ya conciliado. No se mueve Bancos.
 raw_entries:=jsonb_build_array(jsonb_build_object('account',bank->'account','net',side*(data->>'mxn')::numeric,
   'nominal',data->'nominal','rate',rate_now));
 FOR part IN SELECT x FROM jsonb_array_elements(data->'items') x LOOP
   state:=public.rebuild_outstanding(r,bk,part->>'invoice');
   SELECT * INTO STRICT inv FROM public.cfdi_documents WHERE company_id=r.company_id AND id=state#>>'{detail,source,id}';
   IF inv.is_foreign_no_cfdi OR upper(inv.uuid) IS DISTINCT FROM part->>'invoice'
     OR inv.direction IS DISTINCT FROM d.direction OR inv.moneda IS DISTINCT FROM data->>'currency'
     OR upper(inv.emisor_rfc)<>upper(d.emisor_rfc) OR upper(inv.receptor_rfc)<>upper(d.receptor_rfc)
     OR dt<(state->>'lastDate')::date OR (part->>'before')::numeric IS DISTINCT FROM (state->>'balance')::numeric
     OR (part->>'partial')::int IS DISTINCT FROM (state->>'paymentCount')::int+1
     THEN RAISE EXCEPTION 'Verifica el RFC, la moneda, el saldo y la parcialidad de cada factura del REP.'
       USING ERRCODE='22023'; END IF;
   payable:=(part->>'amount')::numeric; paid:=round(payable*rate_now,2);
   alloc:=public.rebuild_allocation(state,payable);
   prior_rate:=(state#>>'{detail,rate}')::numeric;
   historical:=(alloc#>>'{1,mxn}')::numeric;
   basis:=round((part->>'base')::numeric*rate_now,2);
   vat:=round((part->>'vat')::numeric*rate_now,2); held:=round((part->>'retained')::numeric*rate_now,2);
   IF coalesce(inv.isr_retenido,0)<>0 OR jsonb_array_length(alloc)<>2+(vat>0)::int+(held>0)::int
      OR (coalesce(inv.iva_trasladado,0)>0)<>(vat>0) OR (coalesce(inv.iva_retenido,0)>0)<>(held>0)
      OR (alloc#>>'{0,nominal}')::numeric IS DISTINCT FROM (part->>'base')::numeric
      OR (vat>0 AND (alloc#>>'{2,nominal}')::numeric IS DISTINCT FROM (part->>'vat')::numeric)
      OR (held>0 AND (alloc#>>'{3,nominal}')::numeric IS DISTINCT FROM (part->>'retained')::numeric)
      THEN RAISE EXCEPTION 'Revisa los impuestos de cada factura contra su importe aplicado.' USING ERRCODE='22023'; END IF;
   old_vat:=coalesce((alloc#>>'{2,mxn}')::numeric,0); old_held:=coalesce((alloc#>>'{3,mxn}')::numeric,0);
   change:=(basis-(alloc#>>'{0,mxn}')::numeric)*side;
   IF paid<=0 OR historical IS DISTINCT FROM (alloc#>>'{0,mxn}')::numeric+old_vat-old_held OR paid<>basis+vat-held
      OR (change<>0 AND (prior_rate=rate_now OR inv.moneda<>'USD'))
      OR EXISTS(SELECT FROM jsonb_array_elements(alloc) x WHERE (x->>'mxn')::numeric<=0
         OR (x->>'mxn')::numeric IS DISTINCT FROM round((x->>'nominal')::numeric*prior_rate,2))
      THEN RAISE EXCEPTION 'Hay diferencias de redondeo en la aplicación. Revisa la valuación de cada factura.'
        USING ERRCODE='22023'; END IF;
   gains:=gains+greatest(change,0); losses:=losses+greatest(-change,0);
   raw_entries:=raw_entries||jsonb_build_array(jsonb_build_object('account',alloc#>'{1,account}',
      'net',-side*historical,'nominal',payable,'rate',prior_rate));
   IF old_vat>0 THEN raw_entries:=raw_entries||jsonb_build_array(
      jsonb_build_object('account',alloc#>'{2,account}','net',side*old_vat)); END IF;
   IF old_held>0 THEN raw_entries:=raw_entries||jsonb_build_array(
      jsonb_build_object('account',alloc#>'{3,account}','net',-side*old_held)); END IF;
   items:=items||jsonb_build_array(jsonb_build_object('invoice',inv.uuid,'partial',part->'partial',
     'amount',payable::text,'bookAmount',historical::text,'bookRate',trim_scale(prior_rate)::text,
     'before',part->>'before','after',part->>'after','fx',change::text,'paidMxn',paid::text,
     'vat',vat::text,'withheldVat',held::text,'bookVat',old_vat::text,'bookWithheldVat',old_held::text));
 END LOOP;

 all_vat:=(data->>'vatMxn')::numeric; all_held:=(data->>'withheldVatMxn')::numeric;
 -- Una utilidad en una factura y una pérdida en otra se exponen por separado.
 FOR tax IN SELECT * FROM (VALUES
    (CASE WHEN incoming THEN '208-01-001' ELSE '118-01-001' END,CASE WHEN incoming THEN '208.01' ELSE '118.01' END,
      CASE WHEN incoming THEN 'PASIVO' ELSE 'ACTIVO' END,CASE WHEN incoming THEN -all_vat ELSE all_vat-all_held END),
    ('119-01-002','119.01','ACTIVO',CASE WHEN NOT incoming THEN all_held ELSE 0 END),
    (CASE WHEN incoming THEN '113-01-002' ELSE '216-01-002' END,CASE WHEN incoming THEN '113.01' ELSE '216.10' END,
      CASE WHEN incoming THEN 'ACTIVO' ELSE 'PASIVO' END,side*all_held),
    ('702-01-001','702.01','INGRESOS',-gains),('701-01-001','701.01','GASTOS',losses)
   ) t(code,grp,category,pesos) WHERE pesos<>0 LOOP
   SELECT a.id INTO target FROM public.rebuild_accounts a
     JOIN LATERAL jsonb_array_elements(r.source_catalog->'accounts') x ON x->>'id'=a.source_id
   WHERE a.book_id=bk AND a.postable AND NOT a.is_bank AND a.currency='MXN'
     AND a.code=tax.code AND a.sat_group=tax.grp AND x->>'type'=tax.category
     AND a.nature=CASE WHEN tax.pesos>0 THEN 'DEUDORA' ELSE 'ACREEDORA' END;
   IF target IS NULL THEN RAISE EXCEPTION 'Falta el auxiliar compatible % para el pago agrupado.',tax.code
     USING ERRCODE='22023'; END IF;
   raw_entries:=raw_entries||jsonb_build_array(jsonb_build_object('account',target,'net',tax.pesos));
 END LOOP;

 -- Consolidar el auxiliar sin redondear la deuda ni sustituir los tipos de
 -- cambio históricos de cada factura. El equivalente ponderado debe reproducir
 -- exactamente la suma en pesos con la precisión admitida por el diario.
 FOR grouped IN
   SELECT x->>'account' AS account,sum((x->>'net')::numeric) AS net,sum((x->>'nominal')::numeric) AS nominal,
     count(DISTINCT sign((x->>'net')::numeric)) AS signs,count(DISTINCT (x ? 'nominal')) AS kinds,
     min((x->>'rate')::numeric) AS first_rate,max((x->>'rate')::numeric) AS last_rate
   FROM jsonb_array_elements(raw_entries) WITH ORDINALITY t(x,pos)
   GROUP BY x->>'account' ORDER BY min(pos)
 LOOP
   IF grouped.signs<>1 OR grouped.kinds<>1 OR abs(grouped.net)>9999999999999.99 OR grouped.net=0
      OR NOT EXISTS(SELECT FROM public.rebuild_accounts a
         WHERE a.book_id=bk AND a.id::text=grouped.account AND a.postable AND NOT a.is_bank)
      THEN RAISE EXCEPTION 'Hay auxiliares o importes incompatibles en el pago.' USING ERRCODE='22023'; END IF;
   line:=jsonb_build_object('account',grouped.account,'debit',greatest(0,grouped.net)::text,
     'credit',greatest(0,-grouped.net)::text);
   IF data->>'currency'='USD' AND grouped.nominal IS NOT NULL THEN
     rate:=CASE WHEN grouped.first_rate=grouped.last_rate THEN grouped.first_rate
       ELSE round(abs(grouped.net)/grouped.nominal,8) END;
     IF rate<=0 OR rate>999999 OR round(grouped.nominal*rate,2) IS DISTINCT FROM abs(grouped.net)
       THEN RAISE EXCEPTION 'La tasa consolidada de cartera no reproduce los pesos de las facturas.' USING ERRCODE='22023';
     END IF;
     line:=line||jsonb_build_object('nominal',grouped.nominal::text,'rate',trim_scale(rate)::text);
   END IF;
   entries:=entries||jsonb_build_array(line); balance:=balance+grouped.net;
 END LOOP;
 IF balance<>0 OR jsonb_array_length(entries) NOT BETWEEN 2 AND 100 THEN RAISE invalid_parameter_value; END IF;
 RETURN jsonb_build_object('date',dt,'period',extract(month FROM dt)::int,'currency',data->'currency',
   'rate',rate_now::text,'lines',entries,'source',jsonb_build_object('id',d.id,'uuid',d.uuid,'folio',coalesce(d.folio,''),
     'direction',d.direction,'foreign',false,'name',CASE WHEN incoming THEN d.receptor_nombre ELSE d.emisor_nombre END,
     'decision',NULL,'total',data->>'nominal','totalMxn',data->>'mxn','hash',public.rebuild_doc_digest(d)),
   'settlement',jsonb_build_object('kind','group','line',bank->'line','clearing',bank->'clearing',
     'statement',bank->'statement','support',bank->'support','label',bank->'label',
     'amount',data->>'nominal','paidMxn',data->>'mxn','fx',(gains-losses)::text,'items',items));
END $$;

REVOKE ALL ON FUNCTION public.rebuild_multi_data(public.cfdi_documents),
  public.rebuild_receipt_data(public.cfdi_documents),public.rebuild_single_receipt_data(public.cfdi_documents),
  public.rebuild_multi_plan(public.rebuild_runs,uuid,jsonb)
  FROM PUBLIC,anon,authenticated,authenticator,service_role;
