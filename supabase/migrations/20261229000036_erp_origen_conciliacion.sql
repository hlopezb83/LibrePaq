-- Conservar la procedencia de una conciliación al restaurarla. Los archivos
-- históricos sin matchType mantienen el valor por defecto de la tabla anterior.
DO $$
DECLARE
  source text := pg_get_functiondef('public._restore_company_backup_atomic_impl(jsonb)'::regprocedure);
  cols constant text := 'bank_line_id, movement_id, poliza_id, matched_amount, created_at';
  vals constant text := $v$coalesce((bm ->> 'matchedAmount')::numeric, 0),$v$;
BEGIN
  IF cardinality(string_to_array(source,cols))<>2 OR cardinality(string_to_array(source,vals))<>2 THEN
    RAISE EXCEPTION 'Revisar el formato de restauración de las conciliaciones';
  END IF;
  source := replace(source,cols,'bank_line_id, movement_id, poliza_id, matched_amount, match_type, created_at');
  source := replace(source,vals,vals||$v$ coalesce(bm ->> 'matchType','AUTO'),$v$);
  EXECUTE source;
END $$;
