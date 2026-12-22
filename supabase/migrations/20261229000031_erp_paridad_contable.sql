-- Ninguna corrección infiere un saldo histórico. Si existen CFDI sin desglose se exige una revisión.
DO $$
BEGIN
  IF EXISTS (SELECT FROM public.cfdi_documents LIMIT 1) AND EXISTS (
    SELECT FROM unnest(ARRAY['base_iva_0','base_iva_8','base_iva_16','base_iva_exento','iva_8','iva_16',
      'ieps_retenido','ieps_trasladado']) col
    WHERE NOT EXISTS(SELECT FROM pg_attribute WHERE attrelid='public.cfdi_documents'::regclass
      AND attname=col AND NOT attisdropped)) THEN
    RAISE EXCEPTION 'Falta desglose de CFDI históricos. Conciliar contra XML antes de continuar';
  END IF;
END $$;
ALTER TABLE public.cfdi_documents
  ADD COLUMN IF NOT EXISTS base_iva_0 numeric(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS base_iva_8 numeric(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS base_iva_16 numeric(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS base_iva_exento numeric(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS iva_8 numeric(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS iva_16 numeric(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS ieps_retenido numeric(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS ieps_trasladado numeric(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_sat_check_at timestamptz,
  ADD COLUMN IF NOT EXISTS sat_es_cancelable text,
  ADD COLUMN IF NOT EXISTS sat_estatus_cancelacion text,
  ADD COLUMN IF NOT EXISTS sat_validacion_efos text,
  ADD COLUMN IF NOT EXISTS tax_breakdown_json jsonb;
ALTER TABLE public.sat_download_requests
  ADD COLUMN IF NOT EXISTS last_error_detail text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS packages_json jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS retries integer NOT NULL DEFAULT 0;
ALTER TABLE public.despacho_deliverable_branding
  ADD COLUMN IF NOT EXISTS legal_rep_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS legal_rep_title text NOT NULL DEFAULT 'Representante Legal';
ALTER TABLE public.accounting_rules
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS match_keyword text;

DO $$
DECLARE
  dir text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO dir FROM pg_constraint WHERE conrelid='public.accounting_rules'::regclass
    AND conname='accounting_rules_direction_check';
  IF dir=$old$CHECK ((direction = ANY (ARRAY['EMITIDO'::text, 'RECIBIDO'::text])))$old$ THEN
    ALTER TABLE public.accounting_rules DROP CONSTRAINT accounting_rules_direction_check,
      ADD CONSTRAINT accounting_rules_direction_check CHECK (direction IN ('ANY','EMITIDO','RECIBIDO'));
  ELSIF dir IS DISTINCT FROM $new$CHECK ((direction = ANY (ARRAY['ANY'::text, 'EMITIDO'::text, 'RECIBIDO'::text])))$new$ THEN
    RAISE EXCEPTION 'Definición de dirección contable sin revisar';
  END IF;
  IF NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid='public.bank_statement_matches'::regclass
      AND attname='match_type' AND NOT attisdropped) THEN
    IF EXISTS(SELECT FROM public.bank_statement_matches LIMIT 1) THEN
      RAISE EXCEPTION 'Revisar el origen de las conciliaciones existentes';
    END IF;
    ALTER TABLE public.bank_statement_matches ADD COLUMN match_type text NOT NULL DEFAULT 'AUTO'
      CHECK (match_type IN ('AUTO','MANUAL'));
  END IF;
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='public.cfdi_documents'::regclass
      AND conname='fk_cfdi_documents_poliza') THEN
    ALTER TABLE public.cfdi_documents ADD CONSTRAINT fk_cfdi_documents_poliza
      FOREIGN KEY (poliza_id) REFERENCES public.polizas(id) ON DELETE SET NULL NOT VALID;
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS idx_fixed_assets_company_codigo_unique
  ON public.fixed_assets(company_id,upper(trim(codigo)));
CREATE INDEX IF NOT EXISTS idx_cfdi_documents_poliza_id ON public.cfdi_documents(poliza_id);

-- El restaurador anterior perdía la condición de texto y activaba las reglas inactivas.
DO $$
DECLARE
  source text:=pg_get_functiondef('public._restore_company_backup_atomic_impl(jsonb)'::regprocedure);
  cols constant text:='name, match_rfc, match_clave_prod_serv, match_uso_cfdi,';
  vals constant text:=$v$nullif(r ->> 'matchUsoCfdi', ''),$v$;
BEGIN
  IF cardinality(string_to_array(source,cols))<>2 OR cardinality(string_to_array(source,vals))<>2 THEN
    RAISE EXCEPTION 'Cambió el formato del respaldo de reglas. Revisar antes de migrar';
  END IF;
  source:=replace(source,cols,cols||' is_active, match_keyword,');
  source:=replace(source,vals,vals||$extra$ coalesce((r ->> 'isActive')::boolean,true), nullif(r ->> 'matchKeyword',''),$extra$);
  EXECUTE source;
END $$;
