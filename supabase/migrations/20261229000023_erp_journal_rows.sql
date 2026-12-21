-- Una sola instantánea para la cabecera, las partidas y los vínculos. El límite
-- es por pólizas. Una póliza con más de mil partidas se recupera completa.
CREATE FUNCTION public.erp_journal_rows(p_company text, ids text[])
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
  SELECT CASE WHEN cardinality(ids) BETWEEN 1 AND 100 THEN (
    SELECT coalesce(jsonb_agg(to_jsonb(p) || jsonb_build_object(
      'poliza_movements', (SELECT coalesce(jsonb_agg(to_jsonb(m) ORDER BY m.line_position,m.id),'[]')
        FROM public.poliza_movements m WHERE m.poliza_id=p.id),
      'poliza_cfdis', (SELECT coalesce(jsonb_agg(jsonb_build_object('cfdi_uuid',c.cfdi_uuid) ORDER BY c.id),'[]')
        FROM public.poliza_cfdis c WHERE c.poliza_id=p.id AND c.company_id=p_company)
    )), '[]')
    FROM public.polizas p WHERE p.company_id=p_company AND p.id=ANY(ids)
  ) END
$$;
REVOKE ALL ON FUNCTION public.erp_journal_rows(text,text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.erp_journal_rows(text,text[]) TO authenticated;
NOTIFY pgrst,'reload schema';
