-- El cierre del primer arrastre necesita el nominal USD del 31 de diciembre.
-- Consultar el diario anterior sigue requiriendo su propio permiso. Reutilizar
-- sólo la validación del puente y devolver al cierre dos escalares por banco.
DO $prior$
DECLARE
 src text; checks text; marker text:='  SELECT c.statement_id,c.version,c.account_id,c.draft_id,c.payload,c.fiscal_year,';
 before_scope text:='access.fiscal_year=r.fiscal_year';
 after_scope text:=$s$access.fiscal_year=r.fiscal_year+1
    JOIN public.rebuild_carry car ON car.company_id=r.company_id AND car.run_id=r.id
      AND car.fiscal_year=access.fiscal_year AND car.ledger->>'book'=opening_book::text$s$;
 old text:=$old$   SELECT (s.payload->>'bankId')::uuid bank_id,(s.payload->>'closing')::numeric closing
   FROM public.rebuild_next_origin(co,yr) o JOIN public.rebuild_books k ON k.run_id=o.batch AND k.kind='draft'
   CROSS JOIN LATERAL public.rebuild_bridge_candidates(k.id) s
   WHERE s.reason IS NULL AND s.payload->>'currency'='USD' AND s.payload->>'status'='verified'
     AND s.payload->>'to'=(first_day-1)::text
     AND EXISTS(SELECT FROM mapped m WHERE m.bank_info->>'currency'='USD')
     AND EXISTS(SELECT FROM public.rebuild_carry c WHERE c.company_id=co AND c.fiscal_year=$2 AND c.run_id=o.batch)$old$;
 new text:=$new$   SELECT s.bank_id,s.closing FROM public.rebuild_carry car
   JOIN public.rebuild_books k ON k.run_id=car.run_id AND k.kind='draft'
   CROSS JOIN LATERAL public.rebuild_next_bank_prior(k.id,(live->>'book')::uuid) s
   WHERE car.company_id=co AND car.fiscal_year=yr AND car.ledger->'book'=live->'book'
     AND EXISTS(SELECT FROM mapped m WHERE m.bank_id=s.bank_id AND m.bank_info->>'currency'='USD')$new$;
BEGIN
 PERFORM set_config('search_path','public',true);
 SELECT replace(prosrc,chr(13),'') INTO STRICT src FROM pg_proc
   WHERE oid='public.rebuild_bridge_candidates(uuid,uuid)'::regprocedure;
 checks:=split_part(src,marker,1);
 IF cardinality(string_to_array(src,marker))<>2 OR cardinality(string_to_array(checks,before_scope))<>2
   OR cardinality(string_to_array(checks,'(selected IS NULL OR e.statement_id=selected)'))<>2 THEN
   RAISE EXCEPTION 'Revisa la validación de diciembre del puente'; END IF;
 checks:=replace(replace(checks,before_scope,after_scope),'(selected IS NULL OR e.statement_id=selected)','TRUE');
 EXECUTE format('CREATE FUNCTION public.rebuild_next_bank_prior(b uuid, opening_book uuid)
    RETURNS TABLE(bank_id uuid,closing numeric)
    LANGUAGE sql STABLE SET search_path='''' SET timezone=''UTC'' AS %L',checks||$query$
  SELECT m.bank_id,min((c.payload->>'closing')::numeric)
  FROM checked c JOIN public.rebuild_next_bank_catalog(c.company_id,c.fiscal_year+1) m
     ON m.bank_id::text=c.payload->>'bankId' AND m.source=c.account_id AND m.bank_info->>'currency'='USD'
  WHERE c.ends=make_date(c.fiscal_year,12,31) AND c.payload->>'status' IS DISTINCT FROM 'withdrawn'
  GROUP BY m.bank_id
  HAVING count(*)=1 AND bool_and(c.issue IS NULL AND c.payload->>'currency'='USD'
     AND c.payload->>'status'='verified' AND c.payload->>'to'=c.ends::text
     AND jsonb_typeof(c.payload->'closing')='number')$query$);
 src:=replace(pg_get_functiondef('public.rebuild_next_bank_close(text,int,jsonb,jsonb)'::regprocedure),chr(13),'');
 IF cardinality(string_to_array(src,old))<>2 THEN RAISE EXCEPTION 'Revisa el control de saldos iniciales'; END IF;
 EXECUTE replace(src,old,new);
END $prior$;
REVOKE ALL ON FUNCTION public.rebuild_next_bank_prior(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role,authenticator;
NOTIFY pgrst,'reload schema';
