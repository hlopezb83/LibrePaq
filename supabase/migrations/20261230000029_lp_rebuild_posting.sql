-- Diario exclusivo del ensayo. No da de alta empresas ni permisos. El corte es
-- inmutable; cada aprobación agrega un asiento asociado al libro de destino.
ALTER TABLE public.rebuild_books DROP CONSTRAINT rebuild_books_kind_check;
ALTER TABLE public.rebuild_books ADD CHECK(kind IN ('snapshot','draft','recovery'));

CREATE TABLE public.rebuild_post_events (
  run_id uuid NOT NULL REFERENCES public.rebuild_runs(id),
  revision int NOT NULL CHECK(revision>0), generation int NOT NULL CHECK(generation>0),
  book uuid NOT NULL REFERENCES public.rebuild_books(id),
  actor uuid NOT NULL, request uuid NOT NULL, packet uuid NOT NULL,
  step text NOT NULL CHECK(step IN ('prepare','review','approve','reject')),
  kind text NOT NULL CHECK(kind IN ('entry','recover','close')),
  reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 12 AND 400),
  evidence uuid NOT NULL REFERENCES public.fiscal_evidence(id),
  digest text NOT NULL, payload jsonb NOT NULL, detail jsonb NOT NULL, receipt jsonb NOT NULL,
  recorded timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(run_id,revision), UNIQUE(run_id,request), UNIQUE(run_id,packet,step)
);
CREATE UNIQUE INDEX rebuild_final_step ON public.rebuild_post_events(run_id,packet) WHERE step IN ('approve','reject');
CREATE TABLE public.rebuild_posted (
  book uuid NOT NULL REFERENCES public.rebuild_books(id),
  run_id uuid NOT NULL, packet uuid NOT NULL, movements jsonb NOT NULL,
  PRIMARY KEY(book,packet), FOREIGN KEY(run_id,packet) REFERENCES public.rebuild_post_events(run_id,request)
);
CREATE TABLE public.rebuild_carry (
  company_id text NOT NULL, fiscal_year int NOT NULL, run_id uuid UNIQUE NOT NULL REFERENCES public.rebuild_runs(id),
  packet uuid NOT NULL, ledger jsonb NOT NULL, PRIMARY KEY(company_id,fiscal_year),
  FOREIGN KEY(run_id,packet) REFERENCES public.rebuild_post_events(run_id,request)
);
ALTER TABLE public.rebuild_post_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rebuild_posted ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rebuild_carry ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rebuild_post_events,public.rebuild_posted,public.rebuild_carry
 FROM PUBLIC,anon,authenticated,authenticator,service_role;

CREATE FUNCTION public.rebuild_protected(co text,yr integer) RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS(SELECT FROM public.rebuild_runs r JOIN public.rebuild_years y ON y.run_id=r.id
    WHERE r.company_id=co AND (yr IS NULL OR r.fiscal_year=yr) AND y.generation>0)
   OR EXISTS(SELECT FROM public.rebuild_carry WHERE company_id=co AND (yr IS NULL OR fiscal_year=yr))
$$;
CREATE FUNCTION public.exercise_protected(p_company text,p_year integer) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.role() IS DISTINCT FROM 'authenticated' OR auth.uid() IS NULL OR p_year IS NULL
   THEN RAISE insufficient_privilege; END IF;
 -- Nunca indicar a un extraño qué empresas sí están participando.
 IF public.has_company_role(p_company,'CLIENTE_LECTURA') IS NOT TRUE OR public.is_user_suspended() IS NOT FALSE
   THEN RAISE insufficient_privilege; END IF;
 RETURN public.rebuild_protected(p_company,p_year);
END $$;

-- Bloquear escrituras heredadas incluso desde otras RPC y antes de que
-- cambie la compañía, el año o la póliza de una partida. El catálogo es
-- compartido entre ejercicios en el diario anterior.
CREATE FUNCTION public.rebuild_guard_legacy() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE row_data jsonb; co text; yr integer;
BEGIN
 FOR row_data IN SELECT x FROM unnest(ARRAY[
   CASE WHEN TG_OP<>'INSERT' THEN to_jsonb(OLD) END,
   CASE WHEN TG_OP<>'DELETE' THEN to_jsonb(NEW) END]) x WHERE x IS NOT NULL LOOP
   IF TG_TABLE_NAME='poliza_movements' THEN
     SELECT company_id,ejercicio INTO co,yr FROM public.polizas WHERE id=row_data->>'poliza_id';
   ELSE
     co:=row_data->>'company_id'; yr:=(row_data->>'ejercicio')::int;
   END IF;
   IF co IS NOT NULL AND public.rebuild_protected(co,yr) THEN
     RAISE EXCEPTION 'Libro de laboratorio activo. Usa el expediente del ejercicio. El diario original está protegido.' USING ERRCODE='55000';
   END IF;
 END LOOP;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
DO $guards$
DECLARE tbl text;
BEGIN
 FOREACH tbl IN ARRAY ARRAY['accounts','polizas','poliza_movements','bank_statement_lines','annual_tax_snapshots','period_locks'] LOOP
   EXECUTE format('CREATE TRIGGER aa_rebuild_guard BEFORE INSERT OR UPDATE OR DELETE ON public.%I
     FOR EACH ROW EXECUTE FUNCTION public.rebuild_guard_legacy()',tbl);
 END LOOP;
END $guards$;

-- Evitar que un segundo corte del año siguiente o una reversión directa
-- deje huérfanos los movimientos posteriores al cambio.
CREATE FUNCTION public.rebuild_guard_switch() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_TABLE_NAME='rebuild_runs' THEN
   IF EXISTS(SELECT FROM public.rebuild_carry WHERE company_id=NEW.company_id AND fiscal_year=NEW.fiscal_year)
     THEN RAISE EXCEPTION 'Ya existe una apertura de laboratorio para ese año.' USING ERRCODE='55000'; END IF;
 ELSIF NEW.active_book IS DISTINCT FROM OLD.active_book
   AND NOT EXISTS(SELECT FROM public.rebuild_books WHERE id=NEW.active_book AND kind='recovery' AND run_id=OLD.run_id)
   AND EXISTS(SELECT FROM public.rebuild_post_events e WHERE e.run_id=OLD.run_id AND e.step='prepare'
     AND NOT EXISTS(SELECT FROM public.rebuild_post_events q WHERE q.run_id=e.run_id AND q.packet=e.packet AND q.step='reject'))
 THEN RAISE EXCEPTION 'Hay operaciones posteriores. Revisa las propuestas o recupera en un libro C.' USING ERRCODE='55000';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER rebuild_guard_switch BEFORE UPDATE OF active_book ON public.rebuild_years FOR EACH ROW EXECUTE FUNCTION public.rebuild_guard_switch();
CREATE TRIGGER rebuild_guard_next BEFORE INSERT ON public.rebuild_runs FOR EACH ROW EXECUTE FUNCTION public.rebuild_guard_switch();

ALTER FUNCTION public.exercise_version(text,integer,text,jsonb) RENAME TO rebuild_version_base;
CREATE FUNCTION public.exercise_version(p_company text,p_year int,p_action text,p_data jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
DECLARE out_data jsonb;
BEGIN
 out_data:=public.rebuild_version_base(p_company,p_year,p_action,p_data);
 IF p_action='preview' AND EXISTS(SELECT FROM public.rebuild_post_events e
    WHERE e.run_id=(out_data->>'run')::uuid AND e.step='prepare' AND NOT EXISTS(
      SELECT FROM public.rebuild_post_events z WHERE z.run_id=e.run_id AND z.packet=e.packet AND z.step='reject'))
 THEN out_data:=jsonb_set(out_data,'{alerts}',(out_data->'alerts')||
   '["Hay operaciones posteriores. Resuelve las propuestas o revisa la recuperación en C."]');
 END IF;
 RETURN out_data;
END $$;

ALTER FUNCTION public.rebuild_exercise(text,integer,text,jsonb) RENAME TO rebuild_exercise_base;
CREATE FUNCTION public.rebuild_exercise(p_company text,p_year integer,p_action text,p_data jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
DECLARE result jsonb;
BEGIN
 result:=public.rebuild_exercise_base(p_company,p_year,p_action,p_data);
 IF EXISTS(SELECT FROM public.rebuild_books WHERE id=(result#>>'{workspace,activeBook}')::uuid
    AND kind='recovery' AND run_id=(result->>'run')::uuid) THEN
   result:=jsonb_set(result,'{workspace,recovery}','true');
 END IF;
 RETURN result;
END $$;

CREATE FUNCTION public.rebuild_live(base jsonb,batch uuid) RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_set(base,'{movements}',(base->'movements')||coalesce((
    SELECT jsonb_agg(x.val ORDER BY p.packet,x.pos) FROM public.rebuild_posted p
    CROSS JOIN LATERAL jsonb_array_elements(p.movements) WITH ORDINALITY x(val,pos)
    WHERE p.book=(base->>'book')::uuid AND p.run_id=batch),'[]'))||
    jsonb_build_object('revision',coalesce((SELECT max(revision) FROM public.rebuild_post_events WHERE run_id=batch),0))
$$;
ALTER FUNCTION public.exercise_ledger(text,integer,integer,uuid) RENAME TO rebuild_ledger_base;
CREATE FUNCTION public.exercise_ledger(p_company text,p_year integer,p_generation int DEFAULT NULL,p_book uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE base jsonb; batch uuid;
BEGIN
 IF auth.role() IS DISTINCT FROM 'authenticated' OR auth.uid() IS NULL THEN RAISE insufficient_privilege; END IF;
 SELECT ledger INTO base FROM public.rebuild_carry WHERE company_id=p_company AND fiscal_year=p_year;
 IF FOUND THEN
   IF public.fiscal_dossier_staff(p_company,'AUXILIAR') IS NOT TRUE OR NOT EXISTS(SELECT FROM public.rebuild_access
     WHERE company_id=p_company AND fiscal_year=p_year AND actor=auth.uid())
     OR (p_book IS NOT NULL AND p_book<>(base->>'book')::uuid) THEN RAISE insufficient_privilege; END IF;
   IF p_generation IS NOT NULL AND p_generation<>(base->>'generation')::int THEN RAISE serialization_failure; END IF;
   RETURN base;
 END IF;
 base:=public.rebuild_ledger_base(p_company,p_year,p_generation,p_book);
 IF base IS NULL THEN RETURN NULL; END IF;
 SELECT run_id INTO STRICT batch FROM public.rebuild_books WHERE id=(base->>'book')::uuid;
 RETURN public.rebuild_live(base,batch);
END $$;

-- Importes firmados en MXN. Un saldo deudor se representa con signo positivo.
CREATE FUNCTION public.rebuild_balances(data jsonb) RETURNS TABLE(acc jsonb, net numeric)
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 WITH totals AS (
   SELECT m->>'account_id' id,sum((m->>'cargo')::numeric-(m->>'abono')::numeric) diff
   FROM jsonb_array_elements(data->'movements') m GROUP BY 1
 )
 SELECT a,coalesce(t.diff,0)+(a->>'initial_balance')::numeric*CASE a->>'nature' WHEN 'DEUDORA' THEN 1 ELSE -1 END
 FROM jsonb_array_elements(data->'accounts') a LEFT JOIN totals t ON t.id=a->>'id'
 WHERE (a->>'is_affectable')::boolean
$$;

CREATE FUNCTION public.rebuild_close_rows(data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE rows_data jsonb; gain numeric; target text; targets integer;
BEGIN
 IF EXISTS(SELECT FROM public.rebuild_balances(data) HAVING sum(net)<>0 OR bool_or(net IS NULL)) THEN
   RAISE EXCEPTION 'La balanza de cierre está incompleta.' USING ERRCODE='22023'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('account',acc->>'id','debit',greatest(0,-net)::text,
  'credit',greatest(0,net)::text) ORDER BY acc->>'code'),'[]'),coalesce(-sum(net),0)
 INTO rows_data,gain FROM public.rebuild_balances(data)
 WHERE acc->>'type' IN ('INGRESOS','COSTOS','GASTOS') AND net<>0;
 IF gain<>0 THEN
   SELECT count(*),min(acc->>'id') INTO targets,target FROM public.rebuild_balances(data)
   WHERE acc->>'type'='CAPITAL' AND acc->>'sat_group_code'=CASE WHEN gain>0 THEN '305.01' ELSE '305.02' END
     AND acc->>'currency'='MXN';
   IF targets<>1 THEN RAISE EXCEPTION 'Identifica un único auxiliar de resultado para la utilidad o pérdida.' USING ERRCODE='22023'; END IF;
   rows_data:=rows_data||jsonb_build_array(jsonb_build_object('account',target,'debit',greatest(0,-gain)::text,
     'credit',greatest(0,gain)::text));
 END IF;
 RETURN jsonb_build_object('lines',rows_data,'gain',gain::text);
END $$;

-- C nace de A con nuevas identidades. Los asientos posteriores se trasladan por
-- linaje de la cuenta contable y nunca por coincidencia de número.
CREATE FUNCTION public.rebuild_recover(r public.rebuild_runs,previous uuid,a uuid) RETURNS uuid
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE dest uuid;
BEGIN
 INSERT INTO public.rebuild_books(run_id,kind) VALUES(r.id,'recovery') RETURNING id INTO dest;
 INSERT INTO public.rebuild_accounts(book_id,source_id,code,name,currency,nature,sat_group,postable,is_bank,opening)
   SELECT dest,source_id,code,name,currency,nature,sat_group,postable,is_bank,opening
     FROM public.rebuild_accounts WHERE book_id=a;
 UPDATE public.rebuild_accounts x SET parent_id=d.id
 FROM public.rebuild_accounts orig JOIN public.rebuild_accounts parent ON parent.id=orig.parent_id
 JOIN public.rebuild_accounts d ON d.book_id=dest AND d.source_id=parent.source_id
 WHERE orig.book_id=a AND x.book_id=dest AND x.source_id=orig.source_id;
 INSERT INTO public.rebuild_journals SELECT dest,source_id,period,original FROM public.rebuild_journals WHERE book_id=a;
 INSERT INTO public.rebuild_lines(book_id,journal_id,source_id,account_id,debit,credit,original)
   SELECT dest,l.journal_id,l.source_id,y.id,l.debit,l.credit,l.original
   FROM public.rebuild_lines l JOIN public.rebuild_accounts x ON x.id=l.account_id
   JOIN public.rebuild_accounts y ON y.book_id=dest AND y.source_id=x.source_id WHERE l.book_id=a;
 INSERT INTO public.rebuild_posted(book,run_id,packet,movements)
   SELECT dest,r.id,p.packet,jsonb_agg(jsonb_set(z.m,'{account_id}',to_jsonb(y.id)) ORDER BY z.i)
   FROM public.rebuild_posted p CROSS JOIN LATERAL jsonb_array_elements(p.movements) WITH ORDINALITY z(m,i)
   JOIN public.rebuild_accounts x ON x.id=(z.m->>'account_id')::uuid AND x.book_id=previous AND NOT x.is_bank
   JOIN public.rebuild_accounts y ON y.book_id=dest AND y.source_id=x.source_id AND y.postable AND NOT y.is_bank
     AND y.currency=x.currency AND y.nature=x.nature AND y.sat_group=x.sat_group
   WHERE p.book=previous AND p.run_id=r.id GROUP BY p.packet;
 IF EXISTS(SELECT FROM public.rebuild_posted p LEFT JOIN public.rebuild_posted n ON n.book=dest AND n.packet=p.packet
    WHERE p.book=previous AND jsonb_array_length(p.movements) IS DISTINCT FROM jsonb_array_length(n.movements))
   OR (SELECT count(*) FROM public.rebuild_lines WHERE book_id=dest)<>(SELECT count(*) FROM public.rebuild_lines WHERE book_id=a)
   OR EXISTS(SELECT FROM public.rebuild_balances(public.rebuild_live(public.rebuild_year_book(r.id,dest),r.id))
      HAVING sum(net)<>0 OR bool_or(net IS NULL))
   THEN RAISE EXCEPTION 'Faltan equivalencias de cuenta o partida doble para C.' USING ERRCODE='22023'; END IF;
 RETURN dest;
END $$;

CREATE FUNCTION public.rebuild_carry_data(data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE accounts jsonb;
BEGIN
 IF EXISTS(SELECT FROM public.rebuild_balances(data)
   HAVING sum(net)<>0 OR bool_or(net IS NULL OR (acc->>'type' IN ('INGRESOS','GASTOS','COSTOS') AND net<>0))) THEN
   RAISE EXCEPTION 'No se puede abrir con resultados sin cancelar.' USING ERRCODE='22023'; END IF;
 SELECT jsonb_agg(a||jsonb_build_object('id',gen_random_uuid(),'initial_balance',
    (coalesce(b.net,0)*CASE a->>'nature' WHEN 'DEUDORA' THEN 1 ELSE -1 END)::text) ORDER BY a->>'code')
 INTO accounts FROM jsonb_array_elements(data->'accounts') a
 LEFT JOIN public.rebuild_balances(data) b ON b.acc->>'id'=a->>'id';
 RETURN jsonb_build_object('book',gen_random_uuid(),'company',data->'company','year',(data->>'year')::int+1,
   'active',true,'simulation',true,'generation',data->'generation','revision',data->'revision',
   'accounts',accounts,'movements','[]'::jsonb);
END $$;

CREATE FUNCTION public.rebuild_valid_actor(co text,yr integer,who uuid,mode text) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS(SELECT FROM public.fiscal_firm_team(co) f JOIN public.rebuild_access ra
 ON ra.actor=who AND ra.company_id=co AND ra.fiscal_year=yr AND ra.permission=mode
 WHERE f.user_id=who::text AND f.authorized AND (mode='prepare' OR f.can_approve))
$$;

CREATE FUNCTION public.exercise_posting(p_company text,p_year int,p_action text,p_data jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
DECLARE
 who uuid:=auth.uid(); mode text; r public.rebuild_runs; y public.rebuild_years; a uuid; b uuid; dest uuid;
 last_event public.rebuild_post_events; original public.rebuild_post_events; prior public.rebuild_post_events;
 revision_now int; req uuid; pack uuid; proof uuid; note text; op text; details jsonb; ledger jsonb;
 check_data jsonb; alerts jsonb; seal text; owner_ok boolean; pending boolean; completed boolean;
 result jsonb; choices jsonb; records jsonb; lines jsonb; dt date; per int; moves jsonb; basis jsonb;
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
       public.erp27_bank_evidence,public.erp27_bank_catalogs,public.fixed_assets,public.fixed_asset_depreciation_entries,
       public.inventory_periods,public.fiscal_loss_carryforwards,public.annual_tax_snapshots,public.lc_proposals,public.lc_incidents,
       public.fiscal_company_grants,public.fiscal_firms,public.workspace_members,public.company_member_access,
       public.user_profiles,public.organizations,public.rebuild_access IN SHARE MODE NOWAIT;
     owner_ok:=who=y.owner_id AND public.fiscal_firm_owner(p_company) IS NOT DISTINCT FROM who::text;
   END IF;
 END IF;
 ledger:=public.exercise_ledger(p_company,p_year,y.generation);
 check_data:=public.rebuild_year_checks(r,a,b);
 alerts:=check_data->'alerts';
 IF NOT y.enabled THEN alerts:=alerts||'["Operaciones suspendidas para este libro."]'; END IF;
 IF EXISTS(SELECT FROM public.rebuild_runs WHERE company_id=p_company AND fiscal_year=p_year+1) THEN
   alerts:=alerts||'["Ya existe una reconstrucción separada del ejercicio siguiente."]'; END IF;
 IF EXISTS(SELECT FROM public.rebuild_post_events e WHERE e.run_id=r.id AND e.step='approve'
      AND NOT EXISTS(SELECT FROM jsonb_array_elements(public.rebuild_documents(p_company,p_year)) d WHERE d->>'id'=e.evidence::text))
    THEN alerts:=alerts||'["Hay un soporte de una operación aprobada que perdió vigencia."]'; END IF;
 seal:=encode(sha256(convert_to(jsonb_build_array(check_data->'digest',ledger-'revision')::text,'UTF8')),'hex');
 IF pending THEN
   SELECT * INTO STRICT original FROM public.rebuild_post_events WHERE run_id=r.id AND request=last_event.packet;
   IF original.digest<>seal OR original.recorded<=clock_timestamp()-interval '24 hours' THEN
      alerts:=alerts||'["Cambió el corte o venció la solicitud. Devuélvela y prepárala otra vez."]'; END IF;
 END IF;
 IF p_action='list' THEN
   SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'code',code,'name',name,
     'selectable',postable AND NOT is_bank AND currency='MXN') ORDER BY code),'[]') INTO choices
     FROM public.rebuild_accounts WHERE book_id=y.active_book AND postable;
   SELECT coalesce(jsonb_agg(jsonb_build_object('request',request,'packet',packet,'step',step,'reason',reason,
     'kind',kind,'revision',revision,'at',recorded,'book',book,'document',evidence) ORDER BY revision DESC),'[]')
     INTO records FROM public.rebuild_post_events WHERE run_id=r.id;
   RETURN jsonb_build_object('simulation',true,'company',p_company,'year',p_year,'run',r.id,'book',y.active_book,
     'generation',y.generation,'revision',revision_now,'owner',owner_ok,'permission',mode,'kind',CASE WHEN y.active_book=b THEN 'B' ELSE 'C' END,
     'accounts',choices,'closed',completed,'history',records,'alerts',alerts,'digest',seal,
     'recoverable',y.active_book=b AND EXISTS(SELECT FROM public.rebuild_posted WHERE book=b),
     'nextBook',(SELECT ledger_row.ledger->'book' FROM public.rebuild_carry ledger_row WHERE ledger_row.run_id=r.id),
     'pending',CASE WHEN pending THEN jsonb_build_object('step',last_event.step,'kind',original.kind,'request',original.request,
       'reason',original.reason,'detail',original.detail,'document',original.evidence) END);
 END IF;
 IF p_action<>'reject' AND (alerts<>'[]' OR p_data->>'digest' IS DISTINCT FROM seal) THEN RAISE serialization_failure; END IF;
 IF p_action='prepare' THEN
   IF pending OR p_data-ARRAY['run','generation','book','revision','digest','request','reason','kind','document','date','period','lines']<>'{}'
     THEN RAISE invalid_parameter_value; END IF;
   op:=p_data->>'kind'; proof:=(p_data->>'document')::uuid; pack:=req;
   IF op IS NULL OR op NOT IN ('entry','close','recover') OR (op<>'entry' AND p_data ?| ARRAY['lines','date','period'])
     THEN RAISE invalid_parameter_value; END IF;
   IF NOT EXISTS(SELECT FROM jsonb_array_elements(public.rebuild_documents(p_company,p_year)) d
     WHERE d->>'id'=proof::text AND d->>'kind'='support' AND (d->>'month')::int/100=p_year
       AND (op='entry' OR (d->>'month')::int=p_year*100+12)) THEN RAISE invalid_parameter_value; END IF;
   IF op='entry' THEN
     dt:=(p_data->>'date')::date; per:=(p_data->>'period')::int; lines:=p_data->'lines';
     IF dt IS NULL OR per IS NULL OR p_data->>'date'<>to_char(dt,'YYYY-MM-DD') OR extract(year FROM dt)<>p_year
       OR per NOT BETWEEN 1 AND 13 OR least(per,12)<>extract(month FROM dt)
       OR (per=13 AND extract(day FROM dt)<>31) OR jsonb_typeof(lines) IS DISTINCT FROM 'array'
       OR jsonb_array_length(lines) NOT BETWEEN 2 AND 100 THEN RAISE invalid_parameter_value; END IF;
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
     IF op='recover' THEN
       dest:=public.rebuild_recover(r,y.active_book,a);
       UPDATE public.rebuild_years SET active_book=dest,generation=generation+1 WHERE run_id=r.id RETURNING * INTO y;
     ELSE
       IF op='close' AND public.rebuild_close_rows(ledger) IS DISTINCT FROM (details-'date'-'period') THEN RAISE serialization_failure; END IF;
       SELECT coalesce(jsonb_agg(jsonb_build_object('account_id',z.item->'account','poliza_id','post:'||pack,
         'source','post:'||pack||':'||z.i,'cargo',z.item->'debit','abono',z.item->'credit',
         'polizas',jsonb_build_object('company_id',p_company,'ejercicio',p_year,'periodo',details->'period',
           'origin',CASE op WHEN 'entry' THEN 'MANUAL' ELSE 'CIERRE_ANUAL' END)) ORDER BY z.i),'[]') INTO moves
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

REVOKE ALL ON FUNCTION public.rebuild_protected(text,int),public.exercise_protected(text,int),
 public.rebuild_guard_legacy(),public.rebuild_guard_switch(),public.rebuild_live(jsonb,uuid),
 public.rebuild_balances(jsonb),public.rebuild_close_rows(jsonb),public.rebuild_carry_data(jsonb),
 public.rebuild_valid_actor(text,int,uuid,text),public.rebuild_recover(public.rebuild_runs,uuid,uuid),
 public.rebuild_version_base(text,int,text,jsonb),public.rebuild_exercise_base(text,int,text,jsonb),
 public.rebuild_ledger_base(text,int,int,uuid),public.exercise_version(text,int,text,jsonb),
 public.exercise_ledger(text,int,int,uuid),public.rebuild_exercise(text,int,text,jsonb),
 public.exercise_posting(text,int,text,jsonb) FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION public.exercise_protected(text,int),public.exercise_version(text,int,text,jsonb),
 public.exercise_ledger(text,int,int,uuid),public.rebuild_exercise(text,int,text,jsonb),
 public.exercise_posting(text,int,text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
