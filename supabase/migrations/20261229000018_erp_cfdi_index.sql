-- Fecha fiscal de los pagos antiguos sin exponer el XML a la aplicación.
-- Función pura. No consulta tablas ni concede acceso al validador de candados.
CREATE OR REPLACE FUNCTION public.erp_cfdi_day(kind text, paid text, issued timestamptz, raw_xml text)
RETURNS date LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.cfdi_fecha_candado(kind,paid,issued,raw_xml)
$$;
REVOKE ALL ON FUNCTION public.erp_cfdi_day(text,text,timestamptz,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.erp_cfdi_day(text,text,timestamptz,text) TO authenticated;

-- Los identificadores fijan el orden para selección por rango, incluso si llega una
-- descarga mientras se recorre el listado. Las filas se solicitan por separado.
CREATE OR REPLACE FUNCTION public.erp_cfdi_index(p_company text, filters jsonb)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
WITH dates AS (
  SELECT make_date((filters->>'year')::int,1,1)+make_interval(months => (filters->>'month')::int-1) AS first_day,
         make_date((filters->>'year')::int,1,1) AS start_year
), reversed AS (
  SELECT public.lc_reversed_foreign(p_company,ARRAY(
    SELECT id FROM public.cfdi_documents
    WHERE company_id=p_company AND is_foreign_no_cfdi AND uuid LIKE 'EXT-LC-%'
  )) AS ids
), candidates AS (
  SELECT d.*,
    CASE WHEN tipo_comprobante IN ('P','N')
      THEN public.erp_cfdi_day(tipo_comprobante,fecha_pago,fecha,CASE WHEN nullif(btrim(fecha_pago),'') IS NULL THEN xml_raw END)
      WHEN (fecha AT TIME ZONE 'UTC')::time = time '00:00' THEN (fecha AT TIME ZONE 'UTC')::date
      ELSE (fecha AT TIME ZONE 'America/Mexico_City')::date END AS effective_date,
    CASE WHEN d.is_foreign_no_cfdi AND d.uuid LIKE 'EXT-LC-%'
      THEN d.id = ANY((SELECT ids FROM reversed)::text[]) ELSE false END AS reversed_lc
  FROM public.cfdi_documents d CROSS JOIN dates
  WHERE d.company_id=p_company AND (tipo_comprobante IN ('P','N') OR
    (fecha>=start_year-interval '1 day' AND fecha<start_year+interval '1 year 1 day'))
), classified AS (
 SELECT c.*,effective_date>=first_day AND effective_date<first_day+interval '1 month' AS in_month,
   NOT reversed_lc AND coalesce(status_sat,'VIGENTE')<>'CANCELADO' AND NOT coalesce(tipo_cambio_invalido,false) AS valid,
   CASE WHEN moneda<>'MXN' AND tipo_cambio>0 THEN tipo_cambio ELSE 1 END AS rate
 FROM candidates c CROSS JOIN dates
 WHERE effective_date>=start_year AND effective_date<start_year+interval '1 year'
), scoped AS (
 SELECT *,filters->>'scope'='ALL' OR in_month AS in_scope,
   valid AND poliza_id IS NULL AND tipo_comprobante<>'T'
    AND NOT(tipo_comprobante='N' AND direction='RECIBIDO')
    AND (round(coalesce(total,0),2)>0 OR round(coalesce(subtotal,0),2)>
      CASE WHEN tipo_comprobante='P' THEN 0 ELSE round(coalesce(descuento,0),2) END) AS pending,
   CASE WHEN NOT valid OR tipo_comprobante IN ('T','P') OR
      (moneda NOT IN ('MXN','XXX') AND coalesce(tipo_cambio,1)<0) THEN 0
    WHEN tipo_comprobante='E' THEN -1 ELSE 1 END AS sign
 FROM classified
), filtered AS MATERIALIZED (
 SELECT id,uuid,poliza_id,fecha,total,subtotal,iva_trasladado,isr_retenido,iva_retenido,rate,sign,
    in_scope,in_month,pending,direction,tipo_cambio_invalido,status_sat,
    in_scope AND
    CASE filters->>'tab' WHEN 'ALL' THEN true WHEN 'PENDING' THEN pending ELSE direction=filters->>'tab' END
    AND CASE filters->>'kind' WHEN 'ALL' THEN true WHEN 'RET' THEN coalesce(isr_retenido,0)+coalesce(iva_retenido,0)>0
      ELSE tipo_comprobante=filters->>'kind' END
    AND (filters->>'method'='ALL' OR coalesce(nullif(metodo_pago,''),'PUE')=filters->>'method')
    AND (filters->>'payment'='ALL' OR coalesce(nullif(forma_pago,''),'03')=filters->>'payment')
    AND CASE filters->>'status' WHEN 'ALL' THEN true WHEN 'VIGENTE' THEN coalesce(status_sat,'VIGENTE')<>'CANCELADO' AND NOT reversed_lc
       WHEN 'CANCELADO_CON_POLIZA' THEN status_sat='CANCELADO' AND poliza_id IS NOT NULL
       WHEN 'CANCELADO' THEN status_sat='CANCELADO' WHEN 'TC_INVALIDO' THEN tipo_cambio_invalido ELSE false END
    AND (btrim(filters->>'search')='' OR strpos(lower(concat_ws(chr(31),uuid,emisor_nombre,emisor_rfc,
        receptor_nombre,receptor_rfc,concepto_principal,coalesce(serie,'')||'-'||coalesce(folio,''))),lower(filters->>'search'))>0)
     AS matches
 FROM scoped
)
, summary AS MATERIALIZED (
SELECT jsonb_build_object(
  'year', count(*), 'month', count(*) FILTER(WHERE in_month),
  'issued', count(*) FILTER(WHERE in_scope AND direction='EMITIDO'),
  'received', count(*) FILTER(WHERE in_scope AND direction='RECIBIDO'),
  'invalid', count(*) FILTER(WHERE in_scope AND tipo_cambio_invalido),
  'pending', coalesce(jsonb_agg(id ORDER BY fecha DESC,id) FILTER(WHERE in_scope AND pending),'[]'),
  'cancelled', coalesce(jsonb_agg(jsonb_build_object('id',id,'uuid',uuid,'polizaId',poliza_id))
     FILTER(WHERE in_scope AND status_sat='CANCELADO' AND poliza_id IS NOT NULL),'[]'),
  'ids', coalesce(jsonb_agg(id ORDER BY
    CASE WHEN filters->>'sort'='total' AND filters->>'dir'='asc' THEN total END,
    CASE WHEN filters->>'sort'='total' AND filters->>'dir'='desc' THEN total END DESC,
    CASE WHEN filters->>'sort'='fecha' AND filters->>'dir'='asc' THEN (fecha AT TIME ZONE 'UTC')::date END,
    fecha DESC,id) FILTER(WHERE matches),'[]'),
  'totals', jsonb_build_object(
    'subtotal',coalesce(sum(sign*round(subtotal*rate,2)) FILTER(WHERE matches),0),
    'iva',coalesce(sum(sign*round(iva_trasladado*rate,2)) FILTER(WHERE matches),0),
    'retenciones',coalesce(sum(sign*round((coalesce(isr_retenido,0)+coalesce(iva_retenido,0))*rate,2)) FILTER(WHERE matches),0),
    'total',coalesce(sum(sign*round(total*rate,2)) FILTER(WHERE matches),0)
  )
) AS result FROM filtered
)
-- Un bloque inicial evita un viaje a la base en listas cortas. Sólo proyectar campos del listado.
SELECT result || CASE WHEN filters->>'preview' = 'true' AND jsonb_array_length(result->'ids') BETWEEN 1 AND 1000
  THEN jsonb_build_object('first', (
    SELECT coalesce(jsonb_agg(to_jsonb(doc)), '[]'::jsonb)
    FROM (
      SELECT id, company_id, uuid, fecha, fecha_pago, tipo_comprobante,
             direction, serie, folio, emisor_rfc, emisor_nombre, receptor_rfc,
             receptor_nombre, concepto_principal, clave_prod_serv, moneda, tipo_cambio, subtotal,
             descuento, iva_trasladado, isr_retenido, iva_retenido, total, metodo_pago,
             forma_pago, uso_cfdi, uuid_relacionado, status_sat, validacion_efos, es_cancelable,
             estatus_cancelacion, poliza_id, deductible_pct, is_foreign_no_cfdi, tax_breakdown, related_docs,
             exportacion, informacion_global, carta_porte, tipo_cambio_invalido, art5_iva_classification
      FROM public.cfdi_documents
      WHERE company_id=p_company AND id = ANY(ARRAY(
        SELECT result->'ids'->>n FROM generate_series(0,least(99,jsonb_array_length(result->'ids')-1)) n
      ))
    ) doc
  )) ELSE '{}'::jsonb END FROM summary
$$;
REVOKE ALL ON FUNCTION public.erp_cfdi_index(text,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.erp_cfdi_index(text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
