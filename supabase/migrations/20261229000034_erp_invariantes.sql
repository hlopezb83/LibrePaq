-- No transformar importes históricos ni redondearlos al instalar una base nueva.
DO $$
DECLARE
  precision_type text;
  spec record;
BEGIN
  SELECT format_type(atttypid,atttypmod) INTO precision_type FROM pg_attribute
    WHERE attrelid='public.bank_statement_matches'::regclass AND attname='matched_amount' AND NOT attisdropped;
  IF precision_type='numeric' THEN
    IF EXISTS (SELECT FROM public.bank_statement_matches LIMIT 1) THEN
      RAISE EXCEPTION 'Revisar precisión de conciliaciones históricas antes de convertir';
    END IF;
    ALTER TABLE public.bank_statement_matches ALTER COLUMN matched_amount TYPE numeric(14,2),
      ALTER COLUMN poliza_id SET DEFAULT '';
  ELSIF precision_type IS DISTINCT FROM 'numeric(14,2)' THEN
    RAISE EXCEPTION 'Precisión de conciliaciones sin revisar';
  END IF;

  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='public.companies'::regclass
       AND conname='companies_organization_id_fkey') THEN
    ALTER TABLE public.companies ADD CONSTRAINT companies_organization_id_fkey
      FOREIGN KEY(organization_id) REFERENCES public.organizations(id) ON DELETE SET NULL NOT VALID;
  END IF;
  -- Las validaciones históricas se reservan para otra revisión cuando ya existen registros.
  FOR spec IN SELECT * FROM (VALUES
      ('companies','companies_organization_id_fkey'),('cfdi_documents','fk_cfdi_documents_poliza'),
      ('sat_efos_69b','sat_efos_69b_situacion_check'),('poliza_movements','chk_poliza_movements_nonneg_xor')
    ) v(tbl,con) LOOP
    IF EXISTS (SELECT FROM pg_constraint WHERE conrelid=to_regclass('public.'||spec.tbl)
       AND conname=spec.con AND NOT convalidated) THEN
      EXECUTE format('SELECT 1 FROM public.%I LIMIT 1',spec.tbl) INTO precision_type;
      IF precision_type IS NULL THEN
        EXECUTE format('ALTER TABLE public.%I VALIDATE CONSTRAINT %I',spec.tbl,spec.con);
      END IF;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT FROM public.sat_efos_69b LIMIT 1) THEN
    ALTER TABLE public.sat_efos_69b ALTER COLUMN status SET NOT NULL, ALTER COLUMN situacion DROP DEFAULT;
  END IF;
  IF NOT EXISTS (SELECT FROM public.sat_download_requests LIMIT 1) THEN
    ALTER TABLE public.sat_download_requests ALTER COLUMN backoff_minutes SET DEFAULT 0,
      ALTER COLUMN backoff_minutes SET NOT NULL, ALTER COLUMN sat_numero_cfdis SET DEFAULT 0,
      ALTER COLUMN sat_numero_cfdis SET NOT NULL;
  END IF;
END $$;

-- El cliente envía explícitamente dirección y prioridad. Evitar ampliar por omisión a ambos sentidos.
ALTER TABLE public.accounting_rules ALTER COLUMN direction SET DEFAULT 'RECIBIDO',
  ALTER COLUMN priority SET DEFAULT 10, ALTER COLUMN name SET DEFAULT '';
ALTER TABLE public.organizations ALTER COLUMN name DROP DEFAULT;
CREATE INDEX IF NOT EXISTS idx_bank_matches_company ON public.bank_statement_matches(company_id);
CREATE INDEX IF NOT EXISTS idx_bank_matches_movement ON public.bank_statement_matches(movement_id);
CREATE INDEX IF NOT EXISTS idx_bank_matches_statement ON public.bank_statement_matches(bank_line_id);
CREATE INDEX IF NOT EXISTS idx_bank_statement_lines_account_id ON public.bank_statement_lines(account_id);
CREATE INDEX IF NOT EXISTS idx_bank_statement_lines_company_id ON public.bank_statement_lines(company_id);
CREATE INDEX IF NOT EXISTS idx_cfdi_last_sat_check ON public.cfdi_documents(company_id,status_sat,last_sat_check_at);
CREATE INDEX IF NOT EXISTS idx_fixed_assets_company_id ON public.fixed_assets(company_id);
CREATE INDEX IF NOT EXISTS idx_sat_download_requests_company_id ON public.sat_download_requests(company_id);
CREATE INDEX IF NOT EXISTS idx_sat_req_queue_retry ON public.sat_download_requests(estado_solicitud,next_retry_at);
