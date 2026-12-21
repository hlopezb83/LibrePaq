-- Calcular la autorización por empresa una vez por sentencia. Las subconsultas
-- pasan por las políticas de companies y siguen exigiendo el rol original.
-- No se guarda la lista entre sentencias ni se cambian los roles de escritura.
DO $migration$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'cfdi_documents','accounts','polizas','bank_statement_lines','bank_statement_matches','poliza_cfdis'
  ] LOOP
    EXECUTE format(
      'ALTER POLICY %I ON public.%I USING (company_id IN
       (SELECT c.id FROM public.companies c WHERE public.has_company_role(c.id,''CLIENTE_LECTURA'')))',
      'rls_'||tbl||'_member_select',tbl);
  END LOOP;
  FOREACH tbl IN ARRAY ARRAY[
    'cfdi_documents','accounts','polizas','bank_statement_lines','bank_statement_matches','poliza_cfdis','poliza_movements'
  ] LOOP
    EXECUTE format(
      'ALTER POLICY %I ON public.%I USING (NOT (SELECT public.is_user_suspended()))
       WITH CHECK (NOT (SELECT public.is_user_suspended()))',
      'rls_'||tbl||'_not_suspended',tbl);
  END LOOP;
END $migration$;

ALTER POLICY rls_poliza_movements_member_select ON public.poliza_movements
USING (EXISTS (
  SELECT 1 FROM public.polizas p
  WHERE p.id = poliza_movements.poliza_id AND p.company_id = ANY(ARRAY(
    SELECT c.id FROM public.companies c WHERE public.has_company_role(c.id,'CLIENTE_LECTURA')
  ))
));

CREATE INDEX erp_cfdi_company_order ON public.cfdi_documents(company_id, fecha DESC, id);
CREATE INDEX erp_poliza_company_order ON public.polizas(company_id, ejercicio DESC, periodo DESC, fecha DESC, folio DESC, id);
NOTIFY pgrst,'reload schema';
