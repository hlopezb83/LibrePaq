-- La factura se identifica por su UUID y su corrida. Las aplicaciones se conservan
-- en los acuses aprobados, también cuando C hereda asientos de B. No se resta un
-- saldo en la bóveda ni se alteran las pólizas del libro de origen.
CREATE INDEX rebuild_applications_by_invoice ON public.rebuild_post_events
 (run_id,upper(detail#>>'{settlement,invoice}'),revision)
 WHERE step='approve' AND detail ? 'settlement';

CREATE FUNCTION public.rebuild_outstanding(r public.rebuild_runs,bk uuid,invoice_uuid text) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE
 inv public.rebuild_post_events; actual public.cfdi_documents; mapped jsonb; total numeric; due numeric;
 book_due numeric; last_day date; payments int:=0; application record; item jsonb; paid numeric; released numeric;
BEGIN
 IF invoice_uuid IS NULL OR btrim(invoice_uuid)='' OR NOT EXISTS(SELECT FROM public.rebuild_books
   WHERE id=bk AND run_id=r.id AND kind IN ('draft','recovery')) THEN RAISE invalid_parameter_value; END IF;
 SELECT e.* INTO inv FROM public.rebuild_post_events e JOIN public.rebuild_posted p
   ON p.run_id=e.run_id AND p.packet=e.packet AND p.book=bk
   WHERE e.run_id=r.id AND e.step='approve' AND e.kind='entry' AND NOT e.detail ? 'settlement'
     AND upper(e.detail#>>'{source,uuid}')=upper(invoice_uuid);
 IF NOT FOUND THEN RAISE EXCEPTION 'Falta la factura de crédito aprobada en este libro.' USING ERRCODE='22023'; END IF;
 SELECT * INTO actual FROM public.cfdi_documents c WHERE c.id=inv.detail#>>'{source,id}' AND c.company_id=r.company_id
   AND c.tipo_comprobante='I' AND c.metodo_pago='PPD' AND c.status_sat='VIGENTE' AND c.poliza_id IS NULL;
 IF NOT FOUND OR public.rebuild_doc_digest(actual) IS DISTINCT FROM inv.detail#>>'{source,hash}'
    THEN RAISE EXCEPTION 'La factura aprobada cambió o perdió vigencia.' USING ERRCODE='22023'; END IF;
 SELECT jsonb_agg(jsonb_set(l,'{account}',to_jsonb(new_acc.id)) ORDER BY pos) INTO mapped
 FROM jsonb_array_elements(inv.detail->'lines') WITH ORDINALITY t(l,pos)
 JOIN public.rebuild_accounts old_acc ON old_acc.book_id=inv.book AND old_acc.id::text=l->>'account'
 JOIN public.rebuild_accounts new_acc ON new_acc.book_id=bk AND new_acc.source_id=old_acc.source_id
    AND new_acc.currency=old_acc.currency AND new_acc.nature=old_acc.nature AND new_acc.sat_group=old_acc.sat_group
    AND new_acc.postable AND NOT new_acc.is_bank;
 IF jsonb_array_length(mapped) IS DISTINCT FROM jsonb_array_length(inv.detail->'lines')
   THEN RAISE EXCEPTION 'No hay equivalencia íntegra de la póliza en el libro activo.' USING ERRCODE='22023'; END IF;
 total:=(inv.detail#>>'{source,total}')::numeric; due:=total;
 book_due:=(inv.detail#>>'{source,totalMxn}')::numeric;
 last_day:=(inv.detail->>'date')::date;
 FOR application IN SELECT e.detail AS d,p.packet AS posted FROM public.rebuild_post_events e
   LEFT JOIN public.rebuild_posted p ON p.run_id=e.run_id AND p.packet=e.packet AND p.book=bk
   WHERE e.run_id=r.id AND e.step='approve' AND e.detail ? 'settlement'
     AND upper(e.detail#>>'{settlement,invoice}')=upper(invoice_uuid)
     AND e.detail#>>'{settlement,kind}' IN ('credit','payment') ORDER BY e.revision LOOP
   item:=application.d->'settlement'; paid:=(item->>'amount')::numeric; released:=(item->>'bookAmount')::numeric;
   IF application.posted IS NULL OR (item->>'before')::numeric IS DISTINCT FROM due OR
     paid IS NULL OR paid<=0 OR paid>due OR released IS NULL OR released<=0 OR released>book_due OR
     (item->>'after')::numeric IS DISTINCT FROM due-paid OR (application.d->>'date')::date<last_day
     THEN RAISE EXCEPTION 'Las aplicaciones de la factura requieren revisión.' USING ERRCODE='22023'; END IF;
   due:=due-paid; book_due:=book_due-released; last_day:=(application.d->>'date')::date;
   IF item->>'kind'='payment' THEN payments:=payments+1; END IF;
 END LOOP;
 IF (due=0)<>(book_due=0) THEN RAISE invalid_parameter_value; END IF;
 RETURN jsonb_build_object('packet',inv.packet,'detail',jsonb_set(inv.detail,'{lines}',mapped),
   'original',total::text,'balance',due::text,'bookBalance',book_due::text,'lastDate',last_day,'paymentCount',payments);
END $$;

-- Redondear el acumulado y después restar evita perder centavos al fraccionar.
CREATE FUNCTION public.rebuild_allocation(outstanding jsonb,amount numeric) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE original numeric:=(outstanding->>'original')::numeric;
 due numeric:=(outstanding->>'balance')::numeric; used numeric:=original-due; result jsonb;
BEGIN
 IF NOT coalesce(amount>0 AND amount=round(amount,2) AND amount<=due AND due<=original,false)
   THEN RAISE EXCEPTION 'El importe excede el saldo disponible de la factura.' USING ERRCODE='22023'; END IF;
 SELECT jsonb_agg(jsonb_build_object('account',account,
    'nominal',(round(n*(used+amount)/original,2)-round(n*used/original,2))::text,
    'mxn',(round(m*(used+amount)/original,2)-round(m*used/original,2))::text) ORDER BY pos)
   INTO result FROM (SELECT pos,l->'account' account,(l->>'nominal')::numeric n,
     (l->>'debit')::numeric+(l->>'credit')::numeric m
     FROM jsonb_array_elements(outstanding#>'{detail,lines}') WITH ORDINALITY t(l,pos)) parts;
 IF (result#>>'{1,nominal}')::numeric IS DISTINCT FROM amount OR coalesce((result#>>'{1,mxn}')::numeric,0)<=0
   THEN RAISE invalid_parameter_value; END IF;
 RETURN result;
END $$;

-- No admitir sustituciones, devoluciones múltiples ni una referencia copiada
-- de otra empresa. El XML nacional debe documentar una única relación 01.
CREATE FUNCTION public.rebuild_credit_relation(d public.cfdi_documents) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE x xml; links xml[]; uuids xml[]; head text:='/*[local-name()="Comprobante"]';
BEGIN
 IF d.xml_raw IS NULL OR d.xml_raw ~* '<![[:space:]]*(DOCTYPE|ENTITY)' OR octet_length(d.xml_raw)>5242880 OR
    d.uuid_relacionado IS NULL OR d.related_docs IS NOT NULL AND d.related_docs NOT IN ('[]','null') OR
    d.uuid_relacionado !~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' OR
    NOT xml_is_well_formed_document(d.xml_raw) THEN RETURN false; END IF;
 x:=xmlparse(document d.xml_raw);
 links:=xpath(head||'/*[local-name()="CfdiRelacionados"]/*[local-name()="CfdiRelacionado"]/@UUID',x);
 uuids:=xpath(head||'/*[local-name()="Complemento"]/*[local-name()="TimbreFiscalDigital"]/@UUID',x);
 RETURN coalesce(cardinality(links)=1 AND cardinality(uuids)=1 AND upper(links[1]::text)=upper(d.uuid_relacionado)
   AND upper(uuids[1]::text)=upper(d.uuid)
   AND cardinality(xpath(head||'/*[local-name()="CfdiRelacionados"]',x))=1
   AND (xpath(head||'/*[local-name()="CfdiRelacionados"]/@TipoRelacion',x))[1]::text='01'
   AND (xpath(head||'/@TipoDeComprobante',x))[1]::text='E'
   AND (xpath(head||'/@Moneda',x))[1]::text=d.moneda
   AND (xpath(head||'/@Total',x))[1]::text::numeric=d.total
   AND (xpath(head||'/@SubTotal',x))[1]::text::numeric=d.subtotal
   AND upper((xpath(head||'/*[local-name()="Emisor"]/@Rfc',x))[1]::text)=upper(d.emisor_rfc)
   AND upper((xpath(head||'/*[local-name()="Receptor"]/@Rfc',x))[1]::text)=upper(d.receptor_rfc),false);
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range OR invalid_xml_document THEN RETURN false;
END $$;

CREATE FUNCTION public.rebuild_credit_plan(r public.rebuild_runs,bk uuid,choice jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $$
DECLARE d public.cfdi_documents; check_doc public.cfdi_documents; inv public.cfdi_documents;
 blocked text; state jsonb; detail jsonb; applied jsonb; entries jsonb:='[]'; dt date;
 item record; dr boolean; mxn numeric; nominal numeric; recv boolean; expected numeric[]; residual numeric;
BEGIN
 IF jsonb_typeof(choice) IS DISTINCT FROM 'object' OR choice-'id'<>'{}' OR jsonb_typeof(choice->'id') IS DISTINCT FROM 'string'
   THEN RAISE invalid_parameter_value; END IF;
 SELECT * INTO d FROM public.cfdi_documents WHERE company_id=r.company_id AND id=choice->>'id';
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 IF d.tipo_comprobante<>'E' OR d.is_foreign_no_cfdi OR NOT public.rebuild_credit_relation(d)
   THEN RAISE EXCEPTION 'Se necesita la nota de crédito XML con una sola relación 01 verificable.' USING ERRCODE='22023'; END IF;
 -- Reutilizar los controles de integridad de la factura sin alterar el documento.
 check_doc:=d; check_doc.tipo_comprobante:='I'; check_doc.metodo_pago:='PPD';
 check_doc.uuid_relacionado:=NULL; check_doc.related_docs:=NULL;
 blocked:=public.rebuild_doc_exclusion(check_doc,r);
 IF blocked IS NOT NULL THEN RAISE EXCEPTION '%',blocked USING ERRCODE='22023'; END IF;
 state:=public.rebuild_outstanding(r,bk,d.uuid_relacionado); detail:=state->'detail';
 SELECT * INTO STRICT inv FROM public.cfdi_documents WHERE company_id=r.company_id AND id=detail#>>'{source,id}';
 recv:=d.direction='RECIBIDO'; dt:=public.rebuild_doc_day(d);
 IF dt<(state->>'lastDate')::date OR d.direction<>inv.direction OR d.moneda<>inv.moneda
    OR upper(d.emisor_rfc)<>upper(inv.emisor_rfc) OR upper(d.receptor_rfc)<>upper(inv.receptor_rfc)
    OR d.tipo_cambio IS DISTINCT FROM inv.tipo_cambio THEN
    RAISE EXCEPTION 'Verifica fecha, participantes, divisa y tipo de cambio contra la factura.' USING ERRCODE='22023'; END IF;
 applied:=public.rebuild_allocation(state,d.total);
 expected:=array_remove(ARRAY[d.subtotal-coalesce(d.descuento,0),d.total,nullif(coalesce(d.iva_trasladado,0),0),
   nullif(coalesce(d.iva_retenido,0),0),nullif(coalesce(d.isr_retenido,0),0)],NULL);
 IF cardinality(expected)<>jsonb_array_length(applied)
    OR (d.iva_trasladado>0)<>(inv.iva_trasladado>0) OR (d.iva_retenido>0)<>(inv.iva_retenido>0)
    OR (d.isr_retenido>0)<>(inv.isr_retenido>0) THEN
   RAISE EXCEPTION 'La nota no conserva los impuestos de la factura.' USING ERRCODE='22023'; END IF;
 FOR item IN SELECT part,pos::int i FROM jsonb_array_elements(applied) WITH ORDINALITY t(part,pos) LOOP
   nominal:=(item.part->>'nominal')::numeric; mxn:=(item.part->>'mxn')::numeric;
   IF nominal IS DISTINCT FROM expected[item.i] OR mxn<>round(nominal*d.tipo_cambio,2) OR mxn<=0
     THEN RAISE EXCEPTION 'La nota no es proporcional al saldo o requiere revisar el redondeo.' USING ERRCODE='22023'; END IF;
   dr:=(detail->'lines'->(item.i-1)->>'credit')::numeric>0;
   entries:=entries||jsonb_build_array(jsonb_build_object('account',item.part->'account','nominal',nominal::text,
     'debit',CASE WHEN dr THEN mxn ELSE 0 END::text,'credit',CASE WHEN dr THEN 0 ELSE mxn END::text));
 END LOOP;
 SELECT sum((l->>'debit')::numeric-(l->>'credit')::numeric) INTO residual FROM jsonb_array_elements(entries) l;
 IF residual<>0 THEN RAISE invalid_parameter_value; END IF;
 RETURN jsonb_build_object('date',dt,'period',extract(month FROM dt)::int,'currency',d.moneda,'rate',d.tipo_cambio::text,
   'lines',entries,'source',jsonb_build_object('id',d.id,'uuid',d.uuid,'folio',d.folio,'direction',d.direction,
     'foreign',false,'name',CASE WHEN recv THEN d.emisor_nombre ELSE d.receptor_nombre END,'decision',NULL,
     'total',d.total::text,'totalMxn',applied#>>'{1,mxn}','hash',public.rebuild_doc_digest(d)),
   'settlement',jsonb_build_object('kind','credit','invoice',inv.uuid,'amount',d.total::text,
     'bookAmount',applied#>>'{1,mxn}','before',state->'balance','after',((state->>'balance')::numeric-d.total)::text));
END $$;

REVOKE ALL ON FUNCTION public.rebuild_outstanding(public.rebuild_runs,uuid,text),
 public.rebuild_allocation(jsonb,numeric),public.rebuild_credit_relation(public.cfdi_documents),
 public.rebuild_credit_plan(public.rebuild_runs,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
