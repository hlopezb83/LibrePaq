-- La apertura protege las tablas heredadas. Conservar PDF, versión, validación,
-- acuse y controles de origen sin proyectar la lectura en la conciliación
-- heredada. Nunca saltar controles si ya había proyección o se cruzan ejercicios.
CREATE FUNCTION public.rebuild_next_document_only(co text,from_day date,to_day date,sid uuid)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
DECLARE yr int:=extract(year FROM from_day); last_yr int:=extract(year FROM to_day); source_run uuid;
BEGIN
 IF NOT EXISTS(SELECT FROM public.rebuild_runs WHERE company_id=co) THEN RETURN false; END IF;
 -- La aprobación del cierre toma esta misma llave. No permitir que un
 -- documento ya validado espere a que cierre el año y se inserte después.
 IF NOT pg_try_advisory_xact_lock(hashtextextended('rebuild:'||co||':'||yr,0))
   OR (yr<>last_yr AND NOT pg_try_advisory_xact_lock(hashtextextended('rebuild:'||co||':'||last_yr,0)))
   THEN RAISE serialization_failure; END IF;
 IF EXISTS(SELECT FROM public.rebuild_next_openings WHERE company_id=co AND previous_year BETWEEN yr AND last_yr)
   OR EXISTS(SELECT FROM public.rebuild_carry WHERE company_id=co AND fiscal_year BETWEEN yr+1 AND last_yr+1)
   THEN RAISE EXCEPTION 'LC_BANK_LOCKED'; END IF;
 SELECT o.batch INTO source_run FROM public.rebuild_next_origin(co,yr) o;
 IF NOT FOUND THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT FROM public.rebuild_years y JOIN public.rebuild_runs r ON r.id=y.run_id
     WHERE y.run_id=source_run AND r.company_id=co AND y.enabled AND y.generation>0)
   THEN RAISE EXCEPTION 'LC_SUSPENDED'; END IF;
 IF last_yr<>yr OR public.rebuild_next_accounts(co,yr)='[]'
   OR EXISTS(SELECT FROM public.erp27_bank_origin WHERE company_id=co AND statement_id=sid)
   OR EXISTS(SELECT FROM public.bank_statement_lines b WHERE b.company_id=co AND
       (b.ejercicio=yr OR extract(year FROM b.fecha AT TIME ZONE 'UTC')=yr))
   THEN RAISE EXCEPTION 'LC_BANK_HISTORY'; END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.rebuild_next_document_only(text,date,date,uuid) FROM PUBLIC,anon,authenticated,service_role,authenticator;

-- Mismo control de definición, propietario y permisos que en el padrón (15).
-- Acota las nuevas versiones y preserva bank_statement_lines tras la apertura.
DO $patch$
DECLARE
 fn regprocedure:='public.erp27_receive_bank(text,jsonb,boolean)'::regprocedure;
 ddl text;
 start_check text:='  IF status=''withdrawn'' THEN';
 lo text:='    -- Preservar los identificadores de todas las líneas sin cambios y sus cruces individuales o múltiples.';
 hi text:='        FROM (SELECT line_id,detail,(detail->>''date'')::date d,(detail->>''amount'')::numeric amount FROM added) z;';
BEGIN
 PERFORM set_config('search_path','public',true);
 ddl:=replace(pg_get_functiondef(fn),chr(13),'');
 IF md5(ddl) IS DISTINCT FROM 'eac1464d2053276ffc2f035c44cfd77f'
   OR cardinality(string_to_array(ddl,start_check))<>2 OR cardinality(string_to_array(ddl,lo))<>2
   OR cardinality(string_to_array(ddl,hi))<>2
   OR has_function_privilege('anon',fn,'EXECUTE') OR has_function_privilege('authenticated',fn,'EXECUTE')
   OR NOT has_function_privilege('service_role',fn,'EXECUTE')
   OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=fn AND prosecdef AND proowner='postgres'::regrole)
   THEN RAISE EXCEPTION 'Verifica la definición y permisos del receptor bancario.'; END IF;
 -- Incluye la recepción inicial y la retirada. Un reintento de la misma
 -- versión sigue devolviendo el acuse sin crear nada en un año cerrado.
 ddl:=replace(ddl,start_check,$guard$  IF prior.version IS NULL OR v>prior.version THEN
    PERFORM public.rebuild_next_document_only(link.company_id,s,t,sid);
  END IF;
$guard$||start_check);
 ddl:=replace(ddl,lo,'    IF NOT public.rebuild_next_document_only(link.company_id,s,t,sid) THEN'||chr(10)||lo);
 ddl:=replace(ddl,hi,hi||chr(10)||'    END IF;');
 EXECUTE ddl;
 IF replace(pg_get_functiondef(fn),chr(13),'') IS DISTINCT FROM ddl
   THEN RAISE EXCEPTION 'No se pudo comprobar la recepción documental del ejercicio siguiente.'; END IF;
END $patch$;

-- La identidad consumida pertenece a la empresa y a la línea de LibreCarga,
-- no a la versión de la lectura ni al importe o fecha de la transferencia.
CREATE UNIQUE INDEX rebuild_next_bank_once ON public.rebuild_next_events
 (company_id,lower(detail#>>'{payment,bank,line}'))
 WHERE step='approve' AND detail#>>'{payment,bank,line}' IS NOT NULL;

-- Valida tanto la identidad del auxiliar que abrió el ejercicio como la
-- equivalencia vigente del puente. Un código coincidente nunca basta.
CREATE FUNCTION public.rebuild_next_bank_catalog(co text,yr int) RETURNS TABLE(
 account uuid,previous uuid,source text,bank_id uuid,bank_info jsonb,org uuid,
 valid_from date,valid_to date)
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH head AS MATERIALIZED (
   SELECT o.ledger,y.active_book,r.id AS run_id,l.org_id,l.cutoff,k.accounts
   FROM public.rebuild_next_origin(co,yr) o
   JOIN public.rebuild_runs r ON r.company_id=co AND r.id=o.batch
   JOIN public.rebuild_years y ON y.run_id=r.id AND y.generation>0 AND y.enabled
   JOIN public.rebuild_access g ON g.company_id=co AND g.fiscal_year=yr AND g.actor=auth.uid()
   JOIN public.companies c ON c.id=co AND c.librecarga_enabled
   JOIN public.lc_links l ON l.company_id=co AND l.active AND l.revoked_at IS NULL
      AND NOT l.source_suspended AND NOT l.receive_suspended AND l.rfc=upper(btrim(c.rfc))
   JOIN public.erp27_bank_catalogs k ON k.company_id=co AND k.org_id=l.org_id
   WHERE auth.role()='authenticated' AND public.erp27_access(co)->>'bank'='true'
     AND public.fiscal_dossier_staff(co,CASE WHEN g.permission='review' THEN 'CONTADOR' ELSE 'AUXILIAR' END)
     AND o.ledger->>'company'=co AND o.ledger->>'year'=yr::text AND o.ledger->'movements'='[]'
     AND o.ledger->'simulation'='true' AND o.ledger->'active'='true'
     AND NOT EXISTS(SELECT FROM public.rebuild_runs WHERE company_id=co AND fiscal_year=yr)
     AND NOT EXISTS(SELECT FROM public.polizas WHERE company_id=co AND ejercicio=yr)
     AND NOT EXISTS(SELECT FROM public.annual_tax_snapshots WHERE company_id=co AND ejercicio=yr)
     AND NOT EXISTS(SELECT FROM public.period_locks WHERE company_id=co AND ejercicio=yr AND is_locked)
     AND NOT EXISTS(SELECT FROM public.bank_statement_lines b WHERE b.company_id=co
         AND (b.ejercicio=yr OR extract(year FROM b.fecha AT TIME ZONE 'UTC')=yr))
 ), mapped AS MATERIALIZED (
   SELECT h.*,a->>'id' AS id,a->>'currency' AS currency,m->>'source' AS original,
      (m->>'previous')::uuid AS old_id,(m->>'bankId')::uuid AS bank,m->'bankSource' AS identity
   FROM head h
   JOIN LATERAL jsonb_array_elements(public.rebuild_next_accounts(co,yr)) m ON m->>'bankId' IS NOT NULL
   JOIN LATERAL jsonb_array_elements(h.ledger->'accounts') a ON a->'id'=m->'account'
   WHERE a->>'company_id'=co AND a->'is_affectable'='true' AND a->>'type'='ACTIVO'
     AND a->>'nature'='DEUDORA' AND a->>'currency' IN ('USD','MXN') AND a->>'sat_group_code' ~ '^102([.-]|$)'
     AND a->>'code' ~ '^102([.-]|$)' AND m->>'source' IS NOT NULL
 )
 SELECT x.id::uuid,x.old_id,x.original,x.bank,x.identity,x.org_id,
    greatest(x.cutoff,d.valid_from,p.valid_from),least(d.valid_to,p.valid_to)
 FROM mapped x
 JOIN public.rebuild_accounts a ON a.book_id=x.active_book AND a.id=x.old_id AND a.postable AND a.is_bank
   AND a.currency=x.currency AND (a.source_id=x.original OR (a.bank_id=x.bank AND a.bank_source=x.identity))
 JOIN public.rebuild_books b ON b.run_id=x.run_id AND b.kind='draft'
 JOIN public.rebuild_accounts d ON d.book_id=b.id AND d.bank_id=x.bank AND d.bank_source=x.identity
   AND d.currency=x.currency AND d.postable AND d.is_bank
 JOIN public.lc_mappings m ON m.company_id=co AND m.key='bank:'||x.bank AND m.account_id=x.original
 JOIN public.accounts src ON src.id=x.original AND src.company_id=co AND src.currency=x.currency
   AND src.type='ACTIVO' AND src.nature='DEUDORA' AND src.is_affectable AND src.code ~ '^102([.-]|$)'
 LEFT JOIN public.bank_registry_entries p ON p.company_id=co AND p.account_id=x.original
   AND public.bank_registry_active(co)
 WHERE x.identity->>'bankId'=x.bank::text AND x.identity->>'currency'=x.currency
   AND x.identity->>'last4' ~ '^[0-9]{4}$' AND nullif(btrim(x.identity->>'bank'),'') IS NOT NULL
   AND (SELECT count(*) FROM jsonb_array_elements(x.accounts) t WHERE t=x.identity)=1
   AND NOT EXISTS(SELECT FROM jsonb_array_elements(x.accounts) t WHERE t<>x.identity
     AND (t->>'bankId'=x.bank::text OR (t->>'currency'=x.currency AND t->>'last4'=x.identity->>'last4'
       AND upper(t->>'bank')=upper(x.identity->>'bank'))))
   AND NOT EXISTS(SELECT FROM public.lc_mappings z WHERE z.company_id=co AND z.account_id=x.original AND z.key<>m.key)
   AND NOT EXISTS(SELECT FROM mapped z WHERE z.id<>x.id AND (z.bank=x.bank OR z.original=x.original))
   AND (NOT public.bank_registry_active(co) OR
     (NOT p.suspended AND p.bank_id=x.bank AND p.currency=x.currency
      AND p.last4=x.identity->>'last4' AND p.bank=x.identity->>'bank'))
$$;

-- Evalúa la última lectura y su acuse, incluidos los movimientos ya usados.
-- La revisión posterior contrasta el objeto sellado entero, no un total por mes.
CREATE FUNCTION public.rebuild_next_bank_evidence(co text,yr int) RETURNS SETOF jsonb
LANGUAGE sql STABLE SET search_path='' SET timezone='UTC' AS $$
 WITH latest AS MATERIALIZED (
   SELECT DISTINCT ON (e.statement_id) e.*
   FROM public.erp27_bank_evidence e WHERE e.company_id=co
   ORDER BY e.statement_id,e.version DESC
 ), active AS MATERIALIZED (
   SELECT e.* FROM latest e WHERE e.payload->>'status' IS DISTINCT FROM 'withdrawn'
 ), documents AS MATERIALIZED (
   SELECT d.statement_id,d.version,d.payload,d.starts,d.ends,b.account,b.previous,b.bank_info,b.bank_id,
     encode(sha256(convert_to(jsonb_build_array(d.company_id,d.account_id,d.object_name,d.payload,d.receipt,
       b.account,b.previous,b.bank_info)::text,'UTF8')),'hex') AS fingerprint
   FROM active d JOIN public.rebuild_next_bank_catalog(co,yr) b ON b.source=d.account_id
      AND d.payload->>'bankId'=b.bank_id::text AND d.payload->>'org'=b.org::text
      AND d.payload->>'currency'=b.bank_info->>'currency'
   JOIN public.erp27_bank_evidence original ON original.company_id=co AND original.statement_id=d.statement_id
     AND original.version=1 AND original.account_id=d.account_id AND original.object_name=d.object_name
     AND original.starts=d.starts AND original.ends=d.ends AND original.payload->>'status'='received'
     AND original.payload-ARRAY['version','status']=d.payload-ARRAY['version','status','lines','opening','closing']
   JOIN storage.objects o ON o.bucket_id='librecarga-bank' AND o.name=d.object_name
     AND o.metadata->>'mimetype'='application/pdf' AND (o.metadata->>'size')::bigint BETWEEN 16 AND 10485760
   WHERE d.starts>=make_date(yr,1,1) AND d.ends<=make_date(yr,12,31)
     AND b.valid_from<=d.starts AND (b.valid_to IS NULL OR b.valid_to>=d.ends)
     AND d.payload->>'status'='verified' AND d.version>1 AND d.payload->>'version'=d.version::text
     AND d.payload->>'id'=d.statement_id::text AND d.payload->>'from'=d.starts::text AND d.payload->>'to'=d.ends::text
     AND d.payload->>'support' ~ '^sha256:[a-f0-9]{64}$'
     AND d.object_name=b.org||'/'||d.statement_id||'/'||substr(d.payload->>'support',8)||'.pdf'
     AND d.receipt @> jsonb_build_object('id',d.statement_id,'version',d.version,
        'status','verified','support',d.payload->>'support')
     AND jsonb_typeof(d.payload->'lines')='array' AND jsonb_typeof(d.payload->'opening')='number'
     AND jsonb_typeof(d.payload->'closing')='number'
     AND NOT EXISTS(SELECT FROM public.erp27_bank_withdrawals w WHERE w.company_id=co AND w.statement_id=d.statement_id)
     AND NOT EXISTS(SELECT FROM active z WHERE z.statement_id<>d.statement_id AND
       (z.payload->>'support'=d.payload->>'support' OR ((z.account_id=d.account_id OR z.payload->>'bankId'=b.bank_id::text)
         AND z.starts<=d.ends AND z.ends>=d.starts)))
     AND NOT EXISTS(SELECT FROM public.erp27_bank_origin p WHERE p.company_id=co AND p.statement_id=d.statement_id)
     AND NOT EXISTS(SELECT FROM public.rebuild_bridge_origins p JOIN public.rebuild_books k ON k.id=p.book_id
       JOIN public.rebuild_runs r ON r.id=k.run_id WHERE r.company_id=co AND p.statement_id=d.statement_id)
 ), movements AS MATERIALIZED (
   SELECT d.*,v.row,lower(v.row->>'id') AS line,(v.row->>'amount')::numeric AS amount,
     sum((v.row->>'amount')::numeric) OVER (PARTITION BY d.statement_id) AS net,
     count(*) OVER (PARTITION BY lower(v.row->>'id')) AS copies
   FROM documents d CROSS JOIN LATERAL jsonb_array_elements(d.payload->'lines') v(row)
 )
 SELECT jsonb_build_object('statement',m.statement_id,'version',m.version,'line',m.line,'account',m.account,
    'date',m.row->>'date','currency',m.bank_info->>'currency','amount',(m.amount::numeric(18,2))::text,
    'support',m.payload->>'support','previous',m.previous,'bankId',m.bank_id,'hash',m.fingerprint,
    'label',concat_ws(' · ',m.bank_info->>'bank','•••• '||(m.bank_info->>'last4'),
      m.row->>'date',left(m.row->>'reference',80),m.amount::text||' '||(m.bank_info->>'currency')))
 FROM movements m
 WHERE (m.payload->>'opening')::numeric+m.net=(m.payload->>'closing')::numeric
   AND m.copies=1 AND m.line ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
   AND m.row->>'date' BETWEEN m.starts::text AND m.ends::text AND jsonb_typeof(m.row->'amount')='number'
   AND abs(m.amount)>0 AND abs(m.amount)<1e12 AND round(m.amount,2)=m.amount
   AND NOT EXISTS(SELECT FROM public.erp27_bank_origin p WHERE p.company_id=co AND p.source_id::text=m.line)
   AND NOT EXISTS(SELECT FROM public.rebuild_bridge_origins p JOIN public.rebuild_books k ON k.id=p.book_id
     JOIN public.rebuild_runs r ON r.id=k.run_id WHERE r.company_id=co AND p.source_id::text=m.line)
   AND NOT EXISTS(SELECT FROM public.lc_proposals e WHERE e.company_id=co AND
      (lower(e.source) IN (m.line,'bank:'||m.line) OR lower(e.data->>'support') IN (m.line,'bank:'||m.line)
       OR e.data->>'statementId'=m.statement_id::text OR lower(e.data->>'bankLineId')=m.line
       OR (m.bank_id::text IN (e.data->>'bankId',e.data->>'targetBankId') AND
         (e.data->>'date'=m.row->>'date' OR e.data->>'date' IS NULL))))
$$;

-- Una aprobación consume la línea completa de forma permanente. Cambios en
-- estado, PDF, versión, cuenta, pertenencia o proyección dejan de permitir
-- pagos incluso si los importes de la nueva lectura suman lo mismo.
CREATE FUNCTION public.rebuild_next_bank_state(co text,yr int) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH evidence AS MATERIALIZED (SELECT v AS item FROM public.rebuild_next_bank_evidence(co,yr) v),
 accounts AS MATERIALIZED (
    SELECT x->>'account' AS id FROM jsonb_array_elements(public.rebuild_next_accounts(co,yr)) x
    WHERE x->>'bankId' IS NOT NULL
 ), events AS MATERIALIZED (
   SELECT e.*,e.detail#>'{payment,bank}' AS bank
   FROM public.rebuild_next_events e WHERE e.company_id=co AND e.fiscal_year=yr AND e.step='approve'
 ), posted AS MATERIALIZED (
   SELECT e.*,p.items FROM events e
   CROSS JOIN LATERAL (SELECT jsonb_agg(m) AS items FROM jsonb_array_elements(e.movements) m
      JOIN accounts a ON a.id=m->>'account_id') p
   WHERE e.detail ? 'payment' OR p.items IS NOT NULL
 ), invalid AS (
   SELECT EXISTS(SELECT FROM posted e LEFT JOIN evidence d ON d.item->'line'=e.bank->'line'
     WHERE d.item IS NULL OR d.item<>e.bank OR e.kind<>'entry'
       OR e.book::text IS DISTINCT FROM (SELECT ledger->>'book' FROM public.rebuild_next_origin(co,yr))
       OR jsonb_array_length(e.items) IS DISTINCT FROM 1 OR e.items#>'{0,account_id}' IS DISTINCT FROM e.bank->'account'
       OR e.detail->'date' IS DISTINCT FROM e.bank->'date'
       OR e.items#>>'{0,polizas,company_id}' IS DISTINCT FROM co
       OR e.items#>>'{0,polizas,ejercicio}' IS DISTINCT FROM yr::text
       OR (e.items#>>'{0,polizas,periodo}')::int IS DISTINCT FROM extract(month FROM (e.bank->>'date')::date)
       OR coalesce(e.items#>>'{0,moneda}','MXN')<>e.bank->>'currency'
       OR (CASE WHEN e.bank->>'currency'='USD' THEN
             (e.items#>>'{0,cargo_me}')::numeric-(e.items#>>'{0,abono_me}')::numeric
           ELSE (e.items#>>'{0,cargo}')::numeric-(e.items#>>'{0,abono}')::numeric END)
          IS DISTINCT FROM (e.bank->>'amount')::numeric
   ) AS changed
 )
 SELECT jsonb_build_object('changed',changed,'lines',CASE WHEN changed OR
    EXISTS(SELECT FROM public.rebuild_next_openings o WHERE o.company_id=co AND o.previous_year=yr)
   THEN '[]'::jsonb ELSE coalesce((
      SELECT jsonb_agg(d.item ORDER BY d.item->>'date',d.item->>'statement',d.item->>'line')
      FROM evidence d WHERE NOT EXISTS(SELECT FROM public.rebuild_next_events e
        WHERE e.company_id=co AND e.step='approve' AND lower(e.detail#>>'{payment,bank,line}')=d.item->>'line')
    ),'[]') END) FROM invalid
$$;

CREATE FUNCTION public.rebuild_next_bank_lines(co text,yr int) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT public.rebuild_next_bank_state(co,yr)->'lines'
$$;

CREATE FUNCTION public.rebuild_next_bank_changed(co text,yr int) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT (public.rebuild_next_bank_state(co,yr)->>'changed')::boolean
$$;

REVOKE ALL ON FUNCTION public.rebuild_next_bank_catalog(text,int),public.rebuild_next_bank_evidence(text,int),
 public.rebuild_next_bank_state(text,int),public.rebuild_next_bank_lines(text,int),public.rebuild_next_bank_changed(text,int)
 FROM PUBLIC,anon,authenticated,service_role,authenticator;
