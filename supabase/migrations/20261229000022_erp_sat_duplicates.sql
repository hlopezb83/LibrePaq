-- Solo la función de ingesta puede realizar esta consulta masiva. JSONB evita
-- el límite de filas de PostgREST y se limita al máximo de XML de un paquete.
CREATE FUNCTION public.erp_existing_uuids(p_company text, ids text[])
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
  SELECT CASE WHEN cardinality(ids) BETWEEN 1 AND 2500 THEN
    (SELECT coalesce(jsonb_agg(uuid),'[]') FROM public.cfdi_documents
      WHERE company_id=p_company AND uuid=ANY(ids)) END
$$;
REVOKE ALL ON FUNCTION public.erp_existing_uuids(text,text[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.erp_existing_uuids(text,text[]) TO service_role;
NOTIFY pgrst,'reload schema';
