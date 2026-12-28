-- Diagnóstico del libro tradicional. No cambia estados, pólizas ni entregas.
-- La vista del CFDI y el expediente leen la última comprobación del mismo
-- documento, empresa y UUID. Un resultado posterior contradictorio invalida
-- la fecha antigua. La consulta interactiva conserva las RLS de las dos tablas.
CREATE INDEX lp_sat_checks_document ON public.sat_checks(company_id,doc,checked_at DESC,id DESC);

CREATE FUNCTION public.erp_cfdi_checks(p_company text,p_ids text[])
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' SET timezone='UTC' AS $fn$
  WITH selected AS MATERIALIZED (
    SELECT d.id,d.uuid,d.tipo_comprobante,d.status_sat,d.last_sat_check_at,d.is_foreign_no_cfdi
    FROM public.cfdi_documents d
    WHERE cardinality(p_ids) BETWEEN 1 AND 100 AND d.company_id=p_company AND d.id=ANY(p_ids)
  ), pairs AS MATERIALIZED (
    -- Una pareja exige XML, timbres, emisor, receptor y aplicaciones compatibles.
    -- La relación 04 no acredita una cancelación ni la existencia de un acuse.
    SELECT s.original_uuid,s.nuevo_uuid,jsonb_build_object(
      'originalUuid',s.original_uuid,'originalFolio',concat(o.serie,o.folio),
      'replacementUuid',s.nuevo_uuid,'replacementFolio',s.nuevo_folio,
      'relation','04','source','vault_xml','cancellationReceipt','unknown',
      'originalSatStatus',o.status_sat,'cancellationStatus',nullif(o.estatus_cancelacion,'')) AS item
    FROM public.erp_rep_pares(p_company) s
    JOIN public.cfdi_documents o ON o.company_id=p_company AND o.id=s.original_id
    WHERE EXISTS (SELECT FROM selected d WHERE d.tipo_comprobante='P'
      AND upper(d.uuid) IN (s.original_uuid,s.nuevo_uuid))
  )
  SELECT coalesce(jsonb_object_agg(d.id,jsonb_build_object(
    'uuid',d.uuid,'satStatus',d.status_sat,
    'substitutions',CASE WHEN d.tipo_comprobante='P' THEN coalesce((
      SELECT jsonb_agg(p.item ORDER BY p.original_uuid,p.nuevo_uuid)
      FROM pairs p WHERE upper(d.uuid) IN (p.original_uuid,p.nuevo_uuid)
    ),'[]'::jsonb) ELSE '[]'::jsonb END,
    'satCheckedAt',CASE WHEN NOT coalesce(d.is_foreign_no_cfdi,false) AND d.status_sat IN ('VIGENTE','CANCELADO')
      THEN CASE WHEN s.status=d.status_sat THEN s.checked_at WHEN s.status IS NULL THEN d.last_sat_check_at END END,
    'satSource',CASE WHEN s.status=d.status_sat AND s.status IN ('VIGENTE','CANCELADO')
      AND NOT coalesce(d.is_foreign_no_cfdi,false) AND s.source IN ('manual','metadata','uuid')
      THEN s.source ELSE 'vault' END)), '{}'::jsonb)
  FROM selected d LEFT JOIN LATERAL (
    SELECT h.status,h.checked_at,h.source FROM public.sat_checks h
    WHERE h.company_id=p_company AND h.doc=d.id AND h.uuid=upper(d.uuid)
    ORDER BY h.checked_at DESC,h.id DESC LIMIT 1
  ) s ON true
$fn$;
REVOKE ALL ON FUNCTION public.erp_cfdi_checks(text,text[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.erp_cfdi_checks(text,text[]) TO authenticated;

-- Se conserva la autorización del vínculo y del libro. El identificador de
-- empresa proviene de la credencial, nunca de los argumentos del asistente.
DO $bank$
DECLARE ddl text:=pg_get_functiondef('public.erp27_mcp_bank_month(text,public.lc_links,int,int,uuid,uuid)'::regprocedure);
  needle text:=$q$jsonb_build_object('month',mon,'catalogAvailable'$q$;
BEGIN
  IF strpos(ddl,needle)=0 THEN RAISE EXCEPTION 'Revisar el contrato de recepción bancaria'; END IF;
  EXECUTE replace(ddl,needle,$q$jsonb_build_object('company',c,'month',mon,'catalogAvailable'$q$);

  -- En un grupo la línea guarda también el primer movimiento a modo de
  -- puntero. Sólo sus aplicaciones son importes. Preservar la versión del
  -- cursor y los permisos de las funciones existentes al ajustar la lectura.
  ddl:=pg_get_functiondef('public.erp27_mcp_legacy_applied(text,text,text,text,numeric)'::regprocedure);
  needle:=$q$WHERE b.company_id=c AND b.id=$2 AND m.account_id=account$q$;
  IF strpos(ddl,needle)=0 THEN RAISE EXCEPTION 'Revisar las aplicaciones del auxiliar'; END IF;
  EXECUTE replace(ddl,needle,needle||$q$
      AND NOT EXISTS(SELECT FROM public.bank_statement_matches grouped
        WHERE grouped.company_id=c AND grouped.bank_line_id=b.id)$q$);

  ddl:=pg_get_functiondef('public.erp27_mcp_bank_read(text,uuid,text,jsonb)'::regprocedure);
  needle:=$q$WHERE bl.company_id=c AND bl.id=r.local_id AND bl.account_id=doc.account_id$q$;
  IF strpos(ddl,needle)=0 THEN RAISE EXCEPTION 'Revisar el cruce del auxiliar'; END IF;
  EXECUTE replace(ddl,needle,needle||$q$
           AND NOT EXISTS(SELECT FROM public.bank_statement_matches grouped
             WHERE grouped.company_id=c AND grouped.bank_line_id=bl.id)$q$);
END $bank$;

-- El UUID del evento y la versión del envío son identificadores diferentes.
-- La fecha de recepción no reemplaza el día efectivo informado en el evento.
CREATE INDEX lp_mcp_inbox_date ON public.lc_proposals(company_id,(data->>'date'),version,id);
CREATE OR REPLACE FUNCTION public.erp27_mcp_inbox(c text,args jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $$
DECLARE start_ date; end_ date; skip_ int;
  guid constant text:='^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$';
BEGIN
 IF jsonb_typeof(args) IS DISTINCT FROM 'object'
    OR args-ARRAY['year','month','day','eventId','version','uuid','offset']<>'{}'
    OR jsonb_typeof(args->'year') IS DISTINCT FROM 'number' OR args->>'year' !~ '^(20[0-9]{2}|21[0-9]{2}|2200)$'
    OR jsonb_typeof(args->'month') IS DISTINCT FROM 'number' OR args->>'month' !~ '^([1-9]|1[0-2])$'
    OR (args?'day' AND (jsonb_typeof(args->'day')<>'number' OR args->>'day' !~ '^([1-9]|[12][0-9]|3[01])$'))
    OR (args?'offset' AND (jsonb_typeof(args->'offset')<>'number' OR args->>'offset' !~ '^([0-9]{1,6}|1000000)$'))
    OR (args?'eventId' AND (jsonb_typeof(args->'eventId')<>'string' OR args->>'eventId' !~ guid))
    OR (args?'uuid' AND (jsonb_typeof(args->'uuid')<>'string' OR args->>'uuid' !~* guid))
    OR (args?'version' AND (jsonb_typeof(args->'version')<>'string' OR args->>'version' !~ '^[0-9]{1,18}$'))
    THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
 skip_:=coalesce((args->>'offset')::int,0);
 start_:=make_date((args->>'year')::int,(args->>'month')::int,1);
 end_:=(start_+interval '1 month')::date;
 IF args?'day' THEN
   start_:=start_+((args->>'day')::int-1);
   IF start_>=end_ THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
   end_:=start_+1;
 END IF;
 RETURN (WITH selected AS (
   SELECT p.* FROM public.lc_proposals p WHERE p.company_id=c
    AND (NOT args?'eventId' OR p.id=(args->>'eventId')::uuid)
    AND (NOT args?'version' OR p.version=(args->>'version')::bigint)
    AND p.data->>'date'>=start_::text AND p.data->>'date'<end_::text
    AND (NOT args?'uuid' OR upper(args->>'uuid') IN (upper(p.data->>'uuid'),upper(p.data->>'relatedUuid')) )
   ORDER BY p.version,p.id LIMIT 51 OFFSET skip_
 ), page AS (
   SELECT p.* FROM selected p ORDER BY p.version,p.id LIMIT 50
 )
 SELECT jsonb_build_object('view','inbox','asOf',statement_timestamp(),'sourcePaused',l.source_paused,
   'lastContact',l.last_contact_at,'sourceInventoryConfirmed',false,
   'nextOffset',CASE WHEN (SELECT count(*) FROM selected)>50 THEN skip_+50 END,
   'events',coalesce((SELECT jsonb_agg(jsonb_build_object('eventId',p.id,'kind',p.kind,'version',p.version::text,
     'uuid',CASE WHEN p.data->>'uuid' ~* guid THEN p.data->>'uuid' END,
     'relatedUuid',CASE WHEN p.data->>'relatedUuid' ~* guid THEN p.data->>'relatedUuid' END,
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


CREATE OR REPLACE FUNCTION public.erp27_mcp_file(c text,args jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $$
DECLARE ids text[]; docs text[]; suggestions jsonb:='[]'; result jsonb; target text:=args->>'journalId'; line_ text:=args->>'lineId';
  checks_ jsonb; pairs_ jsonb; selector text; jkey jsonb:=args->'journal'; missing_ text[];
  document_ text:=upper(args->>'uuid'); guid constant text:='^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$';
BEGIN
 IF jsonb_typeof(args) IS DISTINCT FROM 'object'
   OR args-ARRAY['journalId','uuid','lineId','sourceId','folio','journal','sourceReference']<>'{}'
   OR (SELECT count(*) FROM jsonb_object_keys(args))<>1
   THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
 SELECT jsonb_object_keys(args) INTO selector;
 IF selector='journal' THEN
   IF jsonb_typeof(jkey)<>'object' OR jkey-ARRAY['type','folio','month','year']<>'{}'
     OR jsonb_typeof(jkey->'type') IS DISTINCT FROM 'string' OR jkey->>'type' NOT IN ('DIARIO','INGRESO','EGRESO')
     OR jsonb_typeof(jkey->'folio') IS DISTINCT FROM 'number' OR jkey->>'folio' !~ '^[1-9][0-9]{0,9}$'
     OR jsonb_typeof(jkey->'month') IS DISTINCT FROM 'number' OR jkey->>'month' !~ '^([1-9]|1[0-3])$'
     OR jsonb_typeof(jkey->'year') IS DISTINCT FROM 'number' OR jkey->>'year' !~ '^(20[0-9]{2}|21[0-9]{2}|2200)$'
     THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
   IF (jkey->>'folio')::bigint>2147483647 THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
   SELECT p.id INTO target FROM public.polizas p WHERE p.company_id=c AND p.tipo=jkey->>'type'
     AND p.ejercicio=(jkey->>'year')::int AND p.periodo=(jkey->>'month')::int AND p.folio=(jkey->>'folio')::int;
 ELSIF jsonb_typeof(args->selector)<>'string'
   OR (selector IN ('lineId','journalId') AND args->>selector !~ '^[a-zA-Z0-9._:-]{1,120}$')
   OR (selector IN ('folio','sourceReference') AND args->>selector !~ '^[A-Za-z0-9._/-]{1,80}$')
   OR (selector IN ('sourceId','uuid') AND args->>selector !~* guid)
   THEN RAISE EXCEPTION 'MCP_INPUT';
 ELSIF selector='sourceReference' THEN
   -- Una referencia de compra sólo es identificable si llegó vinculada a un
   -- UUID único. No usar el concepto de la póliza, la fecha ni una suma.
   WITH matches AS (
     SELECT upper(d.uuid) doc FROM public.lc_proposals q JOIN public.cfdi_documents d
       ON d.company_id=c AND upper(d.uuid)=upper(q.data->>'uuid') AND d.direction='RECIBIDO'
       AND upper(d.emisor_rfc)=upper(q.data->>'rfc') AND d.moneda=q.data->>'currency'
       AND q.data->'amount'=to_jsonb(d.total)
     WHERE q.company_id=c AND q.kind='purchase' AND q.status IN ('linked','approved')
       AND q.data->>'state'='active' AND q.data->>'reference'=args->>'sourceReference'
       AND q.data->>'uuid' ~* guid AND NOT EXISTS(SELECT FROM public.lc_proposals newer
         WHERE newer.company_id=c AND newer.kind=q.kind AND newer.source=q.source AND newer.version>q.version)
   ) SELECT min(doc) INTO document_ FROM matches HAVING count(DISTINCT doc)=1;
 END IF;
 IF args?'sourceId' THEN
   SELECT min(o.line_id) INTO line_ FROM public.erp27_bank_origin o
   WHERE o.company_id=c AND o.source_id=(args->>'sourceId')::uuid HAVING count(*)=1;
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
       AND NOT EXISTS(SELECT FROM public.bank_statement_matches t WHERE t.company_id=c AND t.bank_line_id=b.id)
   UNION SELECT t.poliza_id FROM public.bank_statement_matches t WHERE t.company_id=c AND t.bank_line_id=line_
 )
 SELECT coalesce(array_agg(p.id),'{}') INTO ids FROM public.polizas p JOIN entry e ON e.id=p.id WHERE p.company_id=c;
 WITH seed AS MATERIALIZED (
   SELECT upper(d.uuid) uuid FROM public.cfdi_documents d WHERE d.company_id=c AND
     (upper(d.uuid)=document_ OR upper(concat(d.serie,d.folio))=upper(args->>'folio')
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
 -- Si el XML acredita una sustitución, la búsqueda por cualquiera de los
 -- dos REP debe abrir el mismo expediente. No inferir el trámite del SAT.
 IF cardinality(docs)>100 THEN RAISE EXCEPTION 'MCP_NARROW'; END IF;
 checks_:=public.erp_cfdi_checks(c,ARRAY(SELECT d.id FROM public.cfdi_documents d
   WHERE d.company_id=c AND upper(d.uuid)=ANY(docs)));
 SELECT coalesce(jsonb_agg(DISTINCT pair ORDER BY pair),'[]') INTO pairs_
 FROM jsonb_each(checks_) x CROSS JOIN LATERAL jsonb_array_elements(x.value->'substitutions') pair;
 SELECT coalesce(array_agg(DISTINCT u),'{}') INTO docs FROM (
   SELECT unnest(docs) u UNION ALL SELECT pair->>'originalUuid' FROM jsonb_array_elements(pairs_) pair
   UNION ALL SELECT pair->>'replacementUuid' FROM jsonb_array_elements(pairs_) pair
 ) candidates;
 SELECT coalesce(array_agg(DISTINCT j.id),'{}') INTO ids FROM (
   SELECT p.id FROM public.polizas p WHERE p.company_id=c AND (p.id=ANY(ids) OR upper(p.cfdi_uuid)=ANY(docs))
   UNION SELECT d.poliza_id FROM public.cfdi_documents d WHERE d.company_id=c AND upper(d.uuid)=ANY(docs)
   UNION SELECT l.poliza_id FROM public.poliza_cfdis l WHERE l.company_id=c AND upper(l.cfdi_uuid)=ANY(docs)
   UNION SELECT m.poliza_id FROM public.poliza_movements m JOIN public.polizas p ON p.id=m.poliza_id
     WHERE p.company_id=c AND upper(m.cfdi_uuid)=ANY(docs)
 ) j WHERE j.id IS NOT NULL;
 IF cardinality(ids)>40 OR cardinality(docs)>100 THEN RAISE EXCEPTION 'MCP_NARROW'; END IF;

 IF pairs_<>'[]'::jsonb THEN
   missing_:=ARRAY(SELECT d.id FROM public.cfdi_documents d
     WHERE d.company_id=c AND upper(d.uuid)=ANY(docs) AND NOT checks_?d.id);
   IF cardinality(missing_)>0 THEN checks_:=checks_||public.erp_cfdi_checks(c,missing_); END IF;
 END IF;
 SELECT jsonb_build_object('company',c,'selector',selector,'substitutions',pairs_,
   'selectedJournalId',CASE WHEN selector IN ('journal','journalId') AND target=ANY(ids) THEN target END,
   'view','file','asOf',statement_timestamp(),'scope','traditional',
   'candidates',coalesce((SELECT jsonb_agg(v-'version') FROM jsonb_array_elements(suggestions) v),'[]'),
   'documents',coalesce((SELECT jsonb_agg(jsonb_build_object('uuid',d.uuid,'folio',concat(d.serie,d.folio),
    'direction',d.direction,'type',d.tipo_comprobante,'method',d.metodo_pago,'issued',d.fecha::date,
    'currency',d.moneda,'amount',d.total::text,'journalId',d.poliza_id,'relatedUuid',d.uuid_relacionado,
    'satStatus',CASE WHEN d.is_foreign_no_cfdi THEN 'not_applicable' ELSE coalesce(d.status_sat,'unknown') END,
    'satCheckedAt',checks_->d.id->'satCheckedAt','satSource',coalesce(checks_->d.id->>'satSource','vault'),
    'source','vault','cancellationStatus',nullif(d.estatus_cancelacion,''),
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
        'sourceId',o.source_id,'accountId',b.account_id,'statementId',(e.document).statement_id,
        'version',(e.document).version,'bankId',(e.document).payload->>'bankId','individual',v.individual,
        'date',b.fecha::date,'signedAmount',(b.abono_banco-b.cargo_banco)::text,
        'matched',v.nominal::text,'currency',ac.currency,'account',ac.code) ORDER BY b.id,v.movement)
       FROM (
         SELECT s.id line,s.matched_movement_id movement,abs(s.abono_banco-s.cargo_banco) nominal,true AS individual
         FROM public.bank_statement_lines s JOIN public.poliza_movements pm ON pm.id=s.matched_movement_id
         WHERE s.company_id=c AND pm.poliza_id=p.id
           AND NOT EXISTS(SELECT FROM public.bank_statement_matches t WHERE t.company_id=c AND t.bank_line_id=s.id)
         UNION ALL SELECT t.bank_line_id,t.movement_id,t.matched_amount,false FROM public.bank_statement_matches t
          WHERE t.company_id=c AND t.poliza_id=p.id
       ) v JOIN public.bank_statement_lines b ON b.company_id=c AND b.id=v.line
       JOIN public.accounts ac ON ac.id=b.account_id AND ac.company_id=c
       LEFT JOIN public.erp27_bank_origin o ON o.company_id=c AND o.line_id=b.id
       LEFT JOIN LATERAL (
         SELECT doc AS document FROM public.erp27_bank_evidence doc JOIN public.lc_links l ON l.company_id=c
           AND l.active AND l.revoked_at IS NULL AND doc.payload->>'org'=l.org_id::text AND doc.starts>=l.cutoff
         WHERE doc.company_id=c AND doc.statement_id=o.statement_id ORDER BY doc.version DESC LIMIT 1
       ) e ON (e.document).account_id=b.account_id AND (e.document).payload->>'status'='verified'
         AND (e.document).payload->>'currency'=ac.currency AND b.fecha::date BETWEEN (e.document).starts AND (e.document).ends
         AND public.erp27_mcp_document_current(e.document)
         AND EXISTS(SELECT FROM public.erp27_mcp_bank_rows(e.document,NULL,b.fecha::date,b.fecha::date) r
           WHERE r.local_id=b.id AND r.source_id=o.source_id)
         -- Un vínculo del auxiliar puede existir en una póliza aún en borrador.
         -- El estado de aprobación se informa por separado en reviewStatus.
         AND EXISTS(SELECT FROM public.poliza_movements pm
           WHERE pm.poliza_id=p.id AND pm.id=v.movement AND pm.account_id=b.account_id
             AND (NOT v.individual OR
               (CASE WHEN ac.currency='USD' THEN public.erp27_usd_amount(pm.cargo_me,pm.abono_me,pm.tipo_cambio,pm.cargo,pm.abono)
                  ELSE pm.cargo-pm.abono END)=b.abono_banco-b.cargo_banco))),'[]')) ORDER BY p.fecha,p.id)
     FROM public.polizas p LEFT JOIN public.cfdi_documents d ON d.company_id=c AND d.poliza_id=p.id AND upper(d.uuid)=upper(p.cfdi_uuid)
     CROSS JOIN LATERAL (
       SELECT sum(x.cargo) dr,sum(x.abono) cr,jsonb_agg(jsonb_build_object('movementId',x.id,'code',x.account_code,
         'debit',x.cargo::text,'credit',x.abono::text,'currency',a.currency,'rate',x.tipo_cambio::text,'uuid',x.cfdi_uuid)
         ORDER BY x.line_position,x.id) rows_
       FROM public.poliza_movements x LEFT JOIN public.accounts a ON a.id=x.account_id AND a.company_id=c WHERE x.poliza_id=p.id
     ) m WHERE p.company_id=c AND p.id=ANY(ids)),'[]')) INTO result;
 IF result->'journals'='[]' AND result->'documents'='[]' AND result->'candidates'='[]' THEN
   result:=result||jsonb_build_object('reason','no_local_match','message',CASE selector
     WHEN 'folio' THEN 'El folio corresponde a la serie y folio de un CFDI en la Bóveda local. Prueba su UUID, journal para una póliza o sourceReference para una compra.'
     WHEN 'sourceReference' THEN 'No hay un vínculo de compra único y verificado en esta empresa. Usa el UUID o el folio fiscal del proveedor.'
     WHEN 'journal' THEN 'No hay una póliza local con ese tipo, folio, periodo y ejercicio. Comprueba el mes contable o usa journalId.'
     ELSE 'Sin documentos ni pólizas asociados en la Bóveda y el libro tradicional de esta empresa. Comprueba el UUID o usa journalId.' END);
 END IF;
 IF octet_length(result::text)>200000 THEN RAISE EXCEPTION 'MCP_NARROW'; END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.erp27_mcp_file(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;



NOTIFY pgrst,'reload schema';
