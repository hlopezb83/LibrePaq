BEGIN;
DO $test$
DECLARE
  fiscal text:=upper(gen_random_uuid()::text);
  stamp text:=format('<t:TimbreFiscalDigital UUID="%s" Version="1.1" SelloCFD="A" SelloSAT="B"/>',fiscal);
  body text:='<?xml version="1.0" encoding="UTF-8"?>'
    '<c:Comprobante xmlns:c="http://www.sat.gob.mx/cfd/4" xmlns:t="http://www.sat.gob.mx/TimbreFiscalDigital" '
    'Version="4.0" TipoDeComprobante="I" Total="116.00" Sello="A">'
    '<c:Emisor Rfc="AAA010101AAA"/><c:Receptor Rfc="BBB010101BBB"/>'
    '<c:Conceptos><c:Concepto Descripcion="A /> B" Unidad=''C /> D''/></c:Conceptos>'
    '<c:Complemento>'||stamp||'</c:Complemento></c:Comprobante>';
  item jsonb:=jsonb_build_object('state','active','uuid',lower(fiscal),'xml',body);
  pretty text:=replace(replace(body,'><',E'>\r\n\t<'),'"/>','" />')||E'\r\n';
  other text;
BEGIN
  IF public.lc_cfdi_xml_matches('sale',item,replace(body,'"/>','" />')) IS NOT TRUE
    OR public.lc_cfdi_xml_matches('purchase',item,pretty) IS NOT TRUE
    OR public.lc_cfdi_xml_matches('sale',item||jsonb_build_object('xml',pretty),body) IS NOT TRUE
    OR public.lc_cfdi_xml_matches('rep',item,' '||body||' ') IS NOT TRUE
    THEN RAISE EXCEPTION 'No reconoció un cambio de formato'; END IF;

  IF public.lc_cfdi_xml_matches('rep',item,pretty) IS NOT FALSE
    OR public.lc_cfdi_xml_matches('sale_credit',item,pretty) IS NOT FALSE
    OR public.lc_cfdi_xml_matches('purchase',item||'{"state":"cancelled"}',pretty) IS NOT FALSE
    OR public.lc_cfdi_xml_matches('sale',item||jsonb_build_object('uuid',gen_random_uuid()),pretty) IS NOT FALSE
    OR public.lc_cfdi_xml_matches('sale',item,NULL) IS NOT FALSE
    THEN RAISE EXCEPTION 'Se amplió el alcance del cotejo'; END IF;

  FOREACH other IN ARRAY ARRAY[
    replace(body,'116.00','117.00'), replace(body,'AAA010101AAA','AAA010101AAB'),
    replace(body,'BBB010101BBB','BBB010101BBC'), replace(body,fiscal,gen_random_uuid()::text),
    replace(body,'Sello="A"','Sello="Z"'), replace(body,'SelloSAT="B"','SelloSAT="Z"'),
    replace(body,'A /> B','A/> B'), replace(body,'C /> D','C/> D'),
    replace(body,'A /> B',E'A\t/> B'), replace(body,'A /> B','A  /> B'),
    replace(body,'116.00','116.0&#48;'), replace(body,'<c:Concepto ','<c:Concepto Extra="1" '),
    replace(body,'</c:Conceptos>',''), replace(body,stamp,stamp||stamp)
  ] LOOP
    IF public.lc_cfdi_xml_matches('sale',item,other) IS NOT FALSE THEN
      RAISE EXCEPTION 'Aceptó un cambio de contenido';
    END IF;
  END LOOP;

  -- Aunque las dos copias tengan el mismo contenido, estas estructuras
  -- quedan fuera de la excepción para diferencias de formato.
  FOREACH other IN ARRAY ARRAY[
    replace(body,'?><','?><!DOCTYPE c:Comprobante><'), replace(body,'?><','?><?otra instruccion?><'),
    replace(body,'<c:Conceptos>','<c:Conceptos xml:space="preserve">'),
    replace(body,'<c:Conceptos>','<c:Conceptos>texto'), replace(body,'<c:Conceptos>','<c:Conceptos><![CDATA[ ]]>'),
    replace(body,'<c:Conceptos>','<c:Conceptos><c:Texto> </c:Texto>'),
    replace(body,'<c:Conceptos>','<c:Conceptos><!-- nota -->'), replace(body,'<c:Conceptos>','<c:Conceptos><c:Addenda/>'),
    replace(body,stamp,stamp||stamp), replace(body,stamp,''), replace(body,'</c:Conceptos>',''),
    replace(body,'SelloCFD="A"','SelloCFD="Z"'), replace(body,'/cfd/4','/cfd/3')
  ] LOOP
    IF public.lc_cfdi_xml_matches('purchase',item||jsonb_build_object('xml',other),replace(other,'><',E'>\n<')) IS NOT FALSE
      THEN RAISE EXCEPTION 'Aceptó un documento fuera del formato admitido'; END IF;
  END LOOP;

  IF EXISTS (SELECT FROM unnest(ARRAY['anon','authenticated','service_role','authenticator']) r
    WHERE has_function_privilege(r,'public.lc_cfdi_xml_matches(text,jsonb,text)','EXECUTE'))
    THEN RAISE EXCEPTION 'El comparador debe ser interno'; END IF;
END $test$;
ROLLBACK;
