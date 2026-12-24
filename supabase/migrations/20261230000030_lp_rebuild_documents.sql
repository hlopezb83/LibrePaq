-- El libro original, los comprobantes y sus vínculos operativos quedan separados.
-- La propuesta se vuelve a calcular en PostgreSQL en la preparación y en la
-- aprobación. El cliente no elige el tipo de cambio de un documento del ADD.
CREATE UNIQUE INDEX rebuild_one_document_per_run ON public.rebuild_post_events
 (run_id,(detail#>>'{source,id}')) WHERE step='approve' AND detail ? 'source';
CREATE UNIQUE INDEX rebuild_one_uuid_per_run ON public.rebuild_post_events
 (run_id,upper(detail#>>'{source,uuid}')) WHERE step='approve' AND detail ? 'source';

CREATE FUNCTION public.rebuild_doc_day(d public.cfdi_documents) RETURNS date
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT CASE WHEN d.is_foreign_no_cfdi THEN (d.fecha AT TIME ZONE 'UTC')::date
    ELSE (d.fecha AT TIME ZONE 'America/Mexico_City')::date END
$$;
CREATE FUNCTION public.rebuild_doc_digest(d public.cfdi_documents) RETURNS text
LANGUAGE sql STABLE SET search_path='' SET timezone='UTC' AS $$
 SELECT encode(sha256(convert_to((to_jsonb(d)-ARRAY['deductible_pct','last_sat_check_at'])::text,'UTF8')),'hex')
$$;
CREATE FUNCTION public.rebuild_doc_exclusion(d public.cfdi_documents,r public.rebuild_runs) RETURNS text
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE incoming boolean:=d.direction='RECIBIDO'; local_rfc text;
BEGIN
 IF d.company_id IS DISTINCT FROM r.company_id OR extract(year FROM public.rebuild_doc_day(d))<>r.fiscal_year
    THEN RETURN 'El comprobante pertenece a otro ejercicio.'; END IF;
 IF d.status_sat IS DISTINCT FROM 'VIGENTE' OR nullif(btrim(d.uuid),'') IS NULL
    THEN RETURN 'Verifica la vigencia y el identificador del documento.'; END IF;
 IF d.poliza_id IS NOT NULL OR EXISTS(SELECT FROM public.rebuild_post_events e WHERE e.run_id=r.id AND e.step='approve'
    AND (e.detail#>>'{source,id}'=d.id OR upper(e.detail#>>'{source,uuid}')=upper(d.uuid)))
    OR EXISTS(SELECT FROM public.polizas p WHERE p.company_id=r.company_id AND upper(p.cfdi_uuid)=upper(d.uuid))
    OR EXISTS(SELECT FROM public.poliza_movements m JOIN public.polizas j ON j.id=m.poliza_id
       WHERE j.company_id=r.company_id AND upper(m.cfdi_uuid)=upper(d.uuid)) THEN RETURN 'El comprobante ya se contabilizó.'; END IF;
 IF d.tipo_comprobante<>'I' OR d.metodo_pago IS DISTINCT FROM 'PPD' OR d.direction NOT IN ('EMITIDO','RECIBIDO')
    OR nullif(btrim(d.uuid_relacionado),'') IS NOT NULL OR coalesce(d.related_docs,'[]') NOT IN ('[]','{}','null')
    THEN RETURN 'Solo se admiten facturas de crédito PPD sin documentos relacionados. Revisa pagos y notas por separado.'; END IF;
 SELECT upper(btrim(rfc)) INTO local_rfc FROM public.companies WHERE id=r.company_id;
 IF local_rfc IS DISTINCT FROM upper(btrim(CASE WHEN incoming THEN d.receptor_rfc ELSE d.emisor_rfc END))
    THEN RETURN 'Revisa el RFC y la dirección del comprobante.'; END IF;
 IF d.is_foreign_no_cfdi THEN
   IF NOT incoming OR d.serie IS DISTINCT FROM 'EXT' OR nullif(btrim(d.folio),'') IS NULL OR
    coalesce(upper(btrim(d.review_origin->>'country')),'') !~ '^[A-Z]{3}$' OR upper(btrim(d.review_origin->>'country'))='MEX'
    OR nullif(btrim(d.review_origin->>'taxId'),'') IS NULL OR d.uuid LIKE 'EXT-LC-%'
    OR NOT EXISTS(SELECT FROM public.erp27_reviews v WHERE v.company_id=r.company_id AND v.document_id=d.id AND v.document_uuid=d.uuid)
    THEN RETURN 'Verifica país, identificación fiscal, folio y registro de la invoice. Las compras del puente conservan su flujo.'; END IF;
 ELSE
   IF nullif(btrim(d.xml_raw),'') IS NULL OR d.uuid !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    OR (incoming AND coalesce(d.deductible_pct,100)<>100)
    THEN RETURN 'Revisa el XML, el UUID y el tratamiento del comprobante.'; END IF;
 END IF;
 IF incoming AND (concat_ws(' ',d.validacion_efos,d.sat_validacion_efos) ~* '(presunt|definitiv)'
    OR EXISTS(SELECT FROM public.sat_efos_69b f WHERE upper(f.rfc)=upper(btrim(d.emisor_rfc))
       AND concat_ws(' ',f.situacion,f.status) ~* '(presunt|definitiv)')
    OR EXISTS(SELECT FROM public.third_parties t WHERE t.company_id=r.company_id AND upper(t.rfc)=upper(btrim(d.emisor_rfc))
       AND t.estatus_69b ~* '(presunt|definitiv)')) THEN RETURN 'El proveedor requiere revisión del despacho.'; END IF;
 IF d.moneda IS NULL OR d.moneda NOT IN ('MXN','USD') OR d.tipo_cambio_invalido IS TRUE OR
    (d.moneda='USD' AND (d.tipo_cambio IS NULL OR d.tipo_cambio<=0 OR d.tipo_cambio>999999 OR d.tipo_cambio<>round(d.tipo_cambio,8)))
    OR (d.moneda='MXN' AND coalesce(d.tipo_cambio,1)<>1) THEN RETURN 'Revisa moneda y tipo de cambio del documento.'; END IF;
 IF d.total IS NULL OR d.subtotal IS NULL OR d.total<=0 OR d.subtotal<=coalesce(d.descuento,0)
    OR coalesce(d.ieps_trasladado,0)<>0 OR coalesce(d.ieps_retenido,0)<>0
    OR coalesce(d.iva_retenido,0)>coalesce(d.iva_trasladado,0)
    OR EXISTS(SELECT FROM unnest(ARRAY[d.total,d.subtotal,d.descuento,d.iva_trasladado,d.iva_retenido,d.isr_retenido]) n
       WHERE n<0 OR n<>round(n,2) OR n>9999999999999.99)
    OR d.subtotal-coalesce(d.descuento,0)+coalesce(d.iva_trasladado,0)-coalesce(d.iva_retenido,0)-coalesce(d.isr_retenido,0)<>d.total
    THEN RETURN 'La base, el IVA, las retenciones y el total deben cuadrar al centavo. Revisa los otros impuestos.'; END IF;
 RETURN NULL;
END $$;

-- Controles de tipo por identidad de libro. Nunca adivinar un auxiliar de IVA
-- o una cuenta bancaria a partir del orden del catálogo.
CREATE FUNCTION public.rebuild_doc_plan(r public.rebuild_runs,bk uuid,choice jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path='' SET timezone='UTC' AS $$
DECLARE
 d public.cfdi_documents; excluded text; dt date; received boolean; factor numeric; face numeric;
 operation public.rebuild_accounts; counterparty public.rebuild_accounts; operation_type text; counter_type text;
 line_id uuid; nominal numeric; pesos numeric; item record; entries jsonb:='[]'; decision text;
BEGIN
 IF jsonb_typeof(choice) IS DISTINCT FROM 'object' OR choice-ARRAY['id','operation','counter']<>'{}'
   OR NOT EXISTS(SELECT FROM public.rebuild_books WHERE id=bk AND run_id=r.id) THEN RAISE invalid_parameter_value; END IF;
 SELECT * INTO d FROM public.cfdi_documents WHERE id=choice->>'id' AND company_id=r.company_id;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 excluded:=public.rebuild_doc_exclusion(d,r);
 IF excluded IS NOT NULL THEN RAISE EXCEPTION '%',excluded USING ERRCODE='22023'; END IF;
 dt:=public.rebuild_doc_day(d); received:=d.direction='RECIBIDO'; factor:=coalesce(d.tipo_cambio,1);
 face:=d.subtotal-coalesce(d.descuento,0);
 SELECT * INTO operation FROM public.rebuild_accounts WHERE book_id=bk AND id=(choice->>'operation')::uuid
   AND postable AND NOT is_bank AND currency='MXN';
 SELECT * INTO counterparty FROM public.rebuild_accounts WHERE book_id=bk AND id=(choice->>'counter')::uuid
   AND postable AND NOT is_bank AND currency=d.moneda;
 SELECT x->>'type' INTO operation_type FROM jsonb_array_elements(r.source_catalog->'accounts') x WHERE x->>'id'=operation.source_id;
 SELECT x->>'type' INTO counter_type FROM jsonb_array_elements(r.source_catalog->'accounts') x WHERE x->>'id'=counterparty.source_id;
 IF operation_type IS NULL OR counter_type IS NULL OR operation.id=counterparty.id OR
    (received AND (operation_type NOT IN ('COSTOS','GASTOS','ACTIVO') OR counter_type<>'PASIVO'
       OR counterparty.sat_group !~ '^201([.]|$)' OR counterparty.nature<>'ACREEDORA'
       OR operation.nature<>'DEUDORA' OR operation.sat_group ~ '^(10[1-5]|11[389])([.]|$)'))
    OR (NOT received AND (operation_type<>'INGRESOS' OR counter_type<>'ACTIVO' OR counterparty.sat_group !~ '^105([.]|$)'
       OR operation.nature<>'ACREEDORA' OR counterparty.nature<>'DEUDORA'))
    THEN RAISE EXCEPTION 'Revisa los auxiliares de operación, proveedor o cliente y su moneda.' USING ERRCODE='22023'; END IF;
 FOR item IN SELECT * FROM (VALUES
    (operation.id, NULL::text,NULL::text,face,received),
    (counterparty.id,NULL,NULL,d.total,NOT received),
    (NULL::uuid,CASE WHEN received THEN '119-01-001' ELSE '209-01-001' END,CASE WHEN received THEN '119.01' ELSE '209.01' END,d.iva_trasladado,received),
    (NULL::uuid,CASE WHEN received THEN '216-02-002' ELSE '113-01-003' END,CASE WHEN received THEN '216.10' ELSE '113.01' END,d.iva_retenido,NOT received),
    (NULL::uuid,CASE WHEN received THEN '216-02-001' ELSE '113-02-003' END,CASE WHEN received THEN '216.01' ELSE '113.02' END,d.isr_retenido,NOT received)
   ) t(account,code,grouping,amount,dr) WHERE amount>0 LOOP
   line_id:=item.account;
   IF line_id IS NULL THEN
     SELECT a.id INTO line_id FROM public.rebuild_accounts a JOIN LATERAL jsonb_array_elements(r.source_catalog->'accounts') s
       ON s->>'id'=a.source_id WHERE a.book_id=bk AND a.code=item.code AND a.sat_group=item.grouping
       AND a.postable AND NOT a.is_bank AND a.currency='MXN' AND
       a.nature=CASE WHEN item.dr THEN 'DEUDORA' ELSE 'ACREEDORA' END AND
       s->>'type'=CASE WHEN item.dr THEN 'ACTIVO' ELSE 'PASIVO' END
       AND (item.code<>'216-02-002' OR (a.name ~* 'IVA' AND a.name ~* 'pendiente|PPD'));
     IF line_id IS NULL THEN RAISE EXCEPTION 'Falta el auxiliar compatible % para impuestos pendientes.',item.code USING ERRCODE='22023'; END IF;
   END IF;
   nominal:=item.amount; pesos:=round(nominal*factor,2);
   IF pesos<=0 OR pesos>9999999999999.99 THEN RAISE invalid_parameter_value; END IF;
   entries:=entries||jsonb_build_array(jsonb_build_object('account',line_id,'debit',CASE WHEN item.dr THEN pesos ELSE 0 END::text,
     'credit',CASE WHEN item.dr THEN 0 ELSE pesos END::text,'nominal',nominal::text));
 END LOOP;
 IF EXISTS(SELECT FROM jsonb_array_elements(entries) x HAVING count(*)<>count(DISTINCT x->>'account')
   OR sum((x->>'debit')::numeric)<>sum((x->>'credit')::numeric)) THEN
   RAISE EXCEPTION 'La conversión dejó una diferencia de redondeo. Revisa las partidas.' USING ERRCODE='22023'; END IF;
 SELECT v.decision INTO decision FROM public.erp27_reviews v WHERE v.company_id=r.company_id
   AND v.document_id=d.id AND v.document_uuid=d.uuid ORDER BY v.id DESC LIMIT 1;
 RETURN jsonb_build_object('date',dt,'period',extract(month FROM dt)::int,'lines',entries,'currency',d.moneda,'rate',factor::text,
   'source',jsonb_build_object('id',d.id,'uuid',d.uuid,'foreign',coalesce(d.is_foreign_no_cfdi,false),
     'name',CASE WHEN received THEN d.emisor_nombre ELSE d.receptor_nombre END,'folio',coalesce(d.folio,''),
     'direction',d.direction,'decision',decision,'total',d.total::text,'totalMxn',round(d.total*factor,2)::text,
     'hash',public.rebuild_doc_digest(d)));
END $$;

-- En el diario manual en dólares, el cliente entrega nominales, nunca pesos
-- calculados. Se rechaza incluso un centavo de diferencia en cualquiera de las dos monedas.
CREATE FUNCTION public.rebuild_usd_lines(bk uuid,raw_lines jsonb,fx text) RETURNS jsonb
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE entries jsonb;
BEGIN
 IF fx IS NULL OR fx !~ '^[0-9]{1,6}([.][0-9]{1,8})?$' OR fx::numeric<=0
   OR jsonb_typeof(raw_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(raw_lines) NOT BETWEEN 2 AND 100
   THEN RAISE invalid_parameter_value; END IF;
 IF EXISTS(SELECT FROM jsonb_array_elements(raw_lines) x LEFT JOIN public.rebuild_accounts a
    ON a.book_id=bk AND a.id::text=x->>'account' AND a.postable AND NOT a.is_bank AND a.currency='USD'
    WHERE a.id IS NULL OR x-ARRAY['account','credit','debit']<>'{}'
    OR jsonb_typeof(x->'debit') IS DISTINCT FROM 'string' OR jsonb_typeof(x->'credit') IS DISTINCT FROM 'string'
    OR x->>'debit' !~ '^(0|[1-9][0-9]{0,12})([.][0-9]{1,2})?$'
    OR x->>'credit' !~ '^(0|[1-9][0-9]{0,12})([.][0-9]{1,2})?$'
    OR ((x->>'debit')::numeric>0)=((x->>'credit')::numeric>0))
   OR EXISTS(SELECT FROM jsonb_array_elements(raw_lines) x HAVING count(*)<>count(DISTINCT x->>'account')
     OR sum((x->>'debit')::numeric)<>sum((x->>'credit')::numeric)) THEN RAISE invalid_parameter_value; END IF;
 SELECT jsonb_agg(jsonb_build_object('account',x->>'account','debit',round((x->>'debit')::numeric*fx::numeric,2)::text,
   'credit',round((x->>'credit')::numeric*fx::numeric,2)::text,
   'nominal',((x->>'debit')::numeric+(x->>'credit')::numeric)::text) ORDER BY pos) INTO entries
   FROM jsonb_array_elements(raw_lines) WITH ORDINALITY t(x,pos);
 IF EXISTS(SELECT FROM jsonb_array_elements(entries) x HAVING sum((x->>'debit')::numeric)<>sum((x->>'credit')::numeric)
   OR min((x->>'debit')::numeric+(x->>'credit')::numeric)<=0
   OR max((x->>'debit')::numeric+(x->>'credit')::numeric)>9999999999999.99) THEN RAISE invalid_parameter_value; END IF;
 RETURN entries;
END $$;

-- Separa los bloqueos del diario de las condiciones exclusivas de cierre.
-- La resolución posterior de un dictamen respeta sus versiones históricas.
CREATE FUNCTION public.rebuild_tax_alerts(r public.rebuild_runs) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE problems jsonb:='[]'; co text:=r.company_id; yr int:=r.fiscal_year;
BEGIN
 IF EXISTS(SELECT FROM public.cfdi_documents d WHERE d.company_id=co AND extract(year FROM public.rebuild_doc_day(d))=yr
    AND d.status_sat IS DISTINCT FROM 'VIGENTE') THEN
    problems:=problems||'["Verifica los comprobantes cancelados o sin vigencia."]'; END IF;
 IF EXISTS(SELECT FROM public.cfdi_documents d LEFT JOIN LATERAL (
    SELECT v.decision FROM public.erp27_reviews v WHERE v.company_id=d.company_id AND v.document_id=d.id
      AND v.document_uuid=d.uuid ORDER BY v.id DESC LIMIT 1) last_review ON true
    WHERE d.company_id=co AND extract(year FROM public.rebuild_doc_day(d))=yr AND d.is_foreign_no_cfdi
      AND d.direction='RECIBIDO' AND coalesce(last_review.decision,'Pendiente')='Pendiente') THEN
    problems:=problems||'["Faltan dictámenes de documentos sin CFDI. El contador debe resolverlos en el expediente fiscal."]'; END IF;
 RETURN problems;
END $$;

CREATE FUNCTION public.rebuild_unposted(r public.rebuild_runs) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS(SELECT FROM public.cfdi_documents d WHERE d.company_id=r.company_id
   AND extract(year FROM public.rebuild_doc_day(d))=r.fiscal_year AND d.tipo_comprobante<>'T' AND d.total>0
   AND NOT EXISTS(SELECT FROM public.rebuild_post_events e WHERE e.run_id=r.id AND e.step='approve'
     AND e.detail#>>'{source,id}'=d.id AND e.detail#>>'{source,uuid}'=d.uuid)
   AND NOT EXISTS(SELECT FROM public.polizas j WHERE j.company_id=d.company_id AND j.ejercicio=r.fiscal_year
      AND j.review_status='APROBADA' AND (j.id=d.poliza_id OR upper(j.cfdi_uuid)=upper(d.uuid)
      OR EXISTS(SELECT FROM public.poliza_movements m WHERE m.poliza_id=j.id AND upper(m.cfdi_uuid)=upper(d.uuid)))))
$$;

CREATE OR REPLACE FUNCTION public.rebuild_year_checks(r public.rebuild_runs,a uuid,b uuid) RETURNS jsonb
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
    (SELECT jsonb_agg(public.rebuild_doc_digest(e) ORDER BY e.id) FROM public.cfdi_documents e WHERE e.company_id=co),
    (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.id) FROM public.erp27_reviews e WHERE e.company_id=co),
    (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.id) FROM public.lc_proposals e WHERE e.company_id=co),
    (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.id) FROM public.fixed_assets e WHERE e.company_id=co),
    (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.id) FROM public.fixed_asset_depreciation_entries e WHERE e.company_id=co),
    (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.id) FROM public.fiscal_loss_carryforwards e WHERE e.company_id=co),
    (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.id) FROM public.inventory_periods e WHERE e.company_id=co),
    (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.id) FROM public.annual_tax_snapshots e WHERE e.company_id=co));
  digest:=encode(sha256(convert_to(dependencies::text,'UTF8')),'hex');
  RETURN jsonb_build_object('digest',digest,'alerts',to_jsonb(alerts)||public.rebuild_tax_alerts(r),
    'postingAlerts',alerts,'taxAlerts',public.rebuild_tax_alerts(r),'snapshot',public.rebuild_year_totals(a),
    'draft',public.rebuild_year_totals(b),'nextJournals',jsonb_array_length(next_year->'journals'));
END $$;

CREATE OR REPLACE FUNCTION public.exercise_posting(p_company text,p_year int,p_action text,p_data jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
DECLARE
 who uuid:=auth.uid(); mode text; r public.rebuild_runs; y public.rebuild_years; a uuid; b uuid; dest uuid;
 last_event public.rebuild_post_events; original public.rebuild_post_events; prior public.rebuild_post_events;
 revision_now int; req uuid; pack uuid; proof uuid; note text; op text; details jsonb; ledger jsonb;
 check_data jsonb; alerts jsonb; seal text; owner_ok boolean; pending boolean; completed boolean;
 result jsonb; choices jsonb; records jsonb; lines jsonb; dt date; per int; moves jsonb; basis jsonb; tax_alerts jsonb;
BEGIN
 SELECT permission INTO mode FROM public.rebuild_access WHERE company_id=p_company AND fiscal_year=p_year AND actor=who FOR SHARE;
 IF auth.role() IS DISTINCT FROM 'authenticated' OR who IS NULL OR mode IS NULL OR
    public.fiscal_dossier_staff(p_company,CASE WHEN mode='review' THEN 'CONTADOR' ELSE 'AUXILIAR' END) IS NOT TRUE
    THEN RAISE insufficient_privilege; END IF;
 IF p_action IS NULL OR p_action NOT IN ('list','prepare','review','approve','reject') OR
    jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR octet_length(p_data::text)>20000 OR
    (p_action='list' AND p_data<>'{}') THEN RAISE invalid_parameter_value; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('rebuild:'||p_company||':'||p_year,0));
 SELECT * INTO r FROM public.rebuild_runs WHERE company_id=p_company AND fiscal_year=p_year FOR SHARE;
 SELECT * INTO y FROM public.rebuild_years WHERE run_id=r.id FOR UPDATE;
 IF NOT FOUND OR y.generation=0 THEN RAISE insufficient_privilege; END IF;
 SELECT id INTO a FROM public.rebuild_books WHERE run_id=r.id AND kind='snapshot';
 SELECT id INTO b FROM public.rebuild_books WHERE run_id=r.id AND kind='draft';
 IF y.active_book=a OR NOT EXISTS(SELECT FROM public.rebuild_books WHERE id=y.active_book AND run_id=r.id
    AND kind IN ('draft','recovery')) THEN RAISE insufficient_privilege; END IF;
 owner_ok:=who=y.owner_id AND public.fiscal_firm_owner(p_company) IS NOT DISTINCT FROM who::text;
 SELECT * INTO last_event FROM public.rebuild_post_events WHERE run_id=r.id ORDER BY revision DESC LIMIT 1;
 revision_now:=coalesce(last_event.revision,0);
 pending:=coalesce(last_event.step IN ('prepare','review'),false);
 completed:=EXISTS(SELECT FROM public.rebuild_carry WHERE run_id=r.id);
 IF p_action<>'list' THEN
   IF NOT y.enabled OR (p_action='prepare' AND (mode<>'prepare' OR who=y.owner_id))
     OR (p_action<>'prepare' AND mode<>'review') THEN RAISE insufficient_privilege; END IF;
   req:=(p_data->>'request')::uuid; note:=btrim(p_data->>'reason');
   IF req IS NULL OR jsonb_typeof(p_data->'reason') IS DISTINCT FROM 'string' OR length(note) NOT BETWEEN 12 AND 400
     THEN RAISE invalid_parameter_value; END IF;
   SELECT * INTO prior FROM public.rebuild_post_events WHERE run_id=r.id AND request=req;
   IF FOUND THEN
     IF prior.actor<>who OR prior.step<>p_action OR prior.payload<>p_data THEN RAISE insufficient_privilege; END IF;
     RETURN prior.receipt;
   END IF;
   IF completed OR p_data->'generation' IS DISTINCT FROM to_jsonb(y.generation)
     OR p_data->>'book' IS DISTINCT FROM y.active_book::text OR p_data->'revision' IS DISTINCT FROM to_jsonb(revision_now)
     OR p_data->>'run' IS DISTINCT FROM r.id::text THEN RAISE serialization_failure; END IF;
   PERFORM pg_advisory_xact_lock(hashtextextended('fiscal-evidence:'||p_company,0));
   IF p_action='approve' THEN
     PERFORM pg_advisory_xact_lock(hashtextextended('rebuild:'||p_company||':'||(p_year+1),0));
     LOCK TABLE public.accounts,public.polizas,public.poliza_movements,public.period_locks,public.lc_links,
       public.bank_statement_lines,public.cfdi_documents,public.fiscal_evidence,public.erp27_reviews,
       public.sat_efos_69b,public.third_parties,public.erp27_bank_evidence,public.erp27_bank_catalogs,public.fixed_assets,public.fixed_asset_depreciation_entries,
       public.inventory_periods,public.fiscal_loss_carryforwards,public.annual_tax_snapshots,public.lc_proposals,public.lc_incidents,
       public.fiscal_company_grants,public.fiscal_firms,public.workspace_members,public.company_member_access,
       public.user_profiles,public.organizations,public.rebuild_access IN SHARE MODE NOWAIT;
     owner_ok:=who=y.owner_id AND public.fiscal_firm_owner(p_company) IS NOT DISTINCT FROM who::text;
   END IF;
 END IF;
 ledger:=public.exercise_ledger(p_company,p_year,y.generation);
 check_data:=public.rebuild_year_checks(r,a,b);
 alerts:=check_data->'postingAlerts';
 tax_alerts:=check_data->'taxAlerts';
 IF public.rebuild_unposted(r) THEN
    tax_alerts:=tax_alerts||'["Quedan comprobantes sin póliza en este ejercicio. Concílialos antes del cierre."]';
 END IF;
 IF EXISTS(SELECT FROM public.rebuild_post_events e LEFT JOIN public.cfdi_documents d
      ON d.company_id=r.company_id AND d.id=e.detail#>>'{source,id}'
      WHERE e.run_id=r.id AND e.step='approve' AND e.detail ? 'source'
        AND (d.id IS NULL OR public.rebuild_doc_digest(d) IS DISTINCT FROM e.detail#>>'{source,hash}')) THEN
    alerts:=alerts||'["Cambió un documento contabilizado. Detén el diario y verifica la versión."]';
 END IF;
 IF NOT y.enabled THEN alerts:=alerts||'["Operaciones suspendidas para este libro."]'; END IF;
 IF EXISTS(SELECT FROM public.rebuild_runs WHERE company_id=p_company AND fiscal_year=p_year+1) THEN
   alerts:=alerts||'["Ya existe una reconstrucción separada del ejercicio siguiente."]'; END IF;
 IF EXISTS(SELECT FROM public.rebuild_post_events e WHERE e.run_id=r.id AND e.step='approve'
      AND NOT EXISTS(SELECT FROM jsonb_array_elements(public.rebuild_documents(p_company,p_year)) d WHERE d->>'id'=e.evidence::text))
    THEN alerts:=alerts||'["Hay un soporte de una operación aprobada que perdió vigencia."]'; END IF;
 seal:=encode(sha256(convert_to(jsonb_build_array(check_data->'digest',ledger-'revision')::text,'UTF8')),'hex');
 IF pending THEN
   SELECT * INTO STRICT original FROM public.rebuild_post_events WHERE run_id=r.id AND request=last_event.packet;
   IF original.digest<>seal OR original.recorded<=clock_timestamp()-interval '24 hours' THEN
      alerts:=alerts||'["Cambió el corte o venció la solicitud. Devuélvela y prepárala otra vez."]'; END IF;
 END IF;
 IF p_action='list' THEN
   SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'code',code,'name',name,
     'selectable',postable AND NOT is_bank AND currency='MXN','currency',currency,'bank',is_bank,
     'group',sat_group,'type',(SELECT x->>'type' FROM jsonb_array_elements(r.source_catalog->'accounts') x WHERE x->>'id'=source_id)) ORDER BY code),'[]') INTO choices
     FROM public.rebuild_accounts WHERE book_id=y.active_book AND postable;
   SELECT coalesce(jsonb_agg(jsonb_build_object('request',request,'packet',packet,'step',step,'reason',reason,
     'kind',kind,'revision',revision,'at',recorded,'source',detail->'source','rate',detail->'rate','currency',detail->'currency','book',book,'document',evidence) ORDER BY revision DESC),'[]')
     INTO records FROM public.rebuild_post_events WHERE run_id=r.id;
   RETURN jsonb_build_object('simulation',true,'company',p_company,'year',p_year,'run',r.id,'book',y.active_book,
     'generation',y.generation,'revision',revision_now,'owner',owner_ok,'permission',mode,'kind',CASE WHEN y.active_book=b THEN 'B' ELSE 'C' END,
     'accounts',choices,'closed',completed,'history',records,'alerts',alerts,'taxAlerts',tax_alerts,'digest',seal,
     'recoverable',y.active_book=b AND EXISTS(SELECT FROM public.rebuild_posted WHERE book=b),
     'nextBook',(SELECT ledger_row.ledger->'book' FROM public.rebuild_carry ledger_row WHERE ledger_row.run_id=r.id),
     'pending',CASE WHEN pending THEN jsonb_build_object('step',last_event.step,'kind',original.kind,'request',original.request,
       'reason',original.reason,'detail',original.detail,'document',original.evidence) END);
 END IF;
 IF p_action<>'reject' AND tax_alerts<>'[]' AND
   ((p_action='prepare' AND p_data->>'kind' IN ('close','recover')) OR (pending AND original.kind IN ('close','recover'))) THEN
     RAISE EXCEPTION 'Comprueba los dictámenes y comprobantes pendientes antes de cerrar o recuperar.' USING ERRCODE='22023';
 END IF;
 IF p_action<>'reject' AND (alerts<>'[]' OR p_data->>'digest' IS DISTINCT FROM seal) THEN RAISE serialization_failure; END IF;
 IF p_action='prepare' THEN
   IF pending OR p_data-ARRAY['run','generation','book','revision','digest','request','reason','kind','document','date','period','lines','choice','rate']<>'{}'
     THEN RAISE invalid_parameter_value; END IF;
   op:=p_data->>'kind'; proof:=(p_data->>'document')::uuid; pack:=req;
   IF op IS NULL OR op NOT IN ('entry','close','recover') OR (op<>'entry' AND p_data ?| ARRAY['lines','date','period','choice','rate'])
     THEN RAISE invalid_parameter_value; END IF;
   IF NOT EXISTS(SELECT FROM jsonb_array_elements(public.rebuild_documents(p_company,p_year)) d
     WHERE d->>'id'=proof::text AND d->>'kind'='support' AND (d->>'month')::int/100=p_year
       AND (op='entry' OR (d->>'month')::int=p_year*100+12)) THEN RAISE invalid_parameter_value; END IF;
   IF op='entry' AND p_data ? 'choice' THEN
     IF p_data ?| ARRAY['date','period','rate','lines'] THEN RAISE invalid_parameter_value; END IF;
     details:=public.rebuild_doc_plan(r,y.active_book,p_data->'choice');
   ELSIF op='entry' THEN
     dt:=(p_data->>'date')::date; per:=(p_data->>'period')::int; lines:=p_data->'lines';
     IF dt IS NULL OR per IS NULL OR p_data->>'date'<>to_char(dt,'YYYY-MM-DD') OR extract(year FROM dt)<>p_year
       OR per NOT BETWEEN 1 AND 13 OR least(per,12)<>extract(month FROM dt)
       OR (per=13 AND extract(day FROM dt)<>31) OR jsonb_typeof(lines) IS DISTINCT FROM 'array'
       OR jsonb_array_length(lines) NOT BETWEEN 2 AND 100 THEN RAISE invalid_parameter_value; END IF;
     IF p_data ? 'rate' THEN
       IF jsonb_typeof(p_data->'rate') IS DISTINCT FROM 'string' THEN RAISE invalid_parameter_value; END IF;
       details:=jsonb_build_object('lines',public.rebuild_usd_lines(y.active_book,lines,p_data->>'rate'),
         'currency','USD','rate',p_data->>'rate','date',dt,'period',per);
     ELSE
     IF EXISTS(SELECT FROM jsonb_array_elements(lines) x LEFT JOIN public.rebuild_accounts d
          ON d.book_id=y.active_book AND d.id::text=x->>'account' AND d.postable AND NOT d.is_bank AND d.currency='MXN'
        WHERE d.id IS NULL OR jsonb_typeof(x)<>'object' OR x-ARRAY['account','debit','credit']<>'{}'
          OR jsonb_typeof(x->'debit') IS DISTINCT FROM 'string' OR jsonb_typeof(x->'credit') IS DISTINCT FROM 'string'
          OR x->>'debit' !~ '^(0|[1-9][0-9]{0,12})([.][0-9]{1,2})?$' OR x->>'credit' !~ '^(0|[1-9][0-9]{0,12})([.][0-9]{1,2})?$'
          OR ((x->>'debit')::numeric>0)=((x->>'credit')::numeric>0))
       OR EXISTS(SELECT FROM jsonb_array_elements(lines) x
          HAVING count(DISTINCT x->>'account')<>count(*) OR sum((x->>'debit')::numeric)<>sum((x->>'credit')::numeric)) THEN
       RAISE EXCEPTION 'Comprueba los auxiliares no bancarios en MXN y la partida doble.' USING ERRCODE='22023';
     END IF;
     details:=jsonb_build_object('lines',lines,'date',dt,'period',per);
     END IF;
   ELSIF op='recover' THEN
     IF y.active_book<>b OR NOT EXISTS(SELECT FROM public.rebuild_posted WHERE book=b) THEN RAISE invalid_parameter_value; END IF;
     details:=jsonb_build_object('basis',a,'carry',(
        SELECT jsonb_agg(packet ORDER BY packet) FROM public.rebuild_posted WHERE book=b),
        'snapshot',public.rebuild_year_totals(a),'draft',public.rebuild_year_totals(b),
        'changes',(SELECT jsonb_agg(jsonb_build_object('source',x.code,'destination',z.code,
          'amount',coalesce(m->>'cargo','0')::numeric-coalesce(m->>'abono','0')::numeric,'packet',p.packet)
          ORDER BY p.packet,m->>'source') FROM public.rebuild_posted p
          CROSS JOIN LATERAL jsonb_array_elements(p.movements) m JOIN public.rebuild_accounts x ON x.id=(m->>'account_id')::uuid
          LEFT JOIN public.rebuild_accounts z ON z.book_id=a AND z.source_id=x.source_id WHERE p.book=b));
   ELSE
     details:=public.rebuild_close_rows(ledger)||jsonb_build_object('date',make_date(p_year,12,31),'period',13);
   END IF;

 ELSE
   IF NOT pending OR p_data->>'packet' IS DISTINCT FROM original.request::text OR
      p_data-ARRAY['run','generation','book','revision','digest','request','reason','packet']<>'{}'
     THEN RAISE serialization_failure; END IF;
   IF who=original.actor THEN RAISE insufficient_privilege; END IF;
   pack:=original.request; proof:=original.evidence; op:=original.kind; details:=original.detail;
   IF p_action<>'reject' AND (NOT public.rebuild_valid_actor(p_company,p_year,original.actor,'prepare')
     OR public.fiscal_dossier_staff(p_company,'CONTADOR') IS NOT TRUE
     OR (NOT owner_ok AND NOT public.rebuild_valid_actor(p_company,p_year,who,'review'))) THEN RAISE insufficient_privilege; END IF;
   IF p_action='review' AND (op='entry' OR last_event.step<>'prepare' OR who=y.owner_id) THEN RAISE insufficient_privilege; END IF;
   IF p_action='approve' THEN
     IF op<>'entry' AND (NOT owner_ok OR last_event.step<>'review' OR last_event.actor=who OR who=r.captured_by
        OR NOT public.rebuild_valid_actor(p_company,p_year,last_event.actor,'review')) THEN RAISE insufficient_privilege; END IF;
     IF details ? 'source' AND public.rebuild_doc_plan(r,y.active_book,original.payload->'choice') IS DISTINCT FROM details
       THEN RAISE serialization_failure; END IF;
     IF op='recover' THEN
       dest:=public.rebuild_recover(r,y.active_book,a);
       UPDATE public.rebuild_years SET active_book=dest,generation=generation+1 WHERE run_id=r.id RETURNING * INTO y;
     ELSE
       IF op='close' AND public.rebuild_close_rows(ledger) IS DISTINCT FROM (details-'date'-'period') THEN RAISE serialization_failure; END IF;
       SELECT coalesce(jsonb_agg(jsonb_build_object('account_id',z.item->'account','poliza_id','post:'||pack,
         'source','post:'||pack||':'||z.i,'cargo',z.item->'debit','abono',z.item->'credit',
         'polizas',jsonb_build_object('company_id',p_company,'ejercicio',p_year,'periodo',details->'period',
           'origin',CASE WHEN details ? 'source' THEN 'ADD_AUTO' WHEN op='entry' THEN 'MANUAL' ELSE 'CIERRE_ANUAL' END))
         || CASE WHEN details->>'currency'='USD' THEN jsonb_build_object('moneda','USD','tipo_cambio',details->'rate',
            'cargo_me',CASE WHEN (z.item->>'debit')::numeric>0 THEN z.item->>'nominal' ELSE '0' END,
            'abono_me',CASE WHEN (z.item->>'credit')::numeric>0 THEN z.item->>'nominal' ELSE '0' END)
            ELSE '{}'::jsonb END ORDER BY z.i),'[]') INTO moves
         FROM jsonb_array_elements(details->'lines') WITH ORDINALITY z(item,i);
       IF moves<>'[]' THEN
         INSERT INTO public.rebuild_posted(book,run_id,packet,movements) VALUES(y.active_book,r.id,pack,moves);
       END IF;
       IF op='close' THEN
         basis:=public.rebuild_carry_data(ledger||jsonb_build_object('revision',revision_now+1,
           'movements',(ledger->'movements')||moves));
         INSERT INTO public.rebuild_carry(company_id,fiscal_year,run_id,packet,ledger)
         VALUES(p_company,p_year+1,r.id,pack,basis);
       END IF;
     END IF;
   END IF;
 END IF;
 result:=jsonb_build_object('company',p_company,'year',p_year,'generation',y.generation,'book',y.active_book,
   'run',r.id,'revision',revision_now+1,'request',req,'packet',pack,'step',p_action,'kind',op,'simulation',true);
 INSERT INTO public.rebuild_post_events(run_id,revision,generation,book,actor,request,packet,step,kind,reason,evidence,digest,payload,detail,receipt)
 VALUES(r.id,revision_now+1,y.generation,y.active_book,who,req,pack,p_action,op,note,proof,seal,p_data,details,result);
 RETURN result;
END $$;

CREATE FUNCTION public.exercise_documents(p_company text,p_year int,p_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
DECLARE x jsonb; r public.rebuild_runs; result jsonb; needle text:=btrim(p_data->>'search'); skip int;
BEGIN
 IF jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR p_data-ARRAY['run','book','generation','revision','digest','search','offset','choice']<>'{}'
   OR octet_length(p_data::text)>3000 THEN RAISE invalid_parameter_value; END IF;
 x:=public.exercise_posting(p_company,p_year,'list');
 IF x->>'permission'<>'prepare' OR x->'closed'='true' OR x->'pending'<>'null' OR x->'alerts'<>'[]'
   THEN RAISE insufficient_privilege; END IF;
 result:=jsonb_build_object('run',x->'run','book',x->'book','generation',x->'generation','revision',x->'revision','digest',x->'digest');
 IF (p_data-ARRAY['search','offset','choice']) IS DISTINCT FROM result THEN RAISE serialization_failure; END IF;
 SELECT * INTO STRICT r FROM public.rebuild_runs WHERE id=(x->>'run')::uuid AND company_id=p_company AND fiscal_year=p_year;
 IF p_data ? 'choice' THEN
   RETURN result||jsonb_build_object('plan',public.rebuild_doc_plan(r,(x->>'book')::uuid,p_data->'choice'));
 END IF;
 skip:=coalesce((p_data->>'offset')::int,0);
 IF skip NOT BETWEEN 0 AND 1000000 OR length(needle)>100 THEN RAISE invalid_parameter_value; END IF;
 RETURN result||jsonb_build_object('items',coalesce((
   SELECT jsonb_agg(jsonb_build_object('id',d.id,'uuid',d.uuid,'foreign',coalesce(d.is_foreign_no_cfdi,false),
     'direction',d.direction,'name',CASE WHEN d.direction='RECIBIDO' THEN d.emisor_nombre ELSE d.receptor_nombre END,
     'date',public.rebuild_doc_day(d),'folio',coalesce(d.folio,''),'currency',coalesce(d.moneda,''),
     'total',coalesce(d.total::text,''),'warning',public.rebuild_doc_exclusion(d,r)) ORDER BY d.fecha,d.id)
    FROM (SELECT c.* FROM public.cfdi_documents c WHERE c.company_id=p_company
      AND extract(year FROM public.rebuild_doc_day(c))=p_year AND c.tipo_comprobante='I' AND c.poliza_id IS NULL
      AND (coalesce(needle,'')='' OR strpos(lower(concat_ws(' ',c.uuid,c.folio,c.emisor_nombre,c.receptor_nombre)),lower(needle))>0)
      AND NOT EXISTS(SELECT FROM public.rebuild_post_events e WHERE e.run_id=r.id AND e.step='approve' AND e.detail#>>'{source,id}'=c.id)
      ORDER BY c.fecha,c.id LIMIT 26 OFFSET skip) d
   ),'[]'));
END $$;

-- El expediente puede recibir un comprobante durante la reconstrucción activa.
-- Se conserva su autorización, el bloqueo por mes y la separación del diario anterior.
CREATE FUNCTION public.exercise_document_open(p_company text,p_year int) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT public.exercise_protected(p_company,p_year) THEN RETURN true; END IF;
 RETURN EXISTS(SELECT FROM public.rebuild_runs r JOIN public.rebuild_years y ON y.run_id=r.id
   JOIN public.rebuild_books k ON k.id=y.active_book AND k.run_id=r.id
   JOIN public.rebuild_access ra ON ra.company_id=r.company_id AND ra.fiscal_year=r.fiscal_year
   WHERE r.company_id=p_company AND r.fiscal_year=p_year AND y.enabled AND y.generation>0 AND k.kind IN ('draft','recovery')
     AND ra.permission IN ('prepare','review') AND ra.actor=auth.uid() AND public.fiscal_dossier_staff(p_company,'AUXILIAR')
     AND NOT EXISTS(SELECT FROM public.rebuild_carry c WHERE c.run_id=r.id));
END $$;
CREATE FUNCTION public.rebuild_sealed_documents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE doc public.cfdi_documents;
BEGIN
 IF TG_OP='INSERT' THEN doc:=NEW; ELSE doc:=OLD; END IF;
 IF EXISTS(SELECT FROM public.rebuild_carry c WHERE c.company_id=doc.company_id
     AND c.fiscal_year=extract(year FROM public.rebuild_doc_day(doc))+1)
    OR (TG_OP='UPDATE' AND EXISTS(SELECT FROM public.rebuild_carry c WHERE c.company_id=NEW.company_id
     AND c.fiscal_year=extract(year FROM public.rebuild_doc_day(NEW))+1))
    THEN RAISE EXCEPTION 'El libro de laboratorio está cerrado. Revisa la nueva evidencia antes de incorporarla.' USING ERRCODE='55000'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER aa_rebuild_sealed BEFORE INSERT OR UPDATE OR DELETE ON public.cfdi_documents
 FOR EACH ROW EXECUTE FUNCTION public.rebuild_sealed_documents();

ALTER FUNCTION public.erp27_fiscal(text,int,int,jsonb) RENAME TO rebuild_fiscal_base;
CREATE FUNCTION public.erp27_fiscal(p_company text,p_year int,p_month int,p_decision jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE docs jsonb;
BEGIN
 docs:=public.rebuild_fiscal_base(p_company,p_year,p_month,p_decision);
 RETURN coalesce((SELECT jsonb_agg(CASE WHEN e.packet IS NULL THEN item ELSE
   item||jsonb_build_object('versioned',true,'poliza_id','post:'||e.packet) END ORDER BY pos)
   FROM jsonb_array_elements(docs) WITH ORDINALITY x(item,pos)
   LEFT JOIN LATERAL (SELECT z.packet FROM public.rebuild_runs r JOIN public.rebuild_years y ON y.run_id=r.id
     JOIN public.rebuild_post_events z ON z.run_id=r.id AND z.step='approve' AND z.detail#>>'{source,id}'=item->>'document'
     JOIN public.rebuild_posted p ON p.book=y.active_book AND p.packet=z.packet
     WHERE r.company_id=p_company AND r.fiscal_year=p_year) e ON true),'[]');
END $$;
REVOKE ALL ON FUNCTION public.rebuild_doc_day(public.cfdi_documents),public.rebuild_doc_digest(public.cfdi_documents),
 public.rebuild_doc_exclusion(public.cfdi_documents,public.rebuild_runs),public.rebuild_doc_plan(public.rebuild_runs,uuid,jsonb),
 public.rebuild_tax_alerts(public.rebuild_runs),public.rebuild_unposted(public.rebuild_runs),
 public.rebuild_usd_lines(uuid,jsonb,text),public.exercise_documents(text,int,jsonb),public.exercise_document_open(text,int),
 public.rebuild_sealed_documents(),public.rebuild_fiscal_base(text,int,int,jsonb),public.erp27_fiscal(text,int,int,jsonb)
 FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION public.exercise_documents(text,int,jsonb),public.exercise_document_open(text,int),
 public.erp27_fiscal(text,int,int,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
