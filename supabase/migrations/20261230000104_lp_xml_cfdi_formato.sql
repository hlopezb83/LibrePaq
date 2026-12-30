-- El emisor y la Bóveda pueden serializar distinto un mismo CFDI. Conservar
-- siempre ambos originales. Aceptar sólo sangría y espacios antes de "/>".
CREATE FUNCTION public.lc_cfdi_xml_matches(p_kind text,p_item jsonb,p_xml text)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path='' AS $fn$
DECLARE
  incoming text:=p_item->>'xml';
  raw text;
  doc xml;
  compact text;
  expected text;
  ns text[][]:=ARRAY[ARRAY['c','http://www.sat.gob.mx/cfd/4'],
                     ARRAY['t','http://www.sat.gob.mx/TimbreFiscalDigital']];
BEGIN
  IF trim(p_xml)=trim(incoming) THEN RETURN true; END IF;
  IF (p_kind IN ('sale','purchase') AND p_item->>'state'='active'
      AND p_item->>'uuid' ~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
      AND octet_length(p_xml) BETWEEN 1 AND 5242880
      AND octet_length(incoming) BETWEEN 1 AND 5242880) IS NOT TRUE
    THEN RETURN false; END IF;

  FOREACH raw IN ARRAY ARRAY[p_xml,incoming] LOOP
    -- Excluir DTD, entidades declaradas, CDATA y comentarios antes del parser.
    IF position('<!' IN raw)>0 OR position('xml:space' IN raw)>0 THEN RETURN false; END IF;
    doc:=xmlparse(document raw);
    IF xpath_exists('//processing-instruction() | //c:Addenda | //*[text() and not(*)]
                     | //text()[normalize-space(.) != ""]',doc,ns)
       OR NOT xpath_exists('/c:Comprobante[@Version="4.0" and @TipoDeComprobante="I"
           and @Sello!="" and count(//t:TimbreFiscalDigital)=1]
           /c:Complemento/t:TimbreFiscalDigital[@Version="1.1" and @SelloSAT!="" and @SelloCFD=../../@Sello]',doc,ns)
       OR upper((xpath('//t:TimbreFiscalDigital/@UUID',doc,ns))[1]::text)
            IS DISTINCT FROM upper(p_item->>'uuid')
      THEN RETURN false; END IF;

    -- Consumir cada valor entre comillas completo. Así una descripción como
    -- "A /> B" permanece literal. Un "<" sin escapar sólo puede abrir una
    -- etiqueta, y ya se excluyeron nodos de texto, CDATA y contenido mixto.
    compact:=regexp_replace(btrim(raw,E' \t\r\n'),E'>[ \t\r\n]+<','><','g');
    compact:=regexp_replace(compact,$rx$("[^"]*"|'[^']*')|[ \t\r\n]+(/>)$rx$,'\1\2','g');
    IF expected IS NOT NULL AND compact IS DISTINCT FROM expected THEN RETURN false; END IF;
    expected:=compact;
  END LOOP;
  RETURN true;
EXCEPTION WHEN data_exception THEN
  RETURN false;
END $fn$;
REVOKE ALL ON FUNCTION public.lc_cfdi_xml_matches(text,jsonb,text)
  FROM PUBLIC,anon,authenticated,service_role,authenticator;

-- Sustituir exclusivamente el cotejo de documentos existentes en recepción
-- y aprobación. Conservar los permisos, controles fiscales e inserción literal.
DO $patch$
DECLARE
  reception text:=pg_get_functiondef('public.lc_fiscal_matches(text,text,jsonb,text,public.cfdi_documents)'::regprocedure);
  approval text:=pg_get_functiondef('public.lc_document_base(public.lc_proposals,jsonb,text)'::regprocedure);
  old_match text:=$old$trim(d.xml_raw)=trim(p_item->>'xml')$old$;
  old_diff text:=$old$trim(doc.xml_raw)<>trim(p_event.data->>'xml')$old$;
BEGIN
  IF cardinality(string_to_array(reception,old_match))<>2 OR cardinality(string_to_array(approval,old_diff))<>2
    THEN RAISE EXCEPTION 'Cambió el cotejo de XML de LibreCarga'; END IF;
  EXECUTE replace(reception,old_match,'public.lc_cfdi_xml_matches(p_kind,p_item,d.xml_raw)');
  EXECUTE replace(approval,old_diff,'NOT public.lc_cfdi_xml_matches(p_event.kind,p_event.data,doc.xml_raw)');
END $patch$;
