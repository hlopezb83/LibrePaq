-- Sin actualizar filas históricas. Comprobar la cronología al capturar o cambiar fechas.
CREATE FUNCTION public.check_asset_chronology() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.fecha_baja < NEW.fecha_adquisicion THEN
    RAISE EXCEPTION 'La baja no puede ser anterior a la adquisición.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.check_asset_chronology() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER check_asset_chronology
BEFORE INSERT OR UPDATE OF fecha_adquisicion, fecha_baja ON public.fixed_assets
FOR EACH ROW EXECUTE FUNCTION public.check_asset_chronology();

-- Evaluar OLD bajo el bloqueo de la fila. Permitir desvincular al borrar la
-- póliza y permitir que la RPC existente la sustituya en una transacción.
CREATE FUNCTION public.check_posted_inventory() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF OLD.poliza_id IS NOT NULL AND (NEW.poliza_id IS NULL OR NEW.poliza_id = OLD.poliza_id)
     AND (OLD.initial_inventory, OLD.purchases_override, OLD.final_inventory, OLD.method)
       IS DISTINCT FROM (NEW.initial_inventory, NEW.purchases_override, NEW.final_inventory, NEW.method)
  THEN
    RAISE EXCEPTION 'El inventario tiene una póliza vinculada.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.check_posted_inventory() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER check_posted_inventory BEFORE UPDATE ON public.inventory_periods
FOR EACH ROW EXECUTE FUNCTION public.check_posted_inventory();
