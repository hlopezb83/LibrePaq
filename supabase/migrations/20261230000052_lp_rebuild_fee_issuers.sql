-- El banco de LibreCarga conserva su identidad aunque dos auxiliares compartan
-- el mismo código contable. La autorización se limita al libro y ejercicio.
CREATE TABLE public.rebuild_issuer_events (
 company_id text NOT NULL, fiscal_year int NOT NULL, book uuid NOT NULL, revision int NOT NULL CHECK(revision>0),
 request uuid NOT NULL, packet uuid NOT NULL, actor uuid NOT NULL, recorded timestamptz NOT NULL DEFAULT clock_timestamp(),
 step text NOT NULL CHECK(step IN ('prepare','approve','reject')),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 12 AND 400),
 payload jsonb NOT NULL, detail jsonb NOT NULL, receipt jsonb NOT NULL,
 PRIMARY KEY(company_id,fiscal_year,book,revision), UNIQUE(company_id,fiscal_year,request),
 UNIQUE(company_id,fiscal_year,book,request),
 FOREIGN KEY(company_id,fiscal_year,book,packet) REFERENCES public.rebuild_issuer_events(company_id,fiscal_year,book,request),
 CHECK((step='prepare')=(request=packet))
);
CREATE UNIQUE INDEX rebuild_issuer_final ON public.rebuild_issuer_events(company_id,fiscal_year,packet) WHERE step<>'prepare';
CREATE UNIQUE INDEX rebuild_issuer_revoke ON public.rebuild_issuer_events(company_id,fiscal_year,(detail->>'revoke'))
 WHERE step='approve' AND detail ? 'revoke';
ALTER TABLE public.rebuild_issuer_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rebuild_issuer_events FROM PUBLIC,anon,authenticated,authenticator,service_role;
CREATE TRIGGER rebuild_issuer_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public.rebuild_issuer_events
 FOR EACH STATEMENT EXECUTE FUNCTION public.rebuild_next_guard();

-- En la reconstrucción se usa la cuenta del borrador vinculada al origen.
-- En la apertura se comprueba también el arrastre al siguiente ejercicio.
CREATE FUNCTION public.rebuild_issuer_banks(co text,yr int,bk uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH annual AS (
   SELECT a.bank_id,a.bank_source AS info,a.id,m.account_id AS src,l.org_id,
     greatest(a.valid_from,l.cutoff,p.valid_from) AS lo,least(a.valid_to,p.valid_to) AS hi
   FROM public.rebuild_runs r JOIN public.rebuild_years y ON y.run_id=r.id
     AND y.active_book=bk AND y.enabled AND y.generation>0
   JOIN public.rebuild_books b ON b.run_id=r.id AND b.kind='draft'
   JOIN public.rebuild_accounts a ON a.book_id=b.id AND a.is_bank AND a.postable AND a.bank_id IS NOT NULL
   JOIN public.companies c ON c.id=r.company_id AND c.librecarga_enabled
   JOIN public.lc_links l ON l.company_id=c.id AND l.active AND l.revoked_at IS NULL
     AND NOT l.source_suspended AND NOT l.receive_suspended AND l.rfc=upper(btrim(c.rfc))
   JOIN public.erp27_bank_catalogs cat ON cat.company_id=c.id AND cat.org_id=l.org_id
   JOIN public.lc_mappings m ON m.company_id=c.id AND m.key='bank:'||a.bank_id
   JOIN public.accounts src ON src.id=m.account_id AND src.company_id=c.id AND src.type='ACTIVO'
     AND src.nature='DEUDORA' AND src.is_affectable AND src.code ~ '^102([.-]|$)' AND src.currency=a.currency
   LEFT JOIN public.bank_registry_entries p ON p.company_id=c.id AND p.account_id=m.account_id
     AND public.bank_registry_active(c.id)
   WHERE r.company_id=co AND r.fiscal_year=yr AND a.bank_source->>'bankId'=a.bank_id::text
     AND a.bank_source->>'currency'=a.currency AND a.bank_source->>'last4' ~ '^[0-9]{4}$'
     AND nullif(btrim(a.bank_source->>'bank'),'') IS NOT NULL
     AND (SELECT count(*) FROM jsonb_array_elements(cat.accounts) s WHERE s=a.bank_source)=1
     AND NOT EXISTS(SELECT FROM jsonb_array_elements(cat.accounts) s WHERE s<>a.bank_source
       AND (s->>'bankId'=a.bank_id::text OR (s->>'currency'=a.currency AND s->>'last4'=a.bank_source->>'last4'
         AND upper(s->>'bank')=upper(a.bank_source->>'bank'))))
     AND NOT EXISTS(SELECT FROM public.lc_mappings z WHERE z.company_id=co AND z.account_id=m.account_id
       AND z.key<>m.key AND z.key ~ '^(bank|cash|clearing):')
     AND (NOT public.bank_registry_active(co) OR (NOT p.suspended AND p.bank_id=a.bank_id
       AND p.currency=a.currency AND p.bank=a.bank_source->>'bank' AND p.last4=a.bank_source->>'last4'))
 ), all_banks AS (
   SELECT * FROM annual UNION ALL
   SELECT n.bank_id,n.bank_info,n.account,n.source,n.org,n.valid_from,n.valid_to
     FROM public.rebuild_next_bank_catalog(co,yr) n
     WHERE EXISTS(SELECT FROM public.rebuild_next_origin(co,yr) o WHERE o.ledger->>'book'=bk::text)
 ), eligible AS (
   SELECT info,bank_id,greatest(lo,make_date(yr,1,1)) AS a,least(hi,make_date(yr,12,31)) AS b,
     encode(sha256(convert_to(jsonb_build_array(co,yr,bk,id,src,org_id,info)::text,'UTF8')),'hex') AS binding,
     count(*) OVER (PARTITION BY bank_id) AS copies
   FROM all_banks
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('bankId',bank_id,'bank',info->'bank','last4',info->'last4',
    'currency',info->'currency','from',a,'to',b,'binding',binding) ORDER BY bank_id),'[]')
 FROM eligible WHERE a<=b AND copies=1
$$;

CREATE FUNCTION public.rebuild_issuer_supports(co text,yr int) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(jsonb_agg(d ORDER BY d->>'month' DESC,d->>'id'),'[]')
 FROM jsonb_array_elements(public.rebuild_documents(co,yr)) d
 WHERE d->>'kind'='support' AND (d->>'month')::int/100=yr
$$;

CREATE FUNCTION public.rebuild_issuer_allowed(co text,rfc_code text) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path='' AS $$
BEGIN
 IF rfc_code IS NULL OR rfc_code !~ '^[A-ZÑ&]{3}[0-9]{6}[A-Z0-9]{3}$' THEN RETURN false; END IF;
 PERFORM make_date(2000+substr(rfc_code,4,2)::int,substr(rfc_code,6,2)::int,substr(rfc_code,8,2)::int);
 RETURN EXISTS(SELECT FROM public.companies c WHERE c.id=co AND upper(btrim(c.rfc))<>rfc_code)
   AND NOT EXISTS(SELECT FROM public.sat_efos_69b f WHERE upper(btrim(f.rfc))=rfc_code
     AND concat_ws(' ',f.situacion,f.status) ~* '(presunt|definitiv)')
   AND NOT EXISTS(SELECT FROM public.third_parties t WHERE t.company_id=co AND upper(btrim(t.rfc))=rfc_code
     AND t.estatus_69b ~* '(presunt|definitiv)');
EXCEPTION WHEN datetime_field_overflow THEN RETURN false;
END $$;

-- Una autorización retirada no revive aunque se vuelva a acreditar el mismo RFC.
CREATE FUNCTION public.rebuild_issuer_active(co text,yr int,bk uuid,accounts jsonb,docs jsonb) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(jsonb_agg(e.detail||jsonb_build_object('packet',e.packet,'valid',
   accounts @> jsonb_build_array(e.detail->'account') AND docs @> jsonb_build_array(e.detail->'support')
   AND public.rebuild_issuer_allowed(co,e.detail->>'rfc')) ORDER BY e.revision),'[]')
 FROM public.rebuild_issuer_events e
 WHERE e.company_id=co AND e.fiscal_year=yr AND e.book=bk AND e.step='approve' AND NOT e.detail ? 'revoke'
   AND NOT EXISTS(SELECT FROM public.rebuild_issuer_events v WHERE v.company_id=co AND v.fiscal_year=yr AND v.book=bk
     AND v.step='approve' AND v.detail->>'revoke'=e.packet::text)
$$;
CREATE FUNCTION public.rebuild_issuer_rules(co text,yr int,bk uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
BEGIN
 IF NOT EXISTS(SELECT FROM public.rebuild_issuer_events WHERE company_id=co AND fiscal_year=yr AND book=bk
    AND step='approve') THEN RETURN '[]'; END IF;
 RETURN (SELECT coalesce(jsonb_agg((a-ARRAY['account','support','valid'])||
    jsonb_build_object('bankId',a#>'{account,bankId}') ORDER BY a->>'packet'),'[]')
   FROM jsonb_array_elements(public.rebuild_issuer_active(co,yr,bk,
      public.rebuild_issuer_banks(co,yr,bk),public.rebuild_issuer_supports(co,yr))) a WHERE a->'valid'='true');
END $$;

-- Las dos fechas deben caer en el mismo intervalo autorizado. La fecha actual
-- no invalida los comprobantes históricos. Se rechaza cualquier ambigüedad.
CREATE FUNCTION public.rebuild_issuer_packet(rules jsonb,plan jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT min(a->>'packet') FROM jsonb_array_elements(rules) a
 WHERE a->'rfc'=plan#>'{invoice,issuer}' AND plan#>>'{invoice,day}' BETWEEN a->>'from' AND a->>'to'
   AND jsonb_array_length(plan->'items')>0 AND NOT EXISTS(SELECT FROM jsonb_array_elements(plan->'items') i
     WHERE i#>'{fee,bankId}' IS DISTINCT FROM a->'bankId'
       OR (i#>>'{fee,day}' BETWEEN a->>'from' AND a->>'to') IS NOT TRUE)
 HAVING count(*)=1
$$;
CREATE FUNCTION public.rebuild_issuer_match(cmd jsonb,invoices jsonb,fees jsonb,links jsonb,rules jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE plan jsonb; packet text;
BEGIN
 plan:=public.rebuild_fee_match(cmd,invoices,fees,links);
 IF cmd ? 'release' THEN RETURN plan; END IF;
 packet:=public.rebuild_issuer_packet(rules,plan);
 IF packet IS NULL THEN
   RAISE EXCEPTION 'Verifica el RFC autorizado para esa cuenta y la vigencia en las fechas del cargo y del CFDI.'
     USING ERRCODE='22023';
 END IF;
 RETURN plan||jsonb_build_object('issuerPacket',packet);
END $$;
CREATE FUNCTION public.rebuild_issuer_plan(co text,cmd jsonb,accounts jsonb,docs jsonb,active_rules jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE chosen jsonb; doc jsonb; lo date; hi date;
BEGIN
 IF cmd ? 'revoke' THEN
   IF cmd ?| ARRAY['bankId','rfc','from','to','document'] THEN RAISE invalid_parameter_value; END IF;
   SELECT a-ARRAY['packet','valid'] INTO chosen FROM jsonb_array_elements(active_rules) a WHERE a->'packet'=cmd->'revoke';
   IF chosen IS NULL THEN RAISE invalid_parameter_value; END IF;
   RETURN chosen||jsonb_build_object('revoke',cmd->'revoke');
 END IF;
 SELECT a INTO chosen FROM jsonb_array_elements(accounts) a WHERE a->'bankId'=cmd->'bankId';
 SELECT d INTO doc FROM jsonb_array_elements(docs) d WHERE d->'id'=cmd->'document';
 IF chosen IS NULL OR doc IS NULL OR NOT public.rebuild_issuer_allowed(co,cmd->>'rfc')
   OR (cmd->>'from' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND cmd->>'to' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') IS NOT TRUE
   THEN RAISE invalid_parameter_value; END IF;
 lo:=(cmd->>'from')::date; hi:=(cmd->>'to')::date;
 IF hi<lo OR lo<(chosen->>'from')::date OR hi>(chosen->>'to')::date OR EXISTS(
   SELECT FROM jsonb_array_elements(active_rules) a WHERE a#>'{account,bankId}'=cmd->'bankId'
     AND (a->>'from')::date<=hi AND (a->>'to')::date>=lo)
   THEN RAISE EXCEPTION 'Revisa las fechas de la cuenta y retira las autorizaciones que se superponen.'
     USING ERRCODE='22023'; END IF;
 RETURN jsonb_build_object('account',chosen,'rfc',cmd->'rfc','from',lo,'to',hi,'support',doc);
EXCEPTION WHEN datetime_field_overflow THEN RAISE invalid_parameter_value;
END $$;

-- Misma exclusión mutua y alcance del cotejo. Los tres controles internos
-- siguen sin privilegios de API. Se exige la definición revisada en la 50.
DO $patch$
DECLARE fn regprocedure; ddl text; line record;
BEGIN
 PERFORM set_config('search_path','public',true);
 FOR line IN SELECT * FROM (VALUES
   ('public.rebuild_fee_match(jsonb,jsonb,jsonb,jsonb)','e4129303e85c979bee866d682a3ab14e'),
   ('public.rebuild_fee_links(text,int,uuid,jsonb,jsonb)','6a2dbd2308a04cb907881d434a2d0ac7'),
   ('public.rebuild_unposted(public.rebuild_runs)','5284aeb16173c63b6209a05aed741054'),
   ('public.exercise_fees(text,integer,text,jsonb)','b75fc96abdf848d491dcde4f0c7f0f69')
 ) q(signature,expected) LOOP
   fn:=line.signature::regprocedure;
   ddl:=replace(pg_get_functiondef(fn),chr(13),'');
   IF md5(ddl)<>line.expected OR has_function_privilege('anon',fn,'EXECUTE')
     OR has_function_privilege('service_role',fn,'EXECUTE')
     OR has_function_privilege('authenticated',fn,'EXECUTE')<>(line.signature LIKE 'public.exercise_fees(%')
     THEN RAISE EXCEPTION 'Revisa la definición y permisos de %',fn; END IF;
   -- Cambios de emisor en intervalos separados son legítimos. Se conserva
   -- la exclusión por UUID, por cargo y por identidad de la cuenta.
   IF line.signature LIKE 'public.rebuild_fee_match(%' THEN
     ddl:=replace(ddl,$a$l#>'{detail,invoice,issuer}'<>invoice->'issuer'$a$,
       $a$l#>'{detail,invoice,issuer}'<>invoice->'issuer' AND l#>'{detail,invoice,day}'=invoice->'day'$a$);
   ELSIF line.signature LIKE 'public.rebuild_fee_links(%' THEN
     ddl:=replace(ddl,$a$EXISTS(SELECT FROM jsonb_array_elements(invoices)$a$,
       $a$coalesce(e.detail->>'issuerPacket'=public.rebuild_issuer_packet(
      (SELECT public.rebuild_issuer_rules(co,yr,bk)),e.detail),false)
    AND EXISTS(SELECT FROM jsonb_array_elements(invoices)$a$);
   ELSIF line.signature LIKE 'public.rebuild_unposted(%' THEN
     ddl:=replace(ddl,$a$AND NOT e.detail ? 'release'$a$,$a$AND NOT e.detail ? 'release'
     AND e.detail->>'issuerPacket'=public.rebuild_issuer_packet(
       public.rebuild_issuer_rules(r.company_id,r.fiscal_year,e.book),e.detail)$a$);
   ELSE
     ddl:=replace(ddl,'LOCK TABLE public.companies,public.cfdi_documents',
       'LOCK TABLE public.companies,public.accounts,public.cfdi_documents');
     ddl:=replace(ddl,'links jsonb; seal text;','links jsonb; rules jsonb; seal text;');
     ddl:=replace(ddl,'links:=public.rebuild_fee_links(',
        'rules:=public.rebuild_issuer_rules(p_company,p_year,bk); links:=public.rebuild_fee_links(');
     ddl:=replace(ddl,'invoices,fees,links,busy','invoices,fees,links,rules,busy');
     ddl:=replace(ddl,$a$'watchPending',watch_pending$a$,$a$'issuers',rules,'watchPending',watch_pending$a$);
     ddl:=replace(ddl,'public.rebuild_fee_match(p_data,invoices,fees,links)',
       'public.rebuild_issuer_match(p_data,invoices,fees,links,rules)');
     ddl:=replace(ddl,'public.rebuild_fee_match(last_row.payload,invoices,fees,links)',
       'public.rebuild_issuer_match(last_row.payload,invoices,fees,links,rules)');
   END IF;
   IF md5(ddl)=line.expected THEN RAISE EXCEPTION 'No se pudo ajustar %',fn; END IF;
   EXECUTE ddl;
   IF replace(pg_get_functiondef(fn),chr(13),'') IS DISTINCT FROM ddl THEN RAISE EXCEPTION 'Comprueba %',fn; END IF;
 END LOOP;
END $patch$;

CREATE FUNCTION public.exercise_fee_issuers(p_company text,p_year int,p_action text,p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
DECLARE
 who uuid:=auth.uid(); mode text; bk uuid; state jsonb; header jsonb; accounts jsonb; docs jsonb; rules jsonb;
 last_row public.rebuild_issuer_events; prior public.rebuild_issuer_events; waiting boolean; rev int; seal text;
 audit jsonb; plan jsonb; packet_id uuid; req uuid; note text; result jsonb; stale boolean;
BEGIN
 IF auth.role() IS DISTINCT FROM 'authenticated' OR who IS NULL OR
    public.erp27_access(p_company)->'bank' IS DISTINCT FROM 'true'::jsonb THEN RAISE insufficient_privilege; END IF;
 IF p_action IS NULL OR p_action NOT IN ('list','prepare','approve','reject')
    OR jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR octet_length(p_data::text)>6000
    OR (p_action='list' AND p_data-'book'<>'{}') THEN RAISE invalid_parameter_value; END IF;
 -- La consulta de cotejo comprueba la identidad, ejercicio, libro activo,
 -- empresa, permisos actuales, despacho y el bloqueo del diario.
 bk:=(p_data->>'book')::uuid;
 state:=public.exercise_fees(p_company,p_year,'list',jsonb_build_object('book',bk));
 mode:=state->>'permission';
 IF p_action<>'list' THEN
   IF (p_action='prepare' AND (mode<>'prepare' OR state->'owner'<>'false'
        OR NOT public.rebuild_valid_actor(p_company,p_year,who,'prepare')))
      OR (p_action<>'prepare' AND (mode<>'review' OR public.erp27_access(p_company)->'review' IS DISTINCT FROM 'true'::jsonb))
     THEN RAISE insufficient_privilege; END IF;
   req:=(p_data->>'request')::uuid; note:=btrim(p_data->>'reason');
   IF req IS NULL OR jsonb_typeof(p_data->'reason') IS DISTINCT FROM 'string' OR length(note) NOT BETWEEN 12 AND 400
     OR p_data->'verified' IS DISTINCT FROM to_jsonb(p_action<>'reject')
     OR (p_action='prepare' AND p_data-ARRAY['book','revision','digest','reason','request','verified','bankId','rfc','from','to','document','revoke']<>'{}')
     OR (p_action<>'prepare' AND p_data-ARRAY['book','revision','digest','reason','request','verified','packet']<>'{}')
     THEN RAISE invalid_parameter_value; END IF;
   SELECT * INTO prior FROM public.rebuild_issuer_events WHERE company_id=p_company AND fiscal_year=p_year AND request=req;
   IF FOUND THEN
     IF prior.actor<>who OR prior.book<>bk OR prior.step<>p_action OR prior.payload<>p_data THEN RAISE invalid_parameter_value; END IF;
     RETURN prior.receipt;
   END IF;
   PERFORM pg_advisory_xact_lock(hashtextextended('fiscal-evidence:'||p_company,0));
   IF p_action='approve' THEN
     LOCK TABLE public.companies,public.accounts,public.sat_efos_69b,public.third_parties,public.period_locks,public.fiscal_evidence,
        public.erp27_bank_catalogs,public.erp27_pilot,public.bank_registry_entries,public.bank_registry_settings,
        public.lc_links,public.lc_mappings,public.workspace_members,public.fiscal_company_grants,public.fiscal_firms,
        public.company_member_access,public.user_profiles,public.organizations,public.rebuild_access IN SHARE MODE NOWAIT;
     state:=public.exercise_fees(p_company,p_year,'list',jsonb_build_object('book',bk));
     IF state->>'permission' IS DISTINCT FROM 'review' OR public.erp27_access(p_company)->'review' IS DISTINCT FROM 'true'::jsonb
       THEN RAISE insufficient_privilege; END IF;
   END IF;
 END IF;
 SELECT * INTO last_row FROM public.rebuild_issuer_events WHERE company_id=p_company AND fiscal_year=p_year AND book=bk
   ORDER BY revision DESC LIMIT 1;
 rev:=coalesce(last_row.revision,0); waiting:=coalesce(last_row.step='prepare',false);
 accounts:=public.rebuild_issuer_banks(p_company,p_year,bk);
 docs:=public.rebuild_issuer_supports(p_company,p_year);
 rules:=public.rebuild_issuer_active(p_company,p_year,bk,accounts,docs);
 seal:=encode(sha256(convert_to(jsonb_build_array(p_company,p_year,bk,state->'digest',accounts,docs,rules)::text,'UTF8')),'hex');
 stale:=waiting AND (last_row.payload->>'digest' IS DISTINCT FROM seal OR
    last_row.recorded<=clock_timestamp()-interval '24 hours' OR
    NOT public.rebuild_valid_actor(p_company,p_year,last_row.actor,'prepare') OR
    (NOT last_row.detail ? 'revoke' AND NOT public.rebuild_issuer_allowed(p_company,last_row.detail->>'rfc')));
 header:=jsonb_build_object('company',p_company,'year',p_year,'book',bk,'simulation',true);
 IF p_action='list' THEN
   SELECT coalesce(jsonb_agg(jsonb_build_object('step',e.step,'actor',e.actor,'packet',e.packet,'request',e.request,
       'revision',e.revision,'at',e.recorded,'reason',e.reason,'detail',e.detail) ORDER BY e.revision DESC),'[]')
     INTO audit FROM public.rebuild_issuer_events e WHERE e.company_id=p_company AND e.fiscal_year=p_year AND e.book=bk;
   RETURN header||jsonb_build_object('permission',mode,'revision',rev,'digest',seal,'accounts',accounts,'documents',docs,
     'active',rules,'history',audit,'blocked',state->'blocked','owner',state->'owner',
     'affected',(SELECT count(*) FROM jsonb_array_elements(state->'links') l WHERE NOT EXISTS(
       SELECT FROM jsonb_array_elements(state->'issuers') i WHERE i->'packet'=l#>'{detail,issuerPacket}')),
     'pending',CASE WHEN waiting THEN jsonb_build_object('packet',last_row.packet,'detail',last_row.detail,
       'mine',who=last_row.actor,'stale',stale,'reason',last_row.reason) END);
 END IF;
 IF p_data->'revision' IS DISTINCT FROM to_jsonb(rev) OR p_data->>'digest' IS DISTINCT FROM seal
    OR (state->'blocked'<>'false' AND p_action<>'reject') THEN RAISE serialization_failure; END IF;
 IF p_action='prepare' THEN
   IF waiting THEN RAISE serialization_failure; END IF;
   packet_id:=req; plan:=public.rebuild_issuer_plan(p_company,p_data,accounts,docs,rules);
 ELSE
   IF NOT waiting OR p_data->>'packet' IS DISTINCT FROM last_row.packet::text THEN RAISE serialization_failure; END IF;
   IF last_row.actor=who THEN RAISE insufficient_privilege; END IF;
   packet_id:=last_row.packet; plan:=last_row.detail;
   IF p_action='approve' THEN
     IF stale OR (NOT (state->'owner'='true' AND public.fiscal_firm_owner(p_company) IS NOT DISTINCT FROM who::text)
       AND NOT public.rebuild_valid_actor(p_company,p_year,who,'review')) THEN RAISE serialization_failure; END IF;
     IF public.rebuild_issuer_plan(p_company,last_row.payload,accounts,docs,rules) IS DISTINCT FROM plan
       THEN RAISE serialization_failure; END IF;
   END IF;
 END IF;
 result:=header||jsonb_build_object('revision',rev+1,'request',req,'packet',packet_id,'step',p_action);
 INSERT INTO public.rebuild_issuer_events(company_id,fiscal_year,book,revision,request,packet,actor,step,reason,payload,detail,receipt)
 VALUES(p_company,p_year,bk,rev+1,req,packet_id,who,p_action,note,p_data,plan,result);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.rebuild_issuer_banks(text,int,uuid),public.rebuild_issuer_supports(text,int),
 public.rebuild_issuer_allowed(text,text),public.rebuild_issuer_active(text,int,uuid,jsonb,jsonb),
 public.rebuild_issuer_rules(text,int,uuid),public.rebuild_issuer_packet(jsonb,jsonb),
 public.rebuild_issuer_match(jsonb,jsonb,jsonb,jsonb,jsonb),public.rebuild_issuer_plan(text,jsonb,jsonb,jsonb,jsonb),
 public.exercise_fee_issuers(text,int,text,jsonb) FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION public.exercise_fee_issuers(text,int,text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
