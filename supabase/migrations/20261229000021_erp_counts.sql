-- Indicadores ligeros para el encabezado y la vista previa del respaldo.
CREATE FUNCTION public.erp_count(p_company text, metric text, y integer, m integer, account text)
RETURNS bigint LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
SELECT CASE metric
  WHEN 'documents' THEN (SELECT count(*) FROM public.cfdi_documents WHERE company_id=p_company)
  WHEN 'accounts' THEN (SELECT count(*) FROM public.accounts WHERE company_id=p_company)
  WHEN 'journals' THEN (SELECT count(*) FROM public.polizas WHERE company_id=p_company)
  WHEN 'bank' THEN (SELECT count(*) FROM public.bank_statement_lines
    WHERE company_id=p_company AND account_id=account AND nullif(matched_movement_id,'') IS NULL
      AND (ejercicio,periodo)<=(y,m))
  WHEN 'pending' THEN (SELECT count(*) FROM public.cfdi_documents
    WHERE company_id=p_company AND poliza_id IS NULL AND coalesce(status_sat,'VIGENTE')<>'CANCELADO'
    AND tipo_comprobante<>'T' AND NOT(tipo_comprobante='N' AND direction='RECIBIDO')
    AND (round(coalesce(total,0),2)>0 OR round(coalesce(subtotal,0),2)>
      CASE WHEN tipo_comprobante='P' THEN 0 ELSE round(coalesce(descuento,0),2) END)
    AND CASE WHEN tipo_comprobante IN ('P','N') THEN public.erp_cfdi_day(tipo_comprobante,fecha_pago,fecha,
        CASE WHEN nullif(btrim(fecha_pago),'') IS NULL THEN xml_raw END)
      WHEN (fecha AT TIME ZONE 'UTC')::time = time '00:00' THEN (fecha AT TIME ZONE 'UTC')::date
      ELSE (fecha AT TIME ZONE 'America/Mexico_City')::date END
        BETWEEN make_date(y,1,1)+make_interval(months=>m-1) AND make_date(y,1,1)+make_interval(months=>m)-interval '1 day'
    AND m BETWEEN 1 AND 12)
END
$$;
REVOKE ALL ON FUNCTION public.erp_count(text,text,integer,integer,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.erp_count(text,text,integer,integer,text) TO authenticated;
NOTIFY pgrst,'reload schema';
