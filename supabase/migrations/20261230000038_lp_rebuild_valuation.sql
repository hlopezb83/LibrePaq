-- El cierre sólo reconoce cartera documentada de este libro. La corrida conserva
-- una sola aprobación, aun si se recupera B en C o si la diferencia fue cero.
CREATE UNIQUE INDEX rebuild_valuation_once ON public.rebuild_post_events(run_id)
 WHERE step='approve' AND detail ? 'valuation';

CREATE FUNCTION public.rebuild_valuation_items(r public.rebuild_runs,bk uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE items jsonb; invalid boolean; mismatch text;
BEGIN
 IF NOT EXISTS(SELECT FROM public.rebuild_books WHERE id=bk AND run_id=r.id AND kind IN ('draft','recovery'))
   THEN RAISE EXCEPTION 'Selecciona el libro de trabajo o de recuperación.' USING ERRCODE='22023'; END IF;

 -- Reutilizar la misma cadena de factura, notas y cobros/pagos que las aplicaciones.
 -- El segundo renglón del plan PPD es el auxiliar por el total, incluidos impuestos.
 WITH states AS MATERIALIZED (
   SELECT public.rebuild_outstanding(r,bk,e.detail#>>'{source,uuid}') AS s
   FROM public.rebuild_post_events e
   WHERE e.run_id=r.id AND e.step='approve' AND e.kind='entry' AND e.detail ? 'source'
     AND NOT (e.detail ?| ARRAY['settlement','settlements']) AND e.detail->>'currency'='USD'
 ), balances AS (
   SELECT s#>>'{detail,source,uuid}' invoice,s#>>'{detail,lines,1,account}' account,
     s#>>'{detail,source,direction}' direction,(s->>'lastDate')::date last_day,
     (s->>'balance')::numeric usd,(s->>'bookBalance')::numeric mxn
   FROM states
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('invoice',b.invoice,'account',a.id,'balance',b.usd::text,
    'bookBalance',b.mxn::text,'receivable',b.direction='EMITIDO') ORDER BY b.invoice COLLATE "C")
    FILTER (WHERE b.usd>0),'[]'::jsonb),
   bool_or(NOT coalesce(a.id IS NOT NULL AND a.currency='USD' AND NOT a.is_bank AND a.postable
    AND ((b.direction='EMITIDO' AND a.sat_group ~ '^105([.]|$)' AND a.nature='DEUDORA')
      OR (b.direction='RECIBIDO' AND a.sat_group ~ '^201([.]|$)' AND a.nature='ACREEDORA'))
    AND extract(year FROM b.last_day)=r.fiscal_year AND b.usd>=0 AND b.mxn>=0 AND (b.usd=0)=(b.mxn=0)
    AND b.usd=round(b.usd,2) AND b.mxn=round(b.mxn,2),false))
 INTO items,invalid FROM balances b LEFT JOIN public.rebuild_accounts a ON a.book_id=bk AND a.id::text=b.account;
 IF invalid THEN RAISE EXCEPTION 'Revisa los saldos, fechas y auxiliares de la cartera en USD.' USING ERRCODE='22023'; END IF;

 -- Conciliar por cuenta y en ambas monedas. Nunca inferir un saldo en dólares
 -- de una apertura en pesos o de movimientos manuales, aunque se compensen.
 -- Al comprobar una aprobación se excluye únicamente su asiento de valuación.
 WITH parties AS MATERIALIZED (
   SELECT a.id,a.code,coalesce(a.opening,(src->>'initial_balance')::numeric,0) opening
   FROM public.rebuild_accounts a LEFT JOIN LATERAL jsonb_array_elements(r.source_catalog->'accounts') src
     ON src->>'id'=a.source_id
   WHERE a.book_id=bk AND a.postable AND NOT a.is_bank AND a.currency='USD'
     AND (a.sat_group ~ '^(105|201)([.]|$)' OR a.code ~ '^(105|201)([-.]|$)')
 ), expected AS (
   SELECT x.account,sum(x.balance*CASE WHEN x.receivable THEN 1 ELSE -1 END) usd,
     sum(x."bookBalance"*CASE WHEN x.receivable THEN 1 ELSE -1 END) mxn
   FROM jsonb_to_recordset(items) x(account uuid,balance numeric,"bookBalance" numeric,receivable boolean)
   GROUP BY x.account
 ), posted AS (
   SELECT a.id,sum((m->>'cargo_me')::numeric-(m->>'abono_me')::numeric) usd,
      sum((m->>'cargo')::numeric-(m->>'abono')::numeric) mxn,
      bool_or(e.packet IS NULL OR NOT (e.detail ?| ARRAY['source','settlement','invoiceSource'])
        OR m->>'moneda' IS DISTINCT FROM 'USD' OR m->>'cargo_me' IS NULL OR m->>'abono_me' IS NULL
        OR m->>'cargo' IS NULL OR m->>'abono' IS NULL) unknown_entry
   FROM public.rebuild_posted p CROSS JOIN LATERAL jsonb_array_elements(p.movements) m
   JOIN parties a ON a.id::text=m->>'account_id'
   LEFT JOIN public.rebuild_post_events e ON e.run_id=p.run_id AND e.packet=p.packet AND e.step='approve'
   WHERE p.book=bk AND p.run_id=r.id AND NOT coalesce(e.detail ? 'valuation',false)
   GROUP BY a.id
 )
 SELECT a.code INTO mismatch FROM parties a LEFT JOIN expected x ON x.account=a.id LEFT JOIN posted p ON p.id=a.id
 WHERE a.opening<>0 OR p.unknown_entry OR coalesce(p.usd,0)<>coalesce(x.usd,0) OR coalesce(p.mxn,0)<>coalesce(x.mxn,0)
   OR EXISTS(SELECT FROM public.rebuild_lines l JOIN public.rebuild_journals j
       ON j.book_id=l.book_id AND j.source_id=l.journal_id
     WHERE l.book_id=bk AND l.account_id=a.id AND j.original->>'review_status'='APROBADA' AND (l.debit<>0 OR l.credit<>0))
 ORDER BY a.code LIMIT 1;
 IF mismatch IS NOT NULL THEN
   RAISE EXCEPTION 'La cuenta % tiene importes sin identificar por factura. Concilia su apertura y sus movimientos en USD y MXN antes de valuar.',mismatch
     USING ERRCODE='22023';
 END IF;
 RETURN items;
END $$;

CREATE FUNCTION public.rebuild_valuation_plan(r public.rebuild_runs,bk uuid,choice jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE
 closing date:=make_date(r.fiscal_year,12,31); rate numeric; items jsonb;
 lines jsonb; net numeric; invalid boolean; missing text;
BEGIN
 IF jsonb_typeof(choice) IS DISTINCT FROM 'object' OR choice-ARRAY['valuation','rate']<>'{}'
   OR jsonb_typeof(choice->'valuation') IS DISTINCT FROM 'string' OR choice->>'valuation' IS DISTINCT FROM to_char(closing,'YYYY-MM-DD')
   OR jsonb_typeof(choice->'rate') IS DISTINCT FROM 'string' OR choice->>'rate' !~ '^(0|[1-9][0-9]{0,5})([.][0-9]{1,8})?$'
   THEN RAISE EXCEPTION 'Indica el 31 de diciembre del ejercicio y el tipo de cambio de cierre con hasta ocho decimales.' USING ERRCODE='22023'; END IF;
 rate:=(choice->>'rate')::numeric;
 IF rate<=0 OR rate>999999 THEN RAISE EXCEPTION 'Revisa el tipo de cambio de cierre.' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT FROM public.rebuild_post_events WHERE run_id=r.id AND step='approve' AND detail ? 'valuation')
   THEN RAISE EXCEPTION 'La valuación de cierre ya fue aprobada para este ejercicio.' USING ERRCODE='22023'; END IF;
 items:=public.rebuild_valuation_items(r,bk);
 IF items='[]' THEN RAISE EXCEPTION 'No quedan facturas PPD con saldo en USD por valuar.' USING ERRCODE='22023'; END IF;

 -- Signo positivo = ganancia. Una subida del dólar aumenta el activo o el
 -- pasivo, con efectos opuestos en resultados. Redondear por factura.
 WITH priced AS (
   SELECT x,round((x->>'balance')::numeric*rate,2) valued FROM jsonb_array_elements(items) x
 ), differences AS (
   SELECT x,valued,(valued-(x->>'bookBalance')::numeric)*CASE WHEN (x->>'receivable')::boolean THEN 1 ELSE -1 END fx
   FROM priced
 )
 SELECT jsonb_agg((x-'receivable')||jsonb_build_object('valued',valued::text,'fx',fx::text)
   ORDER BY x->>'invoice' COLLATE "C"),sum(fx),bool_or(valued<=0 OR valued>9999999999999.99)
 INTO items,net,invalid FROM differences;
 IF invalid THEN RAISE EXCEPTION 'La conversión de una factura queda fuera del rango contable.' USING ERRCODE='22023'; END IF;

 -- Cada diferencia ajusta únicamente MXN. Separar ganancias y pérdidas,
 -- incluso en el mismo auxiliar. Nada modifica el nominal de la cartera.
 WITH changes AS MATERIALIZED (
   SELECT account,fx FROM jsonb_to_recordset(items) i(account uuid,fx numeric) WHERE fx<>0
 ), results AS (
   SELECT a.id,x.code,x.gain FROM (VALUES
     ('702-01-001','702.01','ACREEDORA','INGRESOS',true),
     ('701-01-001','701.01','DEUDORA','GASTOS',false)) x(code,grp,nature,category,gain)
   LEFT JOIN public.rebuild_accounts a ON a.book_id=bk AND a.postable AND NOT a.is_bank AND a.currency='MXN'
     AND a.code=x.code AND a.sat_group=x.grp AND a.nature=x.nature AND EXISTS(
        SELECT FROM jsonb_array_elements(r.source_catalog->'accounts') s WHERE s->>'id'=a.source_id AND s->>'type'=x.category)
 ), grouped AS (
   SELECT account AS id,fx>0 dr,sum(abs(fx)) amount,NULL::text absent FROM changes GROUP BY account,fx>0
   UNION ALL
   SELECT a.id,NOT a.gain,sum(abs(c.fx)),CASE WHEN a.id IS NULL THEN a.code END
   FROM changes c JOIN results a ON a.gain=(c.fx>0) GROUP BY a.id,a.gain,a.code
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('account',g.id,'debit',CASE WHEN g.dr THEN g.amount ELSE 0 END::text,
      'credit',CASE WHEN g.dr THEN 0 ELSE g.amount END::text) ORDER BY a.code COLLATE "C",g.dr DESC),'[]'),
    min(g.absent),bool_or(g.amount>9999999999999.99) OR sum(CASE WHEN g.dr THEN g.amount ELSE -g.amount END)<>0
 INTO lines,missing,invalid FROM grouped g LEFT JOIN public.rebuild_accounts a ON a.id=g.id AND a.book_id=bk;
 IF missing IS NOT NULL THEN RAISE EXCEPTION 'Falta el auxiliar compatible % para diferencia cambiaria.',missing USING ERRCODE='22023'; END IF;
 IF invalid THEN RAISE EXCEPTION 'Revisa los importes y la partida doble del ajuste cambiario.' USING ERRCODE='22023'; END IF;
 RETURN jsonb_build_object('date',closing,'period',13,'currency','MXN','rate','1','lines',lines,
   'valuation',jsonb_build_object('rate',choice->>'rate','fx',net::text,'items',items));
END $$;

-- El diario debe seguir disponible ante una inconsistencia. El cierre se
-- bloquea también cuando no es posible demostrar que el saldo es cero.
CREATE FUNCTION public.rebuild_valuation_state(r public.rebuild_runs,bk uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE
 items jsonb; approved public.rebuild_post_events; reviewed jsonb; posted jsonb;
BEGIN
 items:=public.rebuild_valuation_items(r,bk);
 SELECT * INTO approved FROM public.rebuild_post_events WHERE run_id=r.id AND step='approve' AND detail ? 'valuation';
 IF NOT FOUND THEN RETURN jsonb_build_object('due',items<>'[]'::jsonb,'issue',NULL); END IF;
 -- En C sólo cambia la identidad de los auxiliares. Validar la cartera y
 -- las partidas heredadas contra el acuse, incluso si el efecto neto era cero.
 SELECT jsonb_agg((x-ARRAY['fx','valued'])||jsonb_build_object('account',a.id,'receivable',a.nature='DEUDORA')
    ORDER BY x->>'invoice' COLLATE "C") INTO reviewed
 FROM jsonb_array_elements(approved.detail#>'{valuation,items}') x
 JOIN public.rebuild_accounts prev ON prev.book_id=approved.book AND prev.id::text=x->>'account'
 JOIN public.rebuild_accounts a ON a.book_id=bk AND a.source_id=prev.source_id;
 SELECT p.movements INTO posted FROM public.rebuild_posted p
 WHERE p.run_id=r.id AND p.book=bk AND p.packet=approved.packet;
 IF reviewed IS DISTINCT FROM items OR jsonb_array_length(reviewed) IS DISTINCT FROM jsonb_array_length(approved.detail#>'{valuation,items}')
   OR jsonb_array_length(approved.detail->'lines') IS DISTINCT FROM coalesce(jsonb_array_length(posted),0)
   OR EXISTS(SELECT FROM jsonb_array_elements(approved.detail->'lines') WITH ORDINALITY d(l,pos)
     LEFT JOIN public.rebuild_accounts prev ON prev.book_id=approved.book AND prev.id::text=l->>'account'
     LEFT JOIN public.rebuild_accounts a ON a.book_id=bk AND a.source_id=prev.source_id AND a.postable AND NOT a.is_bank
       AND a.nature=prev.nature AND a.currency=prev.currency AND a.sat_group=prev.sat_group
     CROSS JOIN LATERAL (SELECT posted->(pos::int-1) AS m) z
     WHERE a.id IS NULL OR m->>'account_id' IS DISTINCT FROM a.id::text OR m#>>'{polizas,periodo}' IS DISTINCT FROM '13'
       OR m ?| ARRAY['cargo_me','abono_me'] OR (m->>'cargo')::numeric IS DISTINCT FROM (l->>'debit')::numeric
       OR (m->>'abono')::numeric IS DISTINCT FROM (l->>'credit')::numeric)
   THEN RAISE EXCEPTION 'La cartera o las partidas ya no corresponden a la valuación aprobada. Revisa el libro antes de cerrar.'
     USING ERRCODE='22023'; END IF;
 RETURN jsonb_build_object('due',false,'issue',NULL);
EXCEPTION WHEN invalid_parameter_value THEN
 RETURN jsonb_build_object('due',true,'issue',SQLERRM);
WHEN data_exception OR no_data_found OR too_many_rows THEN
 RETURN jsonb_build_object('due',true,'issue','No se pudo comprobar la cartera en USD. Revisa los saldos por factura.');
END $$;

CREATE FUNCTION public.rebuild_valuation_due(r public.rebuild_runs,bk uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce((public.rebuild_valuation_state(r,bk)->>'due')::boolean,true)
$$;
CREATE FUNCTION public.rebuild_valuation_issue(r public.rebuild_runs,bk uuid) RETURNS text
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT public.rebuild_valuation_state(r,bk)->>'issue'
$$;
REVOKE ALL ON FUNCTION public.rebuild_valuation_items(public.rebuild_runs,uuid),
 public.rebuild_valuation_plan(public.rebuild_runs,uuid,jsonb),public.rebuild_valuation_state(public.rebuild_runs,uuid),
 public.rebuild_valuation_issue(public.rebuild_runs,uuid),public.rebuild_valuation_due(public.rebuild_runs,uuid)
 FROM PUBLIC,anon,authenticated,authenticator,service_role;
