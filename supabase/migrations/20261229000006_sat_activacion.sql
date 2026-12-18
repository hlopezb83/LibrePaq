-- La instalación conserva el comportamiento previo salvo que el operador elija un piloto.
-- Una pausa de cron nunca omite el control de cierre de empresas ya habilitadas.
ALTER TABLE public.sat_throttle ADD COLUMN rollout_all boolean NOT NULL DEFAULT true;
CREATE TABLE public.sat_pilot (
  company_id text PRIMARY KEY REFERENCES public.companies(id) ON DELETE CASCADE
);
ALTER TABLE public.sat_pilot ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sat_pilot FROM PUBLIC,anon,authenticated,service_role;
REVOKE UPDATE ON public.sat_throttle FROM service_role;

CREATE FUNCTION public.sat_in_scope(p_company text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT coalesce((SELECT rollout_all FROM public.sat_throttle WHERE id),true)
      OR EXISTS(SELECT FROM public.sat_pilot WHERE company_id=p_company);
$$;
REVOKE ALL ON FUNCTION public.sat_in_scope(text) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.sat_enroll() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  yr int := extract(year from now() AT TIME ZONE 'America/Mexico_City');
BEGIN
  -- La autorización para usar la e.firma es la misma que para la descarga automática.
  INSERT INTO public.sat_meta_jobs(company_id,direction,year)
  SELECT DISTINCT d.company_id,CASE WHEN d.direction='EMITIDO' THEN 'EMITIDOS' ELSE 'RECIBIDOS' END,
    extract(year from d.fecha AT TIME ZONE 'UTC')::int
  FROM public.cfdi_documents d JOIN public.fiel_credentials f USING(company_id)
    JOIN public.companies c ON c.id=d.company_id
  WHERE public.sat_in_scope(d.company_id) AND f.auto_sync_enabled AND f.has_private_key AND (CASE WHEN pg_input_is_valid(f.valid_to::text,'timestamptz') THEN f.valid_to::timestamptz>now() ELSE false END)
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
  WHERE public.sat_in_scope(d.company_id) AND NOT coalesce(d.is_foreign_no_cfdi,false)
    AND d.uuid ~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
    AND NOT EXISTS (SELECT FROM public.sat_watch w WHERE w.doc=d.id AND w.company_id=d.company_id AND w.uuid=upper(d.uuid))
  ON CONFLICT(doc) DO UPDATE SET company_id=excluded.company_id,uuid=excluded.uuid,
    due=now(),checked_at=NULL,verified=NULL,lease=NULL,lease_until=NULL,attempts=0
  WHERE (sat_watch.company_id,sat_watch.uuid) IS DISTINCT FROM (excluded.company_id,excluded.uuid);
END $$;

CREATE OR REPLACE FUNCTION public.sat_close_pending(p_company text,p_year int,p_month int)
RETURNS TABLE(doc text,uuid text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT d.id,upper(d.uuid) FROM public.cfdi_documents d
    LEFT JOIN public.sat_watch w ON w.doc=d.id AND w.company_id=d.company_id AND w.uuid=upper(d.uuid)
  WHERE public.sat_in_scope(p_company) AND d.company_id=p_company AND NOT coalesce(d.is_foreign_no_cfdi,false)
    AND d.uuid ~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
    AND public.cfdi_fecha_candado(d.tipo_comprobante,d.fecha_pago,d.fecha,d.xml_raw)
      BETWEEN make_date(p_year,CASE WHEN p_month=13 THEN 1 ELSE p_month END,1)
        AND CASE WHEN p_month=13 THEN make_date(p_year,12,31)
          ELSE (make_date(p_year,p_month,1)+interval '1 month - 1 day')::date END
    AND (w.checked_at IS NULL OR w.checked_at<now()-interval '24 hours' OR w.priority>=2
      OR w.verified IS DISTINCT FROM d.status_sat OR w.last_error IS NOT NULL
      OR (w.priority=1 AND w.due<=now()));
$$;
