-- Corregir ambos cotejos del puente sin modificar las migraciones anteriores.
DO $bank$
DECLARE
  src text := pg_get_functiondef('public.lc_historical_payment_guard()'::regprocedure);
BEGIN
  IF array_length(string_to_array(src,'^102([.]|$)'),1) <> 3 THEN
    RAISE EXCEPTION 'Revisar la versión de lc_historical_payment_guard';
  END IF;
  EXECUTE replace(src,'^102([.]|$)','^102([.-]|$)');
END $bank$;

-- La fecha de consulta pertenece al verificador, no al XML ni a la póliza.
CREATE TABLE public.sat_watch (
  doc text PRIMARY KEY REFERENCES public.cfdi_documents(id) ON DELETE CASCADE,
  company_id text NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  uuid text NOT NULL, checked_at timestamptz, verified text,
  due timestamptz NOT NULL DEFAULT now(), priority int NOT NULL DEFAULT 0,
  attempts int NOT NULL DEFAULT 0, lease uuid, lease_until timestamptz,
  last_error text, source text
);
CREATE INDEX sat_watch_due ON public.sat_watch(priority DESC,due);
CREATE INDEX sat_watch_company ON public.sat_watch(company_id,uuid);
CREATE TABLE public.sat_checks (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  company_id text NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  doc text NOT NULL, uuid text NOT NULL, checked_at timestamptz NOT NULL DEFAULT now(),
  previous_status text, status text NOT NULL, source text NOT NULL, poliza_id text
);
CREATE INDEX sat_checks_company ON public.sat_checks(company_id,checked_at DESC);
CREATE TABLE public.sat_meta_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id text NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  direction text NOT NULL CHECK (direction IN ('EMITIDOS','RECIBIDOS')),
  year int NOT NULL, due timestamptz NOT NULL DEFAULT now(),
  ticket text, packages text[], started_at timestamptz,
  attempts int NOT NULL DEFAULT 0, lease uuid, last_error text,
  UNIQUE(company_id,direction,year)
);
CREATE INDEX sat_meta_due ON public.sat_meta_jobs(due);
CREATE TABLE public.sat_throttle (
  id boolean PRIMARY KEY CHECK(id), next_slot timestamptz NOT NULL DEFAULT now(),
  errors int NOT NULL DEFAULT 0
);
INSERT INTO public.sat_throttle(id) VALUES(true);
ALTER TABLE public.sat_throttle ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sat_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sat_meta_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sat_watch ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sat_watch,public.sat_checks,public.sat_meta_jobs,public.sat_throttle FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.sat_checks TO authenticated;
CREATE POLICY sat_check_read ON public.sat_checks FOR SELECT TO authenticated
  USING(public.has_company_role(company_id,'CONTADOR'));
GRANT SELECT,UPDATE ON public.sat_meta_jobs TO service_role;

CREATE FUNCTION public.sat_enroll() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  yr int := extract(year from now() AT TIME ZONE 'America/Mexico_City');
BEGIN
  -- La autorización para usar la e.firma es la misma que para la descarga automática.
  INSERT INTO public.sat_meta_jobs(company_id,direction,year)
  SELECT DISTINCT d.company_id,CASE WHEN d.direction='EMITIDO' THEN 'EMITIDOS' ELSE 'RECIBIDOS' END,
    extract(year from d.fecha AT TIME ZONE 'UTC')::int
  FROM public.cfdi_documents d JOIN public.fiel_credentials f USING(company_id)
    JOIN public.companies c ON c.id=d.company_id
  WHERE f.auto_sync_enabled AND f.has_private_key AND (CASE WHEN pg_input_is_valid(f.valid_to::text,'timestamptz') THEN f.valid_to::timestamptz>now() ELSE false END)
    AND upper(trim(c.rfc))=upper(trim(f.rfc_titular)) AND NOT coalesce(d.is_foreign_no_cfdi,false)
    AND d.uuid ~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
    AND extract(year from d.fecha AT TIME ZONE 'UTC') BETWEEN 2004 AND yr
  ON CONFLICT DO NOTHING;

  INSERT INTO public.sat_watch(doc,company_id,uuid,due)
  SELECT d.id,d.company_id,upper(d.uuid),
    CASE WHEN j.id IS NOT NULL THEN now()+interval '6 hours' ELSE now() END
  FROM public.cfdi_documents d LEFT JOIN public.sat_meta_jobs j ON j.company_id=d.company_id
    AND j.direction=CASE WHEN d.direction='EMITIDO' THEN 'EMITIDOS' ELSE 'RECIBIDOS' END
    AND j.year=extract(year from d.fecha AT TIME ZONE 'UTC')
  WHERE NOT coalesce(d.is_foreign_no_cfdi,false)
    AND d.uuid ~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
    AND NOT EXISTS (SELECT FROM public.sat_watch w WHERE w.doc=d.id AND w.company_id=d.company_id AND w.uuid=upper(d.uuid))
  ON CONFLICT(doc) DO UPDATE SET company_id=excluded.company_id,uuid=excluded.uuid,
    due=now(),checked_at=NULL,verified=NULL,lease=NULL,lease_until=NULL,attempts=0
  WHERE (sat_watch.company_id,sat_watch.uuid) IS DISTINCT FROM (excluded.company_id,excluded.uuid);
END $$;

CREATE FUNCTION public.sat_claim_meta() RETURNS SETOF public.sat_meta_jobs
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  UPDATE public.sat_meta_jobs SET lease=gen_random_uuid(),due=now()+interval '2 minutes'
  WHERE id=(SELECT j.id FROM public.sat_meta_jobs j JOIN public.fiel_credentials f USING(company_id)
    JOIN public.companies c ON c.id=j.company_id
    WHERE j.due<=now() AND f.auto_sync_enabled AND f.has_private_key AND (CASE WHEN pg_input_is_valid(f.valid_to::text,'timestamptz') THEN f.valid_to::timestamptz>now() ELSE false END)
      AND upper(trim(c.rfc))=upper(trim(f.rfc_titular))
    ORDER BY j.due,j.id LIMIT 1 FOR UPDATE OF j SKIP LOCKED)
  RETURNING *;
$$;

-- Los metadatos sólo confirman coincidencias. Un cambio requiere ConsultaCFDI.
CREATE FUNCTION public.sat_apply_metadata(p_job uuid,p_lease uuid,p_rows jsonb)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j public.sat_meta_jobs; n int;
BEGIN
  SELECT * INTO STRICT j FROM public.sat_meta_jobs WHERE id=p_job AND lease=p_lease AND started_at IS NOT NULL FOR UPDATE;
  WITH rows AS (
    SELECT w.doc,d.status_sat,d.poliza_id,w.uuid,t.status,
      (d.status_sat IS DISTINCT FROM t.status OR coalesce(d.estatus_cancelacion,'') ~* 'proceso|pendiente'
        OR w.priority>=2) AS confirm
    FROM jsonb_to_recordset(p_rows) AS t(uuid text,status text)
    JOIN public.sat_watch w ON w.company_id=j.company_id AND w.uuid=t.uuid
    JOIN public.cfdi_documents d ON d.id=w.doc AND d.company_id=w.company_id AND upper(d.uuid)=w.uuid
    WHERE t.status IN ('VIGENTE','CANCELADO') AND NOT coalesce(d.is_foreign_no_cfdi,false)
      AND d.direction=CASE WHEN j.direction='EMITIDOS' THEN 'EMITIDO' ELSE 'RECIBIDO' END
      AND extract(year from d.fecha AT TIME ZONE 'UTC')=j.year
      AND (w.checked_at IS NULL OR w.checked_at<j.started_at) AND w.lease IS NULL
    FOR UPDATE OF w
  ), updated AS (
    UPDATE public.sat_watch w SET
      priority=CASE WHEN r.confirm THEN greatest(2,w.priority) ELSE 0 END,
      due=CASE WHEN r.confirm THEN least(w.due,now()) ELSE j.started_at+
        CASE WHEN j.year=extract(year from now() AT TIME ZONE 'America/Mexico_City') THEN interval '30 hours' ELSE interval '7 days 6 hours' END END,
      checked_at=CASE WHEN r.confirm THEN w.checked_at ELSE j.started_at END,
      verified=CASE WHEN r.confirm THEN w.verified ELSE r.status END,
      source=CASE WHEN r.confirm THEN w.source ELSE 'metadata' END,
      last_error=CASE WHEN r.confirm THEN w.last_error ELSE NULL END,
      attempts=CASE WHEN r.confirm THEN w.attempts ELSE 0 END
    FROM rows r WHERE w.doc=r.doc RETURNING w.*,r.confirm,r.poliza_id
  )
  INSERT INTO public.sat_checks(company_id,doc,uuid,previous_status,status,source,poliza_id,checked_at)
    SELECT company_id,doc,uuid,verified,verified,'metadata',poliza_id,checked_at FROM updated WHERE NOT confirm;
  GET DIAGNOSTICS n=ROW_COUNT;
  RETURN n;
END $$;

CREATE FUNCTION public.sat_claim_check() RETURNS TABLE (
  doc text, company_id text, uuid text, lease uuid, emisor text, receptor text,
  total numeric, tipo text, xml_raw text
) LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w public.sat_watch;
BEGIN
  IF NOT EXISTS (SELECT FROM public.sat_throttle t WHERE t.next_slot<=clock_timestamp() FOR UPDATE SKIP LOCKED) THEN RETURN; END IF;
  SELECT q.* INTO w FROM public.sat_watch q
    JOIN public.cfdi_documents d ON d.id=q.doc AND d.company_id=q.company_id AND upper(d.uuid)=q.uuid
    WHERE q.due<=now() AND coalesce(q.lease_until,'-infinity')<=now() AND NOT coalesce(d.is_foreign_no_cfdi,false)
    ORDER BY q.priority DESC,q.due,q.doc LIMIT 1 FOR UPDATE OF q SKIP LOCKED;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE public.sat_throttle SET next_slot=clock_timestamp()+interval '1 second';
  UPDATE public.sat_watch q SET lease=gen_random_uuid(),lease_until=now()+interval '90 seconds'
    WHERE q.doc=w.doc RETURNING q.* INTO w;
  RETURN QUERY SELECT d.id,d.company_id,w.uuid,w.lease,d.emisor_rfc,d.receptor_rfc,d.total,d.tipo_comprobante,d.xml_raw
    FROM public.cfdi_documents d WHERE d.id=w.doc AND d.company_id=w.company_id AND upper(d.uuid)=w.uuid;
END $$;

CREATE FUNCTION public.sat_finish_check(p_doc text,p_company text,p_lease uuid,p_result jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  w public.sat_watch; d public.cfdi_documents;
  val text:=p_result->>'status'; err text:=p_result->>'error';
  pending boolean:=coalesce(p_result->>'cancellation','') ~* 'proceso|pendiente';
BEGIN
  SELECT * INTO w FROM public.sat_watch WHERE doc=p_doc AND company_id=p_company AND lease=p_lease AND lease_until>=now() FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF val IS NULL OR val NOT IN ('VIGENTE','CANCELADO') THEN
    UPDATE public.sat_watch SET attempts=attempts+1,lease=NULL,lease_until=NULL,
      due=now()+interval '1 minute' * least(360,2^least(9,attempts+1)),
      last_error=CASE WHEN err IN ('timeout','saturated','transport','invalid') THEN err ELSE 'inconclusive' END
      WHERE doc=w.doc;
    UPDATE public.sat_throttle SET errors=errors+1,
      next_slot=CASE WHEN err='saturated' OR (errors>=2 AND err IN ('timeout','transport'))
        THEN greatest(next_slot,now()+interval '15 minutes') ELSE next_slot END;
    RETURN false;
  END IF;
  SELECT * INTO STRICT d FROM public.cfdi_documents WHERE id=w.doc AND company_id=w.company_id
    AND upper(uuid)=w.uuid AND NOT coalesce(is_foreign_no_cfdi,false) FOR UPDATE;
  IF (d.status_sat,d.es_cancelable,d.estatus_cancelacion) IS DISTINCT FROM
      (val,p_result->>'cancelable',p_result->>'cancellation') THEN
    PERFORM public.sync_cfdi_sat_external_status(w.company_id,w.doc,val,d.validacion_efos,
      p_result->>'cancelable',p_result->>'cancellation');
  END IF;
  UPDATE public.sat_watch SET attempts=0,lease=NULL,lease_until=NULL,last_error=NULL,checked_at=now(),verified=val,
    source='uuid',priority=CASE WHEN pending THEN 1 ELSE 0 END,
    due=now()+CASE WHEN pending THEN interval '6 hours'
      WHEN extract(year from d.fecha AT TIME ZONE 'UTC')<extract(year from now() AT TIME ZONE 'America/Mexico_City')
        THEN interval '7 days' ELSE interval '24 hours' END WHERE doc=w.doc;
  INSERT INTO public.sat_checks(company_id,doc,uuid,previous_status,status,source,poliza_id)
    VALUES(w.company_id,w.doc,w.uuid,d.status_sat,val,'uuid',d.poliza_id);
  UPDATE public.sat_throttle SET errors=0;
  RETURN true;
END $$;

-- El mes efectivo de un REP se determina por FechaPago. Una reapertura nunca se bloquea.
CREATE FUNCTION public.sat_close_pending(p_company text,p_year int,p_month int)
RETURNS TABLE(doc text,uuid text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT d.id,upper(d.uuid) FROM public.cfdi_documents d
    LEFT JOIN public.sat_watch w ON w.doc=d.id AND w.company_id=d.company_id AND w.uuid=upper(d.uuid)
  WHERE d.company_id=p_company AND NOT coalesce(d.is_foreign_no_cfdi,false)
    AND d.uuid ~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
    AND public.cfdi_fecha_candado(d.tipo_comprobante,d.fecha_pago,d.fecha,d.xml_raw)
      BETWEEN make_date(p_year,CASE WHEN p_month=13 THEN 1 ELSE p_month END,1)
        AND CASE WHEN p_month=13 THEN make_date(p_year,12,31)
          ELSE (make_date(p_year,p_month,1)+interval '1 month - 1 day')::date END
    AND (w.checked_at IS NULL OR w.checked_at<now()-interval '24 hours' OR w.priority>=2
      OR w.verified IS DISTINCT FROM d.status_sat OR w.last_error IS NOT NULL
      OR (w.priority=1 AND w.due<=now()));
$$;

CREATE FUNCTION public.sat_prepare_close(p_company text,p_year int,p_month int) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE n int;
BEGIN
  IF NOT coalesce(public.has_company_role(p_company,'CONTADOR'),false) THEN RAISE insufficient_privilege; END IF;
  INSERT INTO public.sat_watch(doc,company_id,uuid,priority)
    SELECT s.doc,p_company,s.uuid,3 FROM public.sat_close_pending(p_company,p_year,p_month) s
    ON CONFLICT(doc) DO UPDATE SET priority=3,
    due=CASE WHEN sat_watch.attempts=0 THEN least(now(),sat_watch.due) ELSE sat_watch.due END
    WHERE sat_watch.company_id=excluded.company_id;
  GET DIAGNOSTICS n=ROW_COUNT;
  RETURN n;
END $$;
CREATE FUNCTION public.sat_guard_close() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NEW.is_locked AND (TG_OP='INSERT' OR OLD.is_locked IS NOT TRUE OR
    (NEW.company_id,NEW.ejercicio,NEW.periodo) IS DISTINCT FROM (OLD.company_id,OLD.ejercicio,OLD.periodo)) AND
    EXISTS(SELECT FROM public.sat_close_pending(NEW.company_id,NEW.ejercicio,NEW.periodo)) THEN
      RAISE EXCEPTION 'Falta verificar CFDI ante el SAT. Solicita la revisión y vuelve a intentar el cierre.';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER verify_sat_close AFTER INSERT OR UPDATE ON public.period_locks
  FOR EACH ROW EXECUTE FUNCTION public.sat_guard_close();

REVOKE ALL ON FUNCTION public.sat_prepare_close(text,int,int) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.sat_prepare_close(text,int,int) TO authenticated;

-- Reutilizar la URL y la autenticación instaladas del worker, sin copiar claves al cron.
CREATE FUNCTION public.sat_dispatch_watch() RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE secret text; endpoint text;
BEGIN
  IF extract(minute from now())::int % 15=0 THEN PERFORM public.sat_enroll(); END IF;
  IF NOT EXISTS(SELECT FROM public.sat_watch w JOIN public.sat_throttle t ON t.next_slot<=now()
                JOIN public.cfdi_documents d ON d.id=w.doc AND d.company_id=w.company_id AND upper(d.uuid)=w.uuid
                WHERE w.due<=now() AND coalesce(w.lease_until,'-infinity')<=now() AND NOT coalesce(d.is_foreign_no_cfdi,false))
     AND NOT EXISTS(SELECT FROM public.sat_meta_jobs j JOIN public.fiel_credentials f USING(company_id)
                    JOIN public.companies c ON c.id=j.company_id
                    WHERE upper(trim(c.rfc))=upper(trim(f.rfc_titular)) AND j.due<=now() AND f.auto_sync_enabled AND f.has_private_key AND (CASE WHEN pg_input_is_valid(f.valid_to::text,'timestamptz') THEN f.valid_to::timestamptz>now() ELSE false END)) THEN RETURN NULL; END IF;
  SELECT decrypted_secret INTO secret FROM vault.decrypted_secrets WHERE name='sat_cron_secret' LIMIT 1;
  IF nullif(trim(secret),'') IS NULL THEN RETURN NULL; END IF;
  endpoint:=substring(pg_get_functiondef('public.trigger_sat_sync_cron()'::regprocedure)
    FROM '(https://[a-z0-9]+[.]supabase[.]co/functions/v1/sat-soap-sync)');
  IF endpoint IS NULL THEN RAISE EXCEPTION 'Configura la URL del worker SAT'; END IF;
  RETURN net.http_post(url:=endpoint,headers:=jsonb_build_object('Content-Type','application/json','x-sat-cron-secret',secret),
    body:='{"action":"cron-revalidate"}'::jsonb,timeout_milliseconds:=60000);
END $$;
REVOKE ALL ON FUNCTION public.sat_enroll(),public.sat_dispatch_watch(),public.sat_close_pending(text,int,int),
  public.sat_guard_close(),public.sat_claim_meta(),public.sat_apply_metadata(uuid,uuid,jsonb),
  public.sat_claim_check(),public.sat_finish_check(text,text,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.sat_claim_meta(),public.sat_apply_metadata(uuid,uuid,jsonb),
  public.sat_claim_check(),public.sat_finish_check(text,text,uuid,jsonb) TO service_role;
SELECT cron.schedule('librepaq-sat-revalidate','* * * * *','SELECT public.sat_dispatch_watch();');
NOTIFY pgrst,'reload schema';
