-- Servicios en un CFDI que también tiene comisiones. El cotejo conserva las
-- comisiones. Un servicio exige su propio egreso y un auxiliar de gasto
-- explícito. Nunca se obtiene un asiento fiscal de una mera coincidencia.
CREATE TABLE public.rebuild_mixed_events (
 company_id text NOT NULL, fiscal_year int NOT NULL, book uuid NOT NULL,
 revision int NOT NULL CHECK(revision>0), request uuid NOT NULL, packet uuid NOT NULL,
 actor uuid NOT NULL, step text NOT NULL CHECK(step IN ('prepare','approve','reject')),
 recorded timestamptz NOT NULL DEFAULT clock_timestamp(),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 12 AND 400),
 payload jsonb NOT NULL, detail jsonb NOT NULL, receipt jsonb NOT NULL,
 PRIMARY KEY(company_id,fiscal_year,book,revision), UNIQUE(company_id,fiscal_year,request),
 UNIQUE(company_id,fiscal_year,book,request),
 FOREIGN KEY(company_id,fiscal_year,book,packet) REFERENCES public.rebuild_mixed_events(company_id,fiscal_year,book,request),
 CHECK((step='prepare')=(packet=request))
);
CREATE UNIQUE INDEX rebuild_mixed_final ON public.rebuild_mixed_events(company_id,fiscal_year,packet)
 WHERE step<>'prepare';
CREATE UNIQUE INDEX rebuild_mixed_concept ON public.rebuild_mixed_events
 (company_id,(detail#>>'{item,uuid}'),(detail#>>'{item,n}')) WHERE step='approve';
CREATE UNIQUE INDEX rebuild_mixed_line ON public.rebuild_mixed_events
 (company_id,(detail#>>'{bank,line}')) WHERE step='approve';
CREATE UNIQUE INDEX rebuild_mixed_proof ON public.rebuild_mixed_events
 (company_id,(detail#>>'{document,digest}')) WHERE step='approve';
ALTER TABLE public.rebuild_mixed_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rebuild_mixed_events FROM PUBLIC,anon,authenticated,authenticator,service_role;
CREATE TRIGGER rebuild_mixed_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public.rebuild_mixed_events
 FOR EACH STATEMENT EXECUTE FUNCTION public.rebuild_next_guard();

-- Solo se ofrece el saldo cuando las comisiones del XML ya están completamente
-- justificadas y todas corresponden a la misma autorización bancaria.
CREATE FUNCTION public.rebuild_mixed_items(co text, links jsonb) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH docs AS (
    SELECT l#>'{detail,invoice}' doc,min(l#>>'{detail,issuerPacket}') issuer_packet,
       min(i#>>'{fee,bankId}') bank_id
    FROM jsonb_array_elements(links) l, jsonb_array_elements(l#>'{detail,items}') i
    GROUP BY 1 HAVING bool_and(l->'valid'='true') AND count(DISTINCT l#>>'{detail,issuerPacket}')=1
       AND count(DISTINCT i#>>'{fee,bankId}')=1
 ), mixed AS MATERIALIZED (
    SELECT d.*,public.rebuild_fee_rates(co,d.doc) rates FROM docs d
    WHERE EXISTS(SELECT FROM jsonb_array_elements(d.doc->'items') c WHERE c->'other'='true')
      AND NOT EXISTS(SELECT FROM jsonb_array_elements(d.doc->'items') c
       CROSS JOIN LATERAL (SELECT sum((i#>>'{fee,amountMxn}')::numeric) base,sum((i#>>'{fee,vatMxn}')::numeric) tax
        FROM jsonb_array_elements(links) l, jsonb_array_elements(l#>'{detail,items}') i
        WHERE l#>'{detail,invoice}'=d.doc AND c->'n'=i->'n') t
       WHERE NOT c ? 'other' AND (t.base,t.tax) IS DISTINCT FROM ((c->>'base')::numeric,(c->>'vat')::numeric))
 )
 SELECT coalesce(jsonb_agg(c||jsonb_build_object('invoice',m.doc->'id','uuid',m.doc->'uuid','day',m.doc->'day',
    'issuer',m.doc->'issuer','bankId',m.bank_id,'issuerPacket',m.issuer_packet,'digest',m.doc->'digest',
    'vatRate',m.rates->>((c->>'n')::int-1)) ORDER BY m.doc->>'day',m.doc->>'uuid',(c->>'n')::int),'[]')
 FROM mixed m, jsonb_array_elements(m.doc->'items') c
 WHERE c->'other'='true' AND m.rates->>((c->>'n')::int-1) IN ('0','8','16')
   AND NOT EXISTS(SELECT FROM public.rebuild_mixed_events e WHERE e.company_id=co AND e.step='approve'
     AND e.detail#>'{item,uuid}'=m.doc->'uuid' AND e.detail#>'{item,n}'=c->'n')
$$;

-- Usar el catálogo del libro vigente. La transitoria y el auxiliar de IVA
-- son contrapartidas internas. Un servicio no se puede cargar a esas cuentas.
CREATE FUNCTION public.rebuild_mixed_accounts(co text,ledger jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',a->'id','name',a->'name','code',a->'code')
    ORDER BY a->>'code'),'[]')
 FROM jsonb_array_elements(ledger->'accounts') a
 WHERE a->>'company_id'=co AND a->>'currency'='MXN' AND a->>'type'='GASTOS'
    AND a->>'nature'='DEUDORA' AND a->'is_affectable'='true'
    AND a->>'sat_group_code' ~ '^6[0-9]{2}[.][0-9]{2}$' AND a->>'code' ~ '^6[0-9]{2}[-.]'
    AND a->>'code' NOT IN ('601-01-005','601-01-012') AND a->>'sat_group_code'<>'601.84'
    AND nullif(btrim(a->>'name'),'') IS NOT NULL
$$;

CREATE FUNCTION public.rebuild_mixed_banks(co text,yr int,bk uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE r public.rebuild_runs; results jsonb;
BEGIN
 SELECT t.* INTO r FROM public.rebuild_runs t JOIN public.rebuild_years y ON y.run_id=t.id
   WHERE t.company_id=co AND t.fiscal_year=yr AND y.active_book=bk AND y.enabled;
 IF FOUND THEN
   SELECT jsonb_agg(b||jsonb_build_object('bankId',a.bank_id,'amount',(b->>'mxn')::numeric(16,2)::text,'opening',false)
       ORDER BY b->>'date',b->>'line') INTO results
   FROM public.rebuild_fee_outflows(r,bk,NULL) b JOIN public.rebuild_books k ON k.run_id=r.id AND k.kind='draft'
   JOIN public.rebuild_cash_lines l ON l.book_id=k.id AND l.id::text=b->>'line'
   JOIN public.rebuild_accounts a ON a.book_id=k.id AND a.id=l.account_id AND a.is_bank
   WHERE a.bank_id IS NOT NULL AND b->>'currency'='MXN' AND b->>'accountCurrency'='MXN';
 ELSE
   SELECT jsonb_agg(b||jsonb_build_object('amount',(-(b->>'amount')::numeric)::numeric(16,2)::text,'opening',true)
      ORDER BY b->>'date',b->>'line') INTO results
   FROM jsonb_array_elements(public.rebuild_next_bank_state(co,yr)->'lines') b
   WHERE b->>'currency'='MXN' AND (b->>'amount')::numeric<0;
 END IF;
 RETURN coalesce(results,'[]');
END $$;

CREATE FUNCTION public.rebuild_mixed_plan(cmd jsonb,basis jsonb,ledger jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE item jsonb; bank jsonb; account jsonb; proof jsonb; pending text; rows jsonb;
BEGIN
 SELECT v INTO item FROM jsonb_array_elements(basis->'services') v WHERE v->'n'=cmd->'n' AND v->'invoice'=cmd->'invoice';
 SELECT b INTO bank FROM jsonb_array_elements(basis->'banks') b WHERE b->'line'=cmd->'line';
 SELECT a INTO account FROM jsonb_array_elements(basis->'accounts') a WHERE a->'id'=cmd->'expense';
 SELECT d INTO proof FROM jsonb_array_elements(basis->'documents') d WHERE d->'id'=cmd->'document';
 IF item IS NULL OR bank IS NULL OR account IS NULL OR proof IS NULL OR bank->'bankId' IS DISTINCT FROM item->'bankId'
   OR left(bank->>'date',7) IS DISTINCT FROM left(item->>'day',7)
   OR replace(left(bank->>'date',7),'-','') IS DISTINCT FROM proof->>'month'
   OR proof->>'digest'=bank->>'support' OR item->>'vatRate' IS NULL OR item->>'vatRate' NOT IN ('0','8','16')
   OR (item->>'vat')::numeric IS DISTINCT FROM round((item->>'base')::numeric*(item->>'vatRate')::numeric/100,2)
   OR (bank->>'amount')::numeric IS DISTINCT FROM (item->>'base')::numeric+(item->>'vat')::numeric
   OR NOT EXISTS(SELECT FROM jsonb_array_elements(basis->'issuers') i WHERE i->'packet'=item->'issuerPacket'
       AND i->'bankId'=bank->'bankId' AND i->'rfc'=item->'issuer'
       AND bank->>'date' BETWEEN i->>'from' AND i->>'to' AND item->>'day' BETWEEN i->>'from' AND i->>'to')
    THEN RAISE EXCEPTION 'Verifica el servicio, la cobertura del emisor, el gasto y el cargo exacto del mes.' USING ERRCODE='22023'; END IF;
 IF (item->>'vat')::numeric>0 THEN
   SELECT min(a->>'id') INTO pending FROM jsonb_array_elements(ledger->'accounts') a
    WHERE a->'company_id'=ledger->'company' AND a->>'is_affectable'='true' AND a->>'nature'='DEUDORA'
      AND a->>'type'='ACTIVO' AND a->>'currency'='MXN' AND a->>'sat_group_code'='119.01'
      AND a->>'code'=CASE item->>'vatRate' WHEN '8' THEN '119-01-008' WHEN '16' THEN '119-01-001' END
    HAVING count(*)=1;
   IF pending IS NULL THEN RAISE EXCEPTION 'Falta el auxiliar de IVA pendiente de esta tasa.' USING ERRCODE='22023'; END IF;
 END IF;
 SELECT jsonb_agg(jsonb_build_object('account',q.acc,'debit',q.dr,'credit',q.cr,'currency','MXN',
    'rate','1','nominal',CASE WHEN q.dr='0' THEN q.cr ELSE q.dr END) ORDER BY seq)
   INTO rows FROM (VALUES(1,bank->>'account','0',bank->>'amount'),
    (2,account->>'id',item->>'base','0'),(3,pending,item->>'vat','0')) q(seq,acc,dr,cr)
   WHERE q.acc IS NOT NULL HAVING count(DISTINCT q.acc)=count(*) AND sum(q.dr::numeric)=sum(q.cr::numeric);
 IF rows IS NULL OR jsonb_array_length(rows)<2 THEN RAISE invalid_parameter_value; END IF;
 RETURN jsonb_build_object('item',item,'account',account,'bank',bank,'document',proof,'date',bank->'date',
    'period',substring(bank->>'date',6,2)::int,'lines',rows);
END $$;


CREATE OR REPLACE FUNCTION public.rebuild_mixed_post(prep public.rebuild_mixed_events, approval public.rebuild_mixed_events, ledger jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
 co text:=prep.company_id; yr int:=prep.fiscal_year; bk uuid:=prep.book; packet_id uuid:=prep.packet;
 plan jsonb:=prep.detail; v public.rebuild_mixed_events; line_items jsonb; details jsonb; batch uuid;
 rev int:=(ledger->>'revision')::int; gen int:=(ledger->>'generation')::int; prefix text; ack jsonb;
BEGIN
 IF plan->'lines'='[]' THEN RETURN; END IF;
 SELECT k.run_id INTO batch FROM public.rebuild_books k JOIN public.rebuild_runs r ON r.id=k.run_id
   WHERE k.id=bk AND r.company_id=co AND r.fiscal_year=yr;
 prefix:=CASE WHEN batch IS NULL THEN 'next:' ELSE 'post:' END||packet_id;
 details:=jsonb_build_object('date',plan->'date','period',plan->'period','lines',plan->'lines',
     'mixedService',jsonb_build_object('uuid',plan#>'{item,uuid}','n',plan#>'{item,n}',
       'description',plan#>'{item,description}','expense',plan#>'{account,id}','line',plan#>'{bank,line}',
       'label',plan#>'{bank,label}','base',plan#>'{item,base}','vat',plan#>'{item,vat}'));
 IF batch IS NULL THEN
   details:=details||jsonb_build_object('payment',jsonb_build_object('kind','standalone','items','[]'::jsonb,
     'bank',((plan->'bank')-'opening')||jsonb_build_object('amount','-'||(plan#>>'{bank,amount}'))));
 ELSE
   details:=details||jsonb_build_object('settlement',jsonb_build_object('kind','mixed',
     'line',plan#>'{bank,line}','statement',plan#>'{bank,statement}','version',plan#>'{bank,version}',
     'support',plan#>'{bank,support}','label',plan#>'{bank,label}','clearing',plan#>'{bank,clearing}',
     'journal',plan#>'{bank,journal}','paidMxn',plan#>'{bank,amount}','bankCurrency','MXN',
     'bankRate','1','bankAmount',plan#>'{bank,amount}'));
 END IF;
 SELECT jsonb_agg(jsonb_build_object('account_id',l->'account','poliza_id',prefix,'source',prefix||':'||i,
    'cargo',l->'debit','abono',l->'credit','polizas',jsonb_build_object('company_id',co,'ejercicio',yr,
      'periodo',plan->'period','origin','SERVICIO_CFDI_MIXTO'))
    ORDER BY i) INTO line_items FROM jsonb_array_elements(plan->'lines') WITH ORDINALITY q(l,i);
 IF EXISTS(SELECT FROM public.rebuild_balances(jsonb_set(ledger,'{movements}',(ledger->'movements')||line_items))
    HAVING sum(net)<>0 OR bool_or(net IS NULL OR abs(net)>=10000000000000)) THEN RAISE invalid_parameter_value; END IF;
 FOR v IN SELECT e.* FROM public.rebuild_mixed_events e WHERE e.company_id=co AND e.fiscal_year=yr
      AND e.book=bk AND e.packet=packet_id ORDER BY e.revision
 LOOP
   rev:=rev+1;
   ack:=v.receipt||jsonb_build_object('generation',gen,'revision',rev,'kind','entry','run',batch,'nextBook',NULL);
   IF batch IS NULL THEN
     INSERT INTO public.rebuild_next_events(company_id,fiscal_year,book,revision,request,packet,actor,step,kind,
       reason,evidence,support,digest,payload,detail,movements,receipt)
     VALUES(co,yr,bk,rev,v.request,packet_id,v.actor,v.step,'entry',v.reason,(plan#>>'{document,id}')::uuid,plan#>>'{document,digest}',
       v.payload->>'digest',jsonb_build_object('mixed',packet_id),details,
       CASE WHEN v.step='approve' THEN line_items ELSE '[]' END,ack);
   ELSE
     INSERT INTO public.rebuild_post_events(run_id,revision,generation,book,actor,request,packet,step,kind,reason,evidence,
        digest,payload,detail,receipt)
     VALUES(batch,rev,gen,bk,v.actor,v.request,packet_id,v.step,'entry',v.reason,(plan#>>'{document,id}')::uuid,
       v.payload->>'digest',jsonb_build_object('mixed',packet_id),details,ack);
   END IF;
 END LOOP;
 IF rev<>(ledger->>'revision')::int+2 OR prep.actor=approval.actor OR prep.detail<>approval.detail
   THEN RAISE serialization_failure; END IF;
 IF batch IS NOT NULL THEN
   INSERT INTO public.rebuild_posted(book,run_id,packet,movements) VALUES(bk,batch,packet_id,line_items);
 END IF;
END $function$;


CREATE OR REPLACE FUNCTION public.exercise_mixed_services(p_company text, p_year integer, p_action text, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET "TimeZone" TO 'UTC'
AS $function$
DECLARE
 who uuid:=auth.uid(); bk uuid; ctx jsonb; state jsonb; ledger jsonb; seal text; blocked boolean; opts jsonb;
 history jsonb; req uuid; pack uuid; note text; rev int; waiting boolean; stale boolean;
 last_row public.rebuild_mixed_events; event public.rebuild_mixed_events; header jsonb; plan jsonb; ack jsonb;
BEGIN
 IF auth.role() IS DISTINCT FROM 'authenticated' OR who IS NULL THEN RAISE insufficient_privilege; END IF;
 IF p_action IS NULL OR p_action NOT IN ('list','prepare','approve','reject') OR jsonb_typeof(p_data) IS DISTINCT FROM 'object'
   OR octet_length(p_data::text)>8192 OR (p_action='list' AND p_data-'book'<>'{}')
   THEN RAISE invalid_parameter_value; END IF;
 bk:=(p_data->>'book')::uuid; ctx:=jsonb_build_object('book',bk);
 -- exercise_fees exige acceso bancario, autorización del despacho, año y libro y toma el bloqueo del ejercicio.
 state:=public.exercise_fees(p_company,p_year,'list',ctx);
 IF p_action<>'list' THEN
   IF (p_action='prepare' AND (state->>'permission'<>'prepare' OR state->'owner'<>'false'
        OR NOT public.rebuild_valid_actor(p_company,p_year,who,'prepare')))
     OR (p_action<>'prepare' AND (state->>'permission'<>'review' OR public.erp27_access(p_company)->'review' IS DISTINCT FROM 'true'::jsonb))
     THEN RAISE insufficient_privilege; END IF;
   req:=(p_data->>'request')::uuid; note:=btrim(p_data->>'reason');
   IF req IS NULL OR jsonb_typeof(p_data->'reason') IS DISTINCT FROM 'string' OR length(note) NOT BETWEEN 12 AND 400
     OR p_data->'verified' IS DISTINCT FROM to_jsonb(p_action<>'reject')
     OR (p_action='prepare' AND p_data-ARRAY['book','request','revision','digest','reason','verified','invoice','n','expense','line','document']<>'{}')
     OR (p_action<>'prepare' AND p_data-ARRAY['book','request','revision','digest','reason','verified','packet']<>'{}')
     THEN RAISE invalid_parameter_value; END IF;
   SELECT * INTO event FROM public.rebuild_mixed_events WHERE company_id=p_company AND fiscal_year=p_year AND request=req;
   IF FOUND THEN
     IF event.actor<>who OR event.book<>bk OR event.step<>p_action OR event.payload<>p_data THEN RAISE invalid_parameter_value; END IF;
     RETURN event.receipt;
   END IF;
   PERFORM pg_advisory_xact_lock(hashtextextended('fiscal-evidence:'||p_company,0));
   IF p_action='approve' THEN
     LOCK TABLE public.companies,public.accounts,public.cfdi_documents,public.polizas,public.poliza_movements,
        public.sat_efos_69b,public.sat_watch,public.third_parties,public.period_locks,public.fiscal_evidence,
        public.erp27_bank_evidence,public.erp27_bank_catalogs,public.erp27_bank_withdrawals,public.erp27_bank_origin,
        public.erp27_pilot,public.bank_registry_entries,public.bank_registry_settings,public.rebuild_bridge_origins,
        public.lc_proposals,public.lc_links,public.lc_mappings,public.workspace_members,public.fiscal_company_grants,
        public.fiscal_firms,public.company_member_access,public.user_profiles,public.organizations,public.rebuild_access,
        storage.objects IN SHARE MODE NOWAIT;
     IF public.erp27_access(p_company)->'review' IS DISTINCT FROM 'true'::jsonb THEN RAISE insufficient_privilege; END IF;
     state:=public.exercise_fees(p_company,p_year,'list',ctx);
     IF NOT ((state->'owner'='true' AND public.fiscal_firm_owner(p_company) IS NOT DISTINCT FROM who::text)
        OR public.rebuild_valid_actor(p_company,p_year,who,'review')) THEN RAISE insufficient_privilege; END IF;
   END IF;
 END IF;
 blocked:=state->'blocked'<>'false' OR state->'pending'<>'null';
 SELECT * INTO last_row FROM public.rebuild_mixed_events WHERE company_id=p_company AND fiscal_year=p_year AND book=bk
   ORDER BY revision DESC LIMIT 1;
 rev:=coalesce(last_row.revision,0); waiting:=coalesce(last_row.step='prepare',false);
 ledger:=public.exercise_ledger(p_company,p_year,NULL,bk);
 opts:=jsonb_build_object('services',public.rebuild_mixed_items(p_company,state->'links'),
    'accounts',public.rebuild_mixed_accounts(p_company,ledger),'banks',public.rebuild_mixed_banks(p_company,p_year,bk),
    'documents',(SELECT coalesce(jsonb_agg(d ORDER BY d->>'id'),'[]')
       FROM jsonb_array_elements(public.rebuild_issuer_supports(p_company,p_year)) d
       WHERE NOT public.rebuild_fee_used(p_company,(d->>'id')::uuid,false)
         AND NOT EXISTS(SELECT FROM public.erp27_bank_evidence b WHERE b.company_id=p_company AND b.payload->>'support'=d->>'digest')
         AND NOT EXISTS(SELECT FROM public.rebuild_issuer_events e WHERE e.company_id=p_company
            AND e.step='approve' AND e.detail#>>'{support,digest}'=d->>'digest')),
    'issuers',state->'issuers');
 seal:=encode(sha256(convert_to(jsonb_build_array(state->'digest',state->'revision',blocked,opts)::text,'UTF8')),'hex');
 stale:=waiting AND (last_row.book<>bk OR last_row.payload->>'digest'<>seal
   OR last_row.recorded<=clock_timestamp()-interval '24 hours'
   OR NOT public.rebuild_valid_actor(p_company,p_year,last_row.actor,'prepare'));
 header:=ctx||jsonb_build_object('company',p_company,'year',p_year,'simulation',true);
 IF p_action='list' THEN
   SELECT coalesce(jsonb_agg(jsonb_build_object('packet',e.packet,'request',e.request,'step',e.step,'revision',e.revision,
      'actor',e.actor,'reason',e.reason,'at',e.recorded,'detail',e.detail) ORDER BY e.revision DESC),'[]')
   INTO history FROM public.rebuild_mixed_events e WHERE e.company_id=p_company AND e.fiscal_year=p_year AND e.book=bk;
   RETURN header||(opts-'issuers')||jsonb_build_object('permission',state->'permission','owner',state->'owner','revision',rev,'digest',seal,
     'history',history,'blocked',blocked,
     'pending',CASE WHEN waiting THEN jsonb_build_object('packet',last_row.packet,'detail',last_row.detail,
       'mine',last_row.actor=who,'reason',last_row.reason,'stale',stale) END);
 END IF;
 IF p_data->'revision' IS DISTINCT FROM to_jsonb(rev) OR p_data->>'digest' IS DISTINCT FROM seal
    OR (blocked AND p_action<>'reject') THEN RAISE serialization_failure; END IF;
 IF p_action='prepare' THEN
   IF waiting THEN RAISE serialization_failure; END IF;
   pack:=req; plan:=public.rebuild_mixed_plan(p_data,opts,ledger);
 ELSE
   IF NOT waiting OR last_row.book<>bk OR p_data->>'packet' IS DISTINCT FROM last_row.packet::text THEN RAISE serialization_failure; END IF;
   IF last_row.actor=who THEN RAISE insufficient_privilege; END IF;
   pack:=last_row.packet; plan:=last_row.detail;
   IF p_action='approve' THEN
     IF stale THEN RAISE serialization_failure; END IF;
     IF plan IS DISTINCT FROM public.rebuild_mixed_plan(last_row.payload,opts,ledger)
        THEN RAISE serialization_failure; END IF;
   END IF;
 END IF;
 ack:=header||jsonb_build_object('step',p_action,'request',req,'packet',pack,'revision',rev+1);
 INSERT INTO public.rebuild_mixed_events(company_id,fiscal_year,book,revision,request,packet,actor,step,reason,payload,detail,receipt)
 VALUES(p_company,p_year,bk,rev+1,req,pack,who,p_action,note,p_data,plan,ack) RETURNING * INTO event;
 IF p_action='approve' THEN PERFORM public.rebuild_mixed_post(last_row,event,ledger); END IF;
 RETURN ack;
END $function$;


-- El IVA requiere todas las partidas. Las de servicio proceden únicamente
-- de una aprobación contabilizada en este mismo libro y con soporte vigente.
-- El comprobante del dictamen sigue siendo el de la comisión, aunque el UUID
-- de la nueva partida quede primero al ordenar las autorizaciones.
ALTER FUNCTION public.rebuild_vat_options(text,jsonb) RENAME TO rebuild_vat_options_before_mixed;
CREATE FUNCTION public.rebuild_vat_options(co text,links jsonb) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' SET timezone='UTC' AS $$
 WITH matched AS MATERIALIZED (
   SELECT DISTINCT ON (m.packet) m.packet,m.detail,l#>'{detail,invoice}' doc,m.fiscal_year
   FROM jsonb_array_elements(links) l
   JOIN public.rebuild_fee_events e ON e.packet::text=l->>'packet' AND e.step='approve'
      AND e.company_id=co AND e.detail=l->'detail'
   JOIN public.rebuild_mixed_events m ON m.company_id=e.company_id AND m.fiscal_year=e.fiscal_year AND m.book=e.book
      AND m.step='approve' AND m.detail#>'{item,uuid}'=l#>'{detail,invoice,uuid}'
      AND m.detail#>'{item,digest}'=l#>'{detail,invoice,digest}'
      AND m.detail#>'{item,issuerPacket}'=l#>'{detail,issuerPacket}'
      AND m.detail#>'{item,bankId}'=l#>'{detail,items,0,fee,bankId}'
   WHERE EXISTS(SELECT FROM public.rebuild_post_events v WHERE v.book=m.book AND v.step='approve' AND v.packet=m.packet
       AND v.detail#>'{settlement,line}'=m.detail#>'{bank,line}' AND v.detail->'lines'=m.detail->'lines')
     OR EXISTS(SELECT FROM public.rebuild_next_events v WHERE v.company_id=co AND v.fiscal_year=m.fiscal_year
       AND v.book=m.book AND v.step='approve' AND v.packet=m.packet
       AND v.detail#>'{payment,bank,line}'=m.detail#>'{bank,line}' AND v.detail->'lines'=m.detail->'lines')
   ORDER BY m.packet,e.revision
 ), extra AS (
   SELECT coalesce(jsonb_agg(jsonb_build_object('packet',m.packet,
     'valid',public.rebuild_issuer_supports(co,m.fiscal_year) @> jsonb_build_array(m.detail->'document'),
     'detail',jsonb_build_object('invoice',m.doc,'items',jsonb_build_array(jsonb_build_object(
       'n',m.detail#>'{item,n}','fee',jsonb_build_object('packet',m.packet,'amountMxn',m.detail#>'{item,base}',
       'vatMxn',m.detail#>'{item,vat}')||CASE WHEN m.detail#>>'{item,vatRate}'='8'
          THEN '{"vatRate":"8"}' ELSE '{}' END::jsonb)))) ORDER BY m.packet),'[]') service_links
   FROM matched m
 )
 SELECT coalesce(jsonb_agg(o||CASE WHEN o->'complete'='true' AND EXISTS(SELECT FROM matched WHERE doc=o->'doc')
    THEN jsonb_build_object('mixedComplete',true,'payment',(SELECT l#>'{detail,items,0,fee,packet}'
      FROM jsonb_array_elements(links) l WHERE l#>'{detail,invoice}'=o->'doc' ORDER BY l->>'packet' LIMIT 1))
    ELSE '{}'::jsonb END ORDER BY n),'[]')
 FROM extra, jsonb_array_elements(public.rebuild_vat_options_before_mixed(co,links||service_links)) WITH ORDINALITY q(o,n)
$$;

CREATE FUNCTION public.rebuild_mixed_covered(co text,yr int,bk uuid,d public.cfdi_documents) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE doc jsonb; fees jsonb; links jsonb;
BEGIN
 IF bk IS NULL OR NOT EXISTS(SELECT FROM public.rebuild_mixed_events m WHERE m.company_id=co AND m.fiscal_year=yr
   AND m.book=bk AND m.step='approve' AND m.detail#>>'{item,invoice}'=d.id) THEN RETURN false; END IF;
 doc:=public.rebuild_fee_read(d,true);
 IF doc IS NULL THEN RETURN false; END IF;
 SELECT jsonb_agg(f) INTO fees FROM public.rebuild_fee_sources(co,yr,bk) f;
 links:=public.rebuild_fee_links(co,yr,bk,jsonb_build_array(doc),coalesce(fees,'[]'));
 RETURN EXISTS(SELECT FROM jsonb_array_elements(public.rebuild_vat_options(co,links)) o WHERE o->'doc'=doc
    AND o @> '{"intact":true,"mixedComplete":true}');
END $$;

DO $patch$
DECLARE fn regprocedure; ddl text; line record;
BEGIN
 PERFORM set_config('search_path','public',true);
 FOR line IN SELECT * FROM (VALUES
   ('public.rebuild_vat_pending(text,int,uuid)',
     'jsonb_agg(public.rebuild_fee_invoice(d))','jsonb_agg(public.rebuild_fee_read(d,true))'),
   -- Si una comisión se reasigna a otro XML, el servicio del primero
   -- permanece registrado y requiere su propio dictamen, incluso con IVA cero.
   ('public.rebuild_vat_pending(text,int,uuid)',
     'IF n=0 THEN RETURN false; END IF;',
     $n$IF EXISTS(SELECT FROM public.rebuild_mixed_events m
    WHERE m.company_id=co AND m.fiscal_year=yr AND m.book=bk AND m.step='approve'
      AND NOT EXISTS(SELECT FROM public.rebuild_vat_active(co,yr,bk) a
        WHERE a.detail->'links' ? m.packet::text AND a.detail#>'{doc,uuid}'=m.detail#>'{item,uuid}'
          AND a.detail#>'{doc,digest}'=m.detail#>'{item,digest}'))
   THEN RETURN true; END IF;
 IF n=0 THEN RETURN false; END IF;$n$),
   ('public.rebuild_unposted(public.rebuild_runs)',
     'AND NOT EXISTS(SELECT FROM covered WHERE doc',
     'AND NOT public.rebuild_mixed_covered(r.company_id,r.fiscal_year,(SELECT bk FROM current_book),d)
   AND NOT EXISTS(SELECT FROM covered WHERE doc'),
   ('public.exercise_posting(text,int,text,jsonb)',
     $o$'settlement',CASE WHEN detail#>>'{settlement,kind}'='standalone' AND$o$,
     $n$'mixedService',CASE WHEN step='approve' AND public.erp27_access(p_company)->>'bank'='true' THEN detail->'mixedService' END,
      'settlement',CASE WHEN detail ? 'mixedService' THEN NULL WHEN detail#>>'{settlement,kind}'='standalone' AND$n$),
   ('public.exercise_next(text,int,text,jsonb)',
     $o$'detail',CASE WHEN e.step='prepare' THEN CASE WHEN NOT see_bank AND e.detail ? 'payment'$o$,
     $n$'mixedService',CASE WHEN see_bank AND e.step='approve' THEN e.detail->'mixedService' END,
      'detail',CASE WHEN e.step='prepare' THEN CASE WHEN e.detail ? 'mixedService'
        THEN (e.detail-ARRAY['payment','mixedService'])||'{"restricted":true}'::jsonb
        WHEN NOT see_bank AND e.detail ? 'payment'$n$)
 ) q(signature,old_part,new_part) LOOP
   fn:=line.signature::regprocedure;
   ddl:=replace(pg_get_functiondef(fn),chr(13),'');
   IF cardinality(string_to_array(ddl,line.old_part))<>2 OR has_function_privilege('anon',fn,'EXECUTE')
      OR has_function_privilege('service_role',fn,'EXECUTE') OR has_function_privilege('authenticated',fn,'EXECUTE')<>(line.signature LIKE 'public.exercise_%')
     THEN RAISE EXCEPTION 'Revisa el contrato de %',fn; END IF;
   EXECUTE replace(ddl,line.old_part,line.new_part);
 END LOOP;
END $patch$;

REVOKE ALL ON FUNCTION public.rebuild_mixed_items(text,jsonb),public.rebuild_mixed_accounts(text,jsonb),
 public.rebuild_mixed_banks(text,int,uuid),public.rebuild_mixed_plan(jsonb,jsonb,jsonb),
 public.rebuild_mixed_post(public.rebuild_mixed_events,public.rebuild_mixed_events,jsonb),
 public.rebuild_vat_options_before_mixed(text,jsonb),public.rebuild_vat_options(text,jsonb),
 public.rebuild_mixed_covered(text,int,uuid,public.cfdi_documents),
 public.exercise_mixed_services(text,int,text,jsonb) FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION public.exercise_mixed_services(text,int,text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
