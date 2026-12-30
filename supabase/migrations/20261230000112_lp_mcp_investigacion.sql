-- Proyecciones de investigación, con filtros previos al corte de página.
CREATE FUNCTION public.erp27_mcp_money(v numeric) RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
 SELECT round(v,2)::text
$$;

CREATE FUNCTION public.erp27_mcp_find_journals(c text, b uuid, args jsonb, off_ int, n int)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' SET timezone='UTC' AS $$
 WITH scope AS MATERIALIZED (
   SELECT * FROM public.erp27_mcp_journals(c,b) WHERE yr=(args->>'year')::int
     AND period BETWEEN (args->>'fromPeriod')::int AND (args->>'toPeriod')::int
 ), selected AS MATERIALIZED (
   SELECT * FROM public.erp27_mcp_accounts_in(c,b,args->>'accountId',coalesce((args->>'includeDescendants')::boolean,false))
 ), lines AS MATERIALIZED (
   SELECT m.*,s.id IS NOT NULL hit FROM public.erp27_mcp_moves(c,b) m JOIN scope j USING(jid)
   LEFT JOIN selected s ON s.id=m.aid
 ), sums AS (
   SELECT jid,sum(dr) dr,sum(cr) cr,sum(dr) FILTER(WHERE hit) selected_dr,sum(cr) FILTER(WHERE hit) selected_cr,
     count(*) FILTER(WHERE hit) selected_lines, count(*) line_count,
     bool_or(strpos(lower(reference),lower(args->>'reference'))>0) ref,
     bool_or(strpos(lower(memo),lower(args->>'text'))>0) memo_hit FROM lines GROUP BY jid
 ), links AS MATERIALIZED (SELECT * FROM public.erp27_mcp_links(c,b)),
 docs AS (SELECT jid,count(*) doc_count,bool_or(doc=upper(args->>'uuid')) doc_hit FROM links GROUP BY jid),
 filtered AS MATERIALIZED (
   SELECT j.*,s.dr,s.cr,s.selected_dr,s.selected_cr,s.selected_lines,s.line_count,coalesce(d.doc_count,0) doc_count
   FROM scope j LEFT JOIN sums s USING(jid) LEFT JOIN docs d USING(jid)
   WHERE (NOT args?'journalId' OR j.jid=args->>'journalId')
    AND (NOT args?'folio' OR j.number_=(args->>'folio')::int)
    AND (NOT args?'type' OR j.kind=args->>'type')
    AND (NOT args?'origin' OR j.origin=args->>'origin')
    AND (NOT args?'status' OR j.status=args->>'status')
    AND (NOT args?'text' OR strpos(lower(j.memo),lower(args->>'text'))>0 OR s.memo_hit)
    AND (NOT args?'reference' OR s.ref)
    AND (NOT args?'uuid' OR d.doc_hit)
    AND (NOT args?'accountId' OR s.selected_lines>0)
    AND (NOT args?'minAmount' OR s.dr>=(args->>'minAmount')::numeric)
    AND (NOT args?'maxAmount' OR s.dr<=(args->>'maxAmount')::numeric)
    AND (NOT args?'linked' OR (d.doc_count IS NOT NULL)=(args->>'linked'='yes'))
 ), items AS MATERIALIZED (
   SELECT f.*,l.mid,l.aid,l.reference,l.dr line_dr,l.cr line_cr,l.doc line_doc,l.seq
   FROM filtered f LEFT JOIN lines l ON args?'journalId' AND l.jid=f.jid AND l.hit
 ), page AS (
   SELECT * FROM items ORDER BY yr,period,day,kind,number_,jid,seq,mid OFFSET off_ LIMIT n
 )
 SELECT jsonb_build_object('source','journals','dateBasis','posting','universe',(SELECT count(*) FROM scope),
   'level',CASE WHEN args?'journalId' THEN 'line' ELSE 'journal' END,
   'matchedCount',(SELECT count(*) FROM items),
   'totals',(SELECT jsonb_build_object('journals',count(*),'debit',public.erp27_mcp_money(coalesce(sum(dr),0)),
     'credit',public.erp27_mcp_money(coalesce(sum(cr),0)),'accountDebit',public.erp27_mcp_money(coalesce(sum(selected_dr),0)),
     'accountCredit',public.erp27_mcp_money(coalesce(sum(selected_cr),0))) FROM filtered),
   'rows',coalesce((SELECT jsonb_agg(jsonb_build_object(
      'journalId',j.jid,'type',j.kind,'folio',j.number_,'date',j.day,'year',j.yr,'month',j.period,
      'concept',public.erp27_mcp_excerpt(j.memo),'origin',j.origin,'status',j.status,'affectsBalance',j.affects,
      'reverses',j.reverses,'reversed',EXISTS(SELECT FROM public.erp27_mcp_journals(c,b) v WHERE v.reverses=j.jid),
      'debit',public.erp27_mcp_money(j.dr),'credit',public.erp27_mcp_money(j.cr),
      'accountDebit',public.erp27_mcp_money(j.selected_dr),'accountCredit',public.erp27_mcp_money(j.selected_cr),
      'lineCount',j.line_count,'selectedLines',j.selected_lines,'documentCount',j.doc_count,
      'documents',coalesce((SELECT jsonb_agg(jsonb_build_object('uuid',d.doc,'via',d.via) ORDER BY d.doc)
        FROM (SELECT doc,via FROM links WHERE jid=j.jid ORDER BY doc LIMIT 20) d),'[]'),
      'line',CASE WHEN j.mid IS NOT NULL THEN jsonb_build_object('movementId',j.mid,'accountId',j.aid,
        'reference',public.erp27_mcp_excerpt(j.reference),'debit',public.erp27_mcp_money(j.line_dr),
        'credit',public.erp27_mcp_money(j.line_cr),'uuid',j.line_doc) END
   ) ORDER BY j.yr,j.period,j.day,j.kind,j.number_,j.jid,j.seq,j.mid) FROM page j),'[]'))
$$;

-- La fecha de emisión no depende del pago. erp_cfdi_day conserva las fechas civiles
-- de Bóveda, incluida nómina. Los REP sin pago acreditado no entran al filtro de cobro.
CREATE FUNCTION public.erp27_mcp_dates(d public.cfdi_documents)
RETURNS TABLE(issued date,paid date,vault date) LANGUAGE plpgsql STABLE SET search_path='' AS $$
BEGIN
 issued:=public.erp_cfdi_day('I',NULL,d.fecha,NULL);
 IF d.tipo_comprobante IN ('P','N') THEN
   paid:=public.erp_cfdi_day(d.tipo_comprobante,d.fecha_pago,NULL,d.xml_raw);
 END IF;
 vault:=coalesce(paid,issued);
 RETURN NEXT;
EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
 paid:=NULL; vault:=issued; RETURN NEXT;
END $$;

CREATE FUNCTION public.erp27_mcp_find_docs(c text, b uuid, args jsonb, off_ int, n int)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' SET timezone='UTC' AS $$
 WITH links AS MATERIALIZED (SELECT * FROM public.erp27_mcp_links(c,b)),
 reversed AS (
   SELECT public.lc_reversed_foreign(c,ARRAY(SELECT id FROM public.cfdi_documents
     WHERE company_id=c AND is_foreign_no_cfdi AND uuid LIKE 'EXT-LC-%')) ids
 ), pairs AS MATERIALIZED (SELECT * FROM public.erp_rep_pares(c)),
 base AS (
   SELECT d.id,upper(d.uuid) uuid,d.serie,d.folio,d.direction,d.tipo_comprobante kind,
      d.moneda currency,d.tipo_cambio rate,d.tipo_cambio_invalido invalid,d.metodo_pago method,d.total,
      d.emisor_rfc issuer,d.receptor_rfc recipient,d.emisor_nombre seller,d.receptor_nombre buyer,
      d.concepto_principal memo,d.is_foreign_no_cfdi foreign_doc,
      CASE WHEN d.status_sat IN ('VIGENTE','CANCELADO') THEN d.status_sat ELSE 'DESCONOCIDO' END status,
      dates.*,CASE args->>'dateBasis' WHEN 'issued' THEN dates.issued WHEN 'paid' THEN dates.paid ELSE dates.vault END AS day,
      coalesce(l.cnt,0) cnt,l.journal_match,
      coalesce(d.status_sat,'')<>'CANCELADO' AND NOT coalesce(d.tipo_cambio_invalido,false)
       AND NOT (d.is_foreign_no_cfdi AND d.uuid LIKE 'EXT-LC-%' AND d.id=ANY((SELECT ids FROM reversed)::text[]))
       AND l.cnt IS NULL AND d.tipo_comprobante<>'T' AND NOT (d.tipo_comprobante='N' AND d.direction='RECIBIDO')
       AND NOT EXISTS(SELECT FROM pairs s WHERE s.original_id=d.id)
       AND (round(coalesce(d.total,0),2)>0 OR round(coalesce(d.subtotal,0),2)>
         CASE WHEN d.tipo_comprobante='P' THEN 0 ELSE round(coalesce(d.descuento,0),2) END) pending
   FROM public.cfdi_documents d CROSS JOIN LATERAL public.erp27_mcp_dates(d) dates
   LEFT JOIN (SELECT doc,count(*) cnt,bool_or(jid=args->>'journalId') journal_match FROM links GROUP BY doc) l
     ON l.doc=upper(d.uuid) WHERE d.company_id=c
 ), scope AS MATERIALIZED (
   SELECT * FROM base WHERE day>=make_date((args->>'year')::int,(args->>'fromPeriod')::int,1)
     AND day<make_date((args->>'year')::int,(args->>'toPeriod')::int,1)+interval '1 month'
 ), filtered AS MATERIALIZED (
   SELECT * FROM scope d WHERE (NOT args?'uuid' OR uuid=upper(args->>'uuid'))
     AND (NOT args?'type' OR kind=args->>'type') AND (NOT args?'direction' OR direction=args->>'direction')
     AND (NOT args?'folio' OR upper(args->>'folio') IN (upper(folio),upper(concat(serie,folio))))
     AND (NOT args?'currency' OR currency=args->>'currency') AND (NOT args?'method' OR method=args->>'method')
     AND (NOT args?'status' OR status=args->>'status') AND (NOT args?'journalId' OR journal_match)
     AND (NOT args?'counterparty' OR strpos(lower(CASE WHEN direction='EMITIDO' THEN concat_ws(' ',recipient,buyer)
       ELSE concat_ws(' ',issuer,seller) END),lower(args->>'counterparty'))>0)
     AND (NOT args?'text' OR strpos(lower(concat_ws(' ',memo,serie,folio)),lower(args->>'text'))>0)
     AND (NOT args?'linked' OR (cnt>0)=(args->>'linked'='yes'))
     AND (NOT args?'pending' OR pending=(args->>'pending'='yes'))
 ), page AS MATERIALIZED (SELECT * FROM filtered WHERE NOT args?'detail' ORDER BY day,uuid,id OFFSET off_ LIMIT n),
 payments AS MATERIALIZED (
   SELECT d.id,f.uuid,z.ordinality AS ordinal,left(z.invoice,80) AS invoice,z.paid_on,z.partial_no,
     z.paid,z.balance,z.unit,z.payment_unit,z.payment_rate,z.payment_source
   FROM (SELECT id,uuid FROM page UNION ALL SELECT id,uuid FROM filtered
     WHERE args->>'detail'='payments' AND args?'uuid') f
   JOIN public.cfdi_documents d ON d.id=f.id AND d.company_id=c
   CROSS JOIN LATERAL public.erp27_mcp_payment_details(d) WITH ORDINALITY z
 ),
 checks AS MATERIALIZED (SELECT public.erp_cfdi_checks(c,ARRAY(SELECT id FROM page)) vals)
 SELECT CASE WHEN args->>'detail'='payments' THEN
   jsonb_build_object('source','vault','level','payments','dateBasis',coalesce(args->>'dateBasis','vault'),
     'universe',(SELECT count(*) FROM payments),'matchedCount',(SELECT count(*) FROM payments),
     'totals',jsonb_build_object('documents',(SELECT count(*) FROM filtered),'applications',(SELECT count(*) FROM payments)),
     'rows',coalesce((SELECT jsonb_agg(to_jsonb(v) ORDER BY v.id,v.ordinal)
         FROM (SELECT * FROM payments ORDER BY id,ordinal OFFSET off_ LIMIT n) v),'[]'))
 ELSE jsonb_build_object('source','vault','level','documents','dateBasis',coalesce(args->>'dateBasis','vault'),
   'universe',(SELECT count(*) FROM scope),'matchedCount',(SELECT count(*) FROM filtered),
   'totals',jsonb_build_object('byCurrency',coalesce((SELECT jsonb_object_agg(unit,total) FROM
      (SELECT coalesce(currency,'unknown') unit,public.erp27_mcp_money(sum(total)) total FROM filtered GROUP BY 1) t),'{}'),
      'pending',(SELECT count(*) FROM filtered WHERE pending)),
   'rows',coalesce((SELECT jsonb_agg(jsonb_build_object('id',p.id,'uuid',p.uuid,'folio',concat(p.serie,p.folio),
      'issued',p.issued,'paid',p.paid,'vaultDate',p.vault,'type',p.kind,'direction',p.direction,
      'issuer',p.issuer,'recipient',p.recipient,'counterparty',public.erp27_mcp_excerpt(CASE WHEN p.direction='EMITIDO' THEN p.buyer ELSE p.seller END),
      'total',public.erp27_mcp_money(p.total),'currency',p.currency,'method',p.method,
      'rate',CASE WHEN NOT coalesce(p.invalid,false) AND p.rate>0 THEN p.rate::text END,
      'mxn',CASE WHEN p.currency='MXN' THEN public.erp27_mcp_money(p.total)
        WHEN p.currency<>'XXX' AND p.rate>0 AND NOT coalesce(p.invalid,false) THEN public.erp27_mcp_money(p.total*p.rate) END,
      'satStatus',CASE WHEN p.foreign_doc THEN 'not_applicable' ELSE p.status END,
      'satSource',checks.vals->p.id->'satSource','satCheckedAt',checks.vals->p.id->'satCheckedAt',
      'substitutions',checks.vals->p.id->'substitutions','superseded',EXISTS(SELECT FROM pairs s WHERE s.original_id=p.id),
      'pendingAccounting',p.pending,'journalCount',p.cnt,
      'journals',coalesce((SELECT jsonb_agg(jsonb_build_object('journalId',l.jid,'via',l.via,'year',l.yr,'month',l.period) ORDER BY l.jid)
        FROM (SELECT j.jid,x.via,j.yr,j.period FROM links x JOIN public.erp27_mcp_journals(c,b) j USING(jid)
          WHERE x.doc=p.uuid ORDER BY j.jid LIMIT 20) l),'[]'),
      'paymentCount',(SELECT count(*) FROM payments WHERE id=p.id),
      'payments',coalesce((SELECT jsonb_agg(to_jsonb(v)-'uuid'-'id' ORDER BY v.ordinal) FROM
       (SELECT * FROM payments WHERE id=p.id ORDER BY ordinal LIMIT 100) v),'[]')) ORDER BY p.day,p.uuid,p.id)
     FROM page p CROSS JOIN checks),'[]')) END
$$;

-- Los importes entran al motor contable como decimales de cuenta y periodo.
-- Nunca devolver la matriz interna al consumidor MCP.
CREATE FUNCTION public.erp27_mcp_finance(c text,b uuid,args jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE yr_ int:=(args->>'year')::int; result jsonb;
BEGIN
 WITH catalog AS MATERIALIZED (SELECT * FROM public.erp27_mcp_catalog(c,b)),
 selected AS MATERIALIZED (SELECT * FROM public.erp27_mcp_accounts_in(c,b,args->>'accountId',
   coalesce((args->>'includeDescendants')::boolean,false))),
 balances AS MATERIALIZED (
   SELECT m.aid,j.yr,j.period,CASE WHEN j.origin='CIERRE_ANUAL' THEN j.origin END closing,
     sum(m.dr) dr,sum(m.cr) cr
   FROM public.erp27_mcp_journals(c,b) j JOIN public.erp27_mcp_moves(c,b) m USING(jid)
   WHERE j.affects AND j.yr<=yr_
   GROUP BY 1,2,3,4
 )
 SELECT jsonb_build_object('accounts',coalesce((SELECT jsonb_agg(jsonb_build_object(
     'id',a.id,'code',a.code,'name',public.erp27_mcp_excerpt(a.name),'parentCode',a.parent_code,'type',a.category,
     'nature',a.nature,'level',a.level,'isAffectable',a.postable,'satGroupCode',a.sat,'currency',a.currency,
     'initialBalance',a.opening::text,'selected',s.id IS NOT NULL) ORDER BY a.code,a.id)
     FROM (SELECT * FROM catalog ORDER BY code,id LIMIT 20001) a LEFT JOIN selected s ON s.id=a.id),'[]'),
   'movements',coalesce((SELECT jsonb_agg(jsonb_build_object('account_id',m.aid,'cargo',m.dr::text,'abono',m.cr::text,
     'polizas',jsonb_build_object('ejercicio',m.yr,'periodo',m.period,'origin',m.closing)))
     FROM (SELECT * FROM balances LIMIT 80001) m),'[]')) INTO result;
 IF jsonb_array_length(result->'accounts')>20000 OR jsonb_array_length(result->'movements')>80000
   THEN RAISE EXCEPTION 'MCP_NARROW'; END IF;
 RETURN result;
END $$;

CREATE FUNCTION public.erp27_mcp_ledger(c text,b uuid,args jsonb,off_ int,n int)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' SET timezone='UTC' AS $$
 WITH selected AS MATERIALIZED (SELECT * FROM public.erp27_mcp_accounts_in(c,b,args->>'accountId',
   coalesce((args->>'includeDescendants')::boolean,false))),
 entries AS MATERIALIZED (
   SELECT m.*,j.day,j.yr,j.period,j.number_,j.kind,j.origin,j.memo journal_memo,coalesce(m.doc,j.doc) document,
     a.currency,a.code,coalesce(m.dr_me,0)-coalesce(m.cr_me,0) nominal
   FROM public.erp27_mcp_journals(c,b) j JOIN public.erp27_mcp_moves(c,b) m USING(jid)
   JOIN selected s ON s.id=m.aid JOIN public.erp27_mcp_catalog(c,b) a ON a.id=m.aid
   WHERE j.affects AND j.yr=(args->>'year')::int AND j.period BETWEEN (args->>'fromPeriod')::int AND (args->>'toPeriod')::int
 ), ordered AS MATERIALIZED (
   SELECT *,row_number() OVER w idx,sum(dr-cr) OVER w running FROM entries
   WINDOW w AS (ORDER BY period,day,kind,number_,jid,seq,mid ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)
 ), page AS (SELECT * FROM ordered WHERE idx>off_ AND idx<=off_+n)
 SELECT jsonb_build_object('source','ledger','dateBasis','posting','matchedCount',count(*),'universe',count(*),
   'totals',jsonb_build_object('debit',public.erp27_mcp_money(coalesce(sum(dr),0)),
     'credit',public.erp27_mcp_money(coalesce(sum(cr),0)),'previousNet',public.erp27_mcp_money(coalesce(sum(dr-cr) FILTER(WHERE idx<=off_),0)),
     'withoutRate',count(*) FILTER(WHERE currency<>'MXN' AND (coalesce(rate,0)<=0 OR nominal=0)),
     'nominalByCurrency',coalesce((SELECT jsonb_object_agg(cur,total) FROM
       (SELECT currency cur,public.erp27_mcp_money(sum(CASE WHEN currency='MXN' THEN dr-cr ELSE nominal END)) total
         FROM ordered WHERE currency IS NOT NULL GROUP BY currency) units),'{}')),
   'rows',coalesce((SELECT jsonb_agg(jsonb_build_object('accountId',p.aid,'code',p.code,'movementId',p.mid,'journalId',p.jid,
      'year',p.yr,'month',p.period,'date',p.day,'type',p.kind,'folio',p.number_,'origin',p.origin,
      'concept',public.erp27_mcp_excerpt(coalesce(nullif(p.memo,''),p.journal_memo)),
      'reference',public.erp27_mcp_excerpt(p.reference),'uuid',p.document,
      'debit',public.erp27_mcp_money(p.dr),'credit',public.erp27_mcp_money(p.cr),'net',public.erp27_mcp_money(p.running),
      'currency',p.currency,'nominal',public.erp27_mcp_money(CASE WHEN p.currency='MXN' THEN p.dr-p.cr ELSE nullif(p.nominal,0) END),
      'observedRate',CASE WHEN p.currency<>'MXN' AND p.rate>0 THEN p.rate::text END,
      'convertedMxn',public.erp27_mcp_money(CASE WHEN p.currency='MXN' THEN p.dr-p.cr WHEN p.rate>0 THEN nullif(p.nominal,0)*p.rate END),
      'valuationDifference',CASE WHEN p.currency<>'MXN' AND p.rate>0 AND p.nominal<>0 THEN
        public.erp27_mcp_money(p.dr-p.cr-round(p.nominal*p.rate,2)) END
    ) ORDER BY idx) FROM page p),'[]')) FROM ordered
$$;

REVOKE ALL ON FUNCTION public.erp27_mcp_money(numeric) FROM PUBLIC,anon,authenticated,service_role,authenticator;
REVOKE ALL ON FUNCTION public.erp27_mcp_find_journals(text,uuid,jsonb,int,int) FROM PUBLIC,anon,authenticated,service_role,authenticator;
REVOKE ALL ON FUNCTION public.erp27_mcp_dates(public.cfdi_documents) FROM PUBLIC,anon,authenticated,service_role,authenticator;
REVOKE ALL ON FUNCTION public.erp27_mcp_find_docs(text,uuid,jsonb,int,int) FROM PUBLIC,anon,authenticated,service_role,authenticator;
REVOKE ALL ON FUNCTION public.erp27_mcp_finance(text,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role,authenticator;
REVOKE ALL ON FUNCTION public.erp27_mcp_ledger(text,uuid,jsonb,int,int) FROM PUBLIC,anon,authenticated,service_role,authenticator;
