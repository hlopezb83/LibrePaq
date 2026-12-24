-- Cartera del ejercicio de prueba. Solo se aprueban propuestas recalculadas
-- en el libro vigente y con sus importes respaldados por el expediente.
CREATE OR REPLACE FUNCTION public.rebuild_outstanding(r public.rebuild_runs,bk uuid,invoice_uuid text) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE
 inv public.rebuild_post_events; actual public.cfdi_documents; mapped jsonb; total numeric; due numeric;
 book_due numeric; last_day date; payments int:=0; application record; item jsonb; paid numeric; released numeric;
BEGIN
 IF invoice_uuid IS NULL OR btrim(invoice_uuid)='' OR NOT EXISTS(SELECT FROM public.rebuild_books
   WHERE id=bk AND run_id=r.id AND kind IN ('draft','recovery')) THEN RAISE invalid_parameter_value; END IF;
 SELECT e.* INTO inv FROM public.rebuild_post_events e JOIN public.rebuild_posted p
   ON p.run_id=e.run_id AND p.packet=e.packet AND p.book=bk
   WHERE e.run_id=r.id AND e.step='approve' AND e.kind='entry' AND NOT e.detail ? 'settlement'
     AND upper(e.detail#>>'{source,uuid}')=upper(invoice_uuid);
 IF NOT FOUND THEN RAISE EXCEPTION 'Falta la factura de crédito aprobada en este libro.' USING ERRCODE='22023'; END IF;
 SELECT * INTO actual FROM public.cfdi_documents c WHERE c.id=inv.detail#>>'{source,id}' AND c.company_id=r.company_id
   AND c.tipo_comprobante='I' AND c.metodo_pago='PPD' AND c.status_sat='VIGENTE' AND c.poliza_id IS NULL;
 IF NOT FOUND OR public.rebuild_doc_digest(actual) IS DISTINCT FROM inv.detail#>>'{source,hash}'
    THEN RAISE EXCEPTION 'La factura aprobada cambió o perdió vigencia.' USING ERRCODE='22023'; END IF;
 SELECT jsonb_agg(jsonb_set(l,'{account}',to_jsonb(new_acc.id)) ORDER BY pos) INTO mapped
 FROM jsonb_array_elements(inv.detail->'lines') WITH ORDINALITY t(l,pos)
 JOIN public.rebuild_accounts old_acc ON old_acc.book_id=inv.book AND old_acc.id::text=l->>'account'
 JOIN public.rebuild_accounts new_acc ON new_acc.book_id=bk AND new_acc.source_id=old_acc.source_id
    AND new_acc.currency=old_acc.currency AND new_acc.nature=old_acc.nature AND new_acc.sat_group=old_acc.sat_group
    AND new_acc.postable AND NOT new_acc.is_bank;
 IF jsonb_array_length(mapped) IS DISTINCT FROM jsonb_array_length(inv.detail->'lines')
   THEN RAISE EXCEPTION 'No hay equivalencia íntegra de la póliza en el libro activo.' USING ERRCODE='22023'; END IF;
 total:=(inv.detail#>>'{source,total}')::numeric; due:=total;
 book_due:=(inv.detail#>>'{source,totalMxn}')::numeric;
 last_day:=(inv.detail->>'date')::date;
 -- Expandir solo aplicaciones del mismo ejercicio. Un REP múltiple consume una
 -- línea bancaria y actualiza cada factura de su desglose una vez.
 FOR application IN SELECT e.detail AS d,p.packet AS posted,t.entry AS applied
   FROM public.rebuild_post_events e
   CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN e.detail#>>'{settlement,kind}'='group'
     THEN e.detail#>'{settlement,items}' ELSE jsonb_build_array(e.detail->'settlement') END) t(entry)
   LEFT JOIN public.rebuild_posted p ON p.run_id=e.run_id AND p.packet=e.packet AND p.book=bk
   WHERE e.run_id=r.id AND e.step='approve' AND e.detail ? 'settlement'
     AND upper(t.entry->>'invoice')=upper(invoice_uuid)
     AND e.detail#>>'{settlement,kind}' IN ('credit','payment','foreign','group') ORDER BY e.revision LOOP
   item:=application.applied; paid:=(item->>'amount')::numeric; released:=(item->>'bookAmount')::numeric;
   IF application.posted IS NULL OR (item->>'before')::numeric IS DISTINCT FROM due OR
     paid IS NULL OR paid<=0 OR paid>due OR released IS NULL OR released<=0 OR released>book_due OR
     (item->>'after')::numeric IS DISTINCT FROM due-paid OR (application.d->>'date')::date<last_day
     THEN RAISE EXCEPTION 'Las aplicaciones de la factura requieren revisión.' USING ERRCODE='22023'; END IF;
   due:=due-paid; book_due:=book_due-released; last_day:=(application.d->>'date')::date;
   IF application.d#>>'{settlement,kind}' IN ('payment','group','foreign') THEN payments:=payments+1; END IF;
 END LOOP;
 IF (due=0)<>(book_due=0) THEN RAISE invalid_parameter_value; END IF;
 RETURN jsonb_build_object('packet',inv.packet,'detail',jsonb_set(inv.detail,'{lines}',mapped),
   'original',total::text,'balance',due::text,'bookBalance',book_due::text,'lastDate',last_day,'paymentCount',payments);
END $$;

CREATE OR REPLACE FUNCTION public.rebuild_doc_plan(r public.rebuild_runs,bk uuid,choice jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path='' SET timezone='UTC' AS $$
DECLARE d public.cfdi_documents; plan jsonb; origin jsonb;
BEGIN
 IF choice ? 'valuation' THEN
   RETURN public.rebuild_valuation_plan(r,bk,choice);
 END IF;
 IF jsonb_typeof(choice) IS DISTINCT FROM 'object' OR jsonb_typeof(choice->'id') IS DISTINCT FROM 'string'
   OR NOT EXISTS(SELECT FROM public.rebuild_books WHERE id=bk AND run_id=r.id AND kind IN ('draft','recovery'))
   THEN RAISE invalid_parameter_value; END IF;
 SELECT * INTO d FROM public.cfdi_documents WHERE company_id=r.company_id AND id=choice->>'id';
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 IF choice ? 'applied' THEN plan:=public.rebuild_foreign_plan(r,bk,choice);
 ELSIF d.tipo_comprobante='P' AND jsonb_typeof(d.related_docs)='array' AND
    (CASE WHEN jsonb_typeof(d.related_docs)='array' THEN jsonb_array_length(d.related_docs) ELSE 0 END)>1
   THEN plan:=public.rebuild_multi_plan(r,bk,choice);
 ELSIF d.tipo_comprobante='E' THEN plan:=public.rebuild_credit_plan(r,bk,choice);
 ELSIF d.tipo_comprobante='P' THEN plan:=public.rebuild_receipt_plan(r,bk,choice);
 ELSIF d.tipo_comprobante='I' AND d.metodo_pago='PUE' THEN plan:=public.rebuild_paid_plan(r,bk,choice);
 ELSE plan:=public.rebuild_deferred_plan(r,bk,choice);
 END IF;
 origin:=coalesce(plan->'source',plan->'invoiceSource');
 IF origin->>'id' IS DISTINCT FROM d.id OR origin->>'uuid' IS DISTINCT FROM d.uuid
    OR origin->>'hash' IS DISTINCT FROM public.rebuild_doc_digest(d)
    OR extract(year FROM (plan->>'date')::date) IS DISTINCT FROM r.fiscal_year
    OR extract(month FROM (plan->>'date')::date) IS DISTINCT FROM (plan->>'period')::int
    OR jsonb_typeof(plan->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(plan->'lines') NOT BETWEEN 2 AND 100
    OR EXISTS(SELECT FROM jsonb_array_elements(plan->'lines') l LEFT JOIN public.rebuild_accounts a ON a.book_id=bk
       AND a.id::text=l->>'account' AND a.postable AND NOT a.is_bank
      WHERE a.id IS NULL OR (l->>'debit' IS NULL OR l->>'credit' IS NULL)
        OR (l->>'debit')::numeric<0 OR (l->>'credit')::numeric<0
        OR ((l->>'debit')::numeric>0)=((l->>'credit')::numeric>0)
        OR (l ? 'nominal' AND round((l->>'nominal')::numeric*coalesce(l->>'rate',plan->>'rate')::numeric,2)
          IS DISTINCT FROM (l->>'debit')::numeric+(l->>'credit')::numeric))
    OR EXISTS(SELECT FROM jsonb_array_elements(plan->'lines') l HAVING count(*)<>count(DISTINCT l->>'account')
       OR sum((l->>'debit')::numeric)<>sum((l->>'credit')::numeric))
    THEN RAISE EXCEPTION 'Revisa la conversión, el periodo y el balance de la póliza.' USING ERRCODE='22023'; END IF;
 RETURN plan;
END $$;

CREATE OR REPLACE FUNCTION public.exercise_posting(p_company text,p_year int,p_action text,p_data jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
DECLARE
 who uuid:=auth.uid(); mode text; r public.rebuild_runs; y public.rebuild_years; a uuid; b uuid; dest uuid;
 last_event public.rebuild_post_events; original public.rebuild_post_events; prior public.rebuild_post_events;
 revision_now int; req uuid; pack uuid; proof uuid; note text; op text; details jsonb; ledger jsonb;
 check_data jsonb; alerts jsonb; seal text; owner_ok boolean; pending boolean; completed boolean;
 result jsonb; choices jsonb; records jsonb; lines jsonb; dt date; per int; moves jsonb; basis jsonb; tax_alerts jsonb;
 valuation_due boolean; valued boolean; valuation_action boolean; portfolio jsonb;
BEGIN
 SELECT permission INTO mode FROM public.rebuild_access WHERE company_id=p_company AND fiscal_year=p_year AND actor=who FOR SHARE;
 IF auth.role() IS DISTINCT FROM 'authenticated' OR who IS NULL OR mode IS NULL OR
    public.fiscal_dossier_staff(p_company,CASE WHEN mode='review' THEN 'CONTADOR' ELSE 'AUXILIAR' END) IS NOT TRUE
    THEN RAISE insufficient_privilege; END IF;
 IF p_action IS NULL OR p_action NOT IN ('list','prepare','review','approve','reject') OR
    jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR octet_length(p_data::text)>20000 OR
    (p_action='list' AND p_data<>'{}') THEN RAISE invalid_parameter_value; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('rebuild:'||p_company||':'||p_year,0));
 SELECT * INTO r FROM public.rebuild_runs WHERE company_id=p_company AND fiscal_year=p_year FOR SHARE;
 SELECT * INTO y FROM public.rebuild_years WHERE run_id=r.id FOR UPDATE;
 IF NOT FOUND OR y.generation=0 THEN RAISE insufficient_privilege; END IF;
 SELECT id INTO a FROM public.rebuild_books WHERE run_id=r.id AND kind='snapshot';
 SELECT id INTO b FROM public.rebuild_books WHERE run_id=r.id AND kind='draft';
 IF y.active_book=a OR NOT EXISTS(SELECT FROM public.rebuild_books WHERE id=y.active_book AND run_id=r.id
    AND kind IN ('draft','recovery')) THEN RAISE insufficient_privilege; END IF;
 owner_ok:=who=y.owner_id AND public.fiscal_firm_owner(p_company) IS NOT DISTINCT FROM who::text;
 SELECT * INTO last_event FROM public.rebuild_post_events WHERE run_id=r.id ORDER BY revision DESC LIMIT 1;
 revision_now:=coalesce(last_event.revision,0);
 pending:=coalesce(last_event.step IN ('prepare','review'),false);
 completed:=EXISTS(SELECT FROM public.rebuild_carry WHERE run_id=r.id);
 IF p_action<>'list' THEN
   IF NOT y.enabled OR (p_action='prepare' AND (mode<>'prepare' OR who=y.owner_id))
     OR (p_action<>'prepare' AND mode<>'review') THEN RAISE insufficient_privilege; END IF;
   req:=(p_data->>'request')::uuid; note:=btrim(p_data->>'reason');
   IF req IS NULL OR jsonb_typeof(p_data->'reason') IS DISTINCT FROM 'string' OR length(note) NOT BETWEEN 12 AND 400
     THEN RAISE invalid_parameter_value; END IF;
   SELECT * INTO prior FROM public.rebuild_post_events WHERE run_id=r.id AND request=req;
   IF FOUND THEN
     IF prior.actor<>who OR prior.step<>p_action OR prior.payload<>p_data THEN RAISE insufficient_privilege; END IF;
     RETURN prior.receipt;
   END IF;
   IF completed OR p_data->'generation' IS DISTINCT FROM to_jsonb(y.generation)
     OR p_data->>'book' IS DISTINCT FROM y.active_book::text OR p_data->'revision' IS DISTINCT FROM to_jsonb(revision_now)
     OR p_data->>'run' IS DISTINCT FROM r.id::text THEN RAISE serialization_failure; END IF;
   PERFORM pg_advisory_xact_lock(hashtextextended('fiscal-evidence:'||p_company,0));
   IF p_action='approve' THEN
     PERFORM pg_advisory_xact_lock(hashtextextended('rebuild:'||p_company||':'||(p_year+1),0));
     LOCK TABLE public.accounts,public.polizas,public.poliza_movements,public.period_locks,public.lc_links,
       public.bank_statement_lines,public.cfdi_documents,public.fiscal_evidence,public.erp27_reviews,
       public.lc_mappings,public.lc_rep_applications,public.sat_efos_69b,public.third_parties,public.erp27_bank_evidence,public.erp27_bank_catalogs,public.fixed_assets,public.fixed_asset_depreciation_entries,
       public.inventory_periods,public.fiscal_loss_carryforwards,public.annual_tax_snapshots,public.lc_proposals,public.lc_incidents,
       public.fiscal_company_grants,public.fiscal_firms,public.workspace_members,public.company_member_access,
       public.user_profiles,public.organizations,public.rebuild_access IN SHARE MODE NOWAIT;
     owner_ok:=who=y.owner_id AND public.fiscal_firm_owner(p_company) IS NOT DISTINCT FROM who::text;
   END IF;
 END IF;
 ledger:=public.exercise_ledger(p_company,p_year,y.generation);
 check_data:=public.rebuild_year_checks(r,a,b);
 alerts:=check_data->'postingAlerts';
 tax_alerts:=check_data->'taxAlerts';
 IF public.rebuild_unposted(r) THEN
    tax_alerts:=tax_alerts||'["Quedan comprobantes sin póliza en este ejercicio. Concílialos antes del cierre."]';
 END IF;
 IF EXISTS(SELECT FROM public.rebuild_post_events e LEFT JOIN public.cfdi_documents d
      ON d.company_id=r.company_id AND d.id=e.detail#>>'{source,id}'
      WHERE e.run_id=r.id AND e.step='approve' AND e.detail ? 'source'
        AND (d.id IS NULL OR public.rebuild_doc_digest(d) IS DISTINCT FROM e.detail#>>'{source,hash}')) THEN
    alerts:=alerts||'["Cambió un documento contabilizado. Detén el diario y verifica la versión."]';
 END IF;
 -- Una cuenta transitoria no identifica un proveedor ni un cliente final.
 IF EXISTS(SELECT FROM public.lc_mappings m JOIN public.rebuild_accounts a1 ON a1.source_id=m.account_id
   AND a1.book_id=y.active_book WHERE m.company_id=p_company AND m.key IN ('role:unapplied_receipt','role:unapplied_payment')
   AND coalesce(a1.opening,0)+coalesce((SELECT sum(CASE WHEN a1.nature='DEUDORA' THEN 1 ELSE -1 END*
      ((mv->>'cargo')::numeric-(mv->>'abono')::numeric)) FROM jsonb_array_elements(ledger->'movements') mv
      WHERE mv->>'account_id'=a1.id::text),0)<>0) THEN
    tax_alerts:=tax_alerts||'["Hay cobros o pagos por identificar. Revisa el saldo transitorio antes del cierre."]'; END IF;
 IF NOT y.enabled THEN alerts:=alerts||'["Operaciones suspendidas para este libro."]'; END IF;
 IF EXISTS(SELECT FROM public.rebuild_runs WHERE company_id=p_company AND fiscal_year=p_year+1) THEN
   alerts:=alerts||'["Ya existe una reconstrucción separada del ejercicio siguiente."]'; END IF;
 IF EXISTS(SELECT FROM public.rebuild_post_events e WHERE e.run_id=r.id AND e.step='approve'
      AND NOT EXISTS(SELECT FROM jsonb_array_elements(public.rebuild_documents(p_company,p_year)) d WHERE d->>'id'=e.evidence::text))
    THEN alerts:=alerts||'["Hay un soporte de una operación aprobada que perdió vigencia."]'; END IF;
 -- Al revisar una transferencia, la asignación contable también forma parte del corte.
 seal:=encode(sha256(convert_to(jsonb_build_array(check_data->'digest',ledger-'revision',
   (SELECT jsonb_agg(jsonb_build_array(m.key,m.account_id) ORDER BY m.key) FROM public.lc_mappings m
    WHERE m.company_id=p_company AND m.key IN ('role:unapplied_receipt','role:unapplied_payment')),
   (SELECT jsonb_agg(to_jsonb(rep) ORDER BY rep.source) FROM public.lc_rep_applications rep WHERE rep.company_id=p_company)
   )::text,'UTF8')),'hex');
 IF pending THEN
   SELECT * INTO STRICT original FROM public.rebuild_post_events WHERE run_id=r.id AND request=last_event.packet;
   IF original.digest<>seal OR original.recorded<=clock_timestamp()-interval '24 hours' THEN
      alerts:=alerts||'["Cambió el corte o venció la solicitud. Devuélvela y prepárala otra vez."]'; END IF;
 END IF;
 -- La valuación queda al final del diario. Sigue siendo posible rechazar
 -- una propuesta cuando cambian los documentos o el saldo.
 valued:=EXISTS(SELECT FROM public.rebuild_post_events e WHERE e.run_id=r.id
   AND e.step='approve' AND e.detail ? 'valuation');
 portfolio:=public.rebuild_valuation_state(r,y.active_book);
 valuation_due:=NOT completed AND (portfolio->>'due')::boolean;
 valuation_action:=coalesce(CASE WHEN p_action='prepare' THEN p_data->'choice' ? 'valuation'
   WHEN pending THEN original.detail ? 'valuation' END,false);
 IF p_action='list' THEN
   SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'code',code,'name',name,
     'selectable',postable AND NOT is_bank AND currency='MXN','currency',currency,'bank',is_bank,
     'group',sat_group,'type',(SELECT x->>'type' FROM jsonb_array_elements(r.source_catalog->'accounts') x WHERE x->>'id'=source_id)) ORDER BY code),'[]') INTO choices
     FROM public.rebuild_accounts WHERE book_id=y.active_book AND postable;
   SELECT coalesce(jsonb_agg(jsonb_build_object('request',request,'packet',packet,'step',step,'reason',reason,
     'kind',kind,'revision',revision,'at',recorded,'settlement',detail->'settlement','source',coalesce(detail->'source',detail->'invoiceSource'),'valuation',detail->'valuation','rate',detail->'rate','currency',detail->'currency','book',book,'document',evidence) ORDER BY revision DESC),'[]')
     INTO records FROM public.rebuild_post_events WHERE run_id=r.id;
   RETURN jsonb_build_object('simulation',true,'company',p_company,'year',p_year,'run',r.id,'book',y.active_book,
     'generation',y.generation,'revision',revision_now,'owner',owner_ok,'permission',mode,'kind',CASE WHEN y.active_book=b THEN 'B' ELSE 'C' END,
     'accounts',choices,'closed',completed,'history',records,'alerts',alerts,'taxAlerts',tax_alerts,'digest',seal,
     'valued',valued,'valuationDue',valuation_due,
     'valuationIssue',CASE WHEN valuation_due THEN portfolio->'issue' END,
     'recoverable',y.active_book=b AND EXISTS(SELECT FROM public.rebuild_posted WHERE book=b)
       AND public.rebuild_receipt_recoverable(r,a,b),
     'nextBook',(SELECT ledger_row.ledger->'book' FROM public.rebuild_carry ledger_row WHERE ledger_row.run_id=r.id),
     'pending',CASE WHEN pending THEN jsonb_build_object('step',last_event.step,'kind',original.kind,'request',original.request,
       'reason',original.reason,'detail',original.detail,'document',original.evidence) END);
 END IF;
 IF p_action<>'reject' THEN
   op:=CASE WHEN p_action='prepare' THEN p_data->>'kind' WHEN pending THEN original.kind END;
   IF op='close' AND valuation_due THEN
      RAISE EXCEPTION 'Falta revisar la cartera en USD al cierre del ejercicio.' USING ERRCODE='22023'; END IF;
   IF op='entry' AND (valued OR (valuation_action AND (NOT valuation_due OR tax_alerts<>'[]'))) THEN
      RAISE EXCEPTION 'Verifica los movimientos y el estado de la valuación anual.' USING ERRCODE='22023'; END IF;
 END IF;
 IF p_action<>'reject' AND tax_alerts<>'[]' AND
   ((p_action='prepare' AND p_data->>'kind' IN ('close','recover')) OR (pending AND original.kind IN ('close','recover'))) THEN
     RAISE EXCEPTION 'Comprueba los dictámenes y comprobantes pendientes antes de cerrar o recuperar.' USING ERRCODE='22023';
 END IF;
 IF p_action<>'reject' AND (alerts<>'[]' OR p_data->>'digest' IS DISTINCT FROM seal) THEN RAISE serialization_failure; END IF;
 IF ((p_action='prepare' AND p_data->>'kind'='recover')
     OR (p_action IN ('review','approve') AND pending AND original.kind='recover'))
    AND public.rebuild_receipt_recoverable(r,a,b) IS NOT TRUE THEN
    RAISE EXCEPTION 'El banco original no corresponde a las liquidaciones aprobadas en B. Revisa la equivalencia antes de recuperar.' USING ERRCODE='22023';
 END IF;
 IF p_action='prepare' THEN
   IF pending OR p_data-ARRAY['run','generation','book','revision','digest','request','reason','kind','document','date','period','lines','choice','rate']<>'{}'
     THEN RAISE invalid_parameter_value; END IF;
   op:=p_data->>'kind'; proof:=(p_data->>'document')::uuid; pack:=req;
   IF op IS NULL OR op NOT IN ('entry','close','recover') OR (op<>'entry' AND p_data ?| ARRAY['lines','date','period','choice','rate'])
     THEN RAISE invalid_parameter_value; END IF;
   IF NOT EXISTS(SELECT FROM jsonb_array_elements(public.rebuild_documents(p_company,p_year)) d
     WHERE d->>'id'=proof::text AND d->>'kind'='support' AND (d->>'month')::int/100=p_year
       AND ((op='entry' AND NOT valuation_action) OR (d->>'month')::int=p_year*100+12)) THEN RAISE invalid_parameter_value; END IF;
   IF op='entry' AND p_data ? 'choice' THEN
     IF p_data ?| ARRAY['date','period','rate','lines'] THEN RAISE invalid_parameter_value; END IF;
     details:=public.rebuild_doc_plan(r,y.active_book,p_data->'choice');
   ELSIF op='entry' THEN
     dt:=(p_data->>'date')::date; per:=(p_data->>'period')::int; lines:=p_data->'lines';
     IF dt IS NULL OR per IS NULL OR p_data->>'date'<>to_char(dt,'YYYY-MM-DD') OR extract(year FROM dt)<>p_year
       OR per NOT BETWEEN 1 AND 13 OR least(per,12)<>extract(month FROM dt)
       OR (per=13 AND extract(day FROM dt)<>31) OR jsonb_typeof(lines) IS DISTINCT FROM 'array'
       OR jsonb_array_length(lines) NOT BETWEEN 2 AND 100 THEN RAISE invalid_parameter_value; END IF;
     IF p_data ? 'rate' THEN
       IF jsonb_typeof(p_data->'rate') IS DISTINCT FROM 'string' THEN RAISE invalid_parameter_value; END IF;
       details:=jsonb_build_object('lines',public.rebuild_usd_lines(y.active_book,lines,p_data->>'rate'),
         'currency','USD','rate',p_data->>'rate','date',dt,'period',per);
     ELSE
     IF EXISTS(SELECT FROM jsonb_array_elements(lines) x LEFT JOIN public.rebuild_accounts d
          ON d.book_id=y.active_book AND d.id::text=x->>'account' AND d.postable AND NOT d.is_bank AND d.currency='MXN'
        WHERE d.id IS NULL OR jsonb_typeof(x)<>'object' OR x-ARRAY['account','debit','credit']<>'{}'
          OR jsonb_typeof(x->'debit') IS DISTINCT FROM 'string' OR jsonb_typeof(x->'credit') IS DISTINCT FROM 'string'
          OR x->>'debit' !~ '^(0|[1-9][0-9]{0,12})([.][0-9]{1,2})?$' OR x->>'credit' !~ '^(0|[1-9][0-9]{0,12})([.][0-9]{1,2})?$'
          OR ((x->>'debit')::numeric>0)=((x->>'credit')::numeric>0))
       OR EXISTS(SELECT FROM jsonb_array_elements(lines) x
          HAVING count(DISTINCT x->>'account')<>count(*) OR sum((x->>'debit')::numeric)<>sum((x->>'credit')::numeric)) THEN
       RAISE EXCEPTION 'Comprueba los auxiliares no bancarios en MXN y la partida doble.' USING ERRCODE='22023';
     END IF;
     details:=jsonb_build_object('lines',lines,'date',dt,'period',per);
     END IF;
   ELSIF op='recover' THEN
     IF y.active_book<>b OR NOT EXISTS(SELECT FROM public.rebuild_posted WHERE book=b) THEN RAISE invalid_parameter_value; END IF;
     details:=jsonb_build_object('basis',a,'carry',(
        SELECT jsonb_agg(packet ORDER BY packet) FROM public.rebuild_posted WHERE book=b),
        'snapshot',public.rebuild_year_totals(a),'draft',public.rebuild_year_totals(b),
        'changes',(SELECT jsonb_agg(jsonb_build_object('source',x.code,'destination',z.code,
          'amount',coalesce(m->>'cargo','0')::numeric-coalesce(m->>'abono','0')::numeric,'packet',p.packet)
          ORDER BY p.packet,m->>'source') FROM public.rebuild_posted p
          CROSS JOIN LATERAL jsonb_array_elements(p.movements) m JOIN public.rebuild_accounts x ON x.id=(m->>'account_id')::uuid
          LEFT JOIN public.rebuild_accounts z ON z.book_id=a AND z.source_id=x.source_id WHERE p.book=b));
   ELSE
     details:=public.rebuild_close_rows(ledger)||jsonb_build_object('date',make_date(p_year,12,31),'period',13);
   END IF;

 ELSE
   IF NOT pending OR p_data->>'packet' IS DISTINCT FROM original.request::text OR
      p_data-ARRAY['run','generation','book','revision','digest','request','reason','packet']<>'{}'
     THEN RAISE serialization_failure; END IF;
   IF who=original.actor THEN RAISE insufficient_privilege; END IF;
   pack:=original.request; proof:=original.evidence; op:=original.kind; details:=original.detail;
   IF p_action<>'reject' AND (NOT public.rebuild_valid_actor(p_company,p_year,original.actor,'prepare')
     OR public.fiscal_dossier_staff(p_company,'CONTADOR') IS NOT TRUE
     OR (NOT owner_ok AND NOT public.rebuild_valid_actor(p_company,p_year,who,'review'))) THEN RAISE insufficient_privilege; END IF;
   IF p_action='review' AND (op='entry' OR last_event.step<>'prepare' OR who=y.owner_id) THEN RAISE insufficient_privilege; END IF;
   IF p_action='approve' THEN
     IF op<>'entry' AND (NOT owner_ok OR last_event.step<>'review' OR last_event.actor=who OR who=r.captured_by
        OR NOT public.rebuild_valid_actor(p_company,p_year,last_event.actor,'review')) THEN RAISE insufficient_privilege; END IF;
     IF details ?| ARRAY['source','invoiceSource','valuation'] AND public.rebuild_doc_plan(r,y.active_book,original.payload->'choice') IS DISTINCT FROM details
       THEN RAISE serialization_failure; END IF;
     IF op='recover' THEN
       dest:=public.rebuild_recover(r,y.active_book,a);
       UPDATE public.rebuild_years SET active_book=dest,generation=generation+1 WHERE run_id=r.id RETURNING * INTO y;
     ELSE
       IF op='close' AND public.rebuild_close_rows(ledger) IS DISTINCT FROM (details-'date'-'period') THEN RAISE serialization_failure; END IF;
       SELECT coalesce(jsonb_agg(jsonb_build_object('account_id',z.item->'account','poliza_id','post:'||pack,
         'source','post:'||pack||':'||z.i,'cargo',z.item->'debit','abono',z.item->'credit',
         'polizas',jsonb_build_object('company_id',p_company,'ejercicio',p_year,'periodo',details->'period',
           'origin',CASE WHEN details ? 'valuation' THEN 'VALUACION_CARTERA'
             WHEN details ? 'invoiceSource' THEN 'PAGO_EXTERIOR' WHEN details ? 'source' THEN 'ADD_AUTO' WHEN op='entry' THEN 'MANUAL' ELSE 'CIERRE_ANUAL' END))
         || CASE WHEN (details->>'currency'='USD' OR details ? 'invoiceSource') AND z.item->>'nominal' IS NOT NULL THEN
            jsonb_build_object('moneda','USD','tipo_cambio',coalesce(z.item->'rate',details->'rate'),
            'cargo_me',CASE WHEN (z.item->>'debit')::numeric>0 THEN z.item->>'nominal' ELSE '0' END,
            'abono_me',CASE WHEN (z.item->>'credit')::numeric>0 THEN z.item->>'nominal' ELSE '0' END)
            ELSE '{}'::jsonb END ORDER BY z.i),'[]') INTO moves
         FROM jsonb_array_elements(details->'lines') WITH ORDINALITY z(item,i);
       IF moves<>'[]' THEN
         INSERT INTO public.rebuild_posted(book,run_id,packet,movements) VALUES(y.active_book,r.id,pack,moves);
       END IF;
       IF op='close' THEN
         basis:=public.rebuild_carry_data(ledger||jsonb_build_object('revision',revision_now+1,
           'movements',(ledger->'movements')||moves));
         INSERT INTO public.rebuild_carry(company_id,fiscal_year,run_id,packet,ledger)
         VALUES(p_company,p_year+1,r.id,pack,basis);
       END IF;
     END IF;
   END IF;
 END IF;
 result:=jsonb_build_object('company',p_company,'year',p_year,'generation',y.generation,'book',y.active_book,
   'run',r.id,'revision',revision_now+1,'request',req,'packet',pack,'step',p_action,'kind',op,'simulation',true);
 INSERT INTO public.rebuild_post_events(run_id,revision,generation,book,actor,request,packet,step,kind,reason,evidence,digest,payload,detail,receipt)
 VALUES(r.id,revision_now+1,y.generation,y.active_book,who,req,pack,p_action,op,note,proof,seal,p_data,details,result);
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION public.exercise_documents(p_company text,p_year int,p_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
DECLARE x jsonb; r public.rebuild_runs; result jsonb; needle text:=btrim(p_data->>'search'); skip int;
 dr public.cfdi_documents; bk uuid; selected text:=coalesce(p_data->>'kind','all'); options jsonb;
BEGIN
 IF jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR p_data-ARRAY['run','book','generation','revision','digest','search','offset','choice','document','kind']<>'{}'
   OR octet_length(p_data::text)>3000 THEN RAISE invalid_parameter_value; END IF;
 x:=public.exercise_posting(p_company,p_year,'list');
 IF x->>'permission'<>'prepare' OR x->'closed'='true' OR x->'valued'='true' OR x->'pending'<>'null' OR x->'alerts'<>'[]'
   THEN RAISE insufficient_privilege; END IF;
 result:=jsonb_build_object('run',x->'run','book',x->'book','generation',x->'generation','revision',x->'revision','digest',x->'digest');
 IF (p_data-ARRAY['search','offset','choice','document','kind']) IS DISTINCT FROM result THEN RAISE serialization_failure; END IF;
 SELECT * INTO STRICT r FROM public.rebuild_runs WHERE id=(x->>'run')::uuid AND company_id=p_company AND fiscal_year=p_year;
 bk:=(x->>'book')::uuid;
 IF p_data ? 'document' AND selected='foreign' THEN
   IF p_data-ARRAY['document','kind'] IS DISTINCT FROM result THEN RAISE invalid_parameter_value; END IF;
   SELECT c.* INTO dr FROM public.cfdi_documents c WHERE c.company_id=p_company AND c.id=p_data->>'document'
     AND c.tipo_comprobante='I' AND c.metodo_pago='PPD' AND c.is_foreign_no_cfdi
     AND c.direction='RECIBIDO' AND c.status_sat='VIGENTE' AND c.poliza_id IS NULL;
   IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
   IF (public.rebuild_outstanding(r,bk,dr.uuid)->>'balance')::numeric<=0 THEN RAISE invalid_parameter_value; END IF;
   RETURN result||jsonb_build_object('document',dr.id,'options',public.rebuild_foreign_choices(r,bk,dr));
 END IF;
 IF p_data ? 'document' THEN
   IF p_data-'document' IS DISTINCT FROM result THEN RAISE invalid_parameter_value; END IF;
   SELECT * INTO dr FROM public.cfdi_documents WHERE company_id=p_company AND id=p_data->>'document'
      AND extract(year FROM public.rebuild_doc_day(cfdi_documents))=p_year AND poliza_id IS NULL
      AND (tipo_comprobante='P' OR (tipo_comprobante='I' AND metodo_pago='PUE')) AND status_sat='VIGENTE';
   IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
   options:=public.rebuild_receipt_choices(r,bk,dr);
   RETURN result||jsonb_build_object('document',dr.id,'options',coalesce(options,'[]'));
 END IF;
 IF p_data ? 'choice' THEN
   IF p_data-'choice' IS DISTINCT FROM result THEN RAISE invalid_parameter_value; END IF;
   RETURN result||jsonb_build_object('plan',public.rebuild_doc_plan(r,(x->>'book')::uuid,p_data->'choice'));
 END IF;
 skip:=coalesce((p_data->>'offset')::int,0);
 IF selected NOT IN ('all','deferred','credit','paid','payment','foreign') OR skip NOT BETWEEN 0 AND 1000000 OR length(needle)>100 THEN RAISE invalid_parameter_value; END IF;
 -- Las invoices ya devengadas se consultan por separado de los comprobantes
 -- sin póliza. Mostrar el saldo del libro vigente, nunca el del ADD original.
 IF selected='foreign' THEN
   RETURN result||jsonb_build_object('items',coalesce((
     SELECT jsonb_agg(jsonb_build_object('id',d.id,'uuid',d.uuid,'foreign',true,'kind','foreign',
       'direction',d.direction,'name',d.emisor_nombre,'date',d.doc_day,'folio',coalesce(d.folio,''),
       'total',d.total::text,'balance',d.remaining,'currency',d.moneda,'warning',NULL) ORDER BY d.fecha,d.id)
     FROM (
       SELECT c.*,public.rebuild_doc_day(c) AS doc_day,s.remaining
       FROM (SELECT f.* FROM public.rebuild_post_events e
         JOIN public.cfdi_documents f ON f.company_id=p_company AND f.id=e.detail#>>'{source,id}'
         WHERE e.run_id=r.id AND e.step='approve' AND e.kind='entry' AND NOT e.detail ? 'settlement'
           AND f.is_foreign_no_cfdi AND f.direction='RECIBIDO' AND f.metodo_pago='PPD'
           AND (coalesce(needle,'')='' OR strpos(lower(concat_ws(' ',f.uuid,f.folio,f.emisor_nombre)),lower(needle))>0)
         OFFSET 0) c
       CROSS JOIN LATERAL (SELECT public.rebuild_outstanding(r,bk,c.uuid)->>'balance' AS remaining OFFSET 0) s
       WHERE s.remaining::numeric>0 ORDER BY c.fecha,c.id LIMIT 26 OFFSET skip
     ) d),'[]'));
 END IF;
 RETURN result||jsonb_build_object('items',coalesce((
   SELECT jsonb_agg(jsonb_build_object('id',d.id,'uuid',d.uuid,'foreign',coalesce(d.is_foreign_no_cfdi,false),
     'direction',d.direction,'name',CASE WHEN d.direction='RECIBIDO' THEN d.emisor_nombre ELSE d.receptor_nombre END,
     'date',public.rebuild_doc_day(d),'folio',coalesce(d.folio,''),'currency',coalesce(d.moneda,''),
      'total',coalesce(d.total::text,''),'relation',d.uuid_relacionado,
     'kind',CASE d.tipo_comprobante WHEN 'E' THEN 'credit' WHEN 'P' THEN 'payment'
       ELSE CASE WHEN d.metodo_pago='PUE' THEN 'paid' ELSE 'deferred' END END,
     'warning',CASE
       WHEN d.status_sat IS DISTINCT FROM 'VIGENTE' THEN 'El comprobante no está vigente.'
       WHEN d.tipo_comprobante='E' THEN public.rebuild_credit_warning(r,bk,d)
       WHEN d.tipo_comprobante='P' THEN CASE WHEN coalesce(CASE WHEN jsonb_typeof(d.related_docs)='array' THEN jsonb_array_length(d.related_docs) END,0)<1 THEN 'Revisa el complemento y sus documentos relacionados por separado.' END
       WHEN d.metodo_pago='PUE' THEN public.rebuild_paid_exclusion(d,r)
       ELSE public.rebuild_doc_exclusion(d,r) END) ORDER BY d.fecha,d.id)
    FROM (SELECT c.* FROM public.cfdi_documents c WHERE c.company_id=p_company
      AND extract(year FROM public.rebuild_doc_day(c))=p_year AND c.tipo_comprobante IN ('I','E','P') AND c.poliza_id IS NULL
      AND (selected='all' OR selected=CASE c.tipo_comprobante WHEN 'E' THEN 'credit' WHEN 'P' THEN 'payment'
           ELSE CASE WHEN c.metodo_pago='PUE' THEN 'paid' ELSE 'deferred' END END)
      AND (coalesce(needle,'')='' OR strpos(lower(concat_ws(' ',c.uuid,c.uuid_relacionado,c.folio,c.emisor_nombre,c.receptor_nombre)),lower(needle))>0)
      AND NOT EXISTS(SELECT FROM public.rebuild_post_events e WHERE e.run_id=r.id AND e.step='approve' AND e.detail#>>'{source,id}'=c.id)
      ORDER BY c.fecha,c.id LIMIT 26 OFFSET skip) d
   ),'[]'));
END $$;

-- El mismo corte rige en la interfaz y en la base, tanto por alta como por traslado de un CFDI.
CREATE OR REPLACE FUNCTION public.exercise_document_open(p_company text,p_year int) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT public.exercise_protected(p_company,p_year) THEN RETURN true; END IF;
 RETURN EXISTS(SELECT FROM public.rebuild_runs r JOIN public.rebuild_years y ON y.run_id=r.id
   JOIN public.rebuild_books k ON k.id=y.active_book AND k.run_id=r.id
   JOIN public.rebuild_access ra ON ra.company_id=r.company_id AND ra.fiscal_year=r.fiscal_year
   WHERE r.company_id=p_company AND r.fiscal_year=p_year AND y.enabled AND y.generation>0 AND k.kind IN ('draft','recovery')
     AND ra.permission IN ('prepare','review') AND ra.actor=auth.uid() AND public.fiscal_dossier_staff(p_company,'AUXILIAR')
     AND NOT EXISTS(SELECT FROM public.rebuild_post_events e WHERE e.run_id=r.id AND e.step='approve' AND e.detail ? 'valuation')
     AND NOT EXISTS(SELECT FROM public.rebuild_carry c WHERE c.run_id=r.id));
END $$;
CREATE OR REPLACE FUNCTION public.rebuild_sealed_documents() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP<>'INSERT' AND (EXISTS(SELECT FROM public.rebuild_next_origin(
      OLD.company_id,extract(year FROM public.rebuild_doc_day(OLD))::int+1))
      OR EXISTS(SELECT FROM public.rebuild_runs r JOIN public.rebuild_post_events e ON e.run_id=r.id
         WHERE r.company_id=OLD.company_id AND r.fiscal_year=extract(year FROM public.rebuild_doc_day(OLD))
           AND e.step='approve' AND e.detail ? 'valuation')) THEN
    RAISE EXCEPTION 'El ejercicio de origen ya está valuado o cerrado.' USING ERRCODE='55000';
 END IF;
 IF TG_OP<>'DELETE' AND (EXISTS(SELECT FROM public.rebuild_next_origin(
      NEW.company_id,extract(year FROM public.rebuild_doc_day(NEW))::int+1))
      OR EXISTS(SELECT FROM public.rebuild_runs r JOIN public.rebuild_post_events e ON e.run_id=r.id
         WHERE r.company_id=NEW.company_id AND r.fiscal_year=extract(year FROM public.rebuild_doc_day(NEW))
           AND e.step='approve' AND e.detail ? 'valuation')) THEN
    RAISE EXCEPTION 'El ejercicio de destino ya está valuado o cerrado.' USING ERRCODE='55000';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
