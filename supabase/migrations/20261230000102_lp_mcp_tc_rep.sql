-- Sólo lectura. Conservar la firma de erp27_mcp_payments para los candidatos y
-- compartir la extracción con el expediente. MonedaDR corresponde a ImpPagado.
-- Ni EquivalenciaDR ni el TipoCambio de la cabecera sustituyen a TipoCambioP.
CREATE FUNCTION public.erp27_mcp_payment_details(d public.cfdi_documents)
RETURNS TABLE(invoice text,paid_on text,partial_no text,paid text,balance text,unit text,
              payment_unit text,payment_rate text,payment_source text)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $fn$
DECLARE rate_pattern constant text:='^[0-9]{1,12}([.][0-9]{1,10})?$';
BEGIN
 IF d.tipo_comprobante IS DISTINCT FROM 'P' THEN RETURN; END IF;
 IF d.xml_raw IS NOT NULL AND d.xml_raw !~* '<!DOCTYPE' AND xml_is_well_formed_document(d.xml_raw) THEN
   RETURN QUERY SELECT upper(x.doc),left(x.dt,10),x.seq,x.amt,x.remaining,x.cur,
     CASE WHEN x.pcur ~ '^[A-Z]{3}$' THEN x.pcur END,
     CASE WHEN x.tc ~ rate_pattern THEN x.tc END,'vault_xml'::text
   FROM XMLTABLE('/*[local-name()="Comprobante"]/*[local-name()="Complemento"]/*[local-name()="Pagos"]/*[local-name()="Pago"]/*[local-name()="DoctoRelacionado"]'
     PASSING xmlparse(document d.xml_raw) COLUMNS doc text PATH '@IdDocumento',
       dt text PATH '../@FechaPago',seq text PATH '@NumParcialidad',amt text PATH '@ImpPagado',
       remaining text PATH '@ImpSaldoInsoluto',cur text PATH '@MonedaDR',
       pcur text PATH '../@MonedaP',tc text PATH '../@TipoCambioP') x
   WHERE x.doc IS NOT NULL;
   IF FOUND THEN RETURN; END IF;
 END IF;
 RETURN QUERY SELECT upper(x->>'idDocumento'),left(coalesce(x->>'fechaPago',d.fecha_pago),10),
   x->>'numParcialidad',x->>'impPagado',x->>'impSaldoInsoluto',x->>'monedaDR',
   CASE WHEN x->>'pagoMoneda' ~ '^[A-Z]{3}$' THEN x->>'pagoMoneda' END,
   CASE WHEN x->>'pagoTipoCambio' ~ rate_pattern THEN x->>'pagoTipoCambio' END,'vault_record'::text
 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(d.related_docs)='array' THEN d.related_docs ELSE '[]' END) x
 WHERE x->>'idDocumento' IS NOT NULL;
 IF NOT FOUND AND d.uuid_relacionado IS NOT NULL THEN
   RETURN QUERY SELECT upper(d.uuid_relacionado),left(d.fecha_pago,10),NULL::text,NULL::text,NULL::text,NULL::text,
     NULL::text,NULL::text,'vault_link'::text;
 END IF;
END $fn$;
REVOKE ALL ON FUNCTION public.erp27_mcp_payment_details(public.cfdi_documents) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.erp27_mcp_payments(d public.cfdi_documents)
RETURNS TABLE(invoice text,paid_on text,partial_no text,paid text,balance text,unit text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $fn$
 SELECT x.invoice,x.paid_on,x.partial_no,x.paid,x.balance,x.unit FROM public.erp27_mcp_payment_details(d) x
$fn$;

-- Sólo cotejar el REP propio del evento, sin inferir una relación por importe
-- o por la factura. Si varios pagos difieren, consultar el detalle por UUID.
CREATE FUNCTION public.erp27_mcp_rep_fx(p public.lc_proposals)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $fn$
DECLARE d public.cfdi_documents; evidence jsonb;
BEGIN
 IF p.kind IS DISTINCT FROM 'rep' OR p.data->>'uuid' IS NULL THEN RETURN NULL; END IF;
 SELECT * INTO STRICT d FROM public.cfdi_documents
 WHERE company_id=p.company_id AND tipo_comprobante='P' AND upper(uuid)=upper(p.data->>'uuid');
 evidence:=public.erp_rep_xml(d.xml_raw);
 IF evidence IS NULL OR evidence->>'stamp' IS DISTINCT FROM upper(d.uuid)
    OR evidence->>'issuer' IS DISTINCT FROM upper(d.emisor_rfc)
    OR evidence->>'recipient' IS DISTINCT FROM upper(d.receptor_rfc) THEN RETURN NULL; END IF;
 RETURN (SELECT jsonb_build_object('source','vault_xml','paymentDate',min(x.paid_on),
     'currency',min(x.payment_unit),'rate',min(x.payment_rate),
     'sameRate',CASE WHEN min(x.payment_unit)=p.data->>'currency'
                       AND jsonb_typeof(p.data->'rate')='number'
       THEN min(x.payment_rate)::numeric=(p.data->>'rate')::numeric END)
   FROM public.erp27_mcp_payment_details(d) x WHERE x.payment_source='vault_xml'
   HAVING count(DISTINCT (x.paid_on,x.payment_unit,x.payment_rate::numeric))=1);
EXCEPTION WHEN no_data_found OR too_many_rows THEN RETURN NULL;
END $fn$;
REVOKE ALL ON FUNCTION public.erp27_mcp_rep_fx(public.lc_proposals) FROM PUBLIC,anon,authenticated,service_role;

-- Limitar el cambio a la proyección. Se conservan los filtros de empresa,
-- autorizaciones, paginación y límites de las consultas ya desplegadas.
DO $patch$
DECLARE ddl text:=pg_get_functiondef('public.erp27_mcp_inbox(text,jsonb)'::regprocedure);
  anchor text:=$q$'effectiveDate',p.data->>'date','receivedAt',p.created_at$q$;
  payments text:=$q$'currency',x.unit))$q$;
  reader text:='FROM public.erp27_mcp_payments(d) x';
BEGIN
 IF strpos(ddl,anchor)=0 THEN RAISE EXCEPTION 'Revisar la fecha efectiva del evento'; END IF;
 EXECUTE replace(ddl,anchor,anchor||$q$,
     'currency',CASE WHEN p.data->>'currency' IN ('MXN','USD','EUR') THEN p.data->>'currency' END,
     'rate',CASE WHEN jsonb_typeof(p.data->'rate')='number' THEN p.data->>'rate' END,
     'bankCurrency',CASE WHEN p.data->>'bankCurrency' IN ('MXN','USD') THEN p.data->>'bankCurrency' END,
     'bankRate',CASE WHEN jsonb_typeof(p.data->'bankRate')='number' THEN p.data->>'bankRate' END,
     'paymentDate',CASE WHEN p.kind='rep' AND p.source NOT LIKE 'supplier:%'
        THEN CASE WHEN p.data->>'paymentOn' ~ '^\d{4}-\d{2}-\d{2}$' THEN p.data->>'paymentOn' END
        WHEN p.kind IN ('rep','receipt','payment') THEN p.data->>'date' END,
     'fiscalPayment',CASE WHEN p.kind='rep' THEN public.erp27_mcp_rep_fx(ROW(p.*)::public.lc_proposals) END$q$);

 ddl:=pg_get_functiondef('public.erp27_mcp_file(text,jsonb)'::regprocedure);
 IF strpos(ddl,payments)=0 OR strpos(ddl,reader)=0 THEN RAISE EXCEPTION 'Revisar las aplicaciones del expediente'; END IF;
 ddl:=replace(ddl,payments,$q$'currency',x.unit,
      'paymentCurrency',x.payment_unit,'paymentRate',x.payment_rate,'paymentSource',x.payment_source))$q$);
 EXECUTE replace(ddl,reader,'FROM public.erp27_mcp_payment_details(d) x');
END $patch$;
