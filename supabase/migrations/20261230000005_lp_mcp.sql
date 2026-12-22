-- MCP sólo consulta o prepara. La aprobación se reserva a la sesión interactiva del despacho.
CREATE TABLE public.erp27_mcp_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id text NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  actor uuid NOT NULL,
  permission text NOT NULL CHECK (permission IN ('read','prepare')),
  binding text NOT NULL,
  digest text NOT NULL UNIQUE CHECK(digest ~ '^[a-f0-9]{64}$'),
  issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL DEFAULT clock_timestamp()+interval '24 hours',
  revoked_at timestamptz
);
CREATE INDEX erp27_mcp_owner ON public.erp27_mcp_keys(company_id,actor);
CREATE TABLE public.erp27_mcp_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key_id uuid NOT NULL REFERENCES public.erp27_mcp_keys(id) ON DELETE CASCADE,
  client_id uuid NOT NULL,
  version uuid NOT NULL DEFAULT gen_random_uuid(),
  args jsonb NOT NULL,
  snapshot jsonb NOT NULL,
  prepared_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  receipt jsonb,
  UNIQUE(key_id,client_id)
);
ALTER TABLE public.erp27_mcp_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.erp27_mcp_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.erp27_mcp_keys,public.erp27_mcp_requests FROM PUBLIC,anon,authenticated,service_role;

-- La Edge nunca adopta el JWT del titular. Se vuelve a calcular la acreditación con su identificador.
CREATE FUNCTION public.erp27_mcp_binding(c text,u uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $fn$
  SELECT encode(sha256(convert_to(jsonb_build_array(c,u,co.rfc,co.organization_id,p.xmin::text,
    l.org_id,l.linked_at,l.token_hash,f.xmin::text,t.member_id,m.role,m.xmin::text,
    acc.xmin::text,g.id,g.xmin::text,legacy.xmin::text)::text,'UTF8')),'hex')
  FROM public.companies co
  JOIN public.erp27_pilot p ON p.company_id=co.id
  JOIN public.lc_links l ON l.company_id=co.id AND l.active AND l.revoked_at IS NULL AND l.rfc=upper(trim(co.rfc))
    AND l.source_suspended IS FALSE AND l.receive_suspended IS FALSE
  JOIN public.user_profiles usr ON usr.id=u::text AND usr.status='ACTIVO'
    AND NOT coalesce(usr.is_superadmin,false) AND coalesce(usr.platform_role,'NONE')='NONE'
  LEFT JOIN public.fiscal_firms f ON f.workspace_id=co.organization_id
  LEFT JOIN public.fiscal_firm_team(c) t ON t.user_id=u::text
  LEFT JOIN public.workspace_members m ON m.id=t.member_id
  LEFT JOIN public.company_member_access acc ON acc.member_id=m.id AND acc.company_id=c
  LEFT JOIN public.fiscal_company_grants g ON g.member_id=m.id AND g.company_id=c AND g.revoked_at IS NULL
  LEFT JOIN public.fiscal_staff_accreditations legacy ON legacy.workspace_id=co.organization_id
    AND legacy.user_id=u::text AND legacy.revoked_at IS NULL
  WHERE co.id=c AND co.librecarga_enabled AND (public.fiscal_firm_owner(c)=u::text OR
    (t.can_approve AND (t.legacy OR (public.fiscal_firm_owner(c) IS NOT NULL AND t.authorized))))
$fn$;
REVOKE ALL ON FUNCTION public.erp27_mcp_binding(text,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Sólo líneas verificadas del mismo expediente. Importes nominales por cuenta y periodo.
CREATE FUNCTION public.erp27_mcp_report(c text,args jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE y int:=(args->>'year')::int; s int:=(args->>'fromMonth')::int; t int:=(args->>'toMonth')::int;
  skip int:=coalesce((args->>'offset')::int,0);
BEGIN
  IF y IS NULL OR s IS NULL OR t IS NULL OR y NOT BETWEEN 2000 AND 2200
    OR s NOT BETWEEN 1 AND 12 OR t NOT BETWEEN s AND 12 OR skip NOT BETWEEN 0 AND 1000000
    OR args-ARRAY['year','fromMonth','toMonth','offset']<>'{}'
    THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
  RETURN (WITH rows AS (
    SELECT b.id AS "lineId",a.code AS "bankCode",a.currency,b.periodo AS month,b.ejercicio AS year,
      o.detail->>'date' AS date,left(b.referencia,250) AS reference,b.abono_banco AS credit,b.cargo_banco AS debit,
      b.matched_movement_id IS NOT NULL OR EXISTS(SELECT FROM public.bank_statement_matches bm
        WHERE bm.company_id=c AND bm.bank_line_id=b.id) AS matched,
      o.statement_id AS "statementId",o.detail->'page' AS page
    FROM public.bank_statement_lines b JOIN public.accounts a ON a.company_id=c AND a.id=b.account_id
      JOIN public.erp27_bank_origin o ON o.company_id=c AND o.line_id=b.id
    WHERE b.company_id=c AND b.ejercicio=y AND b.periodo BETWEEN s AND t
  ), months AS (SELECT year,month,"bankCode",currency,sum(credit) AS credits,sum(debit) AS debits,
    count(*) AS lines,count(*) FILTER(WHERE NOT matched) AS pending FROM rows GROUP BY 1,2,3,4)
  SELECT jsonb_build_object('periods',coalesce((SELECT jsonb_agg(to_jsonb(m) ORDER BY month,"bankCode") FROM months m),'[]'),
    'lines',coalesce((SELECT jsonb_agg(to_jsonb(r)) FROM
      (SELECT * FROM rows ORDER BY month,"bankCode",date,"lineId" OFFSET skip LIMIT 100) r),'[]'),
    'total',(SELECT count(*) FROM rows)));
END $fn$;
REVOKE ALL ON FUNCTION public.erp27_mcp_report(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- Misma función en la preparación y en la confirmación. Retiene bloqueos hasta terminar el RPC.
CREATE FUNCTION public.erp27_mcp_plan(c text,args jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE
  line public.bank_statement_lines; bank public.accounts; counter public.accounts; origin public.erp27_bank_origin;
  proof public.erp27_bank_evidence; candidates jsonb; old_journals jsonb; docs jsonb; prior jsonb; balances jsonb;
  kind text; warning text; moves jsonb:='[]'; masked text; sign_amount numeric; bank_date date; target_bank text;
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
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',d.id,'uuid',d.uuid,'folio',d.folio,
    'journal',d.poliza_id,'version',d.xmin::text) ORDER BY d.id),'[]') INTO docs
    FROM public.cfdi_documents d WHERE d.company_id=c AND d.moneda=bank.currency AND d.total=abs(sign_amount)
      AND ((trim(line.referencia)<>'' AND upper(trim(line.referencia)) IN
        (upper(d.uuid),upper(d.folio),upper(coalesce(d.serie,'')||d.folio))) OR d.fecha::date=bank_date);

  IF jsonb_array_length(candidates)=1 AND jsonb_array_length(old_journals)=1
    AND candidates->0->>'exact'='true'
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
    'journals',old_journals,'proposals',prior,'documents',docs);
END $fn$;
REVOKE ALL ON FUNCTION public.erp27_mcp_plan(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- RPC exclusiva del transporte. No admite aprobar, cambiar estado ni aportar identificadores de usuario o empresa.
CREATE FUNCTION public.erp27_mcp_call(p_digest text,p_tool text,p_args jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE
  k public.erp27_mcp_keys; r public.erp27_mcp_requests; plan jsonb; nonce uuid;
BEGIN
  SELECT * INTO k FROM public.erp27_mcp_keys WHERE digest=p_digest AND revoked_at IS NULL FOR UPDATE;
  IF NOT FOUND OR k.expires_at<=clock_timestamp() OR public.erp27_mcp_binding(k.company_id,k.actor) IS DISTINCT FROM k.binding
    THEN RAISE EXCEPTION 'MCP_ACCESS'; END IF;
  IF jsonb_typeof(p_args) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
  IF p_tool='access' THEN RETURN jsonb_build_object('scope',k.permission); END IF;
  IF p_tool='consultar_estados' THEN RETURN public.erp27_mcp_report(k.company_id,p_args); END IF;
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
  ELSIF p_tool='preparar_poliza' AND k.permission='prepare' THEN
    nonce:=(p_args->>'requestId')::uuid;
    IF nonce IS NULL OR p_args-ARRAY['requestId','lineId','counterCode']<>'{}'
      OR nullif(trim(p_args->>'lineId'),'') IS NULL OR length(p_args->>'lineId')>120
      OR length(p_args->>'counterCode')>80 THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
    SELECT * INTO r FROM public.erp27_mcp_requests WHERE key_id=k.id AND client_id=nonce;
    IF FOUND THEN
      IF r.args<>p_args OR r.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'MCP_VERSION'; END IF;
    ELSE
      IF (SELECT count(*) FROM public.erp27_mcp_requests q WHERE q.key_id=k.id AND q.receipt IS NULL
          AND q.expires_at>clock_timestamp())>=50 THEN RAISE EXCEPTION 'MCP_LIMIT'; END IF;
      plan:=public.erp27_mcp_plan(k.company_id,p_args);
      INSERT INTO public.erp27_mcp_requests(key_id,client_id,args,snapshot,expires_at)
        VALUES(k.id,nonce,p_args,plan,least(k.expires_at,clock_timestamp()+interval '30 minutes')) RETURNING * INTO r;
    END IF;
  ELSE RAISE EXCEPTION 'MCP_TOOL'; END IF;
  RETURN jsonb_build_object('id',r.id,'version',r.version,'expiresAt',r.expires_at,'intent',r.snapshot->>'intent',
    'journalCount',jsonb_array_length(r.snapshot->'journals'),'documentCount',jsonb_array_length(r.snapshot->'documents'),
    'proposalCount',jsonb_array_length(r.snapshot->'proposals'),'receipt',r.receipt);
END $fn$;
REVOKE ALL ON FUNCTION public.erp27_mcp_call(text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.erp27_mcp_call(text,text,jsonb) TO service_role;

-- Sólo la interfaz con sesión normal dispone de decisiones. Ni el token ni el enlace son una aprobación.
CREATE FUNCTION public.erp27_mcp_user(p_company text,p_action text,p_id uuid,p_version uuid,p_scope text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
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
        'bankCode',a.snapshot->>'bankCode','date',a.snapshot->>'date','decision',a.receipt->>'decision')
        ORDER BY a.prepared_at DESC)
      FROM public.erp27_mcp_requests a JOIN public.erp27_mcp_keys t ON t.id=a.key_id
      WHERE t.company_id=p_company AND t.actor=actor_id AND t.binding=binding_now
        AND t.revoked_at IS NULL AND a.expires_at>clock_timestamp()),'[]'));
  ELSIF p_action='issue' THEN
    IF p_scope IS NULL OR p_scope NOT IN ('read','prepare') THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('mcp:'||p_company||':'||actor_id,0));
    IF (SELECT count(*) FROM public.erp27_mcp_keys WHERE company_id=p_company AND actor=actor_id
        AND binding=binding_now AND revoked_at IS NULL AND expires_at>clock_timestamp())>=5
      THEN RAISE EXCEPTION 'MCP_LIMIT'; END IF;
    secret:='lp_mcp_'||encode(sha256(convert_to(gen_random_uuid()::text||gen_random_uuid()::text||gen_random_uuid()::text,'UTF8')),'hex');
    INSERT INTO public.erp27_mcp_keys(company_id,actor,permission,binding,digest)
      VALUES(p_company,actor_id,p_scope,binding_now,encode(sha256(convert_to(secret,'UTF8')),'hex')) RETURNING * INTO k;
    RETURN jsonb_build_object('secret',secret,'expiresAt',k.expires_at,'id',k.id);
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
  IF p_action='get' THEN
    IF r.receipt IS NULL THEN
      BEGIN
        plan:=public.erp27_mcp_plan(p_company,r.args);
      EXCEPTION WHEN raise_exception THEN
        IF SQLERRM NOT IN ('MCP_LINE','MCP_EVIDENCE','MCP_PERIOD','MCP_ACCOUNT') THEN RAISE; END IF;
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
    plan:=public.erp27_mcp_plan(p_company,r.args);
    IF r.snapshot IS DISTINCT FROM plan THEN RAISE EXCEPTION 'MCP_VERSION'; END IF;
    IF r.expires_at<=clock_timestamp() OR public.erp27_mcp_binding(p_company,actor_id) IS DISTINCT FROM k.binding
      OR public.fiscal_dossier_staff(p_company,'CONTADOR') IS NOT TRUE THEN RAISE EXCEPTION 'MCP_ACCESS'; END IF;
    IF plan->>'intent'='link' THEN
      selection:=jsonb_build_array(plan->'links'->0);
      result:=public.erp27_bank(p_company,plan->>'bankId',(plan->>'year')::int,(plan->>'month')::int,selection)
        ||jsonb_build_object('id',plan->'journals'->0->>'id');
    ELSIF plan->>'intent'='journal' AND plan->>'currency'='MXN' THEN
      result:=public.erp_post_bank_line(p_company,plan->>'lineId',plan->'movements');
    ELSE RAISE EXCEPTION 'MCP_REVIEW'; END IF;
  END IF;
  ack:=jsonb_build_object('id',r.id,'version',r.version,'decision',p_action,'at',clock_timestamp(),
    'actor',actor_id,'journal',result->>'id','intent',r.snapshot->>'intent');
  UPDATE public.erp27_mcp_requests SET receipt=ack WHERE id=r.id;
  RETURN ack;
END $fn$;
REVOKE ALL ON FUNCTION public.erp27_mcp_user(text,text,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.erp27_mcp_user(text,text,uuid,uuid,text) TO authenticated;
NOTIFY pgrst,'reload schema';
