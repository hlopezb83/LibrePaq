-- La FK preserva el identificador. También debe poder recuperarse un acuse antes de la primera póliza.
CREATE FUNCTION public.erp27_protect_bank_account() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  -- El UPDATE ya tiene el bloqueo de fila que toman la equivalencia y la recepción con FOR UPDATE.
  -- Sólo leer sus referencias aquí para no invertir el orden de los bloqueos del vínculo.
  IF TG_OP='UPDATE' AND (NEW.company_id<>OLD.company_id OR NEW.id<>OLD.id OR NEW.currency<>OLD.currency
      OR NOT NEW.is_affectable OR NEW.type<>'ACTIVO' OR NEW.code !~ '^102([.-]|$)')
    AND EXISTS(SELECT FROM public.erp27_pilot WHERE company_id=OLD.company_id)
    AND (EXISTS(SELECT FROM public.lc_mappings WHERE company_id=OLD.company_id AND account_id=OLD.id AND key LIKE 'bank:%')
      OR EXISTS(SELECT FROM public.erp27_bank_evidence WHERE company_id=OLD.company_id AND account_id=OLD.id AND version=1))
    THEN RAISE EXCEPTION 'Este auxiliar de LibreCarga debe conservar su empresa y moneda y seguir como cuenta afectable de Activo del grupo 102. Revisa las equivalencias bancarias.'; END IF;

  -- El catálogo inserta la hija antes de desactivar al padre. Fallar antes de crear la hija.
  IF NEW.parent_code ~ '^102([.-]|$)' AND (TG_OP='INSERT' OR NEW.parent_code IS DISTINCT FROM OLD.parent_code
      OR NEW.company_id<>OLD.company_id)
    AND EXISTS(SELECT FROM public.erp27_pilot WHERE company_id=NEW.company_id)
    AND EXISTS(SELECT FROM public.accounts a WHERE a.company_id=NEW.company_id AND a.code=NEW.parent_code
      AND (EXISTS(SELECT FROM public.lc_mappings WHERE company_id=a.company_id AND account_id=a.id AND key LIKE 'bank:%')
        OR EXISTS(SELECT FROM public.erp27_bank_evidence WHERE company_id=a.company_id AND account_id=a.id AND version=1)))
    THEN RAISE EXCEPTION 'Este auxiliar de LibreCarga debe seguir siendo afectable. Selecciona otra cuenta para crear la subcuenta.'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.erp27_protect_bank_account() FROM PUBLIC,anon,authenticated,service_role;
-- Comparaciones explícitas para que pg_dump y pg_restore conserven la misma definición del disparador.
CREATE TRIGGER erp27_bank_account_guard BEFORE UPDATE OF company_id,id,currency,type,is_affectable,code,parent_code
  ON public.accounts FOR EACH ROW
  WHEN (OLD.company_id IS DISTINCT FROM NEW.company_id OR OLD.id IS DISTINCT FROM NEW.id
    OR OLD.currency IS DISTINCT FROM NEW.currency OR OLD.type IS DISTINCT FROM NEW.type
    OR OLD.is_affectable IS DISTINCT FROM NEW.is_affectable OR OLD.code IS DISTINCT FROM NEW.code
    OR OLD.parent_code IS DISTINCT FROM NEW.parent_code)
  EXECUTE FUNCTION public.erp27_protect_bank_account();
CREATE TRIGGER erp27_bank_subaccount_guard BEFORE INSERT ON public.accounts
  FOR EACH ROW WHEN (NEW.parent_code ~ '^102([.-]|$)') EXECUTE FUNCTION public.erp27_protect_bank_account();
