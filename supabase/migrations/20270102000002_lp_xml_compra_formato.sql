-- Comparar la serialización de compras timbradas conservando los XML originales.
CREATE FUNCTION public.lc_purchase_xml_format(p_xml text,p_doc xml)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path='' AS $fn$
  WITH document AS MATERIALIZED (
    SELECT regexp_replace(p_xml,
      $re$^<\?xml[ \t\r\n]+version[ \t\r\n]*=[ \t\r\n]*("1\.0"|'1\.0')[ \t\r\n]+encoding[ \t\r\n]*=[ \t\r\n]*("[Uu][Tt][Ff]-8"|'[Uu][Tt][Ff]-8')[ \t\r\n]*\?>$re$, '') AS body,
      -- No ordenar otro nodo que use el mismo nombre con un prefijo redefinido.
      CASE WHEN xpath_exists('/*[count(//*[name()="'||stamp.name||'"])=1]',p_doc)
        THEN stamp.name END AS stamp_name,
      xpath_exists('/*[namespace::*[name()="xsi" and .="http://www.w3.org/2001/XMLSchema-instance"]]',p_doc)
        AND NOT xpath_exists('//*[namespace::*[name()="xsi" and .!="http://www.w3.org/2001/XMLSchema-instance"]]',p_doc)
        AS redundant_xsi,
      $re$(<(/?[[:alpha:]_][[:alnum:]_.:-]*)((?:[ \t\r\n]+[[:alpha:]_][[:alnum:]_.:-]*[ \t\r\n]*=[ \t\r\n]*(?:"[^"]*"|'[^']*'))*)[ \t\r\n]*(/?)>)$re$ AS tag_pattern
    FROM (SELECT (xpath('name(//t:TimbreFiscalDigital)',p_doc,
      ARRAY[ARRAY['t','http://www.sat.gob.mx/TimbreFiscalDigital']]))[1]::text AS name) stamp
  )
  SELECT (
    SELECT string_agg(
      CASE WHEN tag.ordinality=1 OR stamp.is_stamp THEN
        '<'||tag.parts[2]||coalesce(attrs.sorted,'')||tag.parts[4]||'>'
      ELSE tag.parts[1] END,
      '' ORDER BY tag.ordinality)
    FROM regexp_matches(document.body,document.tag_pattern,'g') WITH ORDINALITY AS tag(parts,ordinality)
    CROSS JOIN LATERAL (
      SELECT coalesce(tag.parts[2]=document.stamp_name,false) AS is_stamp
    ) stamp
    LEFT JOIN LATERAL (
      SELECT string_agg(' '||a.parts[1]||'='||a.parts[2],'' ORDER BY a.parts[1] COLLATE "C") AS sorted
      FROM regexp_matches(tag.parts[3],
        $re$([[:alpha:]_][[:alnum:]_.:-]*)[ \t\r\n]*=[ \t\r\n]*("[^"]*"|'[^']*')$re$,'g') AS a(parts)
      WHERE (tag.ordinality=1 OR stamp.is_stamp)
        AND NOT (stamp.is_stamp AND document.redundant_xsi AND a.parts[1]='xmlns:xsi'
        AND a.parts[2] IN ('"http://www.w3.org/2001/XMLSchema-instance"',
                          '''http://www.w3.org/2001/XMLSchema-instance'''))
    ) attrs ON true
  )
  FROM document
  WHERE btrim(regexp_replace(body,tag_pattern,'','g'),E' \t\r\n')='';
$fn$;

REVOKE ALL ON FUNCTION public.lc_purchase_xml_format(text,xml)
  FROM PUBLIC,anon,authenticated,service_role,authenticator;

CREATE OR REPLACE FUNCTION public.lc_cfdi_xml_matches(p_kind text,p_item jsonb,p_xml text)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path='' AS $fn$
DECLARE
  incoming text:=p_item->>'xml';
  raw text;
  doc xml;
  compact text;
  expected text;
  expected_doc xml;
  formatted text;
  fiscal_type text:=CASE
    WHEN p_kind IN ('sale','purchase') THEN 'I'
    WHEN p_kind IN ('sale_credit','purchase_credit') THEN 'E'
    WHEN p_kind='rep' THEN 'P'
  END;
  ns text[][]:=ARRAY[ARRAY['c','http://www.sat.gob.mx/cfd/4'],
                     ARRAY['t','http://www.sat.gob.mx/TimbreFiscalDigital'],
                     ARRAY['p','http://www.sat.gob.mx/Pagos20']];
BEGIN
  IF trim(p_xml)=trim(incoming) THEN RETURN true; END IF;
  IF (fiscal_type IS NOT NULL AND p_item->>'state'='active'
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
       OR NOT xpath_exists('/c:Comprobante[@Version="4.0" and @TipoDeComprobante="'||fiscal_type||'"
           and @Sello!="" and count(//t:TimbreFiscalDigital)=1]
           /c:Complemento/t:TimbreFiscalDigital[@Version="1.1" and @SelloSAT!="" and @SelloCFD=../../@Sello]',doc,ns)
       OR (fiscal_type='P' AND NOT xpath_exists(
         '/c:Comprobante[count(//p:Pagos)=1]/c:Complemento/p:Pagos[@Version="2.0"]
          /p:Pago/p:DoctoRelacionado[string-length(normalize-space(@IdDocumento))>0]',doc,ns))
       OR upper((xpath('//t:TimbreFiscalDigital/@UUID',doc,ns))[1]::text)
            IS DISTINCT FROM upper(p_item->>'uuid')
      THEN RETURN false; END IF;

    -- Consumir cada valor entre comillas completo. Así una descripción como
    -- "A /> B" permanece literal. Un "<" sin escapar sólo puede abrir una
    -- etiqueta, y ya se excluyeron nodos de texto, CDATA y contenido mixto.
    compact:=regexp_replace(btrim(raw,E' \t\r\n'),E'>[ \t\r\n]+<','><','g');
    compact:=regexp_replace(compact,$rx$("[^"]*"|'[^']*')|[ \t\r\n]+(/>)$rx$,'\1\2','g');
    IF expected IS NOT NULL AND compact IS DISTINCT FROM expected THEN
      IF p_kind IS DISTINCT FROM 'purchase' THEN RETURN false; END IF;
      formatted:=public.lc_purchase_xml_format(expected,expected_doc);
      RETURN (formatted=public.lc_purchase_xml_format(compact,doc)) IS TRUE;
    END IF;
    expected:=compact;
    expected_doc:=doc;
  END LOOP;
  RETURN true;
EXCEPTION WHEN data_exception THEN
  RETURN false;
END $fn$;
