-- Sustitución exclusivamente en el diario versionado de laboratorio. No hay altas
-- automáticas ni escrituras en el diario operativo, cierres, colas o declaraciones.
CREATE TABLE public.rebuild_years (
  run_id uuid PRIMARY KEY REFERENCES public.rebuild_runs(id),
  owner_id uuid NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  generation integer NOT NULL DEFAULT 0 CHECK(generation>=0),
  active_book uuid NOT NULL REFERENCES public.rebuild_books(id),
  last_seal text CHECK(last_seal ~ '^[0-9a-f]{64}$')
);
CREATE TABLE public.rebuild_year_events (
  run_id uuid NOT NULL REFERENCES public.rebuild_years(run_id),
  request uuid NOT NULL, actor uuid NOT NULL,
  step text NOT NULL CHECK(step IN ('seal','review','reject','activate')),
  generation integer NOT NULL, revision integer NOT NULL,
  previous_book uuid NOT NULL REFERENCES public.rebuild_books(id),
  target_book uuid NOT NULL REFERENCES public.rebuild_books(id),
  packet uuid NOT NULL, digest text NOT NULL, evidence uuid NOT NULL REFERENCES public.fiscal_evidence(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 12 AND 400),
  payload jsonb NOT NULL, receipt jsonb NOT NULL,
  PRIMARY KEY(run_id,request), UNIQUE(run_id,packet,step),
  CHECK(previous_book<>target_book)
);
CREATE UNIQUE INDEX rebuild_year_one_activation ON public.rebuild_year_events(run_id,generation) WHERE step='activate';
ALTER TABLE public.rebuild_years ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rebuild_year_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rebuild_years,public.rebuild_year_events FROM PUBLIC,anon,authenticated,authenticator,service_role;

-- Toda RPC de preparación avanza la revisión dentro de la misma transacción.
-- Al sellar definitivamente ambos libros no podrán recibir datos de una pestaña vieja.
CREATE FUNCTION public.rebuild_year_guard() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF EXISTS(SELECT FROM public.rebuild_years WHERE run_id=OLD.id AND generation>0) THEN
    RAISE EXCEPTION 'La versión se selló. Vuelve a consultar el ejercicio.' USING ERRCODE='40001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER rebuild_year_guard BEFORE UPDATE ON public.rebuild_runs FOR EACH ROW EXECUTE FUNCTION public.rebuild_year_guard();

-- Mismo catálogo y misma generación para los 13 periodos. Las contrapartidas
-- conservan su apertura del corte. Una apertura bancaria desconocida sigue nula.
CREATE FUNCTION public.rebuild_year_book(batch uuid,book uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
  WITH source AS MATERIALIZED (
    SELECT r.company_id,r.fiscal_year,r.source_catalog FROM public.rebuild_runs r
    JOIN public.rebuild_books k ON k.run_id=r.id WHERE r.id=batch AND k.id=book
  ), catalog AS (
    SELECT x.* FROM source s CROSS JOIN LATERAL jsonb_to_recordset(s.source_catalog->'accounts')
      x(id text,type text,level int,initial_balance numeric)
  )
  SELECT jsonb_build_object('company',s.company_id,'year',s.fiscal_year,'book',book,
    'accounts',coalesce((
      SELECT jsonb_agg(jsonb_build_object('id',a.id,'company_id',s.company_id,'code',a.code,'name',a.name,
        'nature',a.nature,'parent_code',p.code,'sat_group_code',a.sat_group,'currency',a.currency,
        'type',coalesce(c.type,'ACTIVO'),'is_affectable',a.postable,'level',coalesce(c.level,3),
        'initial_balance',CASE WHEN a.is_bank AND a.postable THEN a.opening::text
          ELSE coalesce(a.opening,c.initial_balance,0)::text END) ORDER BY a.code)
      FROM public.rebuild_accounts a LEFT JOIN catalog c ON c.id=a.source_id
      LEFT JOIN public.rebuild_accounts p ON p.id=a.parent_id AND p.book_id=book WHERE a.book_id=book
    ),'[]'),
    'movements',coalesce((
      SELECT jsonb_agg(jsonb_build_object('account_id',l.account_id,'poliza_id',j.source_id,
        'source',l.source_id,'cargo',l.debit::text,'abono',l.credit::text,
        'polizas',jsonb_build_object('company_id',s.company_id,'ejercicio',s.fiscal_year,
        'periodo',j.period,'origin',j.original->>'origin')) ORDER BY j.period,j.source_id,l.source_id)
      FROM public.rebuild_journals j JOIN public.rebuild_lines l ON l.book_id=book AND l.journal_id=j.source_id
      WHERE j.book_id=book AND j.original->>'review_status'='APROBADA'
    ),'[]'))
  FROM source s
$$;

-- El selector explícito de histórico requiere autorización del despacho. El
-- selector ordinario resuelve el libro y generación juntos en el servidor.
CREATE FUNCTION public.exercise_ledger(p_company text,p_year integer,p_generation integer DEFAULT NULL,p_book uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE state public.rebuild_years; chosen uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'authenticated' OR auth.uid() IS NULL THEN RAISE insufficient_privilege; END IF;
  SELECT y.* INTO state FROM public.rebuild_years y JOIN public.rebuild_runs r ON r.id=y.run_id
    WHERE r.company_id=p_company AND r.fiscal_year=p_year AND (y.enabled OR y.generation>0) FOR SHARE OF y;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF public.fiscal_dossier_staff(p_company,'AUXILIAR') IS NOT TRUE
    OR NOT EXISTS(SELECT FROM public.rebuild_access WHERE company_id=p_company AND fiscal_year=p_year AND actor=auth.uid())
    THEN RAISE insufficient_privilege; END IF;
  IF p_generation IS NOT NULL AND p_generation<>state.generation THEN RAISE serialization_failure; END IF;
  chosen:=coalesce(p_book,state.active_book);
  IF NOT EXISTS(SELECT FROM public.rebuild_books WHERE run_id=state.run_id AND id=chosen)
    OR (chosen<>state.active_book AND state.generation=0)
    THEN RAISE insufficient_privilege; END IF;
  RETURN public.rebuild_year_book(state.run_id,chosen)||jsonb_build_object(
    'simulation',true,'active',chosen=state.active_book,'generation',state.generation);
END $$;

CREATE FUNCTION public.rebuild_year_totals(book uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
  WITH summary AS (
    SELECT j.period,count(DISTINCT j.source_id) journals,count(l.source_id) lines,sum(l.debit) dr,sum(l.credit) cr
    FROM public.rebuild_journals j JOIN public.rebuild_lines l ON l.book_id=j.book_id AND l.journal_id=j.source_id
    WHERE j.book_id=book GROUP BY j.period
  )
  SELECT jsonb_agg(jsonb_build_object('period',n,'journals',coalesce(journals,0),'lines',coalesce(lines,0),
    'debit',coalesce(dr,0)::text,'credit',coalesce(cr,0)::text) ORDER BY n)
  FROM generate_series(1,13) n LEFT JOIN summary ON n=period
$$;

CREATE FUNCTION public.rebuild_year_checks(r public.rebuild_runs,a uuid,b uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path='' SET timezone='UTC' AS $$
DECLARE
  co text:=r.company_id; yr int:=r.fiscal_year; alerts text[]:='{}'; next_year jsonb;
  first_day date:=make_date(yr,1,1); last_day date:=make_date(yr,12,31);
  statements jsonb; docs jsonb; cash jsonb; book_a jsonb; book_b jsonb; dependencies jsonb; digest text;
BEGIN
  docs:=public.rebuild_documents(co,yr);
  cash:=public.rebuild_cash_summary(a,b);
  statements:=public.rebuild_bridge_summary(b);
  book_a:=public.rebuild_year_book(r.id,a);
  book_b:=public.rebuild_year_book(r.id,b);
  IF r.source_digest<>encode(sha256(convert_to(public.rebuild_source(co,yr)::text,'UTF8')),'hex') THEN
    alerts:=array_append(alerts,'Cambió el diario o catálogo desde el corte. Actualiza la reconstrucción.');
  END IF;
  IF public.rebuild_links(r.id,docs) @> '[{"valid":false}]' OR public.rebuild_bridge_changed(b) THEN
    alerts:=array_append(alerts,'El despacho debe resolver las rectificaciones y comprobar los soportes.');
  END IF;
  IF NOT EXISTS(SELECT FROM jsonb_array_elements(docs) d WHERE d->>'kind'='support' AND (d->>'month')::int=yr*100+12) THEN
    alerts:=array_append(alerts,'Adjunta al expediente de diciembre el informe anual con cierre, ajustes y apertura siguiente.');
  END IF;
  IF EXISTS(SELECT FROM public.period_locks p WHERE p.company_id=co AND p.ejercicio IN (yr,yr+1) AND p.is_locked) THEN
    alerts:=array_append(alerts,'Hay periodos protegidos. Conserva los candados del ejercicio y del año siguiente.');
  END IF;
  IF NOT EXISTS(SELECT FROM public.lc_links WHERE company_id=co AND active AND revoked_at IS NULL AND source_paused
      AND NOT source_suspended AND NOT receive_suspended AND coalesce(source_queued,0)=0 AND coalesce(source_failed,0)=0)
    OR EXISTS(SELECT FROM public.lc_proposals WHERE company_id=co AND status IN ('pending','blocked'))
    OR EXISTS(SELECT FROM public.lc_incidents WHERE company_id=co AND resolved_at IS NULL) THEN
    alerts:=array_append(alerts,'Revisa con Tesorería la pausa de envíos, la cola y los incidentes del puente.');
  END IF;
  IF NOT EXISTS(SELECT FROM public.rebuild_journals WHERE book_id=a)
    OR EXISTS(SELECT FROM (SELECT * FROM public.rebuild_journals WHERE book_id=a) j FULL JOIN
       (SELECT * FROM public.rebuild_journals WHERE book_id=b) k ON j.source_id=k.source_id
       WHERE j.original IS DISTINCT FROM k.original OR j.period IS DISTINCT FROM k.period
         OR j.original->>'review_status' IS DISTINCT FROM 'APROBADA')
    OR EXISTS(SELECT FROM public.rebuild_journals j LEFT JOIN public.rebuild_lines l
        ON l.book_id=j.book_id AND l.journal_id=j.source_id
      WHERE j.book_id IN (a,b) GROUP BY j.book_id,j.source_id
      HAVING count(l.source_id)<2 OR sum(l.debit)<>sum(l.credit) OR sum(l.debit)<=0
        OR NOT bool_and((l.debit>0 AND l.credit=0) OR (l.credit>0 AND l.debit=0)))
    OR EXISTS(SELECT FROM public.rebuild_lines l JOIN public.rebuild_accounts x ON x.id=l.account_id AND x.book_id=b
       WHERE l.book_id=b AND x.is_bank AND l.allocation_id IS NULL) THEN
    alerts:=array_append(alerts,'Faltan pólizas aprobadas y balanceadas o aplicaciones bancarias revisadas en B.');
  END IF;
  -- Una póliza puede cuadrar y aun así haber cambiado la cuenta, la evidencia
  -- o el origen. Volver a derivar cada renglón desde A y los cruces aprobados.
  IF EXISTS(
    WITH expected AS (
      SELECT m.source_id,m.journal_id,d.id account_id,m.debit,m.credit,m.original,NULL::uuid allocation_id
      FROM public.rebuild_lines m JOIN public.rebuild_accounts x ON x.book_id=a AND x.id=m.account_id
      LEFT JOIN public.rebuild_accounts d ON d.book_id=b AND d.source_id=x.source_id AND d.postable AND NOT d.is_bank
      WHERE m.book_id=a AND NOT x.is_bank
      UNION ALL
      SELECT 'part:'||p.id,m.journal_id,c.account_id,CASE WHEN m.debit>0 THEN p.mxn ELSE 0 END,
        CASE WHEN m.credit>0 THEN p.mxn ELSE 0 END,m.original,p.id
      FROM public.rebuild_parts p JOIN public.rebuild_groups g USING(book_id,proposal)
      JOIN public.rebuild_lines m ON m.book_id=a AND m.source_id=p.movement
      JOIN public.rebuild_accounts x ON x.book_id=a AND x.id=m.account_id AND x.is_bank
      JOIN public.rebuild_cash_lines c ON c.book_id=b AND c.id=p.line_id
      WHERE p.book_id=b AND p.source_book=a AND g.status='approved'
    )
    SELECT FROM expected e FULL JOIN (SELECT * FROM public.rebuild_lines WHERE book_id=b) l USING(source_id)
    WHERE e.source_id IS NULL OR l.source_id IS NULL OR
      (e.journal_id,e.account_id,e.debit,e.credit,e.original,e.allocation_id) IS DISTINCT FROM
      (l.journal_id,l.account_id,l.debit,l.credit,l.original,l.allocation_id)
  ) THEN
    alerts:=array_append(alerts,'Revisa el origen, las contrapartidas y las aplicaciones de cada póliza en B.');
  END IF;
  IF EXISTS(SELECT FROM public.rebuild_accounts x WHERE x.book_id=b AND x.postable AND x.is_bank
      AND (x.opening IS NULL OR NOT EXISTS(SELECT FROM public.rebuild_openings o WHERE o.book_id=b
        AND o.account_id=x.id AND o.status='approved' AND o.mxn=x.opening)))
    OR NOT EXISTS(SELECT FROM public.rebuild_accounts WHERE book_id=b AND bank_id IS NOT NULL)
    OR EXISTS(SELECT FROM jsonb_array_elements(r.source_catalog#>'{bankSources,accounts}') src
      WHERE NOT EXISTS(SELECT FROM public.rebuild_accounts x WHERE x.book_id=b AND x.bank_source=src))
    OR EXISTS(SELECT FROM jsonb_array_elements(book_b->'accounts') x WHERE (x->>'is_affectable')::boolean
      HAVING sum((x->>'initial_balance')::numeric*CASE x->>'nature' WHEN 'DEUDORA' THEN 1 ELSE -1 END)<>0) THEN
    alerts:=array_append(alerts,'Revisa el padrón, la partida doble de apertura y las autorizaciones por banco.');
  END IF;
  IF EXISTS(SELECT FROM public.rebuild_groups WHERE book_id=b AND status='pending') OR
    EXISTS(SELECT FROM public.rebuild_clearances WHERE book_id=b AND status='pending') OR
    EXISTS(SELECT FROM public.rebuild_openings WHERE book_id=b AND status='pending') OR
    EXISTS(SELECT FROM jsonb_array_elements(cash->'lines') x WHERE (x->>'remaining')::numeric<>0) OR
    EXISTS(SELECT FROM jsonb_array_elements(cash->'movements') x WHERE (x->>'remaining')::numeric<>0) OR
    EXISTS(SELECT FROM public.rebuild_openings o CROSS JOIN LATERAL jsonb_array_elements(o.transit) item
      WHERE o.book_id=b AND o.status='approved' AND NOT EXISTS(SELECT FROM public.rebuild_clearances c
        WHERE c.book_id=b AND c.opening=o.proposal AND c.transit_id=item->>'id' AND c.status='approved')) THEN
    alerts:=array_append(alerts,'Resuelve las propuestas, los tránsitos y los remanentes de ambos lados.');
  END IF;
  -- Exigir cobertura continua desde el alta y saldos encadenados por auxiliar en moneda original.
  IF EXISTS (
    WITH verified AS (
      SELECT (d->>'accountId')::uuid acc,(d->>'from')::date lo,(d->>'to')::date hi,
        (d#>>'{receipt,opening}')::numeric opening,(d#>>'{receipt,closing}')::numeric closing
      FROM jsonb_array_elements(statements) d WHERE d->>'status'='verified' AND d->>'reason' IS NULL
    ), spans AS (
      SELECT *,lag(hi) OVER w prior_end,lag(closing) OVER w prior_balance,
        lead(lo) OVER w following FROM verified WINDOW w AS (PARTITION BY acc ORDER BY lo)
    )
    SELECT FROM public.rebuild_accounts x LEFT JOIN spans s ON s.acc=x.id
    LEFT JOIN public.rebuild_openings o ON o.book_id=b AND o.account_id=x.id AND o.status='approved'
    WHERE x.book_id=b AND x.bank_id IS NOT NULL AND (s.acc IS NULL OR s.opening IS NULL OR s.closing IS NULL
      OR s.lo<>coalesce(s.prior_end+1,greatest(first_day,x.valid_from))
      OR s.opening IS DISTINCT FROM coalesce(s.prior_balance,o.bank_balance)
      OR (s.following IS NULL AND s.hi<>least(last_day,x.valid_to)))
  ) OR EXISTS(SELECT FROM jsonb_array_elements(statements) d WHERE d->>'status'<>'withdrawn' AND (
      d->>'status'<>'verified' OR d->>'reason' IS NOT NULL OR d->'lines' @> '[{"imported":false}]')) THEN
    alerts:=array_append(alerts,'Faltan estados verificados, importaciones o continuidad de saldos hasta diciembre o la baja.');
  END IF;
  IF EXISTS(SELECT FROM public.cfdi_documents c WHERE c.company_id=co AND extract(year FROM c.fecha)=yr AND
      (c.status_sat IS DISTINCT FROM 'VIGENTE' OR (c.is_foreign_no_cfdi AND NOT EXISTS(
        SELECT FROM public.erp27_reviews e WHERE e.company_id=co AND e.document_id=c.id AND e.decision<>'Pendiente'))))
    OR EXISTS(SELECT FROM public.erp27_reviews e WHERE e.company_id=co AND extract(year FROM e.period_date)=yr AND e.decision='Pendiente')
    THEN alerts:=array_append(alerts,'Hay comprobantes o dictámenes fiscales pendientes de verificación.'); END IF;

  next_year:=public.rebuild_source(co,yr+1);
  IF next_year->'journals'<>'[]' OR EXISTS(SELECT FROM public.bank_statement_lines WHERE company_id=co AND ejercicio=yr+1)
    THEN alerts:=array_append(alerts,'Hay actividad en el ejercicio siguiente. Debe resolverse antes de cambiar el año.'); END IF;
  -- La huella abarca el expediente y los datos vinculados. No exponer archivos,
  -- identificadores personales, credenciales ni respuestas de los proveedores.
  dependencies:=jsonb_build_array(
    r.id,r.revision,r.source_digest,book_a,book_b,cash,next_year,
    (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.id) FROM public.bank_statement_lines e
       WHERE e.company_id=co AND e.ejercicio IN (yr,yr+1)),
    (SELECT jsonb_agg(jsonb_build_array(e.org_id,e.cutoff,e.active,e.revoked_at,e.source_paused,
       e.source_suspended,e.receive_suspended,e.source_queued,e.source_failed) ORDER BY e.org_id,e.cutoff)
       FROM public.lc_links e WHERE e.company_id=co),
    (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.revision) FROM public.rebuild_events e WHERE e.run_id=r.id),
    (SELECT jsonb_agg(to_jsonb(e)-'pdf' ORDER BY e.seq) FROM public.fiscal_evidence e
      WHERE e.company_id=co AND e.month BETWEEN (yr-1)*100+12 AND (yr+1)*100+12),
    (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.statement_id,e.version) FROM public.erp27_bank_evidence e WHERE e.company_id=co),
    (SELECT jsonb_agg(to_jsonb(e)-'xml_raw' ORDER BY e.id) FROM public.cfdi_documents e WHERE e.company_id=co),
    (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.id) FROM public.erp27_reviews e WHERE e.company_id=co),
    (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.id) FROM public.lc_proposals e WHERE e.company_id=co),
    (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.id) FROM public.fixed_assets e WHERE e.company_id=co),
    (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.id) FROM public.fixed_asset_depreciation_entries e WHERE e.company_id=co),
    (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.id) FROM public.fiscal_loss_carryforwards e WHERE e.company_id=co),
    (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.id) FROM public.inventory_periods e WHERE e.company_id=co),
    (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.id) FROM public.annual_tax_snapshots e WHERE e.company_id=co));
  digest:=encode(sha256(convert_to(dependencies::text,'UTF8')),'hex');
  RETURN jsonb_build_object('digest',digest,'alerts',alerts,'snapshot',public.rebuild_year_totals(a),
    'draft',public.rebuild_year_totals(b),'nextJournals',jsonb_array_length(next_year->'journals'));
END $$;

CREATE FUNCTION public.exercise_version(p_company text,p_year int,p_action text,p_data jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
DECLARE
  who uuid:=auth.uid(); mode text; r public.rebuild_runs; y public.rebuild_years;
  a uuid; b uuid; target uuid; owner_ok boolean; checks jsonb; packet public.rebuild_year_events;
  decision public.rebuild_year_events; prior public.rebuild_year_events; proof uuid; output jsonb;
  req uuid; note text; stage text; audit jsonb; expired boolean;
BEGIN
  SELECT permission INTO mode FROM public.rebuild_access WHERE company_id=p_company
    AND fiscal_year=p_year AND actor=who FOR SHARE;
  IF auth.role() IS DISTINCT FROM 'authenticated' OR who IS NULL OR mode IS NULL OR
    public.fiscal_dossier_staff(p_company,CASE WHEN mode='review' THEN 'CONTADOR' ELSE 'AUXILIAR' END) IS NOT TRUE
    THEN RAISE insufficient_privilege; END IF;
  IF p_action IS NULL OR p_action NOT IN ('preview','seal','review','activate','reject')
    OR jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR octet_length(p_data::text)>4096
    OR (p_action='preview' AND p_data<>'{}')
    OR p_data-ARRAY['request','run','revision','generation','digest','reason','packet','document','target']<>'{}'
    THEN RAISE invalid_parameter_value; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('rebuild:'||p_company||':'||p_year,0));
  SELECT * INTO r FROM public.rebuild_runs WHERE company_id=p_company AND fiscal_year=p_year FOR SHARE;
  SELECT * INTO y FROM public.rebuild_years WHERE run_id=r.id FOR UPDATE;
  IF NOT FOUND OR (NOT y.enabled AND y.generation=0) THEN
    IF p_action='preview' THEN RETURN NULL; END IF;
    RAISE insufficient_privilege;
  END IF;
  SELECT id INTO a FROM public.rebuild_books WHERE run_id=r.id AND kind='snapshot';
  SELECT id INTO b FROM public.rebuild_books WHERE run_id=r.id AND kind='draft';
  IF a IS NULL OR b IS NULL OR y.active_book NOT IN (a,b) OR (y.generation=0 AND y.active_book<>a)
    THEN RAISE EXCEPTION 'Versión de origen inválida.'; END IF;
  target:=CASE WHEN y.active_book=a THEN b ELSE a END;
  owner_ok:=who=y.owner_id AND public.fiscal_firm_owner(p_company) IS NOT DISTINCT FROM who::text;
  IF p_action<>'preview' THEN
    req:=(p_data->>'request')::uuid;
    note:=btrim(p_data->>'reason');
    IF (p_action='seal' AND mode<>'prepare') OR (p_action<>'seal' AND mode<>'review')
      OR (p_action='activate' AND NOT owner_ok) OR (p_action='review' AND owner_ok)
      THEN RAISE insufficient_privilege; END IF;
    IF req IS NULL OR jsonb_typeof(p_data->'reason') IS DISTINCT FROM 'string'
      OR length(note) NOT BETWEEN 12 AND 400 THEN RAISE invalid_parameter_value; END IF;
    SELECT * INTO prior FROM public.rebuild_year_events WHERE run_id=r.id AND request=req;
    IF FOUND THEN
      IF prior.actor<>who OR prior.step<>p_action OR prior.payload<>p_data THEN RAISE invalid_parameter_value; END IF;
      RETURN prior.receipt;
    END IF;
    IF NOT y.enabled THEN RAISE insufficient_privilege; END IF;
    IF (p_data->>'run')::uuid IS DISTINCT FROM r.id OR p_data->'revision' IS DISTINCT FROM to_jsonb(r.revision)
      OR p_data->'generation' IS DISTINCT FROM to_jsonb(y.generation) OR (p_data->>'target')::uuid IS DISTINCT FROM target
      THEN RAISE serialization_failure; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('fiscal-evidence:'||p_company,0));
    PERFORM public.rebuild_bridge_guard(b);
    IF p_action='activate' THEN
      -- Exclusivo del laboratorio. NOWAIT cancela el cambio ante una escritura en curso.
      LOCK TABLE public.accounts,public.polizas,public.poliza_movements,public.period_locks,
        public.bank_statement_lines,public.cfdi_documents,public.fiscal_evidence,public.erp27_reviews,
        public.erp27_bank_evidence,public.lc_links,
        public.fixed_assets,public.fixed_asset_depreciation_entries,public.inventory_periods,
        public.fiscal_loss_carryforwards,public.annual_tax_snapshots,public.lc_proposals,public.lc_incidents,
        public.fiscal_company_grants,public.fiscal_firms,public.workspace_members,public.company_member_access,
        public.user_profiles,public.organizations,public.rebuild_access IN SHARE MODE NOWAIT;
      IF public.fiscal_firm_owner(p_company) IS DISTINCT FROM who::text
        OR public.fiscal_dossier_staff(p_company,'CONTADOR') IS NOT TRUE THEN RAISE insufficient_privilege; END IF;
    END IF;
  END IF;
  checks:=public.rebuild_year_checks(r,a,b);
  IF y.generation>0 AND y.last_seal IS DISTINCT FROM checks->>'digest' THEN
    checks:=jsonb_set(checks,'{alerts}',(checks->'alerts')||'["Hubo actividad posterior. Prepara otra versión antes de revertir."]');
  END IF;
  SELECT * INTO packet FROM public.rebuild_year_events WHERE run_id=r.id AND generation=y.generation AND step='seal'
    ORDER BY created_at DESC,request DESC LIMIT 1;
  SELECT * INTO decision FROM public.rebuild_year_events log WHERE run_id=r.id AND log.packet=packet.request
    AND step IN ('review','reject') ORDER BY created_at DESC LIMIT 1;
  expired:=packet.request IS NULL OR packet.digest<>checks->>'digest' OR packet.revision<>r.revision
    OR packet.created_at<=clock_timestamp()-interval '24 hours';
  stage:=CASE WHEN expired OR decision.step='reject' THEN 'draft' WHEN decision.step='review' THEN 'reviewed' ELSE 'sealed' END;
  IF p_action='preview' THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('request',e.request,'step',e.step,'generation',e.generation,
      'at',e.created_at,'reason',e.reason,'target',e.target_book,'document',e.evidence,'packet',e.packet)
      ORDER BY e.created_at DESC),'[]') INTO audit FROM public.rebuild_year_events e WHERE e.run_id=r.id;
    RETURN checks||jsonb_build_object('company',p_company,'year',p_year,'run',r.id,'revision',r.revision,
      'simulation',true,'enabled',y.enabled,'generation',y.generation,'active',y.active_book,'target',target,
      'snapshotId',a,'draftId',b,'stage',stage,'owner',owner_ok,'history',audit,
      'packet',CASE WHEN stage<>'draft' THEN packet.request END,
      'document',CASE WHEN stage<>'draft' THEN packet.evidence END);
  END IF;
  IF p_data->>'digest' IS DISTINCT FROM checks->>'digest' THEN RAISE serialization_failure; END IF;
  IF p_action<>'reject' AND checks->'alerts'<>'[]' THEN
    RAISE EXCEPTION 'Todavía hay controles anuales pendientes.' USING ERRCODE='22023';
  END IF;
  IF p_action='seal' THEN
    IF stage<>'draft' OR p_data ? 'packet' OR who=y.owner_id THEN RAISE invalid_parameter_value; END IF;
    proof:=(p_data->>'document')::uuid;
    IF NOT EXISTS(SELECT FROM jsonb_array_elements(public.rebuild_documents(p_company,p_year)) d
       WHERE d->>'kind'='support' AND (d->>'month')::int=p_year*100+12 AND (d->>'id')::uuid=proof)
       THEN RAISE invalid_parameter_value; END IF;
    packet.request:=req;
  ELSE
    IF stage='draft' OR (p_data->>'packet')::uuid IS DISTINCT FROM packet.request
      OR (p_data->>'document')::uuid IS DISTINCT FROM packet.evidence
      OR (p_action='review' AND stage<>'sealed') OR (p_action='activate' AND stage<>'reviewed')
      THEN RAISE serialization_failure; END IF;
    proof:=packet.evidence;
    IF who=packet.actor THEN RAISE insufficient_privilege; END IF;
    IF p_action<>'reject' AND NOT EXISTS(SELECT FROM public.fiscal_firm_team(p_company) f
        JOIN public.rebuild_access ra ON ra.actor=packet.actor AND ra.company_id=p_company AND ra.fiscal_year=p_year
        WHERE f.user_id=packet.actor::text AND f.authorized AND ra.permission='prepare')
      THEN RAISE insufficient_privilege; END IF;
    IF p_action='activate' THEN
      IF decision.actor IN (who,packet.actor) OR who=r.captured_by
        OR NOT EXISTS(SELECT FROM public.fiscal_firm_team(p_company) f
          JOIN public.rebuild_access ra ON ra.actor=decision.actor AND ra.company_id=p_company AND ra.fiscal_year=p_year
          WHERE f.user_id=decision.actor::text AND f.authorized AND f.can_approve AND ra.permission='review')
        THEN RAISE insufficient_privilege; END IF;
      UPDATE public.rebuild_years SET generation=y.generation+1,active_book=target,last_seal=packet.digest
        WHERE run_id=r.id AND generation=y.generation AND active_book=y.active_book;
      IF NOT FOUND THEN RAISE serialization_failure; END IF;
    END IF;
  END IF;
  output:=jsonb_build_object('company',p_company,'year',p_year,'run',r.id,'revision',r.revision,'simulation',true,
    'step',p_action,'request',req,'packet',packet.request,'digest',checks->>'digest',
    'active',CASE WHEN p_action='activate' THEN target ELSE y.active_book END,
    'generation',y.generation+CASE WHEN p_action='activate' THEN 1 ELSE 0 END);
  INSERT INTO public.rebuild_year_events(run_id,request,actor,step,generation,revision,previous_book,target_book,
    packet,digest,evidence,created_at,reason,payload,receipt)
    VALUES(r.id,req,who,p_action,y.generation,r.revision,y.active_book,target,packet.request,
      checks->>'digest',proof,clock_timestamp(),note,p_data,output);
  RETURN output;
END $$;

-- La respuesta inicial sigue limitada al permiso. Mostrar la pantalla anual
-- solamente en el ejercicio configurado y mantenerla legible al desactivarlo.
ALTER FUNCTION public.rebuild_exercise(text,integer,text,jsonb) RENAME TO rebuild_workspace_core;
REVOKE ALL ON FUNCTION public.rebuild_workspace_core(text,integer,text,jsonb)
  FROM PUBLIC,anon,authenticated,authenticator,service_role;
CREATE FUNCTION public.rebuild_exercise(p_company text,p_year integer,p_action text,p_data jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
DECLARE result jsonb; state public.rebuild_years;
BEGIN
  result:=public.rebuild_workspace_core(p_company,p_year,p_action,p_data);
  IF result ? 'workspace' AND result ? 'run' THEN
    SELECT * INTO state FROM public.rebuild_years WHERE run_id=(result->>'run')::uuid FOR SHARE;
    IF FOUND AND (state.enabled OR state.generation>0) THEN
      result:=jsonb_set(result,'{workspace}',(result->'workspace')||jsonb_build_object(
        'yearEnabled',true,'frozen',state.generation>0,'generation',state.generation,'activeBook',state.active_book));
    END IF;
  END IF;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.rebuild_year_guard(),public.rebuild_year_book(uuid,uuid),
  public.rebuild_year_totals(uuid),public.rebuild_year_checks(public.rebuild_runs,uuid,uuid),
  public.exercise_version(text,integer,text,jsonb),public.exercise_ledger(text,integer,integer,uuid),
  public.rebuild_exercise(text,integer,text,jsonb)
  FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION public.exercise_version(text,integer,text,jsonb),public.exercise_ledger(text,integer,integer,uuid),
  public.rebuild_exercise(text,integer,text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
