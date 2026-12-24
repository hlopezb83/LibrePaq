-- La transferencia puede exceder el saldo sólo por una comisión soportada.
-- Los selectores muestran el importe bruto. El plan de cada aplicación decide
-- cuánto se imputa al proveedor con el saldo real y los datos del banco.
CREATE OR REPLACE FUNCTION public.rebuild_foreign_candidates(r public.rebuild_runs,bk uuid,doc public.cfdi_documents,
 state jsonb,chosen text) RETURNS SETOF jsonb LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $$
DECLARE b uuid; selected uuid;
BEGIN
 SELECT id INTO b FROM public.rebuild_books WHERE run_id=r.id AND kind='draft';
 IF b IS NULL THEN RETURN; END IF;
 IF chosen IS NOT NULL THEN
   SELECT o.statement_id INTO selected FROM public.rebuild_bridge_origins o WHERE o.book_id=b AND o.line_id::text=chosen;
   IF NOT FOUND THEN RETURN; END IF;
 END IF;
 RETURN QUERY
 WITH docs AS MATERIALIZED (
   SELECT e.statement_id,e.version,e.source_account,e.account_id,e.payload->>'support' AS support,src.value
   FROM public.rebuild_bridge_candidates(b,selected) e
   CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN e.reason IS NULL THEN e.payload->'lines' END) src
   WHERE e.reason IS NULL
 )
 SELECT jsonb_build_object('line',l.id,'clearing',c.source_id,'account',a.id,'accountCurrency',a.currency,'journal',j.source_id,
   'statement',o.statement_id,'version',o.version,'support',l.evidence,'date',l.value_date,'currency',bank.currency,
   'nominal',p.nominal::text,'rate',p.rate::text,'mxn',p.mxn::text,
   'label',concat_ws(' · ',bank.bank_source->>'bank','•••• '||(bank.bank_source->>'last4'),l.value_date,
      l.amount::text||' '||bank.currency,'Folio '||(j.original->>'folio'),a.code,
      left(coalesce(evidence.value->>'reference',''),60),left(coalesce(evidence.value->>'description',''),80)))
 FROM public.rebuild_cash_lines l
 JOIN public.rebuild_bridge_origins o ON o.book_id=b AND o.line_id=l.id
 JOIN public.rebuild_accounts bank ON bank.book_id=b AND bank.id=l.account_id
 JOIN public.rebuild_parts p ON p.book_id=b AND p.line_id=l.id
 JOIN public.rebuild_groups g ON g.book_id=b AND g.proposal=p.proposal AND g.status='approved'
 JOIN public.rebuild_lines m ON m.book_id=bk AND m.source_id=CASE WHEN bk=b THEN 'part:'||p.id ELSE p.movement END
 JOIN public.rebuild_accounts active ON active.book_id=bk AND active.id=m.account_id
 JOIN public.rebuild_journals j ON j.book_id=bk AND j.source_id=m.journal_id
 JOIN public.rebuild_lines c ON c.book_id=bk AND c.journal_id=j.source_id AND c.source_id<>m.source_id
 JOIN public.rebuild_accounts a ON a.book_id=bk AND a.id=c.account_id
 JOIN public.lc_mappings mapping ON mapping.company_id=r.company_id AND mapping.account_id=a.source_id AND
   mapping.key='role:unapplied_payment'
 JOIN docs evidence ON evidence.statement_id=o.statement_id AND evidence.version=o.version
   AND evidence.account_id=l.account_id AND evidence.source_account=o.source_account AND evidence.value->>'id'=o.source_id::text
 WHERE l.book_id=b AND l.value_date>=(state->>'lastDate')::date AND extract(year FROM l.value_date)=r.fiscal_year
   AND (chosen IS NULL OR l.id::text=chosen) AND l.amount<0 AND bank.currency IN ('USD','MXN')
   AND (chosen IS NULL OR state->'includesFee'='true' OR bank.currency<>doc.moneda OR abs(l.amount)<=(state->>'balance')::numeric)
   AND p.nominal=abs(l.amount) AND p.nominal=round(p.nominal,2) AND p.nominal<=9999999999999.99
   AND p.rate>0 AND p.rate<=999999 AND p.rate=round(p.rate,8) AND (bank.currency='USD' OR p.rate=1)
   AND p.mxn>0 AND p.mxn<=9999999999999.99 AND p.mxn=round(p.nominal*p.rate,2)
   AND l.evidence=evidence.support AND (evidence.value->>'amount')::numeric=l.amount
   AND evidence.value->>'date'=l.value_date::text
   AND m.debit-m.credit=sign(l.amount)*p.mxn AND c.credit-c.debit=m.debit-m.credit
   AND active.is_bank AND active.postable AND active.currency=bank.currency
   AND ((bk=b AND m.account_id=l.account_id AND m.allocation_id=p.id) OR (bk<>b AND active.source_id=o.source_account))
   AND j.original->>'review_status'='APROBADA' AND (j.original->>'fecha')::timestamptz::date=l.value_date
   AND j.period=extract(month FROM l.value_date)
   AND nullif(btrim(j.original->>'cfdi_uuid'),'') IS NULL AND nullif(btrim(c.original->>'cfdi_uuid'),'') IS NULL
   AND nullif(btrim(m.original->>'cfdi_uuid'),'') IS NULL
   AND NOT EXISTS(SELECT FROM public.rebuild_lines other WHERE other.book_id=bk AND other.journal_id=j.source_id
        AND other.source_id NOT IN (m.source_id,c.source_id))
   AND a.postable AND NOT a.is_bank AND a.currency IN ('MXN',bank.currency)
   AND a.nature='DEUDORA'
   AND a.sat_group !~ '^(10[125]|11[389]|201|20[89]|216)([.]|$)' AND a.code !~ '^(10[125]|11[389]|201|20[89]|216)([-.]|$)'
   AND EXISTS(SELECT FROM jsonb_array_elements(r.source_catalog->'accounts') s WHERE s->>'id'=a.source_id
      AND s->>'type'='ACTIVO')
   AND ((a.currency='MXN' AND coalesce((c.original->>'cargo_me')::numeric,0)=0 AND coalesce((c.original->>'abono_me')::numeric,0)=0)
       OR (a.currency='USD' AND (c.original->>'tipo_cambio')::numeric=p.rate
          AND coalesce((c.original->>'abono_me')::numeric,0)-coalesce((c.original->>'cargo_me')::numeric,0)=l.amount))
   AND NOT EXISTS(SELECT FROM public.lc_mappings other WHERE other.company_id=r.company_id AND other.account_id=a.source_id
      AND other.key<>mapping.key AND other.key ~ '^(bank|party|cash|clearing|role):')
   AND NOT EXISTS(SELECT FROM public.rebuild_post_events used WHERE used.run_id=r.id AND used.step='approve'
      AND used.detail#>>'{settlement,line}'=l.id::text);
END $$;

CREATE OR REPLACE FUNCTION public.rebuild_foreign_plan(r public.rebuild_runs,bk uuid,choice jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $$
DECLARE
 d public.cfdi_documents; state jsonb; bank jsonb; alloc jsonb; lines jsonb; clearing jsonb; supplier jsonb;
 amount numeric; historical numeric; rate numeric; paid numeric; gain numeric; nominal numeric;
 equivalence numeric; pesos numeric; dollars numeric; target uuid; dt date; settlement jsonb;
 accounts jsonb; fee jsonb; principal numeric; principal_mxn numeric;
BEGIN
 IF jsonb_typeof(choice) IS DISTINCT FROM 'object' OR choice-ARRAY['id','line','clearing','applied','fee']<>'{}'
   OR jsonb_typeof(choice->'id') IS DISTINCT FROM 'string' OR jsonb_typeof(choice->'line') IS DISTINCT FROM 'string'
   OR jsonb_typeof(choice->'clearing') IS DISTINCT FROM 'string' OR jsonb_typeof(choice->'applied') IS DISTINCT FROM 'string'
   OR choice->>'applied' !~ '^[0-9]{1,13}([.][0-9]{1,2})?$' THEN RAISE invalid_parameter_value; END IF;
 SELECT * INTO d FROM public.cfdi_documents WHERE company_id=r.company_id AND id=choice->>'id';
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 state:=public.rebuild_foreign_state(r,bk,d);
 amount:=(choice->>'applied')::numeric;
 alloc:=public.rebuild_allocation(state,amount);
 historical:=(alloc#>>'{1,mxn}')::numeric;
 rate:=(state#>>'{detail,rate}')::numeric;
 IF historical IS DISTINCT FROM round(amount*rate,2) OR historical IS DISTINCT FROM (alloc#>>'{0,mxn}')::numeric
   OR historical>(state->>'bookBalance')::numeric OR (historical=(state->>'bookBalance')::numeric)<>(amount=(state->>'balance')::numeric) THEN
   RAISE EXCEPTION 'Revisa el redondeo de la parcialidad histórica antes de aplicarla.' USING ERRCODE='22023';
 END IF;
 SELECT jsonb_agg(v)->0 INTO bank FROM public.rebuild_foreign_candidates(r,bk,d,
     state||jsonb_build_object('includesFee',choice ? 'fee'),choice->>'line') v
    WHERE v->'clearing'=choice->'clearing' HAVING count(*)=1;
 IF bank IS NULL THEN
   RAISE EXCEPTION 'Verifica la salida conciliada, la fecha, el estado vigente y la cuenta de pagos por identificar.'
     USING ERRCODE='22023';
 END IF;
 nominal:=(bank->>'nominal')::numeric; paid:=(bank->>'mxn')::numeric; dt:=(bank->>'date')::date;
 -- La transitoria cancela la salida total incluyendo la comisión. Para la
 -- equivalencia y la diferencia cambiaria sólo importa lo recibido por el proveedor.
 principal:=nominal; principal_mxn:=paid;
 IF choice ? 'fee' THEN
   -- Proyectar sólo los auxiliares necesarios con las identidades de B o C.
   -- Evita volver a materializar los movimientos del año al preparar un pago.
   SELECT jsonb_agg(jsonb_build_object('id',a.id,'company_id',r.company_id,'code',a.code,
     'sat_group_code',a.sat_group,'nature',a.nature,'currency',a.currency,'type',s->'type','is_affectable',a.postable))
   INTO accounts FROM public.rebuild_accounts a JOIN jsonb_array_elements(r.source_catalog->'accounts') s
     ON s->>'id'=a.source_id WHERE a.book_id=bk AND NOT a.is_bank AND a.code IN ('601-01-005','119-01-001');
   fee:=public.rebuild_payment_fee(r.company_id,dt,choice->'fee',bank->>'currency',
     (bank->>'rate')::numeric,nominal,accounts);
   principal:=(fee->>'principal')::numeric; principal_mxn:=(fee->>'principalMxn')::numeric;
   IF principal IS NULL OR principal_mxn IS NULL OR fee->>'status' IS DISTINCT FROM 'pending'
       OR principal_mxn+(fee->>'amountMxn')::numeric+(fee->>'vatMxn')::numeric IS DISTINCT FROM paid
       OR principal+(fee->>'amount')::numeric+(fee->>'vat')::numeric IS DISTINCT FROM nominal
       OR fee->'document'=state->'invoiceSupport' THEN
     RAISE EXCEPTION 'Revisa la comisión, su soporte y la distribución exacta del egreso.' USING ERRCODE='22023'; END IF;
 END IF;
 IF bank->>'currency'=d.moneda THEN
   IF principal<>amount THEN
     IF fee IS NULL THEN RAISE EXCEPTION 'En la misma moneda se debe aplicar el importe íntegro de la transferencia.'
       USING ERRCODE='22023'; END IF;
     RAISE EXCEPTION 'En la misma moneda aplica al proveedor el total menos la comisión y su IVA documentados.' USING ERRCODE='22023';
   END IF;
 ELSE
   -- El revisor contrasta las dos cantidades contra el desglose del soporte.
   -- La equivalencia del pago no sustituye el tipo de cambio contable del banco.
   pesos:=CASE WHEN d.moneda='MXN' THEN amount ELSE principal END;
   dollars:=CASE WHEN d.moneda='USD' THEN amount ELSE principal END;
   equivalence:=round(pesos/dollars,12);
   IF equivalence<=0 OR equivalence>999999 OR round(equivalence*dollars,2)<>pesos THEN
     RAISE EXCEPTION 'Revisa la equivalencia en pesos por dólar y el desglose de la transferencia.' USING ERRCODE='22023';
   END IF;
 END IF;
 clearing:=jsonb_build_object('account',bank->'account','debit','0','credit',paid::text);
 IF bank->>'accountCurrency'='USD' THEN
   clearing:=clearing||jsonb_build_object('nominal',nominal::text,'rate',bank->'rate');
 END IF;
 supplier:=jsonb_build_object('account',alloc#>'{1,account}','debit',historical::text,'credit','0');
 IF d.moneda='USD' THEN supplier:=supplier||jsonb_build_object('nominal',amount::text,'rate',rate::text); END IF;
 lines:=jsonb_build_array(clearing,supplier);
 gain:=historical-principal_mxn;
 IF gain<>0 THEN
   SELECT a.id INTO target FROM public.rebuild_accounts a JOIN LATERAL jsonb_array_elements(r.source_catalog->'accounts') x
      ON x->>'id'=a.source_id
   WHERE a.book_id=bk AND a.postable AND NOT a.is_bank AND a.currency='MXN'
     AND a.code=CASE WHEN gain>0 THEN '702-01-001' ELSE '701-01-001' END
     AND a.sat_group=CASE WHEN gain>0 THEN '702.01' ELSE '701.01' END
     AND x->>'type'=CASE WHEN gain>0 THEN 'INGRESOS' ELSE 'GASTOS' END
     AND a.nature=CASE WHEN gain>0 THEN 'ACREEDORA' ELSE 'DEUDORA' END;
   IF target IS NULL THEN
     RAISE EXCEPTION 'Verifica el auxiliar de utilidad o pérdida cambiaria.' USING ERRCODE='22023';
   END IF;
   lines:=lines||jsonb_build_array(jsonb_build_object('account',target,
      'debit',greatest(-gain,0)::text,'credit',greatest(gain,0)::text));
 END IF;
 IF fee IS NOT NULL THEN
   lines:=lines||jsonb_build_array(jsonb_build_object('account',fee->'expense',
     'debit',fee->'amountMxn','credit','0'));
   IF (fee->>'vatMxn')::numeric>0 THEN
     lines:=lines||jsonb_build_array(jsonb_build_object('account',fee->'vatAccount',
       'debit',fee->'vatMxn','credit','0'));
   END IF;
 END IF;
 IF EXISTS(SELECT FROM jsonb_array_elements(lines) l HAVING count(*)<>count(DISTINCT l->>'account')
   OR sum((l->>'debit')::numeric)<>sum((l->>'credit')::numeric)) THEN RAISE invalid_parameter_value; END IF;
 settlement:=jsonb_build_object('kind','foreign','invoice',d.uuid,'amount',amount::text,'bookAmount',historical::text,
   'before',state->'balance','after',((state->>'balance')::numeric-amount)::text,'line',bank->'line',
   'clearing',bank->'clearing','statement',bank->'statement','support',bank->'support','label',bank->'label',
   'journal',bank->'journal','version',bank->'version','paidMxn',paid::text,'fx',gain::text,
   'bankCurrency',bank->'currency','bankRate',bank->'rate','bankAmount',nominal::text,
   'reviewVersion',state->'reviewVersion','invoiceSupport',state->'invoiceSupport');
 IF fee IS NOT NULL THEN settlement:=settlement||jsonb_build_object('fee',fee); END IF;
 IF equivalence IS NOT NULL THEN settlement:=settlement||jsonb_build_object('equivalence',equivalence::text); END IF;
 RETURN jsonb_build_object('date',dt,'period',extract(month FROM dt)::int,'currency',d.moneda,
   'rate',rate::text,'lines',lines,'settlement',settlement,
   'invoiceSource',jsonb_set(state#>'{detail,source}','{decision}',state->'decision'));
END $$;

-- La RPC 39 bloquea el expediente por empresa durante cada decisión, vuelve
-- a calcular el plan al aprobar y devuelve primero los acuses de reintentos.
-- Su prueba principal se recibe por separado de choice, una vez por evento.
CREATE FUNCTION public.rebuild_foreign_fee_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE co text; fee jsonb:=NEW.detail#>'{settlement,fee}';
BEGIN
 SELECT company_id INTO STRICT co FROM public.rebuild_runs WHERE id=NEW.run_id;
 IF public.rebuild_fee_used(co,NEW.evidence,true) OR (fee IS NOT NULL AND (
    NEW.evidence::text=fee->>'document' OR public.rebuild_fee_used(co,(fee->>'document')::uuid,false))) THEN
   RAISE EXCEPTION 'La comisión necesita un soporte propio, distinto del pago y de otros asientos.'
     USING ERRCODE='22023'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.rebuild_foreign_fee_guard() FROM PUBLIC,anon,authenticated,authenticator,service_role;
CREATE TRIGGER rebuild_foreign_fee_proof BEFORE INSERT ON public.rebuild_post_events
 FOR EACH ROW WHEN (NEW.step IN ('prepare','review','approve')) EXECUTE FUNCTION public.rebuild_foreign_fee_guard();

CREATE UNIQUE INDEX rebuild_foreign_fee_once ON public.rebuild_post_events
 ((detail#>>'{settlement,fee,document}')) WHERE step='approve' AND detail#>>'{settlement,fee,document}' IS NOT NULL;

-- Los dictámenes de la invoice y de la comisión son independientes. No liberar
-- un cierre porque el del proveedor se resolvió. El soporte puede sustituirse
-- conservando las versiones y el acuse original, sin heredar validación.
ALTER FUNCTION public.rebuild_tax_alerts(public.rebuild_runs) RENAME TO rebuild_tax_alerts_before_fees;
REVOKE ALL ON FUNCTION public.rebuild_tax_alerts_before_fees(public.rebuild_runs)
 FROM PUBLIC,anon,authenticated,authenticator,service_role;
CREATE FUNCTION public.rebuild_tax_alerts(r public.rebuild_runs) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE alerts jsonb:=public.rebuild_tax_alerts_before_fees(r); docs jsonb; missing boolean;
BEGIN
 IF NOT EXISTS(SELECT FROM public.rebuild_post_events e WHERE e.run_id=r.id AND e.step='approve'
     AND e.detail#>'{settlement,fee}' IS NOT NULL) THEN RETURN alerts; END IF;
 docs:=public.rebuild_documents(r.company_id,r.fiscal_year);
 SELECT EXISTS(SELECT FROM public.rebuild_post_events e WHERE e.run_id=r.id AND e.step='approve'
     AND e.detail#>'{settlement,fee}' IS NOT NULL AND NOT EXISTS(SELECT FROM jsonb_array_elements(docs) d
       WHERE d->'id'=e.detail#>'{settlement,fee,document}' AND d->'digest'=e.detail#>'{settlement,fee,digest}'
         AND d->>'kind'='support' AND (d->>'month')::int=r.fiscal_year*100+(e.detail->>'period')::int))
 INTO missing;
 IF missing THEN alerts:=alerts||'["Cambió el soporte de una comisión bancaria aprobada. Revisa la sustitución con el despacho."]'; END IF;
 RETURN alerts||'["El despacho debe revisar el tratamiento fiscal de las comisiones bancarias antes de cerrar o recuperar el ejercicio."]';
END $$;
REVOKE ALL ON FUNCTION public.rebuild_tax_alerts(public.rebuild_runs) FROM PUBLIC,anon,authenticated,authenticator,service_role;
