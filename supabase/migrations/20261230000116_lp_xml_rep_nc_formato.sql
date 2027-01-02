-- El emisor y la Bóveda pueden serializar distinto un mismo CFDI. Conservar
-- siempre ambos originales. Aceptar sólo sangría y espacios antes de "/>".
CREATE OR REPLACE FUNCTION public.lc_cfdi_xml_matches(p_kind text,p_item jsonb,p_xml text)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path='' AS $fn$
DECLARE
  incoming text:=p_item->>'xml';
  raw text;
  doc xml;
  compact text;
  expected text;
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
    IF expected IS NOT NULL AND compact IS DISTINCT FROM expected THEN RETURN false; END IF;
    expected:=compact;
  END LOOP;
  RETURN true;
EXCEPTION WHEN data_exception THEN
  RETURN false;
END $fn$;

-- La vista previa usa el mismo criterio que la recepción y la aprobación.
-- Los XML se leen en el servidor y la respuesta sólo indica coincidencia.
CREATE FUNCTION public.lc_preview_xml_matches(p_company text,p_event uuid,p_uuid text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE
  company_rfc text;
BEGIN
  IF public.lc_customer_actor() IS NOT TRUE OR public.has_company_role(p_company,'CONTADOR') IS NOT TRUE
    THEN RAISE EXCEPTION 'LC_FORBIDDEN'; END IF;
  SELECT l.rfc INTO company_rfc FROM public.lc_links l JOIN public.companies c ON c.id=l.company_id
    AND c.librecarga_enabled AND upper(trim(c.rfc))=l.rfc WHERE l.company_id=p_company AND l.active;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_NOT_CONNECTED'; END IF;
  RETURN EXISTS (
    SELECT FROM public.lc_proposals e JOIN public.cfdi_documents d ON d.company_id=e.company_id
      AND upper(d.uuid)=upper(e.data->>'uuid') AND upper(d.uuid)=upper(p_uuid)
    WHERE e.company_id=p_company AND e.id=p_event AND e.data->>'state'='active'
      AND e.kind IN ('sale','purchase','sale_credit','purchase_credit','rep')
      AND e.status IN ('pending','blocked','linked') AND e.data->>'foreign' IS DISTINCT FROM 'true'
      AND d.status_sat='VIGENTE' AND nullif(trim(d.xml_raw),'') IS NOT NULL
      AND nullif(trim(e.data->>'xml'),'') IS NOT NULL
      AND public.lc_fiscal_matches(e.kind,e.source,e.data,company_rfc,d)
  );
END $fn$;
REVOKE ALL ON FUNCTION public.lc_preview_xml_matches(text,uuid,text)
  FROM PUBLIC,anon,authenticated,service_role,authenticator;
GRANT EXECUTE ON FUNCTION public.lc_preview_xml_matches(text,uuid,text) TO authenticated;

-- Conservar el diagnóstico fiscal y comparar el formato sólo en la página leída.
DO $patch$
DECLARE
  report text:=pg_get_functiondef('public.lc_history_report(text,integer,integer,text,integer,text)'::regprocedure);
  old_xml text:=$old$'confirmed',confirmed,'xml',xml,'journalFolio'$old$;
BEGIN
  IF cardinality(string_to_array(report,old_xml))<>2
    THEN RAISE EXCEPTION 'Cambió la presentación del XML en el histórico de LibreCarga'; END IF;
  EXECUTE replace(report,old_xml,$new$'confirmed',confirmed,'xml',CASE
    WHEN xml='different' AND EXISTS (
      SELECT FROM public.lc_proposals e JOIN public.cfdi_documents d
        ON d.company_id=e.company_id AND d.id=page.doc_id
      WHERE e.company_id=p_company AND e.id=page.id
        AND public.lc_cfdi_xml_matches(e.kind,e.data,d.xml_raw)
    ) THEN 'equivalent' ELSE xml END,'journalFolio'$new$);
END $patch$;
NOTIFY pgrst,'reload schema';
