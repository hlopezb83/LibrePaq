-- Un único selector para devengo, nota de crédito, pago y factura liquidada.
-- Los importes y la evidencia se vuelven a derivar al preparar y al aprobar.
CREATE FUNCTION public.rebuild_paid_exclusion(d public.cfdi_documents,r public.rebuild_runs) RETURNS text
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE candidate public.cfdi_documents:=d;
BEGIN
 IF d.tipo_comprobante<>'I' OR d.metodo_pago<>'PUE' OR d.isr_retenido<>0 OR
    (NOT d.is_foreign_no_cfdi AND d.forma_pago IS DISTINCT FROM '03') THEN
    RETURN 'Solo se automatizan transferencias de pago único sin retención de ISR. Verifica la forma de pago y el auxiliar fiscal.';
 END IF;
 -- Reusar las comprobaciones de vigencia, identidad, contenido y tasas.
 candidate.metodo_pago:='PPD';
 RETURN public.rebuild_doc_exclusion(candidate,r);
END $$;

CREATE FUNCTION public.rebuild_paid_plan(r public.rebuild_runs,bk uuid,choice jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path='' SET timezone='UTC' AS $$
DECLARE
 d public.cfdi_documents; blocked text; receipt jsonb; recv boolean; acct public.rebuild_accounts; op_type text;
 item record; account_id uuid; entries jsonb:='[]'; mxn numeric; dt date; decision text;
BEGIN
 IF jsonb_typeof(choice) IS DISTINCT FROM 'object' OR choice-ARRAY['id','operation','line','clearing']<>'{}'
   OR NOT (choice ?& ARRAY['id','operation','line','clearing']) THEN RAISE invalid_parameter_value; END IF;
 SELECT * INTO d FROM public.cfdi_documents WHERE id=choice->>'id' AND company_id=r.company_id;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 blocked:=public.rebuild_paid_exclusion(d,r);
 IF blocked IS NOT NULL THEN RAISE EXCEPTION '%',blocked USING ERRCODE='22023'; END IF;
 receipt:=public.rebuild_receipt_bank(r,bk,d,choice-'operation');
 dt:=public.rebuild_doc_day(d); recv:=d.direction='RECIBIDO';
 IF receipt->>'line' IS DISTINCT FROM choice->>'line' OR receipt->>'clearing' IS DISTINCT FROM choice->>'clearing'
    OR (receipt->>'date')::date IS DISTINCT FROM dt OR receipt->>'currency' IS DISTINCT FROM d.moneda
    OR (receipt->>'nominal')::numeric IS DISTINCT FROM d.total
    OR (receipt->>'rate')::numeric IS DISTINCT FROM d.tipo_cambio
    OR (receipt->>'mxn')::numeric IS DISTINCT FROM round(d.total*d.tipo_cambio,2)
   THEN RAISE EXCEPTION 'El abono o cargo conciliado no corresponde al comprobante.' USING ERRCODE='22023'; END IF;
 SELECT * INTO acct FROM public.rebuild_accounts WHERE book_id=bk AND id=(choice->>'operation')::uuid
   AND postable AND NOT is_bank AND currency='MXN';
 SELECT x->>'type' INTO op_type FROM jsonb_array_elements(r.source_catalog->'accounts') x WHERE x->>'id'=acct.source_id;
 IF op_type IS NULL OR (recv AND (op_type NOT IN ('COSTOS','GASTOS','ACTIVO') OR acct.nature<>'DEUDORA'
    OR acct.sat_group ~ '^(10[1-5]|11[389])([.]|$)')) OR (NOT recv AND (op_type<>'INGRESOS' OR acct.nature<>'ACREEDORA'))
    OR EXISTS(SELECT FROM public.lc_mappings m WHERE m.company_id=r.company_id AND m.account_id=acct.source_id
      AND m.key IN ('role:unapplied_payment','role:unapplied_receipt')) THEN RAISE invalid_parameter_value; END IF;
 -- IVA retenido de una compra pagada separado del IVA pagado, como en el motor de LibrePaq.
 FOR item IN SELECT * FROM (VALUES
    (acct.id,NULL::text,NULL::text,d.subtotal-d.descuento,recv),
    ((receipt->>'account')::uuid,NULL,NULL,d.total,NOT recv),
    (NULL::uuid,CASE WHEN recv THEN '118-01-001' ELSE '208-01-001' END,CASE WHEN recv THEN '118.01' ELSE '208.01' END,
       CASE WHEN recv THEN d.iva_trasladado-d.iva_retenido ELSE d.iva_trasladado END,recv),
    (NULL::uuid,'119-01-002','119.01',CASE WHEN recv THEN d.iva_retenido ELSE 0 END,true),
    (NULL::uuid,CASE WHEN recv THEN '216-01-002' ELSE '113-01-002' END,CASE WHEN recv THEN '216.10' ELSE '113.01' END,
      d.iva_retenido,NOT recv)
  ) v(id,code,grp,n,dr) WHERE n>0 LOOP
   account_id:=item.id;
   IF item.code IS NOT NULL THEN
     SELECT a.id INTO account_id FROM public.rebuild_accounts a JOIN LATERAL jsonb_array_elements(r.source_catalog->'accounts') s
      ON s->>'id'=a.source_id WHERE a.book_id=bk AND a.code=item.code AND a.sat_group=item.grp
       AND a.postable AND NOT a.is_bank AND a.currency='MXN'
       AND a.nature=CASE WHEN item.dr THEN 'DEUDORA' ELSE 'ACREEDORA' END
       AND s->>'type'=CASE WHEN item.dr THEN 'ACTIVO' ELSE 'PASIVO' END;
   END IF;
   IF NOT EXISTS(SELECT FROM public.rebuild_accounts a WHERE a.book_id=bk AND a.id=account_id AND a.postable AND NOT a.is_bank)
     THEN RAISE EXCEPTION 'Falta una cuenta compatible para la transferencia o sus impuestos.' USING ERRCODE='22023'; END IF;
   mxn:=round(item.n*d.tipo_cambio,2);
   IF mxn<=0 OR mxn>9999999999999.99 THEN RAISE invalid_parameter_value; END IF;
   entries:=entries||jsonb_build_array(jsonb_build_object('account',account_id,'nominal',item.n::text,
     'debit',CASE WHEN item.dr THEN mxn ELSE 0 END::text,'credit',CASE WHEN item.dr THEN 0 ELSE mxn END::text));
 END LOOP;
 IF EXISTS(SELECT FROM jsonb_array_elements(entries) z HAVING count(*)<>count(DISTINCT z->>'account')
    OR sum((z->>'debit')::numeric)<>sum((z->>'credit')::numeric)) THEN RAISE invalid_parameter_value; END IF;
 SELECT v.decision INTO decision FROM public.erp27_reviews v WHERE v.company_id=r.company_id
   AND v.document_id=d.id AND v.document_uuid=d.uuid ORDER BY v.id DESC LIMIT 1;
 RETURN jsonb_build_object('date',dt,'period',extract(month FROM dt)::int,'currency',d.moneda,'rate',d.tipo_cambio::text,
   'lines',entries,'source',jsonb_build_object('id',d.id,'uuid',d.uuid,'folio',d.folio,'direction',d.direction,
     'foreign',d.is_foreign_no_cfdi,'name',CASE WHEN recv THEN d.emisor_nombre ELSE d.receptor_nombre END,
     'decision',decision,'total',d.total::text,'totalMxn',receipt->>'mxn','hash',public.rebuild_doc_digest(d)),
   'settlement',jsonb_build_object('kind','paid','invoice',d.uuid,'amount',d.total::text,'bookAmount',receipt->>'mxn',
     'before',d.total::text,'after','0','line',receipt->>'line','clearing',receipt->>'clearing',
     'statement',receipt->>'statement','support',receipt->>'support','label',receipt->>'label'));
END $$;

ALTER FUNCTION public.rebuild_doc_plan(public.rebuild_runs,uuid,jsonb) RENAME TO rebuild_deferred_plan;
CREATE FUNCTION public.rebuild_doc_plan(r public.rebuild_runs,bk uuid,choice jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path='' SET timezone='UTC' AS $$
DECLARE d public.cfdi_documents; plan jsonb;
BEGIN
 IF jsonb_typeof(choice) IS DISTINCT FROM 'object' OR jsonb_typeof(choice->'id') IS DISTINCT FROM 'string'
   OR NOT EXISTS(SELECT FROM public.rebuild_books WHERE id=bk AND run_id=r.id AND kind IN ('draft','recovery'))
   THEN RAISE invalid_parameter_value; END IF;
 SELECT * INTO d FROM public.cfdi_documents WHERE company_id=r.company_id AND id=choice->>'id';
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 IF d.tipo_comprobante='E' THEN plan:=public.rebuild_credit_plan(r,bk,choice);
 ELSIF d.tipo_comprobante='P' THEN plan:=public.rebuild_receipt_plan(r,bk,choice);
 ELSIF d.tipo_comprobante='I' AND d.metodo_pago='PUE' THEN plan:=public.rebuild_paid_plan(r,bk,choice);
 ELSE plan:=public.rebuild_deferred_plan(r,bk,choice);
 END IF;
 IF plan#>>'{source,id}' IS DISTINCT FROM d.id OR plan#>>'{source,uuid}' IS DISTINCT FROM d.uuid
    OR plan#>>'{source,hash}' IS DISTINCT FROM public.rebuild_doc_digest(d)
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

REVOKE ALL ON FUNCTION public.rebuild_paid_exclusion(public.cfdi_documents,public.rebuild_runs),
 public.rebuild_paid_plan(public.rebuild_runs,uuid,jsonb),public.rebuild_deferred_plan(public.rebuild_runs,uuid,jsonb),
 public.rebuild_doc_plan(public.rebuild_runs,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.exercise_posting(p_company text,p_year int,p_action text,p_data jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
DECLARE
 who uuid:=auth.uid(); mode text; r public.rebuild_runs; y public.rebuild_years; a uuid; b uuid; dest uuid;
 last_event public.rebuild_post_events; original public.rebuild_post_events; prior public.rebuild_post_events;
 revision_now int; req uuid; pack uuid; proof uuid; note text; op text; details jsonb; ledger jsonb;
 check_data jsonb; alerts jsonb; seal text; owner_ok boolean; pending boolean; completed boolean;
 result jsonb; choices jsonb; records jsonb; lines jsonb; dt date; per int; moves jsonb; basis jsonb; tax_alerts jsonb;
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
 IF p_action='list' THEN
   SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'code',code,'name',name,
     'selectable',postable AND NOT is_bank AND currency='MXN','currency',currency,'bank',is_bank,
     'group',sat_group,'type',(SELECT x->>'type' FROM jsonb_array_elements(r.source_catalog->'accounts') x WHERE x->>'id'=source_id)) ORDER BY code),'[]') INTO choices
     FROM public.rebuild_accounts WHERE book_id=y.active_book AND postable;
   SELECT coalesce(jsonb_agg(jsonb_build_object('request',request,'packet',packet,'step',step,'reason',reason,
     'kind',kind,'revision',revision,'at',recorded,'settlement',detail->'settlement','source',detail->'source','rate',detail->'rate','currency',detail->'currency','book',book,'document',evidence) ORDER BY revision DESC),'[]')
     INTO records FROM public.rebuild_post_events WHERE run_id=r.id;
   RETURN jsonb_build_object('simulation',true,'company',p_company,'year',p_year,'run',r.id,'book',y.active_book,
     'generation',y.generation,'revision',revision_now,'owner',owner_ok,'permission',mode,'kind',CASE WHEN y.active_book=b THEN 'B' ELSE 'C' END,
     'accounts',choices,'closed',completed,'history',records,'alerts',alerts,'taxAlerts',tax_alerts,'digest',seal,
     'recoverable',y.active_book=b AND EXISTS(SELECT FROM public.rebuild_posted WHERE book=b)
       AND public.rebuild_receipt_recoverable(r,a,b),
     'nextBook',(SELECT ledger_row.ledger->'book' FROM public.rebuild_carry ledger_row WHERE ledger_row.run_id=r.id),
     'pending',CASE WHEN pending THEN jsonb_build_object('step',last_event.step,'kind',original.kind,'request',original.request,
       'reason',original.reason,'detail',original.detail,'document',original.evidence) END);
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
       AND (op='entry' OR (d->>'month')::int=p_year*100+12)) THEN RAISE invalid_parameter_value; END IF;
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
     IF details ? 'source' AND public.rebuild_doc_plan(r,y.active_book,original.payload->'choice') IS DISTINCT FROM details
       THEN RAISE serialization_failure; END IF;
     IF op='recover' THEN
       dest:=public.rebuild_recover(r,y.active_book,a);
       UPDATE public.rebuild_years SET active_book=dest,generation=generation+1 WHERE run_id=r.id RETURNING * INTO y;
     ELSE
       IF op='close' AND public.rebuild_close_rows(ledger) IS DISTINCT FROM (details-'date'-'period') THEN RAISE serialization_failure; END IF;
       SELECT coalesce(jsonb_agg(jsonb_build_object('account_id',z.item->'account','poliza_id','post:'||pack,
         'source','post:'||pack||':'||z.i,'cargo',z.item->'debit','abono',z.item->'credit',
         'polizas',jsonb_build_object('company_id',p_company,'ejercicio',p_year,'periodo',details->'period',
           'origin',CASE WHEN details ? 'source' THEN 'ADD_AUTO' WHEN op='entry' THEN 'MANUAL' ELSE 'CIERRE_ANUAL' END))
         || CASE WHEN details->>'currency'='USD' AND z.item->>'nominal' IS NOT NULL THEN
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

CREATE FUNCTION public.rebuild_credit_warning(r public.rebuild_runs,bk uuid,d public.cfdi_documents) RETURNS text
LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $$
BEGIN
 PERFORM public.rebuild_credit_plan(r,bk,jsonb_build_object('id',d.id));
 RETURN NULL;
EXCEPTION WHEN invalid_parameter_value THEN RETURN SQLERRM;
END $$;
REVOKE ALL ON FUNCTION public.rebuild_credit_warning(public.rebuild_runs,uuid,public.cfdi_documents)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.exercise_documents(p_company text,p_year int,p_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
DECLARE x jsonb; r public.rebuild_runs; result jsonb; needle text:=btrim(p_data->>'search'); skip int;
 dr public.cfdi_documents; bk uuid; selected text:=coalesce(p_data->>'kind','all'); options jsonb;
BEGIN
 IF jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR p_data-ARRAY['run','book','generation','revision','digest','search','offset','choice','document','kind']<>'{}'
   OR octet_length(p_data::text)>3000 THEN RAISE invalid_parameter_value; END IF;
 x:=public.exercise_posting(p_company,p_year,'list');
 IF x->>'permission'<>'prepare' OR x->'closed'='true' OR x->'pending'<>'null' OR x->'alerts'<>'[]'
   THEN RAISE insufficient_privilege; END IF;
 result:=jsonb_build_object('run',x->'run','book',x->'book','generation',x->'generation','revision',x->'revision','digest',x->'digest');
 IF (p_data-ARRAY['search','offset','choice','document','kind']) IS DISTINCT FROM result THEN RAISE serialization_failure; END IF;
 SELECT * INTO STRICT r FROM public.rebuild_runs WHERE id=(x->>'run')::uuid AND company_id=p_company AND fiscal_year=p_year;
 bk:=(x->>'book')::uuid;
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
 IF selected NOT IN ('all','deferred','credit','paid','payment') OR skip NOT BETWEEN 0 AND 1000000 OR length(needle)>100 THEN RAISE invalid_parameter_value; END IF;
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
       WHEN d.tipo_comprobante='P' THEN CASE WHEN coalesce(CASE WHEN jsonb_typeof(d.related_docs)='array' THEN jsonb_array_length(d.related_docs) END,0)<>1 THEN 'Revisa el complemento y sus documentos relacionados por separado.' END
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
