-- Simulación. Reclasificación provisional del IVA de una comisión acreditada
-- en el diario de apertura del año anterior. La incidencia sigue pendiente.
-- Las cuentas se identifican por el catálogo del nuevo libro y sus saldos.
CREATE FUNCTION public.rebuild_sat_reclass_rows(co text,live jsonb,decision jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE item record; rows_json jsonb:='[]'; acc_id text; total numeric:=0;
BEGIN
 IF decision->>'treatment' IS DISTINCT FROM 'credit' OR (decision->>'expense')::numeric IS DISTINCT FROM 0
   OR (decision->>'credit')::numeric IS DISTINCT FROM (decision#>>'{doc,vat}')::numeric
   OR EXISTS(SELECT FROM jsonb_array_elements(decision#>'{doc,items}') l WHERE l ? 'other')
   THEN RETURN NULL; END IF;
 FOR item IN SELECT * FROM (VALUES
  ('001', (decision->>'credit16')::numeric, (decision->>'vat16')::numeric),
  ('008', (decision->>'credit8')::numeric, (decision->>'vat8')::numeric)) s(suffix,amount,tax)
 LOOP
   IF item.amount IS DISTINCT FROM item.tax OR item.amount IS NULL OR item.amount<0 OR
     item.amount<>round(item.amount,2) THEN RETURN NULL; END IF;
   CONTINUE WHEN item.amount=0;
   total:=total+item.amount;
   FOR j IN 118..119 LOOP
     SELECT min(acc->>'id') INTO acc_id FROM public.rebuild_balances(live)
      WHERE acc->>'company_id'=co AND acc->>'code'=j||'-01-'||item.suffix AND acc->>'sat_group_code'=j||'.01'
        AND acc->>'nature'='DEUDORA' AND acc->>'type'='ACTIVO' AND acc->>'currency'='MXN'
        AND (j=119 OR (net>=item.amount AND (acc->>'initial_balance')::numeric>=item.amount))
      HAVING count(*)=1;
     IF acc_id IS NULL THEN RETURN NULL; END IF;
     rows_json:=rows_json||jsonb_build_array(jsonb_build_object('account',acc_id,'rate','1','currency','MXN',
       'nominal',item.amount::numeric(16,2)::text,
       'debit',CASE WHEN j=119 THEN item.amount::numeric(16,2)::text ELSE '0.00' END,
       'credit',CASE WHEN j=118 THEN item.amount::numeric(16,2)::text ELSE '0.00' END));
   END LOOP;
 END LOOP;
 IF total<=0 OR total IS DISTINCT FROM (decision->>'credit')::numeric THEN RETURN NULL; END IF;
 RETURN rows_json;
EXCEPTION WHEN data_exception THEN RETURN NULL;
END $$;

CREATE FUNCTION public.rebuild_sat_reclass_options(co text,yr int,live jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE options jsonb:='[]'; v record; items jsonb;
BEGIN
 IF live->'simulation' IS DISTINCT FROM 'true' OR live->>'company' IS DISTINCT FROM co
    OR live->>'year' IS DISTINCT FROM yr::text
    OR public.erp27_access(co)->>'bank' IS DISTINCT FROM 'true'
    OR NOT EXISTS(SELECT FROM public.rebuild_access g WHERE g.actor=auth.uid()
           AND g.company_id=co AND g.fiscal_year=yr-1 AND g.permission IN ('prepare','review'))
    OR NOT EXISTS(SELECT FROM public.rebuild_sat_observations WHERE company_id=co AND fiscal_year=yr-1)
    OR NOT EXISTS(SELECT FROM jsonb_array_elements(public.rebuild_next_accounts(co,yr)))
    THEN RETURN options; END IF;
 FOR v IN
    SELECT a.id,a.doc,a.uuid,e.packet,e.detail,e.book
    FROM public.rebuild_sat_observations a
    JOIN public.cfdi_documents d ON d.company_id=co AND d.id=a.doc AND upper(d.uuid)=a.uuid
      AND d.tipo_comprobante='I' AND d.direction='RECIBIDO' AND d.moneda='MXN' AND d.is_foreign_no_cfdi IS FALSE
    JOIN public.sat_watch w ON w.company_id=co AND w.doc=a.doc AND w.uuid=a.uuid AND w.verified='CANCELADO'
      AND w.last_error IS NULL AND w.checked_at>=statement_timestamp()-interval '24 hours'
      AND w.checked_at<=clock_timestamp()
    JOIN public.rebuild_next_openings o ON o.company_id=co AND o.fiscal_year=yr AND o.ledger->'book'=live->'book'
    JOIN public.rebuild_next_events c ON c.company_id=co AND c.fiscal_year=yr-1 AND c.request=o.decision
      AND c.kind='close' AND c.step='approve'
    JOIN LATERAL public.rebuild_vat_active(co,yr-1,c.book) e ON e.detail#>>'{doc,id}'=d.id
      AND e.detail#>>'{doc,uuid}'=a.uuid AND e.detail#>>'{doc,digest}'=public.rebuild_doc_digest(d)
    JOIN public.rebuild_next_events p ON p.company_id=co AND p.fiscal_year=yr-1 AND p.book=c.book
      AND p.step='approve' AND p.packet=e.packet AND p.detail->'lines'=e.detail->'lines'
      AND p.detail->>'feeVat'=e.packet::text AND p.detail->'reversal'='false'
    WHERE a.company_id=co AND a.fiscal_year=yr-1 AND a.status='CANCELADO' AND NOT a.pending
      AND NOT EXISTS(SELECT FROM public.rebuild_sat_observations n WHERE n.doc=a.doc AND n.id>a.id)
      AND EXISTS(SELECT FROM jsonb_array_elements(public.rebuild_documents(co,yr-1)) s
          WHERE s->>'id'=p.evidence::text AND s->>'digest'=p.support)
      AND NOT EXISTS(SELECT FROM public.rebuild_next_events done WHERE done.company_id=co AND done.step='approve'
          AND done.detail#>>'{adjustSat,packet}'=e.packet::text)
    ORDER BY a.id
 LOOP
   items:=public.rebuild_sat_reclass_rows(co,live,v.detail);
   IF items IS NOT NULL THEN
     options:=options||jsonb_build_array(jsonb_build_object('lines',items,'adjustSat',jsonb_build_object(
       'observation',v.id::text,'packet',v.packet,'uuid',v.uuid,'year',yr-1,'book',v.book,
       'amount',v.detail->'credit','status','pending')));
   END IF;
 END LOOP;
 RETURN options;
END $$;

CREATE FUNCTION public.rebuild_sat_reclass_plan(co text,yr int,cmd jsonb,options jsonb,docs jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE plan jsonb; dt date; proof uuid:=(cmd->>'document')::uuid;
BEGIN
 IF cmd->>'kind' IS DISTINCT FROM 'entry' OR cmd ?| ARRAY['period','choice','lines','bankFx']
   OR jsonb_typeof(cmd->'date') IS DISTINCT FROM 'string' OR cmd->>'date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
   OR jsonb_typeof(cmd->'adjustSat') IS DISTINCT FROM 'string' THEN RAISE invalid_parameter_value; END IF;
 dt:=(cmd->>'date')::date;
 IF extract(year FROM dt)<>yr OR NOT EXISTS(SELECT FROM jsonb_array_elements(docs) s
    WHERE s->>'id'=proof::text AND (s->>'month')::int=yr*100+extract(month FROM dt)
      AND public.rebuild_mandate_free(co,proof,s->>'digest')) THEN RAISE invalid_parameter_value; END IF;
 SELECT t INTO STRICT plan FROM jsonb_array_elements(options) t WHERE t#>'{adjustSat,observation}'=cmd->'adjustSat';
 RETURN plan||jsonb_build_object('date',dt,'period',extract(month FROM dt)::int);
EXCEPTION WHEN no_data_found OR too_many_rows THEN RAISE invalid_parameter_value;
END $$;
REVOKE ALL ON FUNCTION public.rebuild_sat_reclass_rows(text,jsonb,jsonb),
 public.rebuild_sat_reclass_options(text,int,jsonb),public.rebuild_sat_reclass_plan(text,int,jsonb,jsonb,jsonb)
 FROM PUBLIC,anon,authenticated,authenticator,service_role;
CREATE UNIQUE INDEX rebuild_sat_single_correction ON public.rebuild_next_events(company_id,(detail#>>'{adjustSat,packet}'))
 WHERE step='approve' AND detail ? 'adjustSat';

DO $patch$
DECLARE rec record; fn regprocedure; src text;
BEGIN
 PERFORM set_config('search_path','public',true);
 FOR rec IN SELECT * FROM (VALUES
 ('exercise_next(text,int,text,jsonb)',$o$see_bank boolean; fx_basis$o$,
  $n$sat_options jsonb:='[]'; sat_only boolean:=false;
  see_bank boolean; fx_basis$n$),
 ('exercise_next(text,int,text,jsonb)',$o$head:=jsonb_build_object('simulation',true$o$,
  $n$IF NOT closed AND see_bank AND mode IN ('prepare','review') AND NOT action_close
     AND issues=jsonb_build_array('El SAT informó una cancelación o trámite pendiente en un ejercicio de origen. Verifica el comprobante y la apertura.') THEN
    sat_options:=public.rebuild_sat_reclass_options(p_company,p_year,live);
    sat_only:=sat_options<>'[]' AND (NOT pending OR EXISTS(SELECT FROM jsonb_array_elements(sat_options) t
        WHERE t->'adjustSat'=original.detail->'adjustSat' AND t->'lines'=original.detail->'lines'));
  END IF;
  head:=jsonb_build_object('simulation',true$n$),
 ('exercise_next(text,int,text,jsonb)',$o$'capturable',CASE WHEN see_bank$o$,
  $n$'satOptions',sat_options,'satOnly',sat_only,
      'capturable',CASE WHEN see_bank$n$),
 ('exercise_next(text,int,text,jsonb)',$o$IF closed OR p_data->'book'$o$,
  $n$IF p_action='prepare' AND p_data ? 'adjustSat' AND NOT sat_only THEN RAISE serialization_failure; END IF;
  IF sat_only AND ((p_action='prepare' AND NOT pending AND p_data ? 'adjustSat')
        OR (p_action='approve' AND pending AND original.detail ? 'adjustSat')) THEN
    -- Excepción exclusiva para ESTA incidencia. Las demás operaciones y el cierre siguen detenidos.
    issues:='[]';
  END IF;
  IF closed OR p_data->'book'$n$),
 ('exercise_next(text,int,text,jsonb)',$o$'lines','choice','bankFx']$o$,$n$'lines','choice','bankFx','adjustSat']$n$),
 ('exercise_next(text,int,text,jsonb)',$o$IF p_data ? 'choice' THEN$o$,
  $n$IF p_data ? 'adjustSat' THEN
      detail:=public.rebuild_sat_reclass_plan(p_company,p_year,p_data,sat_options,docs);
    ELSIF p_data ? 'choice' THEN$n$),
 ('exercise_next(text,int,text,jsonb)',$o$original.detail ? 'mandates' AND p_action='approve'$o$,
  $n$(original.detail ? 'mandates' OR original.detail ? 'adjustSat') AND p_action='approve'$n$),
 ('exercise_next(text,int,text,jsonb)',$o$ELSIF original.payload ? 'choice' THEN$o$,
  $n$ELSIF original.detail ? 'adjustSat' THEN
        LOCK TABLE public.sat_watch IN SHARE MODE NOWAIT;
        IF NOT sat_only OR public.erp27_access(p_company)->>'review' IS DISTINCT FROM 'true'
           OR NOT public.rebuild_signature_current(p_company,p_year-1,original.actor,'prepare',original.recorded)
           OR public.rebuild_sat_reclass_plan(p_company,p_year,original.payload,
                public.rebuild_sat_reclass_options(p_company,p_year,live),docs) IS DISTINCT FROM detail
           THEN RAISE serialization_failure; END IF;
      ELSIF original.payload ? 'choice' THEN$n$),
 ('exercise_next(text,int,text,jsonb)',$o$IF detail ? 'mandates' THEN$o$,
  $n$IF detail ? 'adjustSat' THEN
        SELECT jsonb_agg(v||jsonb_build_object('polizas',v->'polizas'||jsonb_build_object('fecha',detail->'date',
           'origin','RECLASIFICACION_IVA_CANCELADO')) ORDER BY i) INTO moves
        FROM jsonb_array_elements(moves) WITH ORDINALITY r(v,i);
      END IF;
      IF detail ? 'mandates' THEN$n$),
 ('exercise_next(text,int,text,jsonb)',$o$WHEN NOT see_bank AND e.detail ? 'mandates'$o$,
  $n$WHEN e.detail ? 'adjustSat' AND (NOT see_bank OR NOT EXISTS(SELECT FROM public.rebuild_access g
          WHERE g.company_id=p_company AND g.fiscal_year=p_year-1 AND g.actor=who AND g.permission IN ('prepare','review')))
          THEN (e.detail-'adjustSat')||'{"restricted":true}'::jsonb
        WHEN NOT see_bank AND e.detail ? 'mandates'$n$),
 ('exercise_next(text,int,text,jsonb)',$o$WHEN NOT see_bank AND original.detail ? 'mandates'$o$,
  $n$WHEN original.detail ? 'adjustSat' AND (NOT see_bank OR NOT EXISTS(SELECT FROM public.rebuild_access g
            WHERE g.company_id=p_company AND g.fiscal_year=p_year-1 AND g.actor=who AND g.permission IN ('prepare','review')))
            THEN (original.detail-'adjustSat')||'{"restricted":true}'::jsonb
          WHEN NOT see_bank AND original.detail ? 'mandates'$n$),
 ('rebuild_next_close_reasons(text,int,uuid,jsonb,jsonb,jsonb)',$o$RETURN to_jsonb(reasons);$o$,
  $n$IF EXISTS(SELECT FROM public.rebuild_next_events e WHERE e.company_id=co AND e.fiscal_year=yr
    AND e.step='approve' AND e.detail ? 'adjustSat') THEN
    reasons:=array_append(reasons,'Hay IVA reclasificado por cancelación. Falta la resolución fiscal del despacho.');
 END IF;
 RETURN to_jsonb(reasons);$n$),
 ('rebuild_next_fee_guard()',$o$IF NEW.step='reject' THEN RETURN NEW; END IF;$o$,
  $n$IF NEW.step='reject' THEN RETURN NEW; END IF;
  IF (NEW.detail ? 'adjustSat' AND NOT public.rebuild_mandate_free(NEW.company_id,NEW.evidence,NEW.support))
    OR EXISTS(SELECT FROM public.rebuild_next_events e WHERE e.company_id=NEW.company_id AND e.step='approve'
      AND e.detail ? 'adjustSat' AND (e.support=NEW.support OR e.evidence=proof))
    THEN RAISE invalid_parameter_value; END IF;$n$)
 ) t(sig,prev,next) LOOP
   fn:=('public.'||rec.sig)::regprocedure;
   src:=replace(pg_get_functiondef(fn),chr(13),'');
   IF cardinality(string_to_array(src,rec.prev))<>2 OR has_function_privilege('anon',fn,'EXECUTE')
     OR has_function_privilege('service_role',fn,'EXECUTE') OR has_function_privilege('authenticated',fn,'EXECUTE')<>(rec.sig LIKE 'exercise_%')
     THEN RAISE EXCEPTION 'Revisa el contrato de ajuste fiscal en %',fn; END IF;
   EXECUTE replace(src,rec.prev,rec.next);
 END LOOP;
END $patch$;
NOTIFY pgrst,'reload schema';
