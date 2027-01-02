BEGIN;
-- Dos representaciones de una compra sintética. Ningún XML ni sello real.
DO $test$
DECLARE
  fiscal text:=upper(gen_random_uuid()::text);
  header text:='<?xml version="1.0" encoding="UTF-8"?>';
  cfdi text:='xmlns:cfdi="http://www.sat.gob.mx/cfd/4"';
  xsi text:='xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"';
  tfd text:='xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital"';
  attrs text:='Version="4.0" TipoDeComprobante="I" Moneda="MXN" Total="116.00" Sello="firma"';
  opening text:=format('<cfdi:Comprobante %s %s %s>',cfdi,xsi,attrs);
  moved text:=format('<cfdi:Comprobante %s %s %s>',xsi,attrs,cfdi);
  stamp text:=format('<tfd:TimbreFiscalDigital %s Version="1.1" UUID="%s" SelloCFD="firma" SelloSAT="sat"/>',tfd,fiscal);
  reordered text:=format('<tfd:TimbreFiscalDigital SelloSAT="sat" UUID="%s" %s SelloCFD="firma" Version="1.1"/>',fiscal,tfd);
  redundant text:=replace(reordered,' SelloCFD=',format(' %s SelloCFD=',xsi));
  original text:=header||opening||
    '<cfdi:Emisor Rfc="AAA010101AAA"/><cfdi:Receptor Rfc="BBB010101BBB"/>'
    '<cfdi:Conceptos><cfdi:Concepto Cantidad="1" Unidad="Caja" Descripcion="A /> B" Importe="100.00"/></cfdi:Conceptos>'
    '<cfdi:Complemento>'||stamp||'</cfdi:Complemento></cfdi:Comprobante>';
  vault text:=replace(replace(original,header,''),opening,moved);
  pretty text:=replace(replace(vault,'><',E'>\r\n  <'),'"/>','" />')||E'\r\n';
  alternate text:=replace(vault,stamp,redundant);
  item jsonb:=jsonb_build_object('state','active','uuid',lower(fiscal),'xml',original);
  other text; left_xml text; right_xml text; kind text;
BEGIN
  IF EXISTS (SELECT FROM unnest(ARRAY['anon','authenticated','service_role','authenticator']) r
    WHERE has_function_privilege(r,'public.lc_purchase_xml_format(text,xml)','EXECUTE'))
    THEN RAISE EXCEPTION 'El comparador de formato de compras debe ser interno'; END IF;

  -- Patrón de las 25 compras de Bóveda y variante con sangría de FP-000671.
  -- Aislar también el cambio en el timbre para no depender de la cabecera.
  FOREACH other IN ARRAY ARRAY[
    replace(original,header,replace(header,'UTF-8','utf-8')), replace(original,header,''),
    replace(original,opening,moved),vault,pretty,
    replace(original,stamp,reordered),replace(original,stamp,redundant),alternate
  ] LOOP
    IF other=original OR public.lc_cfdi_xml_matches('purchase',item,other) IS NOT TRUE
      OR public.lc_cfdi_xml_matches('purchase',item||jsonb_build_object('xml',other),original) IS NOT TRUE
      THEN RAISE EXCEPTION 'No reconoció el formato equivalente de compra en ambos sentidos: %',other; END IF;
  END LOOP;

  FOREACH kind IN ARRAY ARRAY['sale','sale_credit','purchase_credit','rep'] LOOP
    IF public.lc_cfdi_xml_matches(kind,item,alternate) IS NOT FALSE
      THEN RAISE EXCEPTION 'La excepción de compra alcanzó a %',kind; END IF;
  END LOOP;
  IF public.lc_cfdi_xml_matches('purchase',item||'{"state":"cancelled"}',alternate) IS NOT FALSE
    OR public.lc_cfdi_xml_matches('purchase',item||'{"state":"pending"}',alternate) IS NOT FALSE
    OR public.lc_cfdi_xml_matches('purchase',item||jsonb_build_object('uuid',gen_random_uuid()),alternate) IS NOT FALSE
    THEN RAISE EXCEPTION 'Aceptó una compra inactiva o con otro UUID'; END IF;

  -- Las diferencias admitidas no pueden ocultar cambios de datos o de ámbito.
  FOREACH other IN ARRAY ARRAY[
    replace(alternate,'Sello="firma"','Sello="otra"'),
    replace(alternate,'SelloCFD="firma"','SelloCFD="otra"'),
    replace(alternate,'SelloSAT="sat"','SelloSAT="otro"'),
    replace(alternate,'Total="116.00"','Total="117.00"'),
    replace(alternate,'Importe="100.00"','Importe="101.00"'),
    replace(alternate,'Cantidad="1"','Cantidad="2"'),
    replace(alternate,'Unidad="Caja"','Unidad="Cajas"'),
    replace(alternate,'A /> B','A/> B'),
    replace(alternate,'<cfdi:Emisor Rfc="AAA010101AAA"/><cfdi:Receptor Rfc="BBB010101BBB"/>',
      '<cfdi:Receptor Rfc="BBB010101BBB"/><cfdi:Emisor Rfc="AAA010101AAA"/>'),
    replace(alternate,'<cfdi:Comprobante ','<cfdi:Comprobante xsi:schemaLocation="urn:ajeno nuevo.xsd" '),
    replace(alternate,fiscal,gen_random_uuid()::text),
    replace(alternate,'TipoDeComprobante="I"','TipoDeComprobante="E"'),
    replace(alternate,'Cantidad="1" Unidad="Caja"','Unidad="Caja" Cantidad="1"'),
    replace(alternate,redundant,replace(redundant,xsi,'xmlns:xsi="urn:ajeno"')),
    replace(alternate,moved,replace(moved,xsi,'xmlns:xsi="urn:ajeno"')),
    replace(alternate,moved,replace(moved,xsi,'')),
    replace(alternate,'<cfdi:Complemento>','<cfdi:Complemento xmlns:xsi="urn:ajeno">'),
    replace(alternate,'<cfdi:Emisor ',format('<cfdi:Emisor %s ',xsi)),
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'||alternate,
    '<?xml version="1.0" encoding="ISO-8859-1"?>'||alternate,
    '<!DOCTYPE cfdi:Comprobante>'||alternate,
    '<?prueba dato?>'||alternate,
    replace(alternate,'</cfdi:Comprobante>','<cfdi:Addenda/></cfdi:Comprobante>')
  ] LOOP
    IF other=alternate OR public.lc_cfdi_xml_matches('purchase',item,other) IS NOT FALSE
      OR public.lc_cfdi_xml_matches('purchase',item||jsonb_build_object('xml',other),original) IS NOT FALSE
      THEN RAISE EXCEPTION 'Aceptó otro contenido en la compra: %',other; END IF;
  END LOOP;

  -- La única diferencia entre las copias es de formato. Ambas contienen la
  -- misma estructura no permitida, de modo que no basta comparar las cadenas.
  FOR left_xml,right_xml IN VALUES
    (replace(original,'<cfdi:Complemento>','<cfdi:Complemento xmlns:xsi="urn:ajeno">'),
     replace(alternate,'<cfdi:Complemento>','<cfdi:Complemento xmlns:xsi="urn:ajeno">')),
    (replace(original,header,'<!DOCTYPE cfdi:Comprobante>'),'<!DOCTYPE cfdi:Comprobante>'||alternate),
    (replace(original,header,'<?prueba dato?>'),'<?prueba dato?>'||alternate),
    (replace(original,'</cfdi:Comprobante>','<cfdi:Addenda/></cfdi:Comprobante>'),
     replace(alternate,'</cfdi:Comprobante>','<cfdi:Addenda/></cfdi:Comprobante>'))
  LOOP
    IF public.lc_cfdi_xml_matches('purchase',item||jsonb_build_object('xml',left_xml),right_xml) IS NOT FALSE
      THEN RAISE EXCEPTION 'No rechazó la estructura excluida en ambas copias'; END IF;
  END LOOP;
END $test$;
ROLLBACK;
