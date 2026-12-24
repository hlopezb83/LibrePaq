-- Detección preventiva y lectura de un CFDI para cotejo. Los importes nunca
-- identifican al banco. Estos lectores no crean pólizas ni confirman vínculos.
CREATE FUNCTION public.rebuild_fee_concept(label text,code text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT name ~ '(^|[^[:alnum:]])COMISION(ES)?([^[:alnum:]]|$)' AND
   (coalesce(code,'') ~ '^841215[0-9]{2}$'
    OR name ~ '(^|[^[:alnum:]])(BANCARI[AO]S?|BANCOS?|SPEI|SWIFT)([^[:alnum:]]|$)')
 FROM (SELECT upper(translate(coalesce(label,''),'óÓ','oO')) AS name) normalized
$$;

-- Una alerta puede corresponder a un documento cancelado, contabilizado o con
-- otros conceptos. En este filtro basta una comisión identificable.
CREATE FUNCTION public.rebuild_fee_candidate(d public.cfdi_documents) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path='' AS $$
BEGIN
 IF d.tipo_comprobante IS DISTINCT FROM 'I' OR d.direction IS DISTINCT FROM 'RECIBIDO'
    OR d.is_foreign_no_cfdi IS NOT FALSE THEN RETURN false; END IF;
 IF public.rebuild_fee_concept(d.concepto_principal,d.clave_prod_serv) THEN RETURN true; END IF;
 IF d.xml_raw IS NULL OR octet_length(d.xml_raw)>5242880
   OR d.xml_raw ~* '<![[:space:]]*(DOCTYPE|ENTITY)' THEN RETURN false; END IF;
 -- El diario llama a este filtro para todos los comprobantes del período.
 -- Conservar las referencias de caracteres numéricas antes de leer atributos.
 IF d.xml_raw !~* '(comisi|&#)' THEN RETURN false; END IF;
 IF NOT xml_is_well_formed_document(d.xml_raw) THEN RETURN false; END IF;
 RETURN EXISTS(SELECT FROM XMLTABLE(
    '/*[local-name()="Comprobante"]/*[local-name()="Conceptos"]/*[local-name()="Concepto"]'
    PASSING xmlparse(document d.xml_raw)
    COLUMNS label text PATH '@Descripcion',code text PATH '@ClaveProdServ') x
   WHERE public.rebuild_fee_concept(x.label,x.code));
EXCEPTION WHEN data_exception OR cardinality_violation THEN RETURN false;
END $$;

-- El importador del ADD envía sólo YYYY-MM-DD. A medianoche UTC no debe
-- retroceder un día por la zona horaria, tampoco al sellar el año previo.
-- Respetar las fechas históricas de las demás operaciones.
CREATE OR REPLACE FUNCTION public.rebuild_doc_day(d public.cfdi_documents) RETURNS date
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT CASE WHEN d.is_foreign_no_cfdi THEN (d.fecha AT TIME ZONE 'UTC')::date
    WHEN (d.fecha AT TIME ZONE 'UTC')::time=time '00:00' AND public.rebuild_fee_candidate(d)
      THEN public.cfdi_fecha_candado(d.tipo_comprobante,d.fecha_pago,d.fecha,d.xml_raw)
    ELSE (d.fecha AT TIME ZONE 'America/Mexico_City')::date END
$$;
REVOKE ALL ON FUNCTION public.rebuild_doc_day(public.cfdi_documents)
 FROM PUBLIC,anon,authenticated,service_role,authenticator;


CREATE FUNCTION public.rebuild_fee_posted(d public.cfdi_documents) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT d.poliza_id IS NOT NULL
   OR EXISTS(SELECT FROM public.polizas p WHERE p.company_id=d.company_id AND
     (upper(btrim(p.cfdi_uuid))=upper(btrim(d.uuid)) OR EXISTS(SELECT FROM public.poliza_movements m
       WHERE m.poliza_id=p.id AND upper(btrim(m.cfdi_uuid))=upper(btrim(d.uuid)))))
   OR EXISTS(SELECT FROM public.rebuild_post_events e JOIN public.rebuild_runs r ON r.id=e.run_id
      WHERE r.company_id=d.company_id AND e.step='approve' AND
       (e.detail#>>'{source,id}'=d.id OR upper(e.detail#>>'{source,uuid}')=upper(btrim(d.uuid))))
   OR EXISTS(SELECT FROM public.rebuild_next_events e
      WHERE e.company_id=d.company_id AND e.step='approve' AND
       (e.detail#>>'{source,id}'=d.id OR upper(e.detail#>>'{source,uuid}')=upper(btrim(d.uuid))))
$$;
REVOKE ALL ON FUNCTION public.rebuild_fee_concept(text,text),public.rebuild_fee_candidate(public.cfdi_documents),
 public.rebuild_fee_posted(public.cfdi_documents) FROM PUBLIC,anon,authenticated,service_role,authenticator;

-- Subconjunto estricto para cotejo contra importes declarados por concepto.
-- El timbre se compara con la Bóveda local. No se valida una firma digital
-- ni se deduce el IVA a partir de la diferencia entre el subtotal y el total.
CREATE FUNCTION public.rebuild_fee_invoice(d public.cfdi_documents) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' SET datestyle='ISO, YMD' AS $$
DECLARE
 doc xml; h record; lines jsonb; detail jsonb; grouped jsonb; dt date; digest text;
 net numeric; tax numeric; basis0 numeric; basis8 numeric; basis16 numeric; vat8 numeric; vat16 numeric;
 money_re constant text:='^[0-9]{1,12}([.][0-9]{1,2}0{0,4})?$';
 time_re constant text:='^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]$';
BEGIN
 IF NOT coalesce(d.tipo_comprobante='I' AND d.direction='RECIBIDO' AND NOT d.is_foreign_no_cfdi
   AND d.metodo_pago='PUE' AND d.forma_pago='03' AND d.status_sat='VIGENTE'
   AND d.moneda='MXN' AND NOT d.tipo_cambio_invalido AND d.tipo_cambio=1
   AND coalesce(d.exportacion,'01')='01' AND d.fecha_pago IS NULL
   AND concat_ws(' ',d.estatus_cancelacion,d.sat_estatus_cancelacion) !~* '(proceso|pendiente|cancelad[ao])'
   AND nullif(btrim(d.uuid_relacionado),'') IS NULL AND coalesce(d.related_docs,'[]') IN ('[]','{}','null')
   AND d.descuento=0 AND d.isr_retenido=0 AND d.iva_retenido=0 AND d.ieps_retenido=0 AND d.ieps_trasladado=0
   AND d.subtotal>0 AND d.iva_trasladado>=0 AND d.total=d.subtotal+d.iva_trasladado
   AND d.base_iva_exento=0 AND d.uuid ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
   AND d.uuid<>'00000000-0000-0000-0000-000000000000' AND length(btrim(d.id))>0
   AND upper(d.emisor_rfc) ~ '^[A-ZÑ&]{3}[0-9]{6}[A-Z0-9]{3}$'
   AND upper(d.receptor_rfc) ~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$'
   AND upper(d.receptor_rfc) NOT IN ('XAXX010101000','XEXX010101000',upper(d.emisor_rfc))
   AND length(btrim(d.emisor_nombre))>0 AND octet_length(d.xml_raw) BETWEEN 1 AND 5242880,false)
   OR d.xml_raw ~* '<![[:space:]]*(DOCTYPE|ENTITY)' THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT FROM public.companies c WHERE c.id=d.company_id AND upper(btrim(c.rfc))=upper(d.receptor_rfc))
   OR concat_ws(' ',d.validacion_efos,d.sat_validacion_efos) ~* '(presunt|definitiv)'
   OR EXISTS(SELECT FROM public.sat_efos_69b f WHERE upper(btrim(f.rfc))=upper(d.emisor_rfc)
       AND concat_ws(' ',f.situacion,f.status) ~* '(presunt|definitiv)')
   OR EXISTS(SELECT FROM public.third_parties t WHERE t.company_id=d.company_id AND upper(btrim(t.rfc))=upper(d.emisor_rfc)
       AND t.estatus_69b ~* '(presunt|definitiv)')
   OR public.rebuild_fee_posted(d)
   -- Una comprobación en espera no altera una coincidencia documental. Una
   -- contradicción confirmada sí la invalida. La vigencia para autorizar IVA
   -- o pólizas de ADD se controla en la decisión fiscal independiente.
   OR EXISTS(SELECT FROM public.sat_watch w WHERE w.doc=d.id AND (w.company_id<>d.company_id OR w.uuid<>upper(d.uuid)
     OR (w.verified IS NOT NULL AND w.verified<>d.status_sat)))
   OR EXISTS(SELECT FROM public.cfdi_documents f WHERE f.company_id=d.company_id AND f.id<>d.id
        AND upper(btrim(f.uuid))=upper(d.uuid))
   OR NOT EXISTS(SELECT FROM public.cfdi_documents f WHERE f.id=d.id AND f.company_id=d.company_id AND f=d)
   THEN RETURN NULL; END IF;
 IF NOT xml_is_well_formed_document(d.xml_raw) THEN RETURN NULL; END IF;
 doc:=xmlparse(document d.xml_raw);
 SELECT * INTO h FROM XMLTABLE(
   XMLNAMESPACES('http://www.sat.gob.mx/cfd/4' AS c,'http://www.sat.gob.mx/TimbreFiscalDigital' AS t),
   '/c:Comprobante[@Version="4.0" and @TipoDeComprobante="I" and @Moneda="MXN" and @Exportacion="01"
     and @MetodoPago="PUE" and @FormaPago="03" and not(@Descuento)
     and count(*)=5 and count(c:Emisor)=1 and count(c:Receptor)=1 and count(c:Emisor/*|c:Receptor/*)=0
     and count(c:Conceptos)=1 and count(c:Impuestos)=1 and count(c:Complemento)=1
     and count(c:Impuestos/*)=1 and count(c:Impuestos/c:Traslados)=1 and not(c:Impuestos/@TotalImpuestosRetenidos)
     and count(c:Complemento/*)=1 and count(c:Complemento/t:TimbreFiscalDigital[@Version="1.1"])=1
     and count(c:Complemento/*/*)=0]' PASSING doc
   COLUMNS emitted text PATH '@Fecha', stamp text PATH 'c:Complemento/t:TimbreFiscalDigital/@UUID',
    stamped text PATH 'c:Complemento/t:TimbreFiscalDigital/@FechaTimbrado',
    seal text PATH '@Sello', same_seal text PATH 'c:Complemento/t:TimbreFiscalDigital/@SelloCFD',
    official_seal text PATH 'c:Complemento/t:TimbreFiscalDigital/@SelloSAT',
    cert text PATH 'c:Complemento/t:TimbreFiscalDigital/@NoCertificadoSAT',
    pac text PATH 'c:Complemento/t:TimbreFiscalDigital/@RfcProvCertif',
    sender text PATH 'c:Emisor/@Rfc', recipient text PATH 'c:Receptor/@Rfc', issuer_name text PATH 'c:Emisor/@Nombre',
    series text PATH '@Serie', folio text PATH '@Folio', fx text PATH '@TipoCambio',
    subtotal text PATH '@SubTotal', gross text PATH '@Total', vat text PATH 'c:Impuestos/@TotalImpuestosTrasladados',
    items int PATH 'count(c:Conceptos/*)', groups int PATH 'count(c:Impuestos/c:Traslados/*)'
 ) header;
 IF NOT FOUND THEN RETURN NULL; END IF;
 dt:=public.rebuild_doc_day(d);
 IF NOT coalesce(upper(h.stamp)=upper(d.uuid) AND h.emitted ~ time_re AND h.stamped ~ time_re
    AND h.emitted::timestamp::date=dt AND h.stamped::timestamp>=h.emitted::timestamp
    AND h.seal=h.same_seal AND length(btrim(h.seal))>0 AND length(btrim(h.official_seal))>0
    AND h.cert ~ '^[0-9]{20}$' AND upper(h.pac) ~ '^[A-ZÑ&]{3}[0-9]{6}[A-Z0-9]{3}$'
    AND upper(h.sender)=upper(d.emisor_rfc) AND upper(h.recipient)=upper(d.receptor_rfc)
    AND upper(btrim(h.issuer_name))=upper(btrim(d.emisor_nombre))
    AND coalesce(h.series,'')=d.serie AND coalesce(h.folio,'')=d.folio AND coalesce(h.fx,'1') ~ '^1([.]0{1,6})?$'
    AND h.subtotal ~ money_re AND h.gross ~ money_re AND h.vat ~ money_re AND h.items BETWEEN 1 AND 5000
    AND h.groups BETWEEN 1 AND 3 AND h.subtotal::numeric=d.subtotal AND h.gross::numeric=d.total
    AND h.vat::numeric=d.iva_trasladado,false) THEN RETURN NULL; END IF;

 -- Se exige un traslado explícito por concepto, también para tasa cero.
 -- La cantidad y el precio unitario deben explicar el importe sin descuentos.
 WITH facts AS MATERIALIZED (
   SELECT n,label,base::numeric AS base,amount::numeric AS vat,rate::numeric AS rate
   FROM XMLTABLE(XMLNAMESPACES('http://www.sat.gob.mx/cfd/4' AS c),
    '/c:Comprobante/c:Conceptos/c:Concepto[@ObjetoImp="02" and not(@Descuento) and count(*)=1
      and count(c:Impuestos)=1 and count(c:Impuestos/*)=1 and count(c:Impuestos/c:Traslados)=1
      and count(c:Impuestos/c:Traslados/*)=1
      and count(c:Impuestos/c:Traslados/c:Traslado[@Impuesto="002" and @TipoFactor="Tasa" and not(*)])=1]'
    PASSING doc COLUMNS n FOR ORDINALITY, label text PATH '@Descripcion', code text PATH '@ClaveProdServ',
     units text PATH '@Cantidad', price text PATH '@ValorUnitario',base text PATH '@Importe',
     basis text PATH 'c:Impuestos/c:Traslados/c:Traslado/@Base',
     amount text PATH 'c:Impuestos/c:Traslados/c:Traslado/@Importe',
     rate text PATH 'c:Impuestos/c:Traslados/c:Traslado/@TasaOCuota') x
   WHERE code ~ '^[0-9]{8}$' AND public.rebuild_fee_concept(label,code)
     AND units ~ '^[0-9]{1,12}([.][0-9]{1,6})?$' AND price ~ '^[0-9]{1,12}([.][0-9]{1,6})?$'
     AND base ~ money_re AND basis ~ money_re AND amount ~ money_re AND rate ~ '^0([.](0{1,6}|080{0,4}|160{0,4}))?$'
     AND base::numeric>0 AND basis::numeric=base::numeric AND price::numeric*units::numeric=base::numeric
     AND amount::numeric=round(base::numeric*rate::numeric,2)
 ), by_rate AS (
   SELECT rate,sum(base) AS base,sum(vat) AS vat FROM facts GROUP BY rate
 )
 SELECT (SELECT jsonb_agg(jsonb_build_object('n',n,'description',label,
             'base',round(base,2)::text,'vat',round(vat,2)::text) ORDER BY n) FROM facts),
      jsonb_agg(jsonb_build_array(rate,base,vat) ORDER BY rate),sum(base),sum(vat),
      coalesce(sum(base) FILTER(WHERE rate=0),0),coalesce(sum(base) FILTER(WHERE rate=0.08),0),
      coalesce(sum(base) FILTER(WHERE rate=0.16),0),coalesce(sum(vat) FILTER(WHERE rate=0.08),0),
      coalesce(sum(vat) FILTER(WHERE rate=0.16),0)
 INTO lines,detail,net,tax,basis0,basis8,basis16,vat8,vat16 FROM by_rate;
 IF jsonb_array_length(lines) IS DISTINCT FROM h.items OR net IS DISTINCT FROM d.subtotal
   OR tax IS DISTINCT FROM d.iva_trasladado OR jsonb_array_length(detail) IS DISTINCT FROM h.groups THEN RETURN NULL; END IF;
 IF (d.base_iva_0,d.base_iva_8,d.base_iva_16,d.iva_8,d.iva_16) IS DISTINCT FROM (0,0,0,0,0)
   AND (d.base_iva_0,d.base_iva_8,d.base_iva_16,d.iva_8,d.iva_16)
     IS DISTINCT FROM (basis0,basis8,basis16,vat8,vat16) THEN RETURN NULL; END IF;
 -- Los importadores pueden guardar el desglose en JSON y dejar vacías las
 -- columnas por tasa. Si el desglose existe, tampoco debe contradecir al XML.
 IF EXISTS(SELECT FROM unnest(ARRAY[d.tax_breakdown,d.tax_breakdown_json]) b
   WHERE b IS NOT NULL AND b<>'null' AND (jsonb_typeof(b)<>'object' OR EXISTS(
     SELECT FROM jsonb_each(jsonb_build_object('base16',basis16,'iva16',vat16,'base8',basis8,'iva8',vat8,
       'base0',basis0,'baseExento',0,'baseNoObjeto',0,'ieps',0,'objetoImp','02',
       'localRetenido',0,'localTrasladado',0,'isSyntheticFallback',false)) x
     WHERE b ? x.key AND b->x.key IS DISTINCT FROM x.value)))
   THEN RETURN NULL; END IF;
 SELECT jsonb_agg(jsonb_build_array(rate::numeric,base::numeric,amount::numeric) ORDER BY rate::numeric)
 INTO grouped FROM XMLTABLE(XMLNAMESPACES('http://www.sat.gob.mx/cfd/4' AS c),
    '/c:Comprobante/c:Impuestos/c:Traslados/c:Traslado[@Impuesto="002" and @TipoFactor="Tasa" and not(*)]'
    PASSING doc COLUMNS base text PATH '@Base',amount text PATH '@Importe',rate text PATH '@TasaOCuota') g
 WHERE base ~ money_re AND amount ~ money_re AND rate ~ '^0([.](0{1,6}|080{0,4}|160{0,4}))?$';
 IF grouped IS DISTINCT FROM detail THEN RETURN NULL; END IF;
 digest:=public.rebuild_doc_digest(d);
 RETURN jsonb_build_object('id',d.id,'uuid',upper(d.uuid),'digest',digest,'day',dt,
    'issuer',upper(d.emisor_rfc),'name',d.emisor_nombre,'folio',d.folio,
    'base',round(net,2)::text,'vat',round(tax,2)::text,'items',lines);
EXCEPTION WHEN data_exception OR cardinality_violation THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.rebuild_fee_invoice(public.cfdi_documents)
 FROM PUBLIC,anon,authenticated,service_role,authenticator;
