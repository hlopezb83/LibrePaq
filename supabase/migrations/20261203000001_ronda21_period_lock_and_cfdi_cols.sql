-- ============================================================================
-- RONDA 21 (OLA 1 - P0): INTEGRIDAD DE PERIODOS, COLUMNAS CFDI Y LOCK SAT
-- ============================================================================

-- 1. Restaurar definición íntegra de public.enforce_period_lock() (Ronda 18)
--    con PERIOD_DATE_MISMATCH, bank_statement_lines.matched_movement_id,
--    excepción ciclo de vida fixed_assets y pl.periodo BETWEEN 1 AND 13 en tax_parameters.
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

-- 2. Columnas idempotentes en public.cfdi_documents
ALTER TABLE public.cfdi_documents
  ADD COLUMN IF NOT EXISTS exportacion TEXT,
  ADD COLUMN IF NOT EXISTS informacion_global JSONB,
  ADD COLUMN IF NOT EXISTS carta_porte JSONB,
  ADD COLUMN IF NOT EXISTS tipo_cambio_invalido BOOLEAN NOT NULL DEFAULT FALSE;

-- 3. Lock atómico en public.sat_download_requests para evitar descargas concurrentes duplicadas
ALTER TABLE public.sat_download_requests
  ADD COLUMN IF NOT EXISTS sync_locked_until TIMESTAMPTZ;

CREATE OR REPLACE FUNCTION public.claim_sat_download_requests_atomic(
  p_company_id TEXT,
  p_limit INTEGER DEFAULT 10
)
RETURNS TABLE (
  id TEXT,
  id_solicitud_sat TEXT,
  cfdis_descargados INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_limit INTEGER := GREATEST(1, LEAST(COALESCE(p_limit, 10), 50));
BEGIN
  RETURN QUERY
  WITH candidates AS (
    SELECT r.id
    FROM public.sat_download_requests r
    WHERE r.company_id = p_company_id
      AND r.estado_solicitud IN ('ACEPTADA', 'EN_PROCESO')
      AND (r.sync_locked_until IS NULL OR r.sync_locked_until < now())
    ORDER BY r.created_at DESC
    LIMIT v_limit
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.sat_download_requests t
  SET sync_locked_until = now() + interval '2 minutes'
  FROM candidates c
  WHERE t.id = c.id
  RETURNING t.id, t.id_solicitud_sat, t.cfdis_descargados;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_sat_download_requests_atomic(TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_sat_download_requests_atomic(TEXT, INTEGER) TO service_role;
