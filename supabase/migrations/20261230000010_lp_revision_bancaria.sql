-- Comprobar el destino antes de que LibreCarga lea o comparta los bytes.
CREATE FUNCTION public.erp27_bank_preflight(p_hash text,p_org uuid,p_bank uuid,p_bank_name text,
  p_last4 text,p_currency text,p_from date,p_to date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE link public.lc_links; acct text;
BEGIN
  link:=public.lc_lock_delivery(p_hash,p_org);
  IF link.revoked_at IS NOT NULL OR NOT EXISTS(SELECT FROM public.erp27_pilot WHERE company_id=link.company_id)
    THEN RAISE EXCEPTION 'LC_NOT_CONNECTED'; END IF;
  IF link.receive_suspended OR link.source_suspended THEN RAISE EXCEPTION 'LC_SUSPENDED'; END IF;
  IF p_from IS NULL OR p_to IS NULL OR NOT isfinite(p_from) OR NOT isfinite(p_to)
    OR p_from<link.cutoff OR p_to NOT BETWEEN p_from AND p_from+92 THEN RAISE EXCEPTION 'LC_BANK_CUTOFF'; END IF;
  IF NOT EXISTS (
    SELECT FROM public.erp27_bank_catalogs c,
      LATERAL jsonb_array_elements(c.accounts) a
    WHERE c.company_id=link.company_id AND c.org_id=p_org AND a->>'bankId'=p_bank::text
      AND a->>'bank'=p_bank_name AND a->>'last4'=p_last4 AND a->>'currency'=p_currency
      AND NOT EXISTS(SELECT FROM jsonb_array_elements(c.accounts) b WHERE b->>'bankId'<>p_bank::text
        AND b->>'bank'=p_bank_name AND b->>'last4'=p_last4 AND b->>'currency'=p_currency)
  ) THEN RAISE EXCEPTION 'LC_BANK_CATALOG'; END IF;
  SELECT a.id INTO acct FROM public.lc_mappings m JOIN public.accounts a
    ON a.company_id=m.company_id AND a.id=m.account_id
    WHERE m.company_id=link.company_id AND m.key='bank:'||p_bank AND a.currency=p_currency
      AND a.is_affectable AND a.type='ACTIVO' AND a.code ~ '^102([.-]|$)'
      AND NOT EXISTS(SELECT FROM public.lc_mappings m2 WHERE m2.company_id=m.company_id
        AND m2.account_id=m.account_id AND m2.key<>m.key) FOR SHARE OF a,m;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_BANK_ACCOUNT'; END IF;
  IF EXISTS(SELECT FROM generate_series(date_trunc('month',p_from::timestamp),p_to::timestamp,interval '1 month') d
    WHERE public.is_period_locked(link.company_id,extract(year FROM d)::int,extract(month FROM d)::int)
    OR public.is_period_locked(link.company_id,extract(year FROM d)::int,13))
    THEN RAISE EXCEPTION 'LC_BANK_LOCKED'; END IF;
  IF EXISTS(SELECT FROM public.erp27_bank_evidence e WHERE e.company_id=link.company_id AND e.account_id=acct
     AND e.version=1 AND e.starts<=p_to AND e.ends>=p_from
     AND (SELECT w.payload->>'status' FROM public.erp27_bank_evidence w WHERE w.company_id=e.company_id
       AND w.statement_id=e.statement_id ORDER BY w.version DESC LIMIT 1)<>'withdrawn')
    OR EXISTS(SELECT FROM public.bank_statement_lines b WHERE b.company_id=link.company_id AND b.account_id=acct
       AND (b.fecha AT TIME ZONE 'UTC')::date BETWEEN p_from AND p_to)
    THEN RAISE EXCEPTION 'LC_BANK_OVERLAP'; END IF;
  RETURN jsonb_build_object('ready',true,'company',link.company_id,'org',p_org,'bankId',p_bank,
    'from',p_from,'to',p_to,'currency',p_currency);
END $$;
REVOKE ALL ON FUNCTION public.erp27_bank_preflight(text,uuid,uuid,text,text,text,date,date)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.erp27_bank_preflight(text,uuid,uuid,text,text,text,date,date) TO service_role;

-- Historial privado. La versión de asignación es independiente de los acuses del documento.
CREATE TABLE public.erp27_bank_reassignments (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  company_id text NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  bank_id uuid NOT NULL, actor uuid NOT NULL, changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  previous_account text NOT NULL, next_account text NOT NULL, reason text NOT NULL,
  statements jsonb NOT NULL, CHECK (previous_account<>next_account)
);
ALTER TABLE public.erp27_bank_reassignments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.erp27_bank_reassignments FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.erp27_reassign_bank(p_company text,p_bank uuid,p_previous text,p_next text,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  link public.lc_links; old_acct text; docs uuid[]; actor_id uuid:=auth.uid(); seq bigint;
  origin public.erp27_bank_origin; n int:=0; bank_key text:='bank:'||p_bank;
BEGIN
  IF actor_id IS NULL OR public.lc_customer_actor() IS NOT TRUE OR
     public.has_company_role(p_company,'CONTADOR') IS NOT TRUE OR
     public.fiscal_dossier_staff(p_company,'CONTADOR') IS NOT TRUE OR
     NOT EXISTS(SELECT FROM public.erp27_pilot WHERE company_id=p_company)
    THEN RAISE EXCEPTION 'LC_BANK_STAFF'; END IF;
  IF p_previous IS NULL OR p_next IS NULL OR p_next=p_previous OR p_bank IS NULL
    OR coalesce(length(trim(p_reason)),0) NOT BETWEEN 8 AND 300 OR p_reason ~ '[[:cntrl:]]'
    THEN RAISE EXCEPTION 'LC_BANK_REASON'; END IF;
  SELECT l.* INTO link FROM public.lc_links l JOIN public.companies c ON c.id=l.company_id
    WHERE l.company_id=p_company AND l.active AND l.revoked_at IS NULL
    AND upper(trim(c.rfc))=l.rfc AND c.librecarga_enabled FOR UPDATE OF l;
  IF NOT FOUND OR link.receive_suspended OR link.source_suspended THEN RAISE EXCEPTION 'LC_NOT_CONNECTED'; END IF;
  SELECT account_id INTO old_acct FROM public.lc_mappings
    WHERE company_id=p_company AND key=bank_key FOR UPDATE;
  IF NOT FOUND OR old_acct IS DISTINCT FROM p_previous THEN RAISE EXCEPTION 'LC_BANK_CONFLICT'; END IF;
  PERFORM FROM public.accounts WHERE company_id=p_company AND id IN (p_previous,p_next) ORDER BY id FOR UPDATE;
  IF NOT EXISTS(SELECT FROM public.accounts n JOIN public.accounts a ON a.company_id=n.company_id
    AND n.currency=a.currency WHERE n.id=p_next AND a.id=p_previous AND n.company_id=p_company
    AND n.is_affectable AND n.type='ACTIVO' AND n.code ~ '^102([.-]|$)')
    THEN RAISE EXCEPTION 'LC_BANK_ACCOUNT'; END IF;
  IF EXISTS(SELECT FROM public.lc_mappings WHERE company_id=p_company AND account_id=p_next)
    THEN RAISE EXCEPTION 'LC_BANK_OCCUPIED'; END IF;
  SELECT array_agg(e.statement_id ORDER BY e.statement_id) INTO docs
    FROM public.erp27_bank_evidence e WHERE e.company_id=p_company AND e.version=1
      AND e.payload->>'bankId'=p_bank::text;
  IF EXISTS(SELECT FROM public.erp27_bank_evidence e WHERE e.company_id=p_company
     AND e.statement_id=ANY(docs) AND (e.account_id<>p_previous OR e.payload->>'org' IS DISTINCT FROM link.org_id::text))
    THEN RAISE EXCEPTION 'LC_BANK_CONFLICT'; END IF;
  IF EXISTS(SELECT FROM public.erp27_bank_evidence e,
      LATERAL generate_series(date_trunc('month',e.starts::timestamp),e.ends::timestamp,interval '1 month') d
      WHERE e.company_id=p_company AND e.version=1 AND e.statement_id=ANY(docs)
        AND (public.is_period_locked(p_company,extract(year FROM d)::int,extract(month FROM d)::int)
        OR public.is_period_locked(p_company,extract(year FROM d)::int,13)))
    THEN RAISE EXCEPTION 'LC_BANK_LOCKED'; END IF;
  IF EXISTS(SELECT FROM public.erp27_bank_evidence e WHERE e.company_id=p_company AND e.statement_id=ANY(docs)
    AND e.version=1 AND (EXISTS(SELECT FROM public.bank_statement_lines b WHERE b.company_id=p_company
      AND b.account_id=p_next AND (b.fecha AT TIME ZONE 'UTC')::date BETWEEN e.starts AND e.ends)
    OR EXISTS(SELECT FROM public.erp27_bank_evidence t WHERE t.company_id=p_company AND t.account_id=p_next
      AND t.version=1 AND t.starts<=e.ends AND t.ends>=e.starts AND
       (SELECT w.payload->>'status' FROM public.erp27_bank_evidence w WHERE w.company_id=t.company_id
         AND w.statement_id=t.statement_id ORDER BY w.version DESC LIMIT 1)<>'withdrawn')))
    THEN RAISE EXCEPTION 'LC_BANK_OVERLAP'; END IF;
  PERFORM FROM public.erp27_bank_origin o JOIN public.bank_statement_lines b ON b.id=o.line_id
    WHERE o.company_id=p_company AND o.statement_id=ANY(docs) ORDER BY b.id FOR UPDATE OF o,b;
  IF EXISTS(SELECT FROM public.erp27_bank_origin o JOIN public.bank_statement_lines b ON b.id=o.line_id
    WHERE o.company_id=p_company AND o.statement_id=ANY(docs) AND (b.account_id<>p_previous
      OR b.company_id<>p_company OR b.matched_movement_id IS NOT NULL OR
      EXISTS(SELECT FROM public.bank_statement_matches m WHERE m.bank_line_id=b.id)))
    THEN RAISE EXCEPTION 'LC_BANK_MATCHED'; END IF;
  INSERT INTO public.erp27_bank_reassignments(company_id,bank_id,actor,previous_account,next_account,reason,statements)
    SELECT p_company,p_bank,actor_id,p_previous,p_next,trim(p_reason),
      coalesce(jsonb_object_agg(e.statement_id,e.version),'{}') FROM (
        SELECT statement_id,max(version) AS version FROM public.erp27_bank_evidence
          WHERE company_id=p_company AND statement_id=ANY(docs) GROUP BY statement_id
      ) e RETURNING id INTO seq;
  -- Separar y volver a ligar el origen en la misma transacción, sin suspender los demás disparadores.
  FOR origin IN DELETE FROM public.erp27_bank_origin
      WHERE company_id=p_company AND statement_id=ANY(docs) RETURNING * LOOP
    UPDATE public.bank_statement_lines SET account_id=p_next WHERE company_id=p_company
      AND account_id=p_previous AND id=origin.line_id AND matched_movement_id IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'LC_BANK_CONFLICT'; END IF;
    INSERT INTO public.erp27_bank_origin SELECT origin.*;
    n:=n+1;
  END LOOP;
  UPDATE public.erp27_bank_evidence SET account_id=p_next WHERE company_id=p_company AND statement_id=ANY(docs);
  -- La guarda ordinaria vuelve a validar el catálogo, la moneda y la exclusividad. Cualquier fallo revierte todo.
  UPDATE public.lc_mappings SET account_id=p_next WHERE company_id=p_company AND key=bank_key AND account_id=p_previous;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_BANK_CONFLICT'; END IF;
  RETURN jsonb_build_object('revision',seq,'lines',n,'documents',coalesce(cardinality(docs),0));
END $$;
REVOKE ALL ON FUNCTION public.erp27_reassign_bank(text,uuid,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.erp27_reassign_bank(text,uuid,text,text,text) TO authenticated;
NOTIFY pgrst,'reload schema';
