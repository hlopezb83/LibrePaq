-- Reversión total de un servicio del ensayo. Las pólizas y autorizaciones
-- quedan intactas. La única proyección mutable es la reserva de recursos:
-- una fila por renglón, concepto o soporte que sigue aplicado.
CREATE TABLE public.rebuild_mixed_holds (
 scope text NOT NULL, kind text NOT NULL CHECK(kind IN ('line','item','proof')),
 k text NOT NULL CHECK(length(btrim(k))>0), book uuid NOT NULL, packet uuid NOT NULL,
 PRIMARY KEY(scope,kind,k)
);
CREATE INDEX rebuild_mixed_holds_entry ON public.rebuild_mixed_holds(book,packet);
ALTER TABLE public.rebuild_mixed_holds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rebuild_mixed_holds FROM PUBLIC,anon,authenticated,authenticator,service_role;
CREATE UNIQUE INDEX rebuild_mixed_one_reverse ON public.rebuild_mixed_events(company_id,fiscal_year,book,(detail->>'reverse'))
 WHERE step='approve' AND detail ? 'reverse';

CREATE FUNCTION public.rebuild_mixed_released(bk uuid,pack uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS(SELECT FROM public.rebuild_mixed_events m WHERE m.book=bk AND m.step='approve' AND m.detail->>'reverse'=pack::text)
$$;
CREATE FUNCTION public.rebuild_mixed_keys(data jsonb) RETURNS TABLE(kind text,k text)
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 VALUES ('line',data#>>'{bank,line}'),('proof',data#>>'{document,digest}'),
        ('item',(data#>>'{item,uuid}')||':'||(data#>>'{item,n}'))
$$;
CREATE FUNCTION public.rebuild_mixed_holding(co text,run uuid,bk uuid,pack uuid,entry jsonb)
RETURNS TABLE(scope text,kind text,k text) LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT CASE WHEN v.kind='line' THEN coalesce('run:'||run,'bank:'||co) ELSE 'company:'||co END,v.kind,v.k
 FROM (
   SELECT keys.* FROM public.rebuild_mixed_events m
   CROSS JOIN LATERAL public.rebuild_mixed_keys(m.detail) keys
   WHERE entry ? 'mixedService' AND m.company_id=co AND m.book=bk AND m.packet=pack AND m.step='approve'
     AND NOT m.detail ? 'reverse'
   UNION ALL
   SELECT 'line',lower(l.id) FROM (VALUES(entry#>>'{settlement,line}'),(entry#>>'{settlement,vatBank,line}'),
     (entry#>>'{payment,bank,line}'),(entry#>>'{payment,vatBank,line}')) l(id)
   WHERE NOT entry ? 'mixedService' AND l.id IS NOT NULL
 ) v
$$;

-- Misma identidad que en los índices de los diarios originales. El estado
-- de los asientos anteriores se carga sin cambiar sus registros ni saldos.
LOCK TABLE public.rebuild_mixed_events,public.rebuild_post_events,public.rebuild_next_events IN SHARE ROW EXCLUSIVE MODE;
INSERT INTO public.rebuild_mixed_holds(scope,kind,k,book,packet)
 SELECT h.*,e.book,e.packet FROM public.rebuild_post_events e JOIN public.rebuild_runs r ON r.id=e.run_id
 CROSS JOIN LATERAL public.rebuild_mixed_holding(r.company_id,r.id,e.book,e.packet,e.detail) h WHERE e.step='approve'
 UNION ALL SELECT h.*,e.book,e.packet FROM public.rebuild_next_events e
 CROSS JOIN LATERAL public.rebuild_mixed_holding(e.company_id,NULL,e.book,e.packet,e.detail) h WHERE e.step='approve';

CREATE FUNCTION public.rebuild_mixed_hold() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE co text; run uuid; original uuid; prev jsonb; current_mixed jsonb; count_keys int; expected int;
BEGIN
 IF TG_TABLE_NAME='rebuild_post_events' THEN
   run:=NEW.run_id; SELECT company_id INTO STRICT co FROM public.rebuild_runs WHERE id=run;
 ELSE co:=NEW.company_id; END IF;
 IF NEW.detail ? 'mixedService' THEN
   SELECT m.detail INTO STRICT current_mixed FROM public.rebuild_mixed_events m
    WHERE m.company_id=co AND m.book=NEW.book AND m.step='approve' AND m.packet=NEW.packet;
   IF current_mixed->'lines' IS DISTINCT FROM NEW.detail->'lines'
     OR current_mixed->'reverse' IS DISTINCT FROM NEW.detail#>'{mixedService,reverse}'
     OR current_mixed#>'{bank,line}' IS DISTINCT FROM NEW.detail#>'{mixedService,line}'
     OR current_mixed#>>'{document,id}' IS DISTINCT FROM NEW.evidence::text
     THEN RAISE invalid_parameter_value; END IF;
   IF current_mixed ? 'reverse' THEN
     original:=(current_mixed->>'reverse')::uuid;
     SELECT m.detail INTO STRICT prev FROM public.rebuild_mixed_events m WHERE m.company_id=co
       AND m.book=NEW.book AND m.step='approve' AND m.packet=original AND NOT m.detail ? 'reverse';
     IF current_mixed-ARRAY['reverse','lines'] IS DISTINCT FROM prev-'lines'
       OR current_mixed->'lines' IS DISTINCT FROM public.rebuild_mixed_flip(prev->'lines')
       OR NEW.detail ?| ARRAY['payment','settlement'] THEN RAISE invalid_parameter_value; END IF;
     SELECT count(*) INTO expected FROM public.rebuild_mixed_keys(prev);
     DELETE FROM public.rebuild_mixed_holds h USING public.rebuild_mixed_keys(prev) keys
      WHERE h.book=NEW.book AND h.packet=original AND h.kind=keys.kind AND h.k=keys.k
       AND h.scope=CASE WHEN keys.kind='line' THEN coalesce('run:'||run,'bank:'||co) ELSE 'company:'||co END;
     GET DIAGNOSTICS count_keys=ROW_COUNT;
     IF count_keys<>expected OR expected<3 THEN RAISE serialization_failure; END IF;
     RETURN NEW;
   END IF;
 END IF;
 INSERT INTO public.rebuild_mixed_holds(scope,kind,k,book,packet)
   SELECT h.*,NEW.book,NEW.packet FROM public.rebuild_mixed_holding(co,run,NEW.book,NEW.packet,NEW.detail) h;
 GET DIAGNOSTICS count_keys=ROW_COUNT;
 IF NEW.detail ? 'mixedService' AND count_keys<3 THEN RAISE invalid_parameter_value; END IF;
 RETURN NEW;
EXCEPTION WHEN unique_violation THEN
 RAISE EXCEPTION 'El renglón, el servicio o el soporte ya se aplicaron. Actualiza el diario.' USING ERRCODE='22023';
END $$;
CREATE TRIGGER rebuild_mixed_hold_post AFTER INSERT ON public.rebuild_post_events
 FOR EACH ROW WHEN(NEW.step='approve') EXECUTE FUNCTION public.rebuild_mixed_hold();
CREATE TRIGGER rebuild_mixed_hold_next AFTER INSERT ON public.rebuild_next_events
 FOR EACH ROW WHEN(NEW.step='approve') EXECUTE FUNCTION public.rebuild_mixed_hold();

-- Solo los servicios tienen una contrapartida que libera el uso original.
-- El resto conserva también las garantías de los índices de los diarios.
DROP INDEX public.rebuild_mixed_line,public.rebuild_mixed_concept,public.rebuild_mixed_proof;
DROP INDEX public.rebuild_settlement_line_once,public.rebuild_next_bank_once;
CREATE UNIQUE INDEX rebuild_settlement_line_once ON public.rebuild_post_events
 (run_id,(detail#>>'{settlement,line}')) WHERE step='approve' AND detail#>>'{settlement,line}' IS NOT NULL AND NOT detail ? 'mixedService';
CREATE UNIQUE INDEX rebuild_next_bank_once ON public.rebuild_next_events
 (company_id,lower(detail#>>'{payment,bank,line}')) WHERE step='approve' AND detail#>>'{payment,bank,line}' IS NOT NULL AND NOT detail ? 'mixedService';

CREATE FUNCTION public.rebuild_mixed_flip(lines jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT jsonb_agg(l||jsonb_build_object('debit',l->'credit','credit',l->'debit') ORDER BY pos)
 FROM jsonb_array_elements(lines) WITH ORDINALITY t(l,pos)
$$;

-- Separar la inspección de la evidencia del filtro de disponibilidad.
-- La reversa debe comprobar la fuente original mientras aún está reservada.
DO $patch$
DECLARE fn regprocedure:='public.rebuild_foreign_candidates(public.rebuild_runs,uuid,public.cfdi_documents,jsonb,text)'::regprocedure;
 ddl text; marker text:='AND NOT EXISTS(SELECT FROM public.rebuild_post_events used WHERE used.run_id=r.id';
BEGIN
 PERFORM set_config('search_path','public',true);
 ddl:=replace(pg_get_functiondef(fn),chr(13),'');
 IF cardinality(string_to_array(ddl,marker))<>2
   OR position('settlement,vatBank,line' IN split_part(ddl,marker,2))=0 THEN RAISE EXCEPTION 'Revisa los egresos conciliados'; END IF;
 EXECUTE replace(split_part(ddl,marker,1),'public.rebuild_foreign_candidates(','public.rebuild_foreign_eligible(')||'; END $function$';
END $patch$;
CREATE OR REPLACE FUNCTION public.rebuild_foreign_candidates(r public.rebuild_runs,bk uuid,doc public.cfdi_documents,state jsonb,chosen text)
RETURNS SETOF jsonb LANGUAGE sql STABLE SET search_path='' SET timezone='UTC' AS $$
 SELECT b FROM public.rebuild_foreign_eligible(r,bk,doc,state,chosen) b
 WHERE NOT EXISTS(SELECT FROM public.rebuild_mixed_holds h WHERE h.scope='run:'||r.id AND h.kind='line' AND h.k=b->>'line')
$$;

CREATE FUNCTION public.rebuild_mixed_valid(co text,yr int,bk uuid,pack uuid,plan jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE r public.rebuild_runs; b jsonb:=plan->'bank'; scope_id text;
BEGIN
 IF plan ? 'reverse' OR NOT (public.rebuild_issuer_supports(co,yr) @> jsonb_build_array(plan->'document')) THEN RETURN false; END IF;
 SELECT t.* INTO r FROM public.rebuild_runs t JOIN public.rebuild_years y ON y.run_id=t.id
   WHERE t.company_id=co AND t.fiscal_year=yr AND y.active_book=bk AND y.enabled;
 scope_id:=coalesce('run:'||r.id,'bank:'||co);
 IF EXISTS(SELECT FROM public.rebuild_mixed_keys(plan) v WHERE NOT EXISTS(SELECT FROM public.rebuild_mixed_holds h
    WHERE h.book=bk AND h.packet=pack AND h.kind=v.kind AND h.k=v.k
      AND h.scope=CASE WHEN v.kind='line' THEN scope_id ELSE 'company:'||co END)) THEN RETURN false; END IF;
 IF r.id IS NULL THEN
   RETURN EXISTS(SELECT FROM public.rebuild_next_events e
     WHERE e.company_id=co AND e.fiscal_year=yr AND e.book=bk AND e.packet=pack AND e.step='approve'
       AND e.detail->'lines'=plan->'lines' AND e.evidence::text=plan#>>'{document,id}'
       AND e.support=plan#>>'{document,digest}' AND e.detail#>'{payment,bank,line}'=b->'line'
       AND EXISTS(SELECT FROM public.rebuild_next_bank_evidence(co,yr) v WHERE v=e.detail#>'{payment,bank}'));
 END IF;
 RETURN EXISTS(SELECT FROM public.rebuild_post_events e JOIN public.rebuild_posted j
      ON j.book=e.book AND j.run_id=e.run_id AND j.packet=e.packet
    WHERE e.run_id=r.id AND e.book=bk AND e.packet=pack AND e.step='approve'
      AND e.detail->'lines'=plan->'lines' AND e.evidence::text=plan#>>'{document,id}'
      AND e.detail#>'{settlement,line}'=b->'line' AND EXISTS(
        SELECT FROM public.rebuild_foreign_eligible(r,bk,NULL,
          jsonb_build_object('includesFee',true,'lastDate',make_date(yr,1,1)),b->>'line') v
        WHERE v=b-ARRAY['opening','bankId','amount']));
END $$;

CREATE FUNCTION public.rebuild_mixed_active(co text,yr int,bk uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH pending AS (
   SELECT v.packet,v.step FROM public.rebuild_fee_vat_events v WHERE v.company_id=co AND v.fiscal_year=yr AND v.book=bk
    ORDER BY v.revision DESC LIMIT 1
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('packet',m.packet,'detail',m.detail,
    'vatLocked',EXISTS(SELECT FROM public.rebuild_vat_active(co,yr,bk) a
       WHERE a.detail#>'{doc,uuid}'=m.detail#>'{item,uuid}' OR a.detail->'links' ? m.packet::text)
      OR EXISTS(SELECT FROM pending WHERE step='prepare'),
    'available',public.rebuild_mixed_valid(co,yr,bk,m.packet,m.detail)) ORDER BY m.revision DESC),'[]')
 FROM public.rebuild_mixed_events m WHERE m.company_id=co AND m.fiscal_year=yr AND m.book=bk AND m.step='approve'
   AND NOT m.detail ? 'reverse' AND NOT public.rebuild_mixed_released(m.book,m.packet)
$$;

DO $patch$
DECLARE line record; fn regprocedure; ddl text;
BEGIN
 PERFORM set_config('search_path','public',true);
 FOR line IN SELECT * FROM (VALUES
   ('rebuild_next_bank_state(text,int)',
     $o$FROM public.rebuild_next_events e WHERE e.company_id=co AND e.fiscal_year=yr AND e.step='approve'$o$,
     $n$FROM public.rebuild_next_events e WHERE e.company_id=co AND e.fiscal_year=yr AND e.step='approve'
     AND e.detail#>'{mixedService,reverse}' IS NULL$n$),
   ('rebuild_next_bank_state(text,int)',
     $o$SELECT FROM public.rebuild_next_events e
        WHERE e.company_id=co AND e.step='approve' AND d.item->>'line' IN (lower(e.detail#>>'{payment,bank,line}'),lower(e.detail#>>'{payment,vatBank,line}'))$o$,
     $n$SELECT FROM public.rebuild_mixed_holds h
        WHERE h.scope='bank:'||co AND h.kind='line' AND h.k=d.item->>'line'$n$),
   ('rebuild_fee_pair_guard()',
     $o$p.run_id=NEW.run_id AND p.step='approve' AND$o$,
     $n$p.run_id=NEW.run_id AND p.step='approve' AND NOT public.rebuild_mixed_released(p.book,p.packet) AND$n$),
   ('rebuild_fee_pair_guard()',
     $o$p.company_id=NEW.company_id AND p.step='approve' AND$o$,
     $n$p.company_id=NEW.company_id AND p.step='approve' AND NOT public.rebuild_mixed_released(p.book,p.packet) AND$n$),
   ('rebuild_fee_used(text,uuid,boolean)',
     $o$WHERE r.company_id=co AND e.step='approve'$o$,
     $n$WHERE r.company_id=co AND e.step='approve' AND e.detail#>'{mixedService,reverse}' IS NULL
        AND NOT public.rebuild_mixed_released(e.book,e.packet)$n$),
   ('rebuild_fee_used(text,uuid,boolean)',
     $o$WHERE e.company_id=co AND e.step='approve'$o$,
     $n$WHERE e.company_id=co AND e.step='approve' AND e.detail#>'{mixedService,reverse}' IS NULL
        AND NOT public.rebuild_mixed_released(e.book,e.packet)$n$),
   ('rebuild_mixed_items(text,jsonb)',
     $o$SELECT FROM public.rebuild_mixed_events e WHERE e.company_id=co AND e.step='approve'
     AND e.detail#>'{item,uuid}'=m.doc->'uuid' AND e.detail#>'{item,n}'=c->'n'$o$,
     $n$SELECT FROM public.rebuild_mixed_holds h WHERE h.scope='company:'||co AND h.kind='item'
     AND h.k=(m.doc->>'uuid')||':'||(c->>'n')$n$),
   ('rebuild_mixed_covered(text,int,uuid,cfdi_documents)',
     $o$m.step='approve' AND m.detail#>>'{item,invoice}'=d.id$o$,
     $n$m.step='approve' AND NOT m.detail ? 'reverse' AND NOT public.rebuild_mixed_released(m.book,m.packet)
     AND m.detail#>>'{item,invoice}'=d.id$n$),
   ('rebuild_vat_options(text,jsonb)',
     $o$AND m.step='approve' AND m.detail#>'{item,uuid}'$o$,
     $n$AND m.step='approve' AND NOT m.detail ? 'reverse' AND NOT public.rebuild_mixed_released(m.book,m.packet)
      AND m.detail#>'{item,uuid}'$n$),
   ('rebuild_vat_pending(text,int,uuid)',
     $o$AND m.book=bk AND m.step='approve'$o$,
     $n$AND m.book=bk AND m.step='approve' AND NOT m.detail ? 'reverse'
      AND NOT public.rebuild_mixed_released(m.book,m.packet)$n$),
   ('exercise_mixed_services(text,int,text,jsonb)',
     $o$'invoice','n','expense','line','document'$o$,$n$'invoice','n','expense','line','document','reverse'$n$),
   ('exercise_mixed_services(text,int,text,jsonb)',
     $o$'issuers',state->'issuers'$o$,
     $n$'active',public.rebuild_mixed_active(p_company,p_year,bk),'issuers',state->'issuers'$n$),
   ('rebuild_mixed_plan(jsonb,jsonb,jsonb)',
     ' SELECT v INTO item FROM',
     $n$ IF cmd ? 'reverse' THEN
   IF cmd ?| ARRAY['invoice','n','expense','line','document'] THEN RAISE invalid_parameter_value; END IF;
   SELECT v->'detail' INTO item FROM jsonb_array_elements(basis->'active') v
    WHERE v->'packet'=cmd->'reverse' AND v @> '{"available":true,"vatLocked":false}';
   IF item IS NULL OR item ? 'reverse' THEN
     RAISE EXCEPTION 'Revisa el soporte y revierte antes el dictamen del CFDI.' USING ERRCODE='22023';
   END IF;
   RETURN item||jsonb_build_object('reverse',cmd->'reverse','lines',public.rebuild_mixed_flip(item->'lines'));
 END IF;
 SELECT v INTO item FROM$n$),
   ('rebuild_mixed_post(rebuild_mixed_events,rebuild_mixed_events,jsonb)',
     $o$ IF batch IS NULL THEN
   details:=$o$,
     $n$ IF plan ? 'reverse' THEN
   details:=jsonb_set(details,'{mixedService,reverse}',plan->'reverse');
 ELSIF batch IS NULL THEN
   details:=$n$),
   ('rebuild_mixed_post(rebuild_mixed_events,rebuild_mixed_events,jsonb)',
     $o$'origin','SERVICIO_CFDI_MIXTO'$o$,
     $n$'origin',CASE WHEN plan ? 'reverse' THEN 'REVERSA_SERVICIO_MIXTO' ELSE 'SERVICIO_CFDI_MIXTO' END$n$)
 ) q(signature,old_part,new_part) LOOP
   fn:=('public.'||line.signature)::regprocedure;
   ddl:=replace(pg_get_functiondef(fn),chr(13),'');
   IF cardinality(string_to_array(ddl,line.old_part))<>2 OR has_function_privilege('anon',fn,'EXECUTE')
      OR has_function_privilege('service_role',fn,'EXECUTE') OR has_function_privilege('authenticated',fn,'EXECUTE')<>(line.signature LIKE 'exercise_%')
     THEN RAISE EXCEPTION 'Revisa el contrato de % en %',fn,line.old_part; END IF;
   EXECUTE replace(ddl,line.old_part,line.new_part);
 END LOOP;
END $patch$;

REVOKE ALL ON FUNCTION public.rebuild_mixed_released(uuid,uuid),public.rebuild_mixed_keys(jsonb),
 public.rebuild_mixed_holding(text,uuid,uuid,uuid,jsonb),public.rebuild_mixed_hold(),public.rebuild_mixed_flip(jsonb),
 public.rebuild_foreign_eligible(public.rebuild_runs,uuid,public.cfdi_documents,jsonb,text),
 public.rebuild_foreign_candidates(public.rebuild_runs,uuid,public.cfdi_documents,jsonb,text),
 public.rebuild_mixed_valid(text,int,uuid,uuid,jsonb),public.rebuild_mixed_active(text,int,uuid)
 FROM PUBLIC,anon,authenticated,authenticator,service_role;
NOTIFY pgrst,'reload schema';
