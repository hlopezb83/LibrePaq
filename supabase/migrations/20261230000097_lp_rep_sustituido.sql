-- El UUID relacionado de un REP suele identificar la factura. Sólo el XML del
-- timbre permite distinguir una sustitución 04 de otra parcialidad de la venta.
CREATE FUNCTION public.erp_rep_xml(raw text)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE STRICT SECURITY INVOKER SET search_path='' AS $fn$
DECLARE x xml; head text := '/*[local-name()="Comprobante" and @TipoDeComprobante="P"]';
  comp text := head || '/*[local-name()="Complemento"]';
  docs jsonb; links text[];
BEGIN
  raw:=ltrim(raw,chr(65279));
  IF octet_length(raw)>5242880 OR raw LIKE '%<!DOCTYPE%' OR NOT xml_is_well_formed_document(raw)
    THEN RETURN NULL; END IF;
  x := xmlparse(document raw);
  SELECT array_agg(upper(v::text)) INTO links FROM unnest(xpath(head ||
    '/*[local-name()="CfdiRelacionados" and @TipoRelacion="04"]/*[local-name()="CfdiRelacionado"]/@UUID',x)) v;
  -- Comparar todas las aplicaciones, no el monto ni el TC que se está corrigiendo.
  SELECT jsonb_agg(jsonb_build_array(upper(d),n,f,mon) ORDER BY upper(d),n,f,mon) INTO docs
    FROM XMLTABLE('/*[local-name()="Comprobante"]/*[local-name()="Complemento"]/*[local-name()="Pagos"]/*[local-name()="Pago"]/*[local-name()="DoctoRelacionado"]'
      PASSING x COLUMNS d text PATH '@IdDocumento', n text PATH '@NumParcialidad',
        f text PATH 'substring(../@FechaPago,1,10)', mon text PATH '../@MonedaP') t
    HAVING bool_and(coalesce(d ~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
      AND n ~ '^[1-9][0-9]*$' AND f ~ '^\d{4}-\d{2}-\d{2}$' AND mon ~ '^[A-Z]{3}$',false));
  IF docs IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'links',links,
    'stamp',upper((xpath(comp||'/*[local-name()="TimbreFiscalDigital"]/@UUID',x))[1]::text),
    'issuer',upper((xpath(head||'/*[local-name()="Emisor"]/@Rfc',x))[1]::text),
    'recipient',upper((xpath(head||'/*[local-name()="Receptor"]/@Rfc',x))[1]::text),
    'payments',docs);
END $fn$;
REVOKE ALL ON FUNCTION public.erp_rep_xml(text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.erp_rep_xml(text) TO authenticated,service_role;

-- La lista es pequeña en comparación con los REP de una empresa. Evitar leer
-- todos los XML para cada bloque y no alterar datos fiscales históricos.
CREATE INDEX lp_rep_relaciones ON public.cfdi_documents(company_id)
  WHERE tipo_comprobante='P' AND xml_raw LIKE '%CfdiRelacionados%';
CREATE INDEX lp_rep_documento ON public.cfdi_documents(company_id,upper(uuid))
  WHERE tipo_comprobante='P';

CREATE FUNCTION public.erp_rep_pares(p_company text)
RETURNS TABLE(original_id text, original_uuid text, original_poliza text,
              nuevo_uuid text, nuevo_folio text, nueva_poliza text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $sql$
  WITH nuevos AS MATERIALIZED (
    SELECT upper(uuid) uuid, direction, upper(emisor_rfc) em,upper(receptor_rfc) re,
      concat(serie,folio) folio,poliza_id,public.erp_rep_xml(xml_raw) datos
    FROM public.cfdi_documents
    WHERE company_id=p_company AND tipo_comprobante='P' AND xml_raw LIKE '%CfdiRelacionados%'
      AND status_sat='VIGENTE' AND NOT coalesce(tipo_cambio_invalido,false)
  ), parejas AS MATERIALIZED (
    SELECT o.id,upper(o.uuid) anterior,o.poliza_id poliza,public.erp_rep_xml(o.xml_raw) previo,n.*
    FROM nuevos n
    CROSS JOIN LATERAL jsonb_array_elements_text(nullif(n.datos->'links','null'::jsonb)) u(ref)
    JOIN public.cfdi_documents o ON o.company_id=p_company AND o.tipo_comprobante='P' AND upper(o.uuid)=u.ref
    WHERE n.uuid<>u.ref AND n.uuid ~ '^[A-F0-9]{8}(-[A-F0-9]{4}){3}-[A-F0-9]{12}$'
      AND u.ref ~ '^[A-F0-9]{8}(-[A-F0-9]{4}){3}-[A-F0-9]{12}$'
      AND n.direction=o.direction AND n.em<>'' AND n.re<>'' AND n.em=upper(o.emisor_rfc) AND n.re=upper(o.receptor_rfc)
      AND n.datos->>'stamp'=n.uuid AND n.datos->>'issuer'=n.em AND n.datos->>'recipient'=n.re
  )
  SELECT DISTINCT p.id,p.anterior,p.poliza,p.uuid,p.folio,p.poliza_id FROM parejas p
    WHERE p.previo->>'stamp'=p.anterior AND p.previo->>'issuer'=p.em AND p.previo->>'recipient'=p.re
      AND p.previo->'payments'=p.datos->'payments'
$sql$;
REVOKE ALL ON FUNCTION public.erp_rep_pares(text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.erp_rep_pares(text) TO authenticated,service_role;

-- No elegir arbitrariamente una póliza cuando dos sustitutos aún figuran vigentes.
CREATE FUNCTION public.erp_rep_sustitutos(p_company text, p_ids text[])
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $sql$
  SELECT coalesce(jsonb_object_agg(id,doc),'{}'::jsonb) FROM (
    SELECT s.original_id id, CASE WHEN count(*)=1 THEN jsonb_build_object(
      'uuid',min(s.nuevo_uuid),'folio',coalesce(nullif(min(s.nuevo_folio),''),left(min(s.nuevo_uuid),8)),
      'polizaId',min(p.id),'polizaFolio',min(p.tipo||'-'||p.folio))
      ELSE jsonb_build_object('uuid','','folio','Varios REP por revisar','polizaId',NULL) END doc
    FROM public.erp_rep_pares(p_company) s LEFT JOIN public.polizas p ON p.company_id=p_company AND p.id=s.nueva_poliza
    WHERE cardinality(p_ids) BETWEEN 1 AND 100 AND s.original_id=ANY(p_ids)
    GROUP BY s.original_id
  ) q
$sql$;
REVOKE ALL ON FUNCTION public.erp_rep_sustitutos(text,text[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.erp_rep_sustitutos(text,text[]) TO authenticated,service_role;

-- Conservar filtros, paginación y permisos instalados. Detener la migración
-- ante una versión distinta de los tres predicados de pendientes.
DO $change$
DECLARE r record; ddl text; empty_query constant text := $q$btrim(filters->>'search')=''$q$;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public.erp_cfdi_index(text,jsonb)','valid AND poliza_id IS NULL AND tipo_comprobante<>''T''','id','p_company'),
    ('public.erp_count(text,text,integer,integer,text)','cf.poliza_id IS NULL AND cf.tipo_comprobante <> ''T''','cf.id','p_company'),
    ('public.get_despacho_monitor_summary(integer,integer)','cf.poliza_id IS NULL AND cf.tipo_comprobante <> ''T''','cf.id','c.id')
  ) AS z(signature,needle,col,company) LOOP
    ddl:=pg_get_functiondef(r.signature::regprocedure);
    IF strpos(ddl,r.needle)=0 OR strpos(ddl,'erp_rep_pares(')>0 THEN
      RAISE EXCEPTION 'Revisar el predicado de pendientes en %',r.signature;
    END IF;
    -- Sólo se amplía la búsqueda textual. El ejercicio, el mes y los demás filtros se conservan.
    IF r.signature='public.erp_cfdi_index(text,jsonb)' THEN
      IF strpos(ddl,empty_query)=0 THEN RAISE EXCEPTION 'Revisar la búsqueda de REP en %',r.signature; END IF;
      ddl:=replace(ddl,empty_query,empty_query||$q$ OR (
        tipo_comprobante='P' AND btrim(filters->>'search') ~* '^P-?[0-9]+$'
        AND lower(replace(btrim(coalesce(serie,''))||btrim(coalesce(folio,'')),'-','')) =
            lower(replace(btrim(filters->>'search'),'-','')))$q$);
    END IF;
    EXECUTE replace(ddl,r.needle,r.needle||format(' AND %s NOT IN (SELECT original_id FROM public.erp_rep_pares(%s))',r.col,r.company));
  END LOOP;
END $change$;

-- También se valida el guardado manual y por lote si el cliente estaba desactualizado.
-- Dejar que una póliza existente cambie el soporte al sustituto en la misma transacción.
CREATE FUNCTION public.erp_validar_enlace_rep()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $fn$
DECLARE u text; changing_link text;
BEGIN
  IF NEW.poliza_id IS NULL THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME='cfdi_documents' THEN
    IF NEW.tipo_comprobante<>'P' THEN RETURN NEW; END IF;
    IF TG_OP='UPDATE' AND NEW.poliza_id IS NOT DISTINCT FROM OLD.poliza_id THEN RETURN NEW; END IF;
    u:=upper(NEW.uuid);
  ELSE
    u:=upper(NEW.cfdi_uuid);
    IF TG_OP='UPDATE' THEN changing_link:=OLD.id; END IF;
    -- Serializar también altas manuales concurrentes, que no reclaman el CFDI por ID.
    PERFORM 1 FROM public.cfdi_documents WHERE company_id=NEW.company_id
      AND tipo_comprobante='P' AND upper(uuid)=u FOR UPDATE;
    IF NOT FOUND THEN RETURN NEW; END IF;
  END IF;
  IF EXISTS (WITH pares AS MATERIALIZED (SELECT * FROM public.erp_rep_pares(NEW.company_id))
    SELECT FROM pares r WHERE
      (r.original_uuid=u AND (r.original_poliza IS DISTINCT FROM NEW.poliza_id
        OR EXISTS (SELECT FROM public.poliza_cfdis l WHERE l.company_id=NEW.company_id
          AND upper(l.cfdi_uuid)=r.nuevo_uuid AND l.id IS DISTINCT FROM changing_link)))
      OR (r.nuevo_uuid=u AND (
        r.nueva_poliza<>NEW.poliza_id OR r.original_poliza<>NEW.poliza_id
        -- La RPC retira primero el enlace anterior. El puntero del original en la
        -- Bóveda se libera al final, por lo que no basta comparar los dos dueños.
        OR EXISTS (SELECT FROM public.poliza_cfdis l WHERE l.company_id=NEW.company_id
          AND l.id IS DISTINCT FROM changing_link AND (upper(l.cfdi_uuid)=r.original_uuid
            OR (upper(l.cfdi_uuid)=u AND l.poliza_id<>NEW.poliza_id)))
        OR (TG_TABLE_NAME='cfdi_documents' AND r.original_poliza=NEW.poliza_id AND NOT EXISTS (
          SELECT FROM public.poliza_cfdis l WHERE l.company_id=NEW.company_id
            AND l.poliza_id=NEW.poliza_id AND upper(l.cfdi_uuid)=u))
        OR (r.nueva_poliza IS DISTINCT FROM NEW.poliza_id AND EXISTS (
          SELECT FROM pares otro WHERE otro.original_id=r.original_id AND otro.nuevo_uuid<>u)))))
    THEN RAISE EXCEPTION 'Este cobro tiene un REP sustituto. Revisa la póliza existente en la Bóveda antes de contabilizar.'; END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.erp_validar_enlace_rep() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER lp_rep_vinculo BEFORE INSERT OR UPDATE OF poliza_id ON public.cfdi_documents
  FOR EACH ROW EXECUTE FUNCTION public.erp_validar_enlace_rep();
CREATE TRIGGER lp_rep_soporte BEFORE INSERT OR UPDATE OF poliza_id,cfdi_uuid ON public.poliza_cfdis
  FOR EACH ROW EXECUTE FUNCTION public.erp_validar_enlace_rep();
NOTIFY pgrst,'reload schema';
