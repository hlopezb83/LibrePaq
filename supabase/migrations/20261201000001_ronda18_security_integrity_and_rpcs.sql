-- ============================================================================
-- LIBREPAQ PRO — RONDA 18 / OLA 1: SEGURIDAD, INTEGRIDAD CONTABLE Y RPCs ATÓMICAS
-- 100% IDEMPOTENTE
--   1. [CR-07 & AL-16] enforce_period_lock() (fixed_assets lifecycle, polizas fecha,
--      bank_statement_lines matched_movement_id, trigger en tax_parameters)
--   2. [CR-08] restore_company_backup_atomic(jsonb) (bypass_quotas + CLIENTE_LECTURA)
--   3. [CR-09] Integridad contable y multi-tenant (CHECK nonneg_xor, triggers same-company,
--      reversed_poliza_id + system_job_key + índices parciales, trg_enforce_poliza_balanced)
--   4. [CR-09, CR-11, CR-12] RPCs atómicas: upsert_poliza_atomic,
--      unlink_reversed_cancelled_cfdis_atomic, apply_bank_nm_matches_atomic
--   5. [AL-16 & ME-06] 12 políticas rls_<table>_platform_support_select sin BILLING_OPS
--      + enmascaramiento de FIEL en get_despacho_monitor_summary()
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. [CR-07 & AL-16] enforce_period_lock() + trigger en tax_parameters
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.enforce_period_lock()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT := coalesce((SELECT auth.role()), '');
  v_bypass TEXT := coalesce(
    nullif(current_setting('app.bypass_period_lock', true), ''),
    nullif(current_setting('librepaq.bypass_period_lock', true), ''),
    ''
  );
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
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% está cerrado ante el SAT y no permite cambios en pólizas vinculadas.', v_periodo, v_ejercicio;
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
       AND OLD.poliza_id IS DISTINCT FROM NEW.poliza_id
       AND (to_jsonb(OLD) - 'poliza_id') IS NOT DISTINCT FROM (to_jsonb(NEW) - 'poliza_id') THEN
      IF OLD.poliza_id IS NOT NULL THEN
        SELECT p.company_id, p.ejercicio, p.periodo
        INTO v_company_id, v_ejercicio, v_periodo
        FROM public.polizas p
        WHERE p.id = OLD.poliza_id
        LIMIT 1;
        IF v_company_id IS NOT NULL AND public.is_period_locked(v_company_id, v_ejercicio, v_periodo) THEN
          RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% de la póliza origen está cerrado ante el SAT y no permite desvincular CFDIs.', v_periodo, v_ejercicio;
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
            AND pl.periodo BETWEEN 1 AND 12
            AND pl.is_locked IS TRUE
        ) THEN
          RAISE EXCEPTION 'PERIOD_LOCKED: Existen periodos cerrados (1..12) en el ejercicio % y no permite cambios en parámetros fiscales.', OLD.ejercicio;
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
            AND pl.periodo BETWEEN 1 AND 12
            AND pl.is_locked IS TRUE
        ) THEN
          RAISE EXCEPTION 'PERIOD_LOCKED: Existen periodos cerrados (1..12) en el ejercicio % y no permite cambios en parámetros fiscales.', NEW.ejercicio;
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
      v_ref_date := nullif(left(trim(coalesce(NEW.fecha_adquisicion::text, '')), 10), '')::date;
      IF v_ref_date IS NOT NULL AND public.is_period_locked(
        NEW.company_id, EXTRACT(YEAR FROM v_ref_date)::integer, EXTRACT(MONTH FROM v_ref_date)::integer
      ) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo de adquisición del activo fijo está cerrado ante el SAT y no permite cambios.';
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

DO $$
BEGIN
  IF to_regclass('public.tax_parameters') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_enforce_period_lock_tax_parameters ON public.tax_parameters;
    CREATE TRIGGER trg_enforce_period_lock_tax_parameters
      BEFORE INSERT OR UPDATE OR DELETE ON public.tax_parameters
      FOR EACH ROW EXECUTE FUNCTION public.enforce_period_lock();
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 2. [CR-08] restore_company_backup_atomic(jsonb)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.restore_company_backup_atomic(p_payload JSONB)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid TEXT := (SELECT auth.uid())::text;
  v_email TEXT := lower(coalesce((SELECT auth.jwt()) ->> 'email', ''));
  v_role TEXT := coalesce((SELECT auth.role()), '');
  v_comp JSONB := coalesce(p_payload -> 'company', '{}'::jsonb);
  v_company_id TEXT := trim(coalesce(v_comp ->> 'id', ''));
  v_rfc TEXT := upper(trim(coalesce(v_comp ->> 'rfc', '')));
  v_exists BOOLEAN := FALSE;
  v_owner_id TEXT;
  v_org_id TEXT;
  v_req_org_id TEXT := nullif(trim(coalesce(v_comp ->> 'organizationId', '')), '');
  v_branding JSONB;
  v_chk RECORD;
  v_conflict BOOLEAN := FALSE;
  v_ped_has_company BOOLEAN := FALSE;
  v_ped_rows JSONB;
BEGIN
  IF v_role <> 'service_role' AND v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Debes iniciar sesión para restaurar una empresa.';
  END IF;

  IF v_role <> 'service_role' AND public.is_user_suspended() THEN
    RAISE EXCEPTION 'USER_SUSPENDED';
  END IF;

  IF v_role <> 'service_role' AND public.get_platform_role() = 'SUPPORT_READONLY' THEN
    RAISE EXCEPTION 'FORBIDDEN_READONLY: El rol de soporte de solo lectura no puede restaurar respaldos.';
  END IF;

  IF v_company_id = '' OR v_rfc = '' THEN
    RAISE EXCEPTION 'INVALID_BACKUP_BUNDLE: El respaldo carece de id o rfc de empresa.';
  END IF;

  SELECT EXISTS (SELECT 1 FROM public.companies WHERE id = v_company_id) INTO v_exists;

  IF v_exists THEN
    IF NOT (
      v_role = 'service_role'
      OR public.is_platform_superadmin()
      OR public.has_company_role(v_company_id, 'SOCIO')
    ) THEN
      RAISE EXCEPTION 'UNAUTHORIZED: Solo el propietario o Socio puede restaurar esta empresa.';
    END IF;
    SELECT user_id, organization_id INTO v_owner_id, v_org_id
    FROM public.companies
    WHERE id = v_company_id;

    IF v_org_id IS NULL AND v_req_org_id IS NOT NULL THEN
      IF v_role = 'service_role' OR public.is_platform_superadmin()
         OR v_req_org_id = ('ws_' || left(v_uid, 8))
         OR public.is_workspace_socio(v_req_org_id)
         OR EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = v_req_org_id AND o.owner_user_id = v_uid) THEN
        v_org_id := v_req_org_id;
      END IF;
    END IF;
    IF v_org_id IS NULL AND v_owner_id IS NOT NULL AND v_owner_id <> 'demo' THEN
      v_org_id := 'ws_' || left(v_owner_id, 8);
    END IF;
  ELSE
    IF v_role <> 'service_role' AND NOT public.is_platform_superadmin() THEN
      IF EXISTS (
        SELECT 1
        FROM public.workspace_members wm
        WHERE wm.status = 'ACTIVO'
          AND (
            wm.user_id = v_uid
            OR (wm.user_id IS NULL AND v_email <> '' AND lower(wm.email) = v_email)
          )
      ) AND NOT EXISTS (
        SELECT 1
        FROM public.workspace_members wm
        WHERE wm.status = 'ACTIVO'
          AND wm.role <> 'CLIENTE_LECTURA'
          AND (
            wm.user_id = v_uid
            OR (wm.user_id IS NULL AND v_email <> '' AND lower(wm.email) = v_email)
          )
      ) THEN
        RAISE EXCEPTION 'UNAUTHORIZED: Los usuarios con membresía exclusiva CLIENTE_LECTURA no pueden crear o restaurar empresas.';
      END IF;
    END IF;

    v_owner_id := coalesce(nullif(trim(v_comp ->> 'userId'), ''), v_uid);
    IF v_role <> 'service_role' AND NOT public.is_platform_superadmin() AND v_owner_id <> v_uid THEN
      v_owner_id := v_uid;
    END IF;

    v_org_id := coalesce(v_req_org_id, CASE WHEN v_uid IS NOT NULL THEN 'ws_' || left(v_uid, 8) ELSE NULL END);
    IF v_role <> 'service_role' AND NOT public.is_platform_superadmin() AND v_org_id IS NOT NULL THEN
      IF NOT (
        v_org_id = v_uid
        OR v_org_id = ('ws_' || left(v_uid, 8))
        OR public.is_workspace_socio(v_org_id)
        OR EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = v_org_id AND o.owner_user_id = v_uid)
      ) THEN
        v_org_id := 'ws_' || left(v_uid, 8);
      END IF;
    END IF;
  END IF;

  FOR v_chk IN
    SELECT x.tbl, x.jkey, x.idk
    FROM (VALUES
      ('accounts', 'accounts', 'id'),
      ('polizas', 'polizas', 'id'),
      ('cfdi_documents', 'cfdis', 'id'),
      ('third_parties', 'thirdParties', 'id'),
      ('fixed_assets', 'fixedAssets', 'id'),
      ('accounting_rules', 'accountingRules', 'id'),
      ('annual_tax_snapshots', 'annualTaxSnapshots', 'id'),
      ('inventory_periods', 'inventoryPeriods', 'id'),
      ('poliza_templates', 'polizaTemplates', 'id'),
      ('business_segments', 'businessSegments', 'id'),
      ('fiscal_loss_carryforwards', 'fiscalLossCarryforwards', 'id'),
      ('bank_statement_lines', 'bankStatementLines', 'id'),
      ('bank_statement_matches', 'bankStatementMatches', 'id'),
      ('bank_reconciliation_closures', 'bankReconciliationClosures', 'id'),
      ('poliza_cfdis', 'polizaCfdis', 'id')
    ) AS x(tbl, jkey, idk)
  LOOP
    IF to_regclass('public.' || v_chk.tbl) IS NOT NULL
       AND jsonb_typeof(p_payload -> v_chk.jkey) = 'array' THEN
      EXECUTE format(
        'SELECT EXISTS (SELECT 1 FROM public.%I t WHERE t.company_id IS DISTINCT FROM $1 AND t.id IN (SELECT nullif(trim(e ->> %L), '''') FROM jsonb_array_elements($2) AS e))',
        v_chk.tbl,
        v_chk.idk
      ) INTO v_conflict USING v_company_id, p_payload -> v_chk.jkey;
      IF v_conflict THEN
        RAISE EXCEPTION 'BACKUP_ID_CONFLICT: El respaldo contiene identificadores (%) que pertenecen a otra empresa. Restauración abortada.', v_chk.tbl;
      END IF;
    END IF;
  END LOOP;

  IF jsonb_typeof(p_payload -> 'polizas') = 'array' THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.poliza_movements m
      JOIN public.polizas p ON p.id = m.poliza_id
      WHERE p.company_id IS DISTINCT FROM v_company_id
        AND m.id IN (
          SELECT nullif(trim(mv ->> 'id'), '')
          FROM jsonb_array_elements(p_payload -> 'polizas') AS pl,
               jsonb_array_elements(coalesce(pl -> 'movements', '[]'::jsonb)) AS mv
        )
    ) INTO v_conflict;
    IF v_conflict THEN
      RAISE EXCEPTION 'BACKUP_ID_CONFLICT: El respaldo contiene movimientos (poliza_movements) que pertenecen a otra empresa. Restauración abortada.';
    END IF;
  END IF;

  PERFORM set_config('librepaq.bypass_period_lock', 'true', true);
  PERFORM set_config('app.bypass_period_lock', 'true', true);
  IF v_exists OR v_role = 'service_role' OR public.is_platform_superadmin() THEN
    PERFORM set_config('librepaq.bypass_quotas', 'true', true);
  END IF;

  INSERT INTO public.companies (
    id, name, rfc, regimen_fiscal, codigo_postal, mask_format,
    current_year, current_period, created_at, user_id, organization_id
  )
  VALUES (
    v_company_id,
    coalesce(nullif(v_comp ->> 'name', ''), 'Empresa Restaurada'),
    v_rfc,
    coalesce(nullif(v_comp ->> 'regimenFiscal', ''), '601 - General de Ley Personas Morales'),
    coalesce(nullif(v_comp ->> 'codigoPostal', ''), '06600'),
    coalesce(nullif(v_comp ->> 'maskFormat', ''), 'XXX-XX-XXX'),
    coalesce((v_comp ->> 'currentYear')::integer, 2026),
    coalesce((v_comp ->> 'currentPeriod')::integer, 1),
    coalesce(nullif(v_comp ->> 'createdAt', '')::timestamptz, now()),
    v_owner_id,
    v_org_id
  )
  ON CONFLICT (id) DO UPDATE SET
    name = EXCLUDED.name,
    rfc = EXCLUDED.rfc,
    regimen_fiscal = EXCLUDED.regimen_fiscal,
    codigo_postal = EXCLUDED.codigo_postal,
    mask_format = EXCLUDED.mask_format,
    current_year = EXCLUDED.current_year,
    current_period = EXCLUDED.current_period;

  DELETE FROM public.bank_reconciliation_closures WHERE company_id = v_company_id;
  DELETE FROM public.despacho_deliverable_branding WHERE company_id = v_company_id;
  DELETE FROM public.bank_statement_matches WHERE company_id = v_company_id;
  DELETE FROM public.poliza_cfdis WHERE company_id = v_company_id;
  IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'poliza_pedimentos') THEN
    DELETE FROM public.poliza_pedimentos WHERE poliza_id IN (SELECT id FROM public.polizas WHERE company_id = v_company_id);
  END IF;
  DELETE FROM public.poliza_movements WHERE poliza_id IN (SELECT id FROM public.polizas WHERE company_id = v_company_id);
  DELETE FROM public.polizas WHERE company_id = v_company_id;
  DELETE FROM public.bank_statement_lines WHERE company_id = v_company_id;
  DELETE FROM public.cfdi_documents WHERE company_id = v_company_id;
  DELETE FROM public.fixed_assets WHERE company_id = v_company_id;
  DELETE FROM public.third_parties WHERE company_id = v_company_id;
  DELETE FROM public.period_locks WHERE company_id = v_company_id;
  DELETE FROM public.tax_parameters WHERE company_id = v_company_id;
  DELETE FROM public.accounting_rules WHERE company_id = v_company_id;
  DELETE FROM public.annual_tax_snapshots WHERE company_id = v_company_id;
  DELETE FROM public.inventory_periods WHERE company_id = v_company_id;
  DELETE FROM public.payroll_period_settings WHERE company_id = v_company_id;
  DELETE FROM public.poliza_templates WHERE company_id = v_company_id;
  DELETE FROM public.business_segments WHERE company_id = v_company_id;
  DELETE FROM public.custom_inpc_entries WHERE company_id = v_company_id;
  DELETE FROM public.fiscal_loss_carryforwards WHERE company_id = v_company_id;
  DELETE FROM public.accounts WHERE company_id = v_company_id;

  IF jsonb_typeof(p_payload -> 'accounts') = 'array' AND jsonb_array_length(p_payload -> 'accounts') > 0 THEN
    INSERT INTO public.accounts (
      id, company_id, code, name, parent_code, type, nature, level,
      is_affectable, sat_group_code, currency, initial_balance
    )
    SELECT
      coalesce(nullif(a ->> 'id', ''), 'acc_' || substr(md5(v_company_id || ':' || (a ->> 'code')), 1, 16)),
      v_company_id,
      a ->> 'code',
      coalesce(a ->> 'name', ''),
      nullif(a ->> 'parentCode', ''),
      coalesce(a ->> 'type', 'ACTIVO'),
      coalesce(a ->> 'nature', 'DEUDORA'),
      coalesce((a ->> 'level')::integer, 3),
      coalesce((a ->> 'isAffectable')::boolean, TRUE),
      coalesce(nullif(a ->> 'satGroupCode', ''), '100'),
      coalesce(nullif(a ->> 'currency', ''), 'MXN'),
      coalesce((a ->> 'initialBalance')::numeric, 0)
    FROM jsonb_array_elements(p_payload -> 'accounts') AS a
    ON CONFLICT (company_id, code) DO UPDATE SET
      name = EXCLUDED.name,
      parent_code = EXCLUDED.parent_code,
      type = EXCLUDED.type,
      nature = EXCLUDED.nature,
      level = EXCLUDED.level,
      is_affectable = EXCLUDED.is_affectable,
      sat_group_code = EXCLUDED.sat_group_code,
      currency = EXCLUDED.currency,
      initial_balance = EXCLUDED.initial_balance;
  END IF;

  IF jsonb_typeof(p_payload -> 'businessSegments') = 'array' AND jsonb_array_length(p_payload -> 'businessSegments') > 0 THEN
    INSERT INTO public.business_segments (
      id, company_id, code, name, parent_id, is_active, created_at, updated_at
    )
    SELECT
      bs ->> 'id',
      v_company_id,
      bs ->> 'code',
      coalesce(bs ->> 'name', ''),
      nullif(bs ->> 'parentId', ''),
      coalesce((bs ->> 'isActive')::boolean, TRUE),
      coalesce(nullif(bs ->> 'createdAt', '')::timestamptz, now()),
      coalesce(nullif(bs ->> 'updatedAt', '')::timestamptz, now())
    FROM jsonb_array_elements(p_payload -> 'businessSegments') AS bs
    ON CONFLICT (company_id, code) DO UPDATE SET
      name = EXCLUDED.name,
      parent_id = EXCLUDED.parent_id,
      is_active = EXCLUDED.is_active,
      updated_at = EXCLUDED.updated_at;
  END IF;

  IF jsonb_typeof(p_payload -> 'taxParameters') = 'array' AND jsonb_array_length(p_payload -> 'taxParameters') > 0 THEN
    INSERT INTO public.tax_parameters (
      company_id, ejercicio, periodo, coeficiente_utilidad,
      perdidas_fiscales_pendientes, pagos_provisionales_anteriores,
      saldo_favor_iva_anterior, tipo_cambio_dof_cierre, ptu_pagada_ejercicio
    )
    SELECT
      v_company_id,
      coalesce((tp ->> 'ejercicio')::integer, coalesce((v_comp ->> 'currentYear')::integer, 2026)),
      coalesce((tp ->> 'periodo')::integer, 0),
      coalesce((tp ->> 'coeficienteUtilidad')::numeric, 0),
      coalesce((tp ->> 'perdidasFiscalesPendientes')::numeric, 0),
      coalesce((tp ->> 'pagosProvisionalesAnteriores')::numeric, 0),
      coalesce((tp ->> 'saldoFavorIvaAnterior')::numeric, 0),
      coalesce((tp ->> 'tipoCambioDofCierre')::numeric, 0),
      coalesce((tp ->> 'ptuPagadaEjercicio')::numeric, 0)
    FROM jsonb_array_elements(p_payload -> 'taxParameters') AS tp
    ON CONFLICT (company_id, ejercicio, periodo) DO UPDATE SET
      coeficiente_utilidad = EXCLUDED.coeficiente_utilidad,
      perdidas_fiscales_pendientes = EXCLUDED.perdidas_fiscales_pendientes,
      pagos_provisionales_anteriores = EXCLUDED.pagos_provisionales_anteriores,
      saldo_favor_iva_anterior = EXCLUDED.saldo_favor_iva_anterior,
      tipo_cambio_dof_cierre = EXCLUDED.tipo_cambio_dof_cierre,
      ptu_pagada_ejercicio = EXCLUDED.ptu_pagada_ejercicio;
  END IF;

  IF jsonb_typeof(p_payload -> 'polizas') = 'array' AND jsonb_array_length(p_payload -> 'polizas') > 0 THEN
    INSERT INTO public.polizas (
      id, company_id, tipo, folio, fecha, ejercicio, periodo,
      concepto, cfdi_uuid, origin, created_at
    )
    SELECT
      p ->> 'id',
      v_company_id,
      p ->> 'tipo',
      (p ->> 'folio')::integer,
      (p ->> 'fecha')::timestamptz,
      (p ->> 'ejercicio')::integer,
      (p ->> 'periodo')::integer,
      coalesce(p ->> 'concepto', ''),
      nullif(p ->> 'cfdiUuid', ''),
      coalesce(nullif(p ->> 'origin', ''), 'MANUAL'),
      coalesce(nullif(p ->> 'createdAt', '')::timestamptz, now())
    FROM jsonb_array_elements(p_payload -> 'polizas') AS p;

    INSERT INTO public.poliza_movements (
      id, poliza_id, account_id, account_code, account_name,
      referencia, concepto, cargo, abono, cfdi_uuid,
      payment_method_sat, bank_code_ori, account_ori, bank_code_dest,
      account_dest, beneficiary_name, beneficiary_rfc, cheque_num, business_segment_id
    )
    SELECT
      m ->> 'id',
      p ->> 'id',
      m ->> 'accountId',
      coalesce(m ->> 'accountCode', ''),
      coalesce(m ->> 'accountName', ''),
      coalesce(m ->> 'referencia', ''),
      coalesce(m ->> 'concepto', ''),
      coalesce((m ->> 'cargo')::numeric, 0),
      coalesce((m ->> 'abono')::numeric, 0),
      nullif(m ->> 'cfdiUuid', ''),
      nullif(m ->> 'paymentMethodSat', ''),
      nullif(m ->> 'bankCodeOri', ''),
      nullif(m ->> 'accountOri', ''),
      nullif(m ->> 'bankCodeDest', ''),
      nullif(m ->> 'accountDest', ''),
      nullif(m ->> 'beneficiaryName', ''),
      nullif(m ->> 'beneficiaryRfc', ''),
      nullif(m ->> 'chequeNum', ''),
      nullif(m ->> 'businessSegmentId', '')
    FROM jsonb_array_elements(p_payload -> 'polizas') AS p,
         jsonb_array_elements(coalesce(p -> 'movements', '[]'::jsonb)) AS m;

    INSERT INTO public.poliza_cfdis (id, company_id, poliza_id, cfdi_uuid)
    SELECT
      'pc_' || substr(md5((p ->> 'id') || ':' || upper(trim(u.val))), 1, 20),
      v_company_id,
      p ->> 'id',
      upper(trim(u.val))
    FROM jsonb_array_elements(p_payload -> 'polizas') AS p
    CROSS JOIN LATERAL (
      SELECT nullif(p ->> 'cfdiUuid', '') AS val
      UNION
      SELECT nullif(m ->> 'cfdiUuid', '') AS val
      FROM jsonb_array_elements(coalesce(p -> 'movements', '[]'::jsonb)) AS m
      UNION
      SELECT jsonb_array_elements_text(coalesce(p -> 'cfdiUuids', '[]'::jsonb)) AS val
    ) AS u
    WHERE u.val IS NOT NULL AND trim(u.val) <> ''
    ON CONFLICT (poliza_id, cfdi_uuid) DO NOTHING;
  END IF;

  IF to_regclass('public.poliza_pedimentos') IS NOT NULL
     AND jsonb_typeof(p_payload -> 'polizaPedimentos') = 'array'
     AND jsonb_array_length(p_payload -> 'polizaPedimentos') > 0 THEN
    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'poliza_pedimentos' AND column_name = 'company_id'
    ) INTO v_ped_has_company;

    SELECT coalesce(jsonb_agg(
      CASE WHEN v_ped_has_company THEN e || jsonb_build_object('company_id', v_company_id) ELSE e END
    ), '[]'::jsonb)
    INTO v_ped_rows
    FROM jsonb_array_elements(p_payload -> 'polizaPedimentos') AS e
    WHERE jsonb_typeof(e) = 'object'
      AND (e ->> 'poliza_id') IN (SELECT id FROM public.polizas WHERE company_id = v_company_id);

    IF jsonb_array_length(v_ped_rows) > 0 THEN
      EXECUTE 'INSERT INTO public.poliza_pedimentos SELECT r.* FROM jsonb_populate_recordset(NULL::public.poliza_pedimentos, $1) AS r ON CONFLICT DO NOTHING'
      USING v_ped_rows;
    END IF;
  END IF;

  IF jsonb_typeof(p_payload -> 'polizaCfdis') = 'array' AND jsonb_array_length(p_payload -> 'polizaCfdis') > 0 THEN
    INSERT INTO public.poliza_cfdis (id, company_id, poliza_id, cfdi_uuid, created_at)
    SELECT
      coalesce(nullif(pc ->> 'id', ''), 'pc_' || substr(md5((pc ->> 'polizaId') || ':' || upper(trim(pc ->> 'cfdiUuid'))), 1, 20)),
      v_company_id,
      pc ->> 'polizaId',
      upper(trim(pc ->> 'cfdiUuid')),
      coalesce(nullif(pc ->> 'createdAt', '')::timestamptz, now())
    FROM jsonb_array_elements(p_payload -> 'polizaCfdis') AS pc
    WHERE nullif(trim(pc ->> 'polizaId'), '') IS NOT NULL
      AND nullif(trim(pc ->> 'cfdiUuid'), '') IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.polizas p
        WHERE p.id = (pc ->> 'polizaId') AND p.company_id = v_company_id
      )
    ON CONFLICT (poliza_id, cfdi_uuid) DO NOTHING;
  END IF;

  IF jsonb_typeof(p_payload -> 'cfdis') = 'array' AND jsonb_array_length(p_payload -> 'cfdis') > 0 THEN
    INSERT INTO public.cfdi_documents (
      id, company_id, uuid, fecha, fecha_pago, tipo_comprobante, direction, serie, folio,
      emisor_rfc, emisor_nombre, receptor_rfc, receptor_nombre, concepto_principal,
      clave_prod_serv, moneda, tipo_cambio, subtotal, descuento, iva_trasladado,
      isr_retenido, iva_retenido, total, metodo_pago, forma_pago, uso_cfdi,
      uuid_relacionado, status_sat, validacion_efos, es_cancelable, estatus_cancelacion,
      poliza_id, deductible_pct, is_foreign_no_cfdi, tax_breakdown, related_docs, xml_raw, created_at
    )
    SELECT
      c ->> 'id',
      v_company_id,
      c ->> 'uuid',
      (c ->> 'fecha')::timestamptz,
      nullif(c ->> 'fechaPago', ''),
      c ->> 'tipoComprobante',
      c ->> 'direction',
      coalesce(c ->> 'serie', ''),
      coalesce(c ->> 'folio', ''),
      c ->> 'emisorRfc',
      c ->> 'emisorNombre',
      c ->> 'receptorRfc',
      c ->> 'receptorNombre',
      coalesce(c ->> 'conceptoPrincipal', ''),
      coalesce(nullif(c ->> 'claveProdServ', ''), '01010101'),
      coalesce(nullif(c ->> 'moneda', ''), 'MXN'),
      coalesce((c ->> 'tipoCambio')::numeric, 1),
      coalesce((c ->> 'subtotal')::numeric, 0),
      coalesce((c ->> 'descuento')::numeric, 0),
      coalesce((c ->> 'ivaTrasladado')::numeric, 0),
      coalesce((c ->> 'isrRetenido')::numeric, 0),
      coalesce((c ->> 'ivaRetenido')::numeric, 0),
      coalesce((c ->> 'total')::numeric, 0),
      coalesce(nullif(c ->> 'metodoPago', ''), 'PUE'),
      coalesce(nullif(c ->> 'formaPago', ''), '03'),
      coalesce(nullif(c ->> 'usoCfdi', ''), 'G03'),
      nullif(c ->> 'uuidRelacionado', ''),
      coalesce(nullif(c ->> 'statusSat', ''), 'VIGENTE'),
      nullif(c ->> 'validacionEfos', ''),
      nullif(c ->> 'esCancelable', ''),
      nullif(c ->> 'estatusCancelacion', ''),
      nullif(c ->> 'polizaId', ''),
      round(coalesce((c ->> 'deductiblePct')::numeric, 100))::integer,
      coalesce((c ->> 'isForeignNoCfdi')::boolean, FALSE),
      c -> 'taxBreakdown',
      c -> 'relatedDocs',
      coalesce(c ->> 'xmlRaw', ''),
      coalesce(nullif(trim(coalesce(c ->> 'createdAt', '')), '')::timestamptz, (c ->> 'fecha')::timestamptz, now())
    FROM jsonb_array_elements(p_payload -> 'cfdis') AS c
    ON CONFLICT (company_id, uuid) DO NOTHING;
  END IF;

  IF jsonb_typeof(p_payload -> 'thirdParties') = 'array' AND jsonb_array_length(p_payload -> 'thirdParties') > 0 THEN
    INSERT INTO public.third_parties (
      id, company_id, rfc, nombre, rol, cuenta_operacion_code, cuenta_contrapartida_code,
      tipo_tercero_diot, tipo_operacion_diot, tasa_iva_default, deductible_pct, estatus_69b,
      id_fiscal, pais, jurisdiccion_fiscal, region_fronteriza, updated_at
    )
    SELECT
      tp ->> 'id',
      v_company_id,
      tp ->> 'rfc',
      tp ->> 'nombre',
      coalesce(nullif(tp ->> 'rol', ''), 'PROVEEDOR'),
      coalesce(tp ->> 'cuentaOperacionCode', '601-01-001'),
      coalesce(tp ->> 'cuentaContrapartidaCode', '201-01-001'),
      coalesce(nullif(tp ->> 'tipoTerceroDiot', ''), '04'),
      CASE
        WHEN nullif(tp ->> 'tipoOperacionDiot', '') IN ('02', '03', '06', '07', '08', '85', '87')
          THEN tp ->> 'tipoOperacionDiot'
        ELSE '85'
      END,
      coalesce((tp ->> 'tasaIvaDefault')::integer, 16),
      round(coalesce((tp ->> 'deductiblePct')::numeric, 100))::integer,
      coalesce(nullif(tp ->> 'estatus69B', ''), nullif(tp ->> 'estatus69b', ''), 'LIMPIO'),
      nullif(tp ->> 'idFiscal', ''),
      nullif(tp ->> 'pais', ''),
      nullif(tp ->> 'jurisdiccionFiscal', ''),
      CASE
        WHEN upper(coalesce(tp ->> 'regionFronteriza', '')) = 'SUR' THEN 'SUR'
        ELSE 'NORTE'
      END,
      coalesce(nullif(tp ->> 'updatedAt', '')::timestamptz, now())
    FROM jsonb_array_elements(p_payload -> 'thirdParties') AS tp;
  END IF;

  IF jsonb_typeof(p_payload -> 'fixedAssets') = 'array' AND jsonb_array_length(p_payload -> 'fixedAssets') > 0 THEN
    INSERT INTO public.fixed_assets (
      id, company_id, codigo, nombre, categoria, fecha_adquisicion, cfdi_uuid,
      monto_original_inversion, tasa_anual_pct, meses_depreciados_previos,
      inpc_adquisicion, inpc_medio_periodo, cuenta_activo_code,
      cuenta_dep_acum_code, cuenta_gasto_dep_code, estatus,
      fecha_baja, precio_venta, baja_poliza_id, vehicle_cap_type, created_at
    )
    SELECT
      fa ->> 'id',
      v_company_id,
      fa ->> 'codigo',
      fa ->> 'nombre',
      fa ->> 'categoria',
      (fa ->> 'fechaAdquisicion')::date,
      nullif(fa ->> 'cfdiUuid', ''),
      (fa ->> 'montoOriginalInversion')::numeric,
      (fa ->> 'tasaAnualPct')::numeric,
      coalesce((fa ->> 'mesesDepreciadosPrevios')::integer, 0),
      coalesce((fa ->> 'inpcAdquisicion')::numeric, 132.54),
      coalesce((fa ->> 'inpcMedioPeriodo')::numeric, 136.82),
      coalesce(nullif(fa ->> 'cuentaActivoCode', ''), '156-01-001'),
      coalesce(nullif(fa ->> 'cuentaDepAcumCode', ''), '171-01-001'),
      coalesce(nullif(fa ->> 'cuentaGastoDepCode', ''), '601-01-006'),
      coalesce(nullif(fa ->> 'estatus', ''), 'ACTIVO'),
      nullif(trim(coalesce(fa ->> 'fechaBaja', '')), '')::date,
      nullif(trim(coalesce(fa ->> 'precioVenta', '')), '')::numeric,
      nullif(fa ->> 'bajaPolizaId', ''),
      nullif(fa ->> 'vehicleCapType', ''),
      coalesce(nullif(fa ->> 'createdAt', '')::timestamptz, now())
    FROM jsonb_array_elements(p_payload -> 'fixedAssets') AS fa;
  END IF;

  IF jsonb_typeof(p_payload -> 'accountingRules') = 'array' AND jsonb_array_length(p_payload -> 'accountingRules') > 0 THEN
    INSERT INTO public.accounting_rules (
      id, company_id, name, match_rfc, match_clave_prod_serv, match_uso_cfdi,
      direction, operation_account_code, counter_account_code, deductible_pct,
      priority, auto_learned, created_at, updated_at
    )
    SELECT
      r ->> 'id',
      v_company_id,
      coalesce(r ->> 'name', ''),
      nullif(r ->> 'matchRfc', ''),
      nullif(r ->> 'matchClaveProdServ', ''),
      nullif(r ->> 'matchUsoCfdi', ''),
      coalesce(nullif(r ->> 'direction', ''), 'RECIBIDO'),
      r ->> 'operationAccountCode',
      nullif(r ->> 'counterAccountCode', ''),
      coalesce((r ->> 'deductiblePct')::numeric, 100),
      coalesce((r ->> 'priority')::integer, 10),
      coalesce((r ->> 'autoLearned')::boolean, FALSE),
      coalesce(nullif(r ->> 'createdAt', '')::timestamptz, now()),
      coalesce(nullif(r ->> 'updatedAt', '')::timestamptz, now())
    FROM jsonb_array_elements(p_payload -> 'accountingRules') AS r;
  END IF;

  IF jsonb_typeof(p_payload -> 'annualTaxSnapshots') = 'array' AND jsonb_array_length(p_payload -> 'annualTaxSnapshots') > 0 THEN
    INSERT INTO public.annual_tax_snapshots (
      id, company_id, ejercicio, inpc_cierre_anterior, inpc_cierre_actual,
      cuca_inicial, aportaciones_capital, reducciones_capital, cufin_inicial,
      dividendos_pagados, ptu_pagada_anterior, no_deducibles_manual,
      deducciones_personales, updated_at
    )
    SELECT
      'ats_' || v_company_id || '_' || (s ->> 'ejercicio'),
      v_company_id,
      (s ->> 'ejercicio')::integer,
      coalesce((s ->> 'inpcCierreAnterior')::numeric, 139.38),
      coalesce((s ->> 'inpcCierreActual')::numeric, 145.4),
      coalesce((s ->> 'cucaInicial')::numeric, 0),
      coalesce((s ->> 'aportacionesCapital')::numeric, 0),
      coalesce((s ->> 'reduccionesCapital')::numeric, 0),
      coalesce((s ->> 'cufinInicial')::numeric, 0),
      coalesce((s ->> 'dividendosPagados')::numeric, 0),
      coalesce((s ->> 'ptuPagadaAnterior')::numeric, 0),
      coalesce((s ->> 'noDeduciblesManual')::numeric, 0),
      coalesce((s ->> 'deduccionesPersonales')::numeric, 0),
      now()
    FROM jsonb_array_elements(p_payload -> 'annualTaxSnapshots') AS s;
  END IF;

  IF jsonb_typeof(p_payload -> 'inventoryPeriods') = 'array' AND jsonb_array_length(p_payload -> 'inventoryPeriods') > 0 THEN
    INSERT INTO public.inventory_periods (
      id, company_id, ejercicio, periodo, initial_inventory,
      purchases_override, final_inventory, method, poliza_id, updated_at
    )
    SELECT
      coalesce(nullif(ip ->> 'id', ''), 'inv_' || v_company_id || '_' || (ip ->> 'ejercicio') || '_' || (ip ->> 'periodo')),
      v_company_id,
      (ip ->> 'ejercicio')::integer,
      (ip ->> 'periodo')::integer,
      coalesce((ip ->> 'initialInventory')::numeric, 0),
      nullif(trim(coalesce(ip ->> 'purchasesOverride', '')), '')::numeric,
      coalesce((ip ->> 'finalInventory')::numeric, 0),
      coalesce(nullif(ip ->> 'method', ''), 'ANALITICO'),
      nullif(ip ->> 'polizaId', ''),
      now()
    FROM jsonb_array_elements(p_payload -> 'inventoryPeriods') AS ip;
  END IF;

  IF jsonb_typeof(p_payload -> 'payrollPeriodSettings') = 'array' AND jsonb_array_length(p_payload -> 'payrollPeriodSettings') > 0 THEN
    INSERT INTO public.payroll_period_settings (
      company_id, ejercicio, periodo, state_code, isn_rate,
      imss_patronal, rcv, infonavit, updated_at
    )
    SELECT
      v_company_id,
      (ps ->> 'ejercicio')::integer,
      (ps ->> 'periodo')::integer,
      coalesce(nullif(ps ->> 'stateCode', ''), 'CMX'),
      coalesce((ps ->> 'isnRate')::numeric, 4.0),
      coalesce((ps ->> 'imssPatronal')::numeric, 0),
      coalesce((ps ->> 'rcv')::numeric, 0),
      coalesce((ps ->> 'infonavit')::numeric, 0),
      coalesce(nullif(ps ->> 'updatedAt', '')::timestamptz, now())
    FROM jsonb_array_elements(p_payload -> 'payrollPeriodSettings') AS ps
    ON CONFLICT (company_id, ejercicio, periodo) DO UPDATE SET
      state_code = EXCLUDED.state_code,
      isn_rate = EXCLUDED.isn_rate,
      imss_patronal = EXCLUDED.imss_patronal,
      rcv = EXCLUDED.rcv,
      infonavit = EXCLUDED.infonavit,
      updated_at = EXCLUDED.updated_at;
  END IF;

  IF jsonb_typeof(p_payload -> 'polizaTemplates') = 'array' AND jsonb_array_length(p_payload -> 'polizaTemplates') > 0 THEN
    INSERT INTO public.poliza_templates (
      id, company_id, name, tipo, concepto_default, movements_json, is_active, created_at, updated_at
    )
    SELECT
      pt ->> 'id',
      v_company_id,
      coalesce(pt ->> 'name', ''),
      coalesce(nullif(pt ->> 'tipo', ''), 'DIARIO'),
      coalesce(pt ->> 'conceptoDefault', ''),
      coalesce(pt -> 'movementsJson', '[]'::jsonb),
      coalesce((pt ->> 'isActive')::boolean, TRUE),
      coalesce(nullif(pt ->> 'createdAt', '')::timestamptz, now()),
      coalesce(nullif(pt ->> 'updatedAt', '')::timestamptz, now())
    FROM jsonb_array_elements(p_payload -> 'polizaTemplates') AS pt;
  END IF;

  IF jsonb_typeof(p_payload -> 'customInpcEntries') = 'array' AND jsonb_array_length(p_payload -> 'customInpcEntries') > 0 THEN
    INSERT INTO public.custom_inpc_entries (
      company_id, year, month, inpc_value, source, updated_at
    )
    SELECT
      v_company_id,
      (ci ->> 'year')::integer,
      (ci ->> 'month')::integer,
      (ci ->> 'inpcValue')::numeric,
      coalesce(nullif(ci ->> 'source', ''), 'MANUAL'),
      coalesce(nullif(ci ->> 'updatedAt', '')::timestamptz, now())
    FROM jsonb_array_elements(p_payload -> 'customInpcEntries') AS ci
    ON CONFLICT (company_id, year, month) DO UPDATE SET
      inpc_value = EXCLUDED.inpc_value,
      source = EXCLUDED.source,
      updated_at = EXCLUDED.updated_at;
  END IF;

  IF jsonb_typeof(p_payload -> 'fiscalLossCarryforwards') = 'array' AND jsonb_array_length(p_payload -> 'fiscalLossCarryforwards') > 0 THEN
    INSERT INTO public.fiscal_loss_carryforwards (
      id, company_id, loss_year, original_amount, applied_amount, remaining_amount,
      inpc_first_update_month, inpc_last_applied, notes, updated_at
    )
    SELECT
      coalesce(nullif(fl ->> 'id', ''), 'flc_' || v_company_id || '_' || (fl ->> 'lossYear')),
      v_company_id,
      (fl ->> 'lossYear')::integer,
      coalesce((fl ->> 'originalAmount')::numeric, 0),
      coalesce((fl ->> 'appliedAmount')::numeric, 0),
      coalesce((fl ->> 'remainingAmount')::numeric, 0),
      nullif(trim(coalesce(fl ->> 'inpcFirstUpdateMonth', '')), '')::integer,
      nullif(trim(coalesce(fl ->> 'inpcLastApplied', '')), '')::numeric,
      coalesce(fl ->> 'notes', ''),
      coalesce(nullif(fl ->> 'updatedAt', '')::timestamptz, now())
    FROM jsonb_array_elements(p_payload -> 'fiscalLossCarryforwards') AS fl
    ON CONFLICT (company_id, loss_year) DO UPDATE SET
      original_amount = EXCLUDED.original_amount,
      applied_amount = EXCLUDED.applied_amount,
      remaining_amount = EXCLUDED.remaining_amount,
      inpc_first_update_month = EXCLUDED.inpc_first_update_month,
      inpc_last_applied = EXCLUDED.inpc_last_applied,
      notes = EXCLUDED.notes,
      updated_at = EXCLUDED.updated_at;
  END IF;

  IF jsonb_typeof(p_payload -> 'bankStatementLines') = 'array' AND jsonb_array_length(p_payload -> 'bankStatementLines') > 0 THEN
    INSERT INTO public.bank_statement_lines (
      id, company_id, account_id, fecha, ejercicio, periodo,
      referencia, descripcion, cargo_banco, abono_banco, matched_movement_id
    )
    SELECT
      b ->> 'id',
      v_company_id,
      b ->> 'accountId',
      (b ->> 'fecha')::timestamptz,
      (b ->> 'ejercicio')::integer,
      (b ->> 'periodo')::integer,
      coalesce(b ->> 'referencia', ''),
      coalesce(b ->> 'descripcion', ''),
      coalesce((b ->> 'cargoBanco')::numeric, 0),
      coalesce((b ->> 'abonoBanco')::numeric, 0),
      nullif(b ->> 'matchedMovementId', '')
    FROM jsonb_array_elements(p_payload -> 'bankStatementLines') AS b;
  END IF;

  IF jsonb_typeof(p_payload -> 'bankStatementMatches') = 'array' AND jsonb_array_length(p_payload -> 'bankStatementMatches') > 0 THEN
    INSERT INTO public.bank_statement_matches (
      id, company_id, bank_line_id, movement_id, poliza_id, matched_amount, created_at
    )
    SELECT
      bm ->> 'id',
      v_company_id,
      bm ->> 'bankLineId',
      bm ->> 'movementId',
      coalesce(bm ->> 'polizaId', ''),
      coalesce((bm ->> 'matchedAmount')::numeric, 0),
      coalesce(nullif(bm ->> 'createdAt', '')::timestamptz, now())
    FROM jsonb_array_elements(p_payload -> 'bankStatementMatches') AS bm
    ON CONFLICT (bank_line_id, movement_id) DO NOTHING;
  END IF;

  IF jsonb_typeof(p_payload -> 'bankReconciliationClosures') = 'array' AND jsonb_array_length(p_payload -> 'bankReconciliationClosures') > 0 THEN
    INSERT INTO public.bank_reconciliation_closures (
      id, company_id, account_id, ejercicio, periodo, saldo_banco_cierre, updated_at
    )
    SELECT
      coalesce(nullif(bc ->> 'id', ''), 'brc_' || substr(md5(v_company_id || ':' || (bc ->> 'accountId') || ':' || (bc ->> 'ejercicio') || ':' || (bc ->> 'periodo')), 1, 16)),
      v_company_id,
      bc ->> 'accountId',
      (bc ->> 'ejercicio')::integer,
      (bc ->> 'periodo')::integer,
      coalesce((bc ->> 'saldoBancoCierre')::numeric, 0),
      coalesce(nullif(bc ->> 'updatedAt', '')::timestamptz, now())
    FROM jsonb_array_elements(p_payload -> 'bankReconciliationClosures') AS bc
    ON CONFLICT (company_id, account_id, ejercicio, periodo) DO UPDATE SET
      saldo_banco_cierre = EXCLUDED.saldo_banco_cierre,
      updated_at = EXCLUDED.updated_at;
  END IF;

  v_branding := coalesce(p_payload -> 'deliverableBranding', p_payload -> 'despachoDeliverableBranding');
  IF jsonb_typeof(v_branding) = 'array' AND jsonb_array_length(v_branding) > 0 THEN
    v_branding := v_branding -> 0;
  END IF;
  IF jsonb_typeof(v_branding) = 'object' THEN
    INSERT INTO public.despacho_deliverable_branding (
      id, scope_key, company_id, organization_id,
      firm_name, auditor_name, auditor_cedula, preparer_name,
      issuance_city, logo_data_url, notes_text,
      legal_rep_name, legal_rep_title, updated_at
    )
    VALUES (
      'brand_' || v_company_id,
      'comp_' || v_company_id,
      v_company_id,
      v_org_id,
      coalesce(v_branding ->> 'firmName', v_branding ->> 'firm_name', ''),
      coalesce(v_branding ->> 'auditorName', v_branding ->> 'auditor_name', ''),
      coalesce(v_branding ->> 'auditorCedula', v_branding ->> 'auditor_cedula', ''),
      coalesce(nullif(coalesce(v_branding ->> 'preparerName', v_branding ->> 'preparer_name'), ''), 'Auxiliar Contable'),
      coalesce(nullif(coalesce(v_branding ->> 'issuanceCity', v_branding ->> 'issuance_city'), ''), 'Ciudad de México'),
      nullif(coalesce(v_branding ->> 'logoDataUrl', v_branding ->> 'logo_data_url'), ''),
      coalesce(v_branding ->> 'accountantNotes', v_branding ->> 'notesText', v_branding ->> 'notes_text', ''),
      coalesce(v_branding ->> 'legalRepName', v_branding ->> 'legal_rep_name', ''),
      coalesce(nullif(coalesce(v_branding ->> 'legalRepTitle', v_branding ->> 'legal_rep_title'), ''), 'Representante Legal'),
      now()
    )
    ON CONFLICT (scope_key) DO UPDATE SET
      company_id = EXCLUDED.company_id,
      organization_id = EXCLUDED.organization_id,
      firm_name = EXCLUDED.firm_name,
      auditor_name = EXCLUDED.auditor_name,
      auditor_cedula = EXCLUDED.auditor_cedula,
      preparer_name = EXCLUDED.preparer_name,
      issuance_city = EXCLUDED.issuance_city,
      logo_data_url = EXCLUDED.logo_data_url,
      notes_text = EXCLUDED.notes_text,
      legal_rep_name = EXCLUDED.legal_rep_name,
      legal_rep_title = EXCLUDED.legal_rep_title,
      updated_at = EXCLUDED.updated_at;
  END IF;

  IF jsonb_typeof(p_payload -> 'periodLocks') = 'array' AND jsonb_array_length(p_payload -> 'periodLocks') > 0 THEN
    INSERT INTO public.period_locks (company_id, ejercicio, periodo, is_locked, locked_at, notes)
    SELECT
      v_company_id,
      (pl ->> 'ejercicio')::integer,
      (pl ->> 'periodo')::integer,
      coalesce((pl ->> 'isLocked')::boolean, FALSE),
      nullif(pl ->> 'lockedAt', '')::timestamptz,
      coalesce(pl ->> 'notes', '')
    FROM jsonb_array_elements(p_payload -> 'periodLocks') AS pl;
  END IF;

  RETURN v_company_id;
END;
$$;

REVOKE ALL ON FUNCTION public.restore_company_backup_atomic(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.restore_company_backup_atomic(JSONB) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 3. [CR-09] Integridad Contable, Multi-Tenant y Triggers de Pólizas
-- ----------------------------------------------------------------------------

DO $$ BEGIN
  IF to_regclass('public.poliza_movements') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM pg_constraint
       WHERE conname = 'chk_poliza_movements_nonneg_xor'
         AND conrelid = 'public.poliza_movements'::regclass
     ) THEN
    ALTER TABLE public.poliza_movements
      ADD CONSTRAINT chk_poliza_movements_nonneg_xor
      CHECK (cargo >= 0 AND abono >= 0 AND NOT (cargo > 0 AND abono > 0)) NOT VALID;
  END IF;
END $$;

ALTER TABLE IF EXISTS public.polizas
  ADD COLUMN IF NOT EXISTS reversed_poliza_id TEXT NULL,
  ADD COLUMN IF NOT EXISTS system_job_key TEXT NULL;

DO $$
BEGIN
  PERFORM set_config('librepaq.bypass_period_lock', 'true', true);
  PERFORM set_config('app.bypass_period_lock', 'true', true);
  WITH ranked AS (
    SELECT
      p.id,
      row_number() OVER (
        PARTITION BY p.company_id, upper(p.cfdi_uuid)
        ORDER BY
          EXISTS (
            SELECT 1 FROM public.cfdi_documents c
            WHERE c.company_id = p.company_id AND c.poliza_id = p.id
          ) DESC,
          p.created_at ASC,
          p.id ASC
      ) AS rn
    FROM public.polizas p
    WHERE p.origin = 'ADD_AUTO'
      AND p.cfdi_uuid IS NOT NULL
      AND trim(p.cfdi_uuid) <> ''
      AND p.reversed_poliza_id IS NULL
  )
  UPDATE public.polizas p
  SET origin = 'MANUAL'
  FROM ranked r
  WHERE p.id = r.id AND r.rn > 1;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_polizas_auto_company_cfdi
  ON public.polizas (company_id, upper(cfdi_uuid))
  WHERE origin = 'ADD_AUTO' AND cfdi_uuid IS NOT NULL AND trim(cfdi_uuid) <> '' AND reversed_poliza_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_polizas_reversed_poliza
  ON public.polizas (company_id, reversed_poliza_id)
  WHERE reversed_poliza_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_polizas_system_job
  ON public.polizas (company_id, system_job_key)
  WHERE system_job_key IS NOT NULL;

CREATE OR REPLACE FUNCTION public.enforce_same_company_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_poliza_company TEXT;
  v_account_company TEXT;
  v_line_company TEXT;
  v_mov_company TEXT;
BEGIN
  IF TG_TABLE_NAME = 'poliza_movements' THEN
    SELECT p.company_id INTO v_poliza_company
    FROM public.polizas p
    WHERE p.id = NEW.poliza_id
    LIMIT 1;

    SELECT a.company_id INTO v_account_company
    FROM public.accounts a
    WHERE a.id = NEW.account_id
    LIMIT 1;

    IF v_poliza_company IS NULL OR v_account_company IS NULL OR v_account_company IS DISTINCT FROM v_poliza_company THEN
      RAISE EXCEPTION 'COMPANY_MISMATCH: La cuenta (%) y la póliza (%) deben pertenecer a la misma empresa.', NEW.account_id, NEW.poliza_id;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'bank_statement_lines' THEN
    SELECT a.company_id INTO v_account_company
    FROM public.accounts a
    WHERE a.id = NEW.account_id
    LIMIT 1;

    IF v_account_company IS NULL OR v_account_company IS DISTINCT FROM NEW.company_id THEN
      RAISE EXCEPTION 'COMPANY_MISMATCH: La cuenta bancaria (%) no pertenece a la empresa %.', NEW.account_id, NEW.company_id;
    END IF;

    IF NEW.matched_movement_id IS NOT NULL THEN
      SELECT p.company_id INTO v_mov_company
      FROM public.poliza_movements pm
      JOIN public.polizas p ON p.id = pm.poliza_id
      WHERE pm.id = NEW.matched_movement_id
      LIMIT 1;

      IF v_mov_company IS NULL OR v_mov_company IS DISTINCT FROM NEW.company_id THEN
        RAISE EXCEPTION 'COMPANY_MISMATCH: El movimiento conciliado (%) no pertenece a la empresa %.', NEW.matched_movement_id, NEW.company_id;
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'poliza_cfdis' THEN
    SELECT p.company_id INTO v_poliza_company
    FROM public.polizas p
    WHERE p.id = NEW.poliza_id
    LIMIT 1;

    IF v_poliza_company IS NULL OR v_poliza_company IS DISTINCT FROM NEW.company_id THEN
      RAISE EXCEPTION 'COMPANY_MISMATCH: La póliza (%) en poliza_cfdis no pertenece a la empresa %.', NEW.poliza_id, NEW.company_id;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'bank_statement_matches' THEN
    SELECT l.company_id INTO v_line_company
    FROM public.bank_statement_lines l
    WHERE l.id = NEW.bank_line_id
    LIMIT 1;

    IF v_line_company IS NULL OR v_line_company IS DISTINCT FROM NEW.company_id THEN
      RAISE EXCEPTION 'COMPANY_MISMATCH: La línea bancaria (%) no pertenece a la empresa %.', NEW.bank_line_id, NEW.company_id;
    END IF;

    SELECT p.company_id INTO v_poliza_company
    FROM public.polizas p
    WHERE p.id = NEW.poliza_id
    LIMIT 1;

    IF v_poliza_company IS NULL OR v_poliza_company IS DISTINCT FROM NEW.company_id THEN
      RAISE EXCEPTION 'COMPANY_MISMATCH: La póliza (%) no pertenece a la empresa %.', NEW.poliza_id, NEW.company_id;
    END IF;

    SELECT p.company_id INTO v_mov_company
    FROM public.poliza_movements pm
    JOIN public.polizas p ON p.id = pm.poliza_id
    WHERE pm.id = NEW.movement_id
    LIMIT 1;

    IF v_mov_company IS NULL OR v_mov_company IS DISTINCT FROM NEW.company_id THEN
      RAISE EXCEPTION 'COMPANY_MISMATCH: El movimiento (%) no pertenece a la empresa %.', NEW.movement_id, NEW.company_id;
    END IF;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_same_company_integrity() FROM PUBLIC, anon;

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'poliza_movements',
    'bank_statement_lines',
    'poliza_cfdis',
    'bank_statement_matches'
  ] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', 'trg_enforce_same_company_' || t, t);
      EXECUTE format(
        'CREATE TRIGGER %I BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.enforce_same_company_integrity()',
        'trg_enforce_same_company_' || t,
        t
      );
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.enforce_poliza_balanced()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_bypass TEXT := coalesce(
    nullif(current_setting('librepaq.bypass_poliza_balance', true), ''),
    nullif(current_setting('librepaq.bypass_period_lock', true), ''),
    nullif(current_setting('app.bypass_period_lock', true), ''),
    ''
  );
  v_pid TEXT;
  v_cnt BIGINT;
  v_cargos NUMERIC;
  v_abonos NUMERIC;
BEGIN
  IF v_bypass = 'true' THEN
    RETURN NULL;
  END IF;

  FOR v_pid IN
    SELECT DISTINCT pid
    FROM (
      SELECT CASE WHEN TG_OP IN ('INSERT', 'UPDATE') THEN NEW.poliza_id ELSE NULL END AS pid
      UNION ALL
      SELECT CASE WHEN TG_OP IN ('DELETE', 'UPDATE') THEN OLD.poliza_id ELSE NULL END AS pid
    ) s
    WHERE pid IS NOT NULL
  LOOP
    IF EXISTS (SELECT 1 FROM public.polizas p WHERE p.id = v_pid) THEN
      SELECT count(*), coalesce(sum(cargo), 0), coalesce(sum(abono), 0)
      INTO v_cnt, v_cargos, v_abonos
      FROM public.poliza_movements
      WHERE poliza_id = v_pid;

      IF v_cnt > 0 AND abs(v_cargos - v_abonos) >= 0.005 THEN
        RAISE EXCEPTION 'POLIZA_UNBALANCED: La póliza % está descuadrada (cargos=%, abonos=%).', v_pid, v_cargos, v_abonos;
      END IF;
    END IF;
  END LOOP;

  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_poliza_balanced() FROM PUBLIC, anon;

DO $$ BEGIN
  IF to_regclass('public.poliza_movements') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_enforce_poliza_balanced ON public.poliza_movements;
    CREATE CONSTRAINT TRIGGER trg_enforce_poliza_balanced
      AFTER INSERT OR UPDATE OR DELETE ON public.poliza_movements
      DEFERRABLE INITIALLY DEFERRED
      FOR EACH ROW EXECUTE FUNCTION public.enforce_poliza_balanced();
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 4. [CR-09, CR-11, CR-12] RPCs Atómicas
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.upsert_poliza_atomic(
  p_company_id TEXT,
  p_poliza JSONB,
  p_movements JSONB,
  p_cfdi_uuids TEXT[]
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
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
  v_existing_ej INTEGER;
  v_existing_per INTEGER;
  v_cargos NUMERIC;
  v_abonos NUMERIC;
  v_mov_count INTEGER;
  v_all_uuids TEXT[];
  v_removed_uuids TEXT[];
  v_u TEXT;
  v_repl_poliza TEXT;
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
    'pol_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)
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

  SELECT p.company_id, p.ejercicio, p.periodo
  INTO v_existing_company, v_existing_ej, v_existing_per
  FROM public.polizas p
  WHERE p.id = v_poliza_id
  LIMIT 1;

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

  IF v_folio IS NULL THEN
    SELECT coalesce(max(folio), 0) + 1
    INTO v_folio
    FROM public.polizas
    WHERE company_id = p_company_id
      AND tipo = v_tipo
      AND ejercicio = v_ejercicio
      AND periodo = v_periodo;
  END IF;

  SELECT
    count(*)::integer,
    coalesce(sum(coalesce((m ->> 'cargo')::numeric, 0)), 0),
    coalesce(sum(coalesce((m ->> 'abono')::numeric, 0)), 0)
  INTO v_mov_count, v_cargos, v_abonos
  FROM jsonb_array_elements(p_movements) AS m;

  IF v_mov_count = 0 OR abs(v_cargos - v_abonos) >= 0.005 THEN
    RAISE EXCEPTION 'POLIZA_UNBALANCED: Los movimientos no cumplen partida doble (cargos=%, abonos=%).', v_cargos, v_abonos;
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
    origin = EXCLUDED.origin,
    reversed_poliza_id = EXCLUDED.reversed_poliza_id,
    system_job_key = EXCLUDED.system_job_key;

  DELETE FROM public.poliza_movements WHERE poliza_id = v_poliza_id;

  INSERT INTO public.poliza_movements (
    id, poliza_id, account_id, account_code, account_name,
    referencia, concepto, cargo, abono, cfdi_uuid,
    payment_method_sat, bank_code_ori, account_ori, bank_code_dest,
    account_dest, beneficiary_name, beneficiary_rfc, cheque_num, business_segment_id
  )
  SELECT
    coalesce(nullif(trim(coalesce(m ->> 'id', '')), ''), 'mov_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)),
    v_poliza_id,
    coalesce(m ->> 'accountId', m ->> 'account_id'),
    coalesce(nullif(m ->> 'accountCode', ''), nullif(m ->> 'account_code', ''), a.code, ''),
    coalesce(nullif(m ->> 'accountName', ''), nullif(m ->> 'account_name', ''), a.name, ''),
    coalesce(m ->> 'referencia', ''),
    coalesce(nullif(m ->> 'concepto', ''), v_concepto),
    coalesce((m ->> 'cargo')::numeric, 0),
    coalesce((m ->> 'abono')::numeric, 0),
    nullif(upper(trim(coalesce(m ->> 'cfdiUuid', m ->> 'cfdi_uuid', ''))), ''),
    nullif(m ->> 'paymentMethodSat', m ->> 'payment_method_sat'),
    nullif(m ->> 'bankCodeOri', m ->> 'bank_code_ori'),
    nullif(m ->> 'accountOri', m ->> 'account_ori'),
    nullif(m ->> 'bankCodeDest', m ->> 'bank_code_dest'),
    nullif(m ->> 'accountDest', m ->> 'account_dest'),
    nullif(m ->> 'beneficiaryName', m ->> 'beneficiary_name'),
    nullif(m ->> 'beneficiaryRfc', m ->> 'beneficiary_rfc'),
    nullif(m ->> 'chequeNum', m ->> 'cheque_num'),
    nullif(m ->> 'businessSegmentId', m ->> 'business_segment_id')
  FROM jsonb_array_elements(p_movements) AS m
  LEFT JOIN public.accounts a
    ON a.id = coalesce(m ->> 'accountId', m ->> 'account_id')
   AND a.company_id = p_company_id;

  SELECT coalesce(array_agg(DISTINCT u), ARRAY[]::text[])
  INTO v_all_uuids
  FROM (
    SELECT upper(trim(x)) AS u
    FROM unnest(coalesce(p_cfdi_uuids, ARRAY[]::text[])) AS x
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

REVOKE ALL ON FUNCTION public.upsert_poliza_atomic(TEXT, JSONB, JSONB, TEXT[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_poliza_atomic(TEXT, JSONB, JSONB, TEXT[]) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.unlink_reversed_cancelled_cfdis_atomic(
  p_company_id TEXT,
  p_cfdi_ids TEXT[],
  p_reverse_poliza_id TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT := coalesce((SELECT auth.role()), '');
  v_unlinked_count INTEGER := 0;
  v_uuids TEXT[];
  v_pol_rec RECORD;
BEGIN
  IF p_company_id IS NULL OR trim(p_company_id) = '' THEN
    RAISE EXCEPTION 'INVALID_COMPANY_ID: El identificador de empresa es obligatorio.';
  END IF;

  IF v_role <> 'service_role' AND NOT public.has_company_role(p_company_id, 'AUXILIAR') THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Se requiere rol AUXILIAR o superior para desvincular CFDIs cancelados.';
  END IF;

  IF coalesce(array_length(p_cfdi_ids, 1), 0) = 0 THEN
    RETURN jsonb_build_object('unlinkedCount', 0, 'reversePolizaId', p_reverse_poliza_id);
  END IF;

  IF nullif(trim(coalesce(p_reverse_poliza_id, '')), '') IS NOT NULL THEN
    SELECT p.company_id, p.ejercicio, p.periodo
    INTO v_pol_rec
    FROM public.polizas p
    WHERE p.id = p_reverse_poliza_id
    LIMIT 1;

    IF v_pol_rec.company_id IS NOT NULL AND v_pol_rec.company_id IS DISTINCT FROM p_company_id THEN
      RAISE EXCEPTION 'COMPANY_MISMATCH: La póliza de reversa % pertenece a otra empresa.', p_reverse_poliza_id;
    END IF;
    IF v_pol_rec.company_id IS NOT NULL AND v_role <> 'service_role'
       AND public.is_period_locked(p_company_id, v_pol_rec.ejercicio, v_pol_rec.periodo) THEN
      RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% de la póliza de reversa está cerrado ante el SAT.', v_pol_rec.periodo, v_pol_rec.ejercicio;
    END IF;
  END IF;

  FOR v_pol_rec IN
    SELECT DISTINCT p.id, p.ejercicio, p.periodo
    FROM public.cfdi_documents c
    JOIN public.polizas p ON p.id = c.poliza_id
    WHERE c.company_id = p_company_id
      AND c.id = ANY(p_cfdi_ids)
      AND c.poliza_id IS NOT NULL
  LOOP
    IF v_role <> 'service_role' AND public.is_period_locked(p_company_id, v_pol_rec.ejercicio, v_pol_rec.periodo) THEN
      RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% de la póliza vinculada está cerrado ante el SAT.', v_pol_rec.periodo, v_pol_rec.ejercicio;
    END IF;
  END LOOP;

  SELECT coalesce(array_agg(DISTINCT upper(c.uuid)), ARRAY[]::text[])
  INTO v_uuids
  FROM public.cfdi_documents c
  WHERE c.company_id = p_company_id
    AND c.id = ANY(p_cfdi_ids);

  UPDATE public.cfdi_documents
  SET poliza_id = NULL,
      status_sat = 'CANCELADO'
  WHERE company_id = p_company_id
    AND id = ANY(p_cfdi_ids);

  GET DIAGNOSTICS v_unlinked_count = ROW_COUNT;

  IF coalesce(array_length(v_uuids, 1), 0) > 0 THEN
    DELETE FROM public.poliza_cfdis
    WHERE company_id = p_company_id
      AND upper(cfdi_uuid) = ANY(v_uuids)
      AND (nullif(trim(coalesce(p_reverse_poliza_id, '')), '') IS NULL OR poliza_id <> p_reverse_poliza_id);
  END IF;

  RETURN jsonb_build_object(
    'unlinkedCount', v_unlinked_count,
    'reversePolizaId', p_reverse_poliza_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.unlink_reversed_cancelled_cfdis_atomic(TEXT, TEXT[], TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.unlink_reversed_cancelled_cfdis_atomic(TEXT, TEXT[], TEXT) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.apply_bank_nm_matches_atomic(
  p_company_id TEXT,
  p_pairs JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT := coalesce((SELECT auth.role()), '');
  v_pair JSONB;
  v_line_ids TEXT[];
  v_mov_ids TEXT[];
  v_line RECORD;
  v_mov RECORD;
  v_account_id TEXT;
  v_primary_mov_id TEXT;
  v_primary_poliza_id TEXT;
  v_primary_line_id TEXT;
  v_total_bank NUMERIC;
  v_total_mov NUMERIC;
  v_matched_line_ids TEXT[] := ARRAY[]::text[];
  v_line_count INTEGER;
  v_mov_count INTEGER;
  v_locked_count INTEGER;
BEGIN
  IF p_company_id IS NULL OR trim(p_company_id) = '' THEN
    RAISE EXCEPTION 'INVALID_COMPANY_ID: El identificador de empresa es obligatorio.';
  END IF;

  IF v_role <> 'service_role' AND NOT public.has_company_role(p_company_id, 'AUXILIAR') THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Se requiere rol AUXILIAR o superior para conciliar movimientos bancarios.';
  END IF;

  IF jsonb_typeof(p_pairs) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_PAIRS_PAYLOAD: p_pairs debe ser un arreglo JSONB.';
  END IF;

  FOR v_pair IN SELECT value FROM jsonb_array_elements(p_pairs) LOOP
    SELECT coalesce(array_agg(DISTINCT x), ARRAY[]::text[])
    INTO v_line_ids
    FROM jsonb_array_elements_text(coalesce(v_pair -> 'bankLineIds', v_pair -> 'bank_line_ids', '[]'::jsonb)) AS x
    WHERE nullif(trim(x), '') IS NOT NULL;

    SELECT coalesce(array_agg(DISTINCT x), ARRAY[]::text[])
    INTO v_mov_ids
    FROM jsonb_array_elements_text(coalesce(v_pair -> 'movementIds', v_pair -> 'movement_ids', '[]'::jsonb)) AS x
    WHERE nullif(trim(x), '') IS NOT NULL;

    IF coalesce(array_length(v_line_ids, 1), 0) = 0 OR coalesce(array_length(v_mov_ids, 1), 0) = 0 THEN
      RAISE EXCEPTION 'INVALID_PAIR: Cada par debe incluir bankLineIds y movementIds.';
    END IF;

    v_account_id := NULL;
    v_total_bank := 0;
    v_line_count := 0;
    v_primary_line_id := v_line_ids[1];

    FOR v_line IN
      SELECT id, account_id, ejercicio, periodo, cargo_banco, abono_banco, matched_movement_id
      FROM public.bank_statement_lines
      WHERE company_id = p_company_id AND id = ANY(v_line_ids)
      ORDER BY id
      FOR UPDATE
    LOOP
      v_line_count := v_line_count + 1;
      IF v_line.matched_movement_id IS NOT NULL THEN
        RAISE EXCEPTION 'ALREADY_MATCHED: La línea bancaria % ya se encuentra conciliada.', v_line.id;
      END IF;
      IF v_role <> 'service_role' AND public.is_period_locked(p_company_id, v_line.ejercicio, v_line.periodo) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% de la línea bancaria está cerrado ante el SAT.', v_line.periodo, v_line.ejercicio;
      END IF;
      IF v_account_id IS NULL THEN
        v_account_id := v_line.account_id;
      ELSIF v_account_id IS DISTINCT FROM v_line.account_id THEN
        RAISE EXCEPTION 'ACCOUNT_MISMATCH: Todas las líneas bancarias del grupo deben pertenecer a la misma cuenta.';
      END IF;
      v_total_bank := v_total_bank + greatest(coalesce(v_line.cargo_banco, 0), coalesce(v_line.abono_banco, 0));
    END LOOP;

    IF v_line_count <> array_length(v_line_ids, 1) THEN
      RAISE EXCEPTION 'LINE_NOT_FOUND: Una o más líneas bancarias no existen en la empresa.';
    END IF;

    v_total_mov := 0;
    v_mov_count := 0;
    v_primary_mov_id := NULL;
    v_primary_poliza_id := NULL;

    FOR v_mov IN
      SELECT pm.id, pm.poliza_id, pm.account_id, pm.cargo, pm.abono, p.ejercicio, p.periodo
      FROM public.poliza_movements pm
      JOIN public.polizas p ON p.id = pm.poliza_id
      WHERE p.company_id = p_company_id AND pm.id = ANY(v_mov_ids)
      ORDER BY pm.id
      FOR UPDATE OF pm
    LOOP
      v_mov_count := v_mov_count + 1;
      IF v_mov.account_id IS DISTINCT FROM v_account_id THEN
        RAISE EXCEPTION 'ACCOUNT_MISMATCH: El movimiento % no corresponde a la cuenta bancaria.', v_mov.id;
      END IF;
      IF v_role <> 'service_role' AND public.is_period_locked(p_company_id, v_mov.ejercicio, v_mov.periodo) THEN
        RAISE EXCEPTION 'PERIOD_LOCKED: El periodo %/% de la póliza del movimiento está cerrado ante el SAT.', v_mov.periodo, v_mov.ejercicio;
      END IF;
      IF EXISTS (
        SELECT 1 FROM public.bank_statement_matches bsm
        WHERE bsm.company_id = p_company_id AND bsm.movement_id = v_mov.id
      ) THEN
        RAISE EXCEPTION 'ALREADY_MATCHED: El movimiento % ya está conciliado.', v_mov.id;
      END IF;
      IF v_primary_mov_id IS NULL THEN
        v_primary_mov_id := v_mov.id;
        v_primary_poliza_id := v_mov.poliza_id;
      END IF;
      v_total_mov := v_total_mov + greatest(coalesce(v_mov.cargo, 0), coalesce(v_mov.abono, 0));
    END LOOP;

    IF v_mov_count <> array_length(v_mov_ids, 1) THEN
      RAISE EXCEPTION 'MOVEMENT_NOT_FOUND: Uno o más movimientos contables no existen en la empresa.';
    END IF;

    IF abs(v_total_mov - v_total_bank) > 0.05 THEN
      RAISE EXCEPTION 'AMOUNT_MISMATCH: La diferencia entre banco (%) y contabilidad (%) excede la tolerancia de $0.05.', v_total_bank, v_total_mov;
    END IF;

    UPDATE public.bank_statement_lines
    SET matched_movement_id = v_primary_mov_id
    WHERE company_id = p_company_id
      AND id = ANY(v_line_ids)
      AND matched_movement_id IS NULL;

    GET DIAGNOSTICS v_locked_count = ROW_COUNT;
    IF v_locked_count <> array_length(v_line_ids, 1) THEN
      RAISE EXCEPTION 'CONCURRENT_MATCH_CONFLICT: Alguna línea bancaria fue conciliada concurrentemente.';
    END IF;

    IF array_length(v_line_ids, 1) = 1 THEN
      INSERT INTO public.bank_statement_matches (id, company_id, bank_line_id, movement_id, poliza_id, matched_amount)
      SELECT
        'bsm_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12),
        p_company_id,
        v_primary_line_id,
        pm.id,
        pm.poliza_id,
        greatest(coalesce(pm.cargo, 0), coalesce(pm.abono, 0))
      FROM public.poliza_movements pm
      WHERE pm.id = ANY(v_mov_ids)
      ON CONFLICT (bank_line_id, movement_id) DO NOTHING;
    ELSE
      INSERT INTO public.bank_statement_matches (id, company_id, bank_line_id, movement_id, poliza_id, matched_amount)
      SELECT
        'bsm_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12),
        p_company_id,
        l.id,
        v_primary_mov_id,
        v_primary_poliza_id,
        greatest(coalesce(l.cargo_banco, 0), coalesce(l.abono_banco, 0))
      FROM public.bank_statement_lines l
      WHERE l.company_id = p_company_id AND l.id = ANY(v_line_ids)
      ON CONFLICT (bank_line_id, movement_id) DO NOTHING;

      INSERT INTO public.bank_statement_matches (id, company_id, bank_line_id, movement_id, poliza_id, matched_amount)
      SELECT
        'bsm_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12),
        p_company_id,
        v_primary_line_id,
        pm.id,
        pm.poliza_id,
        0
      FROM public.poliza_movements pm
      WHERE pm.id = ANY(v_mov_ids)
        AND pm.id <> v_primary_mov_id
      ON CONFLICT (bank_line_id, movement_id) DO NOTHING;
    END IF;

    v_matched_line_ids := v_matched_line_ids || v_line_ids;
  END LOOP;

  RETURN jsonb_build_object(
    'appliedCount', coalesce(array_length(v_matched_line_ids, 1), 0),
    'matchedLineIds', to_jsonb(v_matched_line_ids)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.apply_bank_nm_matches_atomic(TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apply_bank_nm_matches_atomic(TEXT, JSONB) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 5. [AL-16 & ME-06] Políticas platform_support_select + FIEL masking en monitor
-- ----------------------------------------------------------------------------

DO $$
DECLARE
  t TEXT;
  pol_name TEXT;
  support_tables TEXT[] := ARRAY[
    'companies',
    'accounts',
    'polizas',
    'poliza_movements',
    'cfdi_documents',
    'bank_statement_lines',
    'period_locks',
    'fixed_assets',
    'third_parties',
    'fiel_credentials',
    'sat_download_requests',
    'user_profiles'
  ];
BEGIN
  FOREACH t IN ARRAY support_tables LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = t
    ) THEN
      pol_name := 'rls_' || t || '_platform_support_select';
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol_name, t);
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING ((SELECT public.get_platform_role()) IN (''SUPERADMIN'', ''SUPPORT_READONLY''))',
        pol_name,
        t
      );
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.get_despacho_monitor_summary(
  p_ejercicio INTEGER,
  p_periodo INTEGER
)
RETURNS TABLE (
  company_id TEXT,
  pending_cfdis_count BIGINT,
  month_cfdis_count BIGINT,
  last_cfdi_at TIMESTAMPTZ,
  efos_alerts_count BIGINT,
  pending_bank_lines_count BIGINT,
  period_locked BOOLEAN,
  has_saved_tax_params BOOLEAN,
  fiel_valid_to TEXT,
  has_fiel BOOLEAN
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    c.id AS company_id,
    coalesce(cfdi_agg.pending_cfdis_count, 0)::bigint AS pending_cfdis_count,
    coalesce(cfdi_agg.month_cfdis_count, 0)::bigint AS month_cfdis_count,
    cfdi_agg.last_cfdi_at,
    coalesce(cfdi_agg.efos_alerts_count, 0)::bigint AS efos_alerts_count,
    coalesce(bank_agg.pending_bank_lines_count, 0)::bigint AS pending_bank_lines_count,
    coalesce(
      (
        SELECT pl.is_locked
        FROM public.period_locks pl
        WHERE pl.company_id = c.id
          AND pl.ejercicio = p_ejercicio
          AND pl.periodo = p_periodo
        LIMIT 1
      ),
      false
    ) AS period_locked,
    EXISTS (
      SELECT 1
      FROM public.tax_parameters tp
      WHERE tp.company_id = c.id
        AND tp.ejercicio = p_ejercicio
        AND (tp.periodo = p_periodo OR tp.periodo = 0)
    ) AS has_saved_tax_params,
    CASE
      WHEN public.has_company_role(c.id, 'AUXILIAR') THEN fc.valid_to
      ELSE NULL::text
    END AS fiel_valid_to,
    CASE
      WHEN public.has_company_role(c.id, 'AUXILIAR') THEN (fc.company_id IS NOT NULL)
      ELSE FALSE
    END AS has_fiel
  FROM public.companies c
  LEFT JOIN public.fiel_credentials fc
    ON fc.company_id = c.id
  LEFT JOIN LATERAL (
    SELECT
      count(*) FILTER (
        WHERE coalesce(cf.status_sat, 'VIGENTE') <> 'CANCELADO'
          AND coalesce(cf.tipo_comprobante, 'I') <> 'T'
          AND cf.poliza_id IS NULL
          AND coalesce(cf.total, 0) > 0
      ) AS pending_cfdis_count,
      count(*) FILTER (
        WHERE coalesce(cf.status_sat, 'VIGENTE') <> 'CANCELADO'
          AND coalesce(cf.tipo_comprobante, 'I') <> 'T'
          AND EXTRACT(YEAR FROM eff.eff_date)::integer = p_ejercicio
          AND EXTRACT(MONTH FROM eff.eff_date)::integer = p_periodo
      ) AS month_cfdis_count,
      max(cf.created_at) AS last_cfdi_at,
      count(*) FILTER (
        WHERE coalesce(cf.status_sat, 'VIGENTE') <> 'CANCELADO'
          AND (
            upper(coalesce(cf.validacion_efos, '')) LIKE '%PRESUNTO%'
            OR upper(coalesce(cf.validacion_efos, '')) LIKE '%DEFINITIVO%'
          )
      ) AS efos_alerts_count
    FROM public.cfdi_documents cf
    CROSS JOIN LATERAL (
      SELECT
        CASE
          WHEN cf.tipo_comprobante IN ('P', 'N')
               AND nullif(trim(coalesce(cf.fecha_pago, '')), '') IS NOT NULL
               AND trim(cf.fecha_pago) ~ '^\d{4}-\d{2}-\d{2}'
            THEN left(trim(cf.fecha_pago), 10)::date
          WHEN (cf.fecha::timestamptz AT TIME ZONE 'UTC')::time = TIME '00:00:00'
            THEN (cf.fecha::timestamptz AT TIME ZONE 'UTC')::date
          ELSE (cf.fecha::timestamptz AT TIME ZONE 'America/Mexico_City')::date
        END AS eff_date
    ) eff
    WHERE cf.company_id = c.id
  ) cfdi_agg ON true
  LEFT JOIN LATERAL (
    SELECT count(*) AS pending_bank_lines_count
    FROM public.bank_statement_lines bsl
    WHERE bsl.company_id = c.id
      AND bsl.ejercicio = p_ejercicio
      AND bsl.periodo = p_periodo
      AND bsl.matched_movement_id IS NULL
  ) bank_agg ON true
  WHERE public.has_company_role(c.id, 'CLIENTE_LECTURA')
  ORDER BY c.id;
$$;

REVOKE ALL ON FUNCTION public.get_despacho_monitor_summary(INTEGER, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_despacho_monitor_summary(INTEGER, INTEGER) TO authenticated, service_role;
