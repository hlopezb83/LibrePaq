-- El candado puede crearse cuando aún no hay fila en period_locks.
-- Comparte la llave con el guardado sin insertar periodos abiertos ficticios.
CREATE FUNCTION public.lock_annual_tax_period() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.company_id || ':annual:' || NEW.ejercicio, 0));
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.lock_annual_tax_period() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER lock_annual_tax_period
  BEFORE INSERT OR UPDATE ON public.period_locks
  FOR EACH ROW WHEN (NEW.periodo IN (12,13) AND NEW.is_locked)
  EXECUTE FUNCTION public.lock_annual_tax_period();

-- Una sola transacción para el resumen anual y los pagos provisionales.
-- Se mantienen RLS, los triggers fiscales y la identidad del contador.
CREATE FUNCTION public.save_annual_tax_inputs_atomic(
  p_company_id text, p_ejercicio integer, p_snapshot jsonb,
  p_pagos_provisionales numeric DEFAULT NULL
) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  required_fields constant text[] := ARRAY['inpc_cierre_anterior','inpc_cierre_actual',
    'cuca_inicial','aportaciones_capital','reducciones_capital','cufin_inicial',
    'dividendos_pagados','ptu_pagada_anterior','no_deducibles_manual'];
  amounts_605 constant text[] := ARRAY['interesesHipotecariosD05','interesesBancarios614','isrRetenidoBancos614'];
  salary jsonb := nullif(p_snapshot->'sueldos_605_inputs', 'null'::jsonb);
  annual public.annual_tax_snapshots%ROWTYPE;
  ref public.tax_parameters%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR public.get_platform_role() IS DISTINCT FROM 'NONE'
     OR public.has_company_role(p_company_id, 'CONTADOR') IS NOT TRUE THEN
    RAISE EXCEPTION 'Sin acceso al cierre fiscal de esta empresa.' USING ERRCODE = '42501';
  END IF;
  IF p_ejercicio IS NULL OR p_ejercicio NOT BETWEEN 2000 AND 9999
     OR jsonb_typeof(p_snapshot) IS DISTINCT FROM 'object'
     OR NOT (p_snapshot ?& required_fields)
     OR (p_snapshot - required_fields - 'deducciones_personales' - 'sueldos_605_inputs') <> '{}'::jsonb
     OR p_pagos_provisionales NOT BETWEEN 0 AND 999999999999.99
     OR p_pagos_provisionales <> round(p_pagos_provisionales, 2) THEN
    RAISE EXCEPTION 'Datos de cierre fiscal inválidos.' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT FROM jsonb_each(p_snapshot - 'sueldos_605_inputs')
    WHERE CASE WHEN jsonb_typeof(value) <> 'number' THEN true
      WHEN key IN ('inpc_cierre_anterior','inpc_cierre_actual') THEN value::numeric <= 0
      ELSE value::numeric NOT BETWEEN 0 AND 90071992547409.91 OR value::numeric <> round(value::numeric, 2) END
  ) THEN
    RAISE EXCEPTION 'Importes de cierre fiscal inválidos.' USING ERRCODE = '22023';
  END IF;
  IF salary IS NOT NULL AND (
    jsonb_typeof(salary) <> 'object' OR NOT (salary ?& amounts_605)
    OR coalesce(salary->>'nivelColegiaturaD10','') NOT IN ('PREESCOLAR','PRIMARIA','SECUNDARIA','PROFESIONAL_TECNICO','BACHILLERATO')
    OR (salary - amounts_605 - 'nivelColegiaturaD10') <> '{}'::jsonb
    OR EXISTS (SELECT FROM unnest(amounts_605) AS k
      WHERE CASE WHEN jsonb_typeof(salary->k) <> 'number' THEN true
        ELSE (salary->k)::numeric NOT BETWEEN 0 AND 90071992547409.91 END)
  ) THEN
    RAISE EXCEPTION 'Datos del régimen 605 inválidos.' USING ERRCODE = '22023';
  END IF;
  annual := jsonb_populate_record(NULL::public.annual_tax_snapshots, p_snapshot);

  PERFORM pg_advisory_xact_lock(hashtextextended(p_company_id || ':annual:' || p_ejercicio, 0));
  IF public.is_period_locked(p_company_id, p_ejercicio, 12)
     OR public.is_period_locked(p_company_id, p_ejercicio, 13) THEN
    RAISE EXCEPTION 'PERIOD_LOCKED: El cierre del ejercicio % (periodo 12/13) está cerrado.', p_ejercicio;
  END IF;
  INSERT INTO public.annual_tax_snapshots AS a (
    id, company_id, ejercicio, inpc_cierre_anterior, inpc_cierre_actual, cuca_inicial,
    aportaciones_capital, reducciones_capital, cufin_inicial, dividendos_pagados,
    ptu_pagada_anterior, no_deducibles_manual, deducciones_personales, sueldos_605_inputs, updated_at
  ) VALUES (
    'ats_' || p_company_id || '_' || p_ejercicio, p_company_id, p_ejercicio,
    annual.inpc_cierre_anterior, annual.inpc_cierre_actual, annual.cuca_inicial,
    annual.aportaciones_capital, annual.reducciones_capital, annual.cufin_inicial, annual.dividendos_pagados,
    annual.ptu_pagada_anterior, annual.no_deducibles_manual, coalesce(annual.deducciones_personales, 0), salary, clock_timestamp()
  ) ON CONFLICT (company_id, ejercicio) DO UPDATE SET
    inpc_cierre_anterior = excluded.inpc_cierre_anterior, inpc_cierre_actual = excluded.inpc_cierre_actual,
    cuca_inicial = excluded.cuca_inicial, aportaciones_capital = excluded.aportaciones_capital,
    reducciones_capital = excluded.reducciones_capital, cufin_inicial = excluded.cufin_inicial,
    dividendos_pagados = excluded.dividendos_pagados, ptu_pagada_anterior = excluded.ptu_pagada_anterior,
    no_deducibles_manual = excluded.no_deducibles_manual, updated_at = excluded.updated_at,
    deducciones_personales = CASE WHEN p_snapshot ? 'deducciones_personales'
      THEN excluded.deducciones_personales ELSE a.deducciones_personales END,
    sueldos_605_inputs = CASE WHEN p_snapshot ? 'sueldos_605_inputs'
      THEN excluded.sueldos_605_inputs ELSE a.sueldos_605_inputs END;
  IF NOT FOUND THEN RAISE EXCEPTION 'No se guardó el resumen anual.'; END IF;
  IF p_pagos_provisionales IS NULL THEN RETURN; END IF;

  -- Solo el alta hereda diciembre, luego el periodo base. Ante un alta
  -- concurrente de P13 el conflicto actualiza exclusivamente el pago.
  SELECT * INTO ref FROM public.tax_parameters
    WHERE company_id = p_company_id AND ejercicio = p_ejercicio AND periodo IN (13,12,0)
    ORDER BY periodo DESC LIMIT 1 FOR UPDATE;
  IF ref.periodo IS DISTINCT FROM 13 AND 'NaN'::numeric = ANY(ARRAY[
    ref.coeficiente_utilidad, ref.perdidas_fiscales_pendientes, ref.saldo_favor_iva_anterior,
    ref.tipo_cambio_dof_cierre, ref.ptu_pagada_ejercicio]) THEN
    RAISE EXCEPTION 'Parámetros fiscales inválidos.' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.tax_parameters (
    company_id, ejercicio, periodo, coeficiente_utilidad, perdidas_fiscales_pendientes,
    saldo_favor_iva_anterior, tipo_cambio_dof_cierre, ptu_pagada_ejercicio,
    pagos_provisionales_anteriores, override_pagos_anteriores
  ) VALUES (
    p_company_id, p_ejercicio, 13, coalesce(ref.coeficiente_utilidad, 0), coalesce(ref.perdidas_fiscales_pendientes, 0),
    coalesce(ref.saldo_favor_iva_anterior, 0), coalesce(ref.tipo_cambio_dof_cierre, 0), coalesce(ref.ptu_pagada_ejercicio, 0),
    p_pagos_provisionales, true
  ) ON CONFLICT (company_id, ejercicio, periodo) DO UPDATE SET
    pagos_provisionales_anteriores = excluded.pagos_provisionales_anteriores,
    override_pagos_anteriores = true;
  IF NOT FOUND THEN RAISE EXCEPTION 'No se guardaron los pagos provisionales.'; END IF;
END $$;

REVOKE ALL ON FUNCTION public.save_annual_tax_inputs_atomic(text, integer, jsonb, numeric)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.save_annual_tax_inputs_atomic(text, integer, jsonb, numeric) TO authenticated;
