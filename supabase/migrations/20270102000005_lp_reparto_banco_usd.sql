-- Las aplicaciones tradicionales en USD conservan el nominal de banco y la
-- valuación de la partida existente. No generan pólizas ni tocan el puente.
CREATE TABLE public.erp27_usd_distributions (
  request_id uuid NOT NULL,
  company_id text NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  line_id text NOT NULL,
  approval jsonb NOT NULL,
  approval_reason text NOT NULL,
  approved_by uuid NOT NULL,
  approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  approval_xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  reversed_by uuid,
  reversed_at timestamptz,
  reverse_reason text,
  reverse_xid xid8,
  PRIMARY KEY (company_id,request_id),
  CHECK (num_nonnulls(reversed_by,reversed_at,reverse_reason,reverse_xid) IN (0,4))
);
CREATE INDEX erp27_usd_distributions_line ON public.erp27_usd_distributions(company_id,line_id);
ALTER TABLE public.erp27_usd_distributions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.erp27_usd_distributions FROM PUBLIC,anon,authenticated,service_role,authenticator;

ALTER TABLE public.bank_statement_matches
  ADD COLUMN usd_distribution_id uuid,
  ADD COLUMN usd_mxn_amount numeric,
  ADD COLUMN usd_rate numeric,
  ADD CONSTRAINT bank_usd_match_distribution FOREIGN KEY (company_id,usd_distribution_id)
    REFERENCES public.erp27_usd_distributions(company_id,request_id) DEFERRABLE,
  ADD CONSTRAINT bank_usd_valuation_complete CHECK (
    (usd_distribution_id IS NULL AND usd_mxn_amount IS NULL AND usd_rate IS NULL)
    OR (usd_distribution_id IS NOT NULL AND usd_mxn_amount IS NOT NULL AND usd_rate IS NOT NULL
        AND matched_amount>0 AND matched_amount<'Infinity'::numeric
        AND usd_rate>0 AND usd_rate<'Infinity'::numeric
        AND usd_mxn_amount>0 AND usd_mxn_amount=round(matched_amount*usd_rate,2))
  );
CREATE INDEX erp27_usd_match_request ON public.bank_statement_matches(usd_distribution_id)
  WHERE usd_distribution_id IS NOT NULL;
CREATE UNIQUE INDEX erp27_usd_whole_book_movement ON public.bank_statement_matches(company_id,movement_id)
  WHERE usd_distribution_id IS NOT NULL;

-- El monitor del despacho mantiene los parciales como pendientes y descuenta
-- los repartos completos aunque la línea no tenga una sola contraparte.
DO $change$
DECLARE
  ddl text:=pg_get_functiondef('public.get_despacho_monitor_summary(integer,integer)'::regprocedure);
  anchor constant text:='AND bsl.matched_movement_id IS NULL';
BEGIN
  IF (length(ddl)-length(replace(ddl,anchor,'')))/length(anchor)<>1
    THEN RAISE EXCEPTION 'Revisar el predicado bancario del monitor del despacho'; END IF;
  EXECUTE replace(ddl,anchor,anchor||$pred$
      AND NOT EXISTS (
        SELECT FROM public.bank_statement_matches assoc
        WHERE assoc.company_id=bsl.company_id AND assoc.bank_line_id=bsl.id
          AND assoc.usd_distribution_id IS NOT NULL
        GROUP BY assoc.bank_line_id
        HAVING sum(assoc.matched_amount)>=abs(bsl.abono_banco-bsl.cargo_banco)
      )$pred$);
END $change$;

CREATE FUNCTION public.erp27_usd_assert_access(c text) RETURNS void
LANGUAGE plpgsql STABLE SET search_path='' AS $fn$
BEGIN
  IF auth.role() IS DISTINCT FROM 'authenticated' OR auth.uid() IS NULL
    OR public.erp27_access(c)->>'review' IS DISTINCT FROM 'true'
    OR public.has_company_role(c,'CONTADOR') IS NOT TRUE
  THEN RAISE EXCEPTION 'BANK_USD_ACCESS'; END IF;
END $fn$;

-- Un cruce de este tipo sólo se inserta o retira en la transacción de su
-- acuse. Las rutas individuales y los grupos anteriores conservan sus datos.
CREATE FUNCTION public.erp27_usd_match_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
BEGIN
  IF TG_OP='DELETE' THEN
    IF OLD.usd_distribution_id IS NOT NULL AND NOT EXISTS(
      SELECT FROM public.erp27_usd_distributions d WHERE d.request_id=OLD.usd_distribution_id
        AND d.company_id=OLD.company_id AND d.line_id=OLD.bank_line_id
        AND d.reverse_xid=pg_current_xact_id_if_assigned() AND d.reversed_by=auth.uid()
    ) THEN RAISE EXCEPTION 'BANK_USD_USE_REVERSAL'; END IF;
    RETURN OLD;
  END IF;

  IF TG_OP='UPDATE' AND OLD.usd_distribution_id IS NOT NULL THEN
    RAISE EXCEPTION 'BANK_USD_USE_REVERSAL';
  END IF;

  IF NEW.usd_distribution_id IS NULL AND NOT EXISTS (
    SELECT FROM public.erp27_pilot p JOIN public.bank_statement_lines b ON b.company_id=p.company_id
    JOIN public.accounts a ON a.company_id=b.company_id AND a.id=b.account_id
    WHERE p.company_id=NEW.company_id AND b.id=NEW.bank_line_id AND a.currency='USD'
  ) THEN RETURN NEW; END IF;

  -- Los cruces anteriores también compiten por la línea. No esperar tomando
  -- cerrojos en un orden contrario al de la incorporación o confirmación.
  PERFORM FROM public.bank_statement_lines b
    WHERE b.company_id=NEW.company_id AND b.id=NEW.bank_line_id FOR UPDATE NOWAIT;
  IF NOT pg_try_advisory_xact_lock(hashtextextended(NEW.company_id||':bank:'||NEW.movement_id,0))
    THEN RAISE EXCEPTION 'BANK_USD_VERSION'; END IF;
  IF NEW.usd_distribution_id IS NOT NULL THEN
    IF TG_OP<>'INSERT' OR NOT EXISTS (
      SELECT FROM public.erp27_usd_distributions d
      CROSS JOIN LATERAL jsonb_array_elements(d.approval->'selected') m
      WHERE d.request_id=NEW.usd_distribution_id AND d.company_id=NEW.company_id
        AND d.line_id=NEW.bank_line_id AND d.approval_xid=pg_current_xact_id_if_assigned()
        AND d.approved_by=auth.uid() AND d.reversed_at IS NULL
        AND m->>'movementId'=NEW.movement_id AND m->>'journalId'=NEW.poliza_id
        AND (m->>'nominal')::numeric=NEW.matched_amount
        AND (m->>'mxn')::numeric=NEW.usd_mxn_amount AND (m->>'rate')::numeric=NEW.usd_rate
    ) THEN RAISE EXCEPTION 'BANK_USD_USE_APPROVAL'; END IF;
    IF EXISTS (SELECT FROM public.bank_statement_matches m WHERE m.company_id=NEW.company_id
      AND m.movement_id=NEW.movement_id) THEN RAISE EXCEPTION 'BANK_USD_MOVEMENT'; END IF;
  ELSIF EXISTS (
    SELECT FROM public.bank_statement_matches m WHERE m.company_id=NEW.company_id
      AND m.usd_distribution_id IS NOT NULL AND (m.bank_line_id=NEW.bank_line_id OR m.movement_id=NEW.movement_id)
  ) THEN RAISE EXCEPTION 'BANK_USD_USE_APPROVAL'; END IF;
  RETURN NEW;
END $fn$;
CREATE TRIGGER aa_erp27_usd_match_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.bank_statement_matches
  FOR EACH ROW EXECUTE FUNCTION public.erp27_usd_match_guard();

-- No dejar un acuse válido sobre importes, cuentas o asientos que cambiaron.
CREATE FUNCTION public.erp27_usd_protect_evidence() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
BEGIN
  IF TG_TABLE_NAME='bank_statement_lines' THEN
    IF TG_OP='UPDATE' THEN
      IF (OLD.id,OLD.company_id,OLD.account_id,OLD.fecha,OLD.ejercicio,OLD.periodo,OLD.cargo_banco,OLD.abono_banco,OLD.matched_movement_id)
        IS NOT DISTINCT FROM
         (NEW.id,NEW.company_id,NEW.account_id,NEW.fecha,NEW.ejercicio,NEW.periodo,NEW.cargo_banco,NEW.abono_banco,NEW.matched_movement_id)
        THEN RETURN NEW; END IF;
    END IF;
    IF EXISTS (SELECT FROM public.bank_statement_matches m WHERE m.company_id=OLD.company_id
      AND m.bank_line_id=OLD.id AND m.usd_distribution_id IS NOT NULL)
      THEN RAISE EXCEPTION 'BANK_USD_USE_REVERSAL'; END IF;
  ELSIF TG_TABLE_NAME='poliza_movements' THEN
    IF TG_OP='UPDATE' THEN
      IF (OLD.id,OLD.poliza_id,OLD.account_id,OLD.cargo,OLD.abono,OLD.cargo_me,OLD.abono_me,OLD.tipo_cambio)
        IS NOT DISTINCT FROM
         (NEW.id,NEW.poliza_id,NEW.account_id,NEW.cargo,NEW.abono,NEW.cargo_me,NEW.abono_me,NEW.tipo_cambio)
        THEN RETURN NEW; END IF;
    END IF;
    IF EXISTS (SELECT FROM public.bank_statement_matches m WHERE m.movement_id=OLD.id
      AND m.poliza_id=OLD.poliza_id AND m.usd_distribution_id IS NOT NULL)
      THEN RAISE EXCEPTION 'BANK_USD_USE_REVERSAL'; END IF;
  ELSE
    IF TG_OP<>'DELETE' THEN
      IF EXISTS (SELECT FROM public.bank_statement_matches m WHERE m.company_id=NEW.company_id
        AND (m.poliza_id=NEW.reversed_poliza_id OR
          (split_part(NEW.system_job_key,':',1)='REVERSE_PARTIAL'
            AND split_part(NEW.system_job_key,':',2)=m.poliza_id))
        AND m.usd_distribution_id IS NOT NULL)
        THEN RAISE EXCEPTION 'BANK_USD_USE_REVERSAL'; END IF;
    END IF;
    IF TG_OP='INSERT' THEN RETURN NEW; END IF;
    IF TG_OP='UPDATE' THEN
      IF (OLD.id,OLD.company_id,OLD.review_status,OLD.fecha,OLD.ejercicio,OLD.periodo,OLD.reversed_poliza_id,OLD.system_job_key)
        IS NOT DISTINCT FROM
         (NEW.id,NEW.company_id,NEW.review_status,NEW.fecha,NEW.ejercicio,NEW.periodo,NEW.reversed_poliza_id,NEW.system_job_key)
        THEN RETURN NEW; END IF;
    END IF;
    IF EXISTS (SELECT FROM public.bank_statement_matches m WHERE m.company_id=OLD.company_id
      AND m.poliza_id=OLD.id AND m.usd_distribution_id IS NOT NULL)
      THEN RAISE EXCEPTION 'BANK_USD_USE_REVERSAL'; END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $fn$;
CREATE TRIGGER erp27_usd_line_protect BEFORE UPDATE OR DELETE ON public.bank_statement_lines
  FOR EACH ROW EXECUTE FUNCTION public.erp27_usd_protect_evidence();
CREATE TRIGGER erp27_usd_book_movement_protect BEFORE UPDATE OR DELETE ON public.poliza_movements
  FOR EACH ROW EXECUTE FUNCTION public.erp27_usd_protect_evidence();
CREATE TRIGGER erp27_usd_book_journal_protect BEFORE INSERT OR UPDATE OR DELETE ON public.polizas
  FOR EACH ROW EXECUTE FUNCTION public.erp27_usd_protect_evidence();

CREATE FUNCTION public.erp27_usd_book_candidates(c text,account_ text,direction_ numeric,available_ numeric,ids text[])
RETURNS TABLE(movement_id text,journal_id text,folio integer,day date,nominal numeric,mxn numeric,rate numeric,
  movement_version text,journal_version text,reference_ text)
LANGUAGE sql STABLE SET search_path='' SET timezone='UTC' AS $fn$
  SELECT m.id,j.id,j.folio,j.fecha::date,abs(x.signed_amount),abs(m.cargo-m.abono),m.tipo_cambio,
    m.xmin::text,j.xmin::text,m.referencia
  FROM public.poliza_movements m JOIN public.polizas j ON j.id=m.poliza_id AND j.company_id=c
  CROSS JOIN LATERAL (SELECT public.erp27_usd_amount(m.cargo_me,m.abono_me,m.tipo_cambio,m.cargo,m.abono) AS signed_amount) x
  WHERE (ids IS NULL OR m.id=ANY(ids)) AND m.account_id=account_ AND sign(x.signed_amount)=direction_
    AND abs(x.signed_amount)<=available_ AND round(x.signed_amount,2)=x.signed_amount
    AND public.lc_posted(c,j.id,j.cfdi_uuid) IS TRUE
    AND NOT public.is_period_locked(c,j.ejercicio,j.periodo) AND NOT public.is_period_locked(c,j.ejercicio,13)
    AND NOT public.rebuild_protected(c,j.ejercicio)
    AND NOT EXISTS (SELECT FROM public.bank_statement_lines z WHERE z.company_id=c AND z.matched_movement_id=m.id)
    AND NOT EXISTS (SELECT FROM public.bank_statement_matches z WHERE z.company_id=c AND z.movement_id=m.id)
$fn$;

CREATE FUNCTION public.erp27_usd_distribution_plan(c text,line_ text,movements_ text[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $fn$
DECLARE
  b public.bank_statement_lines; a public.accounts; o public.erp27_bank_origin;
  e public.erp27_bank_evidence; l public.lc_links;
  amount_ numeric; applied_ numeric; allocated_ numeric;
  picked jsonb; state_ jsonb; line_version text;
BEGIN
  IF line_ IS NULL OR cardinality(movements_) IS NULL OR cardinality(movements_)>40
    OR cardinality(movements_)<>(SELECT count(DISTINCT x) FROM unnest(movements_) x)
    OR EXISTS (SELECT FROM unnest(movements_) x WHERE length(x) NOT BETWEEN 1 AND 120)
  THEN RAISE EXCEPTION 'BANK_USD_INPUT'; END IF;

  SELECT * INTO b FROM public.bank_statement_lines WHERE company_id=c AND id=line_;
  IF NOT FOUND OR b.matched_movement_id IS NOT NULL THEN RAISE EXCEPTION 'BANK_USD_LINE'; END IF;
  SELECT * INTO a FROM public.accounts WHERE company_id=c AND id=b.account_id
    AND currency='USD' AND is_affectable AND type='ACTIVO' AND code ~ '^102([.-]|$)'
    AND NOT public.bank_registry_generic(code);
  IF NOT FOUND THEN RAISE EXCEPTION 'BANK_USD_ACCOUNT'; END IF;
  amount_:=b.abono_banco-b.cargo_banco;
  IF amount_ IS NULL OR amount_=0 OR abs(amount_)>999999999999.99
    OR round(amount_,2)<>amount_ OR least(b.abono_banco,b.cargo_banco)<>0
  THEN RAISE EXCEPTION 'BANK_USD_LINE'; END IF;
  IF b.periodo NOT BETWEEN 1 AND 12 OR public.is_period_locked(c,b.ejercicio,b.periodo)
    OR public.is_period_locked(c,b.ejercicio,13) OR public.rebuild_protected(c,b.ejercicio)
  THEN RAISE EXCEPTION 'BANK_USD_PERIOD'; END IF;

  SELECT * INTO l FROM public.lc_links WHERE company_id=c AND active AND revoked_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'BANK_USD_EVIDENCE'; END IF;
  SELECT * INTO o FROM public.erp27_bank_origin WHERE company_id=c AND line_id=b.id;
  IF NOT FOUND THEN RAISE EXCEPTION 'BANK_USD_EVIDENCE'; END IF;
  SELECT * INTO e FROM public.erp27_bank_evidence WHERE company_id=c AND statement_id=o.statement_id
    ORDER BY version DESC LIMIT 1;
  IF NOT FOUND OR e.payload->>'status' IS DISTINCT FROM 'verified'
    OR e.payload->>'org' IS DISTINCT FROM l.org_id::text OR e.starts<l.cutoff
    OR e.payload->>'currency' IS DISTINCT FROM 'USD' OR e.account_id IS DISTINCT FROM a.id
    OR public.erp27_mcp_document_current(e) IS NOT TRUE
    OR NOT (e.payload->'lines' @> jsonb_build_array(o.detail))
    OR o.detail->>'id' IS DISTINCT FROM o.source_id::text
    OR (o.detail->>'date')::date IS DISTINCT FROM b.fecha::date
    OR (o.detail->>'amount')::numeric IS DISTINCT FROM amount_
    OR (e.document_only AND NOT EXISTS (
      SELECT FROM public.erp27_bank_imports i WHERE i.company_id=c AND i.statement_id=e.statement_id
        AND i.version=e.version AND i.account_id=a.id))
    OR NOT EXISTS (SELECT FROM public.lc_mappings m WHERE m.company_id=c AND m.account_id=a.id
      AND m.key='bank:'||(e.payload->>'bankId'))
  THEN RAISE EXCEPTION 'BANK_USD_EVIDENCE'; END IF;

  IF EXISTS (SELECT FROM public.bank_statement_matches bm WHERE bm.company_id=c AND bm.bank_line_id=b.id
    AND bm.usd_distribution_id IS NULL) THEN RAISE EXCEPTION 'BANK_USD_LEGACY'; END IF;
  SELECT coalesce(sum(bm.matched_amount),0) INTO applied_ FROM public.bank_statement_matches bm
    WHERE bm.company_id=c AND bm.bank_line_id=b.id;

  SELECT coalesce(jsonb_agg(jsonb_build_object('movementId',m.movement_id,'journalId',m.journal_id,'folio',m.folio,
    'date',m.day,'nominal',m.nominal::text,'mxn',m.mxn::text,'rate',m.rate::text,
    'reference',m.reference_,'rowVersion',m.movement_version,'journalVersion',m.journal_version) ORDER BY m.movement_id),'[]'),
    coalesce(sum(m.nominal),0) INTO picked,allocated_
  FROM public.erp27_usd_book_candidates(c,a.id,sign(amount_),abs(amount_),movements_) m;
  IF jsonb_array_length(picked) IS DISTINCT FROM cardinality(movements_) THEN
    RAISE EXCEPTION 'BANK_USD_MOVEMENT';
  END IF;
  IF applied_+allocated_>abs(amount_) THEN RAISE EXCEPTION 'BANK_USD_AVAILABLE'; END IF;

  SELECT z.xmin::text INTO line_version FROM public.bank_statement_lines z WHERE z.company_id=c AND z.id=b.id;
  state_:=jsonb_build_object('lineId',b.id,'lineVersion',line_version,'statementId',e.statement_id,'sourceId',o.source_id,
    'statementVersion',e.version,'support',e.payload->>'support','accountId',a.id,'accountCode',a.code,
    'date',b.fecha::date,'currency','USD','direction',CASE WHEN amount_>0 THEN 'deposit' ELSE 'withdrawal' END,
    'amount',abs(amount_)::text,'applied',applied_::text,'remaining',(abs(amount_)-applied_)::text,
    'afterRemaining',(abs(amount_)-applied_-allocated_)::text,'selected',picked);
  RETURN state_||jsonb_build_object('revision',encode(sha256(convert_to(state_::text,'UTF8')),'hex'));
END $fn$;

CREATE FUNCTION public.erp27_usd_distribution_preview(p_company text,p_line text,p_movements text[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $fn$
BEGIN
  PERFORM public.erp27_usd_assert_access(p_company);
  IF coalesce(cardinality(p_movements),0)<1 THEN RAISE EXCEPTION 'BANK_USD_INPUT'; END IF;
  RETURN public.erp27_usd_distribution_plan(p_company,p_line,p_movements);
END $fn$;

CREATE FUNCTION public.erp27_usd_distribution_candidates(p_company text,p_line text,p_search text DEFAULT '')
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE base_ jsonb; rows_ jsonb; search_ text:=trim(coalesce(p_search,''));
BEGIN
  PERFORM public.erp27_usd_assert_access(p_company);
  IF length(search_)>80 THEN RAISE EXCEPTION 'BANK_USD_INPUT'; END IF;
  base_:=public.erp27_usd_distribution_plan(p_company,p_line,ARRAY[]::text[]);
  SELECT coalesce(jsonb_agg(jsonb_build_object('movementId',m.movement_id,'journalId',m.journal_id,
    'date',m.day,'folio',m.folio,'nominal',m.nominal::text,'mxn',m.mxn::text,'rate',m.rate::text,
    'reference',m.reference_) ORDER BY abs(m.day-(base_->>'date')::date),m.day,m.movement_id),'[]') INTO rows_
  FROM (SELECT * FROM public.erp27_usd_book_candidates(p_company,base_->>'accountId',
    CASE WHEN base_->>'direction'='deposit' THEN 1 ELSE -1 END,(base_->>'remaining')::numeric,NULL) q
    WHERE search_='' OR position(lower(search_) IN lower(concat_ws(' ',q.reference_,q.folio,q.movement_id)))>0
    ORDER BY abs(q.day-(base_->>'date')::date),q.day,q.movement_id LIMIT 50) m;
  RETURN (base_-ARRAY['revision','selected','afterRemaining'])||jsonb_build_object('candidates',rows_);
END $fn$;

CREATE FUNCTION public.erp27_usd_lock_context(c text,line_ text,movements_ text[]) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $fn$
DECLARE acct text; move_ text;
BEGIN
  -- La recepción, incorporación y aprobación siguen el mismo cerrojo de empresa.
  LOCK TABLE public.period_locks IN SHARE MODE NOWAIT;
  PERFORM FROM public.lc_links l WHERE l.company_id=c AND l.active AND l.revoked_at IS NULL FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RAISE EXCEPTION 'BANK_USD_EVIDENCE'; END IF;
  SELECT b.account_id INTO acct FROM public.bank_statement_lines b WHERE b.company_id=c AND b.id=line_;
  IF acct IS NULL THEN RAISE EXCEPTION 'BANK_USD_LINE'; END IF;
  PERFORM FROM public.accounts a WHERE a.company_id=c AND a.id=acct FOR UPDATE NOWAIT;
  PERFORM FROM public.bank_statement_lines b WHERE b.company_id=c AND b.id=line_ AND b.account_id=acct FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RAISE EXCEPTION 'BANK_USD_LINE'; END IF;
  FOR move_ IN SELECT m.id FROM public.poliza_movements m
    JOIN public.polizas j ON j.id=m.poliza_id AND j.company_id=c
    WHERE m.account_id=acct AND m.id=ANY(movements_) ORDER BY m.id
  LOOP
    IF NOT pg_try_advisory_xact_lock(hashtextextended(c||':bank:'||move_,0)) THEN
      RAISE EXCEPTION 'BANK_USD_VERSION';
    END IF;
  END LOOP;
  PERFORM FROM public.polizas j WHERE j.company_id=c AND EXISTS (
    SELECT FROM public.poliza_movements m WHERE m.account_id=acct AND m.poliza_id=j.id AND m.id=ANY(movements_))
    ORDER BY j.id FOR UPDATE OF j NOWAIT;
  PERFORM FROM public.poliza_movements m JOIN public.polizas j ON j.id=m.poliza_id AND j.company_id=c
    WHERE m.account_id=acct AND m.id=ANY(movements_) ORDER BY m.id FOR UPDATE OF m NOWAIT;
END $fn$;

CREATE FUNCTION public.erp27_usd_distribution_result(op public.erp27_usd_distributions) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $fn$
  SELECT op.approval||jsonb_build_object('requestId',op.request_id,'approvedAt',op.approved_at,
    'status',CASE WHEN op.reversed_at IS NULL THEN 'approved' ELSE 'reversed' END,
    'reason',op.approval_reason,'reversedAt',op.reversed_at,'reverseReason',op.reverse_reason)
$fn$;

CREATE FUNCTION public.erp27_usd_distribution_apply(
  p_company text,p_line text,p_movements text[],p_revision text,p_request uuid,p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $fn$
DECLARE plan jsonb; prior public.erp27_usd_distributions; reason_ text:=trim(p_reason);
BEGIN
  PERFORM public.erp27_usd_assert_access(p_company);
  IF p_request IS NULL OR p_revision IS NULL OR p_revision !~ '^[a-f0-9]{64}$'
    OR coalesce(cardinality(p_movements),0) NOT BETWEEN 1 AND 40
    OR reason_ IS NULL OR length(reason_) NOT BETWEEN 8 AND 400 OR reason_ ~ '[[:cntrl:]]'
  THEN RAISE EXCEPTION 'BANK_USD_INPUT'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_company||':usd-distribution:'||p_request,0));
  SELECT * INTO prior FROM public.erp27_usd_distributions d WHERE d.request_id=p_request AND d.company_id=p_company;
  IF FOUND THEN
    IF prior.line_id IS DISTINCT FROM p_line OR prior.approval->>'revision' IS DISTINCT FROM p_revision
      OR prior.approval_reason IS DISTINCT FROM reason_ OR p_movements IS NULL
      OR ARRAY(SELECT m->>'movementId' FROM jsonb_array_elements(prior.approval->'selected') m ORDER BY m->>'movementId')
         IS DISTINCT FROM ARRAY(SELECT m FROM unnest(p_movements) m ORDER BY m)
    THEN RAISE EXCEPTION 'BANK_USD_REQUEST'; END IF;
    RETURN public.erp27_usd_distribution_result(prior);
  END IF;
  PERFORM public.erp27_usd_lock_context(p_company,p_line,p_movements);
  PERFORM public.erp27_usd_assert_access(p_company);
  plan:=public.erp27_usd_distribution_plan(p_company,p_line,p_movements);
  IF plan->>'revision' IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'BANK_USD_VERSION'; END IF;
  INSERT INTO public.erp27_usd_distributions(request_id,company_id,line_id,approval,approval_reason,approved_by)
    VALUES(p_request,p_company,p_line,plan,reason_,auth.uid()) RETURNING * INTO prior;
  INSERT INTO public.bank_statement_matches(id,company_id,bank_line_id,movement_id,poliza_id,matched_amount,
      usd_distribution_id,usd_mxn_amount,usd_rate)
    SELECT gen_random_uuid()::text,p_company,p_line,m->>'movementId',m->>'journalId',(m->>'nominal')::numeric,
      p_request,(m->>'mxn')::numeric,(m->>'rate')::numeric
    FROM jsonb_array_elements(plan->'selected') m ORDER BY m->>'movementId';
  RETURN public.erp27_usd_distribution_result(prior);
END $fn$;

CREATE FUNCTION public.erp27_usd_distribution_list(p_company text,p_line text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $fn$
BEGIN
  PERFORM public.erp27_usd_assert_access(p_company);
  RETURN coalesce((SELECT jsonb_agg(public.erp27_usd_distribution_result(d) ORDER BY d.approved_at,d.request_id)
    FROM public.erp27_usd_distributions d WHERE d.company_id=p_company AND d.line_id=p_line),'[]');
END $fn$;

CREATE FUNCTION public.erp27_usd_distribution_reverse(p_company text,p_request uuid,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE prior public.erp27_usd_distributions; moves text[]; reason_ text:=trim(p_reason); removed int;
BEGIN
  PERFORM public.erp27_usd_assert_access(p_company);
  IF p_request IS NULL OR reason_ IS NULL OR length(reason_) NOT BETWEEN 8 AND 400 OR reason_ ~ '[[:cntrl:]]'
    THEN RAISE EXCEPTION 'BANK_USD_INPUT'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_company||':usd-distribution:'||p_request,0));
  SELECT * INTO prior FROM public.erp27_usd_distributions d WHERE d.request_id=p_request AND d.company_id=p_company FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'BANK_USD_REQUEST'; END IF;
  IF prior.reversed_at IS NOT NULL THEN
    IF prior.reverse_reason IS DISTINCT FROM reason_ THEN RAISE EXCEPTION 'BANK_USD_REQUEST'; END IF;
    RETURN public.erp27_usd_distribution_result(prior);
  END IF;
  SELECT array_agg(m->>'movementId') INTO moves FROM jsonb_array_elements(prior.approval->'selected') m;
  PERFORM public.erp27_usd_lock_context(p_company,prior.line_id,moves);
  PERFORM public.erp27_usd_assert_access(p_company);
  -- Una sustitución del PDF permite revertir el vínculo anterior con
  -- trazabilidad. Los candados contables se comprueban igual que al aplicar.
  IF EXISTS (SELECT FROM public.bank_statement_lines b WHERE b.company_id=p_company AND b.id=prior.line_id
      AND (public.is_period_locked(p_company,b.ejercicio,b.periodo) OR public.is_period_locked(p_company,b.ejercicio,13)
        OR public.rebuild_protected(p_company,b.ejercicio)))
    OR EXISTS (SELECT FROM public.bank_statement_matches m JOIN public.polizas j ON j.id=m.poliza_id AND j.company_id=m.company_id
      WHERE m.company_id=p_company AND m.usd_distribution_id=p_request
        AND (public.is_period_locked(p_company,j.ejercicio,j.periodo) OR public.is_period_locked(p_company,j.ejercicio,13)
          OR public.rebuild_protected(p_company,j.ejercicio)))
  THEN RAISE EXCEPTION 'BANK_USD_PERIOD'; END IF;
  UPDATE public.erp27_usd_distributions d SET reversed_by=auth.uid(),reversed_at=clock_timestamp(),
    reverse_reason=reason_,reverse_xid=pg_current_xact_id()
    WHERE d.company_id=p_company AND d.request_id=p_request RETURNING * INTO prior;
  DELETE FROM public.bank_statement_matches m WHERE m.usd_distribution_id=p_request
    AND m.company_id=p_company AND m.bank_line_id=prior.line_id;
  GET DIAGNOSTICS removed=ROW_COUNT;
  IF removed<>cardinality(moves) THEN RAISE EXCEPTION 'BANK_USD_VERSION'; END IF;
  RETURN public.erp27_usd_distribution_result(prior);
END $fn$;

REVOKE ALL ON FUNCTION public.erp27_usd_assert_access(text),public.erp27_usd_match_guard(),
  public.erp27_usd_protect_evidence(),public.erp27_usd_book_candidates(text,text,numeric,numeric,text[]),
  public.erp27_usd_distribution_plan(text,text,text[]),public.erp27_usd_distribution_candidates(text,text,text),
  public.erp27_usd_lock_context(text,text,text[]),public.erp27_usd_distribution_result(public.erp27_usd_distributions),
  public.erp27_usd_distribution_preview(text,text,text[]),public.erp27_usd_distribution_apply(text,text,text[],text,uuid,text),
  public.erp27_usd_distribution_list(text,text),public.erp27_usd_distribution_reverse(text,uuid,text)
  FROM PUBLIC,anon,authenticated,service_role,authenticator;
GRANT EXECUTE ON FUNCTION public.erp27_usd_distribution_preview(text,text,text[]),
  public.erp27_usd_distribution_candidates(text,text,text),
  public.erp27_usd_distribution_apply(text,text,text[],text,uuid,text),
  public.erp27_usd_distribution_list(text,text),public.erp27_usd_distribution_reverse(text,uuid,text)
  TO authenticated;
NOTIFY pgrst,'reload schema';
