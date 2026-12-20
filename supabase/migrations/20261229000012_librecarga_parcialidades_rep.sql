-- La Bóveda histórica puede tener el XML sin el desglose JSON. La moneda y
-- el tipo de cambio pertenecen a Pago y no a la deuda ni a EquivalenciaDR.
CREATE FUNCTION public.lc_rep_parts(p_related jsonb,p_xml text)
RETURNS TABLE(invoice text,partial_no numeric,unit text,rate numeric)
LANGUAGE plpgsql STABLE SET search_path='' AS $$
BEGIN
  IF jsonb_typeof(p_related) IS DISTINCT FROM 'array' THEN p_related:='[]'; END IF;
  IF jsonb_array_length(p_related)>0 AND NOT EXISTS (
    SELECT FROM jsonb_array_elements(p_related) x WHERE x->>'numParcialidad' IS NULL
  ) THEN
    RETURN QUERY SELECT upper(trim(x->>'idDocumento')),
      CASE WHEN x->>'numParcialidad' ~ '^[0-9]+$' THEN (x->>'numParcialidad')::numeric ELSE 0 END,
      upper(trim(x->>'pagoMoneda')),
      CASE WHEN x->>'pagoTipoCambio' ~ '^[0-9]+([.][0-9]+)?$' THEN (x->>'pagoTipoCambio')::numeric END
    FROM jsonb_array_elements(p_related) x;
  ELSIF xml_is_well_formed_document(p_xml) THEN
    RETURN QUERY SELECT upper(trim(x.debt)),
      CASE WHEN x.seq ~ '^[0-9]+$' THEN x.seq::numeric ELSE 0 END,
      upper(trim(x.cur)),CASE WHEN x.fx ~ '^[0-9]+([.][0-9]+)?$' THEN x.fx::numeric END
    FROM XMLTABLE('/*[local-name()="Comprobante"]/*[local-name()="Complemento"]/*[local-name()="Pagos"]/*[local-name()="Pago"]/*[local-name()="DoctoRelacionado"]'
      PASSING xmlparse(document p_xml) COLUMNS debt text PATH '@IdDocumento',
        seq text PATH '@NumParcialidad',cur text PATH '../@MonedaP',fx text PATH '../@TipoCambioP') x;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.lc_rep_parts(jsonb,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.lc_rep_check(p_company text,p_event uuid,p_rep text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  e public.lc_proposals;
  doc public.cfdi_documents;
  fiscal text:=upper(trim(p_rep));
  side text;
  part record;
  used text[]:='{}';
  key text;
BEGIN
  IF public.lc_customer_actor() IS NOT TRUE OR public.has_company_role(p_company,'CONTADOR') IS NOT TRUE
    THEN RAISE EXCEPTION 'LC_FORBIDDEN'; END IF;
  PERFORM 1 FROM public.lc_links l JOIN public.companies c ON c.id=l.company_id AND c.librecarga_enabled
    AND upper(trim(c.rfc))=l.rfc WHERE l.company_id=p_company AND l.active FOR SHARE OF l;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_NOT_CONNECTED'; END IF;
  SELECT * INTO e FROM public.lc_proposals WHERE id=p_event AND company_id=p_company AND kind='rep';
  IF NOT FOUND OR e.status NOT IN ('pending','blocked') OR nullif(fiscal,'') IS NULL
    OR e.data->>'state' IN ('cancelled','excluded') OR e.source NOT LIKE 'supplier:%'
      AND upper(trim(e.data->>'uuid')) IS DISTINCT FROM fiscal THEN RAISE EXCEPTION 'LC_REP_UNVERIFIED'; END IF;
  side:=CASE WHEN e.source LIKE 'supplier:%' THEN 'RECIBIDO' ELSE 'EMITIDO' END;
  SELECT * INTO doc FROM public.cfdi_documents WHERE company_id=p_company AND upper(uuid)=fiscal FOR SHARE;
  IF FOUND THEN
    IF doc.tipo_comprobante<>'P' OR doc.direction<>side OR doc.status_sat<>'VIGENTE'
      THEN RAISE EXCEPTION 'LC_REP_UNVERIFIED'; END IF;
  ELSIF side='RECIBIDO' OR xml_is_well_formed_document(e.data->>'xml') IS NOT TRUE THEN
    RAISE EXCEPTION 'LC_REP_UNVERIFIED';
  END IF;
  IF e.data->>'currency' IN ('USD','EUR') AND coalesce((e.data->>'rate')::numeric,0)<=1
    THEN RAISE EXCEPTION 'LC_BANK_CURRENCY'; END IF;
  -- En copias antiguas puede haber desglose pero faltar MonedaP en el JSON.
  -- La conversión del XML no se debe perder al leer esos campos parciales.
  IF jsonb_typeof(doc.related_docs)='array' AND doc.xml_raw LIKE '%MonedaP%' AND EXISTS (
    SELECT FROM public.lc_rep_parts(NULL,doc.xml_raw) x WHERE x.unit IN ('USD','EUR') AND coalesce(x.rate,0)<=1
  ) THEN RAISE EXCEPTION 'LC_BANK_CURRENCY'; END IF;
  FOR part IN SELECT * FROM public.lc_rep_parts(doc.related_docs,coalesce(nullif(trim(doc.xml_raw),''),e.data->>'xml')) LOOP
    IF nullif(part.invoice,'') IS NULL OR part.partial_no<1 THEN RAISE EXCEPTION 'LC_REP_UNVERIFIED'; END IF;
    IF part.unit IN ('USD','EUR') AND coalesce(part.rate,0)<=1 THEN RAISE EXCEPTION 'LC_BANK_CURRENCY'; END IF;
    key:=part.invoice||':'||part.partial_no;
    IF key=ANY(used) OR EXISTS (
      SELECT FROM public.cfdi_documents d WHERE d.company_id=p_company AND d.direction=side
        AND d.tipo_comprobante='P' AND d.status_sat='VIGENTE' AND upper(d.uuid)<>fiscal
        AND (position(part.invoice IN upper(d.xml_raw))>0 OR position(part.invoice IN upper(d.related_docs::text))>0)
        AND EXISTS (SELECT FROM public.lc_rep_parts(d.related_docs,d.xml_raw) other
          WHERE other.invoice=part.invoice AND other.partial_no=part.partial_no)
    ) THEN RAISE EXCEPTION 'LC_REP_DUPLICATE'; END IF;
    used:=array_append(used,key);
  END LOOP;
  IF cardinality(used)=0
    THEN RAISE EXCEPTION 'LC_REP_UNVERIFIED'; END IF;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.lc_rep_check(text,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.lc_rep_check(text,uuid,text) TO authenticated;

-- El punto de aprobación ya bloquea la vinculación y la propuesta. Insertar
-- aquí el mismo control de la vista previa, antes de reservar aplicaciones.
DO $guard$
DECLARE
  body text:=pg_get_functiondef('public.lc_customer_review(text,uuid,text,text,jsonb,jsonb,jsonb)'::regprocedure);
  anchor text:='SELECT * INTO e FROM public.lc_proposals WHERE company_id=p_company AND id=p_event FOR UPDATE;';
BEGIN
  IF array_length(string_to_array(body,anchor),1)<>2 OR position('lc_review_before_treasury' IN body)=0 THEN
    RAISE EXCEPTION 'Revisar el punto de control de tesorería';
  END IF;
  EXECUTE replace(body,anchor,anchor||$addition$
    IF e.kind='rep' AND nullif(coalesce(p_poliza->>'repUuid',e.data->>'uuid'),'') IS NOT NULL
      AND e.data->>'state' NOT IN ('cancelled','excluded') AND
      (e.status='pending' OR e.status='blocked' AND e.source LIKE 'supplier:%' AND p_poliza->>'repUuid' IS NOT NULL)
      THEN PERFORM public.lc_rep_check(p_company,p_event,coalesce(p_poliza->>'repUuid',e.data->>'uuid')); END IF;
    IF e.status='pending' AND e.data->>'state'='active' AND e.kind IN ('payment','receipt')
      AND (e.data->>'currency' IN ('USD','EUR') AND coalesce((e.data->>'rate')::numeric,0)<=1
        OR e.data->>'bankCurrency' IN ('USD','EUR') AND coalesce((e.data->>'bankRate')::numeric,0)<=1)
      THEN RAISE EXCEPTION 'LC_BANK_CURRENCY'; END IF;
$addition$);
END $guard$;
NOTIFY pgrst,'reload schema';
