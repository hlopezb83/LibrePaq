-- Cierre del diario de apertura. El mismo conjunto de estados respalda tanto
-- los egresos elegibles como los meses sin movimientos.
DO $extract$
DECLARE fn regprocedure:='public.rebuild_next_bank_evidence(text,int)'::regprocedure;
 src text; first_pos int; last_pos int;
BEGIN
 PERFORM set_config('search_path','public',true);
 src:=replace(pg_get_functiondef(fn),chr(13),'');
 IF md5(src)<>'f3958dd77409d17772fdb8cb71d55044' THEN RAISE EXCEPTION 'Cambió la proyección de estados'; END IF;
 first_pos:=strpos(src,' WITH latest AS MATERIALIZED (');
 last_pos:=strpos(src,'), bridge_refs AS MATERIALIZED (');
 IF first_pos=0 OR last_pos<=first_pos THEN RAISE invalid_parameter_value; END IF;
 EXECUTE $decl$CREATE FUNCTION public.rebuild_next_verified_statements(co text,yr int)
   RETURNS TABLE(statement_id uuid,version int,rows_in jsonb,support text,opening_amount numeric,closing_amount numeric,
     starts date,ends date,account uuid,previous uuid,bank_info jsonb,bank_id uuid,fingerprint text)
   LANGUAGE sql STABLE SET search_path='' SET timezone='UTC' AS $body$
 $decl$||substr(src,first_pos,last_pos-first_pos)||') SELECT * FROM documents $body$';
 EXECUTE left(src,first_pos-1)||' WITH documents AS MATERIALIZED (SELECT * FROM public.rebuild_next_verified_statements(co,yr)'
    ||substr(src,last_pos);
END $extract$;

-- En MXN la apertura ya expresa el saldo bancario. El nominal en USD se
-- verifica contra el último estado de la cuenta en el ejercicio reconstruido.
CREATE FUNCTION public.rebuild_next_bank_close(co text,yr int,live jsonb,banks jsonb)
RETURNS text LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $$
DECLARE first_day date:=make_date(yr,1,1); last_day date:=make_date(yr,12,31);
        missing boolean; gap boolean; mismatch boolean; unprojected boolean;
BEGIN
 IF banks->'changed' IS DISTINCT FROM 'false' OR banks->'lines' IS DISTINCT FROM '[]'
   THEN RETURN 'Revisa los movimientos bancarios disponibles y cualquier cambio en los estados ya aplicados.'; END IF;
 WITH latest AS MATERIALIZED (
   SELECT DISTINCT ON(e.statement_id) e.statement_id,e.version,e.starts,e.ends,e.payload->>'status' status
   FROM public.erp27_bank_evidence e WHERE e.company_id=co ORDER BY e.statement_id,e.version DESC
 ), expected AS MATERIALIZED (
   SELECT * FROM latest WHERE starts<=last_day AND ends>=first_day AND status IS DISTINCT FROM 'withdrawn'
 ), statements AS MATERIALIZED (
   SELECT v.*,lag(ends) OVER w prior_end,lag(closing_amount) OVER w prior_balance,lead(starts) OVER w following
   FROM public.rebuild_next_verified_statements(co,yr) v WINDOW w AS (PARTITION BY account ORDER BY starts,ends)
 ), mapped AS MATERIALIZED (
   SELECT x.* FROM public.rebuild_next_bank_catalog(co,yr) x
 ), projected AS MATERIALIZED (
   SELECT (x->>'statement')::uuid id,count(*) n,sum((x->>'amount')::numeric) net
     FROM public.rebuild_next_bank_evidence(co,yr) x GROUP BY 1
 ), prior AS MATERIALIZED (
   SELECT (s.payload->>'bankId')::uuid bank_id,(s.payload->>'closing')::numeric closing
   FROM public.rebuild_next_origin(co,yr) o JOIN public.rebuild_books k ON k.run_id=o.batch AND k.kind='draft'
   CROSS JOIN LATERAL public.rebuild_bridge_candidates(k.id) s
   WHERE s.reason IS NULL AND s.payload->>'currency'='USD' AND s.payload->>'status'='verified'
     AND s.payload->>'to'=(first_day-1)::text
     AND EXISTS(SELECT FROM mapped m WHERE m.bank_info->>'currency'='USD')
 ), balances AS MATERIALIZED (
   SELECT m.account,m.bank_id,m.valid_from,m.valid_to,m.bank_info->>'currency' currency,
     CASE WHEN m.bank_info->>'currency'='USD' THEN p.closing ELSE (b.acc->>'initial_balance')::numeric END initial,
     CASE WHEN m.bank_info->>'currency'='USD' THEN p.closing+coalesce((
        SELECT sum((l->>'cargo_me')::numeric-(l->>'abono_me')::numeric)
        FROM jsonb_array_elements(live->'movements') l WHERE l->>'account_id'=m.account::text),0)
       ELSE b.net END final
   FROM mapped m JOIN public.rebuild_balances(live) b ON b.acc->>'id'=m.account::text
   LEFT JOIN prior p ON p.bank_id=m.bank_id
   WHERE m.valid_from<=last_day AND coalesce(m.valid_to,last_day)>=first_day
 )
 SELECT EXISTS(SELECT FROM expected e LEFT JOIN statements s USING(statement_id,version) WHERE s.statement_id IS NULL)
   OR EXISTS(SELECT FROM jsonb_array_elements(public.rebuild_next_accounts(co,yr)) a
     WHERE a->>'bankId' IS NOT NULL AND NOT EXISTS(SELECT FROM mapped m WHERE m.account::text=a->>'account')),
   EXISTS(SELECT FROM balances b LEFT JOIN statements s USING(account)
     WHERE s.statement_id IS NULL OR s.starts<>coalesce(s.prior_end+1,greatest(first_day,b.valid_from))
       OR (s.following IS NULL AND s.ends<>least(last_day,b.valid_to))),
   EXISTS(SELECT FROM balances b JOIN statements s USING(account)
     WHERE s.opening_amount IS DISTINCT FROM coalesce(s.prior_balance,b.initial) OR s.closing_amount IS NULL
       OR (s.following IS NULL AND s.closing_amount IS DISTINCT FROM b.final)),
   EXISTS(SELECT FROM statements s LEFT JOIN projected p ON p.id=s.statement_id
     WHERE coalesce(p.n,0)<>jsonb_array_length(s.rows_in) OR s.opening_amount+coalesce(p.net,0)<>s.closing_amount)
 INTO missing,gap,mismatch,unprojected;
 IF missing THEN RETURN 'Verifica el PDF, la versión vigente, la cuenta y los permisos bancarios de cada estado.'; END IF;
 IF gap THEN RETURN 'Faltan estados verificados desde el alta o enero hasta la baja o diciembre. Incluye los periodos sin movimientos.'; END IF;
 IF mismatch THEN RETURN 'Revisa la apertura, los saldos entre estados y el saldo del libro en la moneda de cada cuenta.'; END IF;
 IF unprojected THEN RETURN 'Hay renglones que no se pudieron validar contra el estado original. Revisa duplicados y aplicaciones.'; END IF;
 RETURN NULL;
END $$;

-- Solo se reconoce el comprobante vigente de un REP aplicado o el XML
-- exacto de un dictamen activo. La vigencia, tasas, cobertura de servicios
-- y coincidencia de todos los cargos se verifican en rebuild_vat_pending.
CREATE FUNCTION public.rebuild_next_open_docs(co text,yr int,bk uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' SET timezone='UTC' AS $$
 WITH decisions AS MATERIALIZED (
   SELECT a.detail->'doc' doc FROM public.rebuild_vat_active(co,yr,bk) a
 ), payments AS MATERIALIZED (
   SELECT e.detail#>'{payment,rep}' rep FROM public.rebuild_next_events e
   WHERE e.company_id=co AND e.fiscal_year=yr AND e.book=bk AND e.step='approve'
     AND e.kind='entry' AND e.detail#>>'{payment,kind}'='rep'
 )
 SELECT EXISTS(SELECT FROM public.cfdi_documents d WHERE d.company_id=co
   AND extract(year FROM public.rebuild_doc_day(d))=yr AND NOT EXISTS(
     SELECT FROM decisions v WHERE v.doc->>'id'=d.id AND v.doc=public.rebuild_fee_read(d,true))
   AND NOT EXISTS(SELECT FROM payments p WHERE d.tipo_comprobante='P' AND d.status_sat='VIGENTE'
     AND p.rep->>'id'=d.id AND p.rep->>'uuid'=d.uuid AND p.rep->>'hash'=public.rebuild_doc_digest(d)))
$$;

CREATE FUNCTION public.rebuild_next_close_reasons(co text,yr int,bk uuid,live jsonb,banks jsonb,items jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $$
DECLARE reasons text[]:='{}'; bank_issue text;
BEGIN
 IF yr>=9998 THEN RETURN '["El ejercicio siguiente está fuera del intervalo permitido."]'; END IF;
 IF EXISTS(SELECT FROM jsonb_array_elements(items) i WHERE (i->>'balance')::numeric>0)
   THEN reasons:=array_append(reasons,'Aplica los saldos pendientes de la cartera de apertura.'); END IF;
 IF EXISTS(SELECT FROM public.rebuild_runs WHERE company_id=co AND fiscal_year=yr+1)
    OR EXISTS(SELECT FROM public.polizas WHERE company_id=co AND ejercicio=yr+1)
    OR EXISTS(SELECT FROM public.period_locks WHERE company_id=co AND ejercicio=yr+1 AND is_locked)
    OR EXISTS(SELECT FROM public.annual_tax_snapshots WHERE company_id=co AND ejercicio=yr+1)
    OR EXISTS(SELECT FROM public.erp27_bank_evidence WHERE company_id=co AND ends>=make_date(yr+1,1,1)
         AND starts<=make_date(yr+1,12,31))
   THEN reasons:=array_append(reasons,'Revisa la actividad o los bloqueos del ejercicio siguiente antes de generar su apertura.'); END IF;
 IF EXISTS(SELECT FROM public.bank_statement_lines WHERE company_id=co AND ejercicio IN (yr,yr+1))
   THEN reasons:=array_append(reasons,'Hay movimientos en el diario bancario anterior. Verifica que no se dupliquen en la apertura.'); END IF;
 IF EXISTS(SELECT FROM public.lc_links WHERE company_id=co AND (source_queued IS DISTINCT FROM 0 OR source_failed IS DISTINCT FROM 0))
    OR EXISTS(SELECT FROM public.erp27_reviews WHERE company_id=co AND extract(year FROM period_date)=yr AND decision='Pendiente')
    OR EXISTS(SELECT FROM public.lc_proposals WHERE company_id=co AND status IN ('pending','blocked'))
    OR EXISTS(SELECT FROM public.lc_incidents WHERE company_id=co AND resolved_at IS NULL)
   THEN reasons:=array_append(reasons,'Revisa la cola, las propuestas y las incidencias del enlace con LibreCarga.'); END IF;
 bank_issue:=public.rebuild_next_bank_close(co,yr,live,banks);
 IF bank_issue IS NOT NULL THEN reasons:=array_append(reasons,bank_issue); END IF;
 IF EXISTS(SELECT FROM (VALUES
   ((SELECT step FROM public.rebuild_fee_events WHERE company_id=co AND fiscal_year=yr ORDER BY revision DESC LIMIT 1)),
   ((SELECT step FROM public.rebuild_mixed_events WHERE company_id=co AND fiscal_year=yr ORDER BY revision DESC LIMIT 1)),
   ((SELECT step FROM public.rebuild_issuer_events WHERE company_id=co AND fiscal_year=yr ORDER BY revision DESC LIMIT 1)),
   ((SELECT step FROM public.rebuild_fee_vat_events WHERE company_id=co AND fiscal_year=yr ORDER BY revision DESC LIMIT 1))
 ) t(step) WHERE step='prepare') THEN reasons:=array_append(reasons,'Resuelve las propuestas bancarias y fiscales pendientes de autorización.'); END IF;
 IF public.rebuild_vat_pending(co,yr,bk) IS DISTINCT FROM false THEN
   reasons:=array_append(reasons,'Verifica el cotejo, los servicios y el dictamen de IVA vigente para cada comisión.');
 END IF;
 IF public.rebuild_next_open_docs(co,yr,bk) THEN
   reasons:=array_append(reasons,'Revisa los comprobantes del año que aún no tienen una aplicación o un dictamen vigente.');
 END IF;
 RETURN to_jsonb(reasons);
END $$;
REVOKE ALL ON FUNCTION public.rebuild_next_verified_statements(text,int),public.rebuild_next_bank_close(text,int,jsonb,jsonb),
 public.rebuild_next_close_reasons(text,int,uuid,jsonb,jsonb,jsonb),public.rebuild_next_open_docs(text,int,uuid)
 FROM PUBLIC, anon, authenticated, service_role, authenticator;

DO $patch$
DECLARE fn regprocedure:='public.exercise_next(text,int,text,jsonb)'::regprocedure;
 ddl text; lo int; hi int;
BEGIN
 PERFORM set_config('search_path','public',true);
 ddl:=replace(pg_get_functiondef(fn),chr(13),'');
 IF md5(ddl)<>'5ac80d349258fc01d2e83232fa0e53e1' THEN RAISE EXCEPTION 'Cambió el contrato del diario de apertura'; END IF;
 lo:=strpos(ddl,'  -- Los ajustes no sustituyen');
 hi:=strpos(ddl,'  head:=jsonb_build_object(');
 IF lo=0 OR hi<=lo THEN RAISE invalid_parameter_value; END IF;
 ddl:=left(ddl,lo-1)||$control$
  IF NOT closed AND (action_close OR p_action='list') THEN
    closing_reasons:=public.rebuild_next_close_reasons(p_company,p_year,active_book,live,banks,items);
    close_blocked:=closing_reasons<>'[]' OR issues<>'[]';
    IF action_close THEN issues:=issues||closing_reasons; END IF;
  END IF;
$control$||substr(ddl,hi);
 ddl:=replace(ddl,'  close_blocked boolean:=false;', '  closing_reasons jsonb:=''[]''; close_blocked boolean:=false;');
 ddl:=replace(ddl,$old$'closeBlocked',close_blocked,$old$,
   $new$'closeBlocked',close_blocked,'closeReasons',CASE WHEN see_bank THEN closing_reasons ELSE '[]'::jsonb END,$new$);
 -- También los PDF sin renglones forman parte de la versión que se autoriza.
 ddl:=replace(ddl,$old$live-'revision',portfolio,banks,receipts$old$,
   $new$live-'revision',portfolio,banks,receipts,
       (SELECT jsonb_agg(jsonb_build_array(z.statement_id,z.version,z.fingerprint) ORDER BY z.statement_id)
          FROM public.rebuild_next_verified_statements(p_company,p_year) z)$new$);
 EXECUTE ddl;
END $patch$;
NOTIFY pgrst,'reload schema';
