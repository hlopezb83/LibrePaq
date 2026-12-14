-- El cierre por ajuste se aprueba con dos partidas sin movimiento de efectivo.
-- Comprobar la póliza persistida antes de confirmar el acuse de la propuesta.
CREATE FUNCTION public.lc_verify_adjustment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  applied jsonb:=NEW.data->'applications'->0;
  total_mxn numeric:=round((NEW.data->>'amount')::numeric*(NEW.data->>'rate')::numeric,2);
  counter_id text;
BEGIN
  IF NEW.data->>'state'='cancelled' THEN RETURN NEW; END IF;
  IF coalesce(NEW.data->>'support','') !~ '^cxp:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR NEW.data->>'bankId' IS NOT NULL OR jsonb_array_length(NEW.data->'applications') IS DISTINCT FROM 1
     OR applied->>'currency' IS DISTINCT FROM NEW.data->>'currency'
     OR (applied->>'applied')::numeric IS DISTINCT FROM (NEW.data->>'amount')::numeric
     OR total_mxn IS NULL OR total_mxn<=0 THEN RAISE EXCEPTION 'LC_ADJUSTMENT_SUPPORT'; END IF;
  SELECT account_id INTO counter_id FROM public.lc_mappings WHERE company_id=NEW.company_id AND key='role:adjustment';
  IF counter_id IS NULL OR NOT EXISTS (
    SELECT FROM public.poliza_movements m JOIN public.accounts a ON a.id=m.account_id AND a.company_id=NEW.company_id
    WHERE m.poliza_id=NEW.poliza_id
    HAVING count(*)=2 AND count(DISTINCT a.id)=2 AND sum(m.cargo)=total_mxn AND sum(m.abono)=total_mxn
      AND bool_or(a.id=counter_id AND m.abono=total_mxn)
      AND bool_and(a.code NOT LIKE '102%' AND NOT EXISTS(
        SELECT FROM public.lc_mappings k WHERE k.company_id=NEW.company_id AND k.account_id=a.id
          AND (k.key LIKE 'bank:%' OR k.key LIKE 'cash:%')))
  ) THEN RAISE EXCEPTION 'LC_ADJUSTMENT_ACCOUNTS'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.lc_verify_adjustment() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER lc_validate_adjustment BEFORE UPDATE OF status ON public.lc_proposals
  FOR EACH ROW WHEN (NEW.kind='adjustment' AND NEW.status='approved' AND OLD.status<>'approved')
  EXECUTE FUNCTION public.lc_verify_adjustment();
