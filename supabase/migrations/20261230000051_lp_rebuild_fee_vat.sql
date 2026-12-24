-- Dictamen de IVA sobre un XML cotejado. Dos firmas del despacho, una sola
-- reclasificación en el diario del ensayo. Ningún envío ni declaración.
CREATE TABLE public.rebuild_fee_vat_events (
 company_id text NOT NULL, fiscal_year int NOT NULL, book uuid NOT NULL,
 revision int NOT NULL CHECK(revision>0), request uuid NOT NULL, packet uuid NOT NULL,
 actor uuid NOT NULL, step text NOT NULL CHECK(step IN ('prepare','approve','reject')),
 recorded timestamptz NOT NULL DEFAULT clock_timestamp(),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 12 AND 400),
 payload jsonb NOT NULL, detail jsonb NOT NULL, receipt jsonb NOT NULL,
 PRIMARY KEY(company_id,fiscal_year,revision), UNIQUE(company_id,fiscal_year,request),
 FOREIGN KEY(company_id,fiscal_year,packet) REFERENCES public.rebuild_fee_vat_events(company_id,fiscal_year,request),
 CHECK((step='prepare')=(packet=request))
);
CREATE UNIQUE INDEX rebuild_fee_vat_final ON public.rebuild_fee_vat_events(company_id,fiscal_year,packet)
 WHERE step<>'prepare';
CREATE UNIQUE INDEX rebuild_fee_vat_reverse ON public.rebuild_fee_vat_events(company_id,fiscal_year,(detail->>'reverse'))
 WHERE step='approve' AND detail ? 'reverse';
ALTER TABLE public.rebuild_fee_vat_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rebuild_fee_vat_events FROM PUBLIC,anon,authenticated,authenticator,service_role;
CREATE TRIGGER rebuild_fee_vat_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public.rebuild_fee_vat_events
 FOR EACH STATEMENT EXECUTE FUNCTION public.rebuild_next_guard();

CREATE FUNCTION public.rebuild_vat_active(co text,yr int,bk uuid) RETURNS SETOF public.rebuild_fee_vat_events
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT e.* FROM public.rebuild_fee_vat_events e
 WHERE e.company_id=co AND e.fiscal_year=yr AND e.book=bk AND e.step='approve' AND NOT e.detail ? 'reverse'
   AND NOT EXISTS(SELECT FROM public.rebuild_fee_vat_events f
     WHERE f.company_id=co AND f.fiscal_year=yr AND f.book=bk AND f.step='approve' AND f.detail->>'reverse'=e.packet::text)
$$;

-- Una cancelación exige contrapartida explícita antes de retirar el cotejo.
CREATE FUNCTION public.rebuild_vat_release_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF EXISTS(SELECT FROM public.rebuild_vat_active(NEW.company_id,NEW.fiscal_year,NEW.book) e
    WHERE e.detail->'links' ? (NEW.detail->>'release')) THEN
   RAISE EXCEPTION 'Revierte primero el dictamen de IVA con autorización independiente.' USING ERRCODE='22023';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER rebuild_vat_keep_link BEFORE INSERT ON public.rebuild_fee_events
 FOR EACH ROW WHEN (NEW.step IN ('prepare','approve') AND NEW.detail ? 'release')
 EXECUTE FUNCTION public.rebuild_vat_release_guard();

-- No se usa la sola vigencia del XML. Se exige verificación reciente del
-- verificador del despacho, sin contradicción, error ni reconsulta pendiente.
CREATE FUNCTION public.rebuild_vat_options(co text,links jsonb) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' SET timezone='UTC' AS $$
 WITH grouped AS (
   SELECT l#>'{detail,invoice}' doc, jsonb_agg(l->'packet' ORDER BY l->>'packet') packets,
    bool_and(l->'valid'='true') intact,
    (array_agg(l#>>'{detail,items,0,fee,packet}' ORDER BY l->>'packet'))[1] payment
   FROM jsonb_array_elements(links) l GROUP BY 1
 ), checked AS (
   SELECT g.*, w.checked_at,
    coalesce(w.verified='VIGENTE' AND w.last_error IS NULL AND w.priority=0
      AND w.checked_at BETWEEN now()-interval '24 hours' AND now(),false) fresh,
    NOT EXISTS(SELECT FROM jsonb_array_elements(g.doc->'items') c
      CROSS JOIN LATERAL (SELECT sum((i#>>'{fee,amountMxn}')::numeric) base,sum((i#>>'{fee,vatMxn}')::numeric) tax
       FROM jsonb_array_elements(links) l CROSS JOIN LATERAL jsonb_array_elements(l#>'{detail,items}') i
       WHERE l#>'{detail,invoice}'=g.doc AND i->'n'=c->'n') t
      WHERE (t.base,t.tax) IS DISTINCT FROM ((c->>'base')::numeric,(c->>'vat')::numeric)) complete
   FROM grouped g LEFT JOIN public.sat_watch w ON w.company_id=co AND w.doc=g.doc->>'id' AND w.uuid=g.doc->>'uuid'
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('doc',doc,'links',packets,'payment',payment,
   'intact',intact,'complete',complete,'fresh',fresh,'checkedAt',checked_at)
   ORDER BY doc->>'day',doc->>'id'),'[]') FROM checked
$$;

-- Punto común de las alertas de 2026 y 2027. No invocar exercise_fees
-- desde el diario, porque a su vez lee los controles de cierre.
CREATE FUNCTION public.rebuild_vat_pending(co text,yr int,bk uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE fees jsonb; bills jsonb; links jsonb; opts jsonb; n int;
BEGIN
 SELECT count(*) INTO n FROM (
   SELECT 1 FROM public.rebuild_post_events e JOIN public.rebuild_runs r ON r.id=e.run_id
     WHERE r.company_id=co AND r.fiscal_year=yr AND e.step='approve' AND e.detail#>'{settlement,fee}' IS NOT NULL
   UNION ALL SELECT 1 FROM public.rebuild_next_events e WHERE e.company_id=co AND e.fiscal_year=yr AND e.book=bk
     AND e.step='approve' AND e.detail#>'{payment,fee}' IS NOT NULL
 ) q;
 IF n=0 THEN RETURN false; END IF;
 IF bk IS NULL OR NOT EXISTS(SELECT FROM public.rebuild_vat_active(co,yr,bk))
   OR (SELECT v.step='prepare' FROM public.rebuild_fee_vat_events v WHERE v.company_id=co AND v.fiscal_year=yr
         ORDER BY revision DESC LIMIT 1) THEN RETURN true; END IF;
 SELECT jsonb_agg(f) INTO fees FROM public.rebuild_fee_sources(co,yr,bk) f;
 IF jsonb_array_length(fees) IS DISTINCT FROM n THEN RETURN true; END IF;
 SELECT jsonb_agg(public.rebuild_fee_invoice(d)) INTO bills FROM public.cfdi_documents d
   WHERE d.company_id=co AND EXISTS(SELECT FROM public.rebuild_fee_events l WHERE l.company_id=co
     AND l.fiscal_year=yr AND l.book=bk AND l.step='approve' AND l.detail#>>'{invoice,id}'=d.id);
 links:=public.rebuild_fee_links(co,yr,bk,coalesce(bills,'[]'),fees);
 opts:=public.rebuild_vat_options(co,links);
 RETURN EXISTS(SELECT FROM jsonb_array_elements(fees) f WHERE NOT EXISTS(
    SELECT FROM jsonb_array_elements(links) l, jsonb_array_elements(l#>'{detail,items}') i WHERE i->'fee'=f))
   OR EXISTS(SELECT FROM jsonb_array_elements(opts) o WHERE NOT (o @> '{"intact":true,"complete":true,"fresh":true}')
     OR NOT EXISTS(SELECT FROM public.rebuild_vat_active(co,yr,bk) a
       WHERE a.detail->'doc'=o->'doc' AND a.detail->'links'=o->'links'))
   OR EXISTS(SELECT FROM public.rebuild_vat_active(co,yr,bk) a WHERE NOT EXISTS(
     SELECT FROM jsonb_array_elements(opts) o WHERE a.detail->'doc'=o->'doc' AND a.detail->'links'=o->'links'));
END $$;

-- Mantener el resto de las causas de bloqueo. La revisión de IVA vencida
-- no deshace lo contabilizado. Vuelve a exigir evidencia antes de cerrar.
DO $patch$
DECLARE fn regprocedure; ddl text; original text; replacement text;
BEGIN
 fn:='public.rebuild_tax_alerts(public.rebuild_runs)'::regprocedure;
 ddl:=replace(pg_get_functiondef(fn),chr(13),'');
 original:=$a$ RETURN alerts||'["El despacho debe revisar el tratamiento fiscal de las comisiones bancarias antes de cerrar o recuperar el ejercicio."]';$a$;
 replacement:=$a$ IF public.rebuild_vat_pending(r.company_id,r.fiscal_year,(SELECT y.active_book FROM public.rebuild_years y WHERE y.run_id=r.id))
   THEN RETURN alerts||'["Revisa el dictamen de IVA de las comisiones bancarias y la vigencia de sus CFDI."]'; END IF;
 RETURN alerts;$a$;
 IF cardinality(string_to_array(ddl,original))<>2 THEN RAISE EXCEPTION 'Cambiaron las alertas fiscales.'; END IF;
 EXECUTE replace(ddl,original,replacement);
 fn:='public.exercise_next(text,integer,text,jsonb)'::regprocedure;
 ddl:=replace(pg_get_functiondef(fn),chr(13),'');
 original:=$a$see_bank AND EXISTS(SELECT FROM public.rebuild_next_events e WHERE e.company_id=p_company
        AND e.fiscal_year=p_year AND e.book=active_book AND e.step='approve'
        AND e.detail#>>'{payment,fee,status}'='pending')$a$;
 IF cardinality(string_to_array(ddl,original))<>2 OR cardinality(string_to_array(ddl,'p_year>=9998 OR EXISTS'))<>2
   THEN RAISE EXCEPTION 'Cambió el control del ejercicio de apertura.'; END IF;
 ddl:=replace(ddl,original,'see_bank AND public.rebuild_vat_pending(p_company,p_year,active_book)');
 EXECUTE replace(ddl,'p_year>=9998 OR EXISTS','p_year>=9998 OR public.rebuild_vat_pending(p_company,p_year,active_book) OR EXISTS');
END $patch$;
-- Las cuentas salen de la versión activa, nunca del navegador. Mantener
-- separado el IVA de 8% hasta contar con su auxiliar configurado.
CREATE FUNCTION public.rebuild_vat_plan(co text,yr int,bk uuid,cmd jsonb,opts jsonb,ledger jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE o jsonb; bill jsonb; previous jsonb; tax numeric; paid numeric; treatment text:=cmd->>'treatment';
 rows jsonb:='[]'; a text; slot record; proof uuid; support_hash text;
BEGIN
 IF cmd ? 'reverse' THEN
   IF cmd ?| ARRAY['invoice','treatment','credit'] THEN RAISE invalid_parameter_value; END IF;
   SELECT e.detail INTO previous FROM public.rebuild_vat_active(co,yr,bk) e WHERE e.packet::text=cmd->>'reverse';
   IF previous IS NULL THEN RAISE invalid_parameter_value; END IF;
   SELECT coalesce(jsonb_agg(l||jsonb_build_object('debit',l->'credit','credit',l->'debit') ORDER BY pos),'[]')
     INTO rows FROM jsonb_array_elements(previous->'lines') WITH ORDINALITY t(l,pos);
   RETURN previous||jsonb_build_object('reverse',cmd->'reverse','lines',rows);
 END IF;
 SELECT x INTO o FROM jsonb_array_elements(opts) x WHERE x#>'{doc,id}'=cmd->'invoice'
    AND x @> '{"intact":true,"complete":true,"fresh":true}';
 bill:=o->'doc';
 IF o IS NULL OR EXISTS(SELECT FROM public.rebuild_vat_active(co,yr,bk) e
   WHERE e.detail#>'{doc,uuid}'=bill->'uuid' OR e.detail#>'{doc,id}'=bill->'id')
   THEN RAISE EXCEPTION 'Revisa la vigencia, el cotejo completo y los dictámenes previos.' USING ERRCODE='22023'; END IF;
 tax:=(bill->>'vat')::numeric;
 IF treatment IS NULL OR treatment NOT IN ('credit','expense','partial','zero') OR (tax=0)<>(treatment='zero')
   OR (cmd ? 'credit')<>(treatment='partial') THEN RAISE invalid_parameter_value; END IF;
 IF treatment='partial' THEN
   IF jsonb_typeof(cmd->'credit') IS DISTINCT FROM 'string' OR cmd->>'credit' !~ '^(0|[1-9][0-9]{0,11})[.][0-9]{2}$'
     THEN RAISE invalid_parameter_value; END IF;
   paid:=(cmd->>'credit')::numeric;
   IF paid<=0 OR paid>=tax THEN RAISE invalid_parameter_value; END IF;
 ELSE paid:=CASE WHEN treatment='credit' THEN tax ELSE 0 END; END IF;
 IF paid>0 AND EXISTS(SELECT FROM public.cfdi_documents d
    CROSS JOIN LATERAL XMLTABLE(XMLNAMESPACES('http://www.sat.gob.mx/cfd/4' AS c),
       '/c:Comprobante/c:Impuestos/c:Traslados/c:Traslado' PASSING xmlparse(document d.xml_raw)
       COLUMNS tasa numeric PATH '@TasaOCuota', importe numeric PATH '@Importe') t
    WHERE d.company_id=co AND d.id=bill->>'id' AND t.importe>0 AND t.tasa<>0.16)
    THEN RAISE EXCEPTION 'Se necesita un auxiliar específico para la tasa del XML.' USING ERRCODE='22023'; END IF;
 FOR slot IN SELECT * FROM (VALUES
    ('118-01-001','118.01','ACTIVO',paid),('601-01-012','601.84','GASTOS',tax-paid),
    ('119-01-001','119.01','ACTIVO',-tax)) q(code,grp,typ,amt) WHERE amt<>0
 LOOP
   SELECT min(c->>'id') INTO a FROM jsonb_array_elements(ledger->'accounts') c
    WHERE c->>'company_id'=co AND c->>'code'=slot.code AND c->>'sat_group_code'=slot.grp
     AND c->>'type'=slot.typ AND c->>'nature'='DEUDORA' AND c->>'currency'='MXN' AND c->'is_affectable'='true'
    HAVING count(*)=1;
   IF a IS NULL OR (slot.amt<0 AND NOT EXISTS(SELECT FROM public.rebuild_balances(ledger)
      WHERE acc->>'id'=a AND net>=tax))
     THEN RAISE EXCEPTION 'Falta un auxiliar de IVA del libro o el saldo pendiente es insuficiente.' USING ERRCODE='22023'; END IF;
   rows:=rows||jsonb_build_array(jsonb_build_object('account',a,'currency','MXN','rate','1',
      'nominal',abs(slot.amt)::numeric(16,2)::text,'debit',greatest(slot.amt,0)::numeric(16,2)::text,
      'credit',greatest(-slot.amt,0)::numeric(16,2)::text));
 END LOOP;
 SELECT u.id,d->>'digest' INTO STRICT proof,support_hash FROM (
   SELECT e.evidence id FROM public.rebuild_post_events e JOIN public.rebuild_runs r ON r.id=e.run_id
     WHERE r.company_id=co AND r.fiscal_year=yr AND e.book=bk AND e.packet::text=o->>'payment' AND e.step='approve'
   UNION ALL SELECT e.evidence FROM public.rebuild_next_events e WHERE e.company_id=co AND e.fiscal_year=yr
     AND e.book=bk AND e.packet::text=o->>'payment' AND e.step='approve') u
   JOIN jsonb_array_elements(public.rebuild_documents(co,yr)) d ON d->>'id'=u.id::text AND d->>'kind'='support';
 RETURN jsonb_build_object('doc',bill,'links',o->'links','checkedAt',o->'checkedAt','treatment',treatment,
    'credit',paid::numeric(16,2)::text,'expense',(tax-paid)::numeric(16,2)::text,
    'date',bill->'day','period',extract(month FROM (bill->>'day')::date)::int,
    'lines',rows,'proof',proof,'support',support_hash);
END $$;

-- Proyectar las dos firmas en el diario en la misma transacción. No hay
-- solicitud de póliza intermedia que otro flujo pueda aprobar por separado.
CREATE FUNCTION public.rebuild_vat_post(prep public.rebuild_fee_vat_events,approval public.rebuild_fee_vat_events,ledger jsonb)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
 co text:=prep.company_id; yr int:=prep.fiscal_year; bk uuid:=prep.book; packet_id uuid:=prep.packet;
 plan jsonb:=prep.detail; v public.rebuild_fee_vat_events; line_items jsonb; details jsonb; batch uuid;
 rev int:=(ledger->>'revision')::int; gen int:=(ledger->>'generation')::int; prefix text; ack jsonb;
BEGIN
 IF plan->'lines'='[]' THEN RETURN; END IF;
 SELECT k.run_id INTO batch FROM public.rebuild_books k JOIN public.rebuild_runs r ON r.id=k.run_id
   WHERE k.id=bk AND r.company_id=co AND r.fiscal_year=yr;
 prefix:=CASE WHEN batch IS NULL THEN 'next:' ELSE 'post:' END||packet_id;
 details:=jsonb_build_object('date',plan->'date','period',plan->'period','lines',plan->'lines',
     'feeVat',packet_id,'reversal',plan ? 'reverse');
 SELECT jsonb_agg(jsonb_build_object('account_id',l->'account','poliza_id',prefix,'source',prefix||':'||i,
    'cargo',l->'debit','abono',l->'credit','polizas',jsonb_build_object('company_id',co,'ejercicio',yr,
      'periodo',plan->'period','origin',CASE WHEN plan ? 'reverse' THEN 'REVERSA_IVA_COMISION' ELSE 'IVA_COMISION' END))
    ORDER BY i) INTO line_items FROM jsonb_array_elements(plan->'lines') WITH ORDINALITY q(l,i);
 IF EXISTS(SELECT FROM public.rebuild_balances(jsonb_set(ledger,'{movements}',(ledger->'movements')||line_items))
    HAVING sum(net)<>0 OR bool_or(net IS NULL OR abs(net)>=10000000000000)) THEN RAISE invalid_parameter_value; END IF;
 FOR v IN SELECT e.* FROM public.rebuild_fee_vat_events e WHERE e.company_id=co AND e.fiscal_year=yr
      AND e.book=bk AND e.packet=packet_id ORDER BY e.revision
 LOOP
   rev:=rev+1;
   ack:=v.receipt||jsonb_build_object('generation',gen,'revision',rev,'kind','entry','run',batch,'nextBook',NULL);
   IF batch IS NULL THEN
     INSERT INTO public.rebuild_next_events(company_id,fiscal_year,book,revision,request,packet,actor,step,kind,
       reason,evidence,support,digest,payload,detail,movements,receipt)
     VALUES(co,yr,bk,rev,v.request,packet_id,v.actor,v.step,'entry',v.reason,(plan->>'proof')::uuid,plan->>'support',
       v.payload->>'digest',jsonb_build_object('feeVat',packet_id),details,
       CASE WHEN v.step='approve' THEN line_items ELSE '[]' END,ack);
   ELSE
     INSERT INTO public.rebuild_post_events(run_id,revision,generation,book,actor,request,packet,step,kind,reason,evidence,
        digest,payload,detail,receipt)
     VALUES(batch,rev,gen,bk,v.actor,v.request,packet_id,v.step,'entry',v.reason,(plan->>'proof')::uuid,
       v.payload->>'digest',jsonb_build_object('feeVat',packet_id),details,ack);
   END IF;
 END LOOP;
 IF rev<>(ledger->>'revision')::int+2 OR prep.actor=approval.actor OR prep.detail<>approval.detail
   THEN RAISE serialization_failure; END IF;
 IF batch IS NOT NULL THEN
   INSERT INTO public.rebuild_posted(book,run_id,packet,movements) VALUES(bk,batch,packet_id,line_items);
 END IF;
END $$;

CREATE FUNCTION public.exercise_fee_vat(p_company text,p_year int,p_action text,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
DECLARE
 who uuid:=auth.uid(); bk uuid; ctx jsonb; state jsonb; ledger jsonb; seal text; blocked boolean; opts jsonb;
 history jsonb; decisions jsonb; req uuid; pack uuid; note text; rev int; waiting boolean; stale boolean;
 last_row public.rebuild_fee_vat_events; event public.rebuild_fee_vat_events; header jsonb; plan jsonb; ack jsonb;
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
     OR (p_action='prepare' AND p_data-ARRAY['book','request','revision','digest','reason','verified','invoice','treatment','credit','reverse']<>'{}')
     OR (p_action<>'prepare' AND p_data-ARRAY['book','request','revision','digest','reason','verified','packet']<>'{}')
     THEN RAISE invalid_parameter_value; END IF;
   SELECT * INTO event FROM public.rebuild_fee_vat_events WHERE company_id=p_company AND fiscal_year=p_year AND request=req;
   IF FOUND THEN
     IF event.actor<>who OR event.book<>bk OR event.step<>p_action OR event.payload<>p_data THEN RAISE invalid_parameter_value; END IF;
     RETURN event.receipt;
   END IF;
   PERFORM pg_advisory_xact_lock(hashtextextended('fiscal-evidence:'||p_company,0));
   IF p_action='approve' THEN
     LOCK TABLE public.companies,public.cfdi_documents,public.polizas,public.poliza_movements,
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
 SELECT * INTO last_row FROM public.rebuild_fee_vat_events WHERE company_id=p_company AND fiscal_year=p_year
   ORDER BY revision DESC LIMIT 1;
 rev:=coalesce(last_row.revision,0); waiting:=coalesce(last_row.step='prepare',false);
 opts:=public.rebuild_vat_options(p_company,state->'links');
 SELECT coalesce(jsonb_agg(jsonb_build_object('packet',a.packet,'detail',a.detail,'valid',
   EXISTS(SELECT FROM jsonb_array_elements(opts) o WHERE o @> '{"complete":true,"fresh":true,"intact":true}'
    AND o->'doc'=a.detail->'doc' AND o->'links'=a.detail->'links')) ORDER BY a.revision DESC),'[]')
   INTO decisions FROM public.rebuild_vat_active(p_company,p_year,bk) a;
 seal:=encode(sha256(convert_to(jsonb_build_array(state->'digest',state->'revision',blocked,opts,decisions)::text,'UTF8')),'hex');
 stale:=waiting AND (last_row.book<>bk OR last_row.payload->>'digest'<>seal
   OR last_row.recorded<=clock_timestamp()-interval '24 hours'
   OR NOT public.rebuild_valid_actor(p_company,p_year,last_row.actor,'prepare'));
 header:=ctx||jsonb_build_object('company',p_company,'year',p_year,'simulation',true);
 IF p_action='list' THEN
   SELECT coalesce(jsonb_agg(jsonb_build_object('packet',e.packet,'request',e.request,'step',e.step,'revision',e.revision,
      'actor',e.actor,'reason',e.reason,'at',e.recorded,'reverse',e.detail ? 'reverse','uuid',e.detail#>'{doc,uuid}',
      'credit',e.detail->'credit','expense',e.detail->'expense') ORDER BY e.revision DESC),'[]')
   INTO history FROM public.rebuild_fee_vat_events e WHERE e.company_id=p_company AND e.fiscal_year=p_year AND e.book=bk;
   RETURN header||jsonb_build_object('permission',state->'permission','owner',state->'owner','revision',rev,'digest',seal,
     'options',opts,'history',history,'decisions',decisions,'blocked',blocked,
     'pending',CASE WHEN waiting THEN jsonb_build_object('packet',last_row.packet,'detail',last_row.detail,
       'mine',last_row.actor=who,'reason',last_row.reason,'stale',stale) END);
 END IF;
 IF p_data->'revision' IS DISTINCT FROM to_jsonb(rev) OR p_data->>'digest' IS DISTINCT FROM seal
    OR (blocked AND p_action<>'reject') THEN RAISE serialization_failure; END IF;
 IF p_action<>'reject' THEN ledger:=public.exercise_ledger(p_company,p_year,NULL,bk); END IF;
 IF p_action='prepare' THEN
   IF waiting THEN RAISE serialization_failure; END IF;
   pack:=req; plan:=public.rebuild_vat_plan(p_company,p_year,bk,p_data,opts,ledger);
 ELSE
   IF NOT waiting OR last_row.book<>bk OR p_data->>'packet' IS DISTINCT FROM last_row.packet::text THEN RAISE serialization_failure; END IF;
   IF last_row.actor=who THEN RAISE insufficient_privilege; END IF;
   pack:=last_row.packet; plan:=last_row.detail;
   IF p_action='approve' THEN
     IF stale THEN RAISE serialization_failure; END IF;
     IF plan IS DISTINCT FROM public.rebuild_vat_plan(p_company,p_year,bk,last_row.payload,opts,ledger)
        THEN RAISE serialization_failure; END IF;
   END IF;
 END IF;
 ack:=header||jsonb_build_object('step',p_action,'request',req,'packet',pack,'revision',rev+1);
 INSERT INTO public.rebuild_fee_vat_events(company_id,fiscal_year,book,revision,request,packet,actor,step,reason,payload,detail,receipt)
 VALUES(p_company,p_year,bk,rev+1,req,pack,who,p_action,note,p_data,plan,ack) RETURNING * INTO event;
 IF p_action='approve' THEN PERFORM public.rebuild_vat_post(last_row,event,ledger); END IF;
 RETURN ack;
END $$;
REVOKE ALL ON FUNCTION public.rebuild_vat_active(text,int,uuid),public.rebuild_vat_release_guard(),
 public.rebuild_vat_options(text,jsonb),public.rebuild_vat_pending(text,int,uuid),
 public.rebuild_vat_plan(text,int,uuid,jsonb,jsonb,jsonb),
 public.rebuild_vat_post(public.rebuild_fee_vat_events,public.rebuild_fee_vat_events,jsonb),
 public.exercise_fee_vat(text,int,text,jsonb) FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION public.exercise_fee_vat(text,int,text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
