-- Fuentes privadas para auditoría. La función Edge recibe hechos tipados, nunca
-- el XML, PDF, líneas de captura, cuentas de beneficiarios o el cuerpo del evento.
CREATE FUNCTION public.erp27_mcp_audit_journals(c text,b uuid,y int,finish int)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' SET timezone='UTC' AS $$
 WITH entries AS MATERIALIZED (
   SELECT * FROM public.erp27_mcp_journals(c,b) WHERE (yr,period)<=(y,finish)
 ), links AS MATERIALIZED (SELECT * FROM public.erp27_mcp_links(c,b)),
 items AS MATERIALIZED (SELECT m.*,j.yr,j.period,j.affects FROM public.erp27_mcp_moves(c,b) m JOIN entries j USING(jid)),
 lines AS (
   SELECT jid,jsonb_agg(jsonb_build_object('id',mid,'account',aid,'dr',public.erp27_mcp_money(dr),
     'cr',public.erp27_mcp_money(cr),'ref',public.erp27_mcp_excerpt(reference),'currency',a.currency,
     'unit',CASE WHEN a.currency='MXN' THEN NULL ELSE public.erp27_mcp_money(dr_me-cr_me) END,
     'rate',rate::text,'type',a.category,'code',a.code) ORDER BY seq,mid) lines
   FROM items JOIN public.erp27_mcp_catalog(c,b) a ON a.id=aid WHERE yr=y GROUP BY jid
 ), docs AS (
   SELECT jid,jsonb_agg(doc ORDER BY doc) refs FROM links GROUP BY jid
 ), prior AS (
   SELECT aid,sum(dr-cr) net FROM items WHERE yr<y AND affects GROUP BY aid
 ), accts AS (
   SELECT a.*,prior.net,m.role
   FROM public.erp27_mcp_catalog(c,b) a LEFT JOIN prior ON prior.aid=a.id
   LEFT JOIN LATERAL (SELECT max(key) AS role FROM public.lc_mappings m WHERE m.company_id=c AND
     m.key IN ('role:unapplied_payment','role:unapplied_receipt','clearing:payment','clearing:receipt')
     AND m.account_id=CASE WHEN b IS NULL THEN a.id ELSE
       (SELECT ra.source_id FROM public.rebuild_accounts ra WHERE ra.book_id=b AND ra.id::text=a.id) END) m ON true
 )
 SELECT jsonb_build_object(
   'journals',coalesce((SELECT jsonb_agg(jsonb_build_object('id',j.jid,'month',j.period,'date',j.day,
     'type',j.kind,'origin',j.origin,'status',j.status,'active',j.affects,'reverses',j.reverses,
     'lines',coalesce(l.lines,'[]'),'docs',coalesce(d.refs,'[]')) ORDER BY j.period,j.day,j.jid)
     FROM (SELECT * FROM entries WHERE yr=y ORDER BY period,day,jid LIMIT 12001) j
     LEFT JOIN lines l USING(jid) LEFT JOIN docs d USING(jid)),'[]'),
   'accounts',coalesce((SELECT jsonb_agg(jsonb_build_object('id',a.id,'code',a.code,'type',a.category,
     'role',a.role,'currency',a.currency,'nature',a.nature,
     'opening',public.erp27_mcp_money(a.opening+coalesce(a.net,0)*CASE WHEN a.nature='DEUDORA' THEN 1 ELSE -1 END)) ORDER BY a.id)
     FROM accts a WHERE a.postable),'[]'))
$$;

CREATE FUNCTION public.erp27_mcp_audit_vault(c text,stop_ date)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' SET timezone='UTC' AS $$
 WITH pairs AS MATERIALIZED (SELECT * FROM public.erp_rep_pares(c)),
 selected AS (
   SELECT d AS doc,t.issued,t.paid FROM public.cfdi_documents d CROSS JOIN LATERAL public.erp27_mcp_dates(d) t
   WHERE d.company_id=c AND least(t.issued,t.paid)<=stop_
   ORDER BY t.issued,d.id LIMIT 20001
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',(x.doc).id,'uuid',upper((x.doc).uuid),
   'type',(x.doc).tipo_comprobante,'date',x.issued,'paid',x.paid,'status',(x.doc).status_sat,
   'checkedAt',CASE WHEN s.status=(x.doc).status_sat THEN s.checked_at WHEN s.status IS NULL THEN (x.doc).last_sat_check_at END,
   'direction',(x.doc).direction,'foreign',(x.doc).is_foreign_no_cfdi,'method',(x.doc).metodo_pago,
   'counterparty',CASE WHEN (x.doc).direction='EMITIDO' THEN (x.doc).receptor_rfc ELSE (x.doc).emisor_rfc END,
   'currency',(x.doc).moneda,'rate',CASE WHEN NOT coalesce((x.doc).tipo_cambio_invalido,false) AND (x.doc).tipo_cambio>0
     THEN (x.doc).tipo_cambio::text END,'amount',public.erp27_mcp_money((x.doc).total),
   'related',upper((x.doc).uuid_relacionado),
   'replacements',coalesce((SELECT jsonb_agg(p.nuevo_uuid ORDER BY p.nuevo_uuid) FROM pairs p WHERE p.original_id=(x.doc).id),'[]'),
   'payments',coalesce((SELECT jsonb_agg(jsonb_build_object('invoice',left(p.invoice,80),'date',p.paid_on,
      'part',p.partial_no,'amount',p.paid,'unit',p.unit,'currency',p.payment_unit,'rate',p.payment_rate,'source',p.payment_source) ORDER BY p.ordinality)
      FROM public.erp27_mcp_payment_details(x.doc) WITH ORDINALITY p),'[]')) ORDER BY x.issued,(x.doc).id),'[]')
 FROM selected x LEFT JOIN LATERAL (
   SELECT h.status,h.checked_at FROM public.sat_checks h WHERE h.company_id=c AND h.doc=(x.doc).id
     AND h.uuid=upper((x.doc).uuid) ORDER BY h.checked_at DESC,h.id DESC LIMIT 1
 ) s ON true
$$;

CREATE FUNCTION public.erp27_mcp_audit_banks(c text,b uuid,begin_ date,end_ date)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' SET timezone='UTC' AS $$
 WITH link AS (SELECT * FROM public.lc_links WHERE company_id=c AND active AND revoked_at IS NULL),
 catalog AS (
   SELECT jsonb_build_object('bankId',i->>'bankId','currency',i->>'currency','accountId',
     CASE WHEN b IS NULL THEN m.account_id ELSE a.id::text END) item
   FROM public.erp27_bank_catalogs cat JOIN link ON link.org_id=cat.org_id
   CROSS JOIN LATERAL jsonb_array_elements(cat.accounts) i
   LEFT JOIN public.lc_mappings m ON m.company_id=c AND m.key='bank:'||(i->>'bankId')
   LEFT JOIN public.rebuild_accounts a ON a.book_id=b AND a.bank_id::text=i->>'bankId'
   WHERE cat.company_id=c
 ), latest AS MATERIALIZED (
   SELECT DISTINCT ON (e.statement_id) e AS doc FROM public.erp27_bank_evidence e JOIN link l
     ON e.payload->>'org'=l.org_id::text AND e.starts>=l.cutoff
   WHERE e.company_id=c ORDER BY e.statement_id,e.version DESC
 ), statements AS MATERIALIZED (
   SELECT doc,((doc).payload->>'status'='verified' AND public.erp27_mcp_document_current(doc)) certified
   FROM latest WHERE (doc).starts<=end_ AND (doc).ends>=begin_
 ), bank_lines AS (
   SELECT (s.doc).statement_id sid,(s.doc).version v,(s.doc).account_id acc,(s.doc).payload->>'currency' cur,
     (s.doc).payload->>'bankId' bank,r.*
   FROM statements s CROSS JOIN LATERAL public.erp27_mcp_bank_rows(s.doc,b,begin_,end_) r
   WHERE s.certified ORDER BY r.value_date,r.source_id LIMIT 15001
 )
 SELECT jsonb_build_object('banks',coalesce((SELECT jsonb_agg(item ORDER BY item->>'bankId') FROM catalog),'[]'),
   'cutoff',(SELECT cutoff FROM link),'paused',(SELECT source_paused FROM link),
   'statements',coalesce((SELECT jsonb_agg(jsonb_build_object('bankId',(doc).payload->>'bankId','statementId',(doc).statement_id,
     'version',(doc).version,'start',(doc).starts,'end',(doc).ends,'verified',certified,
     'currency',(doc).payload->>'currency','closing',(doc).payload->>'closing') ORDER BY (doc).statement_id) FROM statements),'[]'),
   'bankLines',coalesce((SELECT jsonb_agg(jsonb_build_object('bankId',bank,'statementId',sid,'version',v,'accountId',acc,
     'currency',cur,'sourceId',source_id,'lineId',local_id,'date',value_date,'settled',settlement_date,
     'amount',public.erp27_mcp_money(amount),'applied',public.erp27_mcp_money(nominal_applied),
     'posted',public.erp27_mcp_money(nominal_posted),'reserved',public.erp27_mcp_money(nominal_reserved),'journals',journals)
     ORDER BY value_date,source_id) FROM bank_lines),'[]'))
$$;

CREATE FUNCTION public.erp27_mcp_audit_sources(c text,b uuid,args jsonb,fiscal boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $$
DECLARE
 y int:=(args->>'year')::int; lo int:=(args->>'fromPeriod')::int; hi int:=(args->>'toPeriod')::int;
 begin_ date:=make_date(y,least(lo,12),1); end_ date:=(make_date(y,least(hi,12),1)+interval '1 month -1 day')::date;
 sources jsonb; events jsonb; cuts jsonb; evidence jsonb; scope_ jsonb:=args->'rules';
 wants_vault boolean:=scope_ IS NULL OR scope_ ?| ARRAY['H02','H03','H04','H07','H11'];
 wants_banks boolean:=scope_ IS NULL OR scope_ ?| ARRAY['H01','H05','H06'];
 wants_events boolean:=scope_ IS NULL OR scope_ ?| ARRAY['H07','H09'];
 wants_journals boolean:=scope_ IS NULL OR scope_ ?| ARRAY['H01','H02','H03','H04','H06','H07','H08','H09','H11','H12'];
 wants_cuts boolean:=scope_ IS NULL OR scope_?'H10'; wants_tax boolean:=scope_ IS NULL OR scope_?'H12';
BEGIN
 -- El corte siempre identifica la referencia completa, incluso cuando
 -- la selección de reglas permite omitir una matriz de cálculo.
 sources:=CASE WHEN wants_journals THEN public.erp27_mcp_audit_journals(c,b,y,hi)
    ELSE '{"journals":[],"accounts":[]}'::jsonb END;
 sources:=sources||jsonb_build_object('paused',(SELECT l.source_paused FROM public.lc_links l
    WHERE l.company_id=c AND l.active AND l.revoked_at IS NULL));
 IF lo<=12 THEN
   IF wants_banks THEN sources:=sources||public.erp27_mcp_audit_banks(c,b,begin_,end_); END IF;
   IF wants_events THEN
   WITH current_events AS (
     SELECT p.*,row_number() OVER(PARTITION BY p.source,CASE WHEN p.source LIKE 'opening:%' AND
       p.kind IN ('receipt','payment') THEN 'opening' ELSE p.kind END ORDER BY p.version DESC,p.id) seq
     FROM public.lc_proposals p WHERE p.company_id=c AND p.status<>'superseded'
   )
   SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'kind',p.kind,'version',p.version::text,'current',p.seq=1,
      'date',p.data->>'date','paymentDate',p.data->>'paymentOn','journalId',p.poliza_id,'status',p.status,
      'outsidePeriod',b IS NOT NULL OR EXISTS (SELECT FROM public.polizas j WHERE j.company_id=c AND j.id=p.poliza_id AND (j.ejercicio<>y OR j.periodo>hi)),
      'uuid',upper(p.data->>'uuid'),'amount',p.data->>'amount','rate',p.data->>'rate','currency',p.data->>'currency',
      'xml',CASE WHEN p.kind='rep' THEN public.erp27_mcp_rep_fx(q) END) ORDER BY p.id),'[]') INTO events
     FROM (SELECT * FROM current_events WHERE data->>'date' BETWEEN begin_::text AND end_::text
       ORDER BY id LIMIT 15001) p JOIN public.lc_proposals q ON q.id=p.id AND q.company_id=c;
   END IF;
   IF wants_cuts AND b IS NULL AND NOT args?'accountId' THEN
     SELECT jsonb_agg(public.lc_monthly_result(l,(make_date(y,m,1)+interval '1 month -1 day')::date) ORDER BY m)
       INTO cuts FROM public.lc_links l CROSS JOIN generate_series(lo,least(hi,12)) m
       WHERE l.company_id=c AND l.active AND l.revoked_at IS NULL;
   END IF;
   IF wants_tax AND fiscal AND b IS NULL AND NOT args?'accountId' THEN
     SELECT coalesce(jsonb_agg(jsonb_build_object('id',f.id,'month',f.month%100,'kind',f.payload->>'kind',
       'folio',public.erp27_mcp_hash(f.payload->>'folio'),'filedOn',f.payload->>'filedOn','paidOn',f.payload->>'paidOn',
       'concepts',coalesce((SELECT jsonb_agg(jsonb_build_object('code',x->>'code','cents',x->>'cents','favor',x->>'favor'))
         FROM jsonb_array_elements(f.payload->'concepts') x WHERE x->>'code' IN ('IVA-RET','IVA','ISR-RET')),'[]'))
       ORDER BY f.month,f.id),'[]') INTO evidence FROM public.fiscal_evidence f
       JOIN public.companies co ON f.company_id=co.id
       WHERE f.company_id=c AND f.target IS NULL AND f.month BETWEEN y*100+lo AND y*100+least(hi,12)
         AND f.payload->>'rfc'=upper(trim(co.rfc)) AND f.payload->>'id'=f.id::text AND f.payload->>'hash'=f.digest
         AND encode(sha256(f.pdf),'hex')=f.digest AND NOT EXISTS (SELECT FROM public.fiscal_evidence n
           WHERE n.company_id=c AND n.target IS NULL AND n.payload->>'replaces'=f.id::text);
   END IF;
 END IF;
 sources:=sources||jsonb_build_object('documents',CASE WHEN wants_vault THEN public.erp27_mcp_audit_vault(c,end_) ELSE '[]'::jsonb END,
   'events',coalesce(events,'[]'),'cuts',coalesce(cuts,'[]'),'fiscal',evidence,'fiscalAllowed',fiscal);
 IF jsonb_array_length(sources->'documents')>20000 OR jsonb_array_length(sources->'journals')>12000
   OR jsonb_array_length(sources->'events')>15000 OR jsonb_array_length(sources->'bankLines')>15000
   OR pg_column_size(sources)>24000000 THEN RAISE EXCEPTION 'MCP_NARROW'; END IF;
 RETURN sources;
END $$;

REVOKE ALL ON FUNCTION public.erp27_mcp_audit_journals(text,uuid,int,int) FROM PUBLIC,anon,authenticated,service_role,authenticator;
REVOKE ALL ON FUNCTION public.erp27_mcp_audit_vault(text,date) FROM PUBLIC,anon,authenticated,service_role,authenticator;
REVOKE ALL ON FUNCTION public.erp27_mcp_audit_banks(text,uuid,date,date) FROM PUBLIC,anon,authenticated,service_role,authenticator;
REVOKE ALL ON FUNCTION public.erp27_mcp_audit_sources(text,uuid,jsonb,boolean) FROM PUBLIC,anon,authenticated,service_role,authenticator;
