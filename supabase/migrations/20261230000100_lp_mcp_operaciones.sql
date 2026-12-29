-- Las propuestas conservan el vínculo, actor, versión y vigencia de la bandeja MCP.
-- Estos auxiliares son internos. Solo erp27_mcp_user puede ejecutar la decisión.
CREATE FUNCTION public.erp27_mcp_account_plan(c text,args jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path='' AS $fn$
DECLARE
 parent_ public.accounts;
 code_ text:=args->>'code'; label_ text:=btrim(args->>'name'); sat_ text:=args->>'satGroupCode';
BEGIN
 IF args-ARRAY['requestId','code','parentCode','name','satGroupCode']<>'{}'
    OR EXISTS(SELECT FROM unnest(ARRAY['parentCode','code','name','satGroupCode']) k
      WHERE jsonb_typeof(args->k) IS DISTINCT FROM 'string')
    OR code_ !~ '^[0-9]{3}(-[0-9]{1,6}){1,4}$'
    -- El catálogo base usa 205-00-000 como agrupadora de 205-01-001.
    OR NOT (regexp_replace(code_,'-[0-9]+$','')=args->>'parentCode'
       OR (code_ ~ '^[0-9]{3}-[0-9]{2}-[0-9]{3}$' AND right(code_,3)<>'000'
           AND args->>'parentCode' IN (left(code_,3)||'-00-000',left(code_,6)||'-000')))
    OR sat_ !~ '^[0-9]{3}[.][0-9]{2}$' OR sat_ ~ '^10[12][.]'
    OR length(label_) NOT BETWEEN 1 AND 120 OR label_ ~ '[[:cntrl:]]'
    THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
 SELECT * INTO parent_ FROM public.accounts a
  WHERE a.company_id=c AND a.code=args->>'parentCode' AND NOT a.is_affectable AND a.currency='MXN'
    AND a.level BETWEEN 1 AND 3 AND a.code !~ '^10[12]([.-]|$)' AND NOT public.bank_registry_is_bank(a)
    AND a.sat_group_code !~ '^10[12]([.-]|$)' AND left(a.sat_group_code,3)=left(sat_,3)
  FOR SHARE;
 IF NOT FOUND OR EXISTS(SELECT FROM public.accounts a WHERE a.company_id=c AND
   (a.code=code_ OR (a.parent_code=parent_.code AND lower(btrim(a.name))=lower(label_))))
   THEN RAISE EXCEPTION 'MCP_ACCOUNT'; END IF;
 RETURN jsonb_build_object('intent','account','code',code_,'name',label_,'currency','MXN',
    'parentCode',parent_.code,'parentName',parent_.name,'parentId',parent_.id,
    'satGroupCode',sat_,'level',parent_.level+1,'type',parent_.type,'nature',parent_.nature);
END $fn$;

CREATE FUNCTION public.erp27_mcp_manual_plan(c text,args jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path='' AS $fn$
DECLARE
 day_ date; y int; m int; a public.accounts; row_ jsonb; ref_ text; memo_ text;
 moves jsonb:='[]'; debit_ numeric; credit_ numeric; dr numeric:=0; cr numeric:=0;
 title_ text:=btrim(args->>'concept');
BEGIN
 IF args-ARRAY['requestId','date','type','concept','movements']<>'{}'
    OR jsonb_typeof(args->'date') IS DISTINCT FROM 'string' OR args->>'date' !~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$'
    OR jsonb_typeof(args->'type') IS DISTINCT FROM 'string' OR args->>'type' NOT IN ('INGRESO','EGRESO','DIARIO')
    OR jsonb_typeof(args->'concept') IS DISTINCT FROM 'string' OR length(title_) NOT BETWEEN 1 AND 240
    OR title_ ~ '[[:cntrl:]]' OR jsonb_typeof(args->'movements') IS DISTINCT FROM 'array'
    THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
 IF jsonb_array_length(args->'movements') NOT BETWEEN 2 AND 40 THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
 BEGIN day_:=(args->>'date')::date;
 EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN RAISE EXCEPTION 'MCP_INPUT'; END;
 y:=extract(year FROM day_); m:=extract(month FROM day_);
 PERFORM FROM public.period_locks WHERE company_id=c AND ejercicio=y AND periodo IN (m,13) FOR SHARE;
 IF public.is_period_locked(c,y,m) OR public.is_period_locked(c,y,13) THEN RAISE EXCEPTION 'MCP_PERIOD'; END IF;
 FOR row_ IN SELECT value FROM jsonb_array_elements(args->'movements') LOOP
   IF jsonb_typeof(row_)<>'object' THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
   ref_:=btrim(row_->>'reference'); memo_:=btrim(coalesce(row_->>'concept',title_));
   IF row_-ARRAY['code','debit','credit','reference','concept']<>'{}'
     OR EXISTS(SELECT FROM unnest(ARRAY['code','debit','credit','reference']) k
       WHERE jsonb_typeof(row_->k) IS DISTINCT FROM 'string')
     OR (row_?'concept' AND jsonb_typeof(row_->'concept')<>'string')
     OR row_->>'code' !~ '^[0-9]{3}([.-][0-9]{1,12}){0,5}$'
     OR length(ref_) NOT BETWEEN 1 AND 80 OR ref_ ~ '[[:cntrl:]]'
     OR length(memo_) NOT BETWEEN 1 AND 240 OR memo_ ~ '[[:cntrl:]]'
     OR row_->>'debit' !~ '^[0-9]{1,12}([.][0-9]{1,2})?$'
     OR row_->>'credit' !~ '^[0-9]{1,12}([.][0-9]{1,2})?$'
     THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
   debit_:=(row_->>'debit')::numeric; credit_:=(row_->>'credit')::numeric;
   IF (debit_=0)=(credit_=0) THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
   dr:=dr+debit_; cr:=cr+credit_;
   SELECT * INTO a FROM public.accounts WHERE company_id=c AND code=row_->>'code'
     AND is_affectable FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'MCP_ACCOUNT'; END IF;
   IF a.currency IS DISTINCT FROM 'MXN' THEN RAISE EXCEPTION 'MCP_CURRENCY'; END IF;
   IF public.bank_registry_is_bank(a) THEN
     IF public.bank_registry_generic(a.code) OR a.type<>'ACTIVO' OR a.nature<>'DEUDORA'
        THEN RAISE EXCEPTION 'MCP_ACCOUNT'; END IF;
     IF public.bank_registry_guard_active(c) THEN
       BEGIN PERFORM public.bank_registry_require(c,a.id,day_,day_);
       EXCEPTION WHEN raise_exception THEN RAISE EXCEPTION 'MCP_ACCOUNT'; END;
     END IF;
     IF EXISTS(SELECT FROM jsonb_array_elements(moves) item
       WHERE item->>'accountId'=a.id AND upper(item->>'referencia')=upper(ref_))
       THEN RAISE EXCEPTION 'MCP_REVIEW'; END IF;
   END IF;
   -- El mismo abono con otra referencia sí puede ser una segunda entrega.
   IF EXISTS(SELECT FROM public.poliza_movements t JOIN public.polizas p ON p.id=t.poliza_id
     WHERE p.company_id=c AND p.ejercicio=y AND p.periodo=m AND (p.fecha AT TIME ZONE 'UTC')::date=day_
       AND t.account_id=a.id AND t.cargo=debit_ AND t.abono=credit_ AND upper(btrim(t.referencia))=upper(ref_))
     THEN RAISE EXCEPTION 'MCP_REVIEW'; END IF;
   moves:=moves||jsonb_build_array(jsonb_build_object('accountId',a.id,'accountCode',a.code,'accountName',a.name,
     'cargo',debit_,'abono',credit_,'referencia',ref_,'concepto',memo_,'bank',public.bank_registry_is_bank(a)));
 END LOOP;
 IF dr<>cr OR dr<=0 OR (SELECT count(DISTINCT v->>'accountId') FROM jsonb_array_elements(moves) v)<2
   THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
 RETURN jsonb_build_object('intent','manual','kind',args->>'type','date',day_,'year',y,'month',m,
   'concept',title_,'currency','MXN','total',dr::text,'movements',moves);
END $fn$;

CREATE FUNCTION public.erp27_mcp_import_plan(c text,args jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path='' AS $fn$
DECLARE
 e public.erp27_bank_evidence; a public.accounts; link public.lc_links; deposits numeric; charges numeric;
 source_ jsonb; n int;
BEGIN
 IF args-ARRAY['requestId','statementId','version','accountCode']<>'{}'
   OR jsonb_typeof(args->'statementId') IS DISTINCT FROM 'string'
   OR args->>'statementId' !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
   OR jsonb_typeof(args->'version') IS DISTINCT FROM 'number' OR args->>'version' !~ '^[1-9][0-9]{0,8}$'
   OR jsonb_typeof(args->'accountCode') IS DISTINCT FROM 'string'
   OR args->>'accountCode' !~ '^102([.-][0-9]{1,12}){1,5}$'
   THEN RAISE EXCEPTION 'MCP_INPUT'; END IF;
 SELECT * INTO link FROM public.lc_links WHERE company_id=c AND active AND revoked_at IS NULL
   AND NOT receive_suspended AND NOT source_suspended FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'MCP_ACCESS'; END IF;
 SELECT * INTO e FROM public.erp27_bank_evidence
   WHERE company_id=c AND statement_id=(args->>'statementId')::uuid ORDER BY version DESC LIMIT 1 FOR SHARE;
 IF NOT FOUND OR e.version<>(args->>'version')::int THEN RAISE EXCEPTION 'MCP_VERSION'; END IF;
 IF NOT e.document_only OR e.account_id IS NOT NULL OR e.payload->>'status' IS DISTINCT FROM 'verified'
   OR EXISTS(SELECT FROM public.erp27_bank_imports WHERE company_id=c AND statement_id=e.statement_id AND version=e.version)
   OR e.payload->>'org' IS DISTINCT FROM link.org_id::text OR e.starts<link.cutoff
   OR public.erp27_mcp_document_current(e) IS NOT TRUE
   OR public.rebuild_next_document_only(c,e.starts,e.ends,e.statement_id)
   THEN RAISE EXCEPTION 'MCP_EVIDENCE'; END IF;
 BEGIN
   source_:=public.erp27_document_identity(link,(e.payload->>'bankId')::uuid,e.payload->>'currency',
     e.receipt->>'bank',e.receipt->>'last4');
 EXCEPTION WHEN raise_exception THEN RAISE EXCEPTION 'MCP_ACCOUNT'; END;
 SELECT acc.* INTO a FROM public.lc_mappings map JOIN public.accounts acc
   ON acc.company_id=map.company_id AND acc.id=map.account_id WHERE map.company_id=c
   AND map.key='bank:'||(e.payload->>'bankId') AND acc.code=args->>'accountCode' AND acc.is_affectable
   AND acc.type='ACTIVO' AND acc.nature='DEUDORA' AND NOT public.bank_registry_generic(acc.code)
   AND acc.currency=e.payload->>'currency'
   AND NOT EXISTS(SELECT FROM public.lc_mappings x WHERE x.company_id=c AND x.account_id=acc.id AND x.key<>map.key)
   FOR SHARE OF map,acc;
 IF NOT FOUND THEN RAISE EXCEPTION 'MCP_ACCOUNT'; END IF;
 BEGIN PERFORM public.bank_registry_bridge(c,a.id,e.payload->>'bankId',e.starts,e.ends);
 EXCEPTION WHEN raise_exception THEN RAISE EXCEPTION 'MCP_ACCOUNT'; END;
 IF EXISTS(SELECT FROM generate_series(date_trunc('month',e.starts::timestamp),e.ends::timestamp,interval '1 month') d
   WHERE public.is_period_locked(c,extract(year FROM d)::int,extract(month FROM d)::int)
      OR public.is_period_locked(c,extract(year FROM d)::int,13)) THEN RAISE EXCEPTION 'MCP_PERIOD'; END IF;
 IF EXISTS(SELECT FROM public.bank_statement_lines b WHERE b.company_id=c AND b.account_id=a.id
      AND (b.fecha AT TIME ZONE 'UTC')::date BETWEEN e.starts AND e.ends) THEN RAISE EXCEPTION 'MCP_LINE'; END IF;
 SELECT count(*),coalesce(sum(greatest(0,(x->>'amount')::numeric)),0),
   coalesce(sum(greatest(0,-(x->>'amount')::numeric)),0) INTO n,deposits,charges
   FROM jsonb_array_elements(e.payload->'lines') x;
 IF n=0 OR (e.payload->>'opening')::numeric+deposits-charges IS DISTINCT FROM (e.payload->>'closing')::numeric
   THEN RAISE EXCEPTION 'MCP_EVIDENCE'; END IF;
 RETURN jsonb_build_object('intent','incorporate','date',e.starts,'until',e.ends,'year',extract(year FROM e.starts),
   'month',extract(month FROM e.starts),'bankCode',a.code,'bankId',a.id,'currency',a.currency,
   'bank',source_->>'bank','last4',source_->>'last4','count',n,'deposits',deposits::text,'charges',charges::text,
   'opening',e.payload->>'opening','closing',e.payload->>'closing',
   'receipt',jsonb_build_object('id',e.statement_id,'version',e.version,'support',e.payload->>'support'));
END $fn$;

CREATE FUNCTION public.erp27_mcp_operation_plan(c text,kind text,args jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path='' AS $fn$
BEGIN
 -- Serializar por empresa tanto la propuesta como la comprobación previa al alta.
 PERFORM pg_advisory_xact_lock(hashtextextended('mcp-operation:'||c,0));
 CASE kind
   WHEN 'account' THEN RETURN public.erp27_mcp_account_plan(c,args);
   WHEN 'manual' THEN RETURN public.erp27_mcp_manual_plan(c,args);
   WHEN 'incorporate' THEN RETURN public.erp27_mcp_import_plan(c,args);
   ELSE RAISE EXCEPTION 'MCP_INPUT';
 END CASE;
END $fn$;

CREATE FUNCTION public.erp27_mcp_apply_operation(c text,plan jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path='' AS $fn$
DECLARE
 ack jsonb;
BEGIN
 IF auth.role() IS DISTINCT FROM 'authenticated' OR auth.uid() IS NULL OR
    public.has_company_role(c,'CONTADOR') IS NOT TRUE OR public.fiscal_dossier_staff(c,'CONTADOR') IS NOT TRUE
    THEN RAISE EXCEPTION 'MCP_ACCESS'; END IF;
 CASE plan->>'intent'
 WHEN 'account' THEN
   INSERT INTO public.accounts(id,company_id,code,name,parent_code,type,nature,level,is_affectable,
      sat_group_code,currency,initial_balance)
   VALUES(c||'_'||(plan->>'code'),c,plan->>'code',plan->>'name',plan->>'parentCode',
     plan->>'type',plan->>'nature',(plan->>'level')::int,true,plan->>'satGroupCode','MXN',0);
   RETURN jsonb_build_object('accountCode',plan->>'code');
 WHEN 'manual' THEN
   ack:=public.upsert_poliza_atomic(c,jsonb_build_object(
     'tipo',plan->>'kind','fecha',(plan->>'date')||'T00:00:00Z','periodo',plan->'month','ejercicio',plan->'year',
     'concepto',plan->>'concept','origin','MANUAL','reviewStatus','APROBADA'),plan->'movements');
   IF ack->>'id' IS NULL OR ack->>'companyId' IS DISTINCT FROM c OR ack->>'reviewStatus' IS DISTINCT FROM 'APROBADA'
      OR (ack->>'movementCount')::int IS DISTINCT FROM jsonb_array_length(plan->'movements')
      THEN RAISE EXCEPTION 'MCP_REVIEW'; END IF;
   RETURN jsonb_build_object('id',ack->>'id','folio',ack->'folio');
 WHEN 'incorporate' THEN
   ack:=public.erp27_import_statement(c,(plan#>>'{receipt,id}')::uuid,(plan#>>'{receipt,version}')::int,
      plan#>>'{receipt,support}',plan->>'bankId');
   IF ack->>'company' IS DISTINCT FROM c OR ack->'count' IS DISTINCT FROM plan->'count'
      OR ack->'accountId' IS DISTINCT FROM plan->'bankId' OR NOT (ack @> (plan->'receipt'))
      THEN RAISE EXCEPTION 'MCP_EVIDENCE'; END IF;
   RETURN jsonb_build_object('statementId',ack->'id','count',ack->'count','accountCode',plan->'bankCode');
 ELSE RAISE EXCEPTION 'MCP_REVIEW';
 END CASE;
END $fn$;

REVOKE ALL ON FUNCTION public.erp27_mcp_account_plan(text,jsonb),
 public.erp27_mcp_manual_plan(text,jsonb),public.erp27_mcp_import_plan(text,jsonb),
 public.erp27_mcp_operation_plan(text,text,jsonb),public.erp27_mcp_apply_operation(text,jsonb)
 FROM PUBLIC,anon,authenticated,service_role,authenticator;

-- Ampliar únicamente las ramas de preparación y revisión. Conservar todas las demás
-- comprobaciones instaladas y detener la migración si las anclas han cambiado.
DO $upgrade$
DECLARE
 call_ text:=pg_get_functiondef('public.erp27_mcp_call(text,text,jsonb)'::regprocedure);
 session_ text:=pg_get_functiondef('public.erp27_mcp_user(text,text,uuid,uuid,text)'::regprocedure);
 oauth_ text:=pg_get_functiondef('public.erp27_mcp_oauth_call(text,text,text,boolean,text,jsonb)'::regprocedure);
 old_ text:=$q$'preparar_poliza','preparar_cruce_reconstruido','preparar_reclasificacion'$q$;
 add_ text:=$q$'preparar_cuenta','preparar_poliza_manual','preparar_incorporacion'$q$;
 before_ text:=$q$IF p_tool='preparar_reclasificacion' THEN$q$;
 replay_ text:=$q$IF (CASE WHEN r.client_id=nonce THEN r.args$q$;
 catalog_ text:=$q$SELECT code,name,currency FROM public.accounts WHERE company_id=k.company_id AND is_affectable$q$;
 after_ text:=$q$IF p_tool IN ('preparar_cuenta','preparar_poliza_manual','preparar_incorporacion') THEN
        plan:=public.erp27_mcp_operation_plan(k.company_id,
          CASE p_tool WHEN 'preparar_cuenta' THEN 'account' WHEN 'preparar_poliza_manual' THEN 'manual'
             ELSE 'incorporate' END,p_args);
        IF EXISTS(SELECT FROM public.erp27_mcp_requests q JOIN public.erp27_mcp_keys t ON t.id=q.key_id
          WHERE t.company_id=k.company_id AND q.receipt IS NULL AND q.expires_at>clock_timestamp()
           AND t.revoked_at IS NULL AND t.expires_at>clock_timestamp()
           AND public.erp27_mcp_binding(t.company_id,t.actor)=t.binding
           AND q.snapshot->>'intent'=plan->>'intent' AND (q.snapshot=plan
             OR (plan->>'intent'='account' AND q.snapshot->>'code'=plan->>'code')
             OR (plan->>'intent'='incorporate' AND q.snapshot->'receipt'=plan->'receipt')))
          THEN RAISE EXCEPTION 'MCP_REVIEW'; END IF;
      ELSIF p_tool='preparar_reclasificacion' THEN$q$;
 recalc text:=$q$plan:=CASE WHEN r.snapshot->>'intent'='reclass'$q$;
 apply_ text:=$q$IF plan->>'intent'='reclass' THEN$q$;
 report_ text:=$q$IF r.snapshot->>'intent'='reclass' THEN$q$;
 column_ text:=$q$'bankCode',coalesce(a.snapshot->>'bankCode',a.snapshot->>'kind'||' '||(a.snapshot->>'folio')),'date',a.snapshot->>'date'$q$;
 receipt_ text:=$q$'group',result->>'group');$q$;
BEGIN
 IF cardinality(string_to_array(call_,old_))<>2 OR cardinality(string_to_array(oauth_,old_))<>3
    OR cardinality(string_to_array(call_,before_))<>2 OR cardinality(string_to_array(call_,report_))<>2
    OR cardinality(string_to_array(call_,replay_))<>2 OR cardinality(string_to_array(call_,catalog_))<>2
    OR cardinality(string_to_array(session_,recalc))<>3 OR cardinality(string_to_array(session_,apply_))<>2
    OR cardinality(string_to_array(session_,column_))<>2 OR cardinality(string_to_array(session_,receipt_))<>2
    OR strpos(session_,$q$'MCP_VERSION','MCP_CURRENCY'$q$)=0
    THEN RAISE EXCEPTION 'Las funciones MCP cambiaron. Revisar las ramas antes de ampliar el catálogo.'; END IF;
 EXECUTE replace(oauth_,old_,old_||','||add_);
 call_:=replace(call_,old_,old_||','||add_);
 call_:=replace(call_,catalog_,$q$SELECT code,name,currency,parent_code AS "parentCode",sat_group_code AS "satGroupCode"
       FROM public.accounts WHERE company_id=k.company_id AND is_affectable$q$);
 call_:=replace(call_,replay_,$q$IF p_tool IS DISTINCT FROM (CASE r.snapshot->>'intent'
        WHEN 'account' THEN 'preparar_cuenta' WHEN 'manual' THEN 'preparar_poliza_manual'
        WHEN 'incorporate' THEN 'preparar_incorporacion' WHEN 'rebuild' THEN 'preparar_cruce_reconstruido'
        WHEN 'reclass' THEN 'preparar_reclasificacion' ELSE 'preparar_poliza' END)
        OR (CASE WHEN r.client_id=nonce THEN r.args$q$);
 call_:=replace(call_,before_,after_);
 call_:=replace(call_,report_,$q$IF r.snapshot->>'intent' IN ('account','manual','incorporate') THEN
    RETURN jsonb_build_object('id',r.id,'version',r.version,'expiresAt',r.expires_at,'intent',r.snapshot->>'intent',
      'receipt',r.receipt,'preview',r.snapshot-ARRAY['parentId','bankId','movements']||
        CASE WHEN r.snapshot->>'intent'='manual' THEN jsonb_build_object('movementCount',
          jsonb_array_length(r.snapshot->'movements')) ELSE '{}'::jsonb END);
  END IF;
  $q$||report_);
 EXECUTE call_;
 session_:=replace(session_,column_,$q$'bankCode',coalesce(a.snapshot->>'bankCode',a.snapshot->>'code',
          a.snapshot->>'kind'||' '||(a.snapshot->>'folio'),a.snapshot->>'kind'),
        'date',coalesce(a.snapshot->>'date',(a.prepared_at AT TIME ZONE 'America/Mexico_City')::date::text)$q$);
 session_:=replace(session_,recalc,$q$plan:=CASE WHEN r.snapshot->>'intent' IN ('account','manual','incorporate')
      THEN public.erp27_mcp_operation_plan(p_company,r.snapshot->>'intent',r.args)
      WHEN r.snapshot->>'intent'='reclass'$q$);
 session_:=replace(session_,$q$'MCP_VERSION','MCP_CURRENCY'$q$,$q$'MCP_VERSION','MCP_CURRENCY','MCP_REVIEW'$q$);
 session_:=replace(session_,apply_,$q$IF plan->>'intent' IN ('account','manual','incorporate') THEN
      result:=public.erp27_mcp_apply_operation(p_company,plan);
    ELSIF plan->>'intent'='reclass' THEN$q$);
 session_:=replace(session_,receipt_,$q$'group',result->>'group')||
    CASE WHEN r.snapshot->>'intent' IN ('account','manual','incorporate') THEN coalesce(result-'id','{}') ELSE '{}'::jsonb END;$q$);
 EXECUTE session_;
END $upgrade$;
NOTIFY pgrst,'reload schema';
