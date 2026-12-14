-- Tras desvincular el CFDI, el estado SAT por sí solo no acredita la
-- identidad de una nueva versión. Un reintento idéntico conserva su acuse.
CREATE FUNCTION public.lc_check_cancelled_replay() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  d public.cfdi_documents;
  original public.lc_proposals;
  rfc_empresa text;
BEGIN
  SELECT * INTO d FROM public.cfdi_documents
    WHERE company_id=NEW.company_id AND upper(uuid)=upper(NEW.data->>'uuid')
      AND status_sat='CANCELADO' AND poliza_id IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN NEW; END IF;
  SELECT upper(trim(c.rfc)) INTO rfc_empresa FROM public.companies c WHERE c.id=NEW.company_id;
  SELECT * INTO original FROM public.lc_proposals p
    WHERE p.company_id=NEW.company_id AND p.status='approved' AND p.data->>'state'='cancelled'
      AND upper(p.data->>'uuid')=upper(d.uuid) AND p.previous_poliza_id IS NOT NULL
    ORDER BY p.version DESC LIMIT 1;
  IF NOT public.lc_fiscal_matches(NEW.kind,NEW.source,NEW.data,rfc_empresa,d)
     OR (original.id IS NOT NULL AND (
       original.source IS DISTINCT FROM NEW.source OR original.kind IS DISTINCT FROM NEW.kind
       OR original.data->>'reference' IS DISTINCT FROM NEW.data->>'reference'
       OR original.data->>'thirdParty' IS DISTINCT FROM NEW.data->>'thirdParty'
       OR upper(trim(original.data->>'rfc')) IS DISTINCT FROM upper(trim(NEW.data->>'rfc'))
       OR original.data->>'currency' IS DISTINCT FROM NEW.data->>'currency'
       OR (original.data->>'amount')::numeric IS DISTINCT FROM (NEW.data->>'amount')::numeric
     )) THEN
    NEW.status:='blocked';
    NEW.reason:='La baja no coincide con el CFDI cancelado o con el origen de la reversión. Revisa la Bóveda.';
    NEW.previous_poliza_id:=NULL;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.lc_check_cancelled_replay() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER lc_check_cancelled_replay BEFORE INSERT ON public.lc_proposals FOR EACH ROW
  WHEN (NEW.status='linked' AND NEW.poliza_id IS NULL AND NEW.data->>'state'='cancelled'
    AND NEW.kind IN ('sale','purchase','sale_credit','purchase_credit','rep') AND NEW.data->>'uuid' IS NOT NULL)
  EXECUTE FUNCTION public.lc_check_cancelled_replay();
