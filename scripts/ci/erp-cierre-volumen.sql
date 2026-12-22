-- Sólo desde erp-cierre-volumen.mjs. Se necesitan transacciones confirmadas para probar
-- la concurrencia por el socket local de PostgreSQL. El contenedor se elimina al terminar.
SET statement_timeout='180s';
SET lock_timeout='10s';
DO $local$
BEGIN
  IF current_database()<>'postgres' OR inet_server_addr() IS NOT NULL
    OR current_setting('erp.fixture',true) IS DISTINCT FROM 'cierre-volumen'
    OR current_setting('cron.launch_active_jobs',true) IS DISTINCT FROM 'off'
    OR coalesce(current_setting('erp.journals',true),'') NOT IN ('3072','30720')
    OR coalesce(current_setting('erp.groups',true),'') NOT IN ('4','32')
    OR EXISTS (SELECT FROM auth.users)
    OR EXISTS (SELECT FROM public.companies WHERE id NOT IN
      ('comp_tnn_01','comp_cib_02','comp_tlb_03','comp_cfc_04','comp_hdl_05'))
    OR EXISTS (SELECT FROM public.polizas) THEN
    RAISE EXCEPTION 'Se necesita una instalación desechable y vacía';
  END IF;
END $local$;
CREATE EXTENSION IF NOT EXISTS dblink WITH SCHEMA extensions;
BEGIN;
INSERT INTO auth.users(id,email) VALUES ('81000000-0000-4000-8000-000000000045','volumen@example.test');
INSERT INTO public.organizations(id,name,owner_user_id)
 VALUES ('org45','Ensayo','81000000-0000-4000-8000-000000000045');
INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal,current_year,current_period)
 SELECT co,'81000000-0000-4000-8000-000000000045','org45',co,rfc,'601','64000',2026,12
 FROM (VALUES ('volume','AAA010101AAA'),('other','BBB010101BBB')) t(co,rfc);
INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,sat_group_code)
 SELECT prefix||i,'volume',major||'-01-'||lpad(i::text,3,'0'),prefix||i,kind,nature,3,major||'.01'
 FROM generate_series(1,current_setting('erp.groups')::int) i CROSS JOIN (VALUES
  ('sale','401','INGRESOS','ACREEDORA'),('cost','501','COSTOS','DEUDORA'),
  ('expense','601','GASTOS','DEUDORA')) t(prefix,major,kind,nature);
INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,sat_group_code)
 VALUES ('bank','volume','102-01-001','Bancos','ACTIVO','DEUDORA',3,'102.01'),
        ('profit','volume','305-01-001','Resultado','CAPITAL','ACREEDORA',3,'305.01');

-- Cada doce pólizas se rota la cuenta. Los dos ejercicios cubren los doce meses.
CREATE TEMP TABLE sample AS
 SELECT 'p'||y||'-'||i AS id,y,i,1+(i-1)%12 AS month,1+((i-1)/12)%current_setting('erp.groups')::int AS sub
 FROM (VALUES (2025,4),(2026,1)) t(y,divisor)
 CROSS JOIN LATERAL generate_series(1,current_setting('erp.journals')::int/divisor) i;
INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto)
 SELECT id,'volume','DIARIO',i,make_date(y,month,15),y,month,'Asiento sintético' FROM sample;
INSERT INTO public.poliza_movements(id,poliza_id,account_id,account_code,account_name,cargo,abono)
 SELECT s.id||'-'||a.id,s.id,a.id,a.code,a.name,t.cargo,t.abono FROM sample s
 CROSS JOIN LATERAL (VALUES ('bank',100,0),('sale'||s.sub,0,123.45),
    ('cost'||s.sub,10,0),('expense'||s.sub,13.45,0)) t(aid,cargo,abono)
 JOIN public.accounts a ON a.id=t.aid;
INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto)
 VALUES ('usd','volume','DIARIO',1,'2026-12-31',2026,13,'Ajuste USD');
INSERT INTO public.poliza_movements(id,poliza_id,account_id,account_code,account_name,cargo,abono,referencia)
 VALUES ('usd-a','usd','expense1','601-01-001','expense1',4.99,0,'CIERRE-USD-13'),
        ('usd-b','usd','bank','102-01-001','Bancos',0,4.99,'CIERRE-USD-13');
INSERT INTO public.period_locks(company_id,ejercicio,periodo,is_locked) VALUES ('volume',2026,12,true);
COMMIT;
ANALYZE public.accounts;
ANALYZE public.polizas;
ANALYZE public.poliza_movements;

-- Oráculo aritmético independiente de los movimientos almacenados.
CREATE TEMP TABLE expected AS
 WITH n AS (SELECT current_setting('erp.journals')::int AS size, current_setting('erp.groups')::int AS k)
 SELECT 'sale'||i AS id,123.45*size/k AS amount FROM n,generate_series(1,k) i
 UNION ALL SELECT 'cost'||i,-10.00*size/k FROM n,generate_series(1,k) i
 UNION ALL SELECT 'expense'||i,-13.45*size/k-CASE WHEN i=1 THEN 4.99 ELSE 0 END FROM n,generate_series(1,k) i
 UNION ALL SELECT 'profit',-(100*size-4.99) FROM n;
CREATE TEMP TABLE inputs AS SELECT jsonb_agg(jsonb_build_object('account_id',id,
  'cargo',greatest(amount,0),'abono',greatest(-amount,0)) ORDER BY id) AS moves FROM expected;
CREATE TEMP TABLE timings (event text PRIMARY KEY, ms numeric, answer jsonb, rpc_ms numeric, deferred_ms numeric);
CREATE TEMP TABLE original (rows_before jsonb);
CREATE TEMP TABLE baseline AS SELECT (SELECT count(*) FROM public.polizas) AS polizas,
  (SELECT count(*) FROM public.poliza_movements) AS partidas;

-- Cada medición incluye la confirmación efectiva y ambos controles diferidos de partida doble.
DO $run$
DECLARE
  payload jsonb:=(SELECT moves FROM inputs);
  answer jsonb;
  started timestamptz;
  saved timestamptz;
  checked timestamptz;
  elapsed numeric;
  saved_rows jsonb;
BEGIN
  FOR i IN 0..5 LOOP
    SET LOCAL ROLE authenticated;
    SET LOCAL request.jwt.claims='{"sub":"81000000-0000-4000-8000-000000000045","role":"authenticated"}';
    started:=clock_timestamp();
    answer:=public.erp_close_year('volume',2026,'{}',payload,false);
    saved:=clock_timestamp();
    SET CONSTRAINTS ALL IMMEDIATE;
    checked:=clock_timestamp();
    COMMIT;
    elapsed:=round(extract(epoch FROM clock_timestamp()-started)*1000,2);
    INSERT INTO timings VALUES ('run'||i,elapsed,answer,
      round(extract(epoch FROM saved-started)*1000,2),round(extract(epoch FROM checked-saved)*1000,2));
    SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) INTO saved_rows
      FROM public.poliza_movements m WHERE m.poliza_id=answer->>'polizaId';
    IF i=0 THEN
      INSERT INTO original VALUES (saved_rows);
    ELSIF saved_rows IS DISTINCT FROM (SELECT rows_before FROM original) THEN
      RAISE EXCEPTION 'Se reescribieron partidas idénticas en el intento %',i;
    END IF;
  END LOOP;
END $run$;

-- Una edición de una partida del ejercicio debe abortar el cierre sin sustituirlo.
DO $busy$
DECLARE
  payload jsonb:=(SELECT moves FROM inputs);
  previous jsonb;
  started timestamptz;
  elapsed numeric;
  locked_id text;
BEGIN
  SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) INTO previous FROM public.poliza_movements m
    WHERE poliza_id=(SELECT answer->>'polizaId' FROM timings WHERE event='run0');
  PERFORM extensions.dblink_connect('editor',
    'host=/var/run/postgresql dbname=postgres user=supabase_admin options=-cstatement_timeout=15000');
  PERFORM extensions.dblink_exec('editor','BEGIN');
  SELECT id INTO STRICT locked_id FROM extensions.dblink('editor',format(
    'SELECT id FROM public.poliza_movements WHERE id=%L FOR UPDATE',
    'p2026-'||current_setting('erp.journals')||'-bank')) AS held(id text);
  SET LOCAL ROLE authenticated;
  SET LOCAL request.jwt.claims='{"sub":"81000000-0000-4000-8000-000000000045","role":"authenticated"}';
  started:=clock_timestamp();
  BEGIN
    PERFORM public.erp_close_year('volume',2026,'{}',payload,true);
    RAISE EXCEPTION 'Se aceptó un cierre durante la edición';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'CIERRE_EN_CURSO:%' THEN RAISE; END IF;
  END;
  elapsed:=round(extract(epoch FROM clock_timestamp()-started)*1000,2);
  RESET ROLE;
  PERFORM extensions.dblink_exec('editor','ROLLBACK');
  PERFORM extensions.dblink_disconnect('editor');
  IF previous IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.poliza_movements m
      WHERE poliza_id=(SELECT answer->>'polizaId' FROM timings WHERE event='run0'))
    OR (SELECT current_period FROM public.companies WHERE id='volume') IS DISTINCT FROM 12 THEN
    RAISE EXCEPTION 'La contención alteró las partidas o el periodo';
  END IF;
  INSERT INTO timings VALUES ('busy',elapsed,NULL);
END $busy$;

-- En dos sesiones independientes, el cierre de una empresa y el candado de otra.
-- Comprobar quién bloquea a quién sin alargar artificialmente la transacción del cierre.
DO $wait$
DECLARE
  sock text:='host=/var/run/postgresql dbname=postgres user=supabase_admin options=-cstatement_timeout=15000';
  closing integer;
  writer integer;
  response jsonb;
  elapsed numeric;
  blocked boolean;
BEGIN
  PERFORM extensions.dblink_connect('closing',sock);
  PERFORM extensions.dblink_connect('writer',sock);
  SELECT pid INTO STRICT closing FROM extensions.dblink('closing','SELECT pg_backend_pid()') AS t(pid integer);
  SELECT pid INTO STRICT writer FROM extensions.dblink('writer','SELECT pg_backend_pid()') AS t(pid integer);
  PERFORM extensions.dblink_exec('closing','SET ROLE authenticated');
  PERFORM extensions.dblink_exec('closing',$sql$SET request.jwt.claims=
    '{"sub":"81000000-0000-4000-8000-000000000045","role":"authenticated"}'$sql$);
  PERFORM extensions.dblink_send_query('closing',format(
    'SELECT public.close_year_poliza_atomic(''volume'',2026,''{}'',%L,false)',(SELECT moves FROM inputs)));
  FOR i IN 1..5000 LOOP
    EXIT WHEN EXISTS (SELECT FROM pg_locks WHERE pid=closing AND relation='public.period_locks'::regclass
        AND mode='ShareLock' AND granted) OR extensions.dblink_is_busy('closing')=0;
    PERFORM pg_sleep(0.001);
  END LOOP;
  PERFORM extensions.dblink_send_query('writer',$sql$
    INSERT INTO public.period_locks(company_id,ejercicio,periodo,is_locked)
      VALUES ('other',2026,7,true) RETURNING round(extract(epoch FROM clock_timestamp()-statement_timestamp())*1000,2)
  $sql$);
  FOR i IN 1..5000 LOOP
    blocked:=closing=ANY(pg_blocking_pids(writer));
    EXIT WHEN blocked OR extensions.dblink_is_busy('writer')=0;
    PERFORM pg_sleep(0.001);
  END LOOP;
  SELECT result INTO STRICT response FROM extensions.dblink_get_result('closing') AS t(result jsonb);
  SELECT ms INTO STRICT elapsed FROM extensions.dblink_get_result('writer') AS t(ms numeric);
  PERFORM extensions.dblink_disconnect('closing');
  PERFORM extensions.dblink_disconnect('writer');
  IF blocked IS NOT TRUE OR NOT public.is_period_locked('other',2026,7) THEN
    RAISE EXCEPTION 'No se comprobó la espera del candado de la segunda empresa';
  END IF;
  INSERT INTO timings VALUES ('other',elapsed,response);
END $wait$;

DO $check$
DECLARE
  closing_id text:=(SELECT answer->>'polizaId' FROM timings WHERE event='run0');
BEGIN
  IF (SELECT count(*) FROM timings WHERE answer IS NOT NULL)<>7
    OR EXISTS (SELECT FROM timings WHERE answer IS NOT NULL AND (
        answer->>'polizaId' IS DISTINCT FROM closing_id OR answer->>'folio' IS DISTINCT FROM '2'
        OR answer->'closed' IS DISTINCT FROM 'true'::jsonb
        OR (answer->>'utilidadTraspasada')::numeric IS DISTINCT FROM -(SELECT amount FROM expected WHERE id='profit')))
    OR (SELECT count(*) FROM public.polizas WHERE origin='CIERRE_ANUAL')<>1
    OR (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.poliza_movements m
      WHERE m.poliza_id=closing_id) IS DISTINCT FROM (SELECT rows_before FROM original)
    OR (SELECT count(*) FROM public.audit_logs WHERE entity_type='polizas' AND entity_id=closing_id
        AND actor_user_id='81000000-0000-4000-8000-000000000045' AND action='INSERT')<>1
    OR (SELECT count(*) FROM public.audit_logs WHERE entity_type='polizas' AND entity_id=closing_id
        AND actor_user_id='81000000-0000-4000-8000-000000000045' AND action='UPDATE')<>6
    OR (SELECT count(*) FROM public.polizas)<>(SELECT polizas+1 FROM baseline)
    OR (SELECT count(*) FROM public.poliza_movements)<>(SELECT partidas+(SELECT count(*) FROM expected) FROM baseline)
    OR EXISTS ((SELECT id,amount FROM expected) EXCEPT ALL
      (SELECT account_id,cargo-abono FROM public.poliza_movements WHERE poliza_id=closing_id))
    OR EXISTS (SELECT FROM public.poliza_movements m JOIN public.polizas p ON p.id=m.poliza_id
        JOIN public.accounts a ON a.id=m.account_id
        WHERE p.company_id='volume' AND p.ejercicio=2026 AND a.type IN ('INGRESOS','COSTOS','GASTOS')
        GROUP BY a.id HAVING sum(m.cargo-m.abono)<>0)
    OR (SELECT count(*) FROM public.poliza_movements WHERE poliza_id='usd'
        AND referencia='CIERRE-USD-13' AND cargo+abono=4.99 AND id IN ('usd-a','usd-b'))<>2
    OR NOT public.is_period_locked('volume',2026,12)
    OR EXISTS (SELECT FROM public.polizas WHERE company_id='other') THEN
    RAISE EXCEPTION 'Saldos, identidad de cierre, periodos o aislamiento incorrectos';
  END IF;
END $check$;

-- Fuera del cronómetro, simular inconsistencias sobre el cierre previamente confirmado.
BEGIN;
DO $repair$
DECLARE
  payload jsonb:=(SELECT moves FROM inputs);
  closing_id text:=(SELECT answer->>'polizaId' FROM timings WHERE event='run0');
  answer jsonb;
  original_rows jsonb;
  live_rows jsonb;
  before_ids text[];
  after_ids text[];
  change text;
BEGIN
  SELECT jsonb_agg(to_jsonb(m)-'id' ORDER BY line_position),array_agg(id ORDER BY id)
    INTO original_rows,before_ids FROM public.poliza_movements m WHERE poliza_id=closing_id;
  FOREACH change IN ARRAY ARRAY['importe','orden','metadato','nombre'] LOOP
    IF change='importe' THEN
      UPDATE public.poliza_movements SET
        cargo=CASE WHEN account_id='sale1' THEN cargo+0.01 ELSE cargo END,
        abono=CASE WHEN account_id='profit' THEN abono+0.01 ELSE abono END
      WHERE poliza_id=closing_id AND account_id IN ('sale1','profit');
    ELSIF change='orden' THEN
      UPDATE public.poliza_movements SET line_position=500 WHERE poliza_id=closing_id AND line_position=1;
    ELSIF change='metadato' THEN
      UPDATE public.poliza_movements SET payment_method_sat='03' WHERE poliza_id=closing_id AND line_position=1;
    ELSE
      UPDATE public.poliza_movements SET account_name='Nombre anterior' WHERE poliza_id=closing_id AND line_position=1;
    END IF;
    IF NOT FOUND THEN RAISE EXCEPTION 'Caso sin preparar %',change; END IF;
    SET CONSTRAINTS ALL IMMEDIATE;
    SET CONSTRAINTS ALL DEFERRED;
    SET LOCAL ROLE authenticated;
    SET LOCAL request.jwt.claims='{"sub":"81000000-0000-4000-8000-000000000045","role":"authenticated"}';
    answer:=public.erp_close_year('volume',2026,'{}',payload,false);
    SET CONSTRAINTS ALL IMMEDIATE;
    SET CONSTRAINTS ALL DEFERRED;
    RESET ROLE;
    SELECT jsonb_agg(to_jsonb(m)-'id' ORDER BY line_position),array_agg(id ORDER BY id)
      INTO live_rows,after_ids FROM public.poliza_movements m WHERE poliza_id=closing_id;
    IF answer->>'polizaId' IS DISTINCT FROM closing_id OR live_rows IS DISTINCT FROM original_rows
      OR after_ids IS NOT DISTINCT FROM before_ids THEN RAISE EXCEPTION 'No se corrigió %',change; END IF;
    before_ids:=after_ids;
  END LOOP;

  -- La póliza idéntica a la solicitud anterior ya no sirve tras entrar un nuevo gasto.
  SET LOCAL ROLE authenticated;
  PERFORM public.upsert_poliza_atomic('volume',
    '{"id":"new-expense","fecha":"2026-12-31","ejercicio":2026,"periodo":13,"tipo":"DIARIO","concepto":"Gasto"}',
    '[{"accountId":"expense1","cargo":1},{"accountId":"bank","abono":1}]');
  BEGIN
    PERFORM public.close_year_poliza_atomic('volume',2026,'{}',payload,true);
    RAISE EXCEPTION 'Se reutilizó una balanza obsoleta';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'CIERRE_DESACTUALIZADO:%' THEN RAISE; END IF;
  END;
  RESET ROLE;
  IF (SELECT array_agg(id ORDER BY id) FROM public.poliza_movements WHERE poliza_id=closing_id)
      IS DISTINCT FROM before_ids OR (SELECT current_period FROM public.companies WHERE id='volume')<>12
    THEN RAISE EXCEPTION 'El rechazo alteró las partidas o la empresa'; END IF;
END $repair$;
ROLLBACK;
SELECT jsonb_build_object(
  'postgres',current_setting('server_version'),'polizas',polizas,'partidas',partidas,
  'utilidad',-(SELECT amount FROM expected WHERE id='profit'),
  'renglones',(SELECT count(*) FROM expected),
  'mediciones',(SELECT jsonb_agg(jsonb_build_object('total_ms',ms,'rpc_ms',rpc_ms,
    'diferidos_ms',deferred_ms) ORDER BY event) FROM timings WHERE event LIKE 'run%'),
  'rechazo_edicion_ms',(SELECT ms FROM timings WHERE event='busy'),
  'candado_otra_empresa_ms',(SELECT ms FROM timings WHERE event='other')
) FROM baseline;
