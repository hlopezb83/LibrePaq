-- La recepción y sus acuses pertenecen al puente. En la simulación se guarda
-- la identidad de cada ocurrencia seleccionada, sin enlazarla por FK a filas
-- operativas que puedan desaparecer cuando LibreCarga rectifique la lectura.
CREATE TABLE public.rebuild_bridge_origins (
  book_id uuid NOT NULL,
  statement_id uuid NOT NULL,
  source_id uuid NOT NULL,
  version integer NOT NULL CHECK(version>1),
  source_account text NOT NULL,
  line_id uuid NOT NULL,
  PRIMARY KEY(book_id,statement_id,source_id),
  UNIQUE(book_id,line_id),
  FOREIGN KEY(book_id,line_id) REFERENCES public.rebuild_cash_lines(book_id,id)
);
ALTER TABLE public.rebuild_bridge_origins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rebuild_bridge_origins FROM PUBLIC,anon,authenticated,authenticator,service_role;

-- Mismo orden que lc_lock_delivery. Una corrección concurrente espera a que
-- termine la confirmación. source_paused solo detiene los envíos de pólizas.
CREATE FUNCTION public.rebuild_bridge_guard(b uuid) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE co text;
BEGIN
  SELECT c.id INTO co FROM public.rebuild_books k JOIN public.rebuild_runs r ON r.id=k.run_id
    JOIN public.companies c ON c.id=r.company_id WHERE k.id=b AND k.kind='draft' FOR SHARE OF c;
  IF NOT FOUND THEN RAISE EXCEPTION 'Se requiere un borrador de ejercicio.'; END IF;
  PERFORM FROM public.lc_links WHERE company_id=co FOR SHARE;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM FROM public.erp27_pilot WHERE company_id=co FOR SHARE;
  PERFORM public.bank_registry_guard_active(co);
  PERFORM FROM public.lc_mappings WHERE company_id=co AND key ~ '^(bank|cash|clearing):' ORDER BY key FOR SHARE;
END $$;

-- La última versión manda, aunque siga en revisión. No rescatar una
-- verificación antigua. Las claves del auxiliar de A y de B son independientes.
CREATE FUNCTION public.rebuild_bridge_candidates(b uuid,selected uuid DEFAULT NULL)
RETURNS TABLE(statement_id uuid,version integer,source_account text,account_id uuid,
  payload jsonb,yr integer,reason text,needs_review boolean,can_prepare boolean)
LANGUAGE sql STABLE SET search_path='' AS $$
  WITH scope AS MATERIALIZED (
    SELECT r.company_id,r.fiscal_year,access.permission='prepare' AS can_prepare
    FROM public.rebuild_books k JOIN public.rebuild_runs r ON r.id=k.run_id
    JOIN public.rebuild_access access ON access.company_id=r.company_id AND access.fiscal_year=r.fiscal_year
    WHERE k.id=b AND k.kind='draft' AND auth.role()='authenticated' AND access.actor=auth.uid()
      AND public.erp27_access(r.company_id)->>'bank'='true'
      AND public.fiscal_dossier_staff(r.company_id,CASE WHEN access.permission='review' THEN 'CONTADOR' ELSE 'AUXILIAR' END)
  ), latest AS MATERIALIZED (
    SELECT DISTINCT ON(e.statement_id) e.*,r.fiscal_year,r.can_prepare
    FROM scope r JOIN public.erp27_bank_evidence e ON e.company_id=r.company_id
    WHERE (selected IS NULL OR e.statement_id=selected)
      AND e.ends>=make_date(r.fiscal_year,1,1) AND e.starts<=make_date(r.fiscal_year,12,31)
    ORDER BY e.statement_id,e.version DESC
  ), checked AS (
    SELECT e.*,a.id AS draft_id,
      CASE
        WHEN EXISTS(SELECT FROM public.rebuild_bridge_origins x WHERE x.book_id=b AND x.statement_id=e.statement_id
          AND (x.version<>e.version OR x.source_account<>e.account_id)) THEN 'correction'
        WHEN e.payload->>'status'='withdrawn' THEN 'withdrawn'
        WHEN e.payload->>'status'='received' THEN 'received'
        WHEN e.payload->>'status' IS DISTINCT FROM 'verified' THEN 'review'
        WHEN a.id IS NULL THEN 'missing'
        WHEN a.currency<>e.payload->>'currency' OR NOT a.postable OR NOT a.is_bank
          OR a.valid_from>greatest(e.starts,make_date(e.fiscal_year,1,1))
          OR a.valid_to<least(e.ends,make_date(e.fiscal_year,12,31)) THEN 'account'
        WHEN NOT EXISTS(
          SELECT FROM public.lc_links l JOIN public.companies c ON c.id=l.company_id
          JOIN public.erp27_bank_catalogs cat ON cat.company_id=l.company_id AND cat.org_id=l.org_id
          JOIN public.lc_mappings m ON m.company_id=l.company_id AND m.key='bank:'||a.bank_id
          JOIN public.accounts y ON y.company_id=m.company_id AND y.id=m.account_id
          WHERE l.company_id=e.company_id AND l.org_id::text=e.payload->>'org' AND l.active
            AND l.revoked_at IS NULL AND NOT l.source_suspended AND NOT l.receive_suspended
            AND c.librecarga_enabled AND l.rfc=upper(trim(c.rfc)) AND e.starts>=l.cutoff
            AND y.id=e.account_id AND y.currency=a.currency AND y.type='ACTIVO' AND y.nature='DEUDORA'
            AND y.is_affectable AND y.code ~ '^102([.-]|$)'
            AND NOT EXISTS(SELECT FROM public.lc_mappings other WHERE other.company_id=l.company_id
              AND other.key<>m.key AND other.account_id=y.id AND other.key ~ '^(bank|cash|clearing):')
            AND EXISTS(SELECT FROM jsonb_array_elements(cat.accounts) u WHERE u=a.bank_source)
            AND NOT EXISTS(SELECT FROM jsonb_array_elements(cat.accounts) u
              WHERE u->>'bankId'<>a.bank_id::text AND u->>'currency'=a.currency
                AND upper(u->>'bank')=upper(a.bank_source->>'bank') AND u->>'last4'=a.bank_source->>'last4')
            AND (NOT public.bank_registry_active(l.company_id) OR EXISTS(
              SELECT FROM public.bank_registry_entries p WHERE p.company_id=l.company_id
                AND p.account_id=y.id AND p.bank_id=a.bank_id AND NOT p.suspended AND p.currency=a.currency
                AND p.bank=a.bank_source->>'bank' AND p.last4=a.bank_source->>'last4'
                AND p.valid_from<=e.starts AND (p.valid_to IS NULL OR p.valid_to>=e.ends)))
        ) THEN 'link'
        WHEN NOT EXISTS(SELECT FROM storage.objects o WHERE o.bucket_id='librecarga-bank' AND o.name=e.object_name
          AND o.metadata->>'mimetype'='application/pdf' AND (o.metadata->>'size')::bigint BETWEEN 16 AND 10485760)
          OR e.object_name<>(e.payload->>'org')||'/'||e.statement_id||'/'||substr(e.payload->>'support',8)||'.pdf'
          OR NOT (e.receipt @> jsonb_build_object('id',e.statement_id,'version',e.version,
            'status','verified','support',e.payload->>'support')) THEN 'document'
        WHEN NOT EXISTS(SELECT FROM public.rebuild_openings op WHERE op.book_id=b AND op.account_id=a.id
          AND op.status='approved' AND op.currency=a.currency) THEN 'opening'
        WHEN EXISTS(SELECT FROM public.rebuild_cash_lines cl WHERE cl.book_id=b AND cl.account_id=a.id
          AND cl.value_date BETWEEN e.starts AND e.ends AND NOT EXISTS(
            SELECT FROM public.rebuild_bridge_origins x WHERE x.book_id=b AND x.line_id=cl.id
              AND x.statement_id=e.statement_id)) THEN 'overlap'
        WHEN EXISTS(
          SELECT FROM jsonb_array_elements(e.payload->'lines') u
          LEFT JOIN public.erp27_bank_origin o ON o.company_id=e.company_id
            AND o.statement_id=e.statement_id AND o.source_id=(u->>'id')::uuid
          LEFT JOIN public.bank_statement_lines t ON t.id=o.line_id AND t.company_id=e.company_id
          WHERE o.detail IS DISTINCT FROM u OR t.account_id IS DISTINCT FROM e.account_id
            OR (t.fecha AT TIME ZONE 'UTC')::date IS DISTINCT FROM (u->>'date')::date
            OR (t.abono_banco-t.cargo_banco) IS DISTINCT FROM (u->>'amount')::numeric
        ) THEN 'projection'
      END AS issue
    FROM latest e LEFT JOIN public.rebuild_accounts a ON a.book_id=b AND a.bank_id::text=e.payload->>'bankId'
  )
  SELECT c.statement_id,c.version,c.account_id,c.draft_id,c.payload,c.fiscal_year,
    CASE c.issue
      WHEN 'correction' THEN 'Cambió un estado importado. Revisa las versiones antes de continuar.'
      WHEN 'withdrawn' THEN 'LibreCarga retiró este estado.'
      WHEN 'received' THEN 'Espera la verificación del estado recibido.'
      WHEN 'review' THEN 'La lectura sigue en revisión en LibreCarga.'
      WHEN 'missing' THEN 'Asigna la cuenta de LibreCarga en el catálogo del borrador.'
      WHEN 'account' THEN 'Revisa la moneda y la vigencia de la cuenta.'
      WHEN 'link' THEN 'Revisa la vinculación y la equivalencia bancaria del estado.'
      WHEN 'document' THEN 'Revisa el original y el acuse de recepción.'
      WHEN 'opening' THEN 'Aprueba la apertura de la cuenta antes de importar.'
      WHEN 'overlap' THEN 'Ya hay movimientos de otro origen en este intervalo. Revisa el posible duplicado.'
      WHEN 'projection' THEN 'Las líneas bancarias difieren del estado verificado.'
    END,
    coalesce(c.issue IN ('correction','review','account','link','document','overlap','projection'),false),
    c.can_prepare
  FROM checked c
$$;

-- Solo una modificación de la evidencia ya usada invalida el corte.
-- Que llegue un estado nuevo no altera una simulación existente.
CREATE FUNCTION public.rebuild_bridge_changed(b uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT EXISTS(
    SELECT FROM (SELECT DISTINCT statement_id FROM public.rebuild_bridge_origins WHERE book_id=b) x
    LEFT JOIN LATERAL public.rebuild_bridge_candidates(b,x.statement_id) d ON true
    WHERE d.statement_id IS NULL OR d.reason IS NOT NULL
  )
$$;

CREATE FUNCTION public.rebuild_bridge_summary(b uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
  WITH docs AS MATERIALIZED (SELECT * FROM public.rebuild_bridge_candidates(b))
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'statement',d.statement_id,'version',d.version,'bankId',d.payload->>'bankId','accountId',d.account_id,
    'currency',d.payload->>'currency','from',d.payload->>'from','to',d.payload->>'to',
    'support',d.payload->>'support','status',d.payload->>'status','reason',d.reason,
    'needsReview',d.needs_review,'canImport',d.can_prepare AND d.reason IS NULL AND coalesce(m.pending,false),
    'receipt',e.receipt||jsonb_build_object('objectName',e.object_name,'from',e.starts,'to',e.ends,
      'currency',e.payload->>'currency','opening',e.payload->'opening','closing',e.payload->'closing',
      'count',coalesce(jsonb_array_length(e.payload->'lines'),0)),
    'previous',coalesce((
      SELECT jsonb_agg(jsonb_build_object('version',h.version,'date',l.value_date,
        'amount',l.amount::text,'id',h.source_id) ORDER BY l.value_date,h.source_id)
      FROM public.rebuild_bridge_origins h JOIN public.rebuild_cash_lines l
        ON l.book_id=h.book_id AND l.id=h.line_id
      WHERE h.book_id=b AND h.statement_id=d.statement_id AND h.version<>d.version
    ),'[]'),
    'lines',coalesce(m.lines,'[]')) ORDER BY d.payload->>'from',d.statement_id),'[]')
  FROM docs d JOIN public.erp27_bank_evidence e ON e.statement_id=d.statement_id AND e.version=d.version
    AND e.company_id=(SELECT r.company_id FROM public.rebuild_books k JOIN public.rebuild_runs r ON r.id=k.run_id WHERE k.id=b)
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_object('id',u.value->>'id','date',u.value->>'date',
      'amount',((u.value->>'amount')::numeric(18,2))::text,'reference',u.value->>'reference',
      'page',u.value->'page','imported',x.line_id IS NOT NULL) ORDER BY u.ordinality) AS lines,
      bool_or(x.line_id IS NULL) AS pending
    FROM jsonb_array_elements(CASE WHEN d.payload->>'status'='verified' THEN d.payload->'lines'
      ELSE '[]'::jsonb END) WITH ORDINALITY u
    LEFT JOIN public.rebuild_bridge_origins x ON x.book_id=b AND x.statement_id=d.statement_id
      AND x.version=d.version AND x.source_id=(u.value->>'id')::uuid
    WHERE extract(year FROM (u.value->>'date')::date)=d.yr
  ) m ON true
$$;

-- La captura manual no sustituye la confirmación ni puede apropiarse de una
-- referencia del puente. Proteger también el intervalo recibido sin verificar.
CREATE FUNCTION public.rebuild_bridge_manual(b uuid,data jsonb) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF upper(data->>'sourceKey') LIKE 'LC:%' OR EXISTS(
    SELECT FROM public.rebuild_accounts a JOIN public.rebuild_books k ON k.id=a.book_id
      JOIN public.rebuild_runs r ON r.id=k.run_id JOIN public.erp27_bank_evidence e ON e.company_id=r.company_id
    WHERE a.book_id=b AND a.id=(data->>'accountId')::uuid AND a.bank_id::text=e.payload->>'bankId'
      AND (data->>'date')::date BETWEEN e.starts AND e.ends AND e.payload->>'status'<>'withdrawn'
      AND NOT EXISTS(SELECT FROM public.erp27_bank_evidence n WHERE n.company_id=e.company_id
        AND n.statement_id=e.statement_id AND n.version>e.version)
  ) THEN RAISE EXCEPTION 'Referencia o intervalo reservado para los estados de LibreCarga.' USING ERRCODE='22023'; END IF;
END $$;

-- La RPC exterior autentica al preparador y serializa las revisiones. Se exige
-- la selección exacta del usuario. Fechas, importes y referencias salen del acuse.
CREATE FUNCTION public.rebuild_bridge_import(b uuid,data jsonb) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE d record; chosen uuid[]; u jsonb; line uuid; occurrence uuid;
BEGIN
  IF jsonb_typeof(data) IS DISTINCT FROM 'object'
    OR data-ARRAY['request','run','revision','evidence','statement','version','accountId','lines']<>'{}'
    OR jsonb_typeof(data->'lines') IS DISTINCT FROM 'array'
    OR jsonb_array_length(data->'lines') NOT BETWEEN 1 AND 100 OR data->>'statement' IS NULL
  THEN RAISE EXCEPTION 'Selecciona entre 1 y 100 líneas del estado.' USING ERRCODE='22023'; END IF;
  SELECT array_agg(DISTINCT v::uuid) INTO chosen FROM jsonb_array_elements_text(data->'lines') v WHERE v IS NOT NULL;
  IF cardinality(chosen) IS DISTINCT FROM jsonb_array_length(data->'lines')
  THEN RAISE EXCEPTION 'Hay líneas repetidas o sin identificar.' USING ERRCODE='22023'; END IF;
  IF NOT EXISTS(SELECT FROM public.rebuild_books k WHERE k.id=b AND k.kind='draft' AND k.run_id=(data->>'run')::uuid)
  THEN RAISE EXCEPTION 'Revisa el ejercicio del borrador.' USING ERRCODE='22023'; END IF;
  PERFORM public.rebuild_bridge_guard(b);
  SELECT * INTO d FROM public.rebuild_bridge_candidates(b,(data->>'statement')::uuid);
  IF NOT FOUND OR NOT d.can_prepare OR d.reason IS NOT NULL OR to_jsonb(d.version) IS DISTINCT FROM data->'version'
    OR d.account_id IS DISTINCT FROM (data->>'accountId')::uuid
    OR d.payload->>'support' IS DISTINCT FROM data->>'evidence'
  THEN RAISE EXCEPTION 'Actualiza el estado y revisa la verificación, versión y cuenta.' USING ERRCODE='22023'; END IF;
  IF cardinality(chosen)<>(SELECT count(*) FROM jsonb_array_elements(d.payload->'lines') item
    WHERE (item->>'id')::uuid=ANY(chosen) AND extract(year FROM (item->>'date')::date)=d.yr)
  THEN RAISE EXCEPTION 'Selecciona solo líneas de esta versión y ejercicio.' USING ERRCODE='22023'; END IF;
  IF cardinality(chosen)=(SELECT count(*) FROM public.rebuild_bridge_origins x WHERE x.book_id=b
      AND x.statement_id=d.statement_id AND x.source_id=ANY(chosen))
    THEN RAISE EXCEPTION 'Estas líneas ya están incorporadas al borrador.' USING ERRCODE='22023'; END IF;
  FOR u IN SELECT item FROM jsonb_array_elements(d.payload->'lines') item WHERE (item->>'id')::uuid=ANY(chosen) LOOP
    occurrence:=(u->>'id')::uuid;
    CONTINUE WHEN EXISTS(SELECT FROM public.rebuild_bridge_origins x WHERE x.book_id=b
      AND x.statement_id=d.statement_id AND x.source_id=occurrence);
    line:=gen_random_uuid();
    PERFORM public.rebuild_record_line(b,d.yr,jsonb_build_object(
      'request',line,'evidence',d.payload->>'support','accountId',d.account_id,
      'sourceKey','LC:'||d.statement_id||':'||occurrence,'currency',d.payload->>'currency',
      'date',u->>'date','amount',((u->>'amount')::numeric(18,2))::text));
    INSERT INTO public.rebuild_bridge_origins(book_id,statement_id,source_id,version,source_account,line_id)
      VALUES(b,d.statement_id,occurrence,d.version,d.source_account,line);
  END LOOP;
END $$;

REVOKE ALL ON FUNCTION public.rebuild_bridge_guard(uuid),public.rebuild_bridge_candidates(uuid,uuid),
  public.rebuild_bridge_changed(uuid), public.rebuild_bridge_summary(uuid),
  public.rebuild_bridge_manual(uuid,jsonb),public.rebuild_bridge_import(uuid,jsonb)
  FROM PUBLIC,anon,authenticated,authenticator,service_role;
