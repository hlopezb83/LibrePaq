-- AF-05, AF-06, AF-08. La identidad del movimiento original queda separada
-- de la de su baja. Ninguna de las dos decisiones crea un asiento sin revisión.
ALTER TABLE public.lc_proposals ADD COLUMN paired_event uuid REFERENCES public.lc_proposals(id),
  ADD COLUMN recovery_id uuid;
CREATE INDEX lc_paired_event ON public.lc_proposals(company_id,paired_event) WHERE paired_event IS NOT NULL;

CREATE FUNCTION public.lc_refresh_pending() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  -- El mismo bloqueo de vínculo lo toman el receptor y la aprobación.
  UPDATE public.lc_proposals SET status='superseded',reason='Revinculación. Esperando la versión actual de LibreCarga.'
    WHERE company_id=NEW.company_id AND status IN ('pending','blocked');
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.lc_refresh_pending() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER lc_refresh_pending AFTER UPDATE OF active ON public.lc_links
FOR EACH ROW WHEN (NEW.active AND NOT OLD.active) EXECUTE FUNCTION public.lc_refresh_pending();

CREATE FUNCTION public.lc_resolve_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  original jsonb:=NEW.data->'priorMovement';
  posted text;
  first_day date;
  last_day date;
  prior_source text:='prior:'||NEW.source;
  previous public.lc_proposals;
BEGIN
  NEW.recovery_id:=nullif(current_setting('librecarga.recovery_id',true),'')::uuid;
  IF NEW.status='superseded' OR NEW.source LIKE 'prior:%' THEN RETURN NEW; END IF;
  IF NEW.status='pending' AND NEW.data->>'state'='active' AND NEW.previous_poliza_id IS NOT NULL
     AND EXISTS (SELECT FROM public.lc_proposals x WHERE x.company_id=NEW.company_id AND x.source=NEW.source
       AND x.kind=NEW.kind AND x.digest=NEW.digest AND x.status IN ('approved','linked')
       AND x.poliza_id=NEW.previous_poliza_id AND x.data->>'state'='active'
       AND public.lc_posted(x.company_id,x.poliza_id,x.data->>'uuid')) THEN
    NEW.status:='linked'; NEW.poliza_id:=NEW.previous_poliza_id; NEW.previous_poliza_id:=NULL;
    NEW.reason:='Contenido idéntico a la póliza vigente';
  END IF;
  IF NEW.data->>'state' IS DISTINCT FROM 'cancelled' OR NEW.previous_poliza_id IS NOT NULL
    OR NEW.status<>'linked' OR NEW.poliza_id IS NOT NULL OR NEW.source LIKE 'opening:%'
    OR NEW.reason IS DISTINCT FROM 'Cancelación sin póliza activa' THEN RETURN NEW; END IF;
  first_day:=(NEW.data->>'date')::date;
  last_day:=(NEW.data->>'cancelledOn')::date;
  IF last_day IS NULL OR date_trunc('month',first_day)>=date_trunc('month',last_day)
    OR first_day<(SELECT cutoff FROM public.lc_links WHERE company_id=NEW.company_id) THEN RETURN NEW; END IF;
  SELECT * INTO previous FROM public.lc_proposals WHERE company_id=NEW.company_id
    AND kind=NEW.kind AND source=NEW.source AND version<NEW.version AND status='approved'
    AND data->>'state'='cancelled' ORDER BY version DESC LIMIT 1;
  IF FOUND AND previous.digest=NEW.digest THEN
    NEW.poliza_id:=previous.poliza_id; NEW.reason:='Baja ya contabilizada'; RETURN NEW;
  END IF;
  NEW.status:='blocked'; NEW.reason:='Revisa el alta y la baja en períodos distintos. Falta evidencia del movimiento original.';
  IF NEW.kind NOT IN ('transfer','advance') OR NEW.data->>'issue' IS NOT NULL THEN RETURN NEW; END IF;
  IF public.is_period_locked(NEW.company_id,extract(year FROM first_day)::int,extract(month FROM first_day)::int)
    OR public.is_period_locked(NEW.company_id,extract(year FROM last_day)::int,extract(month FROM last_day)::int) THEN
    NEW.reason:='El alta o la baja corresponde a un período cerrado. Requiere revisión contable.'; RETURN NEW;
  END IF;
  SELECT x.poliza_id INTO posted FROM public.lc_proposals x WHERE x.company_id=NEW.company_id
    AND x.kind=NEW.kind AND x.source=prior_source AND x.status='approved'
    AND public.lc_posted(x.company_id,x.poliza_id,NULL) ORDER BY x.version DESC LIMIT 1;
  IF posted IS NOT NULL THEN
    NEW.status:='pending'; NEW.previous_poliza_id:=posted; NEW.reason:='Revisa la reversión del alta aprobada.'; RETURN NEW;
  END IF;
  IF original IS NULL OR original->>'state' IS DISTINCT FROM 'active' OR original->>'issue' IS NOT NULL
    OR original->>'bankId' IS NULL OR coalesce((original->>'amount')::numeric,0)<=0
    OR coalesce((original->>'rate')::numeric,0)<=0
    OR original-'state' IS DISTINCT FROM NEW.data-ARRAY['state','cancelledOn','priorMovement']
    OR (NEW.kind='transfer' AND original->>'targetBankId' IS NULL) THEN RETURN NEW; END IF;
  NEW.paired_event:=gen_random_uuid();
  INSERT INTO public.lc_proposals(id,company_id,kind,source,version,digest,data,status,reason)
    VALUES(NEW.paired_event,NEW.company_id,NEW.kind,prior_source,NEW.version,
      encode(sha256(convert_to(original::text,'UTF8')),'hex'),original,'pending',
      'Alta pendiente de reversión al '||last_day::text);
  NEW.reason:='Aprueba primero el alta del '||first_day::text||' para revisar la reversión.';
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.lc_resolve_history() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER resolve_lc_history BEFORE INSERT ON public.lc_proposals FOR EACH ROW
EXECUTE FUNCTION public.lc_resolve_history();

CREATE FUNCTION public.lc_follow_paired() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NEW.source LIKE 'prior:%' AND NEW.status IN ('approved','rejected') THEN
    UPDATE public.lc_proposals SET
      previous_poliza_id=NEW.poliza_id,
      status=CASE WHEN NEW.status='approved' THEN 'pending' ELSE 'blocked' END,
      reason=CASE WHEN NEW.status='approved' THEN 'Alta aprobada. Revisa su reversión.'
        ELSE 'Se rechazó el alta. Revisa ambos períodos.' END
      WHERE company_id=NEW.company_id AND paired_event=NEW.id AND status='blocked';
    IF NOT FOUND THEN RAISE EXCEPTION 'LC_OUTDATED'; END IF;
  ELSIF NEW.paired_event IS NOT NULL AND NEW.status IN ('superseded','rejected') THEN
    UPDATE public.lc_proposals SET status='superseded' WHERE company_id=NEW.company_id
      AND id=NEW.paired_event AND status='pending';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.lc_follow_paired() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER lc_follow_paired AFTER UPDATE OF status ON public.lc_proposals
FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION public.lc_follow_paired();

ALTER FUNCTION public.lc_receive(text,jsonb) RENAME TO lc_receive_before_recovery;
REVOKE ALL ON FUNCTION public.lc_receive_before_recovery(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.lc_receive(p_hash text,p_event jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
  IF p_event->>'source' LIKE 'prior:%' THEN RAISE EXCEPTION 'LC_INVALID_EVENT'; END IF;
  PERFORM set_config('librecarga.recovery_id',coalesce(p_event->>'recoveryId',''),true);
  result:=public.lc_receive_before_recovery(p_hash,p_event);
  PERFORM set_config('librecarga.recovery_id','',true);
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.lc_receive(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.lc_receive(text,jsonb) TO service_role;
NOTIFY pgrst,'reload schema';
