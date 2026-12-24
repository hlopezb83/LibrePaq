-- Ejercicio abierto por traslado. El cliente elige evidencias, nunca propone
-- el saldo, los auxiliares, la valuación, los impuestos ni las partidas.
CREATE FUNCTION public.rebuild_next_foreign_plan(co text,yr int,choice jsonb,bank jsonb,portfolio jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $$
DECLARE
  dt date:=(bank->>'date')::date; transfer numeric:=-(bank->>'amount')::numeric;
  accounts jsonb; provider jsonb; tax_key jsonb; doc public.cfdi_documents; review public.erp27_reviews;
  x jsonb; inv jsonb; item record; target text; fx numeric; due numeric; applied numeric; paid numeric;
  carrying numeric; closing numeric; pesos numeric; dollars numeric; parity numeric; change_mxn numeric; paid_mxn numeric;
  total numeric:=0; total_mxn numeric:=0; gain numeric:=0; loss numeric:=0;
  items jsonb:='[]'; lines jsonb:='[]';
BEGIN
  IF transfer<=0 OR choice-ARRAY['statement','version','line','rate','allocations']<>'{}'
    OR jsonb_typeof(choice->'allocations') IS DISTINCT FROM 'array'
    OR jsonb_typeof(choice->'rate') IS DISTINCT FROM 'string'
    OR choice->>'rate' !~ '^(0|[1-9][0-9]{0,5})([.][0-9]{1,8})?$' THEN RAISE invalid_parameter_value; END IF;
  fx:=(choice->>'rate')::numeric;
  IF fx<=0 OR fx>999999 OR (bank->>'currency'='MXN')<>(fx=1)
    OR jsonb_array_length(choice->'allocations') NOT BETWEEN 1 AND 50
    OR EXISTS(SELECT FROM jsonb_array_elements(choice->'allocations') a
       HAVING count(*)<>count(DISTINCT upper(a->>'invoice'))) THEN RAISE invalid_parameter_value; END IF;
  SELECT ledger->'accounts' INTO STRICT accounts FROM public.rebuild_next_origin(co,yr);
  FOR x IN SELECT v FROM jsonb_array_elements(choice->'allocations') v ORDER BY v->>'invoice' LOOP
    IF jsonb_typeof(x) IS DISTINCT FROM 'object' OR x-ARRAY['invoice','amount','paid']<>'{}'
      OR jsonb_typeof(x->'invoice') IS DISTINCT FROM 'string'
      OR EXISTS(SELECT FROM unnest(ARRAY['amount','paid']) k WHERE jsonb_typeof(x->k) IS DISTINCT FROM 'string'
        OR x->>k !~ '^(0|[1-9][0-9]{0,12})([.][0-9]{1,2})?$') THEN RAISE invalid_parameter_value; END IF;
    SELECT a INTO inv FROM jsonb_array_elements(portfolio) a WHERE a->'invoice'=x->'invoice'
      AND a->'foreign'='true' AND a->>'direction'='RECIBIDO' AND (a->>'lastDate')::date<=dt;
    IF NOT FOUND THEN RAISE invalid_parameter_value; END IF;
    SELECT * INTO doc FROM public.cfdi_documents d WHERE d.company_id=co AND d.id=inv->>'id'
      AND d.uuid=inv->>'invoice' AND d.is_foreign_no_cfdi AND d.serie='EXT' AND d.uuid NOT LIKE 'EXT-LC-%'
      AND d.status_sat='VIGENTE' AND d.metodo_pago='PPD' AND d.direction='RECIBIDO' AND d.tipo_comprobante='I'
      AND d.poliza_id IS NULL AND d.moneda=inv->>'currency' AND NOT coalesce(d.tipo_cambio_invalido,false)
      AND nullif(btrim(d.folio),'') IS NOT NULL AND nullif(btrim(d.review_origin->>'taxId'),'') IS NOT NULL
      AND upper(btrim(d.review_origin->>'country')) ~ '^[A-Z]{3}$' AND upper(btrim(d.review_origin->>'country'))<>'MEX'
      AND coalesce(d.iva_trasladado,0)=0 AND coalesce(d.iva_retenido,0)=0 AND coalesce(d.isr_retenido,0)=0
      AND coalesce(d.ieps_trasladado,0)=0 AND coalesce(d.ieps_retenido,0)=0
      AND public.rebuild_doc_digest(d)=inv->>'sourceHash'
      AND EXISTS(SELECT FROM public.companies c WHERE c.id=co AND upper(btrim(c.rfc))=upper(btrim(d.receptor_rfc)));
    IF NOT FOUND THEN RAISE invalid_parameter_value; END IF;
    SELECT * INTO review FROM public.erp27_reviews r WHERE r.company_id=co AND r.document_id=doc.id ORDER BY r.id DESC LIMIT 1;
    IF NOT FOUND OR review.document_uuid IS DISTINCT FROM doc.uuid OR review.period_date IS DISTINCT FROM public.rebuild_doc_day(doc)
       OR review.percentage IS DISTINCT FROM doc.deductible_pct
       OR NOT EXISTS(SELECT FROM jsonb_array_elements(accounts) a WHERE a->'id'=inv->'account' AND a->>'company_id'=co
          AND a->>'type'='PASIVO' AND a->>'nature'='ACREEDORA' AND a->'currency'=inv->'currency' AND a->'is_affectable'='true')
       THEN RAISE invalid_parameter_value; END IF;
    tax_key:=jsonb_build_array(upper(btrim(doc.review_origin->>'country')),upper(btrim(doc.review_origin->>'taxId')));
    IF provider IS NOT NULL AND provider<>tax_key THEN
      RAISE EXCEPTION 'Una transferencia agrupada requiere el mismo proveedor extranjero.' USING ERRCODE='22023'; END IF;
    provider:=tax_key;
    due:=(inv->>'balance')::numeric; closing:=(inv->>'closingRate')::numeric;
    applied:=(x->>'amount')::numeric; paid:=(x->>'paid')::numeric;
    paid_mxn:=round(paid*fx,2);
    carrying:=(inv->>'bookBalance')::numeric-round((due-applied)*closing,2);
    IF NOT coalesce(applied>0 AND applied<=due AND paid>0 AND paid_mxn>0 AND closing>0 AND closing<=999999
      AND closing=round(closing,8) AND (doc.moneda='MXN')=(closing=1) AND carrying=round(applied*closing,2)
      AND carrying>0 AND (carrying=(inv->>'bookBalance')::numeric)=(applied=due)
      AND (doc.moneda<>bank->>'currency' OR applied=paid),false) THEN RAISE invalid_parameter_value; END IF;
    parity:=NULL;
    IF doc.moneda<>bank->>'currency' THEN
      pesos:=CASE WHEN doc.moneda='MXN' THEN applied ELSE paid END;
      dollars:=CASE WHEN doc.moneda='USD' THEN applied ELSE paid END;
      parity:=round(pesos/dollars,12);
      IF parity<=0 OR parity>999999 OR round(parity*dollars,2)<>pesos THEN RAISE invalid_parameter_value; END IF;
    END IF;
    change_mxn:=carrying-paid_mxn;
    total:=total+paid; total_mxn:=total_mxn+paid_mxn;
    gain:=gain+greatest(change_mxn,0); loss:=loss+greatest(-change_mxn,0);
    items:=items||jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'invoice',doc.uuid,'amount',applied::text,'paid',paid::text,'currency',doc.moneda,'account',inv->'account',
      'bookAmount',carrying::text,'before',due::text,'after',(due-applied)::text,'partial',(inv->>'partial')::int+1,
      'historicalRate',inv->'rate','bookRate',closing::text,'paidMxn',paid_mxn::text,'fx',change_mxn::text,
      'equivalence',trim_scale(parity)::text,'decision',review.decision,'reviewVersion',review.id::text)));
  END LOOP;
  IF total<>transfer OR total_mxn<>round(transfer*fx,2) THEN
    RAISE EXCEPTION 'Aplica el importe completo del movimiento y revisa el redondeo de cada factura.' USING ERRCODE='22023';
  END IF;
  lines:=jsonb_build_array(jsonb_build_object('account',bank->'account','nominal',transfer::text,
    'rate',fx::text,'currency',bank->'currency','debit','0','credit',total_mxn::text));
  FOR item IN SELECT i->>'account' acc,min(i->>'currency') curr,min((i->>'bookRate')::numeric) rate,
      count(DISTINCT (i->>'bookRate')::numeric) rates,sum((i->>'amount')::numeric) nominal,sum((i->>'bookAmount')::numeric) value_mxn
    FROM jsonb_array_elements(items) i GROUP BY i->>'account' ORDER BY 1 LOOP
    IF item.rates<>1 OR round(item.nominal*item.rate,2)<>item.value_mxn THEN RAISE invalid_parameter_value; END IF;
    lines:=lines||jsonb_build_array(jsonb_build_object('account',item.acc,'currency',item.curr,'nominal',item.nominal::text,
      'rate',item.rate::text,'debit',item.value_mxn::text,'credit','0'));
  END LOOP;
  FOR item IN SELECT * FROM (VALUES ('702-01-001','702.01','INGRESOS','ACREEDORA',-gain),
      ('701-01-001','701.01','GASTOS','DEUDORA',loss)) t(code,grp,category,nature,net) WHERE net<>0 LOOP
    SELECT min(a->>'id') INTO target FROM jsonb_array_elements(accounts) a
      WHERE a->>'company_id'=co AND a->'is_affectable'='true' AND a->>'currency'='MXN'
        AND a->>'code'=item.code AND a->>'sat_group_code'=item.grp AND a->>'type'=item.category AND a->>'nature'=item.nature
      HAVING count(*)=1;
    IF target IS NULL THEN RAISE invalid_parameter_value; END IF;
    lines:=lines||jsonb_build_array(jsonb_build_object('account',target,'nominal',abs(item.net)::text,'currency','MXN',
       'rate','1','debit',greatest(0,item.net)::text,'credit',greatest(0,-item.net)::text));
  END LOOP;
  RETURN jsonb_build_object('date',dt,'period',extract(month FROM dt)::int,'lines',lines,'payment',
    jsonb_build_object('kind','foreign','bank',bank,'incoming',false,'currency',bank->'currency','amount',transfer::text,
      'rate',fx::text,'paidMxn',total_mxn::text,'fx',(gain-loss)::text,'items',items));
END $$;

CREATE FUNCTION public.rebuild_next_payment(co text,yr int,choice jsonb,available jsonb,portfolio jsonb,catalog jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE bank jsonb; plan jsonb;
BEGIN
  IF jsonb_typeof(choice) IS DISTINCT FROM 'object' THEN RAISE invalid_parameter_value; END IF;
  SELECT l INTO bank FROM jsonb_array_elements(available) l WHERE l->'line'=choice->'line'
      AND l->'statement'=choice->'statement' AND l->'version'=choice->'version';
  IF NOT FOUND THEN RAISE serialization_failure; END IF;
  IF choice ? 'rep' THEN
    IF choice-ARRAY['statement','version','line','rep']<>'{}' OR jsonb_typeof(choice->'rep') IS DISTINCT FROM 'string'
      THEN RAISE invalid_parameter_value; END IF;
    plan:=public.rebuild_next_rep_plan(co,yr,choice->>'rep',bank);
  ELSE
    plan:=public.rebuild_next_foreign_plan(co,yr,choice,bank,portfolio);
  END IF;
  IF plan#>'{payment,bank}' IS DISTINCT FROM bank OR plan#>'{lines,0,account}' IS DISTINCT FROM bank->'account'
    OR (plan#>>'{lines,0,debit}')::numeric-(plan#>>'{lines,0,credit}')::numeric
        IS DISTINCT FROM round((bank->>'amount')::numeric*(plan#>>'{payment,rate}')::numeric,2)
    OR EXISTS(SELECT FROM jsonb_array_elements(plan->'lines') l LEFT JOIN jsonb_array_elements(catalog) a
       ON a->'id'=l->'account' AND a->'currency'=l->'currency'
       WHERE a IS NULL OR (l->>'nominal')::numeric>=1e13 OR (l->>'rate')::numeric<=0
         OR (l->>'currency'='MXN')<>((l->>'rate')::numeric=1)
         OR round((l->>'nominal')::numeric*(l->>'rate')::numeric,2)<>(l->>'debit')::numeric+(l->>'credit')::numeric
         OR ((l->>'debit')::numeric>0)=((l->>'credit')::numeric>0))
    OR EXISTS(SELECT FROM jsonb_array_elements(plan->'lines') l HAVING count(*) NOT BETWEEN 2 AND 100
      OR count(*)<>count(DISTINCT l->>'account') OR sum((l->>'debit')::numeric)<>sum((l->>'credit')::numeric)
      OR sum((l->>'debit')::numeric)>=1e13)
    THEN RAISE invalid_parameter_value; END IF;
  RETURN plan;
END $$;
REVOKE ALL ON FUNCTION public.rebuild_next_payment(text,int,jsonb,jsonb,jsonb,jsonb),
 public.rebuild_next_foreign_plan(text,int,jsonb,jsonb,jsonb) FROM PUBLIC,anon,authenticated,authenticator,service_role;

CREATE OR REPLACE FUNCTION public.exercise_document_open(p_company text,p_year int) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT public.exercise_protected(p_company,p_year) THEN RETURN true; END IF;
 IF EXISTS(SELECT FROM public.rebuild_next_origin(p_company,p_year)) THEN
   RETURN EXISTS(SELECT FROM public.rebuild_next_origin(p_company,p_year) o
     JOIN public.rebuild_years y ON y.run_id=o.batch AND y.enabled AND y.generation>0
     JOIN public.rebuild_access a ON a.company_id=p_company AND a.fiscal_year=p_year AND a.actor=auth.uid()
     WHERE a.permission IN ('prepare','review')
       AND public.fiscal_dossier_staff(p_company,CASE a.permission WHEN 'review' THEN 'CONTADOR' ELSE 'AUXILIAR' END)
       AND NOT EXISTS(SELECT FROM public.rebuild_next_origin(p_company,p_year+1))
       AND public.rebuild_next_accounts(p_company,p_year)<>'[]'
       AND NOT EXISTS(SELECT FROM public.period_locks WHERE company_id=p_company AND ejercicio=p_year AND is_locked)
       AND public.rebuild_next_source_issue(p_company,p_year) IS NULL);
 END IF;
 RETURN EXISTS(SELECT FROM public.rebuild_runs r JOIN public.rebuild_years y ON y.run_id=r.id
   JOIN public.rebuild_books k ON k.id=y.active_book AND k.run_id=r.id
   JOIN public.rebuild_access ra ON ra.company_id=r.company_id AND ra.fiscal_year=r.fiscal_year
   WHERE r.company_id=p_company AND r.fiscal_year=p_year AND y.enabled AND y.generation>0 AND k.kind IN ('draft','recovery')
     AND ra.permission IN ('prepare','review') AND ra.actor=auth.uid() AND public.fiscal_dossier_staff(p_company,'AUXILIAR')
     AND NOT EXISTS(SELECT FROM public.rebuild_post_events e WHERE e.run_id=r.id AND e.step='approve' AND e.detail ? 'valuation')
     AND NOT EXISTS(SELECT FROM public.rebuild_carry c WHERE c.run_id=r.id));
END $$;

CREATE OR REPLACE FUNCTION public.exercise_next(p_company text,p_year integer,p_action text,p_data jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
DECLARE
  who uuid:=auth.uid(); mode text; batch uuid; active_book uuid; owner_id uuid; enabled boolean; owner_ok boolean;
  last_row public.rebuild_next_events; original public.rebuild_next_events; prior public.rebuild_next_events;
  pending boolean; closed boolean; op text; req uuid; pack uuid; proof uuid; hash text; reason_text text;
  head jsonb; base jsonb; live jsonb; catalog jsonb; docs jsonb; issues jsonb:='[]'; audit jsonb; detail jsonb;
  seal text; result jsonb; moves jsonb:='[]'; next_book uuid; opening jsonb; action_close boolean;
  close_blocked boolean:=false; portfolio jsonb; items jsonb; banks jsonb; receipts jsonb;
  see_bank boolean;
BEGIN
  SELECT permission INTO mode FROM public.rebuild_access
    WHERE company_id=p_company AND fiscal_year=p_year AND actor=who FOR SHARE;
  IF auth.role() IS DISTINCT FROM 'authenticated' OR who IS NULL OR mode IS NULL OR
     public.fiscal_dossier_staff(p_company,CASE WHEN mode='review' THEN 'CONTADOR' ELSE 'AUXILIAR' END) IS NOT TRUE
    THEN RAISE insufficient_privilege; END IF;
  IF p_action IS NULL OR p_action NOT IN ('access','list','preview','prepare','review','approve','reject')
    OR jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR octet_length(p_data::text)>20000
    OR (p_action IN ('access','list') AND p_data<>'{}') THEN RAISE invalid_parameter_value; END IF;
  IF p_action<>'access' THEN PERFORM pg_advisory_xact_lock(hashtextextended('rebuild:'||p_company||':'||p_year,0)); END IF;
  SELECT o.batch,o.ledger,y.owner_id,y.enabled INTO batch,base,owner_id,enabled
    FROM public.rebuild_next_origin(p_company,p_year) o JOIN public.rebuild_years y ON y.run_id=o.batch
    JOIN public.rebuild_runs r ON r.id=y.run_id AND r.company_id=p_company WHERE y.generation>0;
  IF NOT FOUND THEN
    IF p_action='access' THEN RETURN NULL; END IF;
    RAISE insufficient_privilege;
  END IF;
  IF p_action='access' THEN RETURN jsonb_build_object('company',p_company,'year',p_year,'permission',mode); END IF;
  active_book:=(base->>'book')::uuid;
  IF p_action='preview' AND (NOT enabled OR mode<>'prepare' OR who=owner_id) THEN RAISE insufficient_privilege; END IF;
  IF p_action NOT IN ('list','preview') THEN
    IF NOT enabled OR (p_action='prepare' AND (mode<>'prepare' OR who=owner_id))
       OR (p_action<>'prepare' AND mode<>'review') THEN RAISE insufficient_privilege; END IF;
    req:=(p_data->>'request')::uuid; reason_text:=btrim(p_data->>'reason');
    IF req IS NULL OR jsonb_typeof(p_data->'reason') IS DISTINCT FROM 'string' OR length(reason_text) NOT BETWEEN 12 AND 400
      THEN RAISE invalid_parameter_value; END IF;
    SELECT * INTO prior FROM public.rebuild_next_events WHERE company_id=p_company AND fiscal_year=p_year AND request=req;
    IF FOUND THEN
      IF prior.actor<>who OR prior.step<>p_action OR prior.payload<>p_data THEN RAISE invalid_parameter_value; END IF;
      RETURN prior.receipt;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('fiscal-evidence:'||p_company,0));
    IF p_action='approve' THEN
      IF NOT pg_try_advisory_xact_lock(hashtextextended('rebuild:'||p_company||':'||(p_year+1),0))
        THEN RAISE serialization_failure; END IF;
      LOCK TABLE public.period_locks,public.lc_links,public.bank_statement_lines,public.erp27_bank_evidence,
        public.polizas,public.annual_tax_snapshots,public.cfdi_documents,public.fiscal_evidence,public.erp27_reviews,public.lc_proposals,
        public.lc_incidents,public.fiscal_company_grants,public.fiscal_firms,public.workspace_members,
        public.company_member_access,public.user_profiles,public.organizations,public.rebuild_access,
        public.companies,public.accounts,public.erp27_pilot,public.poliza_movements,public.lc_rep_applications,public.lc_mappings,
        public.erp27_bank_catalogs,public.erp27_bank_origin,public.erp27_bank_withdrawals,public.bank_statement_matches,
        public.bank_registry_settings,public.bank_registry_entries,public.rebuild_bridge_origins,storage.objects IN SHARE MODE NOWAIT;
    END IF;
    PERFORM FROM public.rebuild_years y WHERE y.run_id=batch AND y.enabled FOR SHARE;
    IF NOT FOUND OR public.fiscal_dossier_staff(p_company,CASE WHEN mode='review' THEN 'CONTADOR' ELSE 'AUXILIAR' END) IS NOT TRUE
      THEN RAISE insufficient_privilege; END IF;
  END IF;
  owner_ok:=who=owner_id AND public.fiscal_firm_owner(p_company) IS NOT DISTINCT FROM who::text;
  live:=public.exercise_ledger(p_company,p_year,(base->>'generation')::int,active_book);
  catalog:=public.rebuild_next_catalog(live);
  SELECT * INTO last_row FROM public.rebuild_next_events
    WHERE company_id=p_company AND fiscal_year=p_year ORDER BY revision DESC LIMIT 1;
  pending:=coalesce(last_row.step IN ('prepare','review'),false);
  SELECT (o.ledger->>'book')::uuid INTO next_book FROM public.rebuild_next_openings o
    WHERE o.company_id=p_company AND o.fiscal_year=p_year+1;
  closed:=next_book IS NOT NULL;
  SELECT coalesce(jsonb_agg(d ORDER BY d->>'label'),'[]') INTO docs
    FROM jsonb_array_elements(public.rebuild_documents(p_company,p_year)) d
    WHERE (d->>'month')::int/100=p_year AND d->>'kind'='support';
  IF NOT enabled THEN issues:=issues||'["El piloto está suspendido."]'; END IF;
  IF EXISTS(SELECT FROM public.period_locks WHERE company_id=p_company AND ejercicio=p_year AND is_locked)
    OR EXISTS(SELECT FROM public.polizas WHERE company_id=p_company AND ejercicio=p_year)
    OR EXISTS(SELECT FROM public.annual_tax_snapshots WHERE company_id=p_company AND ejercicio=p_year)
    OR EXISTS(SELECT FROM public.rebuild_runs WHERE company_id=p_company AND fiscal_year=p_year)
    THEN issues:=issues||'["Revisa los periodos bloqueados y el diario anterior."]'; END IF;
  IF EXISTS(SELECT FROM public.rebuild_balances(live) HAVING sum(net)<>0 OR bool_or(net IS NULL)) OR catalog='[]'
    THEN issues:=issues||'["La apertura o la balanza están incompletas."]'; END IF;
  IF EXISTS(SELECT FROM public.rebuild_next_events e WHERE e.company_id=p_company AND e.fiscal_year=p_year AND e.step='approve'
    AND NOT EXISTS(SELECT FROM jsonb_array_elements(docs) d WHERE d->>'id'=e.evidence::text AND d->>'digest'=e.support))
    THEN issues:=issues||'["Revisa la vigencia de los soportes aprobados."]'; END IF;
  portfolio:=public.rebuild_next_portfolio_state(p_company,p_year);
  items:=portfolio->'items';
  banks:=public.rebuild_next_bank_state(p_company,p_year);
  see_bank:=enabled AND coalesce(public.erp27_access(p_company)->>'bank'='true',false);
  receipts:=CASE WHEN see_bank THEN public.rebuild_next_rep_choices(p_company,p_year) ELSE '[]'::jsonb END;
  IF portfolio->>'issue' IS NOT NULL THEN issues:=issues||jsonb_build_array(portfolio->>'issue'); END IF;
  IF banks->'changed' IS DISTINCT FROM 'false'::jsonb THEN
    issues:=issues||'["Cambió la evidencia bancaria de un pago aprobado. Verifica el estado, la versión y la cuenta."]'; END IF;
  IF public.rebuild_next_rep_changed(p_company,p_year) THEN
    issues:=issues||'["Cambió un complemento de pago ya aplicado. Revisa su vigencia y su vínculo con el diario."]'; END IF;
  -- La cartera identificada se liquida exclusivamente desde la aplicación.
  SELECT jsonb_agg(CASE WHEN EXISTS(SELECT FROM jsonb_array_elements(items) i WHERE i->'account'=a->'id')
      THEN a||'{"selectable":false}' ELSE a END ORDER BY pos) INTO catalog
    FROM jsonb_array_elements(catalog) WITH ORDINALITY c(a,pos);
  seal:=encode(sha256(convert_to(jsonb_build_array(live-'revision',portfolio,banks,receipts)::text,'UTF8')),'hex');
  IF pending THEN
    SELECT * INTO STRICT original FROM public.rebuild_next_events
      WHERE company_id=p_company AND fiscal_year=p_year AND request=last_row.packet;
    IF original.digest<>seal OR original.recorded<=clock_timestamp()-interval '24 hours'
      OR NOT EXISTS(SELECT FROM jsonb_array_elements(docs) d WHERE d->>'id'=original.evidence::text AND d->>'digest'=original.support)
      THEN issues:=issues||'["La propuesta venció o cambió su soporte. Devuélvela para volver a prepararla."]'; END IF;
  END IF;
  action_close:=coalesce(CASE WHEN pending THEN original.kind='close' ELSE p_data->>'kind'='close' END,false);
  -- Los ajustes no sustituyen una conciliación. Mientras falte la incorporación
  -- de bancos del año activo no se permite dar por terminado el ejercicio.
  IF NOT closed AND (action_close OR p_action='list') AND (
    p_year>=9998 OR EXISTS(SELECT FROM jsonb_array_elements(items) i WHERE (i->>'balance')::numeric>0)
    OR EXISTS(SELECT FROM public.rebuild_runs WHERE company_id=p_company AND fiscal_year=p_year+1)
    OR EXISTS(SELECT FROM public.polizas WHERE company_id=p_company AND ejercicio=p_year+1)
    OR EXISTS(SELECT FROM public.period_locks WHERE company_id=p_company AND ejercicio=p_year+1 AND is_locked)
    OR EXISTS(SELECT FROM public.annual_tax_snapshots WHERE company_id=p_company AND ejercicio=p_year+1)
    OR EXISTS(SELECT FROM public.bank_statement_lines WHERE company_id=p_company AND ejercicio IN (p_year,p_year+1))
    OR EXISTS(SELECT FROM public.cfdi_documents d WHERE d.company_id=p_company
      AND extract(year FROM CASE WHEN d.is_foreign_no_cfdi THEN d.fecha AT TIME ZONE 'UTC'
        ELSE d.fecha AT TIME ZONE 'America/Mexico_City' END)=p_year)
    OR EXISTS(SELECT FROM public.erp27_bank_evidence WHERE company_id=p_company
      AND ends>=make_date(p_year,1,1) AND starts<=make_date(p_year+1,12,31))
    OR EXISTS(SELECT FROM public.lc_links WHERE company_id=p_company AND
       (source_queued IS DISTINCT FROM 0 OR source_failed IS DISTINCT FROM 0))
    OR EXISTS(SELECT FROM public.erp27_reviews WHERE company_id=p_company AND extract(year FROM period_date)=p_year AND decision='Pendiente')
    OR EXISTS(SELECT FROM public.lc_proposals WHERE company_id=p_company AND status IN ('pending','blocked'))
    OR EXISTS(SELECT FROM public.lc_incidents WHERE company_id=p_company AND resolved_at IS NULL))
    THEN
      close_blocked:=true;
      IF action_close THEN
        issues:=issues||'["El cierre requiere resolver los bancos, comprobantes, puente y ejercicio siguiente."]';
      END IF;
  END IF;
  head:=jsonb_build_object('simulation',true,'company',p_company,'year',p_year,'book',active_book,
    'generation',base->'generation','revision',live->'revision');
  IF p_action='list' THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('revision',e.revision,'request',e.request,'packet',e.packet,
      'reason',e.reason,'actor',e.actor,'at',e.recorded,'document',e.evidence,'step',e.step,'kind',e.kind,
      'detail',CASE WHEN e.step='prepare' THEN CASE WHEN NOT see_bank AND e.detail ? 'payment'
        THEN (e.detail-'payment')||'{"restricted":true}' ELSE e.detail END END) ORDER BY e.revision DESC),'[]')
      INTO audit FROM public.rebuild_next_events e WHERE e.company_id=p_company AND e.fiscal_year=p_year;
    RETURN head||jsonb_build_object('permission',mode,'owner',owner_ok,'enabled',enabled,'closed',closed,
      'digest',seal,'accounts',catalog,'documents',docs,'history',audit,'alerts',issues,'nextBook',next_book,
      'closeBlocked',close_blocked,'portfolio',items,'bankLines',banks->'lines','receipts',receipts,
      'pending',CASE WHEN pending THEN jsonb_build_object('packet',original.request,'step',last_row.step,'kind',original.kind,
        'detail',CASE WHEN NOT see_bank AND original.detail ? 'payment'
          THEN (original.detail-'payment')||'{"restricted":true}' ELSE original.detail END,
        'document',original.evidence,'reason',original.reason,'mine',who=original.actor) END);
  END IF;
  IF closed OR p_data->'book' IS DISTINCT FROM head->'book' OR p_data->'revision' IS DISTINCT FROM head->'revision'
    OR p_data->'generation' IS DISTINCT FROM head->'generation' OR p_data->>'digest' IS DISTINCT FROM seal
    OR (p_action<>'reject' AND issues<>'[]') THEN RAISE serialization_failure; END IF;
  IF p_action='preview' THEN
    IF pending OR p_data-ARRAY['generation','book','revision','digest','choice']<>'{}'
      THEN RAISE invalid_parameter_value; END IF;
    detail:=public.rebuild_next_payment(p_company,p_year,p_data->'choice',banks->'lines',items,catalog);
    RETURN head||jsonb_build_object('digest',seal,'plan',detail,'nextBook',NULL);
  END IF;
  IF p_action='prepare' THEN
    IF pending OR p_data-ARRAY['generation','book','revision','digest','request','reason','kind','document','date','period','lines','choice']<>'{}'
      THEN RAISE invalid_parameter_value; END IF;
    op:=p_data->>'kind'; proof:=(p_data->>'document')::uuid; pack:=req;
    SELECT d->>'digest' INTO hash FROM jsonb_array_elements(docs) d WHERE d->>'id'=proof::text
      AND (op='entry' OR (d->>'month')::int=p_year*100+12);
    IF NOT FOUND OR op IS NULL OR op NOT IN ('entry','close') OR
      (op='close' AND p_data ?| ARRAY['lines','period','date']) THEN RAISE invalid_parameter_value; END IF;
    IF p_data ? 'choice' THEN
      IF op<>'entry' OR p_data ?| ARRAY['date','period','lines'] THEN RAISE invalid_parameter_value; END IF;
      detail:=public.rebuild_next_payment(p_company,p_year,p_data->'choice',banks->'lines',items,catalog);
      IF NOT EXISTS(SELECT FROM jsonb_array_elements(docs) d WHERE d->>'id'=proof::text
         AND (d->>'month')::int=p_year*100+(detail->>'period')::int) THEN RAISE invalid_parameter_value; END IF;
    ELSIF op='entry' THEN detail:=public.rebuild_next_entry(p_year,catalog,p_data);
    ELSE detail:=public.rebuild_close_rows(live)||jsonb_build_object('date',make_date(p_year,12,31),'period',13); END IF;
  ELSE
    IF NOT pending OR p_data->>'packet' IS DISTINCT FROM original.request::text OR
      p_data-ARRAY['generation','book','revision','digest','request','reason','packet']<>'{}'
      THEN RAISE serialization_failure; END IF;
    IF who=original.actor THEN RAISE insufficient_privilege; END IF;
    pack:=original.request; proof:=original.evidence; hash:=original.support; op:=original.kind; detail:=original.detail;
    IF p_action<>'reject' AND (NOT public.rebuild_valid_actor(p_company,p_year,original.actor,'prepare')
      OR (NOT owner_ok AND NOT public.rebuild_valid_actor(p_company,p_year,who,'review'))) THEN RAISE insufficient_privilege; END IF;
    IF p_action='review' AND (op<>'close' OR last_row.step<>'prepare' OR who=owner_id) THEN RAISE insufficient_privilege; END IF;
    IF p_action='approve' THEN
      IF op='close' THEN
        IF NOT owner_ok OR last_row.step<>'review' OR last_row.actor=who
          OR NOT public.rebuild_valid_actor(p_company,p_year,last_row.actor,'review') THEN RAISE insufficient_privilege; END IF;
        IF public.rebuild_close_rows(live) IS DISTINCT FROM (detail-'date'-'period') THEN RAISE serialization_failure; END IF;
      ELSIF original.payload ? 'choice' THEN
        IF public.rebuild_next_payment(p_company,p_year,original.payload->'choice',banks->'lines',items,catalog)
          IS DISTINCT FROM detail THEN RAISE serialization_failure; END IF;
      ELSIF public.rebuild_next_entry(p_year,catalog,original.payload) IS DISTINCT FROM detail THEN RAISE serialization_failure;
      END IF;
      SELECT coalesce(jsonb_agg(jsonb_build_object('account_id',x.row->'account','poliza_id','next:'||pack,
        'source','next:'||pack||':'||x.i,'cargo',x.row->'debit','abono',x.row->'credit',
        'polizas',jsonb_build_object('company_id',p_company,'ejercicio',p_year,'periodo',detail->'period',
          'origin',CASE WHEN op='close' THEN 'CIERRE_ANUAL' WHEN detail ? 'payment' THEN 'PAGO_CARTERA' ELSE 'MANUAL' END))
        ||CASE WHEN x.row->>'currency'='USD' THEN jsonb_build_object('moneda','USD','tipo_cambio',x.row->'rate',
          'cargo_me',CASE WHEN (x.row->>'debit')::numeric>0 THEN x.row->>'nominal' ELSE '0' END,
          'abono_me',CASE WHEN (x.row->>'credit')::numeric>0 THEN x.row->>'nominal' ELSE '0' END)
          ELSE '{}' END ORDER BY x.i),'[]') INTO moves
        FROM jsonb_array_elements(detail->'lines') WITH ORDINALITY x(row,i);
      live:=jsonb_set(live,'{movements}',(live->'movements')||moves);
      IF EXISTS(SELECT FROM public.rebuild_balances(live) HAVING sum(net)<>0 OR bool_or(net IS NULL OR abs(net)>=10000000000000))
        THEN RAISE invalid_parameter_value; END IF;
      IF op='close' THEN opening:=public.rebuild_carry_data(live||'{"revision":0}'); END IF;
    END IF;
  END IF;
  result:=head||jsonb_build_object('request',req,'packet',pack,'step',p_action,'kind',op,
    'revision',(head->>'revision')::int+1,'nextBook',opening->'book');
  INSERT INTO public.rebuild_next_events(company_id,fiscal_year,book,revision,request,packet,actor,kind,step,
    reason,evidence,support,digest,payload,detail,movements,receipt)
    VALUES(p_company,p_year,active_book,(result->>'revision')::int,req,pack,who,op,p_action,
      reason_text,proof,hash,seal,p_data,detail,moves,result);
  IF opening IS NOT NULL THEN
    INSERT INTO public.rebuild_next_openings(company_id,fiscal_year,previous_year,run_id,decision,ledger)
      VALUES(p_company,p_year+1,p_year,batch,req,opening);
  END IF;
  RETURN result;
END $$;
NOTIFY pgrst,'reload schema';
