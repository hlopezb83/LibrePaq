-- Conservar el desglose auxiliar como se recibió. No sumarlo a tax_breakdown.
DO $$
DECLARE
  src text := pg_get_functiondef('public._restore_company_backup_atomic_impl(jsonb)'::regprocedure);
  cols constant text := 'informacion_global, carta_porte, xml_raw, created_at';
  vals constant text := $v$nullif(c -> 'cartaPorte', 'null'::jsonb),$v$;
BEGIN
  IF cardinality(string_to_array(src,cols))<>2 OR cardinality(string_to_array(src,vals))<>2 THEN
    RAISE EXCEPTION 'Contrato inesperado de restauración de CFDI';
  END IF;
  src := replace(src,cols,'informacion_global, carta_porte, base_iva_0, base_iva_8, base_iva_16, base_iva_exento,
    iva_8, iva_16, ieps_retenido, ieps_trasladado, last_sat_check_at, sat_es_cancelable, sat_estatus_cancelacion,
    sat_validacion_efos, tax_breakdown_json, xml_raw, created_at');
  src := replace(src,vals,vals||$f$
      coalesce((c#>>'{fiscalColumns,base_iva_0}')::numeric,0),
      coalesce((c#>>'{fiscalColumns,base_iva_8}')::numeric,0),
      coalesce((c#>>'{fiscalColumns,base_iva_16}')::numeric,0),
      coalesce((c#>>'{fiscalColumns,base_iva_exento}')::numeric,0),
      coalesce((c#>>'{fiscalColumns,iva_8}')::numeric,0),
      coalesce((c#>>'{fiscalColumns,iva_16}')::numeric,0),
      coalesce((c#>>'{fiscalColumns,ieps_retenido}')::numeric,0),
      coalesce((c#>>'{fiscalColumns,ieps_trasladado}')::numeric,0),
      (c#>>'{fiscalColumns,last_sat_check_at}')::timestamptz,
      c#>>'{fiscalColumns,sat_es_cancelable}',
      c#>>'{fiscalColumns,sat_estatus_cancelacion}',
      c#>>'{fiscalColumns,sat_validacion_efos}',
      nullif(c#>'{fiscalColumns,tax_breakdown_json}','null'::jsonb),$f$);
  EXECUTE src;
END $$;
NOTIFY pgrst, 'reload schema';
