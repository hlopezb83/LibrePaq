-- ============================================================================
-- LIBREPAQ PRO — RONDA 28 / OLA 2: INTEGRIDAD SQL, HISTORIAL ACTIVOS Y REGLAS
-- Fecha: 2026-12-06
-- Contenido:
--   1. [AL-03] public.tax_parameters.override_perdidas_fiscales
--   2. [AL-13] public.fixed_asset_depreciation_entries + RLS + enforce_period_lock()
--   3. [CR-03/AL] public.replace_company_catalog_atomic: desactiva reglas huérfanas
--   4. [AL] public.upsert_poliza_atomic: FOR UPDATE inicial y hermanas + preserva folio
--   5. [AL-13] public.delete_poliza_atomic: revierte bajas y entradas de depreciación
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. [AL-03] override_perdidas_fiscales en tax_parameters
-- ----------------------------------------------------------------------------

ALTER TABLE IF EXISTS public.tax_parameters
  ADD COLUMN IF NOT EXISTS override_perdidas_fiscales BOOLEAN NOT NULL DEFAULT FALSE;

-- ----------------------------------------------------------------------------
-- 2. [AL-13] Historial de depreciación por activo/periodo + RLS + period lock
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.fixed_asset_depreciation_entries (
  id text PRIMARY KEY,
  company_id text NOT NULL,
  asset_id text NOT NULL REFERENCES public.fixed_assets(id) ON DELETE CASCADE,
  ejercicio int NOT NULL,
  periodo int NOT NULL,
  dep_contable numeric(18,2) NOT NULL DEFAULT 0,
  dep_fiscal_actualizada numeric(18,2) NOT NULL DEFAULT 0,
  factor_inpc numeric(12,6) NOT NULL DEFAULT 1,
  poliza_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (asset_id, ejercicio, periodo)
);

CREATE INDEX IF NOT EXISTS idx_fixed_asset_depreciation_entries_company_period
  ON public.fixed_asset_depreciation_entries (company_id, ejercicio, periodo);

CREATE INDEX IF NOT EXISTS idx_fixed_asset_depreciation_entries_company_poliza
  ON public.fixed_asset_depreciation_entries (company_id, poliza_id);

ALTER TABLE public.fixed_asset_depreciation_entries ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  DROP POLICY IF EXISTS "rls_fixed_asset_depreciation_entries_member_select" ON public.fixed_asset_depreciation_entries;
  CREATE POLICY "rls_fixed_asset_depreciation_entries_member_select"
    ON public.fixed_asset_depreciation_entries AS PERMISSIVE FOR SELECT TO authenticated
    USING (public.has_company_role(company_id, 'CLIENTE_LECTURA'));

  DROP POLICY IF EXISTS "rls_fixed_asset_depreciation_entries_member_insert" ON public.fixed_asset_depreciation_entries;
  CREATE POLICY "rls_fixed_asset_depreciation_entries_member_insert"
    ON public.fixed_asset_depreciation_entries AS PERMISSIVE FOR INSERT TO authenticated
    WITH CHECK (public.has_company_role(company_id, 'AUXILIAR'));

  DROP POLICY IF EXISTS "rls_fixed_asset_depreciation_entries_member_update" ON public.fixed_asset_depreciation_entries;
  CREATE POLICY "rls_fixed_asset_depreciation_entries_member_update"
    ON public.fixed_asset_depreciation_entries AS PERMISSIVE FOR UPDATE TO authenticated
    USING (public.has_company_role(company_id, 'AUXILIAR'))
    WITH CHECK (public.has_company_role(company_id, 'AUXILIAR'));

  DROP POLICY IF EXISTS "rls_fixed_asset_depreciation_entries_member_delete" ON public.fixed_asset_depreciation_entries;
  CREATE POLICY "rls_fixed_asset_depreciation_entries_member_delete"
    ON public.fixed_asset_depreciation_entries AS PERMISSIVE FOR DELETE TO authenticated
    USING (public.has_company_role(company_id, 'AUXILIAR'));

  DROP POLICY IF EXISTS "rls_fixed_asset_depreciation_entries_not_suspended" ON public.fixed_asset_depreciation_entries;
  CREATE POLICY "rls_fixed_asset_depreciation_entries_not_suspended"
    ON public.fixed_asset_depreciation_entries AS RESTRICTIVE FOR ALL TO authenticated
    USING (NOT public.is_user_suspended())
    WITH CHECK (NOT public.is_user_suspended());

  DROP POLICY IF EXISTS "rls_fixed_asset_depreciation_entries_platform_support_select" ON public.fixed_asset_depreciation_entries;
  CREATE POLICY "rls_fixed_asset_depreciation_entries_platform_support_select"
    ON public.fixed_asset_depreciation_entries AS PERMISSIVE FOR SELECT TO authenticated
    USING ((SELECT public.get_platform_role()) IN ('SUPERADMIN', 'SUPPORT_READONLY'));
END $$;

CREATE OR REPLACE FUNCTION public.enforce_period_lock()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role TEXT := coalesce((SELECT auth.role()), '');
  v_bypass TEXT := coalesce(
    nullif(current_setting('app.bypass_period_lock', true), ''),
    nullif(current_setting('librepaq.bypass_period_lock', true), ''),
    ''
  );
  v_rev_pol_ctx TEXT := nullif(current_setting('librepaq.reverse_poliza_id', true), '');
  v_company_id TEXT;
  v_ejercicio INTEGER;
  v_periodo INTEGER;
  v_eff_date DATE;
  v_ref_date DATE;
BEGIN
  IF v_role = 'service_role' OR v_bypass = 'true' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_TABLE_NAME = 'polizas' THEN
    IF TG_OP IN ('UPDATE', 'DELETE') AND public.is_period_locked(OLD.company_id, OLD.ejercicio, OLD.periodo) THEN
      RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT y no permite cambios.', OLD.periodo, OLD.ejercicio;
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') AND public.is_period_locked(NEW.company_id, NEW.ejercicio, NEW.periodo) THEN
      RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT y no permite cambios.', NEW.periodo, NEW.ejercicio;
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') AND NEW.periodo BETWEEN 1 AND 12 THEN
      v_ref_date := CASE
        WHEN (NEW.fecha AT TIME ZONE 'UTC')::time = TIME '00:00:00'
          THEN (NEW.fecha AT TIME ZONE 'UTC')::date
        ELSE (NEW.fecha AT TIME ZONE 'America/Mexico_City')::date
      END;
      IF EXTRACT(YEAR FROM v_ref_date)::integer <> NEW.ejercicio
         OR EXTRACT(MONTH FROM v_ref_date)::integer <> NEW.periodo THEN
        RAISE EXCEPTION 'PERIOD_DATE_MISMATCH: La fecha de la póliza (%) no corresponde al periodo %/%.', v_ref_date, NEW.periodo, NEW.ejercicio;
      END IF;
    END IF;
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_TABLE_NAME IN ('poliza_movements', 'poliza_cfdis') THEN
    IF TG_OP IN ('UPDATE', 'DELETE') THEN
      SELECT p.company_id, p.ejercicio, p.periodo
      INTO v_company_id, v_ejercicio, v_periodo
      FROM public.polizas p
      WHERE p.id = OLD.poliza_id
      LIMIT 1;
      IF v_company_id IS NOT NULL AND public.is_period_locked(v_company_id, v_ejercicio, v_periodo) THEN
        IF NOT (
          TG_TABLE_NAME = 'poliza_cfdis'
          AND TG_OP = 'DELETE'
          AND EXISTS (
            SELECT 1
            FROM public.polizas rp
            WHERE rp.company_id = v_company_id
              AND rp.reversed_poliza_id = OLD.poliza_id
              AND NOT public.is_period_locked(rp.company_id, rp.ejercicio, rp.periodo)
              AND (v_rev_pol_ctx IS NULL OR rp.id = v_rev_pol_ctx)
          )
          AND EXISTS (
            SELECT 1
            FROM public.cfdi_documents c
            WHERE c.company_id = v_company_id
              AND upper(c.uuid) = upper(OLD.cfdi_uuid)
              AND upper(coalesce(c.status_sat, '')) = 'CANCELADO'
              AND c.poliza_id IS NULL
          )
        ) THEN
          RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT y no permite cambios en pólizas vinculadas.', v_periodo, v_ejercicio;
        END IF;
      END IF;
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') THEN
      SELECT p.company_id, p.ejercicio, p.periodo
      INTO v_company_id, v_ejercicio, v_periodo
      FROM public.polizas p
      WHERE p.id = NEW.poliza_id
      LIMIT 1;
      IF v_company_id IS NOT NULL AND public.is_period_locked(v_company_id, v_ejercicio, v_periodo) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT y no permite cambios en pólizas vinculadas.', v_periodo, v_ejercicio;
      END IF;
    END IF;
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_TABLE_NAME = 'cfdi_documents' THEN
    IF TG_OP = 'UPDATE'
       AND current_setting('app.allow_sat_status_sync', true) = 'on'
       AND (to_jsonb(OLD) - ARRAY['status_sat', 'validacion_efos', 'es_cancelable', 'estatus_cancelacion'])
           IS NOT DISTINCT FROM
           (to_jsonb(NEW) - ARRAY['status_sat', 'validacion_efos', 'es_cancelable', 'estatus_cancelacion']) THEN
      RETURN NEW;
    END IF;

    IF TG_OP = 'UPDATE'
       AND OLD.poliza_id IS DISTINCT FROM NEW.poliza_id
       AND (to_jsonb(OLD) - 'poliza_id') IS NOT DISTINCT FROM (to_jsonb(NEW) - 'poliza_id') THEN
      IF OLD.poliza_id IS NOT NULL THEN
        SELECT p.company_id, p.ejercicio, p.periodo
        INTO v_company_id, v_ejercicio, v_periodo
        FROM public.polizas p
        WHERE p.id = OLD.poliza_id
        LIMIT 1;
        IF v_company_id IS NOT NULL AND public.is_period_locked(v_company_id, v_ejercicio, v_periodo) THEN
          IF NOT (
            NEW.poliza_id IS NULL
            AND upper(coalesce(OLD.status_sat, '')) = 'CANCELADO'
            AND EXISTS (
              SELECT 1
              FROM public.polizas rp
              WHERE rp.company_id = OLD.company_id
                AND rp.reversed_poliza_id = OLD.poliza_id
                AND NOT public.is_period_locked(rp.company_id, rp.ejercicio, rp.periodo)
                AND (v_rev_pol_ctx IS NULL OR rp.id = v_rev_pol_ctx)
            )
          ) THEN
            RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% de la póliza origen está cerrado ante el SAT y no permite desvincular CFDIs.', v_periodo, v_ejercicio;
          END IF;
        END IF;
      END IF;
      IF NEW.poliza_id IS NOT NULL THEN
        v_company_id := NULL;
        SELECT p.company_id, p.ejercicio, p.periodo
        INTO v_company_id, v_ejercicio, v_periodo
        FROM public.polizas p
        WHERE p.id = NEW.poliza_id
        LIMIT 1;
        IF v_company_id IS NULL OR v_company_id IS DISTINCT FROM NEW.company_id THEN
          RAISE EXCEPTION 'POLIZA_COMPANY_MISMATCH: La póliza destino no existe en la empresa del CFDI.';
        END IF;
        IF v_company_id IS NOT NULL AND public.is_period_locked(v_company_id, v_ejercicio, v_periodo) THEN
          RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% de la póliza destino está cerrado ante el SAT y no permite vincular CFDIs.', v_periodo, v_ejercicio;
        END IF;
      END IF;
      RETURN NEW;
    END IF;

    IF TG_OP IN ('UPDATE', 'DELETE') THEN
      v_eff_date := CASE
        WHEN OLD.tipo_comprobante IN ('P', 'N')
             AND nullif(trim(coalesce(OLD.fecha_pago, '')), '') IS NOT NULL
             AND trim(OLD.fecha_pago) ~ '^\d{4}-\d{2}-\d{2}'
          THEN left(trim(OLD.fecha_pago), 10)::date
        WHEN (OLD.fecha AT TIME ZONE 'UTC')::time = TIME '00:00:00'
          THEN (OLD.fecha AT TIME ZONE 'UTC')::date
        ELSE (OLD.fecha AT TIME ZONE 'America/Mexico_City')::date
      END;
      v_ejercicio := EXTRACT(YEAR FROM v_eff_date)::integer;
      v_periodo := EXTRACT(MONTH FROM v_eff_date)::integer;
      IF public.is_period_locked(OLD.company_id, v_ejercicio, v_periodo) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT y no permite cambios en CFDIs.', v_periodo, v_ejercicio;
      END IF;
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE')
       AND NEW.poliza_id IS NOT NULL
       AND (TG_OP = 'INSERT' OR OLD.poliza_id IS DISTINCT FROM NEW.poliza_id)
       AND EXISTS (
         SELECT 1 FROM public.polizas p
         WHERE p.id = NEW.poliza_id AND p.company_id IS DISTINCT FROM NEW.company_id
       ) THEN
      RAISE EXCEPTION 'POLIZA_COMPANY_MISMATCH: La póliza vinculada pertenece a otra empresa.';
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') THEN
      v_eff_date := CASE
        WHEN NEW.tipo_comprobante IN ('P', 'N')
             AND nullif(trim(coalesce(NEW.fecha_pago, '')), '') IS NOT NULL
             AND trim(NEW.fecha_pago) ~ '^\d{4}-\d{2}-\d{2}'
          THEN left(trim(NEW.fecha_pago), 10)::date
        WHEN (NEW.fecha AT TIME ZONE 'UTC')::time = TIME '00:00:00'
          THEN (NEW.fecha AT TIME ZONE 'UTC')::date
        ELSE (NEW.fecha AT TIME ZONE 'America/Mexico_City')::date
      END;
      v_ejercicio := EXTRACT(YEAR FROM v_eff_date)::integer;
      v_periodo := EXTRACT(MONTH FROM v_eff_date)::integer;
      IF public.is_period_locked(NEW.company_id, v_ejercicio, v_periodo) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT y no permite cambios en CFDIs.', v_periodo, v_ejercicio;
      END IF;
    END IF;
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_TABLE_NAME = 'inventory_periods' THEN
    IF TG_OP IN ('UPDATE', 'DELETE') AND public.is_period_locked(OLD.company_id, OLD.ejercicio, OLD.periodo) THEN
      RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT y no permite cambios en inventarios.', OLD.periodo, OLD.ejercicio;
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') AND public.is_period_locked(NEW.company_id, NEW.ejercicio, NEW.periodo) THEN
      RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT y no permite cambios en inventarios.', NEW.periodo, NEW.ejercicio;
    END IF;
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_TABLE_NAME = 'tax_parameters' THEN
    IF TG_OP IN ('UPDATE', 'DELETE') THEN
      IF COALESCE(OLD.periodo, 0) = 0 THEN
        IF EXISTS (
          SELECT 1 FROM public.period_locks pl
          WHERE pl.company_id = OLD.company_id
            AND pl.ejercicio = OLD.ejercicio
            AND pl.periodo BETWEEN 1 AND 13
            AND pl.is_locked IS TRUE
        ) THEN
          RAISE EXCEPTION 'PERIOD_LOCKED: Existen periodos cerrados (1..13) en el ejercicio % y no permite cambios en parámetros fiscales.', OLD.ejercicio;
        END IF;
      ELSIF public.is_period_locked(OLD.company_id, OLD.ejercicio, OLD.periodo) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT y no permite cambios en parámetros fiscales.', OLD.periodo, OLD.ejercicio;
      END IF;
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') THEN
      IF COALESCE(NEW.periodo, 0) = 0 THEN
        IF EXISTS (
          SELECT 1 FROM public.period_locks pl
          WHERE pl.company_id = NEW.company_id
            AND pl.ejercicio = NEW.ejercicio
            AND pl.periodo BETWEEN 1 AND 13
            AND pl.is_locked IS TRUE
        ) THEN
          RAISE EXCEPTION 'PERIOD_LOCKED: Existen periodos cerrados (1..13) en el ejercicio % y no permite cambios en parámetros fiscales.', NEW.ejercicio;
        END IF;
      ELSIF public.is_period_locked(NEW.company_id, NEW.ejercicio, NEW.periodo) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT y no permite cambios en parámetros fiscales.', NEW.periodo, NEW.ejercicio;
      END IF;
    END IF;
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_TABLE_NAME = 'payroll_period_settings' THEN
    IF TG_OP IN ('UPDATE', 'DELETE') AND public.is_period_locked(OLD.company_id, OLD.ejercicio, COALESCE(OLD.periodo, 12)) THEN
      RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT y no permite cambios en nómina.', COALESCE(OLD.periodo, 12), OLD.ejercicio;
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') AND public.is_period_locked(NEW.company_id, NEW.ejercicio, COALESCE(NEW.periodo, 12)) THEN
      RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT y no permite cambios en nómina.', COALESCE(NEW.periodo, 12), NEW.ejercicio;
    END IF;
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_TABLE_NAME = 'annual_tax_snapshots' THEN
    IF TG_OP IN ('UPDATE', 'DELETE') AND (
      public.is_period_locked(OLD.company_id, OLD.ejercicio, 12)
      OR public.is_period_locked(OLD.company_id, OLD.ejercicio, 13)
    ) THEN
      RAISE EXCEPTION 'PERIOD_LOCKED: El cierre del ejercicio % (periodo 12/13) está cerrado ante el SAT y no permite cambios anuales.', OLD.ejercicio;
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') AND (
      public.is_period_locked(NEW.company_id, NEW.ejercicio, 12)
      OR public.is_period_locked(NEW.company_id, NEW.ejercicio, 13)
    ) THEN
      RAISE EXCEPTION 'PERIOD_LOCKED: El cierre del ejercicio % (periodo 12/13) está cerrado ante el SAT y no permite cambios anuales.', NEW.ejercicio;
    END IF;
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_TABLE_NAME IN ('bank_statement_lines', 'bank_reconciliation_closures') THEN
    IF TG_OP IN ('UPDATE', 'DELETE') AND public.is_period_locked(OLD.company_id, OLD.ejercicio, OLD.periodo) THEN
      RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT y no permite cambios en conciliación bancaria.', OLD.periodo, OLD.ejercicio;
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') AND public.is_period_locked(NEW.company_id, NEW.ejercicio, NEW.periodo) THEN
      RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT y no permite cambios en conciliación bancaria.', NEW.periodo, NEW.ejercicio;
    END IF;
    IF TG_TABLE_NAME = 'bank_statement_lines'
       AND TG_OP IN ('UPDATE', 'DELETE')
       AND OLD.matched_movement_id IS NOT NULL THEN
      IF TG_OP = 'DELETE' THEN
        v_company_id := NULL;
        SELECT p.company_id, p.ejercicio, p.periodo
        INTO v_company_id, v_ejercicio, v_periodo
        FROM public.poliza_movements pm
        JOIN public.polizas p ON p.id = pm.poliza_id
        WHERE pm.id = OLD.matched_movement_id
        LIMIT 1;
        IF v_company_id IS NOT NULL AND public.is_period_locked(v_company_id, v_ejercicio, v_periodo) THEN
          RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% de la póliza del movimiento conciliado está cerrado ante el SAT.', v_periodo, v_ejercicio;
        END IF;
      ELSIF NEW.matched_movement_id IS DISTINCT FROM OLD.matched_movement_id THEN
        v_company_id := NULL;
        SELECT p.company_id, p.ejercicio, p.periodo
        INTO v_company_id, v_ejercicio, v_periodo
        FROM public.poliza_movements pm
        JOIN public.polizas p ON p.id = pm.poliza_id
        WHERE pm.id = OLD.matched_movement_id
        LIMIT 1;
        IF v_company_id IS NOT NULL AND public.is_period_locked(v_company_id, v_ejercicio, v_periodo) THEN
          RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% de la póliza del movimiento conciliado está cerrado ante el SAT.', v_periodo, v_ejercicio;
        END IF;
      END IF;
    END IF;
    IF TG_TABLE_NAME = 'bank_statement_lines'
       AND TG_OP IN ('INSERT', 'UPDATE')
       AND NEW.matched_movement_id IS NOT NULL THEN
      IF TG_OP = 'INSERT' OR NEW.matched_movement_id IS DISTINCT FROM OLD.matched_movement_id THEN
        v_company_id := NULL;
        SELECT p.company_id, p.ejercicio, p.periodo
        INTO v_company_id, v_ejercicio, v_periodo
        FROM public.poliza_movements pm
        JOIN public.polizas p ON p.id = pm.poliza_id
        WHERE pm.id = NEW.matched_movement_id
        LIMIT 1;
        IF v_company_id IS NOT NULL AND public.is_period_locked(v_company_id, v_ejercicio, v_periodo) THEN
          RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% de la póliza del movimiento conciliado está cerrado ante el SAT.', v_periodo, v_ejercicio;
        END IF;
      END IF;
    END IF;
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_TABLE_NAME = 'bank_statement_matches' THEN
    IF TG_OP IN ('UPDATE', 'DELETE') THEN
      v_ejercicio := NULL;
      SELECT l.ejercicio, l.periodo INTO v_ejercicio, v_periodo
      FROM public.bank_statement_lines l
      WHERE l.id = OLD.bank_line_id AND l.company_id = OLD.company_id
      LIMIT 1;
      IF v_ejercicio IS NOT NULL AND public.is_period_locked(OLD.company_id, v_ejercicio, v_periodo) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT y no permite cambios en conciliaciones.', v_periodo, v_ejercicio;
      END IF;
      v_ejercicio := NULL;
      SELECT p.ejercicio, p.periodo INTO v_ejercicio, v_periodo
      FROM public.polizas p
      WHERE p.id = OLD.poliza_id AND p.company_id = OLD.company_id
      LIMIT 1;
      IF v_ejercicio IS NOT NULL AND public.is_period_locked(OLD.company_id, v_ejercicio, v_periodo) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% de la póliza conciliada está cerrado ante el SAT.', v_periodo, v_ejercicio;
      END IF;
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') THEN
      v_ejercicio := NULL;
      SELECT l.ejercicio, l.periodo INTO v_ejercicio, v_periodo
      FROM public.bank_statement_lines l
      WHERE l.id = NEW.bank_line_id AND l.company_id = NEW.company_id
      LIMIT 1;
      IF v_ejercicio IS NOT NULL AND public.is_period_locked(NEW.company_id, v_ejercicio, v_periodo) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT y no permite cambios en conciliaciones.', v_periodo, v_ejercicio;
      END IF;
      v_ejercicio := NULL;
      SELECT p.ejercicio, p.periodo INTO v_ejercicio, v_periodo
      FROM public.polizas p
      WHERE p.id = NEW.poliza_id AND p.company_id = NEW.company_id
      LIMIT 1;
      IF v_ejercicio IS NOT NULL AND public.is_period_locked(NEW.company_id, v_ejercicio, v_periodo) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% de la póliza conciliada está cerrado ante el SAT.', v_periodo, v_ejercicio;
      END IF;
    END IF;
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_TABLE_NAME = 'fixed_assets' THEN
    IF TG_OP = 'UPDATE'
       AND (to_jsonb(OLD) - ARRAY['meses_depreciados_previos', 'estatus', 'fecha_baja', 'precio_venta', 'baja_poliza_id', 'updated_at'])
           IS NOT DISTINCT FROM
           (to_jsonb(NEW) - ARRAY['meses_depreciados_previos', 'estatus', 'fecha_baja', 'precio_venta', 'baja_poliza_id', 'updated_at']) THEN
      v_ref_date := nullif(left(trim(coalesce(OLD.fecha_baja::text, '')), 10), '')::date;
      IF v_ref_date IS NOT NULL AND public.is_period_locked(
        OLD.company_id, EXTRACT(YEAR FROM v_ref_date)::integer, EXTRACT(MONTH FROM v_ref_date)::integer
      ) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo de baja del activo fijo está cerrado ante el SAT y no permite cambios.';
      END IF;
      v_ref_date := nullif(left(trim(coalesce(NEW.fecha_baja::text, '')), 10), '')::date;
      IF v_ref_date IS NOT NULL AND public.is_period_locked(
        NEW.company_id, EXTRACT(YEAR FROM v_ref_date)::integer, EXTRACT(MONTH FROM v_ref_date)::integer
      ) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo de baja del activo fijo está cerrado ante el SAT y no permite cambios.';
      END IF;
      IF OLD.fecha_baja IS NULL AND NEW.fecha_baja IS NULL THEN
        v_ejercicio := NULL;
        v_periodo := NULL;
        SELECT c.current_year, c.current_period
        INTO v_ejercicio, v_periodo
        FROM public.companies c
        WHERE c.id = NEW.company_id
        LIMIT 1;
        IF v_ejercicio IS NOT NULL AND v_periodo IS NOT NULL
           AND public.is_period_locked(NEW.company_id, v_ejercicio, v_periodo) THEN
          RAISE EXCEPTION 'PERIOD_LOCKED: El periodo actual %/% está cerrado ante el SAT y no permite modificar depreciación previa del activo fijo.', v_periodo, v_ejercicio;
        END IF;
      END IF;
      RETURN NEW;
    END IF;

    IF TG_OP IN ('UPDATE', 'DELETE') THEN
      v_ref_date := nullif(left(trim(coalesce(OLD.fecha_adquisicion::text, '')), 10), '')::date;
      IF v_ref_date IS NOT NULL AND public.is_period_locked(
        OLD.company_id, EXTRACT(YEAR FROM v_ref_date)::integer, EXTRACT(MONTH FROM v_ref_date)::integer
      ) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo de adquisición del activo fijo está cerrado ante el SAT y no permite cambios.';
      END IF;
      v_ref_date := nullif(left(trim(coalesce(OLD.fecha_baja::text, '')), 10), '')::date;
      IF v_ref_date IS NOT NULL AND public.is_period_locked(
        OLD.company_id, EXTRACT(YEAR FROM v_ref_date)::integer, EXTRACT(MONTH FROM v_ref_date)::integer
      ) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo de baja del activo fijo está cerrado ante el SAT y no permite cambios.';
      END IF;
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') THEN
      IF NOT (TG_OP = 'INSERT' AND coalesce(NEW.meses_depreciados_previos, 0) > 0) THEN
        v_ref_date := nullif(left(trim(coalesce(NEW.fecha_adquisicion::text, '')), 10), '')::date;
        IF v_ref_date IS NOT NULL AND public.is_period_locked(
          NEW.company_id, EXTRACT(YEAR FROM v_ref_date)::integer, EXTRACT(MONTH FROM v_ref_date)::integer
        ) THEN
          RAISE EXCEPTION 'PERIOD_LOCKED: El periodo de adquisición del activo fijo está cerrado ante el SAT y no permite cambios.';
        END IF;
      ELSIF TG_OP = 'INSERT' THEN
        v_ejercicio := NULL;
        v_periodo := NULL;
        SELECT c.current_year, c.current_period
        INTO v_ejercicio, v_periodo
        FROM public.companies c
        WHERE c.id = NEW.company_id
        LIMIT 1;
        IF v_ejercicio IS NOT NULL AND v_periodo IS NOT NULL
           AND public.is_period_locked(NEW.company_id, v_ejercicio, v_periodo) THEN
          RAISE EXCEPTION 'PERIOD_LOCKED: El periodo actual %/% está cerrado ante el SAT y no permite registrar activos fijos.', v_periodo, v_ejercicio;
        END IF;
      END IF;
      v_ref_date := nullif(left(trim(coalesce(NEW.fecha_baja::text, '')), 10), '')::date;
      IF v_ref_date IS NOT NULL AND public.is_period_locked(
        NEW.company_id, EXTRACT(YEAR FROM v_ref_date)::integer, EXTRACT(MONTH FROM v_ref_date)::integer
      ) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo de baja del activo fijo está cerrado ante el SAT y no permite cambios.';
      END IF;
    END IF;
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_TABLE_NAME = 'fixed_asset_depreciation_entries' THEN
    IF TG_OP IN ('UPDATE', 'DELETE') AND public.is_period_locked(OLD.company_id, OLD.ejercicio, OLD.periodo) THEN
      RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT y no permite cambios en depreciación de activos.', OLD.periodo, OLD.ejercicio;
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') AND public.is_period_locked(NEW.company_id, NEW.ejercicio, NEW.periodo) THEN
      RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT y no permite cambios en depreciación de activos.', NEW.periodo, NEW.ejercicio;
    END IF;
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_TABLE_NAME = 'fiscal_loss_carryforwards' THEN
    IF TG_OP IN ('DELETE')
       OR (TG_OP = 'UPDATE' AND (
         OLD.loss_year IS DISTINCT FROM NEW.loss_year
         OR OLD.original_amount IS DISTINCT FROM NEW.original_amount
       )) THEN
      IF public.is_period_locked(OLD.company_id, OLD.loss_year, 12)
         OR public.is_period_locked(OLD.company_id, OLD.loss_year, 13) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El ejercicio % está cerrado ante el SAT y no permite alterar pérdidas fiscales de ese año.', OLD.loss_year;
      END IF;
    END IF;
    IF TG_OP = 'INSERT'
       OR (TG_OP = 'UPDATE' AND (
         OLD.loss_year IS DISTINCT FROM NEW.loss_year
         OR OLD.original_amount IS DISTINCT FROM NEW.original_amount
       )) THEN
      IF public.is_period_locked(NEW.company_id, NEW.loss_year, 12)
         OR public.is_period_locked(NEW.company_id, NEW.loss_year, 13) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El ejercicio % está cerrado ante el SAT y no permite alterar pérdidas fiscales de ese año.', NEW.loss_year;
      END IF;
    END IF;
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_TABLE_NAME = 'accounts' THEN
    IF TG_OP = 'INSERT' THEN
      IF coalesce(NEW.initial_balance, 0) <> 0 AND EXISTS (
        SELECT 1 FROM public.period_locks pl
        WHERE pl.company_id = NEW.company_id AND pl.is_locked IS TRUE
      ) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: Existen periodos cerrados y no se permiten saldos iniciales nuevos en el catálogo.';
      END IF;
    ELSIF TG_OP = 'UPDATE' THEN
      IF (
        OLD.initial_balance IS DISTINCT FROM NEW.initial_balance
        OR OLD.nature IS DISTINCT FROM NEW.nature
        OR OLD.code IS DISTINCT FROM NEW.code
        OR OLD.type IS DISTINCT FROM NEW.type
      ) AND EXISTS (
        SELECT 1 FROM public.period_locks pl
        WHERE pl.company_id = NEW.company_id AND pl.is_locked IS TRUE
      ) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: Existen periodos cerrados y no se permite alterar saldo inicial, naturaleza, código o tipo de cuentas.';
      END IF;
    ELSIF TG_OP = 'DELETE' THEN
      IF EXISTS (
        SELECT 1 FROM public.period_locks pl
        WHERE pl.company_id = OLD.company_id AND pl.is_locked IS TRUE
      ) AND (
        coalesce(OLD.initial_balance, 0) <> 0
        OR EXISTS (
          SELECT 1
          FROM public.poliza_movements m
          JOIN public.polizas p ON p.id = m.poliza_id
          JOIN public.period_locks pl2
            ON pl2.company_id = p.company_id
           AND pl2.ejercicio = p.ejercicio
           AND pl2.periodo = p.periodo
           AND pl2.is_locked IS TRUE
          WHERE p.company_id = OLD.company_id
            AND m.account_id = OLD.id
        )
      ) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: Existen periodos cerrados y la cuenta tiene saldo inicial o movimientos en periodos cerrados.';
      END IF;
    END IF;
    RETURN COALESCE(NEW, OLD);
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_period_lock() FROM PUBLIC, anon;

DROP TRIGGER IF EXISTS trg_enforce_period_lock_fixed_asset_depreciation_entries ON public.fixed_asset_depreciation_entries;
CREATE TRIGGER trg_enforce_period_lock_fixed_asset_depreciation_entries
  BEFORE INSERT OR UPDATE OR DELETE ON public.fixed_asset_depreciation_entries
  FOR EACH ROW EXECUTE FUNCTION public.enforce_period_lock();

-- ----------------------------------------------------------------------------
-- 3. public.replace_company_catalog_atomic: desactiva reglas huérfanas
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.replace_company_catalog_atomic(
  p_company_id TEXT,
  p_accounts JSONB
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_role TEXT := coalesce((SELECT auth.role()), '');
  v_inserted_count INTEGER := 0;
BEGIN
  IF p_company_id IS NULL OR trim(p_company_id) = '' THEN
    RAISE EXCEPTION 'INVALID_COMPANY_ID: El identificador de empresa es obligatorio.';
  END IF;

  IF jsonb_typeof(p_accounts) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_CATALOG_PAYLOAD: p_accounts debe ser un arreglo JSONB.';
  END IF;

  IF v_role <> 'service_role' AND NOT public.has_company_role(p_company_id, 'CONTADOR') THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Se requiere rol CONTADOR o superior para reemplazar el catálogo.';
  END IF;

  IF v_role <> 'service_role' AND public.company_has_locked_period(p_company_id) THEN
    RAISE EXCEPTION 'PERIOD_LOCKED: Existen periodos cerrados ante el SAT; no se puede reemplazar el catálogo de cuentas.';
  END IF;

  IF EXISTS (SELECT 1 FROM public.polizas WHERE company_id = p_company_id) THEN
    RAISE EXCEPTION 'CATALOG_REPLACE_BLOCKED: No se puede reemplazar el catálogo porque existen pólizas registradas.';
  END IF;

  IF EXISTS (SELECT 1 FROM public.bank_statement_lines WHERE company_id = p_company_id) THEN
    RAISE EXCEPTION 'CATALOG_REPLACE_BLOCKED: No se puede reemplazar el catálogo porque existen estados de cuenta bancarios registrados.';
  END IF;

  DELETE FROM public.accounts WHERE company_id = p_company_id;

  IF jsonb_array_length(p_accounts) > 0 THEN
    INSERT INTO public.accounts (
      id, company_id, code, name, parent_code, type, nature, level,
      is_affectable, sat_group_code, currency, initial_balance
    )
    SELECT
      coalesce(nullif(trim(coalesce(a ->> 'id', '')), ''), p_company_id || '_' || trim(a ->> 'code')),
      p_company_id,
      trim(a ->> 'code'),
      coalesce(a ->> 'name', ''),
      nullif(trim(coalesce(a ->> 'parentCode', '')), ''),
      coalesce(nullif(trim(coalesce(a ->> 'type', '')), ''), 'ACTIVO'),
      coalesce(nullif(trim(coalesce(a ->> 'nature', '')), ''), 'DEUDORA'),
      coalesce(nullif(trim(coalesce(a ->> 'level', '')), '')::integer, 3),
      coalesce((a ->> 'isAffectable')::boolean, TRUE),
      coalesce(nullif(trim(coalesce(a ->> 'satGroupCode', '')), ''), '100'),
      coalesce(nullif(trim(coalesce(a ->> 'currency', '')), ''), 'MXN'),
      coalesce(nullif(trim(coalesce(a ->> 'initialBalance', '')), '')::numeric, 0)
    FROM jsonb_array_elements(p_accounts) AS a
    WHERE nullif(trim(coalesce(a ->> 'code', '')), '') IS NOT NULL;

    GET DIAGNOSTICS v_inserted_count = ROW_COUNT;
  END IF;

  IF to_regclass('public.accounting_rules') IS NOT NULL THEN
    UPDATE public.accounting_rules r
    SET is_active = false,
        updated_at = now()
    WHERE r.company_id = p_company_id
      AND r.is_active IS TRUE
      AND (
        NOT EXISTS (
          SELECT 1
          FROM public.accounts a
          WHERE a.company_id = p_company_id
            AND a.code = r.operation_account_code
            AND a.is_affectable IS TRUE
        )
        OR (
          r.counter_account_code IS NOT NULL
          AND trim(r.counter_account_code) <> ''
          AND NOT EXISTS (
            SELECT 1
            FROM public.accounts a
            WHERE a.company_id = p_company_id
              AND a.code = r.counter_account_code
              AND a.is_affectable IS TRUE
          )
        )
      );
  END IF;

  RETURN v_inserted_count;
END;
$$;

REVOKE ALL ON FUNCTION public.replace_company_catalog_atomic(TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.replace_company_catalog_atomic(TEXT, JSONB) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 4. public.upsert_poliza_atomic: FOR UPDATE inicial y hermanas + preserva folio
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.upsert_poliza_atomic(
  p_company_id TEXT,
  p_poliza JSONB,
  p_movements JSONB,
  p_cfdi_uuids TEXT[] DEFAULT ARRAY[]::text[],
  p_cfdi_ids TEXT[] DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role TEXT := coalesce((SELECT auth.role()), '');
  v_poliza_id TEXT;
  v_tipo TEXT;
  v_folio INTEGER;
  v_fecha TIMESTAMPTZ;
  v_ejercicio INTEGER;
  v_periodo INTEGER;
  v_concepto TEXT;
  v_cfdi_uuid TEXT;
  v_origin TEXT;
  v_reversed_poliza_id TEXT;
  v_system_job_key TEXT;
  v_existing_company TEXT;
  v_existing_tipo TEXT;
  v_existing_folio INTEGER;
  v_existing_ej INTEGER;
  v_existing_per INTEGER;
  v_cargos NUMERIC;
  v_abonos NUMERIC;
  v_mov_count INTEGER;
  v_invalid_acc_count INTEGER;
  v_expected_cfdi_count INTEGER;
  v_claimed_count INTEGER;
  v_claimed_uuids TEXT[] := ARRAY[]::text[];
  v_all_uuids TEXT[];
  v_removed_uuids TEXT[];
  v_u TEXT;
  v_repl_poliza TEXT;
  v_comp_line_ids TEXT[] := ARRAY[]::text[];
  v_comp_mov_ids TEXT[] := ARRAY[]::text[];
  v_new_line_ids TEXT[];
  v_new_mov_ids TEXT[];
  v_lock_rec RECORD;
BEGIN
  IF p_company_id IS NULL OR trim(p_company_id) = '' THEN
    RAISE EXCEPTION 'INVALID_COMPANY_ID: El identificador de empresa es obligatorio.';
  END IF;

  IF v_role <> 'service_role' AND NOT public.has_company_role(p_company_id, 'AUXILIAR') THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Se requiere rol AUXILIAR o superior para registrar o editar pólizas.';
  END IF;

  IF jsonb_typeof(p_poliza) <> 'object' THEN
    RAISE EXCEPTION 'INVALID_POLIZA_PAYLOAD: p_poliza debe ser un objeto JSONB.';
  END IF;

  IF jsonb_typeof(p_movements) <> 'array' OR jsonb_array_length(p_movements) = 0 THEN
    RAISE EXCEPTION 'INVALID_MOVEMENTS_PAYLOAD: p_movements debe ser un arreglo JSONB no vacío.';
  END IF;

  v_poliza_id := coalesce(
    nullif(trim(coalesce(p_poliza ->> 'id', '')), ''),
    'pol_' || substr(replace(pg_catalog.gen_random_uuid()::text, '-', ''), 1, 12)
  );
  v_tipo := upper(trim(coalesce(p_poliza ->> 'tipo', 'DIARIO')));
  v_fecha := (p_poliza ->> 'fecha')::timestamptz;
  v_ejercicio := (p_poliza ->> 'ejercicio')::integer;
  v_periodo := (p_poliza ->> 'periodo')::integer;
  v_concepto := coalesce(p_poliza ->> 'concepto', '');
  v_cfdi_uuid := nullif(upper(trim(coalesce(p_poliza ->> 'cfdiUuid', p_poliza ->> 'cfdi_uuid', ''))), '');
  v_origin := coalesce(nullif(trim(coalesce(p_poliza ->> 'origin', '')), ''), 'MANUAL');
  v_reversed_poliza_id := nullif(trim(coalesce(p_poliza ->> 'reversedPolizaId', p_poliza ->> 'reversed_poliza_id', '')), '');
  v_system_job_key := nullif(trim(coalesce(p_poliza ->> 'systemJobKey', p_poliza ->> 'system_job_key', '')), '');
  v_folio := nullif(trim(coalesce(p_poliza ->> 'folio', '')), '')::integer;

  SELECT p.company_id, p.tipo, p.folio, p.ejercicio, p.periodo
  INTO v_existing_company, v_existing_tipo, v_existing_folio, v_existing_ej, v_existing_per
  FROM public.polizas p
  WHERE p.id = v_poliza_id
  FOR UPDATE;

  IF v_existing_company IS NOT NULL THEN
    IF v_existing_company IS DISTINCT FROM p_company_id THEN
      RAISE EXCEPTION 'COMPANY_MISMATCH: La póliza % pertenece a otra empresa.', v_poliza_id;
    END IF;
    IF v_role <> 'service_role' AND public.is_period_locked(p_company_id, v_existing_ej, v_existing_per) THEN
      RAISE EXCEPTION 'PERIOD_LOCKED: El periodo origen %/% está cerrado ante el SAT.', v_existing_per, v_existing_ej;
    END IF;
  END IF;

  IF v_role <> 'service_role' AND public.is_period_locked(p_company_id, v_ejercicio, v_periodo) THEN
    RAISE EXCEPTION 'PERIOD_LOCKED: El periodo destino %/% está cerrado ante el SAT.', v_periodo, v_ejercicio;
  END IF;

  SELECT
    count(*)::integer,
    coalesce(sum(coalesce((m ->> 'cargo')::numeric, 0)), 0),
    coalesce(sum(coalesce((m ->> 'abono')::numeric, 0)), 0)
  INTO v_mov_count, v_cargos, v_abonos
  FROM jsonb_array_elements(p_movements) AS m;

  IF v_mov_count < 2 OR v_cargos <= 0 OR abs(v_cargos - v_abonos) >= 0.005 THEN
    RAISE EXCEPTION 'POLIZA_UNBALANCED: Los movimientos no cumplen partida doble (movs=%, cargos=%, abonos=%).', v_mov_count, v_cargos, v_abonos;
  END IF;

  SELECT count(*)::integer
  INTO v_invalid_acc_count
  FROM jsonb_array_elements(p_movements) AS m
  LEFT JOIN public.accounts a
    ON a.id = coalesce(m ->> 'accountId', m ->> 'account_id')
   AND a.company_id = p_company_id
  WHERE a.id IS NULL OR a.is_affectable IS DISTINCT FROM true;

  IF v_invalid_acc_count > 0 THEN
    RAISE EXCEPTION 'INVALID_ACCOUNT: % movimiento(s) referencian una cuenta inexistente, de otra empresa o no afectable.', v_invalid_acc_count;
  END IF;

  IF v_existing_company IS NOT NULL THEN
    SELECT coalesce(array_agg(DISTINCT m_id), ARRAY[]::text[])
    INTO v_comp_mov_ids
    FROM (
      SELECT pm.id AS m_id
      FROM public.poliza_movements pm
      WHERE pm.poliza_id = v_poliza_id
      UNION
      SELECT bsm.movement_id AS m_id
      FROM public.bank_statement_matches bsm
      WHERE bsm.company_id = p_company_id
        AND bsm.poliza_id = v_poliza_id
        AND bsm.movement_id IS NOT NULL
    ) seed_m;

    SELECT coalesce(array_agg(DISTINCT l_id), ARRAY[]::text[])
    INTO v_comp_line_ids
    FROM (
      SELECT bsl.id AS l_id
      FROM public.bank_statement_lines bsl
      WHERE bsl.company_id = p_company_id
        AND coalesce(array_length(v_comp_mov_ids, 1), 0) > 0
        AND bsl.matched_movement_id = ANY(v_comp_mov_ids)
      UNION
      SELECT bsm.bank_line_id AS l_id
      FROM public.bank_statement_matches bsm
      WHERE bsm.company_id = p_company_id
        AND (
          bsm.poliza_id = v_poliza_id
          OR (coalesce(array_length(v_comp_mov_ids, 1), 0) > 0 AND bsm.movement_id = ANY(v_comp_mov_ids))
        )
    ) seed_l
    WHERE l_id IS NOT NULL;

    LOOP
      SELECT coalesce(array_agg(DISTINCT m_id), ARRAY[]::text[])
      INTO v_new_mov_ids
      FROM (
        SELECT bsl.matched_movement_id AS m_id
        FROM public.bank_statement_lines bsl
        WHERE bsl.company_id = p_company_id
          AND coalesce(array_length(v_comp_line_ids, 1), 0) > 0
          AND bsl.id = ANY(v_comp_line_ids)
          AND bsl.matched_movement_id IS NOT NULL
        UNION
        SELECT bsm.movement_id AS m_id
        FROM public.bank_statement_matches bsm
        WHERE bsm.company_id = p_company_id
          AND coalesce(array_length(v_comp_line_ids, 1), 0) > 0
          AND bsm.bank_line_id = ANY(v_comp_line_ids)
          AND bsm.movement_id IS NOT NULL
      ) sub_m
      WHERE NOT (m_id = ANY(v_comp_mov_ids));

      IF coalesce(array_length(v_new_mov_ids, 1), 0) > 0 THEN
        v_comp_mov_ids := v_comp_mov_ids || v_new_mov_ids;
      END IF;

      SELECT coalesce(array_agg(DISTINCT l_id), ARRAY[]::text[])
      INTO v_new_line_ids
      FROM (
        SELECT bsl.id AS l_id
        FROM public.bank_statement_lines bsl
        WHERE bsl.company_id = p_company_id
          AND coalesce(array_length(v_comp_mov_ids, 1), 0) > 0
          AND bsl.matched_movement_id = ANY(v_comp_mov_ids)
        UNION
        SELECT bsm.bank_line_id AS l_id
        FROM public.bank_statement_matches bsm
        WHERE bsm.company_id = p_company_id
          AND coalesce(array_length(v_comp_mov_ids, 1), 0) > 0
          AND bsm.movement_id = ANY(v_comp_mov_ids)
      ) sub_l
      WHERE l_id IS NOT NULL
        AND NOT (l_id = ANY(v_comp_line_ids));

      EXIT WHEN coalesce(array_length(v_new_mov_ids, 1), 0) = 0
            AND coalesce(array_length(v_new_line_ids, 1), 0) = 0;

      IF coalesce(array_length(v_new_line_ids, 1), 0) > 0 THEN
        v_comp_line_ids := v_comp_line_ids || v_new_line_ids;
      END IF;
    END LOOP;

    IF coalesce(array_length(v_comp_line_ids, 1), 0) > 0 THEN
      FOR v_lock_rec IN
        SELECT bsl.id, bsl.ejercicio, bsl.periodo
        FROM public.bank_statement_lines bsl
        WHERE bsl.company_id = p_company_id
          AND bsl.id = ANY(v_comp_line_ids)
        ORDER BY bsl.id
        FOR UPDATE
      LOOP
        IF v_role <> 'service_role' AND public.is_period_locked(p_company_id, v_lock_rec.ejercicio, v_lock_rec.periodo) THEN
          RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% de la línea bancaria % está cerrado ante el SAT.', v_lock_rec.periodo, v_lock_rec.ejercicio, v_lock_rec.id;
        END IF;
      END LOOP;
    END IF;

    IF coalesce(array_length(v_comp_mov_ids, 1), 0) > 0 OR coalesce(array_length(v_comp_line_ids, 1), 0) > 0 THEN
      FOR v_lock_rec IN
        SELECT p.id, p.ejercicio, p.periodo
        FROM public.polizas p
        WHERE p.company_id = p_company_id
          AND (
            (
              coalesce(array_length(v_comp_mov_ids, 1), 0) > 0
              AND p.id IN (
                SELECT pm.poliza_id FROM public.poliza_movements pm WHERE pm.id = ANY(v_comp_mov_ids)
              )
            )
            OR (
              coalesce(array_length(v_comp_line_ids, 1), 0) > 0
              AND p.id IN (
                SELECT bsm.poliza_id FROM public.bank_statement_matches bsm
                WHERE bsm.company_id = p_company_id AND bsm.bank_line_id = ANY(v_comp_line_ids)
              )
            )
          )
        ORDER BY p.id
        FOR UPDATE
      LOOP
        IF v_role <> 'service_role' AND public.is_period_locked(p_company_id, v_lock_rec.ejercicio, v_lock_rec.periodo) THEN
          RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% de la póliza conciliada % está cerrado ante el SAT.', v_lock_rec.periodo, v_lock_rec.ejercicio, v_lock_rec.id;
        END IF;
      END LOOP;
    END IF;
  END IF;

  IF v_folio IS NULL
     AND v_existing_company IS NOT NULL
     AND v_existing_tipo = v_tipo
     AND v_existing_ej = v_ejercicio
     AND v_existing_per = v_periodo THEN
    v_folio := v_existing_folio;
  END IF;

  IF v_folio IS NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtext(p_company_id || ':' || v_tipo || ':' || v_ejercicio || ':' || v_periodo)
    );

    SELECT coalesce(max(folio), 0) + 1
    INTO v_folio
    FROM public.polizas
    WHERE company_id = p_company_id
      AND tipo = v_tipo
      AND ejercicio = v_ejercicio
      AND periodo = v_periodo;
  END IF;

  INSERT INTO public.polizas (
    id, company_id, tipo, folio, fecha, ejercicio, periodo,
    concepto, cfdi_uuid, origin, reversed_poliza_id, system_job_key, created_at
  )
  VALUES (
    v_poliza_id, p_company_id, v_tipo, v_folio, v_fecha, v_ejercicio, v_periodo,
    v_concepto, v_cfdi_uuid, v_origin, v_reversed_poliza_id, v_system_job_key,
    coalesce(nullif(trim(coalesce(p_poliza ->> 'createdAt', p_poliza ->> 'created_at', '')), '')::timestamptz, now())
  )
  ON CONFLICT (id) DO UPDATE SET
    tipo = EXCLUDED.tipo,
    folio = EXCLUDED.folio,
    fecha = EXCLUDED.fecha,
    ejercicio = EXCLUDED.ejercicio,
    periodo = EXCLUDED.periodo,
    concepto = EXCLUDED.concepto,
    cfdi_uuid = EXCLUDED.cfdi_uuid,
    origin = CASE
      WHEN p_poliza ? 'origin' THEN EXCLUDED.origin
      ELSE polizas.origin
    END,
    reversed_poliza_id = CASE
      WHEN p_poliza ? 'reversedPolizaId' OR p_poliza ? 'reversed_poliza_id' THEN EXCLUDED.reversed_poliza_id
      ELSE polizas.reversed_poliza_id
    END,
    system_job_key = CASE
      WHEN p_poliza ? 'systemJobKey' OR p_poliza ? 'system_job_key' THEN EXCLUDED.system_job_key
      ELSE polizas.system_job_key
    END;

  IF v_existing_company IS NOT NULL THEN
    DELETE FROM public.bank_statement_matches bsm
    WHERE bsm.company_id = p_company_id
      AND (
        bsm.poliza_id = v_poliza_id
        OR (coalesce(array_length(v_comp_line_ids, 1), 0) > 0 AND bsm.bank_line_id = ANY(v_comp_line_ids))
        OR (coalesce(array_length(v_comp_mov_ids, 1), 0) > 0 AND bsm.movement_id = ANY(v_comp_mov_ids))
      );

    IF coalesce(array_length(v_comp_line_ids, 1), 0) > 0 THEN
      UPDATE public.bank_statement_lines bsl
      SET matched_movement_id = NULL
      WHERE bsl.company_id = p_company_id
        AND bsl.id = ANY(v_comp_line_ids);
    END IF;

    IF coalesce(array_length(v_comp_mov_ids, 1), 0) > 0 THEN
      UPDATE public.bank_statement_lines bsl
      SET matched_movement_id = NULL
      WHERE bsl.company_id = p_company_id
        AND bsl.matched_movement_id = ANY(v_comp_mov_ids);
    END IF;
  END IF;

  DELETE FROM public.poliza_movements WHERE poliza_id = v_poliza_id;

  INSERT INTO public.poliza_movements (
    id, poliza_id, account_id, account_code, account_name,
    referencia, concepto, cargo, abono, cfdi_uuid,
    payment_method_sat, bank_code_ori, account_ori, bank_code_dest,
    account_dest, beneficiary_name, beneficiary_rfc, cheque_num, business_segment_id
  )
  SELECT
    coalesce(nullif(trim(coalesce(m ->> 'id', '')), ''), 'mov_' || substr(replace(pg_catalog.gen_random_uuid()::text, '-', ''), 1, 12)),
    v_poliza_id,
    coalesce(m ->> 'accountId', m ->> 'account_id'),
    coalesce(nullif(m ->> 'accountCode', ''), nullif(m ->> 'account_code', ''), a.code, ''),
    coalesce(nullif(m ->> 'accountName', ''), nullif(m ->> 'account_name', ''), a.name, ''),
    coalesce(m ->> 'referencia', ''),
    coalesce(nullif(m ->> 'concepto', ''), v_concepto),
    coalesce((m ->> 'cargo')::numeric, 0),
    coalesce((m ->> 'abono')::numeric, 0),
    nullif(upper(trim(coalesce(m ->> 'cfdiUuid', m ->> 'cfdi_uuid', ''))), ''),
    nullif(trim(coalesce(m ->> 'paymentMethodSat', m ->> 'payment_method_sat', '')), ''),
    nullif(trim(coalesce(m ->> 'bankCodeOri', m ->> 'bank_code_ori', '')), ''),
    nullif(trim(coalesce(m ->> 'accountOri', m ->> 'account_ori', '')), ''),
    nullif(trim(coalesce(m ->> 'bankCodeDest', m ->> 'bank_code_dest', '')), ''),
    nullif(trim(coalesce(m ->> 'accountDest', m ->> 'account_dest', '')), ''),
    nullif(trim(coalesce(m ->> 'beneficiaryName', m ->> 'beneficiary_name', '')), ''),
    nullif(trim(coalesce(m ->> 'beneficiaryRfc', m ->> 'beneficiary_rfc', '')), ''),
    nullif(trim(coalesce(m ->> 'chequeNum', m ->> 'cheque_num', '')), ''),
    nullif(trim(coalesce(m ->> 'businessSegmentId', m ->> 'business_segment_id', '')), '')
  FROM jsonb_array_elements(p_movements) AS m
  LEFT JOIN public.accounts a
    ON a.id = coalesce(m ->> 'accountId', m ->> 'account_id')
   AND a.company_id = p_company_id;

  IF p_cfdi_ids IS NOT NULL AND coalesce(array_length(p_cfdi_ids, 1), 0) > 0 THEN
    WITH clean_ids AS (
      SELECT DISTINCT trim(x) AS id
      FROM unnest(p_cfdi_ids) AS x
      WHERE nullif(trim(x), '') IS NOT NULL
    ),
    claimed AS (
      UPDATE public.cfdi_documents d
      SET poliza_id = v_poliza_id
      FROM clean_ids c
      WHERE d.id = c.id
        AND d.company_id = p_company_id
        AND (d.poliza_id IS NULL OR d.poliza_id = v_poliza_id)
      RETURNING d.id, upper(trim(d.uuid)) AS uuid
    )
    SELECT
      count(*)::integer,
      coalesce(array_agg(DISTINCT uuid) FILTER (WHERE uuid IS NOT NULL AND uuid <> ''), ARRAY[]::text[])
    INTO v_claimed_count, v_claimed_uuids
    FROM claimed;

    SELECT count(DISTINCT trim(x))::integer
    INTO v_expected_cfdi_count
    FROM unnest(p_cfdi_ids) AS x
    WHERE nullif(trim(x), '') IS NOT NULL;

    IF v_claimed_count <> v_expected_cfdi_count THEN
      RAISE EXCEPTION 'CFDI_ALREADY_LINKED: Uno o más CFDIs ya fueron contabilizados concurrentemente o no existen.';
    END IF;
  END IF;

  SELECT coalesce(array_agg(DISTINCT u), ARRAY[]::text[])
  INTO v_all_uuids
  FROM (
    SELECT upper(trim(x)) AS u
    FROM unnest(coalesce(p_cfdi_uuids, ARRAY[]::text[])) AS x
    WHERE nullif(trim(x), '') IS NOT NULL
    UNION
    SELECT upper(trim(x)) AS u
    FROM unnest(coalesce(v_claimed_uuids, ARRAY[]::text[])) AS x
    WHERE nullif(trim(x), '') IS NOT NULL
    UNION
    SELECT v_cfdi_uuid AS u WHERE v_cfdi_uuid IS NOT NULL
    UNION
    SELECT upper(trim(coalesce(m ->> 'cfdiUuid', m ->> 'cfdi_uuid', ''))) AS u
    FROM jsonb_array_elements(p_movements) AS m
    WHERE nullif(trim(coalesce(m ->> 'cfdiUuid', m ->> 'cfdi_uuid', '')), '') IS NOT NULL
  ) s;

  SELECT coalesce(array_agg(pc.cfdi_uuid), ARRAY[]::text[])
  INTO v_removed_uuids
  FROM public.poliza_cfdis pc
  WHERE pc.poliza_id = v_poliza_id
    AND NOT (upper(pc.cfdi_uuid) = ANY(v_all_uuids));

  DELETE FROM public.poliza_cfdis
  WHERE poliza_id = v_poliza_id
    AND NOT (upper(cfdi_uuid) = ANY(v_all_uuids));

  IF coalesce(array_length(v_all_uuids, 1), 0) > 0 THEN
    INSERT INTO public.poliza_cfdis (id, company_id, poliza_id, cfdi_uuid)
    SELECT
      'pc_' || substr(md5(v_poliza_id || ':' || u), 1, 20),
      p_company_id,
      v_poliza_id,
      u
    FROM unnest(v_all_uuids) AS u
    ON CONFLICT (poliza_id, cfdi_uuid) DO NOTHING;

    UPDATE public.cfdi_documents
    SET poliza_id = v_poliza_id
    WHERE company_id = p_company_id
      AND upper(uuid) = ANY(v_all_uuids)
      AND (poliza_id IS NULL OR poliza_id = v_poliza_id);
  END IF;

  IF coalesce(array_length(v_removed_uuids, 1), 0) > 0 THEN
    FOREACH v_u IN ARRAY v_removed_uuids LOOP
      SELECT pc.poliza_id INTO v_repl_poliza
      FROM public.poliza_cfdis pc
      WHERE pc.company_id = p_company_id
        AND upper(pc.cfdi_uuid) = upper(v_u)
      LIMIT 1;

      UPDATE public.cfdi_documents
      SET poliza_id = v_repl_poliza
      WHERE company_id = p_company_id
        AND upper(uuid) = upper(v_u)
        AND poliza_id = v_poliza_id;
    END LOOP;
  END IF;

  RETURN jsonb_build_object(
    'id', v_poliza_id,
    'companyId', p_company_id,
    'folio', v_folio,
    'movementCount', v_mov_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_poliza_atomic(TEXT, JSONB, JSONB, TEXT[], TEXT[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_poliza_atomic(TEXT, JSONB, JSONB, TEXT[], TEXT[]) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 5. [AL-13] public.delete_poliza_atomic: limpia bajas y entradas de depreciación
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.delete_poliza_atomic(
  p_company_id TEXT,
  p_poliza_id TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role TEXT := coalesce((SELECT auth.role()), '');
  v_pol RECORD;
  v_comp_line_ids TEXT[] := ARRAY[]::text[];
  v_comp_mov_ids TEXT[] := ARRAY[]::text[];
  v_new_line_ids TEXT[];
  v_new_mov_ids TEXT[];
  v_lock_rec RECORD;
  v_linked_uuids TEXT[] := ARRAY[]::text[];
  v_u TEXT;
  v_repl_poliza TEXT;
BEGIN
  IF p_company_id IS NULL OR trim(p_company_id) = '' THEN
    RAISE EXCEPTION 'INVALID_COMPANY_ID: El identificador de empresa es obligatorio.';
  END IF;
  IF p_poliza_id IS NULL OR trim(p_poliza_id) = '' THEN
    RAISE EXCEPTION 'INVALID_POLIZA_ID: El identificador de póliza es obligatorio.';
  END IF;

  IF v_role <> 'service_role' AND NOT public.has_company_role(p_company_id, 'AUXILIAR') THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Se requiere rol AUXILIAR o superior para eliminar pólizas.';
  END IF;

  SELECT p.id, p.company_id, p.ejercicio, p.periodo
  INTO v_pol
  FROM public.polizas p
  WHERE p.id = p_poliza_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'POLIZA_NOT_FOUND: Póliza no encontrada.';
  END IF;

  IF v_pol.company_id IS DISTINCT FROM p_company_id THEN
    RAISE EXCEPTION 'COMPANY_MISMATCH: La póliza % pertenece a otra empresa.', p_poliza_id;
  END IF;

  IF v_role <> 'service_role' AND public.is_period_locked(p_company_id, v_pol.ejercicio, v_pol.periodo) THEN
    RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT.', v_pol.periodo, v_pol.ejercicio;
  END IF;

  SELECT coalesce(array_agg(DISTINCT m_id), ARRAY[]::text[])
  INTO v_comp_mov_ids
  FROM (
    SELECT pm.id AS m_id
    FROM public.poliza_movements pm
    WHERE pm.poliza_id = p_poliza_id
    UNION
    SELECT bsm.movement_id AS m_id
    FROM public.bank_statement_matches bsm
    WHERE bsm.company_id = p_company_id
      AND bsm.poliza_id = p_poliza_id
      AND bsm.movement_id IS NOT NULL
  ) seed_m;

  SELECT coalesce(array_agg(DISTINCT l_id), ARRAY[]::text[])
  INTO v_comp_line_ids
  FROM (
    SELECT bsl.id AS l_id
    FROM public.bank_statement_lines bsl
    WHERE bsl.company_id = p_company_id
      AND coalesce(array_length(v_comp_mov_ids, 1), 0) > 0
      AND bsl.matched_movement_id = ANY(v_comp_mov_ids)
    UNION
    SELECT bsm.bank_line_id AS l_id
    FROM public.bank_statement_matches bsm
    WHERE bsm.company_id = p_company_id
      AND (
        bsm.poliza_id = p_poliza_id
        OR (coalesce(array_length(v_comp_mov_ids, 1), 0) > 0 AND bsm.movement_id = ANY(v_comp_mov_ids))
      )
  ) seed_l
  WHERE l_id IS NOT NULL;

  LOOP
    SELECT coalesce(array_agg(DISTINCT m_id), ARRAY[]::text[])
    INTO v_new_mov_ids
    FROM (
      SELECT bsl.matched_movement_id AS m_id
      FROM public.bank_statement_lines bsl
      WHERE bsl.company_id = p_company_id
        AND coalesce(array_length(v_comp_line_ids, 1), 0) > 0
        AND bsl.id = ANY(v_comp_line_ids)
        AND bsl.matched_movement_id IS NOT NULL
      UNION
      SELECT bsm.movement_id AS m_id
      FROM public.bank_statement_matches bsm
      WHERE bsm.company_id = p_company_id
        AND coalesce(array_length(v_comp_line_ids, 1), 0) > 0
        AND bsm.bank_line_id = ANY(v_comp_line_ids)
        AND bsm.movement_id IS NOT NULL
    ) sub_m
    WHERE NOT (m_id = ANY(v_comp_mov_ids));

    IF coalesce(array_length(v_new_mov_ids, 1), 0) > 0 THEN
      v_comp_mov_ids := v_comp_mov_ids || v_new_mov_ids;
    END IF;

    SELECT coalesce(array_agg(DISTINCT l_id), ARRAY[]::text[])
    INTO v_new_line_ids
    FROM (
      SELECT bsl.id AS l_id
      FROM public.bank_statement_lines bsl
      WHERE bsl.company_id = p_company_id
        AND coalesce(array_length(v_comp_mov_ids, 1), 0) > 0
        AND bsl.matched_movement_id = ANY(v_comp_mov_ids)
      UNION
      SELECT bsm.bank_line_id AS l_id
      FROM public.bank_statement_matches bsm
      WHERE bsm.company_id = p_company_id
        AND coalesce(array_length(v_comp_mov_ids, 1), 0) > 0
        AND bsm.movement_id = ANY(v_comp_mov_ids)
    ) sub_l
    WHERE l_id IS NOT NULL
      AND NOT (l_id = ANY(v_comp_line_ids));

    EXIT WHEN coalesce(array_length(v_new_mov_ids, 1), 0) = 0
          AND coalesce(array_length(v_new_line_ids, 1), 0) = 0;

    IF coalesce(array_length(v_new_line_ids, 1), 0) > 0 THEN
      v_comp_line_ids := v_comp_line_ids || v_new_line_ids;
    END IF;
  END LOOP;

  IF coalesce(array_length(v_comp_line_ids, 1), 0) > 0 THEN
    FOR v_lock_rec IN
      SELECT bsl.id, bsl.ejercicio, bsl.periodo
      FROM public.bank_statement_lines bsl
      WHERE bsl.company_id = p_company_id
        AND bsl.id = ANY(v_comp_line_ids)
      ORDER BY bsl.id
      FOR UPDATE
    LOOP
      IF v_role <> 'service_role' AND public.is_period_locked(p_company_id, v_lock_rec.ejercicio, v_lock_rec.periodo) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% de la línea bancaria % está cerrado ante el SAT.', v_lock_rec.periodo, v_lock_rec.ejercicio, v_lock_rec.id;
      END IF;
    END LOOP;
  END IF;

  IF coalesce(array_length(v_comp_mov_ids, 1), 0) > 0 OR coalesce(array_length(v_comp_line_ids, 1), 0) > 0 THEN
    FOR v_lock_rec IN
      SELECT p.id, p.ejercicio, p.periodo
      FROM public.polizas p
      WHERE p.company_id = p_company_id
        AND (
          (
            coalesce(array_length(v_comp_mov_ids, 1), 0) > 0
            AND p.id IN (
              SELECT pm.poliza_id FROM public.poliza_movements pm WHERE pm.id = ANY(v_comp_mov_ids)
            )
          )
          OR (
            coalesce(array_length(v_comp_line_ids, 1), 0) > 0
            AND p.id IN (
              SELECT bsm.poliza_id FROM public.bank_statement_matches bsm
              WHERE bsm.company_id = p_company_id AND bsm.bank_line_id = ANY(v_comp_line_ids)
            )
          )
        )
      ORDER BY p.id
      FOR UPDATE
    LOOP
      IF v_role <> 'service_role' AND public.is_period_locked(p_company_id, v_lock_rec.ejercicio, v_lock_rec.periodo) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% de la póliza conciliada % está cerrado ante el SAT.', v_lock_rec.periodo, v_lock_rec.ejercicio, v_lock_rec.id;
      END IF;
    END LOOP;
  END IF;

  DELETE FROM public.bank_statement_matches bsm
  WHERE bsm.company_id = p_company_id
    AND (
      bsm.poliza_id = p_poliza_id
      OR (coalesce(array_length(v_comp_line_ids, 1), 0) > 0 AND bsm.bank_line_id = ANY(v_comp_line_ids))
      OR (coalesce(array_length(v_comp_mov_ids, 1), 0) > 0 AND bsm.movement_id = ANY(v_comp_mov_ids))
    );

  IF coalesce(array_length(v_comp_line_ids, 1), 0) > 0 THEN
    UPDATE public.bank_statement_lines bsl
    SET matched_movement_id = NULL
    WHERE bsl.company_id = p_company_id
      AND bsl.id = ANY(v_comp_line_ids);
  END IF;

  IF coalesce(array_length(v_comp_mov_ids, 1), 0) > 0 THEN
    UPDATE public.bank_statement_lines bsl
    SET matched_movement_id = NULL
    WHERE bsl.company_id = p_company_id
      AND bsl.matched_movement_id = ANY(v_comp_mov_ids);
  END IF;

  SELECT coalesce(array_agg(DISTINCT upper(trim(d.uuid))) FILTER (WHERE nullif(trim(d.uuid), '') IS NOT NULL), ARRAY[]::text[])
  INTO v_linked_uuids
  FROM public.cfdi_documents d
  WHERE d.company_id = p_company_id
    AND d.poliza_id = p_poliza_id;

  DELETE FROM public.poliza_cfdis
  WHERE poliza_id = p_poliza_id;

  IF coalesce(array_length(v_linked_uuids, 1), 0) > 0 THEN
    FOREACH v_u IN ARRAY v_linked_uuids LOOP
      v_repl_poliza := NULL;
      SELECT pc.poliza_id INTO v_repl_poliza
      FROM public.poliza_cfdis pc
      WHERE pc.company_id = p_company_id
        AND upper(pc.cfdi_uuid) = v_u
        AND pc.poliza_id <> p_poliza_id
      LIMIT 1;

      IF v_repl_poliza IS NULL THEN
        SELECT p2.id INTO v_repl_poliza
        FROM public.polizas p2
        WHERE p2.company_id = p_company_id
          AND upper(p2.cfdi_uuid) = v_u
          AND p2.id <> p_poliza_id
        LIMIT 1;
      END IF;

      UPDATE public.cfdi_documents
      SET poliza_id = v_repl_poliza
      WHERE company_id = p_company_id
        AND poliza_id = p_poliza_id
        AND upper(uuid) = v_u;
    END LOOP;
  END IF;

  IF to_regclass('public.fixed_assets') IS NOT NULL THEN
    UPDATE public.fixed_assets
    SET baja_poliza_id = NULL,
        estatus = 'ACTIVO',
        fecha_baja = NULL,
        precio_venta = NULL
    WHERE company_id = p_company_id
      AND baja_poliza_id = p_poliza_id;
  END IF;

  IF to_regclass('public.fixed_asset_depreciation_entries') IS NOT NULL THEN
    WITH deleted_entries AS (
      DELETE FROM public.fixed_asset_depreciation_entries
      WHERE company_id = p_company_id
        AND poliza_id = p_poliza_id
      RETURNING asset_id
    ),
    counts AS (
      SELECT asset_id, count(*)::integer AS cnt
      FROM deleted_entries
      GROUP BY asset_id
    )
    UPDATE public.fixed_assets fa
    SET meses_depreciados_previos = greatest(0, coalesce(fa.meses_depreciados_previos, 0) - c.cnt),
        estatus = CASE
          WHEN fa.estatus = 'TOTALMENTE_DEPRECIADO' THEN 'ACTIVO'
          ELSE fa.estatus
        END
    FROM counts c
    WHERE fa.id = c.asset_id
      AND fa.company_id = p_company_id
      AND fa.estatus <> 'BAJA';
  END IF;

  IF to_regclass('public.inventory_periods') IS NOT NULL THEN
    UPDATE public.inventory_periods
    SET poliza_id = NULL
    WHERE company_id = p_company_id
      AND poliza_id = p_poliza_id;
  END IF;

  DELETE FROM public.polizas
  WHERE id = p_poliza_id
    AND company_id = p_company_id;

  RETURN jsonb_build_object(
    'deleted', true,
    'id', p_poliza_id,
    'companyId', p_company_id,
    'ejercicio', v_pol.ejercicio,
    'periodo', v_pol.periodo
  );
END;
$$;

REVOKE ALL ON FUNCTION public.delete_poliza_atomic(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_poliza_atomic(TEXT, TEXT) TO authenticated, service_role;
