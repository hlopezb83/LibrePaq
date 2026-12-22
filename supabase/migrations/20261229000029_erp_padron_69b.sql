-- La ruta histórica crea solo situacion. No clasificar el padrón anterior sin revisión.
ALTER TABLE public.sat_efos_69b
  ADD COLUMN IF NOT EXISTS status text,
  ADD COLUMN IF NOT EXISTS fecha_oficio text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS publicacion_dof text NOT NULL DEFAULT '';
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='public.sat_efos_69b'::regclass
    AND conname='sat_efos_69b_situacion_check') THEN
    ALTER TABLE public.sat_efos_69b ADD CONSTRAINT sat_efos_69b_situacion_check
      CHECK (situacion IN ('PRESUNTO','DEFINITIVO','DESVIRTUADO','FAVORABLE')) NOT VALID;
  END IF;
END $$;

-- También cubre clientes previos durante la transición. No reescribir filas históricas.
CREATE FUNCTION public.erp_normalize_69b() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF NEW.situacion='SENTENCIA_FAVORABLE' THEN NEW.situacion:='FAVORABLE'; END IF;
  NEW.status:=CASE NEW.situacion
    WHEN 'FAVORABLE' THEN 'LIMPIO'
    WHEN 'DESVIRTUADO' THEN 'DESVIRTUADO'
    WHEN 'PRESUNTO' THEN 'PRESUNTO_EFOS'
    WHEN 'DEFINITIVO' THEN 'DEFINITIVO_EFOS'
  END;
  IF NEW.status IS NULL THEN RAISE EXCEPTION 'Situación 69-B sin correspondencia' USING ERRCODE='23514'; END IF;
  IF TG_OP='UPDATE' AND OLD.situacion IN ('DEFINITIVO','DESVIRTUADO','FAVORABLE','SENTENCIA_FAVORABLE')
     AND NEW.situacion='PRESUNTO' THEN
    RAISE EXCEPTION 'El padrón ya contiene un estado concluyente. Vuelva a consultar.' USING ERRCODE='40001';
  END IF;
  IF NEW.fecha_publicacion IS NOT NULL AND btrim(NEW.fecha_publicacion)<>'' THEN
    NEW.publicacion_dof:=NEW.fecha_publicacion;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.erp_normalize_69b() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER erp_normalize_69b BEFORE INSERT OR UPDATE OF situacion,status,fecha_publicacion
ON public.sat_efos_69b FOR EACH ROW EXECUTE FUNCTION public.erp_normalize_69b();
CREATE INDEX IF NOT EXISTS idx_sat_efos_69b_status ON public.sat_efos_69b(status);
