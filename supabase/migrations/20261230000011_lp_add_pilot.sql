-- La aprobación humana de altas ADD se activa por empresa, independientemente de la vigilancia programada SAT.
-- Las pólizas ya guardadas y el flujo de las empresas ajenas al piloto conservan su estado.
CREATE OR REPLACE FUNCTION public.add_guard_review() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF TG_OP='UPDATE' AND OLD.company_id IS DISTINCT FROM NEW.company_id
    AND (OLD.origin='ADD_AUTO' OR NEW.origin='ADD_AUTO')
    AND EXISTS(SELECT FROM public.erp27_pilot p WHERE p.company_id IN (OLD.company_id,NEW.company_id))
    THEN RAISE EXCEPTION 'ADD_COMPANY'; END IF;
  IF NOT EXISTS(SELECT FROM public.erp27_pilot p WHERE p.company_id=NEW.company_id) THEN RETURN NEW; END IF;
  IF TG_OP='INSERT' THEN
    IF NEW.origin='ADD_AUTO' THEN
      NEW.review_status:='BORRADOR';
      NEW.reviewed_by:=NULL; NEW.reviewed_at:=NULL;
      NEW.approved_by:=NULL; NEW.approved_at:=NULL;
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.origin IS DISTINCT FROM 'ADD_AUTO' AND NEW.origin IS DISTINCT FROM 'ADD_AUTO' THEN RETURN NEW; END IF;
  IF OLD.origin IS DISTINCT FROM NEW.origin THEN RAISE EXCEPTION 'ADD_ORIGIN'; END IF;
  IF NEW.review_status='APROBADA' AND OLD.review_status IS DISTINCT FROM 'APROBADA' THEN
    IF auth.uid() IS NULL OR public.has_company_role(NEW.company_id,'CONTADOR') IS NOT TRUE
      OR public.is_period_locked(NEW.company_id,NEW.ejercicio,NEW.periodo) THEN
      RAISE EXCEPTION 'ADD_APPROVAL';
    END IF;
    IF EXISTS (SELECT FROM public.cfdi_documents d LEFT JOIN public.sat_watch w
      ON w.doc=d.id AND w.company_id=d.company_id AND w.uuid=upper(d.uuid)
      WHERE d.company_id=NEW.company_id AND d.poliza_id=NEW.id AND NOT coalesce(d.is_foreign_no_cfdi,false)
        AND (d.status_sat IS DISTINCT FROM 'VIGENTE' OR (public.sat_in_scope(d.company_id) AND
          (w.checked_at IS NULL OR w.checked_at<now()-interval '24 hours' OR w.priority>0
            OR w.verified IS DISTINCT FROM d.status_sat OR w.last_error IS NOT NULL)))) THEN
      RAISE EXCEPTION 'Verifica la vigencia de los CFDI de la póliza antes de aprobar.';
    END IF;
    NEW.approved_by:=auth.uid()::text;
    NEW.approved_at:=now();
  ELSIF NEW.review_status IS DISTINCT FROM 'APROBADA' THEN
    NEW.approved_by:=NULL; NEW.approved_at:=NULL;
  ELSE
    NEW.approved_by:=OLD.approved_by; NEW.approved_at:=OLD.approved_at;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.add_guard_review() FROM PUBLIC,anon,authenticated,service_role;

DROP TRIGGER add_guard_review ON public.polizas;
CREATE TRIGGER add_guard_review BEFORE INSERT OR UPDATE OF company_id,origin,review_status,approved_by,approved_at
ON public.polizas FOR EACH ROW EXECUTE FUNCTION public.add_guard_review();
