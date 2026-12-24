-- Una comisión incluida en el cargo ya tuvo efecto contable. Su CFDI se
-- reserva para revisión fiscal. No cambia la contabilidad histórica.
ALTER FUNCTION public.rebuild_doc_exclusion(public.cfdi_documents,public.rebuild_runs)
 RENAME TO rebuild_doc_exclusion_before_bank;
CREATE FUNCTION public.rebuild_doc_exclusion(d public.cfdi_documents,r public.rebuild_runs) RETURNS text
LANGUAGE plpgsql STABLE SET search_path='' AS $$
BEGIN
 IF d.company_id=r.company_id AND public.rebuild_fee_candidate(d) THEN
   RETURN 'Revisa el CFDI de comisiones con su movimiento bancario. No lo registres de nuevo como gasto.';
 END IF;
 RETURN public.rebuild_doc_exclusion_before_bank(d,r);
END $$;

-- Antes de la reserva pudo registrarse un comprobante agrupado o un cargo
-- manual. Si se desconoce la línea, no deducir una identidad por el importe.
-- Una descarga del ADD sin póliza por sí sola no detiene el pago.
CREATE FUNCTION public.rebuild_fee_prior(co text,yr int,mo int) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS (
   SELECT FROM public.cfdi_documents d
   WHERE d.company_id=co AND d.tipo_comprobante='I' AND d.direction='RECIBIDO'
     AND NOT coalesce(d.is_foreign_no_cfdi,false)
     AND public.rebuild_doc_day(d)>=make_date(yr,mo,1)
     AND public.rebuild_doc_day(d)<make_date(yr,mo,1)+interval '1 month'
     AND public.rebuild_fee_candidate(d) AND public.rebuild_fee_posted(d)
 ) OR EXISTS (
   SELECT FROM public.polizas j JOIN public.poliza_movements m ON m.poliza_id=j.id
      LEFT JOIN public.accounts a ON a.id=m.account_id AND a.company_id=j.company_id
   WHERE j.company_id=co AND j.ejercicio=yr AND j.periodo=mo AND m.cargo>0
     AND (a.code='601-01-005' OR m.account_code='601-01-005' OR a.sat_group_code='701.10')
 ) OR EXISTS (
   SELECT FROM public.rebuild_runs r JOIN public.rebuild_years y ON y.run_id=r.id
     JOIN public.rebuild_journals j ON j.book_id=y.active_book AND j.period=mo
     JOIN public.rebuild_lines l ON l.book_id=j.book_id AND l.journal_id=j.source_id
     JOIN public.rebuild_accounts a ON a.book_id=l.book_id AND a.id=l.account_id
   WHERE r.company_id=co AND r.fiscal_year=yr AND l.debit>0
     AND (a.code='601-01-005' OR a.sat_group='701.10')
 ) OR EXISTS (
   SELECT FROM public.rebuild_runs r JOIN public.rebuild_post_events e ON e.run_id=r.id
     CROSS JOIN LATERAL jsonb_array_elements(e.detail->'lines') l
     JOIN public.rebuild_accounts a ON a.book_id=e.book AND a.id::text=l->>'account'
   WHERE r.company_id=co AND r.fiscal_year=yr AND e.step='approve' AND e.kind='entry'
     AND e.detail#>'{settlement,fee}' IS NULL AND e.detail->>'period'=mo::text
     AND (a.code='601-01-005' OR a.sat_group='701.10') AND (l->>'debit')::numeric>0
 ) OR EXISTS (
   SELECT FROM public.rebuild_next_events e JOIN public.rebuild_next_origin(co,yr) o ON o.ledger->>'book'=e.book::text
     CROSS JOIN LATERAL jsonb_array_elements(e.detail->'lines') l
     JOIN LATERAL jsonb_array_elements(o.ledger->'accounts') a ON a->'id'=l->'account'
   WHERE e.company_id=co AND e.fiscal_year=yr AND e.step='approve' AND e.kind='entry'
     AND e.detail#>'{payment,fee}' IS NULL AND e.detail->>'period'=mo::text
     AND (a->>'code'='601-01-005' OR a->>'sat_group_code'='701.10') AND (l->>'debit')::numeric>0
 )
$$;

-- Revisión al preparar y al aprobar, también si la propuesta fue anterior a
-- esta migración. Devolver la propuesta y cerrar resultados sigue permitido.
CREATE FUNCTION public.rebuild_fee_source_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
 co text; yr int; data jsonb; fee jsonb; reserved boolean;
BEGIN
 IF TG_TABLE_NAME='rebuild_post_events' THEN
   SELECT company_id,fiscal_year INTO STRICT co,yr FROM public.rebuild_runs WHERE id=NEW.run_id;
   data:=NEW.detail->'settlement';
   IF NEW.detail ? 'source' AND EXISTS(SELECT FROM public.cfdi_documents d
      WHERE d.company_id=co AND d.id=NEW.detail#>>'{source,id}' AND public.rebuild_fee_candidate(d))
     THEN RAISE EXCEPTION 'Separa el CFDI bancario del asiento de la transferencia y revisa la comisión con el despacho.'
       USING ERRCODE='22023';
   END IF;
   SELECT EXISTS(SELECT FROM jsonb_array_elements(NEW.detail->'lines') l
      JOIN public.rebuild_accounts a ON a.book_id=NEW.book AND a.id::text=l->>'account'
      WHERE a.code='601-01-005' OR a.sat_group='701.10') INTO reserved;
 ELSE
   co:=NEW.company_id; yr:=NEW.fiscal_year; data:=NEW.detail->'payment';
   SELECT EXISTS(SELECT FROM public.rebuild_next_origin(co,yr) o
      CROSS JOIN LATERAL jsonb_array_elements(o.ledger->'accounts') a
      JOIN LATERAL jsonb_array_elements(NEW.detail->'lines') l ON a->'id'=l->'account'
      WHERE o.ledger->>'book'=NEW.book::text AND (a->>'code'='601-01-005' OR a->>'sat_group_code'='701.10'))
     INTO reserved;
 END IF;
 fee:=data->'fee';
 IF fee IS NULL AND reserved THEN
   RAISE EXCEPTION 'El auxiliar de comisiones está reservado al desglose del cargo bancario. Revisa los cargos separados con el despacho.'
     USING ERRCODE='22023';
 END IF;
 IF fee IS NOT NULL THEN
   IF data->>'kind' IS DISTINCT FROM 'foreign' OR NOT reserved OR NOT EXISTS(
      SELECT FROM jsonb_array_elements(NEW.detail->'lines') l WHERE l->'account'=fee->'expense'
        AND (l->>'debit')::numeric=(fee->>'amountMxn')::numeric AND (l->>'credit')::numeric=0)
     THEN RAISE invalid_parameter_value; END IF;
   IF public.rebuild_fee_prior(co,yr,(NEW.detail->>'period')::int) THEN
     RAISE EXCEPTION 'Ya existe una comisión contabilizada fuera del desglose en el mismo mes. Verifica el CFDI y las pólizas antes de continuar.'
       USING ERRCODE='22023';
   END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER rebuild_post_fee_source_guard BEFORE INSERT ON public.rebuild_post_events
 FOR EACH ROW WHEN (NEW.kind='entry' AND NEW.step IN ('prepare','approve'))
 EXECUTE FUNCTION public.rebuild_fee_source_guard();
CREATE TRIGGER rebuild_next_fee_source_guard BEFORE INSERT ON public.rebuild_next_events
 FOR EACH ROW WHEN (NEW.kind='entry' AND NEW.step IN ('prepare','approve'))
 EXECUTE FUNCTION public.rebuild_fee_source_guard();

-- Exponer el grupo del auxiliar para ocultarlo en los selectores manuales.
-- El cálculo del saldo y la disponibilidad de las demás partidas no cambian.
CREATE OR REPLACE FUNCTION public.rebuild_next_catalog(data jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  WITH RECURSIVE accounts AS MATERIALIZED (SELECT * FROM public.rebuild_balances(data)),
  tree AS MATERIALIZED (SELECT x->>'code' code,x->>'parent_code' parent,x->>'sat_group_code' sat
    FROM jsonb_array_elements(data->'accounts') x),
  banks AS (
    SELECT code FROM tree WHERE btrim(code) ~ '^102([.-]|$)' OR btrim(sat) ~ '^102([.-]|$)' OR btrim(parent) ~ '^102([.-]|$)'
    UNION SELECT t.code FROM tree t JOIN banks b ON b.code=t.parent
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',a.acc->'id','code',a.acc->'code','name',a.acc->'name',
    'group',a.acc->'sat_group_code','currency',a.acc->'currency','opening',a.acc->'initial_balance','balance',
      (a.net*CASE a.acc->>'nature' WHEN 'DEUDORA' THEN 1 ELSE -1 END)::text,
    'selectable',b.code IS NULL AND a.acc->>'currency' IN ('MXN','USD') AND a.acc->>'type'<>'ORDEN')
    ORDER BY a.acc->>'code'),'[]') FROM accounts a LEFT JOIN banks b ON b.code=a.acc->>'code'
$$;

-- Los dos libros conservan distinta identidad para el auxiliar y el asiento.
-- Entregar la línea original de LibreCarga y la petición de preparación. El
-- permiso bancario se vuelve a comprobar al consultar la evidencia vigente.
CREATE FUNCTION public.rebuild_fee_sources(co text,yr int,bk uuid) RETURNS SETOF jsonb
LANGUAGE sql STABLE SET search_path='' SET timezone='UTC' AS $$
 WITH annual AS MATERIALIZED (
   SELECT r.id,d.id AS draft,y.enabled,y.generation
   FROM public.rebuild_runs r JOIN public.rebuild_years y ON y.run_id=r.id AND y.active_book=bk
   JOIN public.rebuild_books k ON k.run_id=r.id AND k.id=bk AND k.kind IN ('draft','recovery')
   JOIN public.rebuild_books d ON d.run_id=r.id AND d.kind='draft'
   WHERE r.company_id=co AND r.fiscal_year=yr AND y.generation>0
 ), opening AS MATERIALIZED (
   SELECT i.accounts,y.enabled AND NOT public.rebuild_next_bank_changed(co,yr)
     AND NOT public.rebuild_next_rep_changed(co,yr)
     AND (public.rebuild_next_portfolio_state(co,yr)->>'issue') IS NULL
     AND NOT EXISTS(SELECT FROM public.rebuild_next_openings n WHERE n.company_id=co AND n.previous_year=yr)
     AS intact
   FROM public.rebuild_next_origin(co,yr) o
   JOIN public.rebuild_carry_items i ON i.company_id=co AND i.fiscal_year=yr AND i.run_id=o.batch AND i.book=bk
   JOIN public.rebuild_years y ON y.run_id=o.batch AND y.active_book=i.source_book AND y.generation>0
   JOIN public.rebuild_runs r ON r.id=y.run_id AND r.company_id=co AND r.fiscal_year=yr-1
   WHERE o.ledger->>'book'=bk::text AND o.ledger->>'company'=co AND o.ledger->>'year'=yr::text
     AND NOT EXISTS(SELECT FROM annual)
     AND EXISTS(SELECT FROM public.rebuild_next_events e WHERE e.company_id=co AND e.fiscal_year=yr
       AND e.step='approve' AND e.book=bk AND e.detail#>'{payment,fee}' IS NOT NULL)
 ), supports AS MATERIALIZED (
   SELECT d FROM jsonb_array_elements(public.rebuild_documents(co,yr)) d WHERE d->>'kind'='support'
 ), bank_rows AS MATERIALIZED (
   SELECT s.statement_id,s.account_id,s.source_account,s.version,s.payload->>'support' AS support,
     s.payload->>'currency' AS currency,lower(l->>'id') AS source_id,l->'date' AS day,l->>'amount' AS amount
   FROM annual h CROSS JOIN LATERAL public.rebuild_bridge_candidates(h.draft) s
   CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN s.reason IS NULL THEN s.payload->'lines' END) l
 ), imported AS MATERIALIZED (
   SELECT e.packet,e.detail->>'date' AS day,e.detail#>'{settlement,fee}' AS fee,e.evidence,
     e.detail#>>'{settlement,label}' AS label,o.source_id AS line,a.bank_id,a.bank_source->>'bank' AS bank,
     p.movements AS moves,
     h.enabled AND e.book=bk AND e.generation=h.generation AND x.actor<>e.actor AND x.detail=e.detail
     AND x.evidence=e.evidence AND s.version=o.version
     AND s.account_id=c.account_id AND s.source_account=o.source_account AND s.support=e.detail#>>'{settlement,support}'
     AND s.currency=e.detail#>>'{settlement,fee,currency}' AND o.version::text=e.detail#>>'{settlement,version}'
     AND s.day=e.detail->'date' AND -(s.amount::numeric)=(e.detail#>>'{settlement,bankAmount}')::numeric
     AND EXISTS(SELECT FROM public.cfdi_documents i WHERE i.company_id=co AND i.id=e.detail#>>'{invoiceSource,id}'
       AND i.uuid=e.detail#>>'{settlement,invoice}' AND public.rebuild_doc_digest(i)=e.detail#>>'{invoiceSource,hash}')
     AND EXISTS(SELECT FROM supports WHERE d->'id'=e.detail#>'{settlement,invoiceSupport}')
     AND NOT EXISTS(SELECT FROM public.rebuild_carry c WHERE c.run_id=h.id)
     AS intact
   FROM annual h JOIN public.rebuild_post_events e ON e.run_id=h.id AND e.step='approve' AND e.kind='entry'
     AND e.detail#>>'{settlement,kind}'='foreign' AND e.detail#>'{settlement,fee}' IS NOT NULL
   LEFT JOIN public.rebuild_post_events x ON x.run_id=h.id AND x.request=e.packet AND x.step='prepare'
   LEFT JOIN public.rebuild_posted p ON p.book=bk AND p.run_id=h.id AND p.packet=e.packet
   LEFT JOIN public.rebuild_bridge_origins o ON o.book_id=h.draft AND o.line_id::text=e.detail#>>'{settlement,line}'
     AND o.statement_id::text=e.detail#>>'{settlement,statement}'
   LEFT JOIN public.rebuild_cash_lines c ON c.book_id=h.draft AND c.id=o.line_id
   LEFT JOIN public.rebuild_accounts a ON a.book_id=h.draft AND a.id=c.account_id AND a.is_bank
   LEFT JOIN bank_rows s ON s.statement_id=o.statement_id AND s.source_id=o.source_id::text
 ), carried AS MATERIALIZED (
   SELECT e.packet,e.detail->>'date' AS day,e.detail#>'{payment,fee}' AS fee,e.evidence,
     e.detail#>>'{payment,bank,label}' AS label,(e.detail#>>'{payment,bank,line}')::uuid AS line,
     (e.detail#>>'{payment,bank,bankId}')::uuid AS bank_id,a#>>'{bankSource,bank}' AS bank,
     e.movements AS moves,
     h.intact AND x.actor<>e.actor AND x.detail=e.detail AND x.evidence=e.evidence
     AND EXISTS(SELECT FROM supports s WHERE s.d->>'id'=e.evidence::text AND s.d->>'digest'=e.support)
     AS intact
   FROM opening h JOIN public.rebuild_next_events e ON e.company_id=co AND e.fiscal_year=yr AND e.book=bk
     AND e.step='approve' AND e.kind='entry' AND e.detail#>>'{payment,kind}'='foreign' AND e.detail#>'{payment,fee}' IS NOT NULL
   LEFT JOIN public.rebuild_next_events x ON x.company_id=co AND x.fiscal_year=yr AND x.request=e.packet AND x.step='prepare'
   LEFT JOIN LATERAL jsonb_array_elements(h.accounts) a ON a->'account'=e.detail#>'{payment,bank,account}'
     AND a->'bankId'=e.detail#>'{payment,bank,bankId}'
 ), entries AS MATERIALIZED (
   SELECT * FROM imported UNION ALL SELECT * FROM carried
 ), periods AS MATERIALIZED (
   SELECT mo,public.rebuild_fee_prior(co,yr,mo) AS conflict
   FROM (SELECT DISTINCT extract(month FROM day::date)::int mo FROM entries) m
 )
 SELECT jsonb_build_object('packet',e.packet,'day',e.day,'bankId',e.bank_id,'bank',e.bank,'label',e.label,'line',e.line,
   'amount',(e.fee->>'amount')::numeric(16,2)::text,'vat',(e.fee->>'vat')::numeric(16,2)::text,
   'amountMxn',(e.fee->>'amountMxn')::numeric(16,2)::text,'vatMxn',(e.fee->>'vatMxn')::numeric(16,2)::text,
   'currency',e.fee->'currency','document',e.fee->'document','digest',e.fee->'digest',
   'valid',coalesce(e.intact AND e.bank_id IS NOT NULL AND e.line IS NOT NULL AND e.bank IS NOT NULL
     AND extract(year FROM e.day::date)=yr AND NOT m.conflict
     AND NOT EXISTS(SELECT FROM public.period_locks l WHERE l.company_id=co AND l.ejercicio=yr AND l.is_locked)
     AND EXISTS(SELECT FROM supports s WHERE s.d->>'id'=e.evidence::text)
     AND EXISTS(SELECT FROM supports s WHERE s.d->'id'=e.fee->'document' AND s.d->'digest'=e.fee->'digest'
       AND (s.d->>'month')::int=yr*100+m.mo AND s.d->>'id'<>e.evidence::text)
     AND EXISTS(SELECT FROM jsonb_array_elements(e.moves) v WHERE v->'account_id'=e.fee->'expense'
       AND (v->>'cargo')::numeric=(e.fee->>'amountMxn')::numeric AND (v->>'abono')::numeric=0)
     AND ((e.fee->>'vatMxn')::numeric=0 OR EXISTS(SELECT FROM jsonb_array_elements(e.moves) v
       WHERE v->'account_id'=e.fee->'vatAccount' AND (v->>'cargo')::numeric=(e.fee->>'vatMxn')::numeric
         AND (v->>'abono')::numeric=0)),false))
 FROM entries e JOIN periods m ON m.mo=extract(month FROM e.day::date)
 ORDER BY e.day,e.packet
$$;
REVOKE ALL ON FUNCTION public.rebuild_doc_exclusion_before_bank(public.cfdi_documents,public.rebuild_runs),
 public.rebuild_doc_exclusion(public.cfdi_documents,public.rebuild_runs),public.rebuild_fee_prior(text,int,int),
 public.rebuild_fee_source_guard(),public.rebuild_next_catalog(jsonb),public.rebuild_fee_sources(text,int,uuid)
 FROM PUBLIC,anon,authenticated,authenticator,service_role;
