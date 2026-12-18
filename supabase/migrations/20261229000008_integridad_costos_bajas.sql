-- Solo valida operaciones nuevas. No modifica inventarios, activos ni pólizas existentes.
CREATE OR REPLACE FUNCTION public.check_inventory_inputs() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  purchases numeric := NEW.purchases_override;
BEGIN
  -- La reversión de una póliza debe poder liberar incluso un registro histórico.
  IF TG_OP = 'UPDATE' AND OLD.poliza_id IS NOT NULL AND NEW.poliza_id IS NULL
    AND (NEW.company_id,NEW.ejercicio,NEW.periodo,NEW.initial_inventory,NEW.purchases_override,NEW.final_inventory,NEW.method)
      IS NOT DISTINCT FROM
        (OLD.company_id,OLD.ejercicio,OLD.periodo,OLD.initial_inventory,OLD.purchases_override,OLD.final_inventory,OLD.method)
  THEN RETURN NEW; END IF;

  IF NEW.poliza_id IS NOT NULL THEN
    PERFORM 1 FROM public.polizas p
      WHERE p.id=NEW.poliza_id AND p.company_id=NEW.company_id AND p.ejercicio=NEW.ejercicio
        AND p.periodo=NEW.periodo AND p.tipo='DIARIO'
      FOR UPDATE;
    IF NOT FOUND OR NOT EXISTS (
      SELECT 1 FROM public.poliza_movements m JOIN public.accounts a ON a.id=m.account_id
      WHERE m.poliza_id=NEW.poliza_id AND a.company_id=NEW.company_id
        AND (a.type='COSTOS' OR a.code LIKE '501%' OR a.sat_group_code LIKE '501%')
    ) THEN
      RAISE EXCEPTION 'La póliza de costo de ventas no corresponde a la empresa y periodo.' USING ERRCODE='23514';
    END IF;
  END IF;

  IF NEW.final_inventory > NEW.initial_inventory AND purchases IS NULL THEN
    SELECT greatest(0,coalesce(sum(m.cargo-m.abono),0))
    INTO purchases
    FROM public.poliza_movements m
    JOIN public.polizas p ON p.id=m.poliza_id
    JOIN public.accounts a ON a.id=m.account_id
    WHERE p.company_id=NEW.company_id AND p.ejercicio=NEW.ejercicio AND p.periodo=NEW.periodo
      AND p.id IS DISTINCT FROM NEW.poliza_id AND a.company_id=NEW.company_id AND a.is_affectable
      AND CASE WHEN NEW.method='PERPETUO' THEN a.code LIKE '115%' OR a.sat_group_code LIKE '115%'
        ELSE a.type='COSTOS' OR left(a.code,3) IN ('501','502') OR left(a.sat_group_code,3) IN ('501','502') END;
  END IF;
  IF NEW.final_inventory > NEW.initial_inventory + greatest(0,coalesce(purchases,0)) THEN
    RAISE EXCEPTION 'El inventario final excede las existencias disponibles.' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.check_inventory_inputs() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER validate_inventory_inputs BEFORE INSERT OR UPDATE ON public.inventory_periods
FOR EACH ROW EXECUTE FUNCTION public.check_inventory_inputs();

CREATE INDEX IF NOT EXISTS inventory_periods_poliza_idx ON public.inventory_periods(poliza_id) WHERE poliza_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS fixed_assets_baja_idx ON public.fixed_assets(baja_poliza_id) WHERE baja_poliza_id IS NOT NULL;

-- delete_poliza_atomic revierte los enlaces antes de eliminar el asiento.
CREATE FUNCTION public.guard_linked_journal() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  ids text[];
BEGIN
  IF TG_TABLE_NAME='polizas' THEN
    ids := ARRAY[OLD.id];
  ELSIF TG_OP='DELETE' THEN
    ids := ARRAY[OLD.poliza_id];
  ELSIF TG_OP='INSERT' THEN
    ids := ARRAY[NEW.poliza_id];
  ELSE
    ids := ARRAY[OLD.poliza_id,NEW.poliza_id];
  END IF;
  IF EXISTS (SELECT 1 FROM public.inventory_periods WHERE poliza_id=ANY(ids))
    OR EXISTS (SELECT 1 FROM public.fixed_assets WHERE baja_poliza_id=ANY(ids)) THEN
    RAISE EXCEPTION 'Revierte la póliza vinculada a inventario o baja de activo antes de modificarla.' USING ERRCODE='23514';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_linked_journal() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER guard_linked_journal BEFORE UPDATE OR DELETE ON public.polizas
FOR EACH ROW EXECUTE FUNCTION public.guard_linked_journal();
CREATE TRIGGER guard_linked_movements BEFORE INSERT OR UPDATE OR DELETE ON public.poliza_movements
FOR EACH ROW EXECUTE FUNCTION public.guard_linked_journal();

CREATE FUNCTION public.guard_retired_asset() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF OLD.baja_poliza_id IS NOT NULL THEN
    IF TG_OP='DELETE' OR NEW.baja_poliza_id IS NOT NULL OR NEW.fecha_baja IS NOT NULL
       OR NEW.precio_venta IS NOT NULL OR NEW.estatus='BAJA' THEN
      RAISE EXCEPTION 'Revierte la póliza de baja antes de modificar el activo fijo.' USING ERRCODE='23514';
    END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  IF OLD.meses_depreciados_previos > 0 AND coalesce(NEW.meses_depreciados_previos,0)=0
    AND public.is_period_locked(NEW.company_id,extract(year FROM NEW.fecha_adquisicion::date)::integer,
                                extract(month FROM NEW.fecha_adquisicion::date)::integer) THEN
    RAISE EXCEPTION 'El periodo de adquisición del activo está cerrado.' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_retired_asset() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER guard_retired_asset BEFORE UPDATE OR DELETE ON public.fixed_assets
FOR EACH ROW EXECUTE FUNCTION public.guard_retired_asset();
