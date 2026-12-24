-- Un CFDI sellado sigue siendo evidencia del cierre. No sustituir sus datos
-- por los de una consulta posterior. Sólo el verificador puede registrar
-- incidencias y su resolución tras otra consulta individual al SAT.
CREATE TABLE public.rebuild_sat_observations (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  company_id text NOT NULL, fiscal_year integer NOT NULL,
  doc text NOT NULL, uuid text NOT NULL, checked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  source text NOT NULL CHECK (source IN ('manual','uuid')),
  status text NOT NULL CHECK (status IN ('VIGENTE','CANCELADO')),
  pending boolean NOT NULL
);
CREATE INDEX rebuild_sat_by_document ON public.rebuild_sat_observations(doc,id DESC);
CREATE INDEX rebuild_sat_by_year ON public.rebuild_sat_observations(company_id,fiscal_year);
ALTER TABLE public.rebuild_sat_observations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rebuild_sat_observations,public.rebuild_sat_observations_id_seq
  FROM PUBLIC,anon,authenticated,authenticator,service_role;
CREATE TRIGGER rebuild_sat_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public.rebuild_sat_observations
  FOR EACH STATEMENT EXECUTE FUNCTION public.rebuild_next_guard();

CREATE FUNCTION public.rebuild_doc_sealed(d public.cfdi_documents)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS(SELECT FROM public.rebuild_next_origin(d.company_id,extract(year FROM public.rebuild_doc_day(d))::int+1))
   OR EXISTS(SELECT FROM public.rebuild_runs r JOIN public.rebuild_post_events e ON e.run_id=r.id
     WHERE r.company_id=d.company_id AND r.fiscal_year=extract(year FROM public.rebuild_doc_day(d))
       AND e.step='approve' AND e.detail ? 'valuation')
$$;

-- La verificación y el trigger usan el mismo criterio. La ruta de escritura
-- del documento sigue cerrada para todos, incluso para el verificador.
CREATE OR REPLACE FUNCTION public.rebuild_sealed_documents() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP<>'INSERT' AND public.rebuild_doc_sealed(OLD) THEN
   RAISE EXCEPTION 'El ejercicio de origen ya está valuado o cerrado.' USING ERRCODE='55000';
 END IF;
 IF TG_OP<>'DELETE' AND public.rebuild_doc_sealed(NEW) THEN
   RAISE EXCEPTION 'El ejercicio de destino ya está valuado o cerrado.' USING ERRCODE='55000';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.rebuild_cancel_flag(state_a text,state_b text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT coalesce(state_a,'') ~* '(proceso|pendiente|cancelad[ao])'
     OR coalesce(state_b,'') ~* '(proceso|pendiente|cancelad[ao])'
$$;

-- El llamador ya comprobó la empresa, el ticket y el UUID y bloqueó el CFDI.
-- Un resultado no concluyente nunca llega aquí. Un aviso sólo se retira
-- con una respuesta vigente sin cancelación pendiente. No crear alertas
-- periódicas cuando la respuesta coincide con la anterior.
CREATE FUNCTION public.rebuild_observe_sealed(d public.cfdi_documents,answer jsonb,channel text)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
DECLARE prior public.rebuild_sat_observations; val text:=answer->>'status'; waiting boolean;
BEGIN
 IF NOT public.rebuild_doc_sealed(d) THEN RETURN false; END IF;
 IF auth.role() IS DISTINCT FROM 'service_role' OR d.is_foreign_no_cfdi IS TRUE
    OR val IS NULL OR val NOT IN ('VIGENTE','CANCELADO') THEN RAISE insufficient_privilege; END IF;
 waiting:=val='VIGENTE' AND public.rebuild_cancel_flag(answer->>'cancellation',NULL);
 SELECT * INTO prior FROM public.rebuild_sat_observations a WHERE a.doc=d.id ORDER BY a.id DESC LIMIT 1;
 IF (coalesce(prior.status,'VIGENTE'),coalesce(prior.pending,false)) IS DISTINCT FROM (val,waiting) THEN
   INSERT INTO public.rebuild_sat_observations(company_id,fiscal_year,doc,uuid,source,status,pending)
   VALUES(d.company_id,extract(year FROM public.rebuild_doc_day(d))::int,d.id,upper(d.uuid),channel,val,waiting);
 END IF;
 RETURN true;
END $$;

CREATE FUNCTION public.rebuild_sat_unresolved(document_id text)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce((SELECT a.status='CANCELADO' OR a.pending FROM public.rebuild_sat_observations a
   WHERE a.doc=document_id ORDER BY a.id DESC LIMIT 1),false)
$$;

CREATE FUNCTION public.rebuild_sat_alert(co text,first_year int,last_year int)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS(SELECT FROM public.rebuild_sat_observations a JOIN public.cfdi_documents d
     ON d.company_id=a.company_id AND d.id=a.doc AND upper(d.uuid)=a.uuid
   WHERE a.company_id=co AND a.fiscal_year BETWEEN first_year AND last_year
     AND (a.status='CANCELADO' OR a.pending)
     AND (d.tipo_comprobante='P' OR (d.tipo_comprobante IN ('I','E') AND d.total>0))
     AND NOT EXISTS(SELECT FROM public.rebuild_sat_observations newer WHERE newer.doc=a.doc AND newer.id>a.id))
$$;

CREATE FUNCTION public.rebuild_cancel_pending(d public.cfdi_documents)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT NOT coalesce(d.is_foreign_no_cfdi,false) AND (
    public.rebuild_cancel_flag(d.estatus_cancelacion,d.sat_estatus_cancelacion)
    OR public.rebuild_sat_unresolved(d.id))
$$;
REVOKE ALL ON FUNCTION public.rebuild_doc_sealed(public.cfdi_documents),
  public.rebuild_cancel_flag(text,text),public.rebuild_observe_sealed(public.cfdi_documents,jsonb,text),
  public.rebuild_sat_unresolved(text),public.rebuild_sat_alert(text,int,int),public.rebuild_cancel_pending(public.cfdi_documents)
  FROM PUBLIC,anon,authenticated,authenticator,service_role;

DO $guard$
DECLARE rec record; fn regprocedure; src text;
BEGIN
 PERFORM set_config('search_path','public',true);
 FOR rec IN SELECT * FROM (VALUES
 -- Conservar las comprobaciones de servicio, ticket y respuesta originales,
 -- los acuses y el calendario de comprobaciones de la empresa.
 ('sat_finish_check(text,text,uuid,jsonb)',
   $o$  IF (d.status_sat,d.es_cancelable,d.estatus_cancelacion) IS DISTINCT FROM$o$,
   $n$  IF public.rebuild_observe_sealed(d,p_result,'uuid') THEN
    pending:=val='VIGENTE' AND public.rebuild_cancel_flag(p_result->>'cancellation',NULL);
  ELSIF (d.status_sat,d.es_cancelable,d.estatus_cancelacion) IS DISTINCT FROM$n$),
 ('sat_confirm_manual(text,text,text,text,jsonb)',
   $o$  answer:=public.sync_cfdi_sat_external_status(p_company,p_doc,val,
    coalesce(p_result->>'efos',d.validacion_efos),p_result->>'cancelable',p_result->>'cancellation');
  IF answer->>'id' IS DISTINCT FROM p_doc OR answer->>'updated' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'SAT_NOT_SAVED';
  END IF;$o$,
   $n$  IF public.rebuild_observe_sealed(d,p_result,'manual') THEN
    pending:=val='VIGENTE' AND public.rebuild_cancel_flag(p_result->>'cancellation',NULL);
  ELSE
    answer:=public.sync_cfdi_sat_external_status(p_company,p_doc,val,
      coalesce(p_result->>'efos',d.validacion_efos),p_result->>'cancelable',p_result->>'cancellation');
    IF answer->>'id' IS DISTINCT FROM p_doc OR answer->>'updated' IS DISTINCT FROM 'true' THEN
      RAISE EXCEPTION 'SAT_NOT_SAVED';
    END IF;
  END IF;$n$),
 -- Coincidir con la versión histórica no contradice una consulta directa posterior.
 ('sat_apply_metadata(uuid,uuid,jsonb)',
   $o$OR w.priority>=2) AS confirm$o$,
   $n$OR w.priority>=2 OR public.rebuild_sat_unresolved(w.doc)) AS confirm$n$),
 ('rebuild_doc_exclusion(public.cfdi_documents,public.rebuild_runs)',
   $o$ IF d.company_id=r.company_id AND public.rebuild_fee_candidate(d) THEN$o$,
   $n$ IF d.company_id=r.company_id AND public.rebuild_cancel_pending(d) THEN
   RETURN 'Verifica la cancelación del CFDI antes de aplicarlo al saldo.';
 END IF;
 IF d.company_id=r.company_id AND public.rebuild_fee_candidate(d) THEN$n$),
 ('rebuild_receipt_candidates(public.rebuild_runs,uuid,public.cfdi_documents)',
   $o$OR doc.status_sat IS DISTINCT FROM 'VIGENTE'$o$,
   $n$OR doc.status_sat IS DISTINCT FROM 'VIGENTE' OR public.rebuild_cancel_pending(doc)$n$),
 ('exercise_documents(text,int,jsonb)',
   $o$WHEN d.tipo_comprobante='E' THEN public.rebuild_credit_warning(r,bk,d)$o$,
   $n$WHEN public.rebuild_cancel_pending(d) THEN 'Verifica la cancelación del CFDI antes de aplicarlo al saldo.'
       WHEN d.tipo_comprobante='E' THEN public.rebuild_credit_warning(r,bk,d)$n$),
 ('exercise_posting(text,int,text,jsonb)',
   $o$public.bank_statement_lines,public.cfdi_documents,public.fiscal_evidence$o$,
   $n$public.bank_statement_lines,public.cfdi_documents,public.rebuild_sat_observations,public.fiscal_evidence$n$),
 ('exercise_posting(text,int,text,jsonb)',
   $o$AND (d.id IS NULL OR public.rebuild_doc_digest(d) IS DISTINCT FROM e.detail#>>'{source,hash}'))$o$,
   $n$AND (d.id IS NULL OR public.rebuild_cancel_pending(d)
           OR public.rebuild_doc_digest(d) IS DISTINCT FROM e.detail#>>'{source,hash}'))$n$),
 ('rebuild_tax_alerts_before_fees(public.rebuild_runs)',
   $o$AND d.status_sat IS DISTINCT FROM 'VIGENTE') THEN$o$,
   $n$AND (d.status_sat IS DISTINCT FROM 'VIGENTE' OR (NOT coalesce(d.is_foreign_no_cfdi,false) AND
      public.rebuild_cancel_flag(d.estatus_cancelacion,d.sat_estatus_cancelacion))))
    OR public.rebuild_sat_alert(co,yr,yr) THEN$n$),
 ('rebuild_next_rep_terms(text,int,public.cfdi_documents,jsonb)',
   $o$OR d.status_sat IS DISTINCT FROM 'VIGENTE' OR d.direction$o$,
   $n$OR d.status_sat IS DISTINCT FROM 'VIGENTE' OR public.rebuild_cancel_pending(d) OR d.direction$n$),
 ('rebuild_next_rep_changed(text,int)',
   $o$OR d.status_sat IS DISTINCT FROM 'VIGENTE' OR d.poliza_id$o$,
   $n$OR d.status_sat IS DISTINCT FROM 'VIGENTE' OR public.rebuild_cancel_pending(d) OR d.poliza_id$n$),
 ('rebuild_next_source_issue(text,int)',
   $o$ SELECT * INTO snap FROM public.rebuild_carry_items WHERE company_id=co AND fiscal_year=yr;$o$,
   $n$ IF EXISTS(SELECT FROM public.rebuild_next_origin(co,yr) o
    JOIN public.rebuild_runs r ON r.id=o.batch AND r.company_id=co
    WHERE public.rebuild_sat_alert(co,r.fiscal_year,yr-1)) THEN
   RETURN 'El SAT informó una cancelación o trámite pendiente en un ejercicio de origen. Verifica el comprobante y la apertura.';
 END IF;
 SELECT * INTO snap FROM public.rebuild_carry_items WHERE company_id=co AND fiscal_year=yr;$n$),
 ('exercise_next(text,int,text,jsonb)',
   $o$public.polizas,public.annual_tax_snapshots,public.cfdi_documents,public.fiscal_evidence$o$,
   $n$public.polizas,public.annual_tax_snapshots,public.cfdi_documents,public.rebuild_sat_observations,public.fiscal_evidence$n$)
 ) v(signature,old_sql,new_sql) LOOP
   fn:=('public.'||rec.signature)::regprocedure;
   src:=replace(pg_get_functiondef(fn),chr(13),'');
   IF cardinality(string_to_array(src,rec.old_sql))<>2 THEN RAISE EXCEPTION 'Revisa la vigencia de %',fn; END IF;
   EXECUTE replace(src,rec.old_sql,rec.new_sql);
 END LOOP;
END $guard$;
NOTIFY pgrst,'reload schema';
