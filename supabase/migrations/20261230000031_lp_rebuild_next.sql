-- Operación del ejercicio que nace de una apertura, exclusivamente en el laboratorio.
-- Tanto la apertura como cada paso del diario se conservan sin actualización.
CREATE TABLE public.rebuild_next_events (
  company_id text NOT NULL, fiscal_year int NOT NULL, book uuid NOT NULL, revision int NOT NULL CHECK(revision>0),
  request uuid NOT NULL, packet uuid NOT NULL, actor uuid NOT NULL,
  kind text NOT NULL CHECK(kind IN ('entry','close')),
  step text NOT NULL CHECK(step IN ('prepare','review','approve','reject')),
  reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 12 AND 400),
  recorded timestamptz NOT NULL DEFAULT clock_timestamp(),
  evidence uuid NOT NULL REFERENCES public.fiscal_evidence(id),
  support text NOT NULL, digest text NOT NULL,
  payload jsonb NOT NULL, detail jsonb NOT NULL, movements jsonb NOT NULL, receipt jsonb NOT NULL,
  PRIMARY KEY(company_id,fiscal_year,revision), UNIQUE(company_id,fiscal_year,request),
  UNIQUE(company_id,fiscal_year,packet,step),
  FOREIGN KEY(company_id,fiscal_year,packet) REFERENCES public.rebuild_next_events(company_id,fiscal_year,request),
  CHECK((step='prepare')=(request=packet)),
  CHECK(jsonb_typeof(movements)='array' AND (step='approve' OR movements='[]'::jsonb))
);
CREATE UNIQUE INDEX rebuild_next_final ON public.rebuild_next_events(company_id,fiscal_year,packet)
  WHERE step IN ('approve','reject');

-- La primera apertura está en rebuild_carry, que admite una sola por reconstrucción.
-- Las siguientes conservan el enlace al cierre inmediato y al ejercicio de origen.
CREATE TABLE public.rebuild_next_openings (
  company_id text NOT NULL, fiscal_year int NOT NULL, previous_year int NOT NULL,
  run_id uuid NOT NULL REFERENCES public.rebuild_carry(run_id), decision uuid NOT NULL,
  ledger jsonb NOT NULL,
  PRIMARY KEY(company_id,fiscal_year), CHECK(fiscal_year=previous_year+1),
  FOREIGN KEY(company_id,previous_year,decision) REFERENCES public.rebuild_next_events(company_id,fiscal_year,request)
);
ALTER TABLE public.rebuild_next_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rebuild_next_openings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rebuild_next_events,public.rebuild_next_openings
  FROM PUBLIC,anon,authenticated,authenticator,service_role;
CREATE FUNCTION public.rebuild_next_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF TG_OP='INSERT' AND TG_TABLE_NAME='rebuild_runs' THEN
    IF NOT EXISTS(SELECT FROM public.rebuild_next_openings WHERE company_id=NEW.company_id AND fiscal_year=NEW.fiscal_year)
      THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'La apertura y el diario del ejercicio se conservan en el laboratorio.' USING ERRCODE='55000';
END $$;
CREATE TRIGGER rebuild_next_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public.rebuild_next_events
  FOR EACH STATEMENT EXECUTE FUNCTION public.rebuild_next_guard();
CREATE TRIGGER rebuild_openings_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public.rebuild_next_openings
  FOR EACH STATEMENT EXECUTE FUNCTION public.rebuild_next_guard();
CREATE TRIGGER rebuild_next_guard BEFORE INSERT ON public.rebuild_runs FOR EACH ROW EXECUTE FUNCTION public.rebuild_next_guard();

ALTER FUNCTION public.rebuild_protected(text,int) RENAME TO rebuild_protected_before_next;
CREATE FUNCTION public.rebuild_protected(co text,yr integer) RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT public.rebuild_protected_before_next(co,yr) OR EXISTS(
    SELECT FROM public.rebuild_next_openings WHERE company_id=co AND (yr IS NULL OR fiscal_year=yr))
$$;

CREATE FUNCTION public.rebuild_next_origin(co text,yr int)
RETURNS TABLE(batch uuid,ledger jsonb) LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT run_id,ledger FROM public.rebuild_carry WHERE company_id=co AND fiscal_year=yr
  UNION ALL
  SELECT run_id,ledger FROM public.rebuild_next_openings WHERE company_id=co AND fiscal_year=yr
$$;

-- No se heredan permisos de consulta, preparación ni firma del ejercicio anterior.
ALTER FUNCTION public.exercise_ledger(text,int,int,uuid) RENAME TO rebuild_ledger_before_next;
CREATE FUNCTION public.exercise_ledger(p_company text,p_year integer,p_generation int DEFAULT NULL,p_book uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE base jsonb; mode text; live jsonb;
BEGIN
  IF auth.role() IS DISTINCT FROM 'authenticated' OR auth.uid() IS NULL THEN RAISE insufficient_privilege; END IF;
  SELECT ledger INTO base FROM public.rebuild_next_origin(p_company,p_year);
  IF NOT FOUND THEN RETURN public.rebuild_ledger_before_next(p_company,p_year,p_generation,p_book); END IF;
  SELECT permission INTO mode FROM public.rebuild_access
    WHERE company_id=p_company AND fiscal_year=p_year AND actor=auth.uid();
  IF mode IS NULL OR public.fiscal_dossier_staff(p_company,CASE WHEN mode='review' THEN 'CONTADOR' ELSE 'AUXILIAR' END) IS NOT TRUE
    OR (p_book IS NOT NULL AND p_book<>(base->>'book')::uuid) THEN RAISE insufficient_privilege; END IF;
  IF base->>'company' IS DISTINCT FROM p_company OR base->>'year' IS DISTINCT FROM p_year::text
    OR base->'movements' IS DISTINCT FROM '[]'::jsonb OR base->'simulation' IS DISTINCT FROM 'true'::jsonb
    OR (p_generation IS NOT NULL AND p_generation<>(base->>'generation')::int) THEN RAISE serialization_failure; END IF;
  SELECT jsonb_build_object('revision',coalesce(max(e.revision),0),
    'movements',coalesce(jsonb_agg(m.val ORDER BY e.revision,m.pos) FILTER(WHERE m.val IS NOT NULL),'[]'))
    INTO live FROM public.rebuild_next_events e LEFT JOIN LATERAL
      jsonb_array_elements(e.movements) WITH ORDINALITY m(val,pos) ON true
    WHERE e.company_id=p_company AND e.fiscal_year=p_year AND e.book=(base->>'book')::uuid;
  RETURN base||live;
END $$;

-- Detección por la jerarquía del catálogo trasladado. El código nunca sustituye
-- la identidad de la cuenta. Los auxiliares bancarios se muestran sin edición.
CREATE FUNCTION public.rebuild_next_catalog(data jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  WITH RECURSIVE accounts AS MATERIALIZED (SELECT * FROM public.rebuild_balances(data)),
  tree AS MATERIALIZED (SELECT x->>'code' code,x->>'parent_code' parent,x->>'sat_group_code' sat
    FROM jsonb_array_elements(data->'accounts') x),
  banks AS (
    SELECT code FROM tree WHERE btrim(code) ~ '^102([.-]|$)' OR btrim(sat) ~ '^102([.-]|$)' OR btrim(parent) ~ '^102([.-]|$)'
    UNION SELECT t.code FROM tree t JOIN banks b ON b.code=t.parent
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',a.acc->'id','code',a.acc->'code','name',a.acc->'name',
    'currency',a.acc->'currency','opening',a.acc->'initial_balance','balance',
      (a.net*CASE a.acc->>'nature' WHEN 'DEUDORA' THEN 1 ELSE -1 END)::text,
    'selectable',b.code IS NULL AND a.acc->>'currency' IN ('MXN','USD') AND a.acc->>'type'<>'ORDEN')
    ORDER BY a.acc->>'code'),'[]') FROM accounts a LEFT JOIN banks b ON b.code=a.acc->>'code'
$$;

CREATE FUNCTION public.rebuild_next_entry(yr int,catalog jsonb,cmd jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  dt date; per int; x jsonb; curr text; nominal numeric; fx numeric; mxn numeric; dr numeric:=0; cr numeric:=0;
  items jsonb:='[]'; lines jsonb:=cmd->'lines';
BEGIN
  IF jsonb_typeof(cmd->'date') IS DISTINCT FROM 'string' OR jsonb_typeof(cmd->'period') IS DISTINCT FROM 'number'
    OR cmd->>'date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR cmd->>'period' !~ '^([1-9]|1[0-3])$'
    OR jsonb_typeof(lines) IS DISTINCT FROM 'array' OR jsonb_array_length(lines) NOT BETWEEN 2 AND 100
    THEN RAISE invalid_parameter_value; END IF;
  dt:=(cmd->>'date')::date; per:=(cmd->>'period')::int;
  IF extract(year FROM dt)<>yr OR extract(month FROM dt)<>least(per,12) OR (per=13 AND extract(day FROM dt)<>31)
    OR (SELECT count(DISTINCT m->>'account') FROM jsonb_array_elements(lines) m)<>jsonb_array_length(lines)
    THEN RAISE invalid_parameter_value; END IF;
  FOR x IN SELECT value FROM jsonb_array_elements(lines) LOOP
    SELECT a->>'currency' INTO curr FROM jsonb_array_elements(catalog) a WHERE a->'id'=x->'account' AND a->>'selectable'='true';
    IF curr IS NULL OR jsonb_typeof(x)<>'object' OR x-ARRAY['account','side','nominal','rate']<>'{}'
      OR coalesce(x->>'side','') NOT IN ('debit','credit') OR jsonb_typeof(x->'nominal') IS DISTINCT FROM 'string'
      OR jsonb_typeof(x->'rate') IS DISTINCT FROM 'string' OR x->>'nominal' !~ '^(0|[1-9][0-9]{0,12})([.][0-9]{1,2})?$'
      OR x->>'rate' !~ '^(0|[1-9][0-9]{0,5})([.][0-9]{1,8})?$' THEN RAISE invalid_parameter_value; END IF;
    nominal:=(x->>'nominal')::numeric; fx:=(x->>'rate')::numeric;
    IF nominal<=0 OR fx<=0 OR (curr='MXN' AND fx<>1) OR (curr='USD' AND fx=1) OR round(nominal*fx,2)>=10000000000000
      THEN RAISE invalid_parameter_value; END IF;
    mxn:=public.rebuild_value(curr,nominal,fx);
    IF mxn<=0 THEN RAISE invalid_parameter_value; END IF;
    IF x->>'side'='debit' THEN dr:=dr+mxn; ELSE cr:=cr+mxn; END IF;
    items:=items||jsonb_build_array(jsonb_build_object('account',x->'account','currency',curr,'nominal',nominal::text,
      'rate',fx::text,'debit',CASE WHEN x->>'side'='debit' THEN mxn::text ELSE '0' END,
      'credit',CASE WHEN x->>'side'='credit' THEN mxn::text ELSE '0' END));
  END LOOP;
  IF dr<>cr OR dr>=10000000000000 THEN RAISE invalid_parameter_value; END IF;
  RETURN jsonb_build_object('date',dt,'period',per,'lines',items);
END $$;

CREATE FUNCTION public.exercise_next(p_company text,p_year integer,p_action text,p_data jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
DECLARE
  who uuid:=auth.uid(); mode text; batch uuid; active_book uuid; owner_id uuid; enabled boolean; owner_ok boolean;
  last_row public.rebuild_next_events; original public.rebuild_next_events; prior public.rebuild_next_events;
  pending boolean; closed boolean; op text; req uuid; pack uuid; proof uuid; hash text; reason_text text;
  head jsonb; base jsonb; live jsonb; catalog jsonb; docs jsonb; issues jsonb:='[]'; audit jsonb; detail jsonb;
  seal text; result jsonb; moves jsonb:='[]'; next_book uuid; opening jsonb; action_close boolean;
  close_blocked boolean:=false;
BEGIN
  SELECT permission INTO mode FROM public.rebuild_access
    WHERE company_id=p_company AND fiscal_year=p_year AND actor=who FOR SHARE;
  IF auth.role() IS DISTINCT FROM 'authenticated' OR who IS NULL OR mode IS NULL OR
     public.fiscal_dossier_staff(p_company,CASE WHEN mode='review' THEN 'CONTADOR' ELSE 'AUXILIAR' END) IS NOT TRUE
    THEN RAISE insufficient_privilege; END IF;
  IF p_action IS NULL OR p_action NOT IN ('access','list','prepare','review','approve','reject')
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
  IF p_action<>'list' THEN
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
        public.company_member_access,public.user_profiles,public.organizations,public.rebuild_access IN SHARE MODE NOWAIT;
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
  seal:=encode(sha256(convert_to((live-'revision')::text,'UTF8')),'hex');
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
    p_year>=9998 OR EXISTS(SELECT FROM public.rebuild_runs WHERE company_id=p_company AND fiscal_year=p_year+1)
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
      'detail',CASE WHEN e.step='prepare' THEN e.detail END) ORDER BY e.revision DESC),'[]')
      INTO audit FROM public.rebuild_next_events e WHERE e.company_id=p_company AND e.fiscal_year=p_year;
    RETURN head||jsonb_build_object('permission',mode,'owner',owner_ok,'enabled',enabled,'closed',closed,
      'digest',seal,'accounts',catalog,'documents',docs,'history',audit,'alerts',issues,'nextBook',next_book,
      'closeBlocked',close_blocked,
      'pending',CASE WHEN pending THEN jsonb_build_object('packet',original.request,'step',last_row.step,'kind',original.kind,
        'detail',original.detail,'document',original.evidence,'reason',original.reason,'mine',who=original.actor) END);
  END IF;
  IF closed OR p_data->'book' IS DISTINCT FROM head->'book' OR p_data->'revision' IS DISTINCT FROM head->'revision'
    OR p_data->'generation' IS DISTINCT FROM head->'generation' OR p_data->>'digest' IS DISTINCT FROM seal
    OR (p_action<>'reject' AND issues<>'[]') THEN RAISE serialization_failure; END IF;
  IF p_action='prepare' THEN
    IF pending OR p_data-ARRAY['generation','book','revision','digest','request','reason','kind','document','date','period','lines']<>'{}'
      THEN RAISE invalid_parameter_value; END IF;
    op:=p_data->>'kind'; proof:=(p_data->>'document')::uuid; pack:=req;
    SELECT d->>'digest' INTO hash FROM jsonb_array_elements(docs) d WHERE d->>'id'=proof::text
      AND (op='entry' OR (d->>'month')::int=p_year*100+12);
    IF NOT FOUND OR op IS NULL OR op NOT IN ('entry','close') OR
      (op='close' AND p_data ?| ARRAY['lines','period','date']) THEN RAISE invalid_parameter_value; END IF;
    IF op='entry' THEN detail:=public.rebuild_next_entry(p_year,catalog,p_data);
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
      ELSIF public.rebuild_next_entry(p_year,catalog,original.payload) IS DISTINCT FROM detail THEN RAISE serialization_failure;
      END IF;
      SELECT coalesce(jsonb_agg(jsonb_build_object('account_id',x.row->'account','poliza_id','next:'||pack,
        'source','next:'||pack||':'||x.i,'cargo',x.row->'debit','abono',x.row->'credit',
        'polizas',jsonb_build_object('company_id',p_company,'ejercicio',p_year,'periodo',detail->'period',
          'origin',CASE op WHEN 'close' THEN 'CIERRE_ANUAL' ELSE 'MANUAL' END))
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
REVOKE ALL ON FUNCTION public.rebuild_next_guard(),public.rebuild_protected_before_next(text,int),
  public.rebuild_protected(text,int),public.rebuild_next_origin(text,int),public.rebuild_ledger_before_next(text,int,int,uuid),
  public.exercise_ledger(text,int,int,uuid),public.rebuild_next_catalog(jsonb),public.rebuild_next_entry(int,jsonb,jsonb),
  public.exercise_next(text,int,text,jsonb) FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION public.exercise_ledger(text,int,int,uuid),public.exercise_next(text,int,text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
