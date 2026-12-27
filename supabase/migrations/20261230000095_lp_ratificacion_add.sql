-- Una ratificación de hoy no reconstruye la aprobación original de Auto ADD.
CREATE TABLE public.add_ratifications (
  company_id text NOT NULL,
  journal_id text NOT NULL,
  revision text NOT NULL,
  reviewed jsonb NOT NULL,
  actor uuid NOT NULL,
  reviewer text NOT NULL,
  signed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  reason text NOT NULL CHECK (length(reason) BETWEEN 8 AND 500),
  evidence text NOT NULL CHECK (length(evidence) BETWEEN 4 AND 240),
  PRIMARY KEY (company_id,journal_id,revision)
);
ALTER TABLE public.add_ratifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.add_ratifications FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.erp_add_ratification(p_company text,p_journal text,p_actor text,p_confirm jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $fn$
DECLARE
  actor_id uuid:=auth.uid();
  p public.polizas;
  d public.cfdi_documents;
  proof public.add_ratifications;
  snapshot jsonb;
  rows_ jsonb;
  version_ text;
  issue text;
  reason_ text:=btrim(p_confirm->>'reason');
  evidence_ text:=btrim(p_confirm->>'evidence');
  reviewer_ text;
  dr numeric;
  cr numeric;
  classified boolean;
BEGIN
  IF actor_id IS NULL OR actor_id::text IS DISTINCT FROM p_actor
    OR public.get_platform_role() IN ('SUPERADMIN','SUPPORT_READONLY','BILLING_OPS')
    OR public.has_company_role(p_company,'CONTADOR') IS NOT TRUE THEN
    RAISE EXCEPTION 'RATIFY_ACCESS';
  END IF;
  SELECT * INTO p FROM public.polizas WHERE company_id=p_company AND id=p_journal FOR UPDATE;
  IF NOT FOUND OR p.origin IS DISTINCT FROM 'ADD_AUTO' OR p.review_status IS DISTINCT FROM 'APROBADA'
    OR (nullif(btrim(p.approved_by),'') IS NOT NULL AND p.approved_at IS NOT NULL)
    OR p.system_job_key LIKE 'LIBRECARGA:%' OR NOT public.lc_posted(p_company,p.id,p.cfdi_uuid)
    THEN RAISE EXCEPTION 'RATIFY_SCOPE'; END IF;

  SELECT * INTO d FROM public.cfdi_documents
    WHERE company_id=p_company AND poliza_id=p.id AND upper(uuid)=upper(p.cfdi_uuid) FOR SHARE;
  IF NOT FOUND OR nullif(btrim(d.xml_raw),'') IS NULL OR d.status_sat IS DISTINCT FROM 'VIGENTE' OR d.is_foreign_no_cfdi IS TRUE
    OR EXISTS(SELECT FROM public.cfdi_documents extra
      WHERE extra.company_id=p_company AND extra.poliza_id=p.id AND extra.id<>d.id)
    OR (public.sat_in_scope(p_company) AND NOT EXISTS (
      SELECT FROM public.sat_watch w WHERE w.company_id=p_company AND w.doc=d.id AND w.uuid=upper(d.uuid)
       AND w.checked_at>=now()-interval '24 hours' AND w.priority<=0 AND w.verified=d.status_sat AND w.last_error IS NULL))
    THEN issue:='RATIFY_CFDI'; END IF;

  PERFORM 1 FROM public.poliza_movements WHERE poliza_id=p.id FOR SHARE;
  SELECT jsonb_agg(to_jsonb(m) ORDER BY m.line_position,m.id),
    sum(m.cargo),sum(m.abono),bool_and(m.cargo IS NOT NULL AND m.abono IS NOT NULL AND m.account_code<>'999-99-999' AND m.cargo>=0 AND m.abono>=0
      AND (m.cargo>0)<>(m.abono>0)) INTO rows_,dr,cr,classified
    FROM public.poliza_movements m WHERE m.poliza_id=p.id;
  IF classified IS NOT TRUE OR dr IS NULL OR cr IS NULL OR dr<>cr OR dr<=0 THEN issue:='RATIFY_LINES'; END IF;
  IF public.is_period_locked(p_company,p.ejercicio,p.periodo) THEN issue:='RATIFY_LOCKED'; END IF;
  snapshot:=jsonb_build_object('header',to_jsonb(p),'lines',rows_,'document',d.id,'xml',encode(sha256(convert_to(d.xml_raw,'UTF8')),'hex'),
    'links',(SELECT jsonb_agg(c.cfdi_uuid ORDER BY c.cfdi_uuid) FROM public.poliza_cfdis c
      WHERE c.company_id=p_company AND c.poliza_id=p.id),
    'bank',(SELECT jsonb_agg(jsonb_build_array(b.id,b.matched_movement_id,b.fecha,b.cargo_banco,b.abono_banco) ORDER BY b.id)
      FROM public.bank_statement_lines b JOIN public.poliza_movements m ON m.id=b.matched_movement_id
      WHERE b.company_id=p_company AND m.poliza_id=p.id));
  version_:=encode(sha256(convert_to(snapshot::text,'UTF8')),'hex');
  SELECT * INTO proof FROM public.add_ratifications a
    WHERE a.company_id=p_company AND a.journal_id=p.id AND a.revision=version_;
  IF p_confirm IS NOT NULL THEN
    IF p_confirm->>'revision' IS DISTINCT FROM version_ THEN RAISE EXCEPTION 'RATIFY_STALE'; END IF;
    IF proof.actor IS NOT NULL THEN RAISE EXCEPTION 'RATIFY_ALREADY'; END IF;
    IF issue IS NOT NULL THEN RAISE EXCEPTION '%',issue; END IF;
    IF p_confirm->'confirmed' IS DISTINCT FROM 'true'::jsonb
      OR jsonb_typeof(p_confirm->'reason') IS DISTINCT FROM 'string'
      OR jsonb_typeof(p_confirm->'evidence') IS DISTINCT FROM 'string'
      OR length(reason_) NOT BETWEEN 8 AND 500 OR length(evidence_) NOT BETWEEN 4 AND 240
      OR reason_ ~ '[[:cntrl:]]' OR evidence_ ~ '[[:cntrl:]]' THEN RAISE EXCEPTION 'RATIFY_INPUT'; END IF;
    SELECT nullif(btrim(full_name),'') INTO reviewer_ FROM public.user_profiles WHERE id=actor_id::text;
    INSERT INTO public.add_ratifications(company_id,journal_id,revision,reviewed,actor,reviewer,reason,evidence)
      VALUES(p_company,p.id,version_,snapshot,actor_id,coalesce(reviewer_,actor_id::text),reason_,evidence_)
      RETURNING * INTO proof;
  END IF;
  RETURN jsonb_build_object('id',p.id,'company',p_company,'revision',version_,'issue',issue,
    'kind',p.tipo,'number',p.folio,'date',(p.fecha AT TIME ZONE 'UTC')::date,'period',p.periodo,'year',p.ejercicio,
    'uuid',p.cfdi_uuid,'concept',p.concepto,'bankCount',coalesce(jsonb_array_length(nullif(snapshot->'bank','null'::jsonb)),0),
    'lines',coalesce((SELECT jsonb_agg(jsonb_build_object('code',l->>'account_code','name',l->>'account_name',
      'debit',l->'cargo','credit',l->'abono') ORDER BY n) FROM jsonb_array_elements(rows_) WITH ORDINALITY r(l,n)),'[]'::jsonb),
    'proof',CASE WHEN proof.actor IS NOT NULL THEN jsonb_build_object('actor',proof.actor,'name',proof.reviewer,
      'at',proof.signed_at,'reason',proof.reason,'evidence',proof.evidence) END);
END $fn$;
REVOKE ALL ON FUNCTION public.erp_add_ratification(text,text,text,jsonb) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.erp_add_ratification(text,text,text,jsonb) TO authenticated;
