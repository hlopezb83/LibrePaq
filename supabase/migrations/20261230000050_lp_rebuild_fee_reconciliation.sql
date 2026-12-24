-- Cotejo documental del piloto. Cada comisión ya tiene su póliza y su IVA
-- pendiente. Ni vincular ni retirar un vínculo genera otra partida.
CREATE TABLE public.rebuild_fee_events (
 company_id text NOT NULL, fiscal_year int NOT NULL, book uuid NOT NULL, revision int NOT NULL CHECK(revision>0),
 request uuid NOT NULL, packet uuid NOT NULL, actor uuid NOT NULL, recorded timestamptz NOT NULL DEFAULT clock_timestamp(),
 step text NOT NULL CHECK(step IN ('prepare','approve','reject')),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 12 AND 400),
 payload jsonb NOT NULL, detail jsonb NOT NULL, receipt jsonb NOT NULL,
 PRIMARY KEY(company_id,fiscal_year,revision), UNIQUE(company_id,fiscal_year,request),
 FOREIGN KEY(company_id,fiscal_year,packet) REFERENCES public.rebuild_fee_events(company_id,fiscal_year,request),
 CHECK((step='prepare')=(request=packet))
);
CREATE UNIQUE INDEX rebuild_fee_final ON public.rebuild_fee_events(company_id,fiscal_year,packet) WHERE step<>'prepare';
CREATE UNIQUE INDEX rebuild_fee_release ON public.rebuild_fee_events(company_id,fiscal_year,(detail->>'release'))
 WHERE step='approve' AND detail ? 'release';
ALTER TABLE public.rebuild_fee_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rebuild_fee_events FROM PUBLIC,anon,authenticated,authenticator,service_role;
CREATE TRIGGER rebuild_fee_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public.rebuild_fee_events
 FOR EACH STATEMENT EXECUTE FUNCTION public.rebuild_next_guard();

-- Cada concepto admite varias comisiones completas del mismo banco. Sólo
-- se reciben identidades. Los importes proceden del XML y de la póliza.
CREATE FUNCTION public.rebuild_fee_match(cmd jsonb, invoices jsonb, fees jsonb, links jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE invoice jsonb; items jsonb; previous jsonb; bank_key text; chosen jsonb; applied jsonb;
BEGIN
 IF cmd ? 'release' THEN
   IF cmd ?| ARRAY['invoice','items'] THEN RAISE invalid_parameter_value; END IF;
   SELECT l->'detail' INTO previous FROM jsonb_array_elements(links) l WHERE l->'packet'=cmd->'release';
   IF previous IS NULL THEN RAISE invalid_parameter_value; END IF;
   RETURN previous||jsonb_build_object('release',cmd->'release');
 END IF;
 SELECT d INTO invoice FROM jsonb_array_elements(invoices) d WHERE d->'id'=cmd->'invoice';
 chosen:=cmd->'items';
 IF invoice IS NULL OR jsonb_typeof(chosen) IS DISTINCT FROM 'array' OR jsonb_array_length(chosen) NOT BETWEEN 1 AND 100
   OR EXISTS(SELECT FROM jsonb_array_elements(chosen) i WHERE jsonb_typeof(i)<>'object' OR i-ARRAY['packet','n']<>'{}'
     OR jsonb_typeof(i->'n') IS DISTINCT FROM 'number' OR (i->>'n') !~ '^[1-9][0-9]{0,5}$')
   OR EXISTS(SELECT FROM jsonb_array_elements(chosen) i GROUP BY i->'packet' HAVING count(*)<>1)
   THEN RAISE invalid_parameter_value; END IF;
 SELECT jsonb_agg(jsonb_build_object('n',i->'n','fee',f) ORDER BY i->>'packet'),min(f->>'bankId')
 INTO items,bank_key FROM jsonb_array_elements(chosen) i
 JOIN jsonb_array_elements(fees) f ON f->'packet'=i->'packet' AND f->'valid'='true'
 JOIN jsonb_array_elements(invoice->'items') c ON c->'n'=i->'n'
 WHERE left(f->>'day',7)=left(invoice->>'day',7) AND f->>'bankId' IS NOT NULL
   AND (f->>'amountMxn')::numeric>0 AND (f->>'vatMxn')::numeric>=0
   AND abs((f->>'vatMxn')::numeric*(c->>'base')::numeric-
     (f->>'amountMxn')::numeric*(c->>'vat')::numeric) <= 0.005*(c->>'base')::numeric
 HAVING count(DISTINCT f->>'bankId')=1;
 IF items IS NULL OR jsonb_array_length(items)<>jsonb_array_length(chosen) OR EXISTS(
   SELECT FROM jsonb_array_elements(links) l CROSS JOIN LATERAL jsonb_array_elements(l#>'{detail,items}') a
   WHERE EXISTS(SELECT FROM jsonb_array_elements(items) i WHERE i#>'{fee,packet}'=a#>'{fee,packet}'
       OR i#>'{fee,document}'=a#>'{fee,document}' OR i#>'{fee,line}'=a#>'{fee,line}')
     OR (a#>>'{fee,bankId}'=bank_key AND l#>'{detail,invoice,issuer}'<>invoice->'issuer')
     OR (upper(l#>>'{detail,invoice,uuid}')=upper(invoice->>'uuid')
       AND (a#>>'{fee,bankId}'<>bank_key OR l#>'{detail,invoice}'<>invoice OR l->'valid'<>'true')))
   THEN RAISE EXCEPTION 'Revisa el banco, emisor, mes, vigencia, impuesto y usos anteriores de la comisión.' USING ERRCODE='22023'; END IF;
 SELECT items||coalesce(jsonb_agg(i),'[]') INTO applied
   FROM jsonb_array_elements(links) l CROSS JOIN LATERAL jsonb_array_elements(l#>'{detail,items}') i
   WHERE l#>'{detail,invoice,id}'=invoice->'id';
 IF EXISTS(
   SELECT FROM jsonb_array_elements(invoice->'items') c
   JOIN LATERAL (SELECT sum((i#>>'{fee,amountMxn}')::numeric) net,sum((i#>>'{fee,vatMxn}')::numeric) tax
     FROM jsonb_array_elements(applied) i WHERE i->'n'=c->'n') totals ON true
   WHERE net>(c->>'base')::numeric OR tax>(c->>'vat')::numeric
      OR (net=(c->>'base')::numeric AND tax<>(c->>'vat')::numeric)
      OR (c->>'vat')::numeric-tax>(c->>'base')::numeric-net)
   THEN RAISE EXCEPTION 'La base y el IVA deben caber en el saldo de cada concepto.' USING ERRCODE='22023'; END IF;
 RETURN jsonb_build_object('invoice',invoice,'items',items);
END $$;
REVOKE ALL ON FUNCTION public.rebuild_fee_match(jsonb,jsonb,jsonb,jsonb)
 FROM PUBLIC,anon,authenticated,authenticator,service_role;

-- Los vínculos activos se reconstruyen de acuses inmutables. Una devolución
-- no consume nada y una desvinculación autorizada preserva el primer cotejo.
CREATE FUNCTION public.rebuild_fee_links(co text,yr int,bk uuid,invoices jsonb,fees jsonb) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('packet',e.packet,'detail',e.detail,'valid',
    EXISTS(SELECT FROM jsonb_array_elements(invoices) d WHERE d=e.detail->'invoice')
    AND NOT EXISTS(SELECT FROM jsonb_array_elements(e.detail->'items') i
       WHERE NOT EXISTS(SELECT FROM jsonb_array_elements(fees) f WHERE f=i->'fee' AND f->'valid'='true')))
    ORDER BY e.revision),'[]')
 FROM public.rebuild_fee_events e
 WHERE e.company_id=co AND e.fiscal_year=yr AND e.book=bk AND e.step='approve' AND NOT e.detail ? 'release'
   AND NOT EXISTS(SELECT FROM public.rebuild_fee_events v WHERE v.company_id=co AND v.fiscal_year=yr AND v.book=bk
     AND v.step='approve' AND v.detail->>'release'=e.packet::text)
$$;
REVOKE ALL ON FUNCTION public.rebuild_fee_links(text,int,uuid,jsonb,jsonb)
 FROM PUBLIC,anon,authenticated,authenticator,service_role;

-- Si todos los conceptos del XML ya tienen partidas aprobadas, no pedir
-- una segunda póliza. La validación fiscal de las comisiones sigue pendiente.
CREATE OR REPLACE FUNCTION public.rebuild_unposted(r public.rebuild_runs) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH current_book AS (
   SELECT active_book AS bk FROM public.rebuild_years WHERE run_id=r.id AND enabled AND generation>0
 ), active AS MATERIALIZED (
   SELECT e.book,e.detail FROM public.rebuild_fee_events e JOIN current_book b ON b.bk=e.book
   WHERE e.company_id=r.company_id AND e.fiscal_year=r.fiscal_year AND e.step='approve' AND NOT e.detail ? 'release'
     AND NOT EXISTS(SELECT FROM public.rebuild_fee_events v WHERE v.company_id=e.company_id AND v.fiscal_year=e.fiscal_year
       AND v.book=e.book AND v.step='approve' AND v.detail->>'release'=e.packet::text)
 ), sources AS MATERIALIZED (
   SELECT f FROM (SELECT DISTINCT book FROM active) a
     CROSS JOIN LATERAL public.rebuild_fee_sources(r.company_id,r.fiscal_year,a.book) f WHERE f->'valid'='true'
 ), covered AS (
   SELECT a.detail->'invoice' AS doc FROM active a, jsonb_array_elements(a.detail->'items') i
   JOIN sources s ON s.f=i->'fee'
   GROUP BY a.detail->'invoice'
   HAVING sum((i#>>'{fee,amountMxn}')::numeric)=((a.detail->'invoice')->>'base')::numeric
      AND sum((i#>>'{fee,vatMxn}')::numeric)=((a.detail->'invoice')->>'vat')::numeric
 )
 SELECT EXISTS(SELECT FROM public.cfdi_documents d WHERE d.company_id=r.company_id
   AND extract(year FROM public.rebuild_doc_day(d))=r.fiscal_year AND d.tipo_comprobante<>'T'
   AND (d.total>0 OR d.tipo_comprobante='P')
   AND NOT EXISTS(SELECT FROM public.rebuild_post_events e WHERE e.run_id=r.id AND e.step='approve'
     AND e.detail#>>'{source,id}'=d.id AND e.detail#>>'{source,uuid}'=d.uuid)
   AND NOT EXISTS(SELECT FROM public.polizas j WHERE j.company_id=d.company_id AND j.ejercicio=r.fiscal_year
      AND j.review_status='APROBADA' AND (j.id=d.poliza_id OR upper(j.cfdi_uuid)=upper(d.uuid)
      OR EXISTS(SELECT FROM public.poliza_movements m WHERE m.poliza_id=j.id AND upper(m.cfdi_uuid)=upper(d.uuid))))
   AND NOT EXISTS(SELECT FROM covered WHERE doc->>'id'=d.id AND doc=public.rebuild_fee_invoice(d)))
$$;
REVOKE ALL ON FUNCTION public.rebuild_unposted(public.rebuild_runs) FROM PUBLIC,anon,authenticated,authenticator,service_role;

CREATE FUNCTION public.exercise_fees(p_company text,p_year int,p_action text,p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
DECLARE
 who uuid:=auth.uid(); mode text; bk uuid; is_next boolean; owner_id uuid; enabled boolean; x jsonb;
 fees jsonb; invoices jsonb; excluded int; links jsonb; seal text; header jsonb; busy boolean; stale boolean; watch_pending jsonb;
 last_row public.rebuild_fee_events; prior public.rebuild_fee_events; waiting boolean; rev int;
 audit jsonb; plan jsonb; packet_id uuid; req uuid; note text; result jsonb;
BEGIN
 IF auth.role() IS DISTINCT FROM 'authenticated' OR who IS NULL OR
    public.erp27_access(p_company)->'bank' IS DISTINCT FROM 'true'::jsonb THEN RAISE insufficient_privilege; END IF;
 SELECT permission INTO mode FROM public.rebuild_access
   WHERE company_id=p_company AND fiscal_year=p_year AND actor=who FOR SHARE;
 IF mode IS NULL OR public.fiscal_dossier_staff(p_company,CASE WHEN mode='review' THEN 'CONTADOR' ELSE 'AUXILIAR' END)
   IS NOT TRUE THEN RAISE insufficient_privilege; END IF;
 IF p_action IS NULL OR p_action NOT IN ('list','prepare','approve','reject')
    OR jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR octet_length(p_data::text)>20000
    OR (p_action='list' AND p_data-'book'<>'{}') THEN RAISE invalid_parameter_value; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('rebuild:'||p_company||':'||p_year,0));
 SELECT true,(o.ledger->>'book')::uuid,y.enabled,y.owner_id INTO is_next,bk,enabled,owner_id
 FROM public.rebuild_next_origin(p_company,p_year) o JOIN public.rebuild_years y ON y.run_id=o.batch
 JOIN public.rebuild_runs r ON r.id=y.run_id AND r.company_id=p_company WHERE y.generation>0 FOR SHARE OF y;
 IF NOT FOUND THEN
   SELECT false,y.active_book,y.enabled,y.owner_id INTO is_next,bk,enabled,owner_id
   FROM public.rebuild_runs r JOIN public.rebuild_years y ON y.run_id=r.id
   WHERE r.company_id=p_company AND r.fiscal_year=p_year AND y.generation>0 FOR UPDATE OF y;
 END IF;
 IF enabled IS DISTINCT FROM true OR bk IS NULL OR p_data->>'book' IS DISTINCT FROM bk::text
    THEN RAISE insufficient_privilege; END IF;
 IF p_action<>'list' THEN
   IF (p_action='prepare' AND (mode<>'prepare' OR who=owner_id)) OR (p_action<>'prepare' AND mode<>'review')
     THEN RAISE insufficient_privilege; END IF;
   req:=(p_data->>'request')::uuid; note:=btrim(p_data->>'reason');
   IF req IS NULL OR jsonb_typeof(p_data->'reason') IS DISTINCT FROM 'string' OR length(note) NOT BETWEEN 12 AND 400
     OR p_data->'verified' IS DISTINCT FROM to_jsonb(p_action<>'reject')
     OR (p_action='prepare' AND p_data-ARRAY['book','revision','digest','reason','request','verified','invoice','items','release']<>'{}')
     OR (p_action<>'prepare' AND p_data-ARRAY['book','revision','digest','reason','request','verified','packet']<>'{}')
     THEN RAISE invalid_parameter_value; END IF;
   SELECT * INTO prior FROM public.rebuild_fee_events WHERE company_id=p_company AND fiscal_year=p_year AND request=req;
   IF FOUND THEN
     IF prior.actor<>who OR prior.step<>p_action OR prior.payload<>p_data THEN RAISE invalid_parameter_value; END IF;
     RETURN prior.receipt;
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
   END IF;
 END IF;
 x:=CASE WHEN is_next THEN public.exercise_next(p_company,p_year,'list') ELSE public.exercise_posting(p_company,p_year,'list') END;
 IF x->>'book' IS DISTINCT FROM bk::text OR x->>'permission' IS DISTINCT FROM mode
    OR x->'simulation' IS DISTINCT FROM 'true'::jsonb THEN RAISE insufficient_privilege; END IF;
 busy:=x->'alerts'<>'[]' OR x->'pending'<>'null' OR x->'closed'<>'false' OR coalesce(x->'valued'='true',false)
    OR EXISTS(SELECT FROM public.period_locks WHERE company_id=p_company AND ejercicio=p_year AND is_locked);
 SELECT * INTO last_row FROM public.rebuild_fee_events WHERE company_id=p_company AND fiscal_year=p_year
   ORDER BY revision DESC LIMIT 1;
 rev:=coalesce(last_row.revision,0); waiting:=coalesce(last_row.step='prepare',false);
 SELECT coalesce(jsonb_agg(f ORDER BY f->>'day',f->>'packet'),'[]') INTO fees FROM public.rebuild_fee_sources(p_company,p_year,bk) f;
 WITH candidates AS MATERIALIZED (
   SELECT public.rebuild_fee_invoice(d) doc FROM public.cfdi_documents d
   WHERE d.company_id=p_company AND d.direction='RECIBIDO' AND d.tipo_comprobante='I'
     AND extract(year FROM public.rebuild_doc_day(d))=p_year AND public.rebuild_fee_candidate(d)
 )
 SELECT coalesce(jsonb_agg(doc ORDER BY doc->>'day',doc->>'id') FILTER(WHERE doc IS NOT NULL),'[]'),
   count(*) FILTER(WHERE doc IS NULL) INTO invoices,excluded FROM candidates;
 links:=public.rebuild_fee_links(p_company,p_year,bk,invoices,fees);
 seal:=encode(sha256(convert_to(jsonb_build_array(x->'generation',x->'revision',x->'digest',invoices,fees,links,busy)::text,'UTF8')),'hex');
 stale:=waiting AND (last_row.book<>bk OR last_row.payload->>'digest'<>seal OR
    last_row.recorded<=clock_timestamp()-interval '24 hours' OR
    NOT public.rebuild_valid_actor(p_company,p_year,last_row.actor,'prepare'));
 header:=jsonb_build_object('company',p_company,'year',p_year,'book',bk,'simulation',true);
 IF p_action='list' THEN
   -- La fecha de vigilancia se muestra aparte. No convertir un cotejo de
   -- evidencia en autorización fiscal ni romper el historial al vencer el día.
   SELECT coalesce(jsonb_agg(d->'id' ORDER BY d->>'id'),'[]') INTO watch_pending
   FROM jsonb_array_elements(invoices) d WHERE public.sat_in_scope(p_company) AND NOT EXISTS(
     SELECT FROM public.sat_watch w WHERE w.company_id=p_company AND w.doc=d->>'id' AND w.uuid=upper(d->>'uuid')
       AND w.verified='VIGENTE' AND w.last_error IS NULL AND w.priority=0
       AND w.checked_at BETWEEN now()-interval '24 hours' AND now());
   SELECT coalesce(jsonb_agg(jsonb_build_object('step',e.step,'actor',e.actor,'packet',e.packet,'request',e.request,
       'revision',e.revision,'at',e.recorded,'reason',e.reason,'release',e.detail ? 'release',
       'uuid',e.detail#>'{invoice,uuid}','count',jsonb_array_length(e.detail->'items')) ORDER BY e.revision DESC),'[]')
     INTO audit FROM public.rebuild_fee_events e WHERE e.company_id=p_company AND e.fiscal_year=p_year;
   RETURN header||jsonb_build_object('permission',mode,'revision',rev,'digest',seal,'fees',fees,'invoices',invoices,
     'excluded',excluded,'watchPending',watch_pending,'links',links,'history',audit,'blocked',busy,'owner',who=owner_id,
     'pending',CASE WHEN waiting THEN jsonb_build_object('packet',last_row.packet,'detail',last_row.detail,
       'mine',who=last_row.actor,'stale',stale,'reason',last_row.reason) END);
 END IF;
 IF p_data->'revision' IS DISTINCT FROM to_jsonb(rev) OR p_data->>'digest' IS DISTINCT FROM seal
    OR (busy AND p_action<>'reject') THEN RAISE serialization_failure; END IF;
 IF p_action='prepare' THEN
   IF waiting THEN RAISE serialization_failure; END IF;
   packet_id:=req; plan:=public.rebuild_fee_match(p_data,invoices,fees,links);
 ELSE
   IF NOT waiting OR p_data->>'packet' IS DISTINCT FROM last_row.packet::text THEN RAISE serialization_failure; END IF;
   IF last_row.actor=who THEN RAISE insufficient_privilege; END IF;
   packet_id:=last_row.packet; plan:=last_row.detail;
   IF p_action='approve' THEN
     IF stale OR (NOT (who=owner_id AND public.fiscal_firm_owner(p_company) IS NOT DISTINCT FROM who::text)
       AND NOT public.rebuild_valid_actor(p_company,p_year,who,'review')) THEN RAISE serialization_failure; END IF;
     IF public.rebuild_fee_match(last_row.payload,invoices,fees,links) IS DISTINCT FROM plan THEN RAISE serialization_failure; END IF;
   END IF;
 END IF;
 result:=header||jsonb_build_object('revision',rev+1,'request',req,'packet',packet_id,'step',p_action);
 INSERT INTO public.rebuild_fee_events(company_id,fiscal_year,book,revision,request,packet,actor,step,reason,payload,detail,receipt)
 VALUES(p_company,p_year,bk,rev+1,req,packet_id,who,p_action,note,p_data,plan,result);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.exercise_fees(text,int,text,jsonb) FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION public.exercise_fees(text,int,text,jsonb) TO authenticated;
-- El bloqueo anual y el cotejo deben reconocer el mismo año. Anclar el
-- cambio a la versión 45 y limitarlo al único predicado de fecha del cierre.
DO $patch$
DECLARE fn regprocedure:='public.exercise_next(text,integer,text,jsonb)'::regprocedure;
 ddl text; old_day text:=$body$CASE WHEN d.is_foreign_no_cfdi THEN d.fecha AT TIME ZONE 'UTC'
        ELSE d.fecha AT TIME ZONE 'America/Mexico_City' END$body$;
BEGIN
 PERFORM set_config('search_path','public',true);
 ddl:=replace(pg_get_functiondef(fn),chr(13),'');
 IF md5(ddl)<>'1bd6c9585662625473cb416ea7242868' OR cardinality(string_to_array(ddl,old_day))<>2
    OR NOT has_function_privilege('authenticated',fn,'EXECUTE') OR has_function_privilege('anon',fn,'EXECUTE')
    OR has_function_privilege('service_role',fn,'EXECUTE') THEN
   RAISE EXCEPTION 'Revisa el contrato del cierre de apertura y sus permisos.'; END IF;
 ddl:=replace(ddl,old_day,'public.rebuild_doc_day(d)');
 EXECUTE ddl;
 IF replace(pg_get_functiondef(fn),chr(13),'') IS DISTINCT FROM ddl
   THEN RAISE EXCEPTION 'La fecha del cierre no coincide con la definición revisada.'; END IF;
END $patch$;
NOTIFY pgrst,'reload schema';
