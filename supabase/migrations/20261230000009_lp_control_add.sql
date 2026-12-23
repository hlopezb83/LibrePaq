-- La consulta manual comparte el control de cierre sólo en las empresas en alcance.
-- Registrar primero el intento impide usar una vigencia anterior si falla la red o la escritura.
CREATE FUNCTION public.sat_prepare_manual(p_company text,p_doc text,p_uuid text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE ticket uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'SAT_ACCESS'; END IF;
  IF NOT EXISTS (SELECT FROM public.cfdi_documents d WHERE d.id=p_doc AND d.company_id=p_company
      AND upper(d.uuid)=p_uuid AND NOT coalesce(d.is_foreign_no_cfdi,false)
      AND p_uuid ~ '^[A-F0-9]{8}(-[A-F0-9]{4}){3}-[A-F0-9]{12}$') THEN
    RAISE EXCEPTION 'SAT_DOC';
  END IF;
  IF NOT public.sat_in_scope(p_company) THEN RETURN 'manual'; END IF;
  INSERT INTO public.sat_watch AS w(doc,company_id,uuid,priority,lease,lease_until,last_error,due)
    VALUES(p_doc,p_company,p_uuid,2,gen_random_uuid(),now()+interval '90 seconds','inconclusive',now())
    ON CONFLICT(doc) DO UPDATE SET priority=greatest(w.priority,2),lease=excluded.lease,
      lease_until=excluded.lease_until,last_error='inconclusive',due=now()
    WHERE w.company_id=p_company AND w.uuid=p_uuid AND coalesce(w.lease_until,'-infinity')<=now()
    RETURNING lease INTO ticket;
  IF ticket IS NULL THEN RAISE EXCEPTION 'SAT_IN_PROGRESS'; END IF;
  RETURN ticket::text;
END $$;

CREATE FUNCTION public.sat_confirm_manual(p_company text,p_doc text,p_uuid text,p_ticket text,p_result jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  d public.cfdi_documents;
  answer jsonb;
  val text:=p_result->>'status';
  pending boolean:=coalesce(p_result->>'cancellation','') ~* 'proceso|pendiente';
  scoped boolean:=public.sat_in_scope(p_company);
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'SAT_ACCESS'; END IF;
  IF val IS NULL OR val NOT IN ('VIGENTE','CANCELADO') OR coalesce(p_result->>'code','') !~ '^S[[:space:]]*-' THEN
    RAISE EXCEPTION 'SAT_RESPONSE';
  END IF;
  IF scoped THEN
    PERFORM FROM public.sat_watch w WHERE w.company_id=p_company AND w.doc=p_doc
      AND w.uuid=p_uuid AND w.lease::text=p_ticket AND w.lease_until>now() FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'SAT_ATTEMPT'; END IF;
  ELSIF p_ticket IS DISTINCT FROM 'manual' THEN
    RAISE EXCEPTION 'SAT_SCOPE';
  END IF;
  SELECT * INTO STRICT d FROM public.cfdi_documents WHERE id=p_doc AND company_id=p_company
    AND upper(uuid)=p_uuid AND NOT coalesce(is_foreign_no_cfdi,false) FOR UPDATE;
  answer:=public.sync_cfdi_sat_external_status(p_company,p_doc,val,
    coalesce(p_result->>'efos',d.validacion_efos),p_result->>'cancelable',p_result->>'cancellation');
  IF answer->>'id' IS DISTINCT FROM p_doc OR answer->>'updated' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'SAT_NOT_SAVED';
  END IF;
  IF scoped THEN
    UPDATE public.sat_watch SET checked_at=now(),verified=val,source='manual',attempts=0,
      lease=NULL,lease_until=NULL,last_error=NULL,priority=CASE WHEN pending THEN 1 ELSE 0 END,
      due=now()+CASE WHEN pending THEN interval '6 hours' ELSE interval '24 hours' END
      WHERE doc=p_doc AND company_id=p_company AND lease::text=p_ticket;
    IF NOT FOUND THEN RAISE EXCEPTION 'SAT_ATTEMPT'; END IF;
  END IF;
  -- El comprobante conserva su validación manual. Sólo los pilotos registran historial adicional.
  IF scoped OR EXISTS (SELECT FROM public.erp27_pilot p WHERE p.company_id=p_company) THEN
    INSERT INTO public.sat_checks(company_id,doc,uuid,previous_status,status,source,poliza_id)
      VALUES(p_company,p_doc,p_uuid,d.status_sat,val,'manual',d.poliza_id);
  END IF;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.sat_prepare_manual(text,text,text),
  public.sat_confirm_manual(text,text,text,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.sat_prepare_manual(text,text,text),
  public.sat_confirm_manual(text,text,text,text,jsonb) TO service_role;
