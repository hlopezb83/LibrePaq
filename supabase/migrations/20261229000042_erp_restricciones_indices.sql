-- Condiciones iniciales exactas por ruta y una sola condición final. Sin edición de filas.
DO $integrity$
DECLARE
  tables text[]:=ARRAY['accounting_rules','bank_statement_matches','poliza_movements','polizas','companies'];
  fingerprint text;
  pass integer;
BEGIN
  PERFORM set_config('search_path','public',true);
  PERFORM set_config('lock_timeout','3s',true);
  LOCK TABLE public.accounting_rules, public.bank_statement_matches, public.companies,
    public.poliza_movements, public.polizas IN SHARE ROW EXCLUSIVE MODE;
  FOR pass IN 1..2 LOOP
    SELECT md5(string_agg(item,E'\n' ORDER BY item COLLATE "C")) INTO fingerprint FROM (
      SELECT jsonb_build_array('constraint',r.relname,c.conname,pg_get_constraintdef(c.oid),
        c.convalidated,c.condeferrable,c.conislocal,c.connoinherit)::text AS item
      FROM pg_constraint c JOIN pg_class r ON r.oid=c.conrelid
      WHERE r.relnamespace='public'::regnamespace AND r.relname=ANY(tables)
      UNION ALL
      SELECT jsonb_build_array('index',r.relname,i.relname,pg_get_indexdef(i.oid),
        x.indisready,x.indisvalid,x.indislive,x.indisreplident,x.indisclustered)::text
      FROM pg_index x JOIN pg_class r ON r.oid=x.indrelid JOIN pg_class i ON i.oid=x.indexrelid
      WHERE r.relnamespace='public'::regnamespace AND r.relname=ANY(tables)
    ) AS objects;
    IF pass=2 THEN
      IF fingerprint IS DISTINCT FROM '315a88b604b1db9abbcc8f6832c46a90' THEN
        RAISE EXCEPTION 'No se alcanzó el catálogo de integridad revisado';
      END IF;
      EXIT;
    END IF;
    IF fingerprint IS DISTINCT FROM (CASE WHEN to_regnamespace('erp_legacy') IS NOT NULL
        THEN 'ef4fa7c08289ca172628bd2972e2bb25' ELSE 'f06833cad9b41cfc39446b92d0b558dd' END) THEN
      RAISE EXCEPTION 'Restricciones o índices sin revisar';
    END IF;
    IF to_regnamespace('erp_legacy') IS NOT NULL THEN
      IF EXISTS(SELECT FROM public.accounting_rules WHERE deductible_pct NOT BETWEEN 0 AND 100) THEN
        RAISE EXCEPTION 'Deducibilidad fuera del intervalo 0 a 100';
      END IF;
      ALTER TABLE public.accounting_rules ADD CONSTRAINT accounting_rules_deductible_pct_check
        CHECK (deductible_pct BETWEEN 0 AND 100);
      ALTER TABLE public.bank_statement_matches RENAME CONSTRAINT bank_statement_matches_statement_line_id_fkey
        TO bank_statement_matches_bank_line_id_fkey;
      -- El índice único independiente permanece activo. Nunca retirar una clave referenciada.
      IF EXISTS (SELECT FROM pg_constraint WHERE contype='f' AND
          conindid='public.bank_statement_matches_statement_line_id_movement_id_key'::regclass) THEN
        RAISE EXCEPTION 'Hay referencias a la restricción de conciliación duplicada';
      END IF;
      ALTER TABLE public.bank_statement_matches DROP CONSTRAINT bank_statement_matches_statement_line_id_movement_id_key RESTRICT;
      -- 35 ya validó la restricción equivalente para las partidas existentes.
      ALTER TABLE public.poliza_movements DROP CONSTRAINT chk_poliza_movements_non_negative RESTRICT;
      ALTER TABLE public.polizas ADD CONSTRAINT uq_polizas_company_folio UNIQUE USING INDEX uq_polizas_folio_period;
    ELSE
      -- Conservar los dos índices observados en uso. Ajustar solo la instalación desde Git.
      DROP INDEX public.idx_accounting_rules_company_priority RESTRICT;
      CREATE INDEX idx_accounting_rules_company_priority ON public.accounting_rules(company_id,is_active,priority);
      DROP INDEX public.idx_companies_organization_id RESTRICT;
      CREATE INDEX idx_companies_organization_id ON public.companies(organization_id);
    END IF;
  END LOOP;
END $integrity$;
