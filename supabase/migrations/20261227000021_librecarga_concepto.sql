-- Edición descriptiva de una póliza integrada, sin sustituir sus partidas.
CREATE TABLE public.lc_concept_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  company_id text NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  poliza_id text NOT NULL,
  actor uuid NOT NULL,
  previous_concept text NOT NULL,
  new_concept text NOT NULL,
  xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX lc_concept_lookup ON public.lc_concept_log(company_id,poliza_id,xid);
ALTER TABLE public.lc_concept_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lc_concept_log FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.lc_concept_log TO authenticated;
CREATE POLICY lc_concept_reader ON public.lc_concept_log FOR SELECT TO authenticated
  USING (public.has_company_role(company_id,'CONTADOR'));

CREATE OR REPLACE FUNCTION public.lc_protect_journal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  previous text;
  target text;
  company text;
  target_origin text;
  target_key text;
BEGIN
  IF TG_TABLE_NAME='polizas' THEN
    IF TG_OP='UPDATE' AND OLD.concepto IS DISTINCT FROM NEW.concepto
      AND (to_jsonb(OLD)-'concepto')=(to_jsonb(NEW)-'concepto')
      AND EXISTS (SELECT FROM public.lc_concept_log h WHERE h.company_id=OLD.company_id
        AND h.poliza_id=OLD.id AND h.xid=pg_current_xact_id() AND h.actor=auth.uid()
        AND h.previous_concept=OLD.concepto AND h.new_concept=NEW.concepto)
      THEN RETURN NEW; END IF;
    IF TG_OP<>'DELETE' THEN
      previous:=NEW.reversed_poliza_id;
      IF previous IS NULL AND NEW.system_job_key LIKE 'REVERSE_PARTIAL:%' THEN
        previous:=split_part(NEW.system_job_key,':',2);
      END IF;
      IF previous IS NOT NULL AND EXISTS (
        SELECT FROM public.lc_proposals e WHERE e.company_id=NEW.company_id AND e.poliza_id=previous
          AND e.status IN ('approved','linked')
      ) AND NOT EXISTS (
        SELECT FROM public.lc_review_scope s WHERE s.xid=pg_current_xact_id()
          AND s.company_id=NEW.company_id AND s.original=previous
      ) THEN RAISE EXCEPTION 'LC_JOURNAL_LINKED'; END IF;
    END IF;
    IF TG_OP='INSERT' THEN RETURN NEW; END IF;
    target:=OLD.id;
    company:=OLD.company_id;
    target_origin:=OLD.origin;
    target_key:=OLD.system_job_key;
  ELSE
    target:=CASE WHEN TG_OP='INSERT' THEN NEW.poliza_id ELSE OLD.poliza_id END;
    SELECT p.company_id,p.origin,p.system_job_key INTO company,target_origin,target_key
      FROM public.polizas p WHERE p.id=target;
    IF TG_OP='UPDATE' AND NEW.poliza_id IS DISTINCT FROM OLD.poliza_id AND EXISTS (
      SELECT FROM public.lc_proposals e WHERE e.poliza_id=NEW.poliza_id AND e.status IN ('approved','linked')
    ) THEN RAISE EXCEPTION 'LC_JOURNAL_LINKED'; END IF;
  END IF;
  IF company IS NOT NULL AND EXISTS (SELECT FROM public.companies c WHERE c.id=company) AND (
    EXISTS (SELECT FROM public.lc_proposals e WHERE e.company_id=company AND e.poliza_id=target
      AND e.status IN ('approved','linked'))
    OR (target_origin='LIBRECARGA' AND target_key LIKE 'REVERSE%' AND NOT EXISTS (
      SELECT FROM public.lc_review_scope s WHERE s.xid=pg_current_xact_id() AND s.company_id=company
        AND s.original=split_part(target_key,':',2)
    ))
  ) THEN RAISE EXCEPTION 'LC_JOURNAL_LINKED'; END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.lc_protect_journal() FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.lc_change_concept(p_company text,p_poliza text,p_previous text,p_concept text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  journal public.polizas;
  label text:=btrim(p_concept);
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_company_role(p_company,'CONTADOR') THEN
    RAISE EXCEPTION 'LC_FORBIDDEN';
  END IF;
  IF label IS NULL OR length(label) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'LC_INVALID_CONCEPT'; END IF;
  SELECT * INTO journal FROM public.polizas p WHERE p.company_id=p_company AND p.id=p_poliza
    AND p.origin='LIBRECARGA' AND p.review_status='APROBADA' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_JOURNAL_OUTDATED'; END IF;
  IF public.is_period_locked(p_company,journal.ejercicio,journal.periodo) THEN RAISE EXCEPTION 'LC_PERIOD_LOCKED'; END IF;
  IF journal.concepto=label THEN RETURN label; END IF;
  IF journal.concepto IS DISTINCT FROM p_previous THEN RAISE EXCEPTION 'LC_CONCEPT_CHANGED'; END IF;
  INSERT INTO public.lc_concept_log(company_id,poliza_id,actor,previous_concept,new_concept)
    VALUES(p_company,p_poliza,auth.uid(),journal.concepto,label);
  UPDATE public.polizas SET concepto=label WHERE id=p_poliza AND company_id=p_company;
  RETURN label;
END $$;
REVOKE ALL ON FUNCTION public.lc_change_concept(text,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.lc_change_concept(text,text,text,text) TO authenticated;
NOTIFY pgrst,'reload schema';
