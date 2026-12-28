-- Diagnóstico MCP y revisión en el ERP. Se preservan las ACL de los RPC existentes.

-- Un expediente no otorga permiso para firmar, enviar, aprobar ni cerrar.
-- La misma revisión puede solicitarse por cada línea. Cada reintento conserva sus argumentos y su clave.
ALTER TABLE public.erp27_mcp_requests ADD COLUMN review_retries jsonb NOT NULL DEFAULT '{}';

-- Se comparte la proyección de evidencia con la revisión de Auto ADD.
CREATE FUNCTION public.erp27_mcp_proof(p public.polizas,d public.cfdi_documents)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' SET timezone='UTC' AS $$
 WITH current_version AS (
   SELECT encode(sha256(convert_to(jsonb_build_object('header',to_jsonb(p),'document',d.id,
     'xml',encode(sha256(convert_to(d.xml_raw,'UTF8')),'hex'),
     'lines',(SELECT jsonb_agg(to_jsonb(m) ORDER BY m.line_position,m.id)
       FROM public.poliza_movements m WHERE m.poliza_id=p.id),
     'links',(SELECT jsonb_agg(l.cfdi_uuid ORDER BY l.cfdi_uuid) FROM public.poliza_cfdis l
       WHERE l.company_id=p.company_id AND l.poliza_id=p.id),
     'bank',(SELECT jsonb_agg(jsonb_build_array(b.id,b.matched_movement_id,b.fecha,b.cargo_banco,b.abono_banco) ORDER BY b.id)
       FROM public.bank_statement_lines b JOIN public.poliza_movements m ON m.id=b.matched_movement_id
       WHERE b.company_id=p.company_id AND m.poliza_id=p.id))::text,'UTF8')),'hex') AS revision
 )
 SELECT jsonb_build_object('status',CASE WHEN a.revision IS NULL THEN 'absent'
   WHEN a.revision=v.revision THEN 'current' ELSE 'stale' END,'signedAt',a.signed_at,
   'revision',a.revision,'currentRevision',v.revision)
 FROM current_version v LEFT JOIN LATERAL (
   SELECT r.revision,r.signed_at FROM public.add_ratifications r
   WHERE r.company_id=p.company_id AND r.journal_id=p.id
   ORDER BY (r.revision=v.revision) DESC, r.signed_at DESC LIMIT 1
 ) a ON true
$$;
REVOKE ALL ON FUNCTION public.erp27_mcp_proof(public.polizas,public.cfdi_documents) FROM PUBLIC,anon,authenticated,service_role;

-- No emitir XML libre, sellos ni datos de cuentas ordenantes. FechaPago pertenece a cada Pago.
CREATE FUNCTION public.erp27_mcp_payments(d public.cfdi_documents)
RETURNS TABLE(invoice text,paid_on text,partial_no text,paid text,balance text,unit text)
LANGUAGE plpgsql STABLE SET search_path='' AS $$
BEGIN
 IF d.tipo_comprobante IS DISTINCT FROM 'P' THEN RETURN; END IF;
 IF d.xml_raw IS NOT NULL AND d.xml_raw !~* '<!DOCTYPE' AND xml_is_well_formed_document(d.xml_raw) THEN
   RETURN QUERY SELECT upper(x.doc),left(x.dt,10),x.seq,x.amt,x.remaining,x.cur
   FROM XMLTABLE('/*[local-name()="Comprobante"]/*[local-name()="Complemento"]/*[local-name()="Pagos"]/*[local-name()="Pago"]/*[local-name()="DoctoRelacionado"]'
     PASSING xmlparse(document d.xml_raw) COLUMNS doc text PATH '@IdDocumento',
       dt text PATH '../@FechaPago',seq text PATH '@NumParcialidad',amt text PATH '@ImpPagado',
       remaining text PATH '@ImpSaldoInsoluto',cur text PATH '@MonedaDR') x
   WHERE x.doc IS NOT NULL;
   IF FOUND THEN RETURN; END IF;
 END IF;
 RETURN QUERY SELECT upper(x->>'idDocumento'),left(coalesce(x->>'fechaPago',d.fecha_pago),10),
   x->>'numParcialidad',x->>'impPagado',x->>'impSaldoInsoluto',x->>'monedaDR'
 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(d.related_docs)='array' THEN d.related_docs ELSE '[]' END) x
 WHERE x->>'idDocumento' IS NOT NULL;
 IF NOT FOUND AND d.uuid_relacionado IS NOT NULL THEN
   RETURN QUERY SELECT upper(d.uuid_relacionado),left(d.fecha_pago,10),NULL::text,NULL::text,NULL::text,NULL::text;
 END IF;
END $$;
REVOKE ALL ON FUNCTION public.erp27_mcp_payments(public.cfdi_documents) FROM PUBLIC,anon,authenticated,service_role;

-- Una suma sólo sugiere un grupo. Ni el importe ni la fecha autorizan una aplicación.
CREATE FUNCTION public.erp27_mcp_candidates(c text, line public.bank_statement_lines, cur text, day_ date, signed_ numeric)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' SET timezone='UTC' AS $$
 WITH totals AS (
   SELECT abs(signed_) total,NULL::text peer
   UNION ALL
   SELECT abs(signed_)+abs(b.abono_banco-b.cargo_banco),b.id
   FROM public.bank_statement_lines b
   WHERE b.company_id=c AND b.account_id=line.account_id AND b.id<>line.id
     AND b.fecha::date=day_ AND sign(b.abono_banco-b.cargo_banco)=sign(signed_)
     AND b.matched_movement_id IS NULL AND NOT EXISTS(SELECT FROM public.bank_statement_matches t
       WHERE t.company_id=c AND t.bank_line_id=b.id)
 ), hints AS (
   SELECT d.id,t.peer,CASE WHEN t.peer IS NULL THEN 'amount' ELSE 'group' END AS via
   FROM public.cfdi_documents d JOIN totals t ON d.total=t.total
   WHERE d.company_id=c AND d.moneda=cur AND (
     (d.fecha::date BETWEEN day_-3 AND day_+3) OR left(d.fecha_pago,10)=day_::text OR
     (t.peer IS NULL AND trim(line.referencia)<>'' AND upper(trim(line.referencia)) IN
       (upper(d.uuid),upper(d.folio),upper(coalesce(d.serie,'')||d.folio))))
   UNION ALL
   SELECT d.id,NULL,'payment' FROM public.cfdi_documents d
   CROSS JOIN LATERAL public.erp27_mcp_payments(d) x
   WHERE d.company_id=c AND d.tipo_comprobante='P' AND x.paid_on=day_::text
    AND ((d.moneda=cur AND d.total=abs(signed_)) OR
      (x.unit=cur AND CASE WHEN x.paid ~ '^[0-9]{1,16}([.][0-9]{1,8})?$' THEN x.paid::numeric END=abs(signed_)))
 ), hits AS (
   SELECT id,array_agg(DISTINCT peer ORDER BY peer) FILTER(WHERE peer IS NOT NULL) peers,
     bool_or(via='payment') AS effective FROM hints GROUP BY id
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',d.id,'uuid',d.uuid,'folio',d.folio,
     'journal',d.poliza_id,'version',d.xmin::text,'groupWith',h.peers,'paymentDateMatch',h.effective,
     'status',d.status_sat,'date',d.fecha::date,'total',d.total::text,'type',d.tipo_comprobante)
     ORDER BY d.id),'[]')
 FROM hits h JOIN public.cfdi_documents d ON d.company_id=c AND d.id=h.id
$$;
REVOKE ALL ON FUNCTION public.erp27_mcp_candidates(text,public.bank_statement_lines,text,date,numeric) FROM PUBLIC,anon,authenticated,service_role;


CREATE FUNCTION public.erp27_mcp_foreign(c text,j text,y int)
RETURNS text LANGUAGE sql STABLE SET search_path='' AS $$
 WITH refs AS (
   SELECT upper(cfdi_uuid) u FROM public.polizas WHERE company_id=c AND id=j
   UNION SELECT upper(cfdi_uuid) FROM public.poliza_cfdis WHERE company_id=c AND poliza_id=j
   UNION SELECT upper(cfdi_uuid) FROM public.poliza_movements WHERE poliza_id=j
   UNION SELECT upper(uuid) FROM public.cfdi_documents WHERE company_id=c AND poliza_id=j
 )
 SELECT CASE WHEN count(*)>0 AND bool_and(d.id IS NOT NULL AND (d.is_foreign_no_cfdi IS FALSE OR d.direction='EMITIDO'))
   THEN 'not_applicable' ELSE public.erp27_mcp_journal_fiscal(c,y,NULL,j) END
 FROM refs r LEFT JOIN public.cfdi_documents d ON d.company_id=c AND upper(d.uuid)=r.u WHERE nullif(r.u,'') IS NOT NULL
$$;
REVOKE ALL ON FUNCTION public.erp27_mcp_foreign(text,text,int) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.erp27_mcp_inbox(c text,args jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $$
DECLARE start_ date; skip_ int:=coalesce((args->>'offset')::int,0);
BEGIN
 IF args-ARRAY['year','month','eventId','version','offset']<>'{}' OR (args->>'year')::int NOT BETWEEN 2000 AND 2200
    OR (args->>'month')::int NOT BETWEEN 1 AND 12 OR skip_ NOT BETWEEN 0 AND 1000000
    OR NOT (args ?& ARRAY['year','month']) THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
 start_:=make_date((args->>'year')::int,(args->>'month')::int,1);
 RETURN (WITH selected AS (
   SELECT p.* FROM public.lc_proposals p WHERE p.company_id=c
    AND (NOT args?'eventId' OR p.id=(args->>'eventId')::uuid)
    AND (NOT args?'version' OR p.version=(args->>'version')::bigint)
    AND p.data->>'date'>=start_::text AND p.data->>'date'<(start_+interval '1 month')::date::text
   ORDER BY p.version,p.id LIMIT 51 OFFSET skip_
 ), page AS (
   SELECT p.* FROM selected p ORDER BY p.version,p.id LIMIT 50
 )
 SELECT jsonb_build_object('view','inbox','asOf',statement_timestamp(),'sourcePaused',l.source_paused,
   'lastContact',l.last_contact_at,'sourceInventoryConfirmed',false,
   'nextOffset',CASE WHEN (SELECT count(*) FROM selected)>50 THEN skip_+50 END,
   'events',coalesce((SELECT jsonb_agg(jsonb_build_object('eventId',p.id,'kind',p.kind,'version',p.version::text,
     'effectiveDate',p.data->>'date','receivedAt',p.created_at,'status',p.status,'journalId',p.poliza_id,
     'previousJournal',p.previous_poliza_id,'reviewRequired',p.status IN ('blocked','pending','rejected'),
     'reason',CASE WHEN p.reason ILIKE '%bancario ya contabilizado%' THEN 'possible_duplicate'
       WHEN p.status='linked' THEN 'linked' WHEN p.reason IS NOT NULL THEN 'review_in_erp' END,
     'relatedJournals',coalesce((SELECT jsonb_agg(DISTINCT d.poliza_id) FROM public.cfdi_documents d
        WHERE d.company_id=c AND d.poliza_id IS NOT NULL AND (upper(d.uuid) IN
          (upper(p.data->>'uuid'),upper(p.data->>'relatedUuid')) OR upper(d.uuid_relacionado)=upper(p.data->>'relatedUuid'))),'[]'))
     ORDER BY p.version,p.id) FROM page p),'[]')) FROM public.lc_links l WHERE l.company_id=c AND l.active AND l.revoked_at IS NULL);
END $$;
REVOKE ALL ON FUNCTION public.erp27_mcp_inbox(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;


CREATE FUNCTION public.erp27_mcp_file(c text,args jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $$
DECLARE ids text[]; docs text[]; suggestions jsonb:='[]'; result jsonb; target text:=args->>'journalId'; line_ text:=args->>'lineId';
BEGIN
 IF args-ARRAY['journalId','uuid','lineId','sourceId','folio']<>'{}'
   OR num_nonnulls(target,line_,args->>'uuid',args->>'sourceId',args->>'folio')<>1
   OR EXISTS(SELECT FROM jsonb_each_text(args) a WHERE length(trim(a.value)) NOT BETWEEN 1 AND 120)
   THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
 IF args?'sourceId' THEN
   SELECT o.line_id INTO line_ FROM public.erp27_bank_origin o WHERE o.company_id=c AND o.source_id=(args->>'sourceId')::uuid;
 END IF;
 IF line_ IS NOT NULL THEN
   SELECT public.erp27_mcp_candidates(c,b,a.currency,b.fecha::date,b.abono_banco-b.cargo_banco)
     INTO suggestions
   FROM public.bank_statement_lines b JOIN public.accounts a ON a.company_id=c AND a.id=b.account_id
   WHERE b.company_id=c AND b.id=line_ AND b.matched_movement_id IS NULL
     AND NOT EXISTS(SELECT FROM public.bank_statement_matches x WHERE x.company_id=c AND x.bank_line_id=b.id);
 END IF;
 WITH entry AS (
   SELECT target id
   UNION SELECT m.poliza_id FROM public.bank_statement_lines b
     JOIN public.poliza_movements m ON m.id=b.matched_movement_id
     WHERE b.company_id=c AND b.id=line_
   UNION SELECT t.poliza_id FROM public.bank_statement_matches t WHERE t.company_id=c AND t.bank_line_id=line_
 )
 SELECT coalesce(array_agg(p.id),'{}') INTO ids FROM public.polizas p JOIN entry e ON e.id=p.id WHERE p.company_id=c;
 WITH seed AS MATERIALIZED (
   SELECT upper(d.uuid) uuid FROM public.cfdi_documents d WHERE d.company_id=c AND
     (upper(d.uuid)=upper(args->>'uuid') OR upper(concat(d.serie,d.folio))=upper(args->>'folio')
     OR d.poliza_id=ANY(ids) OR upper(d.uuid) IN (
       SELECT upper(p.cfdi_uuid) FROM public.polizas p WHERE p.company_id=c AND p.id=ANY(ids)
       UNION SELECT upper(l.cfdi_uuid) FROM public.poliza_cfdis l WHERE l.company_id=c AND l.poliza_id=ANY(ids)
       UNION SELECT upper(m.cfdi_uuid) FROM public.poliza_movements m WHERE m.poliza_id=ANY(ids)))
 ), relations AS MATERIALIZED (
   SELECT upper(d.uuid) parent,upper(d.uuid_relacionado) child FROM public.cfdi_documents d
    WHERE d.company_id=c AND d.uuid_relacionado IS NOT NULL
   UNION SELECT upper(d.uuid),r.invoice FROM public.cfdi_documents d
    CROSS JOIN LATERAL public.erp27_mcp_payments(d) r WHERE d.company_id=c AND d.tipo_comprobante='P'
 ), connected AS (
   SELECT uuid FROM seed UNION SELECT child FROM relations JOIN seed ON parent=uuid
   UNION SELECT parent FROM relations JOIN seed ON child=uuid
 )
 SELECT coalesce(array_agg(DISTINCT uuid) FILTER(WHERE uuid IS NOT NULL),'{}') INTO docs FROM connected;
 SELECT coalesce(array_agg(DISTINCT j.id),'{}') INTO ids FROM (
   SELECT p.id FROM public.polizas p WHERE p.company_id=c AND (p.id=ANY(ids) OR upper(p.cfdi_uuid)=ANY(docs))
   UNION SELECT d.poliza_id FROM public.cfdi_documents d WHERE d.company_id=c AND upper(d.uuid)=ANY(docs)
   UNION SELECT l.poliza_id FROM public.poliza_cfdis l WHERE l.company_id=c AND upper(l.cfdi_uuid)=ANY(docs)
   UNION SELECT m.poliza_id FROM public.poliza_movements m JOIN public.polizas p ON p.id=m.poliza_id
     WHERE p.company_id=c AND upper(m.cfdi_uuid)=ANY(docs)
 ) j WHERE j.id IS NOT NULL;
 IF cardinality(ids)>40 OR cardinality(docs)>100 THEN RAISE EXCEPTION 'MCP_NARROW'; END IF;

 SELECT jsonb_build_object('view','file','asOf',statement_timestamp(),'scope','traditional',
   'candidates',coalesce((SELECT jsonb_agg(v-'version') FROM jsonb_array_elements(suggestions) v),'[]'),
   'documents',coalesce((SELECT jsonb_agg(jsonb_build_object('uuid',d.uuid,'folio',concat(d.serie,d.folio),
    'direction',d.direction,'type',d.tipo_comprobante,'method',d.metodo_pago,'issued',d.fecha::date,
    'currency',d.moneda,'amount',d.total::text,'journalId',d.poliza_id,'relatedUuid',d.uuid_relacionado,
    'satStatus',CASE WHEN d.is_foreign_no_cfdi THEN 'not_applicable' ELSE coalesce(d.status_sat,'unknown') END,
    'satCheckedAt',d.last_sat_check_at,'source','vault',
    'payments',coalesce((SELECT jsonb_agg(jsonb_build_object('invoiceUuid',x.invoice,'paymentDate',x.paid_on,
      'partiality',x.partial_no,'paid',x.paid,'balance',x.balance,'currency',x.unit))
      FROM public.erp27_mcp_payments(d) x),'[]')) ORDER BY d.fecha,d.id)
     FROM public.cfdi_documents d WHERE d.company_id=c AND upper(d.uuid)=ANY(docs)),'[]'),
   'journals',coalesce((SELECT jsonb_agg(jsonb_build_object('journalId',p.id,'type',p.tipo,'folio',p.folio,
     'year',p.ejercicio,'month',p.periodo,'date',p.fecha::date,'origin',p.origin,'reviewStatus',p.review_status,
     'locked',public.is_period_locked(c,p.ejercicio,p.periodo) OR public.is_period_locked(c,p.ejercicio,13),
     'reverses',p.reversed_poliza_id,'reversed',EXISTS(SELECT FROM public.polizas v WHERE v.company_id=c AND v.reversed_poliza_id=p.id),
     'uuid',p.cfdi_uuid,'foreignReview',public.erp27_mcp_foreign(c,p.id,p.ejercicio),
     'ratification',public.erp27_mcp_proof(p,d),
     'debit',m.dr::text,'credit',m.cr::text,'lines',coalesce(m.rows_,'[]'),
     'matches',coalesce((SELECT jsonb_agg(jsonb_build_object('lineId',b.id,'movementId',v.movement,
        'sourceId',o.source_id,'date',b.fecha::date,'signedAmount',(b.abono_banco-b.cargo_banco)::text,
        'matched',v.nominal::text,'currency',ac.currency,'account',ac.code) ORDER BY b.id,v.movement)
       FROM (
         SELECT s.id line,s.matched_movement_id movement,abs(s.abono_banco-s.cargo_banco) nominal
         FROM public.bank_statement_lines s JOIN public.poliza_movements pm ON pm.id=s.matched_movement_id
         WHERE s.company_id=c AND pm.poliza_id=p.id
         UNION ALL SELECT t.bank_line_id,t.movement_id,t.matched_amount FROM public.bank_statement_matches t
          WHERE t.company_id=c AND t.poliza_id=p.id
       ) v JOIN public.bank_statement_lines b ON b.company_id=c AND b.id=v.line
       JOIN public.accounts ac ON ac.id=b.account_id AND ac.company_id=c
       LEFT JOIN public.erp27_bank_origin o ON o.company_id=c AND o.line_id=b.id),'[]')) ORDER BY p.fecha,p.id)
     FROM public.polizas p LEFT JOIN public.cfdi_documents d ON d.company_id=c AND d.poliza_id=p.id AND upper(d.uuid)=upper(p.cfdi_uuid)
     CROSS JOIN LATERAL (
       SELECT sum(x.cargo) dr,sum(x.abono) cr,jsonb_agg(jsonb_build_object('movementId',x.id,'code',x.account_code,
         'debit',x.cargo::text,'credit',x.abono::text,'currency',a.currency,'rate',x.tipo_cambio::text,'uuid',x.cfdi_uuid)
         ORDER BY x.line_position,x.id) rows_
       FROM public.poliza_movements x LEFT JOIN public.accounts a ON a.id=x.account_id AND a.company_id=c WHERE x.poliza_id=p.id
     ) m WHERE p.company_id=c AND p.id=ANY(ids)),'[]')) INTO result;
 IF octet_length(result::text)>200000 THEN RAISE EXCEPTION 'MCP_NARROW'; END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.erp27_mcp_file(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;


-- Sólo cambio de auxiliar MXN de partidas no bancarias en Auto ADD sin firma ni conciliaciones.
-- Preparar nunca escribe en el diario. La única ruta que aplica es erp27_mcp_user con actor humano.
CREATE FUNCTION public.erp27_mcp_reclass_plan(c text,args jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' SET timezone='UTC' AS $$
DECLARE j public.polizas; doc public.cfdi_documents; changes_ jsonb; dr numeric; cr numeric; n int;
BEGIN
 IF args-ARRAY['requestId','journalId','changes','reason']<>'{}' OR jsonb_typeof(args->'changes') IS DISTINCT FROM 'array'
   OR jsonb_typeof(args->'reason') IS DISTINCT FROM 'string' OR length(trim(args->>'reason')) NOT BETWEEN 8 AND 400
   OR args->>'reason' ~ '[[:cntrl:]]' THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
 n:=jsonb_array_length(args->'changes');
 IF n NOT BETWEEN 1 AND 20 OR n<>(SELECT count(DISTINCT x->>'movementId') FROM jsonb_array_elements(args->'changes') x)
   OR EXISTS(SELECT FROM jsonb_array_elements(args->'changes') x WHERE x-ARRAY['movementId','targetCode']<>'{}')
 THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
 SELECT * INTO j FROM public.polizas WHERE company_id=c AND id=args->>'journalId' FOR UPDATE;
 IF NOT FOUND OR j.origin IS DISTINCT FROM 'ADD_AUTO' OR j.system_job_key IS NOT NULL
   OR (j.review_status IS DISTINCT FROM 'BORRADOR' AND NOT public.lc_posted(c,j.id,j.cfdi_uuid))
   OR j.reversed_poliza_id IS NOT NULL OR j.approved_by IS NOT NULL OR j.approved_at IS NOT NULL OR j.periodo NOT BETWEEN 1 AND 12
   OR EXISTS(SELECT FROM public.add_ratifications r WHERE r.company_id=c AND r.journal_id=j.id)
   OR EXISTS(SELECT FROM public.lc_proposals p WHERE p.company_id=c AND p.poliza_id=j.id)
   THEN RAISE EXCEPTION 'MCP_LINE'; END IF;
 IF public.is_period_locked(c,j.ejercicio,j.periodo) OR public.is_period_locked(c,j.ejercicio,13)
   THEN RAISE EXCEPTION 'MCP_PERIOD'; END IF;
 SELECT * INTO doc FROM public.cfdi_documents WHERE company_id=c AND poliza_id=j.id AND upper(uuid)=upper(j.cfdi_uuid) FOR SHARE;
 IF NOT FOUND OR doc.status_sat IS DISTINCT FROM 'VIGENTE' OR coalesce(doc.is_foreign_no_cfdi,false)
   OR nullif(trim(doc.xml_raw),'') IS NULL OR doc.moneda IS DISTINCT FROM 'MXN'
   OR (public.sat_in_scope(c) AND NOT EXISTS (SELECT FROM public.sat_watch w
     WHERE w.company_id=c AND w.doc=doc.id AND w.uuid=upper(doc.uuid) AND w.verified=doc.status_sat
     AND w.priority<=0 AND w.checked_at>=now()-interval '24 hours' AND w.last_error IS NULL))
   OR EXISTS(SELECT FROM public.cfdi_documents d WHERE d.company_id=c AND d.poliza_id=j.id AND d.id<>doc.id)
   OR EXISTS(SELECT FROM public.poliza_cfdis l WHERE l.company_id=c AND l.poliza_id=j.id AND upper(l.cfdi_uuid)<>upper(doc.uuid))
   THEN RAISE EXCEPTION 'MCP_EVIDENCE'; END IF;
 PERFORM 1 FROM public.poliza_movements m WHERE m.poliza_id=j.id ORDER BY m.id FOR UPDATE;
 IF EXISTS(SELECT FROM public.bank_statement_matches t WHERE t.company_id=c AND t.poliza_id=j.id)
   OR EXISTS(SELECT FROM public.poliza_movements m JOIN public.bank_statement_lines s ON s.matched_movement_id=m.id
      WHERE s.company_id=c AND m.poliza_id=j.id)
   OR EXISTS(SELECT FROM public.poliza_movements m WHERE m.poliza_id=j.id AND
        (coalesce(m.cargo_me,0)<>0 OR coalesce(m.abono_me,0)<>0 OR upper(m.cfdi_uuid)<>upper(doc.uuid)))
   THEN RAISE EXCEPTION 'MCP_LINE'; END IF;
 SELECT sum(cargo),sum(abono) INTO dr,cr FROM public.poliza_movements WHERE poliza_id=j.id;
 IF dr IS NULL OR dr<>cr OR dr<=0 THEN RAISE EXCEPTION 'MCP_LINE'; END IF;
 PERFORM 1 FROM public.accounts a WHERE a.company_id=c AND
   (a.id IN (SELECT m.account_id FROM public.poliza_movements m WHERE m.poliza_id=j.id)
      OR a.code IN (SELECT x->>'targetCode' FROM jsonb_array_elements(args->'changes') x)) ORDER BY a.id FOR SHARE;
 IF EXISTS (SELECT FROM public.poliza_movements m LEFT JOIN public.accounts a ON a.id=m.account_id AND a.company_id=c
     WHERE m.poliza_id=j.id AND a.currency IS DISTINCT FROM 'MXN') THEN RAISE EXCEPTION 'MCP_CURRENCY'; END IF;
 SELECT jsonb_agg(jsonb_build_object('movementId',m.id,'from',a.code,'to',t.code,'targetName',t.name,
     'targetId',t.id,'targetVersion',t.xmin::text,'debit',m.cargo::text,'credit',m.abono::text) ORDER BY m.line_position,m.id)
 INTO changes_ FROM jsonb_array_elements(args->'changes') x
   JOIN public.poliza_movements m ON m.poliza_id=j.id AND m.id=x->>'movementId'
   JOIN public.accounts a ON a.id=m.account_id AND a.company_id=c AND a.code=m.account_code
   JOIN public.accounts t ON t.company_id=c AND t.code=x->>'targetCode' AND t.is_affectable
   WHERE a.currency='MXN' AND t.currency='MXN' AND a.id<>t.id AND a.code !~ '^10[12]([.-]|$)'
     AND t.code !~ '^(10[12]|999)([.-]|$)';
 IF jsonb_array_length(changes_) IS DISTINCT FROM n THEN RAISE EXCEPTION 'MCP_ACCOUNT'; END IF;
 RETURN jsonb_build_object('intent','reclass','journalId',j.id,'kind',j.tipo,'folio',j.folio,'year',j.ejercicio,
    'month',j.periodo,'date',j.fecha::date,'uuid',doc.uuid,'justification',trim(args->>'reason'),
    'changes',changes_,'revision',public.erp27_mcp_proof(j,doc)->>'currentRevision','total',dr::text);
END $$;
REVOKE ALL ON FUNCTION public.erp27_mcp_reclass_plan(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.erp27_mcp_apply_reclass(c text,request_ uuid,plan jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE updated_ int; actor_ uuid:=auth.uid();
BEGIN
 IF actor_ IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' OR public.has_company_role(c,'CONTADOR') IS NOT TRUE
   THEN RAISE EXCEPTION 'MCP_ACCESS'; END IF;
 UPDATE public.poliza_movements m SET account_id=a.id,account_code=a.code,account_name=a.name
 FROM jsonb_array_elements(plan->'changes') x JOIN public.accounts a
   ON a.company_id=c AND a.id=x->>'targetId' AND a.xmin::text=x->>'targetVersion' AND a.is_affectable
 WHERE m.id=x->>'movementId' AND m.poliza_id=plan->>'journalId' AND m.account_code=x->>'from'
   AND EXISTS(SELECT FROM public.polizas j WHERE j.company_id=c AND j.id=m.poliza_id);
 GET DIAGNOSTICS updated_=ROW_COUNT;
 IF updated_ IS DISTINCT FROM jsonb_array_length(plan->'changes') THEN RAISE EXCEPTION 'MCP_VERSION'; END IF;
 INSERT INTO public.company_audit_logs(id,company_id,actor_user_id,actor_email,action,entity_type,entity_id,metadata)
 VALUES(gen_random_uuid()::text,c,actor_::text,coalesce((SELECT email FROM public.user_profiles WHERE id=actor_::text),''),
   'MCP_RECLASSIFY','poliza',plan->>'journalId',jsonb_build_object('requestId',request_,'plan',plan));
 RETURN jsonb_build_object('id',plan->>'journalId');
END $$;
REVOKE ALL ON FUNCTION public.erp27_mcp_apply_reclass(text,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;


CREATE OR REPLACE FUNCTION public.erp27_mcp_plan(c text, args jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  line public.bank_statement_lines; bank public.accounts; counter public.accounts; origin public.erp27_bank_origin;
  proof public.erp27_bank_evidence; candidates jsonb; old_journals jsonb; docs jsonb; prior jsonb; balances jsonb;
  kind text; warning text; paired jsonb; moves jsonb:='[]'; masked text; sign_amount numeric; bank_date date; target_bank text;
BEGIN
  SELECT b.account_id INTO target_bank FROM public.bank_statement_lines b WHERE b.id=args->>'lineId' AND b.company_id=c;
  SELECT * INTO bank FROM public.accounts a WHERE a.id=target_bank AND a.company_id=c AND a.is_affectable
    AND a.type='ACTIVO' AND a.code ~ '^102([.-]|$)' FOR UPDATE;
  SELECT * INTO line FROM public.bank_statement_lines b WHERE b.id=args->>'lineId' AND b.company_id=c
    AND b.account_id=bank.id FOR UPDATE;
  IF NOT FOUND OR line.matched_movement_id IS NOT NULL OR EXISTS(
    SELECT FROM public.bank_statement_matches x WHERE x.bank_line_id=line.id) THEN RAISE EXCEPTION 'MCP_LINE'; END IF;
  PERFORM FROM public.period_locks WHERE company_id=c AND ejercicio=line.ejercicio AND periodo IN (line.periodo,13) FOR SHARE;
  IF public.is_period_locked(c,line.ejercicio,line.periodo) OR public.is_period_locked(c,line.ejercicio,13)
    THEN RAISE EXCEPTION 'MCP_PERIOD'; END IF;

  SELECT * INTO origin FROM public.erp27_bank_origin o WHERE o.line_id=line.id AND o.company_id=c;
  SELECT * INTO proof FROM public.erp27_bank_evidence e WHERE e.company_id=c AND e.account_id=bank.id
    AND e.statement_id=origin.statement_id ORDER BY e.version DESC LIMIT 1;
  IF NOT FOUND OR proof.payload->>'status'<>'verified' OR proof.payload->>'currency'<>bank.currency
    OR NOT EXISTS(SELECT FROM storage.objects o WHERE o.bucket_id='librecarga-bank' AND o.name=proof.object_name
      AND o.metadata->>'mimetype'='application/pdf' AND (o.metadata->>'size')::bigint BETWEEN 16 AND 10485760)
    OR NOT EXISTS(SELECT FROM public.lc_mappings m WHERE m.company_id=c AND m.account_id=bank.id
      AND m.key='bank:'||(proof.payload->>'bankId'))
    OR (proof.payload->>'opening')::numeric + (SELECT coalesce(sum((x->>'amount')::numeric),0)
      FROM jsonb_array_elements(proof.payload->'lines') x)<>(proof.payload->>'closing')::numeric
    THEN RAISE EXCEPTION 'MCP_EVIDENCE'; END IF;
  SELECT x->>'last4' INTO masked FROM public.erp27_bank_catalogs cat, jsonb_array_elements(cat.accounts) x
    WHERE cat.company_id=c AND cat.org_id::text=proof.payload->>'org' AND x->>'bankId'=proof.payload->>'bankId'
      AND x->>'currency'=bank.currency;
  IF NOT FOUND THEN RAISE EXCEPTION 'MCP_ACCOUNT'; END IF;
  sign_amount:=line.abono_banco-line.cargo_banco;
  bank_date:=(line.fecha AT TIME ZONE 'UTC')::date;

  -- Los asientos previos bloquean una segunda captura incluso si son borradores o ya están conciliados.
  SELECT coalesce(jsonb_agg(to_jsonb(item) ORDER BY item.movement_id),'[]') INTO candidates
    FROM public.erp27_candidates(c,bank.id,line.ejercicio,line.periodo) item WHERE item.line_id=line.id;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',j.id,'folio',j.folio,'date',j.fecha::date,'type',j.tipo,
      'status',j.review_status,'movement',m.id,'rate',m.tipo_cambio,'reference',left(m.referencia,250),
      'debit',m.cargo,'credit',m.abono,'version',m.xmin::text||'/'||j.xmin::text) ORDER BY j.id,m.id),'[]')
    INTO old_journals FROM public.poliza_movements m JOIN public.polizas j ON j.id=m.poliza_id
    WHERE m.account_id=bank.id AND j.company_id=c
      AND (CASE WHEN bank.currency='MXN' THEN m.cargo-m.abono
        ELSE coalesce(m.cargo_me,0)-coalesce(m.abono_me,0) END)=sign_amount
      AND (j.fecha::date BETWEEN bank_date-3 AND bank_date+3 OR
        (trim(line.referencia)<>'' AND upper(trim(line.referencia))=upper(trim(m.referencia))));
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'status',p.status,'version',p.version,
    'journal',p.poliza_id) ORDER BY p.id),'[]') INTO prior FROM public.lc_proposals p WHERE p.company_id=c
    AND p.status NOT IN ('rejected','superseded') AND (p.data->>'bankId'=proof.payload->>'bankId'
      OR p.data->>'targetBankId'=proof.payload->>'bankId')
    AND ((trim(line.referencia)<>'' AND upper(trim(p.data->>'reference'))=upper(trim(line.referencia)))
      OR (p.data->>'date'=bank_date::text AND p.data->>'currency'=bank.currency
        AND p.data->'amount'=to_jsonb(abs(sign_amount))));
  docs:=public.erp27_mcp_candidates(c,line,bank.currency,bank_date,sign_amount);

  IF jsonb_array_length(candidates)=1 AND jsonb_array_length(old_journals)=1
    AND candidates->0->>'exact'='true' AND NOT EXISTS(SELECT FROM jsonb_array_elements(docs) f
      WHERE f->>'groupWith' IS NOT NULL OR f->>'status' IS DISTINCT FROM 'VIGENTE'
        OR (f->>'journal' IS NOT NULL AND f->>'journal' IS DISTINCT FROM old_journals->0->>'id'))
    AND (bank.currency='MXN' OR ((old_journals->0->>'rate')::numeric>0
      AND round(sign_amount*(old_journals->0->>'rate')::numeric,2)=
        (old_journals->0->>'debit')::numeric-(old_journals->0->>'credit')::numeric)) THEN kind:='link';
  ELSIF old_journals<>'[]' OR docs<>'[]' OR prior<>'[]' THEN
    kind:='review'; warning:='existing';
  ELSIF bank.currency<>'MXN' THEN kind:='review'; warning:='currency';
  ELSE
    SELECT * INTO counter FROM public.accounts a WHERE a.company_id=c AND a.code=args->>'counterCode'
      AND a.is_affectable AND a.currency='MXN' AND a.code !~ '^10[12]([.-]|$)' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'MCP_ACCOUNT'; END IF;
    kind:='journal';
    moves:=jsonb_build_array(
      jsonb_build_object('accountId',bank.id,'code',bank.code,'cargo',line.abono_banco,'abono',line.cargo_banco,
        'referencia',line.referencia),
      jsonb_build_object('accountId',counter.id,'code',counter.code,'name',counter.name,
        'cargo',line.cargo_banco,'abono',line.abono_banco,'referencia',line.referencia));
  END IF;
  -- Una pareja inequívoca del mismo original se presenta junta, sin autorizar un cruce.
  IF kind='review' AND jsonb_array_length(docs)=1 AND docs#>>'{0,groupWith,0}' IS NOT NULL
     AND docs#>>'{0,groupWith,1}' IS NULL THEN
    SELECT jsonb_agg(jsonb_build_object('lineId',b.id,'amount',(b.abono_banco-b.cargo_banco)::text)
      ORDER BY abs(b.abono_banco-b.cargo_banco) DESC,b.id) INTO paired
    FROM public.bank_statement_lines b JOIN public.erp27_bank_origin o ON o.line_id=b.id AND o.company_id=b.company_id
    WHERE b.company_id=c AND b.account_id=bank.id AND o.statement_id=origin.statement_id
      AND b.id IN (line.id,docs#>>'{0,groupWith,0}') HAVING count(*)=2;
  END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(b) ORDER BY b.code),'[]') INTO balances FROM (
    SELECT a.code,a.nature,a.currency,a.initial_balance,
      coalesce(sum(CASE WHEN a.currency='MXN' THEN m.cargo-m.abono
        ELSE coalesce(m.cargo_me,0)-coalesce(m.abono_me,0) END) FILTER (WHERE j.id IS NOT NULL),0) AS net,
      count(j.id) AS movements
    FROM public.accounts a LEFT JOIN public.poliza_movements m ON m.account_id=a.id
      LEFT JOIN public.polizas j ON j.id=m.poliza_id AND j.company_id=c AND j.review_status='APROBADA'
        AND j.ejercicio=line.ejercicio AND j.periodo=line.periodo
    WHERE a.company_id=c AND a.id IN (bank.id,counter.id) GROUP BY a.id
  ) b;
  RETURN jsonb_build_object('intent',kind,'reason',warning,'lineId',line.id,'bankCode',bank.code,'last4',masked,
    'currency',bank.currency,'amount',sign_amount,'date',bank_date,'year',line.ejercicio,'month',line.periodo,
    'reference',line.referencia,'description',line.descripcion,'receipt',proof.receipt,'page',origin.detail->'page',
    'bankId',bank.id,'balances',balances,'movements',moves,'links',candidates,
    'journals',old_journals,'proposals',prior,'documents',docs)
    || CASE WHEN paired IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('groupLines',paired) END;
END $function$;

CREATE OR REPLACE FUNCTION public.erp27_mcp_bank_month(c text, l lc_links, yr integer, mon integer, bank uuid, b uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  WITH bounds AS (SELECT make_date(yr,mon,1) AS first,(make_date(yr,mon,1)+interval '1 month -1 day')::date AS last),
  catalog AS MATERIALIZED (
    SELECT cat.received_at,item->>'bankId' AS bank_id,item->>'bank' AS name,
      item->>'last4' AS last4,item->>'currency' AS currency
    FROM public.erp27_bank_catalogs cat CROSS JOIN LATERAL jsonb_array_elements(cat.accounts) item
    WHERE cat.company_id=c AND cat.org_id=l.org_id AND (bank IS NULL OR item->>'bankId'=bank::text)
  ), latest AS MATERIALIZED (
    SELECT DISTINCT ON(e.statement_id) e AS document
    FROM public.erp27_bank_evidence e CROSS JOIN bounds
    WHERE e.company_id=c AND e.payload->>'org'=l.org_id::text AND e.starts>=l.cutoff
      AND e.starts<=bounds.last AND e.ends>=bounds.first
      AND (bank IS NULL OR e.payload->>'bankId'=bank::text)
    ORDER BY e.statement_id,e.version DESC
  ), docs AS MATERIALIZED (
    SELECT (e).payload->>'bankId' AS bank_id,(e).starts AS start_day,(e).ends AS end_day,(e).statement_id,
      (e).payload->>'status' AS status,proof.valid,
      jsonb_build_object('statementId',(e).statement_id,'version',(e).version,'from',(e).starts,'to',(e).ends,
        'currency',(e).payload->>'currency','bankId',(e).payload->>'bankId',
        'bank',cat.name,'last4',cat.last4,'documentStatus',(e).payload->>'status',
        'support',(e).payload->>'support','receivedAt',(e).receipt->'receivedAt',
        'receiptMatches',proof.valid,
        'readingState',CASE WHEN (e).payload->>'status'='verified' AND NOT proof.valid THEN 'proof_incomplete'
          WHEN (e).payload->>'status'='verified' AND (e).payload->'lines'='[]' THEN 'verified_empty'
          WHEN (e).payload->>'status'='verified' THEN 'verified_with_rows'
          ELSE (e).payload->>'status' END,
        'opening',(e).payload->'opening','closing',(e).payload->'closing',
        'verifiedRows',CASE WHEN (e).payload->>'status'='verified' AND proof.valid
          THEN jsonb_array_length((e).payload->'lines') END,
        'integrated',CASE WHEN (e).payload->>'status' IS DISTINCT FROM 'verified' THEN false
          WHEN b IS NULL THEN (e).account_id IS NOT NULL AND (NOT (e).document_only OR EXISTS(
            SELECT FROM public.erp27_bank_imports i WHERE i.company_id=c AND i.statement_id=(e).statement_id
            AND i.version=(e).version AND i.account_id=(e).account_id))
            AND totals.integrated=totals.verified
          ELSE totals.verified>0 AND totals.integrated=totals.verified END,
        'bankCode',CASE WHEN b IS NULL THEN (SELECT a.code FROM public.lc_mappings m
          JOIN public.accounts a ON a.id=m.account_id AND a.company_id=c AND a.is_affectable
          WHERE m.company_id=c AND m.key='bank:'||((e).payload->>'bankId') AND a.currency=(e).payload->>'currency'
            AND a.code ~ '^102([.-]|$)' AND NOT public.bank_registry_generic(a.code) LIMIT 1) END,
        'hasMapping',CASE WHEN b IS NULL THEN EXISTS(
          SELECT FROM public.lc_mappings m JOIN public.accounts a ON a.id=m.account_id AND a.company_id=m.company_id
          WHERE m.company_id=c AND m.key='bank:'||((e).payload->>'bankId') AND a.is_affectable
            AND a.type='ACTIVO' AND a.nature='DEUDORA' AND a.code ~ '^102([.-]|$)'
            AND NOT public.bank_registry_generic(a.code) AND a.currency=(e).payload->>'currency')
          ELSE draft_account.id IS NOT NULL END,
        'monthTotals',CASE WHEN (e).payload->>'status'='verified' THEN to_jsonb(totals) END)
        || CASE WHEN (e).payload->>'status'='verified' AND proof.valid AND draft_account.opening_pending
          THEN jsonb_build_object('reason','Aprueba la apertura de la cuenta antes de importar al borrador.')
          ELSE '{}'::jsonb END AS item
    FROM latest x CROSS JOIN bounds CROSS JOIN LATERAL (SELECT x.document AS e) doc_alias
    LEFT JOIN catalog cat ON cat.bank_id=(e).payload->>'bankId' AND cat.currency=(e).payload->>'currency'
    LEFT JOIN LATERAL (
      SELECT a.id,k.kind='draft'
        AND NOT EXISTS(SELECT FROM public.rebuild_years y WHERE y.run_id=k.run_id AND y.generation>0)
        AND NOT EXISTS(SELECT FROM public.rebuild_openings o WHERE o.book_id=a.book_id AND o.account_id=a.id
          AND o.status='approved' AND o.currency=a.currency) AS opening_pending
      FROM public.rebuild_accounts a JOIN public.rebuild_books k ON k.id=a.book_id
      WHERE a.book_id=b AND a.bank_id::text=(e).payload->>'bankId' AND a.is_bank AND a.postable
        AND a.currency=(e).payload->>'currency' AND a.valid_from<=greatest((e).starts,bounds.first)
        AND coalesce(a.valid_to,(e).ends)>=least((e).ends,bounds.last)
    ) draft_account ON true
    CROSS JOIN LATERAL (SELECT public.erp27_mcp_document_current(e) AS valid) proof
    CROSS JOIN LATERAL (
      SELECT count(*) AS verified,
        count(r.local_id) AS integrated,
        count(*) FILTER(WHERE r.local_id IS NULL) AS "awaitingIncorporation",
        count(*) FILTER(WHERE r.nominal_applied=abs(r.amount)) AS reconciled,
        count(*) FILTER(WHERE r.local_id IS NOT NULL AND r.nominal_applied<abs(r.amount)) AS "awaitingApplication",
        count(*) FILTER(WHERE r.nominal_posted=abs(r.amount)) AS posted,
        count(*) FILTER(WHERE r.nominal_applied>abs(r.amount)) AS overapplied,
        count(*) FILTER(WHERE r.amount>0) AS "creditRows",
        count(*) FILTER(WHERE r.amount<0) AS "debitRows",
        coalesce(sum(r.amount) FILTER(WHERE r.amount>0),0)::text AS credits,
        coalesce(sum(-r.amount) FILTER(WHERE r.amount<0),0)::text AS debits,
        coalesce(sum(r.nominal_applied) FILTER(WHERE r.amount>0),0)::text AS "appliedCredits",
        coalesce(sum(r.nominal_applied) FILTER(WHERE r.amount<0),0)::text AS "appliedDebits",
        coalesce(sum(r.amount-coalesce(r.nominal_applied,0)) FILTER(WHERE r.amount>0),0)::text AS "unappliedCredits",
        coalesce(sum(-r.amount-coalesce(r.nominal_applied,0)) FILTER(WHERE r.amount<0),0)::text AS "unappliedDebits"
      FROM public.erp27_mcp_bank_rows(e,b,bounds.first,bounds.last) r
    ) totals
  ), coverage AS (
    SELECT cat.bank_id,jsonb_build_object('bankId',cat.bank_id,'bank',cat.name,'last4',cat.last4,
      'currency',cat.currency,'catalogReceivedAt',cat.received_at,'missingDays',days.missing,
      'status',CASE WHEN bounds.last<l.cutoff THEN 'before_cutoff'
        WHEN days.missing=0 THEN 'verified'
        WHEN NOT EXISTS(SELECT FROM docs d WHERE d.bank_id=cat.bank_id AND d.status IS DISTINCT FROM 'withdrawn')
          THEN 'missing'
        ELSE 'incomplete' END) AS account
    FROM catalog cat CROSS JOIN bounds
    CROSS JOIN LATERAL (
      SELECT count(*) AS missing FROM generate_series(greatest(bounds.first,l.cutoff)::timestamp,
          bounds.last::timestamp,interval '1 day') day
      WHERE NOT EXISTS(SELECT FROM docs d WHERE d.bank_id=cat.bank_id AND d.status='verified' AND d.valid
        AND d.item->>'currency'=cat.currency AND day::date BETWEEN d.start_day AND d.end_day)
    ) days
  ), withdrawals AS (
    SELECT w.statement_id,jsonb_build_object('statementId',w.statement_id,'version',w.payload->'version',
      'from',w.payload->>'from','to',w.payload->>'to','currency',w.payload->>'currency',
      'bankId',w.payload->>'bankId','support',w.payload->>'support','documentStatus','withdrawn',
      'receivedAt',w.receipt->'receivedAt','receiptMatches',w.receipt @> jsonb_build_object(
        'id',w.statement_id,'version',w.payload->'version','status','withdrawn','support',w.payload->>'support'),
      'verifiedRows',NULL,'integrated',false) AS item
    FROM public.erp27_bank_withdrawals w CROSS JOIN bounds
    WHERE w.company_id=c AND w.payload->>'org'=l.org_id::text
      AND (w.payload->>'from')::date<=bounds.last AND (w.payload->>'to')::date>=bounds.first
      AND (bank IS NULL OR w.payload->>'bankId'=bank::text)
      AND NOT EXISTS(SELECT FROM docs d WHERE d.statement_id=w.statement_id)
  )
  SELECT jsonb_build_object('month',mon,'catalogAvailable',EXISTS(SELECT FROM catalog),
    'afterCutoff',bounds.first>=l.cutoff,'localCoverageComplete',bounds.first>=l.cutoff
      AND EXISTS(SELECT FROM coverage) AND NOT EXISTS(SELECT FROM coverage WHERE account->>'status'<>'verified')
      AND NOT EXISTS(SELECT FROM docs WHERE status<>'withdrawn' AND (NOT valid OR NOT EXISTS(
        SELECT FROM catalog WHERE catalog.bank_id=docs.bank_id AND catalog.currency=docs.item->>'currency'))),
    'accounts',coalesce((SELECT jsonb_agg(account ORDER BY bank_id) FROM coverage),'[]'),
    'documents',coalesce((SELECT jsonb_agg(item ORDER BY item->>'bankId',item->>'from',statement_id)
      FROM (SELECT d.statement_id,d.item FROM docs d UNION ALL SELECT w.statement_id,w.item FROM withdrawals w) listed),'[]'))
  FROM bounds
$function$;

CREATE OR REPLACE FUNCTION public.erp27_mcp_bank_read(c text, u uuid, tool text, args jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE yr int; mon int; b uuid; result jsonb; selection jsonb;
  bridge public.lc_links; doc public.erp27_bank_evidence;
  cursor_value text:=args->>'cursor'; cursor_skip int:=0; snapshot text; line_rows jsonb; current int;
BEGIN
  IF public.erp27_mcp_binding(c,u) IS NULL THEN RAISE EXCEPTION 'MCP_ACCESS'; END IF;
  IF jsonb_typeof(args) IS DISTINCT FROM 'object' OR jsonb_typeof(args->'year') IS DISTINCT FROM 'number'
    OR args->>'year' !~ '^(20[0-9]{2}|21[0-9]{2}|2200)$' THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
  yr:=(args->>'year')::int;
  SELECT * INTO STRICT bridge FROM public.lc_links WHERE company_id=c AND active AND revoked_at IS NULL;

  IF tool='recepcion_bancaria' THEN
    IF args-ARRAY['year','month','bankId']<>'{}' THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
    selection:=public.erp27_mcp_bank_book(c,u,yr,'{"book":"traditional"}');
  ELSIF tool='control_periodo' THEN
    IF args-ARRAY['year','month','bankId','book','bookId']<>'{}' THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
    selection:=public.erp27_mcp_bank_book(c,u,yr,args);
  ELSIF tool='conciliacion_libro' THEN
    IF args-ARRAY['year','statementId','version','book','bookId','cursor']<>'{}'
      OR jsonb_typeof(args->'statementId') IS DISTINCT FROM 'string'
      OR args->>'statementId' !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
      OR jsonb_typeof(args->'version') IS DISTINCT FROM 'number' OR args->>'version' !~ '^[1-9][0-9]{0,8}$'
      OR (args?'cursor' AND (jsonb_typeof(args->'cursor')<>'string' OR cursor_value !~ '^[a-f0-9]{64}:[1-9][0-9]{0,3}$'))
      THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
    selection:=public.erp27_mcp_bank_book(c,u,yr,args);
  ELSE RAISE EXCEPTION 'MCP_TOOL'; END IF;
  b:=(selection->>'id')::uuid;

  IF tool IN ('recepcion_bancaria','control_periodo') THEN
    IF jsonb_typeof(args->'month') IS DISTINCT FROM 'number' OR args->>'month' !~ '^([1-9]|1[0-2])$'
      OR (args?'bankId' AND (jsonb_typeof(args->'bankId')<>'string'
      OR args->>'bankId' !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'))
      THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
    mon:=(args->>'month')::int;
    result:=public.erp27_mcp_bank_month(c,bridge,yr,mon,(args->>'bankId')::uuid,b);
    IF tool='recepcion_bancaria' THEN
      result:=result||jsonb_build_object('authorizedReconstructedBooks',coalesce((
        SELECT jsonb_agg(public.erp27_mcp_bank_book(c,u,yr,jsonb_build_object('book','reconstructed','bookId',k.id)) ORDER BY k.id)
        FROM public.rebuild_access a JOIN public.rebuild_runs r ON r.company_id=a.company_id AND r.fiscal_year=a.fiscal_year
        JOIN public.rebuild_books k ON k.run_id=r.id AND k.kind IN ('draft','recovery')
        WHERE a.company_id=c AND a.fiscal_year=yr AND a.actor=u),'[]'));
    END IF;
  ELSE
    SELECT * INTO doc FROM public.erp27_bank_evidence e
    WHERE e.company_id=c AND e.payload->>'org'=bridge.org_id::text AND e.statement_id=(args->>'statementId')::uuid
      AND e.starts>=bridge.cutoff AND e.starts<=make_date(yr,12,31) AND e.ends>=make_date(yr,1,1)
    ORDER BY e.version DESC LIMIT 1;
    IF NOT FOUND OR doc.version<>(args->>'version')::int THEN RAISE EXCEPTION 'MCP_VERSION'; END IF;
    IF doc.payload->>'status' IS DISTINCT FROM 'verified' OR NOT public.erp27_mcp_document_current(doc)
      THEN RAISE EXCEPTION 'MCP_EVIDENCE'; END IF;

    WITH reconciliation_rows AS MATERIALIZED (
      SELECT * FROM public.erp27_mcp_bank_rows(doc,b,make_date(yr,1,1),make_date(yr,12,31))
    ), journal_status AS MATERIALIZED (
      SELECT q.id,public.erp27_mcp_journal_fiscal(c,yr,b,q.id) AS status FROM (
        SELECT DISTINCT j.id FROM reconciliation_rows r
        CROSS JOIN LATERAL jsonb_array_elements_text(r.journals) j(id)
      ) q
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object('sourceId',r.source_id,'lineId',r.local_id,
      'movementId',CASE WHEN b IS NULL THEN (SELECT bl.matched_movement_id FROM public.bank_statement_lines bl
         WHERE bl.company_id=c AND bl.id=r.local_id AND bl.account_id=doc.account_id) END,
      'stage',CASE WHEN r.local_id IS NULL THEN 'awaiting_incorporation'
         WHEN r.nominal_applied IS DISTINCT FROM abs(r.amount) THEN 'awaiting_application'
         WHEN r.nominal_posted IS DISTINCT FROM abs(r.amount) THEN 'awaiting_posting' ELSE 'reconciled' END,
      'date',r.value_date,'settlementDate',r.settlement_date,'page',r.page,'amount',r.amount::text,
      'incorporated',r.local_id IS NOT NULL,'applied',r.nominal_applied::text,
      'remaining',(abs(r.amount)-r.nominal_applied)::text,'posted',r.nominal_posted::text,
      'reserved',r.nominal_reserved::text,'journalIds',r.journals,
      'foreignReviews',coalesce((SELECT jsonb_agg(jsonb_build_object('journalId',j.id,'status',
        CASE WHEN b IS NULL THEN public.erp27_mcp_foreign(c,j.id,yr) ELSE s.status END) ORDER BY j.id)
        FROM jsonb_array_elements_text(r.journals) j(id) JOIN journal_status s ON s.id=j.id),'[]'),
      'journalFiscal',coalesce((SELECT jsonb_agg(jsonb_build_object('journalId',j.id,'status',s.status) ORDER BY j.id)
        FROM jsonb_array_elements_text(r.journals) j(id) JOIN journal_status s ON s.id=j.id),'[]'))
      ORDER BY r.value_date,r.source_id),'[]')
    INTO line_rows FROM reconciliation_rows r;
    snapshot:=encode(sha256(convert_to(jsonb_build_array(c,u,selection,doc.statement_id,doc.version,
      doc.payload->>'support',line_rows)::text,'UTF8')),'hex');
    IF cursor_value IS NOT NULL THEN
      IF split_part(cursor_value,':',1)<>snapshot THEN RAISE EXCEPTION 'MCP_VERSION'; END IF;
      cursor_skip:=split_part(cursor_value,':',2)::int;
    END IF;
    current:=jsonb_array_length(line_rows);
    result:=jsonb_build_object('statementId',doc.statement_id,'version',doc.version,'support',doc.payload->>'support',
      'currency',doc.payload->>'currency','bankId',doc.payload->>'bankId','from',doc.starts,'to',doc.ends,
      'company',c,'accountId',CASE WHEN b IS NULL THEN doc.account_id END,'receiptMatches',true,'verifiedRows',current,'offset',cursor_skip,
      'nextCursor',CASE WHEN cursor_skip+100<current THEN snapshot||':'||(cursor_skip+100) END,
      'lines',coalesce((SELECT jsonb_agg(v ORDER BY idx)
        FROM jsonb_array_elements(line_rows) WITH ORDINALITY q(v,idx)
        WHERE idx>cursor_skip AND idx<=cursor_skip+100),'[]'));
  END IF;

  RETURN result||jsonb_build_object('book',selection,'asOf',statement_timestamp(),
    'bridgeLastContactAt',bridge.last_contact_at,'sourcePaused',bridge.source_paused,
    'sourceInventoryConfirmed',false,'fiscalCloseEvaluated',false,
    'view',CASE WHEN b IS NOT NULL THEN 'reconstruction' WHEN tool='recepcion_bancaria' THEN 'reception'
      ELSE 'reconciliation' END);
END $function$;

CREATE OR REPLACE FUNCTION public.erp27_mcp_call(p_digest text, p_tool text, p_args jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  k public.erp27_mcp_keys; r public.erp27_mcp_requests; plan jsonb; nonce uuid;
BEGIN
  SELECT * INTO k FROM public.erp27_mcp_keys WHERE digest=p_digest AND revoked_at IS NULL FOR UPDATE;
  IF NOT FOUND OR k.expires_at<=clock_timestamp() OR public.erp27_mcp_binding(k.company_id,k.actor) IS DISTINCT FROM k.binding
    THEN RAISE EXCEPTION 'MCP_ACCESS'; END IF;
  IF jsonb_typeof(p_args) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;

  IF p_tool='access' THEN
    IF p_args->'seen'='true' AND (k.last_used_at IS NULL OR k.last_used_at<=clock_timestamp()-interval '1 minute') THEN
      UPDATE public.erp27_mcp_keys SET last_used_at=clock_timestamp() WHERE id=k.id;
    END IF;
    RETURN jsonb_build_object('scope',k.permission);
  END IF;
  IF p_tool='expediente_poliza' THEN RETURN public.erp27_mcp_file(k.company_id,p_args); END IF;
  IF p_tool='estado_recepcion' THEN RETURN public.erp27_mcp_inbox(k.company_id,p_args); END IF;
  IF p_tool='consultar_estados' THEN RETURN public.erp27_mcp_report(k.company_id,p_args); END IF;
  IF p_tool IN ('recepcion_bancaria','conciliacion_libro','control_periodo') THEN
    RETURN public.erp27_mcp_bank_read(k.company_id,k.actor,p_tool,p_args);
  END IF;
  IF p_tool='candidatos_reconstruccion' THEN
    RETURN public.erp27_mcp_rebuild_candidates(k.company_id,k.actor,p_args);
  END IF;
  IF p_tool='consultar_cuentas' THEN
    IF p_args-ARRAY['prefix']<>'{}' OR coalesce(p_args->>'prefix','') !~ '^[0-9.-]{0,32}$'
      THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
    RETURN jsonb_build_object('accounts',(SELECT coalesce(jsonb_agg(to_jsonb(a)),'[]') FROM
      (SELECT code,name,currency FROM public.accounts WHERE company_id=k.company_id AND is_affectable
       AND currency='MXN' AND code !~ '^10[12]([.-]|$)' AND code LIKE coalesce(p_args->>'prefix','')||'%'
       ORDER BY code LIMIT 100) a));
  END IF;
  IF p_tool='consultar_solicitud' THEN
    SELECT * INTO r FROM public.erp27_mcp_requests WHERE key_id=k.id AND id=(p_args->>'id')::uuid;
    IF NOT FOUND OR r.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'MCP_ACCESS'; END IF;
  ELSIF p_tool IN ('preparar_poliza','preparar_cruce_reconstruido','preparar_reclasificacion') AND k.permission='prepare' THEN
    nonce:=(p_args->>'requestId')::uuid;
    IF nonce IS NULL OR (p_tool='preparar_poliza' AND (
      p_args-ARRAY['requestId','lineId','counterCode']<>'{}' OR nullif(trim(p_args->>'lineId'),'') IS NULL
      OR length(p_args->>'lineId')>120 OR length(p_args->>'counterCode')>80))
      THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
    SELECT * INTO r FROM public.erp27_mcp_requests WHERE key_id=k.id AND (client_id=nonce OR review_retries ? nonce::text);
    IF FOUND THEN
      IF (CASE WHEN r.client_id=nonce THEN r.args ELSE r.review_retries->(nonce::text) END) IS DISTINCT FROM p_args
        OR r.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'MCP_VERSION'; END IF;
    ELSE
      IF p_tool='preparar_reclasificacion' THEN
        plan:=public.erp27_mcp_reclass_plan(k.company_id,p_args);
      ELSIF p_tool='preparar_cruce_reconstruido' THEN
        plan:=public.erp27_mcp_rebuild_plan(k.company_id,k.actor,p_args);
        PERFORM pg_advisory_xact_lock(hashtextextended('mcp-rebuild:'||(plan#>>'{rebuild,bookId}'),0));
        IF EXISTS(SELECT
          FROM public.erp27_mcp_requests other JOIN public.erp27_mcp_keys access ON access.id=other.key_id
          CROSS JOIN LATERAL jsonb_array_elements(other.snapshot#>'{rebuild,parts}') p
          CROSS JOIN LATERAL jsonb_array_elements(plan#>'{rebuild,parts}') q
          WHERE access.company_id=k.company_id AND access.revoked_at IS NULL AND access.expires_at>clock_timestamp()
            AND public.erp27_mcp_binding(access.company_id,access.actor)=access.binding
            AND other.snapshot#>'{rebuild,bookId}'=plan#>'{rebuild,bookId}'
            AND other.snapshot#>'{rebuild,revision}'=plan#>'{rebuild,revision}'
            AND other.receipt IS NULL AND other.expires_at>clock_timestamp()
            AND (p->'line'=q->'line' OR p->'movement'=q->'movement'))
          THEN RAISE EXCEPTION 'MCP_LINE'; END IF;
      ELSE
        plan:=public.erp27_mcp_plan(k.company_id,p_args);
        IF plan ? 'groupLines' THEN
          -- La clave ya está bloqueada. Nunca fusionar candidatos ambiguos ni solicitudes de otra credencial.
          SELECT * INTO r FROM public.erp27_mcp_requests q
          WHERE q.key_id=k.id AND q.receipt IS NULL AND q.expires_at>clock_timestamp()
            AND q.snapshot->>'intent'='review' AND q.snapshot->'groupLines'=plan->'groupLines'
            AND q.snapshot->'receipt'=plan->'receipt'
            AND (q.snapshot#>'{documents,0}')-'groupWith'=(plan#>'{documents,0}')-'groupWith'
          ORDER BY q.prepared_at DESC LIMIT 1 FOR UPDATE;
          IF FOUND AND r.snapshot IS DISTINCT FROM public.erp27_mcp_plan(k.company_id,r.args) THEN
            r:=NULL;
          END IF;
        END IF;
      END IF;
      IF r.id IS NOT NULL THEN
        IF (SELECT count(*) FROM jsonb_object_keys(r.review_retries))>=50 THEN RAISE EXCEPTION 'MCP_LIMIT'; END IF;
        UPDATE public.erp27_mcp_requests SET review_retries=review_retries||jsonb_build_object(nonce::text,p_args)
          WHERE id=r.id RETURNING * INTO r;
      ELSE
        IF (SELECT count(*) FROM public.erp27_mcp_requests q WHERE q.key_id=k.id AND q.receipt IS NULL
            AND q.expires_at>clock_timestamp())>=50 THEN RAISE EXCEPTION 'MCP_LIMIT'; END IF;
        INSERT INTO public.erp27_mcp_requests(key_id,client_id,args,snapshot,expires_at)
          VALUES(k.id,nonce,p_args,plan,least(k.expires_at,clock_timestamp()+interval '30 minutes')) RETURNING * INTO r;
      END IF;
    END IF;
  ELSE RAISE EXCEPTION 'MCP_TOOL'; END IF;
  IF r.snapshot->>'intent'='reclass' THEN
    RETURN jsonb_build_object('id',r.id,'version',r.version,'expiresAt',r.expires_at,'intent','reclass',
      'changes',r.snapshot->'changes','journalId',r.snapshot->>'journalId','receipt',r.receipt);
  END IF;
  IF r.snapshot->>'intent'='rebuild' THEN
    PERFORM public.erp27_mcp_bank_book(k.company_id,k.actor,(r.args->>'year')::int,r.args||'{"book":"reconstructed"}');
    RETURN jsonb_build_object('id',r.id,'version',r.version,'expiresAt',r.expires_at,'intent','rebuild',
      'bookId',r.snapshot#>'{rebuild,bookId}','partCount',jsonb_array_length(r.snapshot#>'{rebuild,parts}'),
      'groupState',public.erp27_mcp_rebuild_group_state((r.snapshot#>>'{rebuild,bookId}')::uuid,r.id),
      'receipt',r.receipt);
  END IF;
  RETURN jsonb_build_object('id',r.id,'version',r.version,'expiresAt',r.expires_at,'intent',r.snapshot->>'intent',
    'lineId',r.snapshot->>'lineId','groupLines',r.snapshot->'groupLines',
    'evidence',coalesce((SELECT jsonb_agg(d-'version') FROM jsonb_array_elements(r.snapshot->'documents') d),'[]'),
    'journalCount',jsonb_array_length(r.snapshot->'journals'),'documentCount',jsonb_array_length(r.snapshot->'documents'),
    'proposalCount',jsonb_array_length(r.snapshot->'proposals'),'receipt',r.receipt);
END $function$;

CREATE OR REPLACE FUNCTION public.erp27_mcp_user(p_company text, p_action text, p_id uuid, p_version uuid, p_scope text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  actor_id uuid:=auth.uid(); binding_now text; secret text; plan jsonb; validation_error text;
  k public.erp27_mcp_keys; r public.erp27_mcp_requests; ack jsonb; result jsonb; selection jsonb;
BEGIN
  IF auth.role() IS DISTINCT FROM 'authenticated' OR actor_id IS NULL OR public.fiscal_dossier_staff(p_company,'CONTADOR') IS NOT TRUE
    THEN RAISE EXCEPTION 'MCP_ACCESS'; END IF;
  binding_now:=public.erp27_mcp_binding(p_company,actor_id);
  IF binding_now IS NULL THEN RAISE EXCEPTION 'MCP_ACCESS'; END IF;
  IF p_action='status' THEN
    RETURN jsonb_build_object('keys',coalesce((SELECT jsonb_agg(jsonb_build_object('id',t.id,
        'scope',t.permission,'issuedAt',t.issued_at,'expiresAt',t.expires_at) ORDER BY t.issued_at DESC)
      FROM public.erp27_mcp_keys t WHERE t.company_id=p_company AND t.actor=actor_id
        AND t.binding=binding_now AND t.revoked_at IS NULL AND t.expires_at>clock_timestamp()),'[]'),
      'requests',coalesce((SELECT jsonb_agg(jsonb_build_object('id',a.id,'expiresAt',a.expires_at,'intent',a.snapshot->>'intent',
        'bankCode',coalesce(a.snapshot->>'bankCode',a.snapshot->>'kind'||' '||(a.snapshot->>'folio')),'date',a.snapshot->>'date','decision',a.receipt->>'decision')
        ORDER BY a.prepared_at DESC)
      FROM public.erp27_mcp_requests a JOIN public.erp27_mcp_keys t ON t.id=a.key_id
      WHERE t.company_id=p_company AND t.actor=actor_id AND t.binding=binding_now
        AND t.revoked_at IS NULL AND a.expires_at>clock_timestamp()
        AND (a.snapshot->>'intent'<>'rebuild' OR EXISTS(SELECT FROM public.rebuild_access entitled
          WHERE entitled.actor=actor_id AND entitled.company_id=p_company
            AND entitled.fiscal_year=(a.args->>'year')::int))),'[]'));
  ELSIF p_action='issue' THEN
    RETURN public.erp27_mcp_connections(p_company,'issue',NULL,p_scope,'Asistente MCP');
  ELSIF p_action='revoke' THEN
    UPDATE public.erp27_mcp_keys SET revoked_at=coalesce(revoked_at,clock_timestamp())
      WHERE id=p_id AND company_id=p_company AND actor=actor_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'MCP_ACCESS'; END IF;
    RETURN '{"revoked":true}'::jsonb;
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('get','approve','reject','return') THEN RAISE EXCEPTION 'MCP_TOOL'; END IF;
  SELECT t.* INTO k FROM public.erp27_mcp_keys t JOIN public.erp27_mcp_requests a ON a.key_id=t.id
    WHERE a.id=p_id AND t.company_id=p_company AND t.actor=actor_id AND t.binding=binding_now
      AND t.permission='prepare' AND t.revoked_at IS NULL FOR UPDATE OF t;
  IF NOT FOUND OR k.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'MCP_ACCESS'; END IF;
  SELECT * INTO r FROM public.erp27_mcp_requests WHERE id=p_id AND key_id=k.id FOR UPDATE;
  IF NOT FOUND OR r.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'MCP_ACCESS'; END IF;
  IF r.snapshot->>'intent'='rebuild' THEN
    PERFORM public.erp27_mcp_bank_book(p_company,actor_id,(r.args->>'year')::int,r.args||'{"book":"reconstructed"}');
  END IF;
  IF p_action='get' THEN
    IF r.receipt IS NULL THEN
      BEGIN
        plan:=CASE WHEN r.snapshot->>'intent'='reclass' THEN public.erp27_mcp_reclass_plan(p_company,r.args) WHEN r.snapshot->>'intent'='rebuild'
    THEN public.erp27_mcp_rebuild_plan(p_company,actor_id,r.args) ELSE public.erp27_mcp_plan(p_company,r.args) END;
      EXCEPTION WHEN raise_exception THEN
        IF SQLERRM NOT IN ('MCP_LINE','MCP_EVIDENCE','MCP_PERIOD','MCP_ACCOUNT','MCP_ACCESS','MCP_VERSION','MCP_CURRENCY') THEN RAISE; END IF;
        validation_error:=SQLERRM;
      END;
    END IF;
    RETURN jsonb_build_object('id',r.id,'version',r.version,'expiresAt',r.expires_at,
      'snapshot',r.snapshot,'receipt',r.receipt,'changed',r.receipt IS NULL AND r.snapshot IS DISTINCT FROM plan,
      'current',CASE WHEN r.snapshot IS DISTINCT FROM plan THEN plan END,'error',validation_error);
  END IF;
  IF p_version IS DISTINCT FROM r.version THEN RAISE EXCEPTION 'MCP_VERSION'; END IF;
  IF r.receipt IS NOT NULL THEN
    IF r.receipt->>'decision'<>p_action THEN RAISE EXCEPTION 'MCP_VERSION'; END IF;
    RETURN r.receipt;
  END IF;

  IF p_action='approve' THEN
    plan:=CASE WHEN r.snapshot->>'intent'='reclass' THEN public.erp27_mcp_reclass_plan(p_company,r.args) WHEN r.snapshot->>'intent'='rebuild'
    THEN public.erp27_mcp_rebuild_plan(p_company,actor_id,r.args) ELSE public.erp27_mcp_plan(p_company,r.args) END;
    IF r.snapshot IS DISTINCT FROM plan THEN RAISE EXCEPTION 'MCP_VERSION'; END IF;
    IF r.expires_at<=clock_timestamp() OR public.erp27_mcp_binding(p_company,actor_id) IS DISTINCT FROM k.binding
      OR public.fiscal_dossier_staff(p_company,'CONTADOR') IS NOT TRUE THEN RAISE EXCEPTION 'MCP_ACCESS'; END IF;
    IF plan->>'intent'='reclass' THEN
      result:=public.erp27_mcp_apply_reclass(p_company,r.id,plan);
    ELSIF plan->>'intent'='rebuild' THEN
      result:=public.erp27_mcp_confirm_rebuild(p_company,r.id,plan);
    ELSIF plan->>'intent'='link' THEN
      selection:=jsonb_build_array(plan->'links'->0);
      result:=public.erp27_bank(p_company,plan->>'bankId',(plan->>'year')::int,(plan->>'month')::int,selection)
        ||jsonb_build_object('id',plan->'journals'->0->>'id');
    ELSIF plan->>'intent'='journal' AND plan->>'currency'='MXN' THEN
      result:=public.erp_post_bank_line(p_company,plan->>'lineId',plan->'movements');
    ELSE RAISE EXCEPTION 'MCP_REVIEW'; END IF;
  END IF;
  ack:=jsonb_build_object('id',r.id,'version',r.version,'decision',p_action,'at',clock_timestamp(),
    'actor',actor_id,'journal',result->>'id','intent',r.snapshot->>'intent','group',result->>'group');
  UPDATE public.erp27_mcp_requests SET receipt=ack WHERE id=r.id;
  RETURN ack;
END $function$;

CREATE OR REPLACE FUNCTION public.erp27_mcp_oauth_call(p_issuer text, p_subject text, p_client text, p_prepare boolean, p_action text, p_args jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_key public.erp27_mcp_keys; v_result jsonb; v_id uuid;
BEGIN
 SELECT o.key_id INTO v_id FROM public.erp27_mcp_oauth_keys o
   WHERE o.issuer=p_issuer AND o.subject=p_subject AND o.client_id=p_client FOR SHARE;
 SELECT k.* INTO v_key FROM public.erp27_mcp_keys k
   WHERE k.id=v_id AND k.revoked_at IS NULL AND k.expires_at>clock_timestamp() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'MCP_OAUTH_ACCESS' USING ERRCODE='42501'; END IF;
 IF p_action IN ('preparar_poliza','preparar_cruce_reconstruido','preparar_reclasificacion')
   AND NOT (p_prepare IS TRUE AND v_key.permission='prepare')
   THEN RAISE EXCEPTION 'MCP_OAUTH_ACCESS' USING ERRCODE='42501'; END IF;
 IF p_action IS NULL OR p_action NOT IN ('expediente_poliza','estado_recepcion','access','consultar_estados','consultar_cuentas','consultar_solicitud',
   'recepcion_bancaria','control_periodo','conciliacion_libro','candidatos_reconstruccion',
   'preparar_poliza','preparar_cruce_reconstruido','preparar_reclasificacion')
 THEN RAISE EXCEPTION 'MCP_TOOL'; END IF;
 v_result:=public.erp27_mcp_call(v_key.digest,p_action,p_args);
 IF p_action='access' THEN
   RETURN jsonb_build_object('profileId',v_key.id,'scope',
     CASE WHEN p_prepare IS TRUE THEN v_result->>'scope' ELSE 'read' END);
 END IF;
 RETURN v_result;
EXCEPTION WHEN raise_exception THEN
 IF SQLERRM='MCP_ACCESS' THEN RAISE EXCEPTION 'MCP_OAUTH_ACCESS' USING ERRCODE='42501'; END IF;
 RAISE;
END $function$;
