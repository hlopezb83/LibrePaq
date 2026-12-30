-- Archivo documental. La autorización pertenece a la clave MCP y a su vínculo
-- vigente. El acuse sólo guarda UUID y resultados, nunca XML ni credenciales.
CREATE TABLE public.erp27_rep_transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key_id uuid NOT NULL REFERENCES public.erp27_mcp_keys(id) ON DELETE CASCADE,
  binding text NOT NULL,
  org uuid NOT NULL,
  documents text[] NOT NULL CHECK (cardinality(documents) BETWEEN 1 AND 10),
  expires_at timestamptz NOT NULL,
  redeemed_at timestamptz,
  fingerprint text,
  receipt jsonb,
  CHECK ((redeemed_at IS NULL)=(receipt IS NULL) AND (receipt IS NULL)=(fingerprint IS NULL))
);
CREATE INDEX erp27_rep_key ON public.erp27_rep_transfers(key_id,expires_at);
ALTER TABLE public.erp27_rep_transfers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.erp27_rep_transfers FROM PUBLIC,anon,authenticated,service_role,authenticator;

-- erp27_mcp_call bloqueó la clave y validó actor, empresa y permisos.
CREATE FUNCTION public.erp27_authorize_reps(k public.erp27_mcp_keys,args jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $fn$
DECLARE
  l public.lc_links; ticket public.erp27_rep_transfers; ids text[];
BEGIN
  IF k.permission IS DISTINCT FROM 'prepare' OR args-ARRAY['uuids','confirmar']<>'{}'
    OR args->'confirmar' IS DISTINCT FROM 'true'::jsonb OR jsonb_typeof(args->'uuids') IS DISTINCT FROM 'array'
    THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
  IF jsonb_array_length(args->'uuids') NOT BETWEEN 1 AND 10 THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
  SELECT array_agg(DISTINCT upper(id) ORDER BY upper(id)) INTO ids FROM jsonb_array_elements_text(args->'uuids') t(id)
    WHERE id ~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$';
  IF cardinality(ids) IS DISTINCT FROM jsonb_array_length(args->'uuids') THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;

  SELECT * INTO l FROM public.lc_links WHERE company_id=k.company_id AND active AND revoked_at IS NULL
    AND NOT source_suspended AND NOT receive_suspended FOR SHARE;
  IF NOT FOUND OR public.erp27_mcp_binding(k.company_id,k.actor) IS DISTINCT FROM k.binding
    THEN RAISE EXCEPTION 'MCP_ACCESS'; END IF;
  SELECT * INTO ticket FROM public.erp27_rep_transfers WHERE key_id=k.id AND binding=k.binding AND org=l.org_id
    AND documents=ids AND redeemed_at IS NULL AND expires_at>clock_timestamp() FOR UPDATE;
  IF NOT FOUND THEN
    IF (SELECT count(*) FROM public.erp27_rep_transfers WHERE key_id=k.id
      AND redeemed_at IS NULL AND expires_at>clock_timestamp())>=10 THEN RAISE EXCEPTION 'MCP_LIMIT'; END IF;
    INSERT INTO public.erp27_rep_transfers(key_id,binding,org,documents,expires_at)
      VALUES(k.id,k.binding,l.org_id,ids,least(k.expires_at,clock_timestamp()+interval '5 minutes'))
      RETURNING * INTO ticket;
  END IF;
  RETURN jsonb_build_object('referencia',ticket.id,'uuids',ids,'vence',ticket.expires_at);
END $fn$;
REVOKE ALL ON FUNCTION public.erp27_authorize_reps(public.erp27_mcp_keys,jsonb)
  FROM PUBLIC,anon,authenticated,service_role,authenticator;

-- El parser de SAT aporta los desgloses fiscales. XMLTABLE verifica la
-- estructura, los timbres y los importes directamente en el XML original.
CREATE FUNCTION public.erp27_check_rep(item jsonb,issuer_rfc text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $fn$
DECLARE
  raw text:=ltrim(item->>'xml',chr(65279)); data jsonb:=item->'datos';
  doc xml; h record; expected numeric; applications int;
BEGIN
  IF raw ~* '<!(DOCTYPE|ENTITY)|sin\s+valor\s+fiscal|(documento|cfdi)\s+de\s+pruebas?|\msandbox\M'
    OR NOT xml_is_well_formed_document(raw) THEN RAISE EXCEPTION 'LC_REP_INPUT'; END IF;
  doc:=xmlparse(document raw);
  SELECT * INTO STRICT h FROM XMLTABLE(
    XMLNAMESPACES('http://www.sat.gob.mx/cfd/4' AS c,'http://www.sat.gob.mx/TimbreFiscalDigital' AS t,
      'http://www.sat.gob.mx/Pagos20' AS p),
    '/c:Comprobante[@Version="4.0" and @TipoDeComprobante="P" and @Moneda="XXX" and @Total=0 and @SubTotal=0
      and count(c:Emisor)=1 and count(c:Receptor)=1 and count(c:Complemento/t:TimbreFiscalDigital)=1
      and count(c:Complemento/p:Pagos)=1 and count(c:Complemento/p:Pagos/p:Totales)=1]'
    PASSING doc COLUMNS
      issuer text PATH 'c:Emisor/@Rfc', recipient text PATH 'c:Receptor/@Rfc', issued text PATH '@Fecha',
      series text PATH '@Serie', folio text PATH '@Folio', cert text PATH '@NoCertificado',
      sat_cert text PATH 'c:Complemento/t:TimbreFiscalDigital/@NoCertificadoSAT',
      stamp text PATH 'c:Complemento/t:TimbreFiscalDigital[@Version="1.1" and normalize-space(@SelloSAT)!=""
        and normalize-space(@SelloCFD)!="" and @SelloCFD=../../@Sello]/@UUID',
      paid text PATH 'c:Complemento/p:Pagos/p:Pago[1]/@FechaPago',
      amount numeric PATH 'c:Complemento/p:Pagos[@Version="2.0"]/p:Totales/@MontoTotalPagos'
  ) a;
  IF (upper(h.stamp),h.issuer,h.recipient,coalesce(h.series,''),coalesce(h.folio,''),left(h.issued,10),
      left(h.paid,10),h.amount) IS DISTINCT FROM
    (item->>'uuid',issuer_rfc,data->>'receptorRfc',data->>'serie',data->>'folio',data->>'fecha',
      data->>'fechaPago',(data->>'total')::numeric)
    OR coalesce(h.recipient,'') !~ '^[A-ZÑ&]{3,4}[0-9]{6}[0-9A-Z]{3}$'
    OR coalesce(h.issued,'') !~ '^\d{4}-\d{2}-\d{2}T' OR h.paid IS NULL
    OR coalesce(h.cert,'') !~ '^[0-9]{20}$' OR h.cert ~ '^(20001|30001)000000'
    OR coalesce(h.sat_cert,'') !~ '^[0-9]{20}$' OR h.sat_cert ~ '^(20001|30001)000000'
    OR h.amount IS NULL OR h.amount<=0 OR data->>'uuid' IS DISTINCT FROM item->>'uuid'
    OR data->>'tipoComprobante' IS DISTINCT FROM 'P' OR data->>'emisorRfc' IS DISTINCT FROM issuer_rfc
    OR data->>'moneda' IS DISTINCT FROM 'MXN' OR data->'tipoCambio' IS DISTINCT FROM '1'::jsonb
    OR coalesce(data->'tipoCambioInvalido','false')<>'false'
    OR jsonb_typeof(data->'taxBreakdown') IS DISTINCT FROM 'object'
    OR jsonb_typeof(data->'relatedDocs') IS DISTINCT FROM 'array'
    THEN RAISE EXCEPTION 'LC_REP_INPUT'; END IF;

  SELECT round(sum(amount*coalesce(rate,1)),2),sum(n) INTO expected,applications
  FROM XMLTABLE(XMLNAMESPACES('http://www.sat.gob.mx/cfd/4' AS c,'http://www.sat.gob.mx/Pagos20' AS p),
    '/c:Comprobante/c:Complemento/p:Pagos/p:Pago' PASSING doc COLUMNS
    paid text PATH '@FechaPago',currency text PATH '@MonedaP',amount numeric PATH '@Monto',
    rate numeric PATH '@TipoCambioP',n int PATH 'count(p:DoctoRelacionado)') a
  HAVING bool_and(coalesce(n>0 AND amount>0 AND paid ~ '^\d{4}-\d{2}-\d{2}T'
    AND currency ~ '^[A-Z]{3}$' AND currency<>'XXX'
    AND CASE WHEN currency='MXN' THEN coalesce(rate,1)=1 ELSE rate>0 END,false));
  IF expected IS DISTINCT FROM h.amount OR applications IS DISTINCT FROM jsonb_array_length(data->'relatedDocs')
    OR data->>'uuidRelacionado' IS DISTINCT FROM data#>>'{relatedDocs,0,idDocumento}'
    OR EXISTS (
      SELECT FROM XMLTABLE(XMLNAMESPACES('http://www.sat.gob.mx/cfd/4' AS c,'http://www.sat.gob.mx/Pagos20' AS p),
       '/c:Comprobante/c:Complemento/p:Pagos/p:Pago/p:DoctoRelacionado' PASSING doc COLUMNS
       idx FOR ORDINALITY, invoice text PATH '@IdDocumento', seq int PATH '@NumParcialidad',
       amount numeric PATH '@ImpPagado', unit text PATH '@MonedaDR', paid text PATH '../@FechaPago',
       currency text PATH '../@MonedaP', rate numeric PATH '../@TipoCambioP') d
      CROSS JOIN LATERAL (SELECT data->'relatedDocs'->(d.idx-1) AS part) a
      WHERE coalesce(invoice,'') !~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' OR upper(invoice)=item->>'uuid'
        OR coalesce(seq,0)<1 OR coalesce(amount,0)<=0 OR coalesce(unit,'') !~ '^[A-Z]{3}$' OR unit='XXX'
        OR (upper(invoice),seq,round(amount,2),unit,left(paid,10),currency,coalesce(rate,1)) IS DISTINCT FROM
          (part->>'idDocumento',(part->>'numParcialidad')::int,(part->>'impPagado')::numeric,part->>'monedaDr',
           part->>'fechaPago',coalesce(part->>'pagoMoneda','MXN'),coalesce((part->>'pagoTipoCambio')::numeric,1))
    ) THEN RAISE EXCEPTION 'LC_REP_INPUT'; END IF;
EXCEPTION WHEN no_data_found OR too_many_rows OR data_exception THEN RAISE EXCEPTION 'LC_REP_INPUT';
END $fn$;
REVOKE ALL ON FUNCTION public.erp27_check_rep(jsonb,text) FROM PUBLIC,anon,authenticated,service_role,authenticator;

CREATE FUNCTION public.erp27_receive_reps(p_hash text,p_org uuid,p_ref uuid,p_docs jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE
  k public.erp27_mcp_keys; l public.lc_links; ticket public.erp27_rep_transfers;
  ids text[]; manifest text; item jsonb; data jsonb; old public.cfdi_documents;
  workspace text; owner_id text; quota int; inserted int:=0; state text; results jsonb:='{}'; response jsonb;
  month_start timestamptz:=date_trunc('month',now(),'America/Mexico_City');
BEGIN
  SELECT a.* INTO k FROM public.erp27_mcp_keys a JOIN public.erp27_rep_transfers t ON t.key_id=a.id
    WHERE t.id=p_ref AND t.org=p_org AND t.binding=a.binding AND a.permission='prepare'
      AND a.revoked_at IS NULL AND a.expires_at>clock_timestamp() FOR SHARE OF a;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_NOT_CONNECTED'; END IF;
  SELECT * INTO l FROM public.lc_links WHERE company_id=k.company_id AND org_id=p_org AND active
    AND token_hash=p_hash AND revoked_at IS NULL AND NOT source_suspended AND NOT receive_suspended FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_NOT_CONNECTED'; END IF;
  SELECT organization_id,user_id INTO workspace,owner_id FROM public.companies
    WHERE id=k.company_id AND librecarga_enabled AND upper(trim(rfc))=l.rfc FOR SHARE;
  IF NOT FOUND OR public.erp27_mcp_binding(k.company_id,k.actor) IS DISTINCT FROM k.binding
    THEN RAISE EXCEPTION 'LC_NOT_CONNECTED'; END IF;

  SELECT * INTO STRICT ticket FROM public.erp27_rep_transfers WHERE id=p_ref FOR UPDATE;
  IF jsonb_typeof(p_docs) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'LC_REP_INPUT'; END IF;
  IF jsonb_array_length(p_docs)<>cardinality(ticket.documents) OR EXISTS (
    SELECT FROM jsonb_array_elements(p_docs) a(d) WHERE jsonb_typeof(d->'xml') IS DISTINCT FROM 'string'
      OR octet_length(d->>'xml') NOT BETWEEN 1 AND 1048576 OR d-ARRAY['uuid','xml','datos']<>'{}')
    OR (SELECT sum(octet_length(d->>'xml')) FROM jsonb_array_elements(p_docs) a(d))>5242880
    THEN RAISE EXCEPTION 'LC_REP_INPUT'; END IF;
  SELECT array_agg(d->>'uuid' ORDER BY d->>'uuid'),
    encode(sha256(convert_to(jsonb_agg(d-'datos' ORDER BY pos)::text,'UTF8')),'hex')
    INTO ids,manifest FROM jsonb_array_elements(p_docs) WITH ORDINALITY a(d,pos);
  IF ids IS DISTINCT FROM ticket.documents THEN RAISE EXCEPTION 'LC_REP_INPUT'; END IF;
  IF ticket.redeemed_at IS NOT NULL THEN
    IF ticket.fingerprint IS DISTINCT FROM manifest THEN RAISE EXCEPTION 'LC_XML_CHANGED'; END IF;
    RETURN ticket.receipt;
  END IF;
  IF ticket.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'LC_XML_EXPIRED'; END IF;
  FOR item IN SELECT * FROM jsonb_array_elements(p_docs) LOOP
    PERFORM public.erp27_check_rep(item,l.rfc);
  END LOOP;

  -- El rol de servicio omite los triggers de cliente. Proteger cierres y
  -- contabilizar sólo altas reales del mes, incluso si el SAT ganó la carrera.
  LOCK TABLE public.period_locks IN SHARE MODE;
  SELECT max_cfdis_per_month INTO quota FROM public.workspace_quotas
    WHERE workspace_id=workspace OR user_id=owner_id ORDER BY (workspace_id=workspace) DESC LIMIT 1 FOR UPDATE;
  FOR item IN SELECT d FROM jsonb_array_elements(p_docs) a(d) ORDER BY d->>'uuid' LOOP
    data:=item->'datos';
    state:='existente';
    IF NOT EXISTS (SELECT FROM public.cfdi_documents
       WHERE company_id=k.company_id AND upper(uuid)=item->>'uuid') THEN
      IF EXISTS (SELECT FROM jsonb_array_elements(data->'relatedDocs') a(part)
        JOIN public.period_locks p ON p.company_id=k.company_id AND p.is_locked
          AND p.ejercicio=extract(year FROM (part->>'fechaPago')::date)
          AND p.periodo IN (13,extract(month FROM (part->>'fechaPago')::date)))
        THEN RAISE EXCEPTION 'LC_REP_PERIOD'; END IF;
      INSERT INTO public.cfdi_documents(id,company_id,uuid,direction,tipo_comprobante,serie,folio,fecha,fecha_pago,
        emisor_rfc,emisor_nombre,receptor_rfc,receptor_nombre,concepto_principal,clave_prod_serv,moneda,tipo_cambio,
        tipo_cambio_invalido,subtotal,descuento,iva_trasladado,isr_retenido,iva_retenido,total,metodo_pago,
        forma_pago,uso_cfdi,uuid_relacionado,exportacion,tax_breakdown,related_docs,xml_raw)
      VALUES('cfdi_'||gen_random_uuid(),k.company_id,item->>'uuid','EMITIDO','P',data->>'serie',data->>'folio',
        (data->>'fecha')::date AT TIME ZONE 'UTC',data->>'fechaPago',l.rfc,data->>'emisorNombre',data->>'receptorRfc',
        data->>'receptorNombre',data->>'conceptoPrincipal',data->>'claveProdServ','MXN',1,false,
        (data->>'subtotal')::numeric,0,(data->>'ivaTrasladado')::numeric,(data->>'isrRetenido')::numeric,
        (data->>'ivaRetenido')::numeric,(data->>'total')::numeric,'PUE',data->>'formaPago',data->>'usoCfdi',
        data->>'uuidRelacionado',data->>'exportacion',data->'taxBreakdown',data->'relatedDocs',item->>'xml')
      ON CONFLICT (company_id,uuid) DO NOTHING;
      IF FOUND THEN state:='archivado'; inserted:=inserted+1; END IF;
    END IF;
    IF state='existente' THEN
      SELECT * INTO STRICT old FROM public.cfdi_documents
        WHERE company_id=k.company_id AND upper(uuid)=item->>'uuid' FOR SHARE;
      IF (old.tipo_comprobante,old.direction,old.emisor_rfc,old.receptor_rfc,old.total,old.moneda,
          replace(ltrim(old.xml_raw,chr(65279)),E'\r\n',E'\n')) IS DISTINCT FROM
        ('P'::text,'EMITIDO'::text,l.rfc,data->>'receptorRfc',(data->>'total')::numeric,'MXN'::text,
          replace(ltrim(item->>'xml',chr(65279)),E'\r\n',E'\n'))
        THEN RAISE EXCEPTION 'LC_XML_CHANGED'; END IF;
    END IF;
    results:=results||jsonb_build_object(item->>'uuid',state);
  END LOOP;
  IF inserted>0 AND quota>=0 AND (SELECT count(*) FROM public.cfdi_documents d
    JOIN public.companies c ON c.id=d.company_id WHERE d.created_at>=month_start
      AND (c.organization_id=workspace OR (c.organization_id IS NULL AND c.user_id=owner_id)))>quota
    THEN RAISE EXCEPTION 'LC_REP_QUOTA'; END IF;

  SELECT jsonb_build_object('resultados',jsonb_agg(jsonb_build_object('uuid',d->>'uuid',
    'estado',results->(d->>'uuid')) ORDER BY pos)) INTO response
    FROM jsonb_array_elements(p_docs) WITH ORDINALITY a(d,pos);
  IF ticket.expires_at<=clock_timestamp() OR public.erp27_mcp_binding(k.company_id,k.actor) IS DISTINCT FROM k.binding
    THEN RAISE EXCEPTION 'LC_XML_EXPIRED'; END IF;
  UPDATE public.erp27_rep_transfers SET redeemed_at=clock_timestamp(),fingerprint=manifest,receipt=response
    WHERE id=ticket.id;
  RETURN response;
EXCEPTION WHEN no_data_found OR too_many_rows THEN RAISE EXCEPTION 'LC_XML_CHANGED';
  WHEN data_exception OR not_null_violation THEN RAISE EXCEPTION 'LC_REP_INPUT';
END $fn$;
REVOKE ALL ON FUNCTION public.erp27_receive_reps(text,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role,authenticator;
GRANT EXECUTE ON FUNCTION public.erp27_receive_reps(text,uuid,uuid,jsonb) TO service_role;

-- Publicar la acción en ambos catálogos preservando la exigencia del scope de escritura.
DO $upgrade$
DECLARE
  api text:=pg_get_functiondef('public.erp27_mcp_call(text,text,jsonb)'::regprocedure);
  oauth text:=pg_get_functiondef('public.erp27_mcp_oauth_call(text,text,text,boolean,text,jsonb)'::regprocedure);
  anchor text:=$s$IF p_tool='expediente_poliza' THEN$s$;
  item text:=$s$'preparar_xml_librecarga'$s$;
BEGIN
  IF cardinality(string_to_array(api,anchor))<>2 OR cardinality(string_to_array(oauth,item))<>3
    THEN RAISE EXCEPTION 'Revisar el catálogo MCP antes de habilitar el archivo de REP'; END IF;
  EXECUTE replace(oauth,item,item||$s$,'autorizar_reps_librecarga'$s$);
  EXECUTE replace(api,anchor,$s$IF p_tool='autorizar_reps_librecarga' AND k.permission='prepare' THEN
    RETURN public.erp27_authorize_reps(k,p_args);
  END IF;
  $s$||anchor);
END $upgrade$;
NOTIFY pgrst,'reload schema';
