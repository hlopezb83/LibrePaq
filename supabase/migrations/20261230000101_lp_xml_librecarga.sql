-- AG19. Una referencia opaca sólo permite cotejar el XML del emisor con su
-- organización vinculada. No es una URL ni una credencial de descarga.
CREATE TABLE public.erp27_xml_transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key_id uuid NOT NULL REFERENCES public.erp27_mcp_keys(id) ON DELETE CASCADE,
  org uuid NOT NULL,
  invoice uuid NOT NULL,
  receiver text NOT NULL,
  fingerprint text NOT NULL,
  expires_at timestamptz NOT NULL,
  redeemed_at timestamptz
);
CREATE INDEX erp27_xml_active ON public.erp27_xml_transfers(key_id,invoice,expires_at) WHERE redeemed_at IS NULL;
ALTER TABLE public.erp27_xml_transfers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.erp27_xml_transfers FROM PUBLIC,anon,authenticated,service_role,authenticator;

-- Leer la identidad del XML y comprobarla contra la Bóveda. Nunca certificar el
-- estado actual en el SAT ni modificar el documento al preparar o canjear.
CREATE FUNCTION public.erp27_original(p_company text,p_invoice uuid,p_issuer text)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $fn$
DECLARE d public.cfdi_documents; h record;
BEGIN
  SELECT * INTO STRICT d FROM public.cfdi_documents
    WHERE company_id=p_company AND upper(uuid)=upper(p_invoice::text) FOR SHARE;
  IF d.tipo_comprobante IS DISTINCT FROM 'I' OR d.direction IS DISTINCT FROM 'EMITIDO'
    OR d.emisor_rfc IS DISTINCT FROM p_issuer OR d.status_sat IS DISTINCT FROM 'VIGENTE'
    OR d.serie IS DISTINCT FROM '' OR d.folio !~ '^[1-9][0-9]{0,2}$'
    OR coalesce(octet_length(d.xml_raw),0) NOT BETWEEN 1 AND 1048576
    OR d.xml_raw ~* '<!(DOCTYPE|ENTITY)' THEN RAISE EXCEPTION 'MCP_EVIDENCE'; END IF;
  IF d.folio::int>=950 OR NOT xml_is_well_formed_document(d.xml_raw)
    THEN RAISE EXCEPTION 'MCP_EVIDENCE'; END IF;

  SELECT * INTO STRICT h FROM XMLTABLE(
    XMLNAMESPACES('http://www.sat.gob.mx/cfd/4' AS c,'http://www.sat.gob.mx/TimbreFiscalDigital' AS t),
    '/c:Comprobante[@Version="4.0" and @TipoDeComprobante="I" and not(string(@Serie))]'
      PASSING xmlparse(document d.xml_raw) COLUMNS
      issuer text PATH 'c:Emisor/@Rfc', receiver text PATH 'c:Receptor/@Rfc',
      invoice uuid PATH 'c:Complemento/t:TimbreFiscalDigital[@Version="1.1" and @SelloSAT!="" and @SelloCFD=../../@Sello]/@UUID',
      folio text PATH '@Folio', issued text PATH '@Fecha', currency text PATH '@Moneda', total numeric PATH '@Total'
  ) AS original;
  IF h.issuer IS DISTINCT FROM p_issuer OR h.receiver IS DISTINCT FROM d.receptor_rfc
    OR h.invoice IS DISTINCT FROM p_invoice OR h.folio IS DISTINCT FROM d.folio
    OR h.currency IS DISTINCT FROM d.moneda OR h.total IS DISTINCT FROM d.total
    OR h.issued IS NULL OR h.issued !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
    THEN RAISE EXCEPTION 'MCP_EVIDENCE'; END IF;
  RETURN jsonb_build_object('uuid',p_invoice,'emisor',p_issuer,'receptor',h.receiver,
    'folio',d.folio,'fecha',left(h.issued,10)::date,'xml',d.xml_raw,
    'huella',encode(sha256(convert_to(d.xml_raw,'UTF8')),'hex'));
EXCEPTION WHEN no_data_found OR too_many_rows OR data_exception THEN RAISE EXCEPTION 'MCP_EVIDENCE';
END $fn$;
REVOKE ALL ON FUNCTION public.erp27_original(text,uuid,text) FROM PUBLIC,anon,authenticated,service_role,authenticator;

-- erp27_mcp_call ya bloqueó la clave y verificó el acceso vigente a esta empresa.
CREATE FUNCTION public.erp27_prepare_xml(k public.erp27_mcp_keys, args jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $fn$
DECLARE l public.lc_links; x public.erp27_xml_transfers; doc jsonb;
BEGIN
  IF k.permission IS DISTINCT FROM 'prepare' OR args-ARRAY['uuid']<>'{}'
    OR coalesce(args->>'uuid','') !~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
    THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
  SELECT * INTO l FROM public.lc_links WHERE company_id=k.company_id AND active AND revoked_at IS NULL
    AND NOT source_suspended AND NOT receive_suspended FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'MCP_ACCESS'; END IF;
  doc:=public.erp27_original(k.company_id,(args->>'uuid')::uuid,l.rfc);
  SELECT * INTO x FROM public.erp27_xml_transfers WHERE key_id=k.id AND invoice=(args->>'uuid')::uuid
    AND redeemed_at IS NULL AND expires_at>clock_timestamp() FOR UPDATE;
  IF NOT FOUND THEN
    IF (SELECT count(*) FROM public.erp27_xml_transfers WHERE key_id=k.id
       AND redeemed_at IS NULL AND expires_at>clock_timestamp())>=10 THEN RAISE EXCEPTION 'MCP_LIMIT'; END IF;
    INSERT INTO public.erp27_xml_transfers(key_id,org,invoice,receiver,fingerprint,expires_at)
      VALUES(k.id,l.org_id,(args->>'uuid')::uuid,doc->>'receptor',doc->>'huella',
        least(k.expires_at,clock_timestamp()+interval '5 minutes')) RETURNING * INTO x;
  ELSIF x.fingerprint IS DISTINCT FROM doc->>'huella' THEN RAISE EXCEPTION 'MCP_VERSION'; END IF;
  RETURN jsonb_build_object('referencia',x.id,'uuid',x.invoice,'folio',doc->>'folio','vence',x.expires_at);
END $fn$;
REVOKE ALL ON FUNCTION public.erp27_prepare_xml(public.erp27_mcp_keys,jsonb)
  FROM PUBLIC,anon,authenticated,service_role,authenticator;

-- El token del enlace se comprueba de nuevo en la misma transacción. La
-- suspensión es un bloqueo de acceso. La pausa de los envíos queda intacta.
CREATE FUNCTION public.erp27_redeem_xml(p_hash text,p_org uuid,p_ref uuid,p_invoice uuid,p_receiver text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE l public.lc_links; k public.erp27_mcp_keys; x public.erp27_xml_transfers; doc jsonb;
BEGIN
  SELECT a.* INTO k FROM public.erp27_mcp_keys a JOIN public.erp27_xml_transfers t ON t.key_id=a.id
    WHERE t.id=p_ref AND t.org=p_org AND t.invoice=p_invoice AND t.receiver=p_receiver
    AND a.permission='prepare' AND a.revoked_at IS NULL AND a.expires_at>clock_timestamp() FOR SHARE OF a;
  IF NOT FOUND OR public.erp27_mcp_binding(k.company_id,k.actor) IS DISTINCT FROM k.binding
    THEN RAISE EXCEPTION 'LC_NOT_CONNECTED'; END IF;
  SELECT * INTO l FROM public.lc_links WHERE company_id=k.company_id AND org_id=p_org AND active
    AND token_hash=p_hash AND revoked_at IS NULL AND NOT source_suspended AND NOT receive_suspended FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_NOT_CONNECTED'; END IF;
  SELECT * INTO x FROM public.erp27_xml_transfers WHERE id=p_ref AND redeemed_at IS NULL
    AND expires_at>clock_timestamp() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_XML_EXPIRED'; END IF;
  doc:=public.erp27_original(k.company_id,p_invoice,l.rfc);
  IF x.fingerprint IS DISTINCT FROM doc->>'huella' OR x.receiver IS DISTINCT FROM doc->>'receptor'
    OR x.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'LC_XML_CHANGED'; END IF;
  UPDATE public.erp27_xml_transfers SET redeemed_at=clock_timestamp() WHERE id=x.id;
  RETURN doc||jsonb_build_object('org',p_org,'company',k.company_id);
END $fn$;
REVOKE ALL ON FUNCTION public.erp27_redeem_xml(text,uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role,authenticator;
GRANT EXECUTE ON FUNCTION public.erp27_redeem_xml(text,uuid,uuid,uuid,text) TO service_role;

-- El XML sólo se entrega al servidor vinculado, nunca a través del catálogo MCP.
DO $upgrade$
DECLARE
  api text:=pg_get_functiondef('public.erp27_mcp_call(text,text,jsonb)'::regprocedure);
  oauth text:=pg_get_functiondef('public.erp27_mcp_oauth_call(text,text,text,boolean,text,jsonb)'::regprocedure);
  anchor text:=$s$IF p_tool='expediente_poliza' THEN$s$;
  item text:=$s$'preparar_incorporacion'$s$;
BEGIN
  IF cardinality(string_to_array(api,anchor))<>2 OR cardinality(string_to_array(oauth,item))<>3
    THEN RAISE EXCEPTION 'Revisar el catálogo MCP antes de habilitar la transferencia de XML'; END IF;
  EXECUTE replace(oauth,item,item||$s$,'preparar_xml_librecarga'$s$);
  EXECUTE replace(api,anchor,$s$IF p_tool='preparar_xml_librecarga' AND k.permission='prepare' THEN
    RETURN public.erp27_prepare_xml(k,p_args);
  END IF;
  $s$||anchor);
END $upgrade$;
NOTIFY pgrst,'reload schema';
