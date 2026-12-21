-- Conservar las validaciones de partida doble, pertenencia y periodos de la
-- implementación instalada. Aplicar el cambio sólo si coinciden ambos puntos.
DO $upgrade$
DECLARE
  impl text := pg_get_functiondef('public._restore_company_backup_atomic_impl(jsonb)'::regprocedure);
  entrypoint text := pg_get_functiondef('public.restore_company_backup_atomic(jsonb)'::regprocedure);
  columns_before constant text := 'tax_breakdown, related_docs, xml_raw, created_at';
  values_before constant text := $value$c -> 'relatedDocs',$value$;
  return_before constant text := 'RETURN public._restore_company_backup_atomic_impl(p_payload);';
BEGIN
  IF cardinality(string_to_array(impl, columns_before)) <> 2
     OR cardinality(string_to_array(impl, values_before)) <> 2
     OR cardinality(string_to_array(entrypoint, return_before)) <> 2 THEN
    RAISE EXCEPTION 'La función de respaldos difiere de la versión prevista.';
  END IF;
  impl := replace(impl, columns_before,
    'tax_breakdown, related_docs, tipo_cambio_invalido, art5_iva_classification, exportacion, informacion_global, carta_porte, xml_raw, created_at');
  impl := replace(impl, values_before, $new$c -> 'relatedDocs',
      coalesce((c ->> 'tipoCambioInvalido')::boolean, false),
      nullif(c ->> 'art5IvaClassification', ''),
      nullif(c ->> 'exportacion', ''),
      nullif(c -> 'informacionGlobal', 'null'::jsonb),
      nullif(c -> 'cartaPorte', 'null'::jsonb),$new$);
  EXECUTE impl;
  EXECUTE replace(entrypoint, return_before,
    'RETURN pg_catalog.to_jsonb(public._restore_company_backup_atomic_impl(p_payload));');
END $upgrade$;
NOTIFY pgrst, 'reload schema';
