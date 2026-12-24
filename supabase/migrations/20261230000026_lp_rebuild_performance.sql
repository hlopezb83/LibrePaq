-- Evaluar una vez los candidatos del borrador. El control previo repetía la
-- comprobación de acceso, el catálogo y la proyección por cada estado utilizado.
-- No cambiar la autorización ni omitir retiros, ausencias o revisiones pendientes.
CREATE OR REPLACE FUNCTION public.rebuild_bridge_changed(b uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
  WITH used AS MATERIALIZED (
    SELECT DISTINCT statement_id FROM public.rebuild_bridge_origins WHERE book_id=b
  ), candidates AS MATERIALIZED (
    SELECT statement_id,reason FROM public.rebuild_bridge_candidates(b)
  )
  SELECT CASE
    WHEN EXISTS(SELECT FROM public.rebuild_rectifications r JOIN public.rebuild_books k ON k.run_id=r.run_id
      WHERE k.id=b AND k.kind='draft' AND r.status='pending') THEN true
    WHEN NOT EXISTS(SELECT FROM used) THEN false
    ELSE EXISTS(
      SELECT FROM used x LEFT JOIN candidates d USING(statement_id)
      WHERE d.statement_id IS NULL OR d.reason IS NOT NULL
    )
  END
$$;
