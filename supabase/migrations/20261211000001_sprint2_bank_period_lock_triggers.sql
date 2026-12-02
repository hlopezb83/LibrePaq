-- ============================================================================
-- LIBREPAQ PRO — SPRINT 2: TRIGGERS DE CANDADO DE PERIODO EN BANCOS
-- ============================================================================
-- `public.enforce_period_lock()` (Ronda 30) ya implementa la lógica de bloqueo
-- para `bank_statement_matches` (resolviendo ejercicio/periodo vía
-- `bank_statement_lines` y `polizas`) y para `bank_reconciliation_closures`.
-- Esta migración adjunta los triggers BEFORE INSERT OR UPDATE OR DELETE
-- faltantes sobre ambas tablas.

DO $$ BEGIN
  IF to_regclass('public.bank_statement_matches') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_enforce_period_lock_bank_statement_matches ON public.bank_statement_matches;
    CREATE TRIGGER trg_enforce_period_lock_bank_statement_matches
      BEFORE INSERT OR UPDATE OR DELETE ON public.bank_statement_matches
      FOR EACH ROW EXECUTE FUNCTION public.enforce_period_lock();
  END IF;

  IF to_regclass('public.bank_reconciliation_closures') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_enforce_period_lock_bank_reconciliation_closures ON public.bank_reconciliation_closures;
    CREATE TRIGGER trg_enforce_period_lock_bank_reconciliation_closures
      BEFORE INSERT OR UPDATE OR DELETE ON public.bank_reconciliation_closures
      FOR EACH ROW EXECUTE FUNCTION public.enforce_period_lock();
  END IF;
END $$;
