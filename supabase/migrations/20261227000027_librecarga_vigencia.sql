-- Un cambio de RFC no revoca la credencial en LibreCarga. Validar nuevamente
-- después de Edge y bloquear siempre primero la empresa y después el vínculo,
-- en el mismo orden que la desactivación del cliente.
CREATE FUNCTION public.lc_lock_delivery(p_hash text,p_org uuid)
RETURNS public.lc_links LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE current_rfc text; link public.lc_links;
BEGIN
  SELECT upper(trim(c.rfc)) INTO current_rfc FROM public.companies c
    JOIN public.lc_links l ON l.company_id=c.id
    WHERE l.token_hash=p_hash AND l.org_id=p_org AND l.active AND c.librecarga_enabled
    FOR SHARE OF c;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_NOT_CONNECTED'; END IF;
  SELECT * INTO link FROM public.lc_links
    WHERE token_hash=p_hash AND org_id=p_org AND active FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_NOT_CONNECTED'; END IF;
  IF current_rfc IS DISTINCT FROM link.rfc THEN RAISE EXCEPTION 'LC_RFC_CHANGED'; END IF;
  RETURN link;
END $$;
REVOKE ALL ON FUNCTION public.lc_lock_delivery(text,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Las actualizaciones de métricas o de suspensión no cambian la identidad ni
-- activan enlaces. Evitar que vuelvan a bloquear la empresa en orden inverso.
DROP TRIGGER lc_link_enabled ON public.lc_links;
CREATE TRIGGER lc_link_enabled BEFORE INSERT OR UPDATE OF active,company_id,token_hash ON public.lc_links
  FOR EACH ROW WHEN (NEW.active) EXECUTE FUNCTION public.lc_require_enabled();

CREATE OR REPLACE FUNCTION public.lc_receive(p_hash text,p_event jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE link public.lc_links;
BEGIN
  link:=public.lc_lock_delivery(p_hash,(p_event->>'org')::uuid);
  IF link.receive_suspended THEN RAISE EXCEPTION 'LC_SUSPENDED'; END IF;
  RETURN public.lc_receive_before_suspension(p_hash,p_event);
END $$;

CREATE OR REPLACE FUNCTION public.lc_status(p_hash text,p_org uuid,p_paused boolean,p_suspended boolean,
  p_queued integer,p_failed integer,p_success timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE link public.lc_links; counts public.lc_inbox_counts;
BEGIN
  IF p_paused IS NULL OR p_suspended IS NULL OR p_queued IS NULL OR p_failed IS NULL OR
    p_queued<0 OR p_failed<0 OR NOT isfinite(p_success) THEN RAISE EXCEPTION 'LC_INVALID_REQUEST'; END IF;
  link:=public.lc_lock_delivery(p_hash,p_org);
  UPDATE public.lc_links SET source_paused=p_paused,source_suspended=p_suspended,
    source_queued=p_queued,source_failed=p_failed,last_contact_at=clock_timestamp(),
    source_success_at=greatest(source_success_at,p_success)
    WHERE company_id=link.company_id;
  SELECT * INTO counts FROM public.lc_inbox_counts WHERE company_id=link.company_id;
  RETURN jsonb_build_object('suspended',link.receive_suspended,'pending',coalesce(counts.pending,0),
    'blocked',coalesce(counts.blocked,0),'rejected',coalesce(counts.rejected,0));
END $$;

-- Una solicitud de baja en tránsito sólo corresponde a su credencial original.
-- Es válida incluso si cambió el RFC, para poder finalizar el acceso.
CREATE FUNCTION public.lc_remote_revoke(p_company text,p_hash text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM 1 FROM public.companies WHERE id=p_company FOR UPDATE;
  PERFORM 1 FROM public.lc_links WHERE company_id=p_company AND token_hash=p_hash AND active FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_NOT_CONNECTED'; END IF;
  PERFORM public.lc_revoke(p_company);
END $$;
REVOKE ALL ON FUNCTION public.lc_remote_revoke(text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.lc_remote_revoke(text,text) TO service_role;
REVOKE EXECUTE ON FUNCTION public.lc_revoke(text) FROM service_role;
NOTIFY pgrst,'reload schema';
