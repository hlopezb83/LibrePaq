-- El XML recibido de un proveedor se selecciona en la Bóveda. LibreCarga
-- conoce el pago, pero no el UUID fiscal que finalmente lo acredita.
-- La baja de una aplicación no autoriza la reversión del REP completo.
CREATE FUNCTION public.lc_rep_review_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  fiscal text;
BEGIN
  -- El trigger lc_rep_replay ya reconoció un reenvío idéntico y vigente.
  IF NEW.status='linked' AND NEW.data->>'state'='pending' THEN RETURN NEW; END IF;
  SELECT a.rep_uuid INTO fiscal FROM public.lc_rep_applications a
    WHERE a.company_id=NEW.company_id AND a.source=NEW.source;
  IF NOT FOUND OR EXISTS (
    SELECT FROM public.lc_proposals p WHERE p.company_id=NEW.company_id AND p.kind='rep'
      AND p.source=NEW.source AND p.version>NEW.version
  ) THEN RETURN NEW; END IF;
  NEW.status:='blocked';
  NEW.reason:='REP ya vinculado ('||fiscal||'). El pago cambió o se dio de baja. Revisa en la Bóveda todas las aplicaciones antes de ajustar.';
  NEW.poliza_id:=NULL;
  NEW.previous_poliza_id:=NULL;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.lc_rep_review_change() FROM PUBLIC,anon,authenticated,service_role;
-- Tras lc_rep_replay y antes de track_lc_event, para que el acuse registre el estado final.
CREATE TRIGGER lc_rep_review_change BEFORE INSERT ON public.lc_proposals FOR EACH ROW
  WHEN (NEW.kind='rep' AND NEW.source LIKE 'supplier:%')
  EXECUTE FUNCTION public.lc_rep_review_change();
