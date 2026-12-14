-- Para documentos extranjeros sin XML no existe una baja SAT. Determinar la
-- vigencia de la ficha a partir de la póliza actual y su reversión aprobada.
-- Se conserva el PDF histórico y no se actualizan filas de periodos cerrados.
CREATE FUNCTION public.lc_reversed_foreign(p_company text,p_documents text[])
RETURNS text[] LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
  SELECT coalesce(array_agg(d.id ORDER BY d.id),ARRAY[]::text[])
    FROM public.cfdi_documents d
    JOIN public.polizas p ON p.id=d.poliza_id AND p.company_id=d.company_id
    WHERE d.company_id=p_company AND d.id=ANY(p_documents) AND d.is_foreign_no_cfdi
      AND d.direction='RECIBIDO' AND d.uuid ~ '^EXT-LC-[0-9A-F]{64}$'
      AND p.origin='LIBRECARGA' AND p.cfdi_uuid=d.uuid
      AND EXISTS (SELECT FROM public.polizas r WHERE r.company_id=d.company_id
        AND r.reversed_poliza_id=p.id AND r.review_status='APROBADA')
$$;
REVOKE ALL ON FUNCTION public.lc_reversed_foreign(text,text[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.lc_reversed_foreign(text,text[]) TO authenticated;
NOTIFY pgrst,'reload schema';
