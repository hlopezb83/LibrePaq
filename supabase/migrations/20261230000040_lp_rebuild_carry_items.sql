-- Sólo la apertura inmediata de una reconstrucción tiene antecedentes B/C.
-- Las aperturas históricas sin este vínculo no se reinterpretan por código.
CREATE TABLE public.rebuild_carry_items (
  company_id text NOT NULL, fiscal_year int NOT NULL, run_id uuid NOT NULL UNIQUE REFERENCES public.rebuild_runs(id),
  source_book uuid NOT NULL REFERENCES public.rebuild_books(id), book uuid NOT NULL UNIQUE,
  packet uuid NOT NULL, ledger_hash text NOT NULL, accounts jsonb NOT NULL, invoices jsonb NOT NULL,
  originals jsonb NOT NULL, supports jsonb NOT NULL,
  PRIMARY KEY(company_id,fiscal_year),
  FOREIGN KEY(run_id,packet) REFERENCES public.rebuild_post_events(run_id,request),
  FOREIGN KEY(company_id,fiscal_year) REFERENCES public.rebuild_carry(company_id,fiscal_year) DEFERRABLE INITIALLY DEFERRED
);
ALTER TABLE public.rebuild_carry_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rebuild_carry_items FROM PUBLIC,anon,authenticated,authenticator,service_role;
CREATE TRIGGER rebuild_carry_items_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public.rebuild_carry_items
  FOR EACH STATEMENT EXECUTE FUNCTION public.rebuild_next_guard();

-- El generador original asigna los UUID nuevos. Cada auxiliar viaja con su
-- identificador anterior, que el trigger retira antes de persistir la balanza.
ALTER FUNCTION public.rebuild_carry_data(jsonb) RENAME TO rebuild_carry_before_items;
CREATE FUNCTION public.rebuild_carry_data(data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE source_book uuid;
BEGIN
 SELECT k.id INTO source_book FROM public.rebuild_books k JOIN public.rebuild_runs r ON r.id=k.run_id
 WHERE k.id::text=data->>'book' AND k.kind IN ('draft','recovery') AND r.company_id=data->>'company'
   AND r.fiscal_year::text=data->>'year';
 IF NOT FOUND THEN RETURN public.rebuild_carry_before_items(data); END IF;
 RETURN public.rebuild_carry_before_items(jsonb_set(data,'{accounts}',(
   SELECT jsonb_agg(a||jsonb_build_object('_previous',a->'id') ORDER BY n)
   FROM jsonb_array_elements(data->'accounts') WITH ORDINALITY t(a,n)
 )))||jsonb_build_object('_sourceBook',source_book);
END $$;

-- C conserva la identidad del catálogo de A. Sólo se vincula con el banco de
-- B si coinciden la relación explícita, el origen, la corrida y la moneda.
CREATE FUNCTION public.rebuild_carry_accounts(r public.rebuild_runs,bk uuid,rows_in jsonb) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH banks AS MATERIALIZED (
   SELECT b.bank_id,b.bank_source,b.currency,m.account_id,count(*) OVER (PARTITION BY m.account_id) matches
   FROM public.rebuild_books draft JOIN public.rebuild_accounts b ON b.book_id=draft.id
   JOIN public.lc_mappings m ON m.company_id=r.company_id AND m.key='bank:'||b.bank_id
   JOIN public.rebuild_books snapshot ON snapshot.run_id=r.id AND snapshot.kind='snapshot'
   JOIN public.rebuild_accounts orig ON orig.book_id=snapshot.id AND orig.source_id=m.account_id
     AND orig.currency=b.currency AND orig.is_bank AND orig.postable
   WHERE draft.run_id=r.id AND draft.kind='draft' AND b.is_bank AND b.postable AND b.bank_id IS NOT NULL
     AND b.bank_source->>'bankId'=b.bank_id::text AND b.bank_source->>'currency'=b.currency
     AND EXISTS(SELECT FROM jsonb_array_elements(r.source_catalog#>'{bankSources,accounts}') s WHERE s=b.bank_source)
     AND NOT EXISTS(SELECT FROM public.lc_mappings alt WHERE alt.company_id=r.company_id
          AND alt.account_id=m.account_id AND alt.key<>m.key AND alt.key ~ '^(bank|cash|clearing):')
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('account',x->'id','previous',a.id,'source',coalesce(a.source_id,b.account_id),
    'bankId',b.bank_id,'bankSource',b.bank_source) ORDER BY n),'[]')
 FROM jsonb_array_elements(rows_in) WITH ORDINALITY t(x,n)
 JOIN public.rebuild_accounts a ON a.book_id=bk AND a.id::text=x->>'_previous' AND a.currency=x->>'currency'
   AND a.nature=x->>'nature' AND a.sat_group=x->>'sat_group_code' AND a.postable=(x->>'is_affectable')::boolean
 LEFT JOIN banks b ON b.matches=1 AND a.is_bank AND a.postable AND b.currency=a.currency
   AND (a.bank_id=b.bank_id OR (a.bank_id IS NULL AND a.source_id=b.account_id))
$$;

CREATE FUNCTION public.rebuild_capture_carry() RETURNS trigger
LANGUAGE plpgsql SET search_path='' SET timezone='UTC' AS $$
DECLARE
 r public.rebuild_runs; bk uuid; version_kind text; links jsonb; lookup jsonb; docs jsonb; proofs jsonb;
 item record; valuation jsonb; invoice jsonb; state jsonb; mapped jsonb; closing_rate text; pesos text;
 invoices jsonb:='[]'; originals jsonb:='{}';
BEGIN
 IF NEW.ledger->>'_sourceBook' IS NULL THEN
   RAISE EXCEPTION 'No se identificó el libro de origen de la apertura.' USING ERRCODE='22023';
 END IF;
 bk:=(NEW.ledger->>'_sourceBook')::uuid;
 SELECT * INTO STRICT r FROM public.rebuild_runs WHERE id=NEW.run_id AND company_id=NEW.company_id
   AND fiscal_year=NEW.fiscal_year-1;
 SELECT k.kind INTO version_kind FROM public.rebuild_books k JOIN public.rebuild_years y ON y.run_id=k.run_id
 WHERE k.run_id=r.id AND k.id=bk AND y.active_book=bk AND k.kind IN ('draft','recovery')
   AND y.generation=(NEW.ledger->>'generation')::int AND EXISTS(SELECT FROM public.rebuild_post_events e
     WHERE e.run_id=r.id AND e.request=NEW.packet AND e.step='prepare' AND e.kind='close' AND e.book=bk);
 IF NOT FOUND OR NEW.ledger->>'company' IS DISTINCT FROM r.company_id OR NEW.ledger->>'year' IS DISTINCT FROM NEW.fiscal_year::text
   OR NEW.ledger->'movements' IS DISTINCT FROM '[]'::jsonb OR NEW.ledger->>'book' IS NULL
   OR public.rebuild_valuation_due(r,bk) THEN
   RAISE EXCEPTION 'No se puede trasladar la cartera con un libro o una valuación sin comprobar.' USING ERRCODE='22023';
 END IF;
 links:=public.rebuild_carry_accounts(r,bk,NEW.ledger->'accounts');
 SELECT jsonb_object_agg(x->>'previous',x->'account') INTO lookup FROM jsonb_array_elements(links) x;
 IF lookup IS NULL OR jsonb_array_length(links)<>jsonb_array_length(NEW.ledger->'accounts')
    OR jsonb_array_length(links)<>(SELECT count(*) FROM public.rebuild_accounts WHERE book_id=bk)
    OR EXISTS(SELECT FROM jsonb_array_elements(links) x HAVING count(*)<>count(DISTINCT x->>'previous')
        OR count(*)<>count(DISTINCT (x->>'account')::uuid) OR bool_or(lookup ? (x->>'account'))) THEN
   RAISE EXCEPTION 'No se pudo conservar la identidad de cada cuenta de apertura.' USING ERRCODE='22023';
 END IF;
 NEW.ledger:=jsonb_set(NEW.ledger-'_sourceBook','{accounts}',(
   SELECT jsonb_agg(x-'_previous' ORDER BY n) FROM jsonb_array_elements(NEW.ledger->'accounts') WITH ORDINALITY t(x,n)));

 docs:=public.rebuild_documents(r.company_id,r.fiscal_year);
 SELECT jsonb_object_agg(d->>'id',d->'digest') INTO proofs FROM jsonb_array_elements(docs) d
 WHERE EXISTS(SELECT FROM public.rebuild_post_events e WHERE e.run_id=r.id AND (e.step='approve' OR e.request=NEW.packet)
     AND e.evidence::text=d->>'id');
 IF proofs IS NULL OR EXISTS(SELECT FROM public.rebuild_post_events e WHERE e.run_id=r.id
    AND (e.step='approve' OR e.request=NEW.packet) AND NOT proofs ? e.evidence::text) THEN
   RAISE EXCEPTION 'Revisa los soportes de la cartera y del cierre.' USING ERRCODE='22023'; END IF;
 SELECT e.detail->'valuation' INTO valuation FROM public.rebuild_post_events e
 WHERE e.run_id=r.id AND e.step='approve' AND e.detail ? 'valuation';
 FOR item IN SELECT e.packet,e.evidence,e.detail#>>'{source,uuid}' ref FROM public.rebuild_post_events e
   WHERE e.run_id=r.id AND e.step='approve' AND e.kind='entry' AND e.detail ? 'source' AND NOT e.detail ? 'settlement'
   ORDER BY e.revision LOOP
   state:=public.rebuild_outstanding(r,bk,item.ref);
   IF (state->>'balance')::numeric=0 THEN CONTINUE; END IF;
   invoice:=state#>'{detail,source}';
   SELECT jsonb_agg(jsonb_set(l,'{account}',lookup->(l->>'account')) ORDER BY n) INTO mapped
     FROM jsonb_array_elements(state#>'{detail,lines}') WITH ORDINALITY t(l,n) WHERE lookup ? (l->>'account');
   IF jsonb_array_length(mapped) IS DISTINCT FROM jsonb_array_length(state#>'{detail,lines}')
     OR state->>'packet' IS DISTINCT FROM item.packet::text OR originals ? upper(item.ref)
     THEN RAISE EXCEPTION 'Revisa las partidas de la factura de origen.' USING ERRCODE='22023'; END IF;
   IF state#>>'{detail,currency}'='USD' THEN
     closing_rate:=valuation->>'rate';
     SELECT x->>'valued' INTO STRICT pesos FROM jsonb_array_elements(valuation->'items') x WHERE x->>'invoice'=item.ref;
   ELSE closing_rate:='1'; pesos:=state->>'bookBalance'; END IF;
   IF (state->>'balance')::numeric<=0 OR (pesos::numeric IS DISTINCT FROM round((state->>'balance')::numeric*closing_rate::numeric,2))
     OR pesos IS NULL OR state#>>'{detail,currency}' NOT IN ('USD','MXN') THEN RAISE invalid_parameter_value; END IF;
   invoices:=invoices||jsonb_build_array(jsonb_build_object(
     'id',invoice->'id','invoice',item.ref,'account',mapped#>'{1,account}','foreign',invoice->'foreign',
     'direction',invoice->'direction','name',invoice->'name','folio',invoice->'folio','sourceYear',r.fiscal_year,
     'sourceBook',bk,'sourceVersion',CASE version_kind WHEN 'draft' THEN 'B' ELSE 'C' END,
     'sourcePacket',item.packet,'sourceSupport',item.evidence,'sourceHash',invoice->'hash',
     'currency',state#>'{detail,currency}','rate',state#>'{detail,rate}','closingRate',closing_rate,
     'original',state->'original','opening',state->'balance','openingMxn',pesos,
     'balance',state->'balance','bookBalance',pesos,'partial',state->'paymentCount','lastDate',state->'lastDate'));
   originals:=originals||jsonb_build_object(upper(item.ref),jsonb_set(state,'{detail,lines}',mapped));
 END LOOP;
 INSERT INTO public.rebuild_carry_items(company_id,fiscal_year,run_id,source_book,book,packet,ledger_hash,accounts,invoices,originals,supports)
 VALUES(NEW.company_id,NEW.fiscal_year,r.id,bk,(NEW.ledger->>'book')::uuid,NEW.packet,
     encode(sha256(convert_to(NEW.ledger::text,'UTF8')),'hex'),links,invoices,originals,proofs);
 RETURN NEW;
END $$;
CREATE TRIGGER rebuild_capture_carry BEFORE INSERT ON public.rebuild_carry
 FOR EACH ROW EXECUTE FUNCTION public.rebuild_capture_carry();

CREATE FUNCTION public.rebuild_next_accounts(co text,yr int) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce((SELECT i.accounts FROM public.rebuild_carry_items i JOIN public.rebuild_carry c
    ON (c.company_id,c.fiscal_year,c.run_id,c.packet)=(i.company_id,i.fiscal_year,i.run_id,i.packet)
   WHERE i.company_id=co AND i.fiscal_year=yr AND c.ledger->>'book'=i.book::text
     AND i.ledger_hash=encode(sha256(convert_to(c.ledger::text,'UTF8')),'hex')),'[]'::jsonb)
$$;

-- Validar referencias y huellas sin devolver el XML, el PDF ni datos de acceso.
CREATE FUNCTION public.rebuild_next_source_issue(co text,yr int) RETURNS text
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE snap public.rebuild_carry_items; docs jsonb;
BEGIN
 SELECT * INTO snap FROM public.rebuild_carry_items WHERE company_id=co AND fiscal_year=yr;
 IF NOT FOUND THEN
   IF EXISTS(SELECT FROM public.rebuild_carry WHERE company_id=co AND fiscal_year=yr) THEN
     RETURN 'La apertura anterior no conserva las identidades de la cartera. Revisa el cierre de origen.';
   END IF;
   RETURN NULL;
 END IF;
 IF public.rebuild_next_accounts(co,yr)='[]' OR NOT EXISTS(
    SELECT FROM public.rebuild_runs r JOIN public.rebuild_books k ON k.run_id=r.id
    WHERE r.id=snap.run_id AND r.company_id=co AND r.fiscal_year=yr-1 AND k.id=snap.source_book)
    THEN RETURN 'Revisa el vínculo entre el cierre y el libro de apertura.'; END IF;
 docs:=public.rebuild_documents(co,yr-1);
 IF EXISTS(SELECT FROM jsonb_each_text(snap.supports) p WHERE NOT EXISTS(
    SELECT FROM jsonb_array_elements(docs) d WHERE d->>'id'=p.key AND d->>'digest'=p.value))
    THEN RETURN 'Se sustituyó o perdió vigencia un soporte de la cartera o del cierre. Revisa el expediente de origen.'; END IF;
 IF EXISTS(SELECT FROM jsonb_array_elements(snap.invoices) x LEFT JOIN public.cfdi_documents d
    ON d.company_id=co AND d.id=x->>'id' AND d.uuid=x->>'invoice' AND d.tipo_comprobante='I'
      AND d.metodo_pago='PPD' AND d.status_sat='VIGENTE' AND d.poliza_id IS NULL
    WHERE d.id IS NULL OR public.rebuild_doc_digest(d) IS DISTINCT FROM x->>'sourceHash')
    THEN RETURN 'Cambió una factura o su vigencia. Verifica la cartera del ejercicio de origen.'; END IF;
 RETURN NULL;
END $$;

CREATE FUNCTION public.rebuild_next_original(co text,yr int,invoice text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT i.originals->upper(invoice) FROM public.rebuild_carry_items i
 WHERE i.company_id=co AND i.fiscal_year=yr AND public.rebuild_next_source_issue(co,yr) IS NULL
$$;

-- Saldos derivados de acuses definitivos, nunca de propuestas. El saldo en
-- pesos baja por el importe en libros, no por el equivalente de la transferencia.
CREATE FUNCTION public.rebuild_next_portfolio_state(co text,yr int) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE snap public.rebuild_carry_items; issue text; result jsonb; inconsistent boolean;
BEGIN
 issue:=public.rebuild_next_source_issue(co,yr);
 IF issue IS NOT NULL THEN RETURN jsonb_build_object('issue',issue,'items','[]'::jsonb); END IF;
 SELECT * INTO snap FROM public.rebuild_carry_items WHERE company_id=co AND fiscal_year=yr;
 IF NOT FOUND THEN RETURN '{"issue":null,"items":[]}'; END IF;
 IF EXISTS(SELECT FROM public.rebuild_next_events e
   WHERE e.company_id=co AND e.fiscal_year=yr AND e.book=snap.book AND e.step='approve' AND e.detail ? 'payment'
     AND (e.kind<>'entry' OR jsonb_typeof(e.detail#>'{payment,items}') IS DISTINCT FROM 'array'
       OR e.detail#>'{payment,items}'='[]' OR jsonb_typeof(e.detail->'date') IS DISTINCT FROM 'string'
       OR e.detail->>'date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'))
   THEN RAISE invalid_parameter_value; END IF;
 WITH beginnings AS MATERIALIZED (
   SELECT x,upper(x->>'invoice') ref,(x->>'opening')::numeric usd,(x->>'openingMxn')::numeric mxn,
    (x->>'closingRate')::numeric rate,(x->>'partial')::int prev,(x->>'lastDate')::date last_day,n
   FROM jsonb_array_elements(snap.invoices) WITH ORDINALITY t(x,n)
 ), payments AS (
   SELECT upper(p->>'invoice') ref,e.revision,(e.detail->>'date')::date day_paid,
      (p->>'amount')::numeric paid,(p->>'bookAmount')::numeric released,(p->>'before')::numeric prior,
      (p->>'after')::numeric remaining,(p->>'partial')::int installment,
      jsonb_typeof(p->'partial')='number' AND p->>'partial' ~ '^[1-9][0-9]*$'
       AND jsonb_typeof(p->'invoice')='string' AND NOT EXISTS(
         SELECT FROM unnest(ARRAY['amount','bookAmount','before','after']) k
          WHERE jsonb_typeof(p->k) IS DISTINCT FROM 'string' OR p->>k !~ '^[0-9]{1,16}([.][0-9]{1,2})?$') valid
   FROM public.rebuild_next_events e CROSS JOIN LATERAL jsonb_array_elements(e.detail#>'{payment,items}') p
   WHERE e.company_id=co AND e.fiscal_year=yr AND e.book=snap.book AND e.step='approve' AND e.kind='entry'
 ), applied AS MATERIALIZED (
   SELECT p.*,b.rate,b.prev+row_number() OVER w expected_partial,
     b.usd-sum(p.paid) OVER w due,b.mxn-sum(p.released) OVER w book_due,
     lag(p.day_paid,1,b.last_day) OVER w previous_day,lag(p.revision) OVER w previous_event
   FROM payments p LEFT JOIN beginnings b USING(ref)
   WINDOW w AS (PARTITION BY p.ref ORDER BY p.revision ROWS UNBOUNDED PRECEDING)
 ), last_payment AS (
   SELECT DISTINCT ON(ref) * FROM applied ORDER BY ref,revision DESC
 )
 SELECT coalesce(jsonb_agg(CASE WHEN l.revision IS NULL THEN b.x ELSE b.x||jsonb_build_object(
    'balance',l.due::text,'bookBalance',l.book_due::text,'partial',l.installment,'lastDate',l.day_paid) END ORDER BY b.n),'[]'),
   EXISTS(SELECT FROM applied a WHERE NOT coalesce(a.valid AND a.previous_event IS DISTINCT FROM a.revision
       AND a.installment=a.expected_partial AND a.day_paid>=a.previous_day AND extract(year FROM a.day_paid)=yr
       AND a.paid>0 AND a.released>0 AND a.prior=a.due+a.paid AND a.remaining=a.due
       AND a.due>=0 AND a.book_due>=0 AND (a.due=0)=(a.book_due=0) AND a.book_due=round(a.due*a.rate,2),false))
 INTO result,inconsistent FROM beginnings b LEFT JOIN last_payment l USING(ref);
 IF inconsistent THEN RAISE invalid_parameter_value; END IF;
 RETURN jsonb_build_object('issue',NULL,'items',result);
EXCEPTION WHEN data_exception THEN
 RETURN jsonb_build_object('issue','Revisa fechas, parcialidades y saldos de los pagos aplicados a la cartera de apertura.',
   'items','[]'::jsonb);
END $$;

CREATE FUNCTION public.rebuild_next_portfolio(co text,yr int) RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT public.rebuild_next_portfolio_state(co,yr)->'items'
$$;
CREATE FUNCTION public.rebuild_next_portfolio_issue(co text,yr int) RETURNS text LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT public.rebuild_next_portfolio_state(co,yr)->>'issue'
$$;
REVOKE ALL ON FUNCTION public.rebuild_carry_before_items(jsonb),public.rebuild_carry_data(jsonb),
 public.rebuild_carry_accounts(public.rebuild_runs,uuid,jsonb),public.rebuild_capture_carry(),
 public.rebuild_next_accounts(text,int),public.rebuild_next_source_issue(text,int),public.rebuild_next_original(text,int,text),
 public.rebuild_next_portfolio_state(text,int),public.rebuild_next_portfolio(text,int),public.rebuild_next_portfolio_issue(text,int)
 FROM PUBLIC,anon,authenticated,authenticator,service_role;
