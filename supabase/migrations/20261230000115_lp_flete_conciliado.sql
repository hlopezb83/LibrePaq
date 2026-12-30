-- Mantenimiento administrativo para fletes en MXN de pago único.
-- Sin acceso desde PostgREST. La revisión identifica las dos pólizas completas.
CREATE TABLE public.lp_freight_classifications (
  request_id uuid PRIMARY KEY,
  company_id text NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  purchase_event uuid NOT NULL, adjustment_event uuid NOT NULL, adjustment_source uuid NOT NULL,
  invoice_uuid text NOT NULL, rep_uuid text NOT NULL, purchase_id text NOT NULL, payment_id text NOT NULL,
  bank_line_id text NOT NULL, bank_movement_id text NOT NULL, paid numeric NOT NULL CHECK(paid>0),
  changes jsonb NOT NULL CHECK(jsonb_array_length(changes)=8),
  purchase_revision text NOT NULL, payment_revision text NOT NULL,
  reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 12 AND 400),
  actor text NOT NULL DEFAULT session_user, executed_as text NOT NULL DEFAULT current_user,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  UNIQUE(company_id,purchase_id), UNIQUE(company_id,payment_id),
  UNIQUE(company_id,adjustment_event), UNIQUE(company_id,adjustment_source)
);
ALTER TABLE public.lp_freight_classifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lp_freight_classifications FROM PUBLIC,anon,authenticated,service_role,authenticator;

-- La protección de LibreCarga admite solo las cuentas autorizadas por la bitácora
-- de esta transacción. Nunca cambia vínculos, importes u otros campos de la fila.
DO $guard$
DECLARE
  fn regprocedure:='public.lc_protect_journal()'::regprocedure;
  src text:=pg_get_functiondef(fn);
  marker text:=$old$    target:=CASE WHEN TG_OP='INSERT' THEN NEW.poliza_id ELSE OLD.poliza_id END;$old$;
  extra text:=$new$    IF TG_OP='UPDATE' AND OLD.account_code='999-99-999'
      AND (to_jsonb(NEW)-ARRAY['account_id','account_code','account_name']) =
          (to_jsonb(OLD)-ARRAY['account_id','account_code','account_name'])
      AND EXISTS(
        SELECT FROM public.lp_freight_classifications h
        JOIN public.polizas j ON j.company_id=h.company_id AND j.id=h.purchase_id
        CROSS JOIN LATERAL jsonb_array_elements(h.changes) x
        WHERE h.purchase_id=OLD.poliza_id AND h.xid=pg_current_xact_id() AND h.actor=session_user
          AND j.origin='ADD_AUTO' AND j.review_status='APROBADA' AND j.cfdi_uuid=h.invoice_uuid
          AND x->>'id'=OLD.id AND x->>'journal'=OLD.poliza_id AND x->>'fromId'=OLD.account_id
          AND x->>'toId'=NEW.account_id AND x->>'toCode'=NEW.account_code AND x->>'toName'=NEW.account_name
      ) THEN RETURN NEW; END IF;
$new$;
BEGIN
  IF (SELECT md5(replace(prosrc,E'\r\n',E'\n')) FROM pg_proc WHERE oid=fn) IS DISTINCT FROM '75a8cee67d6a36aa7a9be99db737adab'
      OR array_length(string_to_array(src,marker),1)<>2 THEN RAISE EXCEPTION 'LP_FREIGHT_GUARD_VERSION'; END IF;
  EXECUTE replace(src,marker,extra||marker);
END $guard$;

-- Un cierre histórico identificado no debe volver a saldar el mismo pasivo.
-- Mantiene visible el evento para que se pueda rechazar por el flujo ordinario.
CREATE FUNCTION public.lp_freight_duplicate_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF EXISTS (SELECT FROM public.lp_freight_classifications h WHERE h.company_id=NEW.company_id
     AND (h.adjustment_event=NEW.id OR h.adjustment_source::text=NEW.source)) THEN
    IF NEW.data->>'state'='cancelled' AND NEW.poliza_id IS NULL AND NEW.status='linked' THEN
      RETURN NEW;
    END IF;
    IF NEW.status IN ('approved','linked') OR NEW.poliza_id IS NOT NULL THEN
      RAISE EXCEPTION 'LP_FREIGHT_ALREADY_PAID';
    END IF;
    IF NEW.status IN ('pending','blocked') THEN
      NEW.status:='blocked';
      NEW.reason:='Cierre histórico cubierto por un REP conciliado. Revisar y rechazar sin generar otra póliza.';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.lp_freight_duplicate_guard() FROM PUBLIC,anon,authenticated,service_role,authenticator;
CREATE TRIGGER lc_freight_adjustment BEFORE INSERT OR UPDATE ON public.lc_proposals
  FOR EACH ROW WHEN (NEW.kind='adjustment') EXECUTE FUNCTION public.lp_freight_duplicate_guard();

-- El operador entrega identificadores y revisiones verificadas, nunca SQL ni cuentas libres.
CREATE FUNCTION public.lp_classify_matched_freight(
  c text, request_ uuid, purchase_ text, payment_ text, purchase_revision_ text, payment_revision_ text,
  purchase_event_ uuid, bank_line_ text, adjustment_event_ uuid, adjustment_source_ uuid, reason_ text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' SET timezone='UTC' AS $$
DECLARE
  d public.polizas; e public.polizas; inv public.cfdi_documents; rep public.cfdi_documents;
  b public.bank_statement_lines; m public.poliza_movements; purchase public.lc_proposals;
  existing public.lp_freight_classifications; entries jsonb; n int; tax numeric; held numeric;
  amount numeric; base numeric; posting date; j public.polizas; doc public.cfdi_documents;
  result jsonb; roles_before jsonb; roles_after jsonb;
BEGIN
  IF current_user<>'postgres' THEN RAISE EXCEPTION 'LP_FREIGHT_OPERATOR'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('lp:classify:'||c,0));
  SELECT * INTO existing FROM public.lp_freight_classifications WHERE request_id=request_;
  IF FOUND THEN
    IF (existing.company_id,existing.purchase_id,existing.payment_id,existing.purchase_revision,
        existing.payment_revision,existing.purchase_event,existing.bank_line_id,existing.adjustment_event,
        existing.adjustment_source,existing.reason) IS DISTINCT FROM
       (c,purchase_,payment_,purchase_revision_,payment_revision_,purchase_event_,bank_line_,
        adjustment_event_,adjustment_source_,reason_) THEN RAISE EXCEPTION 'LP_FREIGHT_REQUEST'; END IF;
    RETURN jsonb_build_object('request',request_,'applied',false,'previouslyRecorded',true);
  END IF;
  LOCK TABLE public.period_locks IN SHARE MODE NOWAIT;
  LOCK TABLE public.lc_proposals IN SHARE ROW EXCLUSIVE MODE NOWAIT;
  IF public.bank_registry_guard_active(c) THEN RAISE EXCEPTION 'LP_FREIGHT_BANK_REVIEW'; END IF;
  SELECT * INTO STRICT d FROM public.polizas WHERE company_id=c AND id=purchase_ FOR UPDATE NOWAIT;
  SELECT * INTO STRICT e FROM public.polizas WHERE company_id=c AND id=payment_ FOR UPDATE NOWAIT;
  posting:=d.fecha::date;
  IF d.tipo<>'DIARIO' OR e.tipo<>'EGRESO' OR e.fecha::date IS DISTINCT FROM posting
    OR d.ejercicio<>extract(year FROM posting) OR d.periodo<>extract(month FROM posting)
    OR (e.ejercicio,e.periodo) IS DISTINCT FROM (d.ejercicio,d.periodo)
    OR public.is_period_locked(c,d.ejercicio,d.periodo) OR public.is_period_locked(c,d.ejercicio,13)
    THEN RAISE EXCEPTION 'LP_FREIGHT_PERIOD'; END IF;
  PERFORM FROM public.poliza_movements WHERE poliza_id IN (d.id,e.id) ORDER BY id FOR UPDATE NOWAIT;
  PERFORM FROM public.poliza_cfdis WHERE poliza_id IN (d.id,e.id) FOR SHARE NOWAIT;
  SELECT * INTO STRICT b FROM public.bank_statement_lines WHERE company_id=c AND id=bank_line_ FOR UPDATE NOWAIT;
  SELECT * INTO STRICT m FROM public.poliza_movements WHERE poliza_id=e.id AND id=b.matched_movement_id;
  SELECT * INTO STRICT purchase FROM public.lc_proposals WHERE company_id=c AND id=purchase_event_;
  FOR j IN SELECT * FROM public.polizas WHERE id IN (d.id,e.id) LOOP
    SELECT * INTO STRICT doc FROM public.cfdi_documents WHERE company_id=c AND poliza_id=j.id FOR SHARE NOWAIT;
    IF j.origin IS DISTINCT FROM 'ADD_AUTO' OR j.system_job_key IS NOT NULL OR j.approved_at IS NOT NULL
       OR j.approved_by IS NOT NULL OR NOT public.lc_posted(c,j.id,j.cfdi_uuid)
       OR EXISTS(SELECT FROM public.add_ratifications WHERE company_id=c AND journal_id=j.id)
       OR doc.direction IS DISTINCT FROM 'RECIBIDO' OR doc.status_sat IS DISTINCT FROM 'VIGENTE'
       OR doc.uuid IS DISTINCT FROM j.cfdi_uuid OR doc.uuid IS NULL OR nullif(doc.xml_raw,'') IS NULL
       OR coalesce(doc.is_foreign_no_cfdi,false)
       OR (SELECT count(*) FROM public.poliza_cfdis WHERE company_id=c AND poliza_id=j.id)<>1
       OR NOT EXISTS(SELECT FROM public.poliza_cfdis WHERE company_id=c AND poliza_id=j.id AND cfdi_uuid=doc.uuid)
       OR (public.sat_in_scope(c) AND NOT EXISTS (SELECT FROM public.sat_watch w WHERE w.company_id=c
           AND w.doc=doc.id AND w.uuid=upper(doc.uuid) AND w.verified=doc.status_sat AND w.priority<=0
           AND w.checked_at>=now()-interval '24 hours' AND w.last_error IS NULL))
       THEN RAISE EXCEPTION 'LP_FREIGHT_DOCUMENT'; END IF;
    IF public.erp27_mcp_proof(j,doc)->>'currentRevision' IS DISTINCT FROM
      (CASE WHEN j.id=d.id THEN purchase_revision_ ELSE payment_revision_ END)
      THEN RAISE EXCEPTION 'LP_FREIGHT_REVISION'; END IF;
    IF j.id=d.id THEN inv:=doc; ELSE rep:=doc; END IF;
  END LOOP;
  base:=inv.subtotal; tax:=inv.iva_trasladado; held:=inv.iva_retenido; amount:=inv.total;
  IF inv.tipo_comprobante IS DISTINCT FROM 'I' OR rep.tipo_comprobante IS DISTINCT FROM 'P'
    OR inv.metodo_pago IS DISTINCT FROM 'PPD' OR inv.moneda IS DISTINCT FROM 'MXN'
    OR inv.emisor_rfc IS NULL OR inv.emisor_rfc IS DISTINCT FROM rep.emisor_rfc
    OR NOT EXISTS(SELECT FROM public.companies WHERE id=c AND rfc=inv.receptor_rfc AND rfc=rep.receptor_rfc)
    OR inv.fecha::date IS DISTINCT FROM posting OR base IS NULL OR base<=0
    OR tax IS DISTINCT FROM round(base*0.16,2) OR held IS DISTINCT FROM round(base*0.04,2)
    OR amount IS DISTINCT FROM base+tax-held OR held<=0 OR tax<=held
    OR coalesce(inv.descuento,0)<>0 OR coalesce(inv.isr_retenido,0)<>0
    OR (SELECT count(*) FROM public.erp27_mcp_payments(rep))<>1
    OR NOT EXISTS(SELECT FROM public.erp27_mcp_payment_details(rep) a WHERE a.invoice=upper(inv.uuid)
       AND a.payment_source='vault_xml' AND a.payment_unit='MXN'
       AND a.partial_no='1' AND a.paid_on=posting::text AND a.unit='MXN' AND a.paid::numeric=amount AND a.balance::numeric=0)
    THEN RAISE EXCEPTION 'LP_FREIGHT_REP'; END IF;
  PERFORM public.bank_registry_add_detail(e,m,true);
  IF purchase.kind<>'purchase' OR purchase.status<>'linked' OR purchase.poliza_id IS DISTINCT FROM d.id
    OR purchase.data->>'uuid' IS DISTINCT FROM inv.uuid OR purchase.data->>'state' IS DISTINCT FROM 'active'
    OR purchase.data->>'currency' IS DISTINCT FROM 'MXN' OR (purchase.data->>'amount')::numeric IS DISTINCT FROM amount
    OR EXISTS(SELECT FROM public.lc_proposals p WHERE p.company_id=c AND p.id<>purchase.id
       AND (p.poliza_id IN (d.id,e.id) OR (p.status IN ('approved','linked')
         AND upper(p.data->>'relatedUuid')=upper(inv.uuid))))
    OR EXISTS(SELECT FROM public.lc_proposals p WHERE p.company_id=c AND
       (p.id=adjustment_event_ OR (p.kind='adjustment' AND p.source=adjustment_source_::text))
       AND (p.status IN ('approved','linked') OR p.poliza_id IS NOT NULL))
    THEN RAISE EXCEPTION 'LP_FREIGHT_LINK'; END IF;
  IF b.account_id IS DISTINCT FROM m.account_id OR b.cargo_banco IS DISTINCT FROM amount
    OR b.abono_banco IS DISTINCT FROM 0 OR b.fecha::date IS DISTINCT FROM posting
    OR (b.ejercicio,b.periodo) IS DISTINCT FROM (e.ejercicio,e.periodo)
    OR m.abono IS DISTINCT FROM amount OR m.cargo IS DISTINCT FROM 0 OR m.line_position IS DISTINCT FROM 2
    OR NOT EXISTS(SELECT FROM public.accounts a WHERE a.company_id=c AND a.id=b.account_id AND a.code=m.account_code
         AND a.is_affectable AND a.currency='MXN' AND a.type='ACTIVO' AND a.code LIKE '102-%')
    OR EXISTS(SELECT FROM public.bank_statement_matches t WHERE t.company_id=c
         AND (t.poliza_id IN (d.id,e.id) OR t.bank_line_id=b.id))
    OR EXISTS(SELECT FROM public.bank_statement_lines s JOIN public.poliza_movements v ON v.id=s.matched_movement_id
         WHERE v.poliza_id IN (d.id,e.id) AND s.id<>b.id)
    THEN RAISE EXCEPTION 'LP_FREIGHT_MATCH'; END IF;
  IF (SELECT count(*) FROM public.poliza_movements WHERE poliza_id IN (d.id,e.id))<>9
    OR EXISTS(SELECT FROM public.poliza_movements v JOIN public.polizas p ON p.id=v.poliza_id
      WHERE v.poliza_id IN (d.id,e.id) AND (v.cfdi_uuid IS DISTINCT FROM p.cfdi_uuid
        OR coalesce(v.cargo_me,0)<>0 OR coalesce(v.abono_me,0)<>0))
    THEN RAISE EXCEPTION 'LP_FREIGHT_LINES'; END IF;
  PERFORM FROM public.accounts WHERE company_id=c ORDER BY id FOR SHARE NOWAIT;
  PERFORM FROM public.lc_line_roles l JOIN public.poliza_movements v ON v.id=l.movement_id
    WHERE v.poliza_id IN (d.id,e.id) FOR UPDATE OF l NOWAIT;
  WITH spec(journal,pos,dr,cr,code) AS (VALUES
    (d.id,1,base,0,'501-08-001'), (d.id,2,tax,0,'119-01-001'),
    (d.id,3,0,held,'216-10-001'), (d.id,4,0,amount,'201-01-001'),
    (e.id,1,amount,0,'201-01-001'), (e.id,3,tax-held,0,'118-01-001'),
    (e.id,4,held,0,'119-01-002'), (e.id,5,0,tax,'119-01-001')
  )
  SELECT jsonb_agg(jsonb_build_object('id',v.id,'journal',v.poliza_id,'fromId',v.account_id,
      'fromCode',v.account_code,'fromName',v.account_name,'toId',a.id,'toCode',a.code,'toName',a.name,
      'debit',v.cargo,'credit',v.abono) ORDER BY v.id),count(DISTINCT (s.journal,s.pos))
    INTO entries,n
    FROM spec s JOIN public.poliza_movements v ON v.poliza_id=s.journal AND v.line_position=s.pos
      AND v.cargo=s.dr AND v.abono=s.cr AND v.account_code='999-99-999'
    JOIN public.accounts old_a ON old_a.company_id=c AND old_a.id=v.account_id AND old_a.code=v.account_code
    JOIN public.accounts a ON a.company_id=c AND a.code=s.code AND a.is_affectable AND a.currency='MXN'
    LEFT JOIN public.lc_line_roles l ON l.movement_id=v.id
    WHERE old_a.currency='MXN' AND NOT public.bank_registry_is_bank(a)
      AND NOT EXISTS(SELECT FROM public.lc_mappings k WHERE k.company_id=c AND k.account_id=a.id
          AND (k.key LIKE 'bank:%' OR k.key LIKE 'cash:%'))
      AND ((s.journal=d.id AND l.company_id=c) OR (s.journal=e.id AND l.movement_id IS NULL))
      AND (s.journal<>d.id OR s.pos<>1 OR upper(trim(v.concepto)) LIKE 'FLETE%');
  IF n<>8 OR jsonb_array_length(entries)<>8 THEN RAISE EXCEPTION 'LP_FREIGHT_PLAN'; END IF;
  SELECT jsonb_agg(to_jsonb(l) ORDER BY l.movement_id) INTO roles_before FROM public.lc_line_roles l
    JOIN public.poliza_movements v ON v.id=l.movement_id WHERE v.poliza_id=d.id;
  INSERT INTO public.lp_freight_classifications(request_id,company_id,purchase_event,adjustment_event,
    adjustment_source,invoice_uuid,rep_uuid,purchase_id,payment_id,bank_line_id,bank_movement_id,
    paid,changes,purchase_revision,payment_revision,reason)
    VALUES(request_,c,purchase.id,adjustment_event_,adjustment_source_,inv.uuid,rep.uuid,d.id,e.id,b.id,m.id,
           amount,entries,purchase_revision_,payment_revision_,reason_);
  UPDATE public.poliza_movements v SET account_id=x->>'toId',account_code=x->>'toCode',account_name=x->>'toName'
    FROM jsonb_array_elements(entries) x WHERE v.id=x->>'id' AND v.poliza_id=x->>'journal'
      AND v.account_id=x->>'fromId' AND v.account_code='999-99-999';
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>8 THEN RAISE EXCEPTION 'LP_FREIGHT_CHANGED'; END IF;
  UPDATE public.lc_line_roles l SET category=a.category,is_receipt=a.is_receipt,is_payment=a.is_payment
    FROM public.poliza_movements v JOIN public.lc_account_roles a ON a.company_id=c AND a.id=v.account_id
    WHERE l.company_id=c AND l.movement_id=v.id AND v.poliza_id=d.id
      AND (l.category,l.is_receipt,l.is_payment) IS DISTINCT FROM (a.category,a.is_receipt,a.is_payment);
  SELECT jsonb_agg(to_jsonb(l) ORDER BY l.movement_id) INTO roles_after FROM public.lc_line_roles l
    JOIN public.poliza_movements v ON v.id=l.movement_id WHERE v.poliza_id=d.id;
  IF (SELECT to_jsonb(s) FROM public.bank_statement_lines s WHERE s.id=b.id) IS DISTINCT FROM to_jsonb(b)
    OR (SELECT to_jsonb(v) FROM public.poliza_movements v WHERE v.id=m.id) IS DISTINCT FROM to_jsonb(m)
    OR (SELECT to_jsonb(p) FROM public.lc_proposals p WHERE p.id=purchase.id) IS DISTINCT FROM to_jsonb(purchase)
    OR EXISTS(SELECT FROM public.poliza_movements v WHERE v.poliza_id IN (e.id,d.id) AND v.account_code='999-99-999')
    THEN RAISE EXCEPTION 'LP_FREIGHT_INVARIANT'; END IF;
  result:=jsonb_build_object('request',request_,'applied',true,'lines',n,'bankLine',b.id,
    'bankMovement',m.id,'purchase',purchase.id,'rep',rep.uuid,'amount',amount,'adjustment',adjustment_event_);
  INSERT INTO public.company_audit_logs(id,company_id,actor_user_id,actor_email,action,entity_type,entity_id,metadata)
    SELECT gen_random_uuid()::text,c,NULL,'','RECLASSIFY_MATCHED_FREIGHT','poliza',p.id,
      result||jsonb_build_object('operator',session_user,'reason',reason_,'changes',entries,
          'rolesBefore',roles_before,'rolesAfter',roles_after,'previousRevision',
          CASE WHEN p.id=d.id THEN purchase_revision_ ELSE payment_revision_ END,
          'currentRevision',public.erp27_mcp_proof(p,cf)->>'currentRevision')
      FROM public.polizas p JOIN public.cfdi_documents cf ON cf.company_id=p.company_id AND cf.poliza_id=p.id
      WHERE p.id IN (d.id,e.id) AND p.company_id=c;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>2 THEN RAISE EXCEPTION 'LP_FREIGHT_AUDIT'; END IF;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.lp_classify_matched_freight(text,uuid,text,text,text,text,uuid,text,uuid,uuid,text)
  FROM PUBLIC,anon,authenticated,service_role,authenticator;
