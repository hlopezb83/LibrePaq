-- Los auxiliares de 8 % viven en la versión del libro. Crear únicamente
-- en nuevas capturas B y copias de recuperación C, sin tocar A, ventas ni
-- ejercicios existentes. Los códigos 001 y 002 del IVA no cambian de uso.
CREATE FUNCTION public.rebuild_fee_rate_accounts(bk uuid) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NOT EXISTS(SELECT FROM public.rebuild_books b JOIN public.rebuild_accounts a ON a.book_id=b.id
      WHERE b.id=bk AND b.kind IN ('draft','recovery') AND a.code='601-01-005'
        AND a.sat_group='701.10' AND a.postable AND NOT a.is_bank) THEN RETURN; END IF;
 INSERT INTO public.rebuild_accounts(book_id,source_id,code,name,currency,nature,sat_group,postable,is_bank,parent_id,opening)
 SELECT bk,'fee-vat-8/'||c.code,c.code,c.label,'MXN','DEUDORA',c.grp,true,false,
     (SELECT p.id FROM public.rebuild_accounts p WHERE p.book_id=bk AND p.code=c.parent AND NOT p.postable AND NOT p.is_bank),0
 FROM (VALUES
    ('118-01-008','IVA acreditable pagado 8 %','118.01','118-00-000'),
    ('119-01-008','IVA pendiente de acreditar 8 %','119.01','119-00-000')
 ) c(code,label,grp,parent)
 WHERE NOT EXISTS(SELECT FROM public.rebuild_accounts a WHERE a.book_id=bk
    AND (btrim(a.code)=c.code OR a.source_id='fee-vat-8/'||c.code
      OR (a.sat_group=c.grp AND a.postable AND a.name ~ '(^|[^0-9])8[[:space:]]*%')));
END $$;

-- La tasa se obtiene del XML ya validado y su huella. Ni el total del IVA
-- ni una división por la base distinguen las tasas tras redondear centavos.
CREATE FUNCTION public.rebuild_fee_rates(co text,doc jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE raw text; result jsonb;
BEGIN
 SELECT d.xml_raw INTO raw FROM public.cfdi_documents d
   WHERE d.id=doc->>'id' AND d.company_id=co AND upper(d.uuid)=doc->>'uuid'
   AND public.rebuild_doc_digest(d)=doc->>'digest' AND octet_length(d.xml_raw) BETWEEN 1 AND 5242880
   AND d.xml_raw !~* '<![[:space:]]*(DOCTYPE|ENTITY)';
 IF raw IS NULL OR NOT xml_is_well_formed_document(raw) THEN RETURN NULL; END IF;
 SELECT jsonb_agg((x.rate*100)::int ORDER BY x.n) INTO result
   FROM XMLTABLE(XMLNAMESPACES('http://www.sat.gob.mx/cfd/4' AS c),
      '/c:Comprobante/c:Conceptos/c:Concepto' PASSING xmlparse(document raw)
      COLUMNS n FOR ORDINALITY, rate numeric PATH
      'c:Impuestos/c:Traslados/c:Traslado[@Impuesto="002" and @TipoFactor="Tasa"]/@TasaOCuota') x
   HAVING bool_and(coalesce(x.rate IN (0,0.08,0.16),false));
 RETURN result;
EXCEPTION WHEN data_exception OR cardinality_violation THEN RETURN NULL;
END $$;

-- Un cargo previo sin identificación de tasa de 8 % no puede consumir el
-- saldo del auxiliar nuevo aunque ambos importes coincidan al centavo.
CREATE FUNCTION public.rebuild_fee_rate_ok(items jsonb,rates jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT coalesce(bool_and(coalesce(
   CASE rates->>((i->>'n')::int-1)
     WHEN '8' THEN i#>'{fee,vatRate}'='"8"' AND (i#>>'{fee,vatMxn}')::numeric>0
     WHEN '16' THEN NOT (i->'fee' ? 'vatRate')
     WHEN '0' THEN NOT (i->'fee' ? 'vatRate') AND (i#>>'{fee,vatMxn}')::numeric=0
     ELSE false END,false)),false)
 FROM jsonb_array_elements(items) i
$$;
CREATE FUNCTION public.rebuild_fee_rate_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NOT public.rebuild_fee_rate_ok(NEW.detail->'items',public.rebuild_fee_rates(NEW.company_id,NEW.detail->'invoice'))
   THEN RAISE EXCEPTION 'La tasa de IVA documentada de la comisión debe coincidir con la del concepto del CFDI.'
      USING ERRCODE='22023'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER rebuild_fee_match_rate BEFORE INSERT ON public.rebuild_fee_events
 FOR EACH ROW WHEN (NEW.step IN ('prepare','approve') AND NOT NEW.detail ? 'release')
 EXECUTE FUNCTION public.rebuild_fee_rate_guard();

-- Ampliar el control de saldos con el desglose real del comprobante. Una
-- verificación posterior al cotejo también protege los acuses anteriores.
ALTER FUNCTION public.rebuild_vat_options(text,jsonb) RENAME TO rebuild_vat_options_before_rates;
CREATE FUNCTION public.rebuild_vat_options(co text,links jsonb) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' SET timezone='UTC' AS $$
 WITH options AS MATERIALIZED (
   SELECT x,n,public.rebuild_fee_rates(co,x->'doc') rates
   FROM jsonb_array_elements(public.rebuild_vat_options_before_rates(co,links)) WITH ORDINALITY t(x,n)
 )
 SELECT coalesce(jsonb_agg(x||jsonb_build_object(
   'intact',x->'intact'='true' AND rates IS NOT NULL AND NOT EXISTS(
     SELECT FROM jsonb_array_elements(links) l WHERE l#>'{detail,invoice}'=x->'doc'
        AND NOT public.rebuild_fee_rate_ok(l#>'{detail,items}',rates)),
   'vat8',split.v8::numeric(16,2)::text,'vat16',split.v16::numeric(16,2)::text) ORDER BY n),'[]')
 FROM options o CROSS JOIN LATERAL (
   SELECT coalesce(sum((c->>'vat')::numeric) FILTER(WHERE rates->>((c->>'n')::int-1)='8'),0) v8,
          coalesce(sum((c->>'vat')::numeric) FILTER(WHERE rates->>((c->>'n')::int-1)='16'),0) v16
   FROM jsonb_array_elements(x#>'{doc,items}') c
 ) split
$$;

-- Las clases de cuentas del catálogo original se conservan. Cuando se
-- agregó un auxiliar simulado sólo en B/C, su naturaleza es ACTIVO.
DO $patch$
DECLARE line record; fn regprocedure; ddl text;
BEGIN
 PERFORM set_config('search_path','public',true);
 FOR line IN SELECT * FROM (VALUES
 ('rebuild_capture(uuid,jsonb)',
  'INSERT INTO public.rebuild_journals(book_id,source_id,period,original)',
  'PERFORM public.rebuild_fee_rate_accounts(b);
  INSERT INTO public.rebuild_journals(book_id,source_id,period,original)'),
 ('rebuild_recover(public.rebuild_runs,uuid,uuid)',
  'INSERT INTO public.rebuild_journals SELECT dest,source_id',
  'PERFORM public.rebuild_fee_rate_accounts(dest);
 INSERT INTO public.rebuild_journals SELECT dest,source_id'),
 ('rebuild_fee_breakdown(text,date,jsonb,text,numeric,numeric,jsonb,boolean)',
  $o$cmd-ARRAY['amount','vat','document']<>'{}'$o$,
  $n$cmd-ARRAY['amount','vat','document','vatRate']<>'{}'
    OR (cmd ? 'vatRate' AND cmd->'vatRate'<>'"8"')$n$),
 ('rebuild_fee_breakdown(text,date,jsonb,text,numeric,numeric,jsonb,boolean)',
  $o$IF fee<=0 OR tax>fee OR pesos<=0$o$,
  $n$IF (CASE WHEN cmd ? 'vatRate' THEN tax<=0 OR tax<>round(fee*0.08,2)
           ELSE tax>0 AND tax<>round(fee*0.16,2) END)
     OR fee<=0 OR tax>fee OR pesos<=0$n$),
 ('rebuild_fee_breakdown(text,date,jsonb,text,numeric,numeric,jsonb,boolean)',
  $o$a->>'code'='119-01-001' AND a->>'sat_group_code'='119.01'$o$,
  $n$a->>'code'=(CASE WHEN cmd ? 'vatRate' THEN '119-01-008' ELSE '119-01-001' END)
        AND a->>'sat_group_code'='119.01'$n$),
 ('rebuild_fee_breakdown(text,date,jsonb,text,numeric,numeric,jsonb,boolean)',
  $o$'status','pending');$o$,
  $n$'status','pending')||
     CASE WHEN cmd ? 'vatRate' THEN '{"vatRate":"8"}'::jsonb ELSE '{}' END;$n$),
 ('rebuild_fee_sources(text,int,uuid)',
  $o$SELECT jsonb_build_object('packet',e.packet,'day',e.day,$o$,
  $n$SELECT (CASE WHEN e.fee ? 'vatRate' THEN jsonb_build_object('vatRate',e.fee->'vatRate') ELSE '{}'::jsonb END)
    ||jsonb_build_object('packet',e.packet,'day',e.day,$n$),
 ('exercise_fee_vat(text,int,text,jsonb)',
  $o$'treatment','credit','reverse'$o$,$n$'treatment','credit','credit8','reverse'$n$)
 ) v(signature,old_part,new_part)
 LOOP
   fn:=('public.'||line.signature)::regprocedure;
   ddl:=replace(pg_get_functiondef(fn),chr(13),'');
   IF cardinality(string_to_array(ddl,line.old_part))<>2
     OR has_function_privilege('anon',fn,'EXECUTE') OR has_function_privilege('service_role',fn,'EXECUTE')
     OR has_function_privilege('authenticated',fn,'EXECUTE')<>(line.signature LIKE 'exercise_%')
     THEN RAISE EXCEPTION 'Revisa definición y permisos de %',fn; END IF;
   EXECUTE replace(ddl,line.old_part,line.new_part);
 END LOOP;
 FOR fn IN SELECT 'public.rebuild_annual_fee(public.rebuild_runs,uuid,jsonb)'::regprocedure UNION ALL
    SELECT 'public.rebuild_foreign_plan(public.rebuild_runs,uuid,jsonb)'::regprocedure
 LOOP
   ddl:=replace(pg_get_functiondef(fn),chr(13),'');
   IF cardinality(string_to_array(ddl,$o$('601-01-005','119-01-001')$o$))<>2
     OR cardinality(string_to_array(ddl,$o$'type',s->'type'$o$))<>2
     OR cardinality(string_to_array(ddl,'a JOIN jsonb_array_elements(r.source_catalog'))<>2
     OR has_function_privilege('authenticated',fn,'EXECUTE') THEN RAISE EXCEPTION 'Revisa auxiliares de %',fn; END IF;
   ddl:=replace(ddl,$o$('601-01-005','119-01-001')$o$,$n$('601-01-005','119-01-001','119-01-008')$n$);
   ddl:=replace(ddl,$o$'type',s->'type'$o$,$n$'type',CASE WHEN s IS NULL AND a.source_id='fee-vat-8/119-01-008'
      THEN '"ACTIVO"'::jsonb ELSE s->'type' END$n$);
   EXECUTE replace(ddl,'a JOIN jsonb_array_elements(r.source_catalog','a LEFT JOIN jsonb_array_elements(r.source_catalog');
 END LOOP;
END $patch$;

-- Los importes de cada tasa se toman del documento completo. Para una
-- decisión parcial con ambas tasas, el revisor valida el crédito de cada una.
CREATE OR REPLACE FUNCTION public.rebuild_vat_plan(co text,yr int,bk uuid,cmd jsonb,opts jsonb,ledger jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE o jsonb; bill jsonb; previous jsonb; tax numeric; paid numeric; treatment text:=cmd->>'treatment';
 vat8 numeric; vat16 numeric; paid8 numeric; paid16 numeric;
 rows jsonb:='[]'; a text; slot record; proof uuid; support_hash text;
BEGIN
 IF cmd ? 'reverse' THEN
   IF cmd ?| ARRAY['invoice','treatment','credit','credit8'] THEN RAISE invalid_parameter_value; END IF;
   SELECT e.detail INTO previous FROM public.rebuild_vat_active(co,yr,bk) e WHERE e.packet::text=cmd->>'reverse';
   IF previous IS NULL THEN RAISE invalid_parameter_value; END IF;
   SELECT coalesce(jsonb_agg(l||jsonb_build_object('debit',l->'credit','credit',l->'debit') ORDER BY pos),'[]')
     INTO rows FROM jsonb_array_elements(previous->'lines') WITH ORDINALITY t(l,pos);
   RETURN previous||jsonb_build_object('reverse',cmd->'reverse','lines',rows);
 END IF;
 SELECT x INTO o FROM jsonb_array_elements(opts) x WHERE x#>'{doc,id}'=cmd->'invoice'
    AND x @> '{"intact":true,"complete":true,"fresh":true}';
 bill:=o->'doc';
 IF o IS NULL OR EXISTS(SELECT FROM public.rebuild_vat_active(co,yr,bk) e
   WHERE e.detail#>'{doc,uuid}'=bill->'uuid' OR e.detail#>'{doc,id}'=bill->'id')
   THEN RAISE EXCEPTION 'Revisa la vigencia, el cotejo completo y los dictámenes previos.' USING ERRCODE='22023'; END IF;
 tax:=(bill->>'vat')::numeric;
 IF treatment IS NULL OR treatment NOT IN ('credit','expense','partial','zero') OR (tax=0)<>(treatment='zero')
   OR (cmd ? 'credit')<>(treatment='partial') THEN RAISE invalid_parameter_value; END IF;
 IF treatment='partial' THEN
   IF jsonb_typeof(cmd->'credit') IS DISTINCT FROM 'string' OR cmd->>'credit' !~ '^(0|[1-9][0-9]{0,11})[.][0-9]{2}$'
     THEN RAISE invalid_parameter_value; END IF;
   paid:=(cmd->>'credit')::numeric;
   IF paid<=0 OR paid>=tax THEN RAISE invalid_parameter_value; END IF;
 ELSE paid:=CASE WHEN treatment='credit' THEN tax ELSE 0 END; END IF;
 vat8:=(o->>'vat8')::numeric; vat16:=(o->>'vat16')::numeric;
 IF vat8+vat16 IS DISTINCT FROM tax OR vat8<0 OR vat16<0 OR
   ((cmd ? 'credit8') IS DISTINCT FROM (treatment='partial' AND vat8>0 AND vat16>0))
   THEN RAISE invalid_parameter_value; END IF;
 IF cmd ? 'credit8' THEN
   IF jsonb_typeof(cmd->'credit8') IS DISTINCT FROM 'string' OR cmd->>'credit8' !~ '^(0|[1-9][0-9]{0,11})[.][0-9]{2}$'
     THEN RAISE invalid_parameter_value; END IF;
   paid8:=(cmd->>'credit8')::numeric;
 ELSE paid8:=CASE WHEN vat16=0 THEN paid WHEN treatment='credit' THEN vat8 ELSE 0 END; END IF;
 paid16:=paid-paid8;
 IF paid8 NOT BETWEEN 0 AND vat8 OR paid16 NOT BETWEEN 0 AND vat16
    THEN RAISE EXCEPTION 'Revisa el importe acreditable de cada tasa de IVA.' USING ERRCODE='22023'; END IF;
 FOR slot IN SELECT * FROM (VALUES
    ('118-01-001','118.01','ACTIVO',paid16),('118-01-008','118.01','ACTIVO',paid8),
    ('601-01-012','601.84','GASTOS',tax-paid),
    ('119-01-001','119.01','ACTIVO',-vat16),('119-01-008','119.01','ACTIVO',-vat8)) q(code,grp,typ,amt) WHERE amt<>0
 LOOP
   SELECT min(c->>'id') INTO a FROM jsonb_array_elements(ledger->'accounts') c
    WHERE c->>'company_id'=co AND c->>'code'=slot.code AND c->>'sat_group_code'=slot.grp
     AND c->>'type'=slot.typ AND c->>'nature'='DEUDORA' AND c->>'currency'='MXN' AND c->'is_affectable'='true'
    HAVING count(*)=1;
   IF a IS NULL OR (slot.amt<0 AND NOT EXISTS(SELECT FROM public.rebuild_balances(ledger)
      WHERE acc->>'id'=a AND net>=-slot.amt))
     THEN RAISE EXCEPTION 'Falta un auxiliar de IVA del libro o el saldo pendiente es insuficiente.' USING ERRCODE='22023'; END IF;
   rows:=rows||jsonb_build_array(jsonb_build_object('account',a,'currency','MXN','rate','1',
      'nominal',abs(slot.amt)::numeric(16,2)::text,'debit',greatest(slot.amt,0)::numeric(16,2)::text,
      'credit',greatest(-slot.amt,0)::numeric(16,2)::text));
 END LOOP;
 SELECT u.id,d->>'digest' INTO STRICT proof,support_hash FROM (
   SELECT e.evidence id FROM public.rebuild_post_events e JOIN public.rebuild_runs r ON r.id=e.run_id
     WHERE r.company_id=co AND r.fiscal_year=yr AND e.book=bk AND e.packet::text=o->>'payment' AND e.step='approve'
   UNION ALL SELECT e.evidence FROM public.rebuild_next_events e WHERE e.company_id=co AND e.fiscal_year=yr
     AND e.book=bk AND e.packet::text=o->>'payment' AND e.step='approve') u
   JOIN jsonb_array_elements(public.rebuild_documents(co,yr)) d ON d->>'id'=u.id::text AND d->>'kind'='support';
 RETURN jsonb_build_object('doc',bill,'links',o->'links','checkedAt',o->'checkedAt','treatment',treatment,
    'credit',paid::numeric(16,2)::text,'expense',(tax-paid)::numeric(16,2)::text,
    'vat8',vat8::numeric(16,2)::text,'vat16',vat16::numeric(16,2)::text,
    'credit8',paid8::numeric(16,2)::text,'credit16',paid16::numeric(16,2)::text,
    'date',bill->'day','period',extract(month FROM (bill->>'day')::date)::int,
    'lines',rows,'proof',proof,'support',support_hash);
END $$;
REVOKE ALL ON FUNCTION public.rebuild_fee_rate_accounts(uuid),public.rebuild_fee_rates(text,jsonb),
 public.rebuild_fee_rate_ok(jsonb,jsonb),public.rebuild_fee_rate_guard(),
 public.rebuild_vat_options_before_rates(text,jsonb),public.rebuild_vat_options(text,jsonb),
 public.rebuild_vat_plan(text,int,uuid,jsonb,jsonb,jsonb) FROM PUBLIC,anon,authenticated,authenticator,service_role;
NOTIFY pgrst,'reload schema';
