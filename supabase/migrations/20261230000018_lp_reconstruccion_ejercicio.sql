-- Solo captura y simulación. No cambia el diario vigente, no programa tareas ni da de alta empresas.
-- No se siembran permisos. Se requiere la acreditación vigente del despacho además de esta habilitación.
CREATE TABLE public.rebuild_access (
  company_id text NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  fiscal_year integer NOT NULL CHECK (fiscal_year BETWEEN 1900 AND 9998),
  actor uuid NOT NULL,
  permission text NOT NULL CHECK(permission IN ('prepare','review','read')),
  PRIMARY KEY (company_id,fiscal_year,actor)
);
CREATE TABLE public.rebuild_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id text NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  fiscal_year integer NOT NULL CHECK(fiscal_year BETWEEN 1900 AND 9998),
  captured_by uuid NOT NULL,
  captured_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  source_digest text NOT NULL CHECK(length(source_digest)=64),
  -- Conservar también metadatos originales de catálogo que no figuran en el comparativo.
  source_catalog jsonb NOT NULL CHECK(jsonb_typeof(source_catalog->'accounts')='array'),
  revision integer NOT NULL DEFAULT 0 CHECK(revision>=0),
  UNIQUE (company_id,fiscal_year)
);
CREATE TABLE public.rebuild_books (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES public.rebuild_runs(id),
  kind text NOT NULL CHECK(kind IN ('snapshot','draft')),
  UNIQUE(run_id,kind)
);
CREATE TABLE public.rebuild_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  book_id uuid NOT NULL REFERENCES public.rebuild_books(id),
  source_id text,
  code text NOT NULL CHECK(btrim(code)<>''), name text NOT NULL,
  currency text NOT NULL, nature text NOT NULL, sat_group text NOT NULL,
  postable boolean NOT NULL, is_bank boolean NOT NULL,
  parent_id uuid,
  -- En A se conserva el dato del catálogo. En B NULL significa apertura sin determinar.
  opening numeric(18,2),
  bank_id uuid, bank_source jsonb, valid_from date, valid_to date,
  UNIQUE(book_id,id), UNIQUE(book_id,source_id), UNIQUE(book_id,bank_id),
  FOREIGN KEY(book_id,parent_id) REFERENCES public.rebuild_accounts(book_id,id),
  CHECK (parent_id IS DISTINCT FROM id),
  CHECK ((source_id IS NOT NULL AND bank_id IS NULL AND bank_source IS NULL) OR
    (source_id IS NULL AND is_bank AND postable AND bank_id IS NOT NULL AND bank_source IS NOT NULL
      AND valid_from IS NOT NULL AND isfinite(valid_from) AND
      (valid_to IS NULL OR (isfinite(valid_to) AND valid_to>=valid_from))))
);
CREATE UNIQUE INDEX rebuild_code ON public.rebuild_accounts(book_id, upper(btrim(code)));
CREATE TABLE public.rebuild_journals (
  book_id uuid NOT NULL REFERENCES public.rebuild_books(id),
  source_id text NOT NULL,
  period integer NOT NULL CHECK(period BETWEEN 1 AND 13),
  original jsonb NOT NULL,
  PRIMARY KEY(book_id,source_id)
);
CREATE TABLE public.rebuild_lines (
  book_id uuid NOT NULL,
  journal_id text NOT NULL,
  source_id text NOT NULL, account_id uuid NOT NULL,
  debit numeric(18,2) NOT NULL, credit numeric(18,2) NOT NULL,
  original jsonb NOT NULL,
  PRIMARY KEY(book_id,source_id),
  FOREIGN KEY(book_id,journal_id) REFERENCES public.rebuild_journals(book_id,source_id),
  FOREIGN KEY(book_id,account_id) REFERENCES public.rebuild_accounts(book_id,id)
);
CREATE INDEX rebuild_lines_journal ON public.rebuild_lines(book_id,journal_id);
CREATE INDEX rebuild_lines_account ON public.rebuild_lines(book_id,account_id);
CREATE TABLE public.rebuild_events (
  run_id uuid NOT NULL REFERENCES public.rebuild_runs(id),
  revision integer NOT NULL,
  actor uuid NOT NULL, at_time timestamptz NOT NULL DEFAULT clock_timestamp(),
  operation text NOT NULL CHECK(operation IN ('start','bank','propose')),
  request_id uuid NOT NULL,
  payload jsonb NOT NULL,
  PRIMARY KEY(run_id,revision),
  UNIQUE(run_id,request_id)
);
ALTER TABLE public.rebuild_access ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rebuild_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rebuild_books ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rebuild_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rebuild_journals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rebuild_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rebuild_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rebuild_access,public.rebuild_runs,public.rebuild_books,public.rebuild_accounts,
  public.rebuild_journals,public.rebuild_lines,public.rebuild_events
  FROM PUBLIC,anon,authenticated,authenticator,service_role;

-- Una lectura consistente de las tres fuentes, incluidos borradores y ajustes. Nunca usar el código
-- para rescatar una partida que apunte a una cuenta de otra empresa.
CREATE FUNCTION public.rebuild_source(co text,yr integer) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' SET timezone='UTC' AS $$
  SELECT jsonb_build_object(
    'bankSources',coalesce((SELECT jsonb_build_object('org',bc.org_id,'accounts',bc.accounts)
      FROM public.erp27_bank_catalogs bc JOIN public.lc_links link ON link.company_id=bc.company_id AND link.org_id=bc.org_id
      JOIN public.companies c ON c.id=bc.company_id
      WHERE bc.company_id=co AND link.active AND link.revoked_at IS NULL AND NOT link.source_suspended
        AND NOT link.receive_suspended AND c.librecarga_enabled AND link.rfc=upper(trim(c.rfc))
        AND EXISTS(SELECT FROM public.erp27_pilot WHERE company_id=co)),'{}'),
    'accounts',coalesce((SELECT jsonb_agg(to_jsonb(a)||jsonb_build_object('is_bank',public.bank_registry_is_bank(a))
      ORDER BY a.id) FROM public.accounts a WHERE a.company_id=co),'[]'),
    'journals',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id)
      FROM public.polizas p WHERE p.company_id=co AND p.ejercicio=yr),'[]'),
    'lines',coalesce((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id)
      FROM public.poliza_movements m JOIN public.polizas p ON p.id=m.poliza_id
      WHERE p.company_id=co AND p.ejercicio=yr),'[]')
  )
$$;

CREATE FUNCTION public.rebuild_capture(run uuid,src jsonb) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE a uuid; b uuid; n integer;
BEGIN
  INSERT INTO public.rebuild_books(run_id,kind) VALUES(run,'snapshot') RETURNING id INTO a;
  INSERT INTO public.rebuild_books(run_id,kind) VALUES(run,'draft') RETURNING id INTO b;
  -- Los auxiliares bancarios se preparan en B a partir de evidencia. No heredan importes ni destinos.
  INSERT INTO public.rebuild_accounts(book_id,source_id,code,name,currency,nature,sat_group,postable,is_bank,opening)
    SELECT bk.id,x.id,x.code,x.name,x.currency,x.nature,x.sat_group_code,x.is_affectable,x.is_bank,
      CASE WHEN bk.id=a THEN x.initial_balance END
    FROM jsonb_to_recordset(src->'accounts') x(id text,code text,name text,currency text,nature text,
      sat_group_code text,is_affectable boolean,is_bank boolean,initial_balance numeric)
    CROSS JOIN public.rebuild_books bk WHERE bk.run_id=run AND (bk.id=a OR NOT (x.is_bank AND x.is_affectable));
  UPDATE public.rebuild_accounts child SET parent_id=parent.id
    FROM jsonb_to_recordset(src->'accounts') x(id text,parent_code text),public.rebuild_accounts parent
    WHERE child.book_id IN (a,b) AND child.source_id=x.id AND parent.book_id=child.book_id
      AND parent.code=x.parent_code AND NOT parent.postable;
  INSERT INTO public.rebuild_journals(book_id,source_id,period,original)
    SELECT a,j->>'id',(j->>'periodo')::integer,j FROM jsonb_array_elements(src->'journals') j;
  INSERT INTO public.rebuild_lines(book_id,journal_id,source_id,account_id,debit,credit,original)
    SELECT a,m->>'poliza_id',m->>'id',acc.id,(m->>'cargo')::numeric,(m->>'abono')::numeric,m
    FROM jsonb_array_elements(src->'lines') m JOIN public.rebuild_accounts acc
      ON acc.book_id=a AND acc.source_id=m->>'account_id';
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>jsonb_array_length(src->'lines') THEN
    RAISE EXCEPTION 'Hay movimientos sin cuenta de la empresa. Revisa las referencias antes de continuar.';
  END IF;
END $$;

-- Solo el revisor acreditado aporta el vínculo bancario. El servidor resuelve banco y moneda
-- desde el catálogo compartido, no recibe CLABE ni acepta una cuenta del libro anterior.
CREATE FUNCTION public.rebuild_bank(co text,yr integer,b uuid,data jsonb) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE src jsonb; catalog jsonb; parent uuid; first_day date; last_day date; key uuid;
BEGIN
  IF data-ARRAY['request','run','revision','code','bankId','validFrom','validTo','evidence']<>'{}'
    OR coalesce(data->>'code','') !~ '^102-01-[0-9]{3}$' OR data->>'code'='102-01-000'
    OR coalesce(data->>'validFrom','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    OR data->>'validTo' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  THEN RAISE EXCEPTION 'Revisa el código y la vigencia del auxiliar bancario.'; END IF;
  first_day:=(data->>'validFrom')::date;
  last_day:=(data->>'validTo')::date;
  key:=(data->>'bankId')::uuid;
  IF first_day>make_date(yr,12,31) OR last_day<make_date(yr,1,1) OR last_day<first_day
  THEN RAISE EXCEPTION 'Vigencia fuera del ejercicio.'; END IF;
  catalog:=public.bank_registry_sources(co);
  SELECT item INTO src FROM jsonb_array_elements(catalog) item WHERE item->>'bankId'=key::text;
  IF src IS NULL OR (SELECT count(*) FROM jsonb_array_elements(catalog) other
      WHERE other->>'bankId'=key::text OR
      (upper(other->>'bank'),other->>'currency',other->>'last4')=
      (upper(src->>'bank'),src->>'currency',src->>'last4'))<>1
  THEN RAISE EXCEPTION 'Banco sin origen vigente o con identidad ambigua.'; END IF;
  SELECT id INTO parent FROM public.rebuild_accounts
    WHERE book_id=b AND code='102-01-000' AND is_bank AND NOT postable;
  IF parent IS NULL THEN RAISE EXCEPTION 'Revisa la cuenta agrupadora de bancos 102-01-000.'; END IF;
  INSERT INTO public.rebuild_accounts(book_id,code,name,currency,nature,sat_group,postable,is_bank,
    bank_id,bank_source,valid_from,valid_to,parent_id)
  VALUES(b,data->>'code',concat(src->>'bank',' •',src->>'last4',' ',src->>'currency'),
    src->>'currency','DEUDORA','102.01',true,true,key,src,first_day,last_day,parent);
END $$;

-- Primera vía de preparación. Una póliza íntegra, con correspondencia explícita para cada línea
-- bancaria y las mismas contrapartidas no bancarias. Sin generar efectos en el diario normal.
CREATE FUNCTION public.rebuild_propose(a uuid,b uuid,data jsonb) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE j public.rebuild_journals; mappings jsonb:=data->'accounts'; total integer; banks integer; inserted integer;
BEGIN
  IF data-ARRAY['request','run','revision','journal','accounts','evidence']<>'{}'
    OR jsonb_typeof(mappings) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Indica la distribución bancaria.'; END IF;
  SELECT * INTO j FROM public.rebuild_journals
    WHERE book_id=a AND source_id=data->>'journal';
  IF NOT FOUND THEN RAISE EXCEPTION 'La póliza no pertenece al corte.'; END IF;
  SELECT count(*),count(*) FILTER(WHERE x.is_bank) INTO total,banks
    FROM public.rebuild_lines l JOIN public.rebuild_accounts x ON x.book_id=l.book_id AND x.id=l.account_id
    WHERE l.book_id=a AND l.journal_id=j.source_id
    HAVING sum(l.debit)=sum(l.credit) AND sum(l.debit)>0 AND
      bool_and((l.debit>0 AND l.credit=0) OR (l.credit>0 AND l.debit=0));
  IF total IS NULL OR banks<>(SELECT count(*) FROM jsonb_object_keys(mappings))
    THEN RAISE EXCEPTION 'Revisa la partida doble y todas las asignaciones bancarias.'; END IF;
  INSERT INTO public.rebuild_journals VALUES(b,j.source_id,j.period,j.original);
  INSERT INTO public.rebuild_lines(book_id,journal_id,source_id,account_id,debit,credit,original)
    SELECT b,l.journal_id,l.source_id,d.id,l.debit,l.credit,l.original
    FROM public.rebuild_lines l JOIN public.rebuild_accounts x ON x.book_id=l.book_id AND x.id=l.account_id
    JOIN public.rebuild_accounts d ON d.book_id=b AND d.postable AND (
      (NOT x.is_bank AND NOT d.is_bank AND d.source_id=x.source_id)
      OR (x.is_bank AND d.is_bank AND d.bank_id IS NOT NULL AND d.id::text=mappings->>l.source_id
        AND (j.original->>'fecha')::timestamptz::date BETWEEN d.valid_from AND coalesce(d.valid_to,'infinity'::date)
        -- No interpretar la moneda de una antigua cuenta genérica como prueba del nominal.
        AND x.currency='MXN' AND d.currency='MXN' AND coalesce((l.original->>'cargo_me')::numeric,0)=0
        AND coalesce((l.original->>'abono_me')::numeric,0)=0))
    WHERE l.book_id=a AND l.journal_id=j.source_id;
  GET DIAGNOSTICS inserted=ROW_COUNT;
  IF inserted<>total THEN
    RAISE EXCEPTION 'Cuenta ajena, incompleta o fuera de vigencia. Las divisas requieren revisión de nominal y tipo de cambio.';
  END IF;
END $$;

-- Resultados de simulación. Una apertura desconocida nunca se presenta como cero.
CREATE FUNCTION public.rebuild_summary(run uuid) RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
  WITH books AS (SELECT id,kind FROM public.rebuild_books WHERE run_id=run),
  sums AS (
    SELECT l.book_id,l.account_id,j.period,sum(l.debit) debit,sum(l.credit) credit,count(*) lines
    FROM public.rebuild_lines l JOIN books bk ON bk.id=l.book_id
      JOIN public.rebuild_journals j ON j.book_id=l.book_id AND j.source_id=l.journal_id
    GROUP BY l.book_id,l.account_id,j.period
  ), accounts AS (
    SELECT a.book_id,a.code,a.id,jsonb_build_object('id',a.id,'code',a.code,'name',a.name,
      'bankId',a.bank_id,'currency',a.currency,'opening',a.opening::text,'parent',a.parent_id,
      'isBank',a.is_bank,'postable',a.postable,
      'months',coalesce(jsonb_agg(jsonb_build_object('period',s.period,'debit',s.debit::text,
        'credit',s.credit::text,'lines',s.lines) ORDER BY s.period) FILTER (WHERE s.period IS NOT NULL),'[]')) item
    FROM public.rebuild_accounts a JOIN books bk ON bk.id=a.book_id
      LEFT JOIN sums s ON s.book_id=a.book_id AND s.account_id=a.id GROUP BY a.id
  )
  SELECT jsonb_object_agg(bk.kind,jsonb_build_object('id',bk.id,
     'journals',(SELECT count(*) FROM public.rebuild_journals WHERE book_id=bk.id),
     'accounts',coalesce((SELECT jsonb_agg(item ORDER BY code,id) FROM accounts WHERE book_id=bk.id),'[]')))
  FROM books bk
$$;

CREATE FUNCTION public.rebuild_exercise(p_company text,p_year integer,p_action text,p_data jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
DECLARE
  actor_id uuid:=auth.uid(); access_mode text; batch public.rebuild_runs; src jsonb; digest text;
  a uuid; b uuid; req uuid; prior public.rebuild_events; changed boolean; repeat_request boolean:=false;
BEGIN
  SELECT permission INTO access_mode FROM public.rebuild_access
    WHERE company_id=p_company AND fiscal_year=p_year AND actor=actor_id FOR SHARE;
  IF auth.role() IS DISTINCT FROM 'authenticated' OR access_mode IS NULL
     OR public.fiscal_dossier_staff(p_company,CASE WHEN access_mode='review' THEN 'CONTADOR' ELSE 'AUXILIAR' END) IS NOT TRUE
     OR (p_action IN ('start','propose') AND access_mode<>'prepare')
     OR (p_action='bank' AND access_mode<>'review')
  THEN RAISE EXCEPTION 'Sin autorización vigente para este ejercicio.' USING ERRCODE='42501'; END IF;
  IF p_action IS NULL OR p_action NOT IN ('start','read','bank','propose')
     OR jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR octet_length(p_data::text)>16384
     OR (p_action='start' AND p_data-'request'<>'{}') OR (p_action='read' AND p_data<>'{}')
  THEN RAISE EXCEPTION 'Solicitud de reconstrucción inválida.'; END IF;
  IF p_action<>'read' THEN
    req:=(p_data->>'request')::uuid;
    IF req IS NULL THEN RAISE EXCEPTION 'Se requiere identificador de solicitud.'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('rebuild:'||p_company||':'||p_year,0));
  END IF;
  SELECT * INTO batch FROM public.rebuild_runs WHERE company_id=p_company AND fiscal_year=p_year FOR SHARE;
  IF batch.id IS NULL AND p_action<>'start' THEN RAISE EXCEPTION 'No se ha preparado un corte.'; END IF;
  src:=public.rebuild_source(p_company,p_year);
  digest:=encode(sha256(convert_to(src::text,'UTF8')),'hex');
  IF batch.id IS NOT NULL AND req IS NOT NULL THEN
    SELECT * INTO prior FROM public.rebuild_events WHERE run_id=batch.id AND request_id=req;
    repeat_request:=FOUND;
    IF repeat_request AND (prior.actor<>actor_id OR prior.payload<>p_data OR prior.operation<>p_action)
      THEN RAISE EXCEPTION 'El identificador ya corresponde a otra solicitud.'; END IF;
  END IF;
  IF p_action='start' AND NOT repeat_request THEN
    IF batch.id IS NOT NULL THEN RAISE EXCEPTION 'Ya hay una reconstrucción para este ejercicio.'; END IF;
    INSERT INTO public.rebuild_runs(company_id,fiscal_year,captured_by,source_digest,source_catalog)
      VALUES(p_company,p_year,actor_id,digest,src-ARRAY['journals','lines']) RETURNING * INTO batch;
    PERFORM public.rebuild_capture(batch.id,src);
  END IF;
  SELECT id INTO a FROM public.rebuild_books WHERE run_id=batch.id AND kind='snapshot';
  SELECT id INTO b FROM public.rebuild_books WHERE run_id=batch.id AND kind='draft';
  changed:=digest<>batch.source_digest;
  IF p_action IN ('bank','propose') AND NOT repeat_request THEN
    IF changed OR (p_data->>'run')::uuid IS DISTINCT FROM batch.id
      OR p_data->'revision' IS DISTINCT FROM to_jsonb(batch.revision)
    THEN RAISE EXCEPTION 'Cambió el corte o la revisión. Actualiza el comparativo.' USING ERRCODE='40001'; END IF;
    IF coalesce(p_data->>'evidence','') !~ '^sha256:[0-9a-f]{64}$'
      THEN RAISE EXCEPTION 'Se requiere una referencia de evidencia.'; END IF;
    IF p_action='bank' THEN
      PERFORM public.rebuild_bank(p_company,p_year,b,p_data);
    ELSE
      PERFORM public.rebuild_propose(a,b,p_data);
    END IF;
    UPDATE public.rebuild_runs SET revision=revision+1 WHERE id=batch.id RETURNING * INTO batch;
  END IF;
  IF req IS NOT NULL AND NOT repeat_request THEN
    INSERT INTO public.rebuild_events(run_id,revision,actor,operation,request_id,payload)
      VALUES(batch.id,batch.revision,actor_id,p_action,req,p_data);
  END IF;
  RETURN jsonb_build_object('company',p_company,'year',p_year,'run',batch.id,'revision',batch.revision,
    'permission',access_mode,'capturedAt',batch.captured_at,'sourceDigest',batch.source_digest,
    'sourceChanged',changed,'simulation',true,'request',req,
    'receiptRevision',CASE WHEN repeat_request THEN prior.revision WHEN req IS NOT NULL THEN batch.revision END,
    'books',public.rebuild_summary(batch.id));
END $$;

REVOKE ALL ON FUNCTION public.rebuild_source(text,integer), public.rebuild_capture(uuid,jsonb),
  public.rebuild_bank(text,integer,uuid,jsonb),public.rebuild_propose(uuid,uuid,jsonb),public.rebuild_summary(uuid),
  public.rebuild_exercise(text,integer,text,jsonb) FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION public.rebuild_exercise(text,integer,text,jsonb) TO authenticated;
