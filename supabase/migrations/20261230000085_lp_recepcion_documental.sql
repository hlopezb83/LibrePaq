-- Recepción documental (contrato de puente v1). El modo se fija al recibir el original.
ALTER TABLE public.erp27_bank_evidence
  ALTER COLUMN account_id DROP NOT NULL,
  ADD COLUMN document_only boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT erp27_bank_evidence_account CHECK (document_only OR account_id IS NOT NULL);
CREATE INDEX erp27_bank_document_range ON public.erp27_bank_evidence
  (company_id,(payload->>'bankId'),starts,ends) WHERE version=1;

-- Un acuse de incorporación identifica también los estados sin movimientos.
CREATE TABLE public.erp27_bank_imports (
  company_id text NOT NULL,
  statement_id uuid NOT NULL,
  version int NOT NULL,
  account_id text NOT NULL REFERENCES public.accounts(id),
  imported_by uuid NOT NULL,
  imported_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(company_id,statement_id,version),
  FOREIGN KEY(company_id,statement_id,version)
    REFERENCES public.erp27_bank_evidence(company_id,statement_id,version) ON DELETE CASCADE
);
ALTER TABLE public.erp27_bank_imports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.erp27_bank_imports FROM PUBLIC,anon,authenticated,authenticator,service_role;

-- Versión nueva. El preflight heredado conserva los controles de la proyección inmediata.
CREATE FUNCTION public.erp27_document_identity(
  p_link public.lc_links,p_bank uuid,p_currency text,p_name text,p_last4 text
) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $identity$
DECLARE item jsonb;
BEGIN
  SELECT a.value INTO item FROM public.erp27_bank_catalogs c
    CROSS JOIN LATERAL jsonb_array_elements(c.accounts) a
    WHERE c.company_id=p_link.company_id AND c.org_id=p_link.org_id
      AND a.value->>'bankId'=p_bank::text AND a.value->>'currency'=p_currency
      AND (p_name IS NULL OR a.value->>'bank'=p_name)
      AND (p_last4 IS NULL OR a.value->>'last4'=p_last4)
      AND NOT EXISTS(SELECT FROM jsonb_array_elements(c.accounts) b
        WHERE b->>'bankId'<>p_bank::text AND b->>'bank'=a.value->>'bank'
          AND b->>'last4'=a.value->>'last4' AND b->>'currency'=p_currency)
    FOR SHARE OF c;
  IF item IS NULL THEN RAISE EXCEPTION 'LC_BANK_CATALOG'; END IF;
  RETURN item;
END $identity$;

CREATE FUNCTION public.erp27_document_preflight(
  p_hash text,p_org uuid,p_bank uuid,p_bank_name text,p_last4 text,p_currency text,p_from date,p_to date
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $preflight$
DECLARE link public.lc_links;
BEGIN
  link:=public.lc_lock_delivery(p_hash,p_org);
  IF link.revoked_at IS NOT NULL OR NOT EXISTS(SELECT FROM public.erp27_pilot WHERE company_id=link.company_id)
    THEN RAISE EXCEPTION 'LC_NOT_CONNECTED'; END IF;
  IF link.receive_suspended OR link.source_suspended THEN RAISE EXCEPTION 'LC_SUSPENDED'; END IF;
  IF p_from IS NULL OR p_to IS NULL OR NOT isfinite(p_from) OR NOT isfinite(p_to)
    OR p_from<link.cutoff OR p_to NOT BETWEEN p_from AND p_from+92 THEN RAISE EXCEPTION 'LC_BANK_CUTOFF'; END IF;
  IF p_bank_name IS NULL OR p_last4 IS NULL THEN RAISE EXCEPTION 'LC_BANK_CATALOG'; END IF;
  PERFORM public.erp27_document_identity(link,p_bank,p_currency,p_bank_name,p_last4);
  IF EXISTS(SELECT FROM public.erp27_bank_evidence e WHERE e.company_id=link.company_id
    AND e.payload->>'bankId'=p_bank::text AND e.version=1 AND e.starts<=p_to AND e.ends>=p_from
    AND (SELECT w.payload->>'status' FROM public.erp27_bank_evidence w WHERE w.company_id=e.company_id
      AND w.statement_id=e.statement_id ORDER BY w.version DESC LIMIT 1)<>'withdrawn')
    THEN RAISE EXCEPTION 'LC_BANK_OVERLAP'; END IF;
  RETURN jsonb_build_object('ready',true,'documentOnly',true,'company',link.company_id,'org',p_org,
    'bankId',p_bank,'from',p_from,'to',p_to,'currency',p_currency);
END $preflight$;
REVOKE ALL ON FUNCTION public.erp27_document_preflight(text,uuid,uuid,text,text,text,date,date)
  FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION public.erp27_document_preflight(text,uuid,uuid,text,text,text,date,date) TO service_role;

-- Mantener las protecciones de las otras tablas del padrón y la validación al incorporar.
DO $guards$
DECLARE ddl text; marker text;
BEGIN
  ddl:=pg_get_functiondef('public.bank_registry_link_guard()'::regprocedure);
  marker:='    IF NEW.payload->>''status''<>''withdrawn'' THEN';
  IF cardinality(string_to_array(ddl,marker))<>2 THEN RAISE EXCEPTION 'Revisar el disparador del padrón'; END IF;
  EXECUTE replace(ddl,marker,
    '    IF NEW.account_id IS NOT NULL AND NEW.payload->>''status''<>''withdrawn'' THEN');

  ddl:=pg_get_functiondef('public.erp27_bank_mapping_guard()'::regprocedure);
  marker:='e.company_id=co AND e.version=1';
  IF cardinality(string_to_array(ddl,marker))<>2 THEN RAISE EXCEPTION 'Revisar la guarda de equivalencias'; END IF;
  EXECUTE replace(ddl,marker,
    'e.company_id=co AND e.account_id IS NOT NULL AND (e.version=1 OR e.document_only)');

  ddl:=pg_get_functiondef('public.erp27_protect_source()'::regprocedure);
  marker:='AND e.version=1 AND (NEW.fecha';
  IF cardinality(string_to_array(ddl,marker))<>2 THEN RAISE EXCEPTION 'Revisar la protección del origen'; END IF;
  EXECUTE replace(ddl,marker,'AND (e.version=1 OR e.document_only) AND (NEW.fecha');
END $guards$;

CREATE FUNCTION public.erp27_keep_document_assignment() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $keep$
BEGIN
  IF OLD.document_only AND (
    (OLD.account_id IS NOT NULL AND OLD.account_id IS DISTINCT FROM NEW.account_id)
    OR (NEW.account_id IS NOT NULL AND OLD.payload->>'status'<>'verified')
  ) THEN RAISE EXCEPTION 'LC_BANK_CONFLICT'; END IF;
  RETURN NEW;
END $keep$;
CREATE TRIGGER erp27_keep_document_assignment BEFORE UPDATE OF account_id ON public.erp27_bank_evidence
  FOR EACH ROW EXECUTE FUNCTION public.erp27_keep_document_assignment();

-- Unificar la validación de versiones y reintentos y conservar el modo de los originales recibidos.
DO $receive$
DECLARE
  ddl text:=pg_get_functiondef('public.erp27_receive_bank(text,jsonb,boolean)'::regprocedure);
  r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ($a$public.erp27_receive_bank(p_hash text, p_statement jsonb, p_probe boolean)$a$,
     $b$public.erp27_receive_bank_internal(p_hash text, p_statement jsonb, p_probe boolean, p_document boolean)$b$),
    ($a$acct text; path text; result jsonb; projected jsonb;$a$,
     $b$acct text; path text; result jsonb; projected jsonb; documentary boolean; identity jsonb;$b$),
    ($a$  IF prior.version IS NULL OR v>prior.version THEN
    PERFORM public.rebuild_next_document_only(link.company_id,s,t,sid);
  END IF;$a$,
     $b$  documentary:=coalesce(prior.document_only,p_document);
  IF documentary THEN
    identity:=public.erp27_document_identity(link,bank,p_statement->>'currency',
      prior.receipt->>'bank',prior.receipt->>'last4');
  ELSIF prior.version IS NULL OR v>prior.version THEN
    PERFORM public.rebuild_next_document_only(link.company_id,s,t,sid);
  END IF;$b$),
    ($a$INSERT INTO public.erp27_bank_evidence(company_id,account_id,statement_id,version,starts,ends,object_name,payload,receipt)
        VALUES(link.company_id,prior.account_id,sid,v,s,t,prior.object_name,p_statement,result);$a$,
     $b$INSERT INTO public.erp27_bank_evidence(company_id,account_id,statement_id,version,starts,ends,object_name,payload,receipt,document_only)
        VALUES(link.company_id,prior.account_id,sid,v,s,t,prior.object_name,p_statement,result,documentary);$b$),
    ($a$  SELECT a.id INTO acct FROM public.lc_mappings m$a$,
     $b$  IF NOT documentary THEN
  SELECT a.id INTO acct FROM public.lc_mappings m$b$),
    ($a$  IF NOT FOUND THEN RAISE EXCEPTION 'LC_BANK_ACCOUNT'; END IF;$a$,
     $b$  IF NOT FOUND THEN RAISE EXCEPTION 'LC_BANK_ACCOUNT'; END IF;
  END IF;$b$),
    ($a$AND e.statement_id=sid AND e.version=v AND e.account_id=acct AND e.payload=p_statement;$a$,
     $b$AND e.statement_id=sid AND e.version=v AND (documentary OR e.account_id=acct) AND e.payload=p_statement;$b$),
    ($a$  PERFORM public.bank_registry_bridge(link.company_id,acct,bank::text,s,t);$a$,
     $b$  IF NOT documentary THEN PERFORM public.bank_registry_bridge(link.company_id,acct,bank::text,s,t); END IF;$b$),
    ($a$(prior.account_id<>acct OR prior.starts<>s$a$,
     $b$((NOT documentary AND prior.account_id<>acct) OR prior.starts<>s$b$),
    ($a$AND e.version=1 AND e.account_id=acct AND e.starts<=t AND e.ends>=s$a$,
     $b$AND e.version=1 AND (e.payload->>'bankId'=bank::text OR e.account_id=acct) AND e.starts<=t AND e.ends>=s$b$),
    ($a$  IF status='verified' OR prior.payload->>'status'='verified' THEN$a$,
     $b$  IF NOT documentary AND (status='verified' OR prior.payload->>'status'='verified') THEN$b$),
    ($a$  INSERT INTO public.erp27_bank_evidence(company_id,account_id,statement_id,version,starts,ends,object_name,payload,receipt)
    VALUES(link.company_id,acct,sid,v,s,t,path,p_statement,result);$a$,
     $b$  IF documentary THEN result:=result || (identity - ARRAY['bankId','currency']); END IF;
  INSERT INTO public.erp27_bank_evidence(company_id,account_id,statement_id,version,starts,ends,object_name,payload,receipt,document_only)
    VALUES(link.company_id,acct,sid,v,s,t,path,p_statement,result,documentary);$b$)
  ) AS patches(old,new) LOOP
    IF cardinality(string_to_array(ddl,r.old))<>2 THEN
      RAISE EXCEPTION 'Revisar la definición de recepción antes de aplicar la migración: %',r.old;
    END IF;
    ddl:=replace(ddl,r.old,r.new);
  END LOOP;
  EXECUTE ddl;
END $receive$;
REVOKE ALL ON FUNCTION public.erp27_receive_bank_internal(text,jsonb,boolean,boolean),
  public.erp27_document_identity(public.lc_links,uuid,text,text,text)
  FROM PUBLIC,anon,authenticated,authenticator,service_role;

CREATE OR REPLACE FUNCTION public.erp27_receive_bank(p_hash text,p_statement jsonb,p_probe boolean)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT public.erp27_receive_bank_internal(p_hash,p_statement,p_probe,false)
$$;
CREATE FUNCTION public.erp27_receive_document(p_hash text,p_statement jsonb,p_probe boolean)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT public.erp27_receive_bank_internal(p_hash,p_statement,p_probe,true)
$$;
REVOKE ALL ON FUNCTION public.erp27_receive_document(text,jsonb,boolean)
  FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION public.erp27_receive_document(text,jsonb,boolean) TO service_role;

-- Mantener el identificador de un renglón que sigue igual y proteger los cruces ya aprobados.
CREATE FUNCTION public.erp27_project_document(
  p_company text,p_id uuid,p_account text,p_lines jsonb
) RETURNS void LANGUAGE plpgsql SET search_path='' AS $projection$
BEGIN
  PERFORM FROM public.erp27_bank_origin o JOIN public.bank_statement_lines b ON b.id=o.line_id
    WHERE o.company_id=p_company AND o.statement_id=p_id ORDER BY b.id FOR UPDATE OF b;
  IF EXISTS(SELECT FROM public.erp27_bank_origin o JOIN public.bank_statement_lines b ON b.id=o.line_id
    LEFT JOIN jsonb_array_elements(p_lines) x ON (x->>'id')::uuid=o.source_id
    WHERE o.company_id=p_company AND o.statement_id=p_id AND o.detail IS DISTINCT FROM x.value
      AND (b.matched_movement_id IS NOT NULL OR EXISTS(SELECT FROM public.bank_statement_matches m
        WHERE m.company_id=p_company AND m.bank_line_id=b.id)))
    THEN RAISE EXCEPTION 'LC_BANK_MATCHED'; END IF;

  WITH outdated AS (
    SELECT o.line_id FROM public.erp27_bank_origin o
    LEFT JOIN jsonb_array_elements(p_lines) x ON (x->>'id')::uuid=o.source_id
      WHERE o.company_id=p_company AND o.statement_id=p_id AND o.detail IS DISTINCT FROM x.value
  ), removed AS (
    DELETE FROM public.erp27_bank_origin o USING outdated WHERE o.line_id=outdated.line_id RETURNING o.line_id
  )
  DELETE FROM public.bank_statement_lines b USING removed WHERE b.id=removed.line_id AND b.company_id=p_company;

  WITH added AS (
    INSERT INTO public.erp27_bank_origin(company_id,statement_id,source_id,detail)
      SELECT p_company,p_id,(x->>'id')::uuid,x FROM jsonb_array_elements(p_lines) x
      ON CONFLICT (company_id,statement_id,source_id) DO NOTHING RETURNING line_id,detail
  )
  INSERT INTO public.bank_statement_lines(id,company_id,account_id,fecha,ejercicio,periodo,referencia,descripcion,cargo_banco,abono_banco)
    SELECT line_id,p_company,p_account,(d+time '12:00') AT TIME ZONE 'UTC',extract(year FROM d),extract(month FROM d),
      detail->>'reference',detail->>'description',greatest(-amount,0),greatest(amount,0)
    FROM (SELECT line_id,detail,(detail->>'date')::date d,(detail->>'amount')::numeric amount FROM added) z;
END $projection$;

CREATE FUNCTION public.erp27_import_statement(
  p_company text,p_id uuid,p_version int,p_support text,p_account text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $incorporate$
DECLARE
  link public.lc_links;
  doc public.erp27_bank_evidence;
  acct public.accounts;
  who uuid:=auth.uid();
  referenced_bank uuid;
BEGIN
  IF public.erp27_access(p_company)->>'review' IS DISTINCT FROM 'true' OR who IS NULL
    OR public.has_company_role(p_company,'CONTADOR') IS NOT TRUE
    THEN RAISE EXCEPTION 'LC_BANK_STAFF'; END IF;

  SELECT l.* INTO link FROM public.lc_links l JOIN public.companies c ON c.id=l.company_id
    WHERE l.company_id=p_company AND l.active AND l.revoked_at IS NULL
      AND c.librecarga_enabled AND upper(trim(c.rfc))=l.rfc FOR UPDATE OF l;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_NOT_CONNECTED'; END IF;
  IF link.receive_suspended OR link.source_suspended THEN RAISE EXCEPTION 'LC_SUSPENDED'; END IF;
  PERFORM FROM public.erp27_pilot WHERE company_id=p_company FOR SHARE;
  IF NOT FOUND OR public.erp27_access(p_company)->>'review' IS DISTINCT FROM 'true'
    OR public.has_company_role(p_company,'CONTADOR') IS NOT TRUE THEN RAISE EXCEPTION 'LC_BANK_STAFF'; END IF;

  SELECT * INTO doc FROM public.erp27_bank_evidence e WHERE e.company_id=p_company
    AND e.statement_id=p_id ORDER BY e.version DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND OR NOT doc.document_only OR doc.version IS DISTINCT FROM p_version
    OR doc.payload->>'status' IS DISTINCT FROM 'verified'
    OR doc.payload->>'support' IS DISTINCT FROM p_support
    OR doc.payload->>'org' IS DISTINCT FROM link.org_id::text OR doc.starts<link.cutoff
    THEN RAISE EXCEPTION 'LC_BANK_CONFLICT'; END IF;
  referenced_bank:=(doc.payload->>'bankId')::uuid;
  PERFORM public.erp27_document_identity(link,referenced_bank,doc.payload->>'currency',doc.receipt->>'bank',doc.receipt->>'last4');

  SELECT a.* INTO acct FROM public.lc_mappings m JOIN public.accounts a ON a.id=m.account_id AND a.company_id=m.company_id
    WHERE m.company_id=p_company AND m.key='bank:'||referenced_bank::text AND a.id=p_account
      AND a.is_affectable AND a.type='ACTIVO' AND a.nature='DEUDORA' AND a.code ~ '^102([.-]|$)'
      AND a.currency=doc.payload->>'currency' AND NOT public.bank_registry_generic(a.code)
      AND NOT EXISTS(SELECT FROM public.lc_mappings other WHERE other.company_id=p_company
        AND other.account_id=a.id AND other.key<>m.key)
    FOR UPDATE OF a FOR SHARE OF m;
  IF NOT FOUND THEN RAISE EXCEPTION 'LC_BANK_ACCOUNT'; END IF;
  PERFORM public.bank_registry_bridge(p_company,acct.id,referenced_bank::text,doc.starts,doc.ends);

  IF NOT EXISTS(SELECT FROM public.erp27_bank_imports WHERE company_id=p_company AND statement_id=p_id
    AND version=p_version AND account_id=acct.id) THEN
    IF EXISTS(SELECT FROM generate_series(date_trunc('month',doc.starts::timestamp),doc.ends::timestamp,interval '1 month') d
      WHERE public.is_period_locked(p_company,extract(year FROM d)::int,extract(month FROM d)::int)
        OR public.is_period_locked(p_company,extract(year FROM d)::int,13))
      THEN RAISE EXCEPTION 'LC_BANK_LOCKED'; END IF;

    IF EXISTS(SELECT FROM public.bank_statement_lines b WHERE b.company_id=p_company AND b.account_id=acct.id
      AND (b.fecha AT TIME ZONE 'UTC')::date BETWEEN doc.starts AND doc.ends
      AND NOT EXISTS(SELECT FROM public.erp27_bank_origin o WHERE o.company_id=p_company
        AND o.line_id=b.id AND o.statement_id=p_id))
      THEN RAISE EXCEPTION 'LC_BANK_OVERLAP'; END IF;

    IF NOT public.rebuild_next_document_only(p_company,doc.starts,doc.ends,p_id) THEN
      PERFORM public.erp27_project_document(p_company,p_id,acct.id,doc.payload->'lines');
    END IF;
    UPDATE public.erp27_bank_evidence SET account_id=acct.id WHERE company_id=p_company
      AND statement_id=p_id AND version=p_version;
    INSERT INTO public.erp27_bank_imports(company_id,statement_id,version,account_id,imported_by)
      VALUES(p_company,p_id,p_version,acct.id,who);
  END IF;

  RETURN jsonb_build_object('company',p_company,'id',p_id,'version',p_version,'support',p_support,
    'accountId',acct.id,'count',jsonb_array_length(doc.payload->'lines'));
END $incorporate$;

CREATE FUNCTION public.erp27_inbox_statements(
  p_company text,p_year int,p_month int,p_id uuid DEFAULT NULL,p_version int DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $inbox$
DECLARE start_day date; can_review boolean;
BEGIN
  IF public.erp27_access(p_company)->>'bank' IS DISTINCT FROM 'true'
    OR num_nonnulls(p_id,p_version)=1 OR p_year IS NULL OR p_year NOT BETWEEN 1900 AND 9998
    OR p_month IS NULL OR p_month NOT BETWEEN 1 AND 12 THEN RAISE EXCEPTION 'BANK_ACCESS'; END IF;
  start_day:=make_date(p_year,p_month,1);
  can_review:=public.erp27_access(p_company)->>'review'='true'
    AND public.has_company_role(p_company,'CONTADOR') IS TRUE;
  RETURN (SELECT coalesce(jsonb_agg(
    e.receipt || jsonb_build_object('company',p_company,'bankId',e.payload->>'bankId',
      'bank',coalesce(e.receipt->>'bank',source.account->>'bank'),
      'last4',coalesce(e.receipt->>'last4',source.account->>'last4'),
      'from',e.starts,'to',e.ends,'currency',e.payload->>'currency',
      'opening',e.payload->'opening','closing',e.payload->'closing','count',coalesce(jsonb_array_length(e.payload->'lines'),0),
      'objectName',e.object_name,'accountId',coalesce(e.account_id,destination.id),
      'accountCode',coalesce(assigned.code,destination.code),'hasMapping',m.key IS NOT NULL,
      'integrated',e.payload->>'status'='verified' AND e.account_id IS NOT NULL,
      'canImport',can_review AND destination.id IS NOT NULL AND e.document_only AND e.account_id IS NULL
        AND e.payload->>'status'='verified' AND NOT EXISTS(SELECT FROM public.erp27_bank_evidence newer
          WHERE newer.company_id=e.company_id AND newer.statement_id=e.statement_id AND newer.version>e.version)
        AND EXISTS(SELECT FROM public.lc_links l WHERE l.company_id=e.company_id AND l.active AND l.revoked_at IS NULL
          AND NOT l.receive_suspended AND NOT l.source_suspended AND l.org_id::text=e.payload->>'org'),
      'posted',CASE WHEN e.version=(SELECT max(v.version) FROM public.erp27_bank_evidence v
          WHERE v.company_id=e.company_id AND v.statement_id=e.statement_id) AND e.account_id IS NOT NULL
        THEN (SELECT count(*) FROM public.erp27_bank_origin o JOIN public.bank_statement_lines b ON b.id=o.line_id
          WHERE o.company_id=e.company_id AND o.statement_id=e.statement_id
            AND (EXISTS(SELECT FROM public.poliza_movements pm JOIN public.polizas p ON p.id=pm.poliza_id
              WHERE p.company_id=e.company_id AND p.review_status='APROBADA' AND pm.account_id=b.account_id
                AND pm.id=b.matched_movement_id
                AND CASE e.payload->>'currency' WHEN 'USD' THEN
                  public.erp27_usd_amount(pm.cargo_me,pm.abono_me,pm.tipo_cambio,pm.cargo,pm.abono)
                  ELSE pm.cargo-pm.abono END=b.abono_banco-b.cargo_banco)
              OR abs(b.abono_banco-b.cargo_banco)=(SELECT sum(bm.matched_amount)
                FROM public.bank_statement_matches bm JOIN public.poliza_movements pm ON pm.id=bm.movement_id
                JOIN public.polizas p ON p.id=pm.poliza_id AND p.id=bm.poliza_id
                WHERE bm.company_id=e.company_id AND bm.bank_line_id=b.id AND pm.account_id=b.account_id
                  AND p.company_id=e.company_id AND p.review_status='APROBADA')))
        ELSE 0 END)
    || CASE WHEN p_id IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('lines',coalesce(e.payload->'lines','[]'::jsonb)) END
    ORDER BY e.starts DESC,e.statement_id,e.version DESC),'[]'::jsonb)
    FROM public.erp27_bank_evidence e
    LEFT JOIN public.lc_mappings m ON m.company_id=e.company_id AND m.key='bank:'||(e.payload->>'bankId')
    LEFT JOIN public.accounts assigned ON assigned.id=e.account_id AND assigned.company_id=e.company_id
    LEFT JOIN public.accounts destination ON destination.id=m.account_id AND destination.company_id=e.company_id
      AND destination.is_affectable AND destination.type='ACTIVO' AND destination.nature='DEUDORA'
      AND destination.code ~ '^102([.-]|$)' AND NOT public.bank_registry_generic(destination.code)
      AND destination.currency=e.payload->>'currency'
    LEFT JOIN LATERAL (SELECT item.value AS account FROM public.erp27_bank_catalogs cat
      CROSS JOIN LATERAL jsonb_array_elements(cat.accounts) item
      WHERE cat.company_id=e.company_id AND cat.org_id::text=e.payload->>'org'
        AND item.value->>'bankId'=e.payload->>'bankId' LIMIT 1) source ON true
    WHERE e.company_id=p_company AND e.starts<start_day+interval '1 month' AND e.ends>=start_day
      AND (p_id IS NULL OR (e.statement_id=p_id AND e.version=p_version)));
END $inbox$;

-- Bloquear nuevas confirmaciones mientras exista una versión documental posterior.
CREATE FUNCTION public.erp27_check_current_bank_line() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $version$
DECLARE line text; sid uuid; active_version int; latest public.erp27_bank_evidence;
BEGIN
  IF TG_TABLE_NAME='bank_statement_lines' THEN
    IF NEW.matched_movement_id IS NULL THEN RETURN NEW; END IF;
    line:=NEW.id;
  ELSE
    line:=NEW.bank_line_id;
  END IF;
  SELECT statement_id INTO sid FROM public.erp27_bank_origin WHERE company_id=NEW.company_id AND line_id=line;
  IF sid IS NULL THEN RETURN NEW; END IF;
  -- La recepción tiene el mismo cerrojo. NOWAIT evita invertir la espera con la incorporación.
  PERFORM FROM public.lc_links WHERE company_id=NEW.company_id FOR SHARE NOWAIT;
  SELECT * INTO latest FROM public.erp27_bank_evidence WHERE company_id=NEW.company_id
    AND statement_id=sid ORDER BY version DESC LIMIT 1;
  IF latest.document_only THEN
    SELECT max(version) INTO active_version FROM public.erp27_bank_imports WHERE company_id=NEW.company_id AND statement_id=sid;
    IF latest.version IS DISTINCT FROM active_version THEN RAISE EXCEPTION 'BANK_REVIEW_CHANGED'; END IF;
  END IF;
  RETURN NEW;
END $version$;
CREATE TRIGGER erp27_bank_line_current BEFORE INSERT OR UPDATE OF matched_movement_id ON public.bank_statement_lines
  FOR EACH ROW EXECUTE FUNCTION public.erp27_check_current_bank_line();
CREATE TRIGGER erp27_bank_group_current BEFORE INSERT OR UPDATE OF bank_line_id,movement_id,matched_amount ON public.bank_statement_matches
  FOR EACH ROW EXECUTE FUNCTION public.erp27_check_current_bank_line();

REVOKE ALL ON FUNCTION public.erp27_project_document(text,uuid,text,jsonb),public.erp27_check_current_bank_line(),
  public.erp27_keep_document_assignment(),public.erp27_import_statement(text,uuid,int,text,text),
  public.erp27_inbox_statements(text,int,int,uuid,int) FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION public.erp27_import_statement(text,uuid,int,text,text),
  public.erp27_inbox_statements(text,int,int,uuid,int) TO authenticated;
NOTIFY pgrst,'reload schema';
