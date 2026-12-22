-- Custodia bancaria del piloto. Cada recepción conserva su contenido y su acuse originales.
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
VALUES ('librecarga-bank','librecarga-bank',false,10485760,ARRAY['application/pdf']);

CREATE TABLE public.erp27_bank_evidence (
  company_id text NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  account_id text NOT NULL REFERENCES public.accounts(id),
  statement_id uuid NOT NULL,
  version int NOT NULL CHECK(version > 0),
  starts date NOT NULL,
  ends date NOT NULL CHECK(ends BETWEEN starts AND starts+92),
  object_name text NOT NULL,
  payload jsonb NOT NULL,
  receipt jsonb NOT NULL,
  PRIMARY KEY(company_id,statement_id,version)
);
-- lc_lock_delivery bloquea la única fila de la empresa. La huella sólo se reserva mientras siga vigente.
CREATE INDEX erp27_pdf_support ON public.erp27_bank_evidence(company_id,(payload->>'support')) WHERE version=1;
CREATE INDEX erp27_statements_period ON public.erp27_bank_evidence(company_id,account_id,starts,ends);
CREATE INDEX erp27_statements_file ON public.erp27_bank_evidence(object_name) WHERE version=1;

-- Retirada anterior a la recepción inicial. Impide una entrega tardía incluso sin equivalencia bancaria.
CREATE TABLE public.erp27_bank_withdrawals (
  company_id text NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  statement_id uuid NOT NULL,
  payload jsonb NOT NULL CHECK(payload->>'status'='withdrawn'),
  receipt jsonb NOT NULL,
  PRIMARY KEY(company_id,statement_id)
);
ALTER TABLE public.erp27_bank_withdrawals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.erp27_bank_withdrawals FROM PUBLIC,anon,authenticated,service_role;

-- La línea sólo existe en conciliación mientras su versión vigente esté verificada.
CREATE TABLE public.erp27_bank_origin (
  line_id text PRIMARY KEY DEFAULT gen_random_uuid()::text REFERENCES public.bank_statement_lines(id)
    DEFERRABLE INITIALLY DEFERRED,
  company_id text NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  statement_id uuid NOT NULL,
  source_id uuid NOT NULL,
  detail jsonb NOT NULL,
  UNIQUE(company_id,statement_id,source_id)
);
ALTER TABLE public.erp27_bank_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.erp27_bank_origin ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.erp27_bank_evidence, public.erp27_bank_origin FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.erp27_read_pdf(p_name text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS(SELECT FROM public.erp27_bank_evidence e
    WHERE e.object_name=p_name AND e.version=1 AND public.erp27_access(e.company_id)->>'bank'='true')
$$;
REVOKE ALL ON FUNCTION public.erp27_read_pdf(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.erp27_read_pdf(text) TO authenticated;
CREATE POLICY erp27_bank_read ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id='librecarga-bank' AND public.erp27_read_pdf(name));
CREATE POLICY erp27_bank_scope ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
  USING (bucket_id<>'librecarga-bank' OR public.erp27_read_pdf(name));
CREATE POLICY erp27_bank_private ON storage.objects AS RESTRICTIVE FOR ALL TO anon
  USING (bucket_id<>'librecarga-bank') WITH CHECK (bucket_id<>'librecarga-bank');
CREATE POLICY erp27_bank_no_insert ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (bucket_id<>'librecarga-bank');
CREATE POLICY erp27_bank_no_update ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (bucket_id<>'librecarga-bank') WITH CHECK (bucket_id<>'librecarga-bank');
CREATE POLICY erp27_bank_no_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
  USING (bucket_id<>'librecarga-bank');

-- Los cruces humanos pueden cambiar. La fuente se corrige en LibreCarga mediante otra versión.
CREATE FUNCTION public.erp27_protect_source() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF TG_OP='UPDATE' AND EXISTS(SELECT FROM public.erp27_bank_origin WHERE line_id=OLD.id)
    THEN RAISE EXCEPTION 'LC_BANK_SOURCE'; END IF;
  IF TG_OP='INSERT' AND EXISTS(SELECT FROM public.erp27_bank_origin WHERE line_id=NEW.id)
    THEN RETURN NEW; END IF;
  IF EXISTS(SELECT FROM public.erp27_pilot WHERE company_id=NEW.company_id) THEN
    PERFORM FROM public.accounts WHERE company_id=NEW.company_id AND id=NEW.account_id FOR UPDATE;
    IF EXISTS(SELECT FROM public.erp27_bank_evidence e WHERE e.company_id=NEW.company_id AND e.account_id=NEW.account_id
      AND e.version=1 AND (NEW.fecha AT TIME ZONE 'UTC')::date BETWEEN e.starts AND e.ends
      AND (SELECT w.payload->>'status' FROM public.erp27_bank_evidence w WHERE w.company_id=e.company_id
        AND w.statement_id=e.statement_id ORDER BY w.version DESC LIMIT 1)<>'withdrawn')
      THEN RAISE EXCEPTION 'LC_BANK_OVERLAP'; END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.erp27_protect_source() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER erp27_protect_source BEFORE INSERT OR UPDATE OF id,company_id,account_id,fecha,ejercicio,periodo,
  referencia,descripcion,cargo_banco,abono_banco ON public.bank_statement_lines
  FOR EACH ROW EXECUTE FUNCTION public.erp27_protect_source();

CREATE FUNCTION public.erp27_receive_bank(p_hash text,p_statement jsonb,p_probe boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE
  link public.lc_links%ROWTYPE;
  prior public.erp27_bank_evidence%ROWTYPE;
  terminal public.erp27_bank_withdrawals%ROWTYPE;
  sid uuid:=(p_statement->>'id')::uuid;
  bank uuid:=(p_statement->>'bankId')::uuid;
  v int:=(p_statement->>'version')::int;
  s date:=(p_statement->>'from')::date;
  t date:=(p_statement->>'to')::date;
  status text:=p_statement->>'status';
  support text:=p_statement->>'support';
  lines jsonb:=p_statement->'lines';
  acct text; path text; result jsonb; projected jsonb;
BEGIN
  -- Serializar por vínculo, incluida la revocación. source_paused sólo afecta a propuestas contables.
  link:=public.lc_lock_delivery(p_hash,(p_statement->>'org')::uuid);
  PERFORM FROM public.erp27_pilot p WHERE p.company_id=link.company_id FOR SHARE;
  IF NOT FOUND OR link.revoked_at IS NOT NULL THEN RAISE EXCEPTION 'LC_NOT_CONNECTED'; END IF;
  IF link.receive_suspended OR link.source_suspended THEN RAISE EXCEPTION 'LC_SUSPENDED'; END IF;
  IF s<link.cutoff THEN RAISE EXCEPTION 'LC_BANK_CUTOFF'; END IF;
  IF sid IS NULL OR bank IS NULL OR v IS NULL OR v<1 OR s IS NULL OR t IS NULL OR t NOT BETWEEN s AND s+92
    OR support IS NULL OR support !~ '^sha256:[a-f0-9]{64}$' OR status IS NULL
    OR (v=1 AND (status<>'received' OR p_statement ?| ARRAY['opening','closing','lines']))
    OR (v>1 AND (status NOT IN ('review','verified','withdrawn') OR jsonb_typeof(lines) IS DISTINCT FROM 'array'))
    OR (status='withdrawn' AND (lines<>'[]'::jsonb OR coalesce(p_statement->>'currency','') NOT IN ('MXN','USD')
      OR p_statement - ARRAY['org','id','bankId','version','status','support','from','to','currency','lines']<>'{}'::jsonb))
    OR p_probe IS NULL OR (p_probe AND v<>1)
    THEN RAISE EXCEPTION 'LC_INVALID_STATEMENT'; END IF;

  SELECT * INTO terminal FROM public.erp27_bank_withdrawals w WHERE w.company_id=link.company_id AND w.statement_id=sid;
  IF FOUND THEN
    IF terminal.payload<>p_statement THEN RAISE EXCEPTION 'LC_BANK_CONFLICT'; END IF;
    RETURN terminal.receipt;
  END IF;
  SELECT * INTO prior FROM public.erp27_bank_evidence e WHERE e.company_id=link.company_id
    AND e.statement_id=sid ORDER BY e.version DESC LIMIT 1;
  IF status='withdrawn' THEN
    IF prior.payload=p_statement THEN RETURN prior.receipt; END IF;
    result:=jsonb_build_object('id',sid,'version',v,'status',status,'support',support,'receivedAt',clock_timestamp());
    IF prior.version IS NULL THEN
      INSERT INTO public.erp27_bank_withdrawals(company_id,statement_id,payload,receipt)
        VALUES(link.company_id,sid,p_statement,result);
    ELSE
      -- La retirada puede adelantar entregas pendientes, nunca cambiar la identidad ni retirar una lectura verificada.
      IF v<=prior.version OR prior.payload->>'status'='withdrawn'
        OR p_statement - ARRAY['version','status','lines']<>prior.payload - ARRAY['version','status','lines','opening','closing']
        OR EXISTS(SELECT FROM public.erp27_bank_evidence e WHERE e.company_id=link.company_id
          AND e.statement_id=sid AND e.payload->>'status'='verified')
        THEN RAISE EXCEPTION 'LC_BANK_CONFLICT'; END IF;
      INSERT INTO public.erp27_bank_evidence(company_id,account_id,statement_id,version,starts,ends,object_name,payload,receipt)
        VALUES(link.company_id,prior.account_id,sid,v,s,t,prior.object_name,p_statement,result);
    END IF;
    RETURN result;
  END IF;

  SELECT a.id INTO acct FROM public.lc_mappings m
    JOIN public.accounts a ON a.id=m.account_id AND a.company_id=m.company_id
    WHERE m.company_id=link.company_id AND m.key='bank:'||bank
      AND a.is_affectable AND a.type='ACTIVO' AND a.code ~ '^102([.-]|$)'
      AND a.currency IN ('MXN','USD') AND a.currency=p_statement->>'currency'
      AND NOT EXISTS(SELECT FROM public.lc_mappings m2 WHERE m2.account_id=a.id AND m2.company_id=m.company_id
        AND m2.key<>m.key AND m2.key ~ '^(bank|cash|clearing):')
    FOR UPDATE OF a FOR SHARE OF m;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_BANK_ACCOUNT'; END IF;

  IF prior.version>=v THEN
    SELECT e.receipt INTO result FROM public.erp27_bank_evidence e WHERE e.company_id=link.company_id
      AND e.statement_id=sid AND e.version=v AND e.account_id=acct AND e.payload=p_statement;
    IF NOT FOUND THEN RAISE EXCEPTION 'LC_BANK_CONFLICT'; END IF;
    RETURN result;
  END IF;
  IF prior.payload->>'status'='withdrawn' THEN RAISE EXCEPTION 'LC_BANK_CONFLICT'; END IF;
  IF v<>coalesce(prior.version,0)+1 THEN RAISE EXCEPTION 'LC_BANK_VERSION'; END IF;
  IF v>1 AND (prior.account_id<>acct OR prior.starts<>s OR prior.ends<>t OR prior.payload->>'support'<>support
     OR prior.payload->>'bankId'<>p_statement->>'bankId' OR prior.payload->>'org'<>p_statement->>'org'
     OR prior.payload->>'currency'<>p_statement->>'currency')
    THEN RAISE EXCEPTION 'LC_BANK_CONFLICT'; END IF;
  IF v=1 AND EXISTS(SELECT FROM public.erp27_bank_evidence e WHERE e.company_id=link.company_id
     AND e.version=1 AND e.payload->>'support'=support
     AND (SELECT w.payload->>'status' FROM public.erp27_bank_evidence w WHERE w.company_id=e.company_id
       AND w.statement_id=e.statement_id ORDER BY w.version DESC LIMIT 1)<>'withdrawn')
    THEN RAISE EXCEPTION 'LC_BANK_DUPLICATE'; END IF;
  IF v=1 AND (EXISTS(SELECT FROM public.erp27_bank_evidence e WHERE e.company_id=link.company_id
     AND e.version=1 AND e.account_id=acct AND e.starts<=t AND e.ends>=s
     AND (SELECT w.payload->>'status' FROM public.erp27_bank_evidence w WHERE w.company_id=e.company_id
       AND w.statement_id=e.statement_id ORDER BY w.version DESC LIMIT 1)<>'withdrawn')
     OR EXISTS(SELECT FROM public.bank_statement_lines b WHERE b.company_id=link.company_id AND b.account_id=acct
       AND (b.fecha AT TIME ZONE 'UTC')::date BETWEEN s AND t))
    THEN RAISE EXCEPTION 'LC_BANK_OVERLAP'; END IF;
  path:=link.org_id||'/'||sid||'/'||substr(support,8)||'.pdf';
  IF p_probe THEN RETURN jsonb_build_object('objectName',path); END IF;
  IF NOT EXISTS(SELECT FROM storage.objects o WHERE o.bucket_id='librecarga-bank' AND o.name=path
    AND o.metadata->>'mimetype'='application/pdf' AND (o.metadata->>'size')::bigint BETWEEN 16 AND 10485760)
    THEN RAISE EXCEPTION 'LC_PDF_REQUIRED'; END IF;

  IF v>1 THEN
    IF jsonb_array_length(lines)>5000
      OR jsonb_array_length(lines)<>(SELECT count(DISTINCT (x->>'id')::uuid) FROM jsonb_array_elements(lines) x)
      OR EXISTS(SELECT FROM jsonb_array_elements(lines) x WHERE
        jsonb_typeof(x->'date') IS DISTINCT FROM 'string' OR (x->>'date')::date NOT BETWEEN s AND t
        OR jsonb_typeof(x->'amount') IS DISTINCT FROM 'number' OR (x->>'amount')::numeric=0
        OR abs((x->>'amount')::numeric)>=1e12 OR round((x->>'amount')::numeric,2)<>(x->>'amount')::numeric
        OR jsonb_typeof(x->'reference') IS DISTINCT FROM 'string' OR length(x->>'reference')>512
        OR jsonb_typeof(x->'description') IS DISTINCT FROM 'string' OR length(x->>'description')>2048
        OR jsonb_typeof(x->'page') IS DISTINCT FROM 'number' OR (x->>'page')::int NOT BETWEEN 1 AND 100000)
      THEN RAISE EXCEPTION 'LC_INVALID_STATEMENT'; END IF;
    IF status='verified' AND (jsonb_typeof(p_statement->'opening') IS DISTINCT FROM 'number'
      OR jsonb_typeof(p_statement->'closing') IS DISTINCT FROM 'number'
      OR (p_statement->>'closing')::numeric<>(p_statement->>'opening')::numeric
        +(SELECT coalesce(sum((x->>'amount')::numeric),0) FROM jsonb_array_elements(lines) x))
      THEN RAISE EXCEPTION 'LC_BANK_BALANCE'; END IF;
  END IF;

  IF status='verified' OR prior.payload->>'status'='verified' THEN
    IF EXISTS(SELECT FROM generate_series(date_trunc('month',s::timestamp),t::timestamp,interval '1 month') d
         WHERE public.is_period_locked(link.company_id,extract(year FROM d)::int,extract(month FROM d)::int)
           OR public.is_period_locked(link.company_id,extract(year FROM d)::int,13))
      THEN RAISE EXCEPTION 'LC_BANK_LOCKED'; END IF;
    projected:=CASE WHEN status='verified' THEN lines ELSE '[]'::jsonb END;

    -- Preservar los identificadores de todas las líneas sin cambios y sus cruces individuales o múltiples.
    PERFORM FROM public.erp27_bank_origin o JOIN public.bank_statement_lines b ON b.id=o.line_id
      WHERE o.company_id=link.company_id AND o.statement_id=sid ORDER BY b.id FOR UPDATE OF b;
    IF EXISTS(SELECT FROM public.erp27_bank_origin o JOIN public.bank_statement_lines b ON b.id=o.line_id
      LEFT JOIN jsonb_array_elements(projected) x ON (x->>'id')::uuid=o.source_id
      WHERE o.company_id=link.company_id AND o.statement_id=sid AND o.detail IS DISTINCT FROM x.value
        AND (b.matched_movement_id IS NOT NULL OR EXISTS(SELECT FROM public.bank_statement_matches m WHERE m.bank_line_id=b.id)))
      THEN RAISE EXCEPTION 'LC_BANK_MATCHED'; END IF;

    WITH outdated AS (
      SELECT o.line_id FROM public.erp27_bank_origin o
        LEFT JOIN jsonb_array_elements(projected) x ON (x->>'id')::uuid=o.source_id
        WHERE o.company_id=link.company_id AND o.statement_id=sid AND o.detail IS DISTINCT FROM x.value
    ), removed AS (
      DELETE FROM public.erp27_bank_origin o USING outdated WHERE o.line_id=outdated.line_id RETURNING o.line_id
    )
    DELETE FROM public.bank_statement_lines b USING removed WHERE b.id=removed.line_id AND b.company_id=link.company_id;

    WITH added AS (
      INSERT INTO public.erp27_bank_origin(company_id,statement_id,source_id,detail)
      SELECT link.company_id,sid,(x->>'id')::uuid,x FROM jsonb_array_elements(projected) x
      ON CONFLICT (company_id,statement_id,source_id) DO NOTHING RETURNING line_id,detail
    )
    INSERT INTO public.bank_statement_lines(id,company_id,account_id,fecha,ejercicio,periodo,referencia,
        descripcion,cargo_banco,abono_banco)
      SELECT line_id,link.company_id,acct,(d+time '12:00') AT TIME ZONE 'UTC',extract(year FROM d),extract(month FROM d),
        detail->>'reference',detail->>'description',greatest(-amount,0),greatest(amount,0)
        FROM (SELECT line_id,detail,(detail->>'date')::date d,(detail->>'amount')::numeric amount FROM added) z;
  END IF;
  result:=jsonb_build_object('id',sid,'version',v,'status',status,'support',support,'receivedAt',clock_timestamp());
  INSERT INTO public.erp27_bank_evidence(company_id,account_id,statement_id,version,starts,ends,object_name,payload,receipt)
    VALUES(link.company_id,acct,sid,v,s,t,path,p_statement,result);
  RETURN result;
END $fn$;
REVOKE ALL ON FUNCTION public.erp27_receive_bank(text,jsonb,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.erp27_receive_bank(text,jsonb,boolean) TO service_role;

CREATE FUNCTION public.erp27_statements(p_company text,p_account text,p_year int,p_month int,p_id uuid,p_version int)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE start_day date:=make_date(p_year,p_month,1);
BEGIN
  IF public.erp27_access(p_company)->>'bank' IS DISTINCT FROM 'true' OR num_nonnulls(p_id,p_version)=1
    OR NOT EXISTS(SELECT FROM public.accounts WHERE company_id=p_company AND id=p_account)
    THEN RAISE EXCEPTION 'BANK_ACCESS'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(
    e.receipt || jsonb_build_object('from',e.starts,'to',e.ends,'currency',e.payload->>'currency',
      'opening',e.payload->'opening','closing',e.payload->'closing','count',coalesce(jsonb_array_length(e.payload->'lines'),0),
      'objectName',e.object_name)
      || CASE WHEN p_id IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('lines',coalesce(e.payload->'lines','[]'::jsonb)) END
    ORDER BY e.starts DESC,e.statement_id,e.version DESC),'[]'::jsonb)
    FROM public.erp27_bank_evidence e WHERE e.company_id=p_company AND e.account_id=p_account
      AND e.starts<start_day+interval '1 month' AND e.ends>=start_day
      AND (p_id IS NULL OR (e.statement_id=p_id AND e.version=p_version)));
END $fn$;
REVOKE ALL ON FUNCTION public.erp27_statements(text,text,int,int,uuid,int) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.erp27_statements(text,text,int,int,uuid,int) TO authenticated;
NOTIFY pgrst,'reload schema';
