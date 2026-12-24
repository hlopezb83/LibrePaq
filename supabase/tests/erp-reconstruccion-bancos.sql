-- Dos perfiles. El soporte se genera en memoria, sin archivos de clientes ni envíos.
BEGIN;

CREATE FUNCTION pg_temp.rb_pdf() RETURNS bytea LANGUAGE sql IMMUTABLE AS $$
  SELECT convert_to(E'%PDF-1.4\nSoporte de ensayo bancario\n%%EOF','UTF8')
$$;

CREATE FUNCTION pg_temp.rb_evidence() RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT 'sha256:'||encode(sha256(pg_temp.rb_pdf()),'hex')
$$;

-- Cada llamada pasa por la RPC pública. Repetir un request con el mismo corte reproduce su huella.
CREATE FUNCTION pg_temp.rb_call(who uuid, v jsonb, act text, details jsonb,
  req uuid DEFAULT gen_random_uuid()) RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',who,'role','authenticated')::text,true);
  RETURN public.rebuild_exercise('ensayo-bancos-2026',2026,act,details||jsonb_build_object(
    'request',req,'run',v->'run','revision',v->'revision',
    'evidence',pg_temp.rb_evidence()));
END $$;

CREATE FUNCTION pg_temp.rb_reject(who uuid, v jsonb, act text, details jsonb, label text,
  expected text DEFAULT '22023', prefix text DEFAULT '') RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    PERFORM pg_temp.rb_call(who,v,act,details);
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE<>expected OR NOT starts_with(SQLERRM,prefix) THEN
      RAISE EXCEPTION 'Caso %. Error imprevisto % %',label,SQLSTATE,SQLERRM;
    END IF;
    RETURN;
  END;
  RAISE EXCEPTION 'Se permitió %',label;
END $$;

CREATE FUNCTION pg_temp.rb_part(line_id uuid,movement_id text,nominal text,rate text DEFAULT '1',
  mxn text DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('line',line_id,'movement',movement_id,'nominal',nominal,'rate',rate,
    'mxn',coalesce(mxn,nominal))
$$;

CREATE FUNCTION pg_temp.rb_approve(id uuid) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('proposal',id,'decision','approve')
$$;

DO $qa$
DECLARE
  co constant text:='ensayo-bancos-2026'; yr constant integer:=2026;
  reviewer uuid:=gen_random_uuid(); prep uuid:=gen_random_uuid(); org uuid:=gen_random_uuid();
  token text:=repeat('f',64); catalog jsonb; i integer; orig uuid; draft uuid; bank uuid[];
  v jsonb; before_action jsonb; view_data jsonb; data jsonb; reply jsonb; prop uuid; req uuid;
  deposit uuid:=gen_random_uuid(); fee1 uuid:=gen_random_uuid(); fee2 uuid:=gen_random_uuid();
  usd uuid:=gen_random_uuid(); one uuid:=gen_random_uuid(); two uuid:=gen_random_uuid();
  open_line uuid:=gen_random_uuid(); parts jsonb; m jsonb; l jsonb; rel text; role_name text;
  transit jsonb:=jsonb_build_array(jsonb_build_object('id','pendiente-01','amount','-20.00',
    'evidence',pg_temp.rb_evidence()));
  reason jsonb:='{"reason":"Aplicación revisada contra comprobante de la operación"}';
BEGIN
  -- Los datos de simulación no pueden editarse por tablas ni mediante funciones de apoyo.
  FOR rel IN SELECT c.oid::regclass::text FROM pg_class c
    WHERE c.relnamespace='public'::regnamespace AND c.relkind='r' AND starts_with(c.relname,'rebuild_')
  LOOP
    FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
      IF has_table_privilege(role_name,rel,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        OR has_any_column_privilege(role_name,rel,'SELECT,INSERT,UPDATE,REFERENCES')
        OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid=rel::regclass)
        THEN RAISE EXCEPTION 'Permiso de tabla improcedente % %',role_name,rel; END IF;
    END LOOP;
  END LOOP;
  INSERT INTO auth.users(id,email) VALUES(reviewer,reviewer||'@example.test'),(prep,prep||'@example.test');
  INSERT INTO public.user_profiles(id,email,platform_role,status)
    VALUES(reviewer,reviewer||'@example.test','NONE','ACTIVO'),(prep,prep||'@example.test','NONE','ACTIVO')
    ON CONFLICT(id) DO UPDATE SET platform_role='NONE',status='ACTIVO';
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Laboratorio',reviewer);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,reviewer,co,'Prueba','AAA010101AAA','601','64000');
  INSERT INTO public.workspace_members(id,workspace_id,user_id,email,role,invited_by,status,access_scope)
    VALUES('aux-bancos-qa',co,prep,prep||'@example.test','AUXILIAR',reviewer,'ACTIVO','ALL_COMPANIES');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reviewer,'role','authenticated')::text,true);
  PERFORM public.lc_set_enabled(co,true);
  INSERT INTO public.fiscal_firms(workspace_id,owner_user_id,verification_ref) VALUES(co,reviewer,'ensayo');
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash,source_paused)
    VALUES(co,org,'AAA010101AAA','2026-01-01',token,true);
  INSERT INTO public.erp27_pilot VALUES(co);
  SELECT jsonb_agg(jsonb_build_object('bankId',gen_random_uuid(),'currency',CASE WHEN n IN (2,4) THEN 'USD' ELSE 'MXN' END,
    'bank',CASE WHEN n IN (3,4) THEN 'BASE' ELSE 'BBVA' END,'last4','500'||n) ORDER BY n) INTO catalog
    FROM generate_series(1,5) n;
  PERFORM public.erp27_publish_banks(token,org,catalog);
  PERFORM public.fiscal_manage_staff(co,'aux-bancos-qa',prep::text,true);
  INSERT INTO public.rebuild_access VALUES(co,yr,reviewer,'review'),(co,yr,prep,'prepare');

  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,currency,parent_code)
    VALUES('root',co,'102-01-000','Bancos','ACTIVO','DEUDORA',2,false,'102.01','MXN',NULL),
          ('gen',co,'102-01-001','Banco genérico','ACTIVO','DEUDORA',3,true,'102.01','MXN','102-01-000'),
          ('in',co,'401-01-001','Ingreso','INGRESOS','ACREEDORA',3,true,'401.01','MXN',NULL),
          ('out',co,'601-01-001','Gasto','GASTOS','DEUDORA',3,true,'601.01','MXN',NULL);
  INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,origin,review_status)
    SELECT 'pol-'||n,co,CASE WHEN n=3 THEN 'EGRESO' ELSE 'INGRESO' END,n,make_date(yr,10,5+n),
      yr,10,'Documento de prueba '||n,'ADD_AUTO','APROBADA'
    FROM generate_series(1,6) n;
  INSERT INTO public.poliza_movements(id,poliza_id,account_id,account_code,account_name,cargo,abono)
    SELECT 'mov-'||n||'-'||a.id,'pol-'||n,a.id,a.code,a.name,
      CASE WHEN (a.id='gen')=(x>0) THEN abs(x) ELSE 0 END,
      CASE WHEN (a.id='gen')<>(x>0) THEN abs(x) ELSE 0 END
    FROM (VALUES(1,60),(2,40),(3,-100),(4,1755.73),(5,80),(6,120)) amounts(n,x)
    JOIN public.accounts a ON a.company_id=co AND a.id IN ('gen',CASE WHEN x>0 THEN 'in' ELSE 'out' END);

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',prep,'role','authenticated')::text,true);
  PERFORM public.fiscal_dossier(co,202601,jsonb_build_object('action','upload','pdf',encode(pg_temp.rb_pdf(),'base64'),
    'data','{"kind":"support","rfc":"AAA010101AAA","name":"Bancos.pdf","folio":"B-1","reason":"Ensayo de control",
      "replaces":"","reference":"","paidOn":"","update":0,"surcharge":0,"concepts":[]}'::jsonb));
  v:=public.rebuild_exercise(co,yr,'start',jsonb_build_object('request',gen_random_uuid()));
  SELECT (x->>'id')::uuid INTO STRICT orig FROM jsonb_array_elements(v#>'{books,snapshot,accounts}') x
    WHERE x->>'code'='102-01-001';
  draft:=(v#>>'{books,draft,id}')::uuid;
  FOR i IN 1..5 LOOP
    v:=pg_temp.rb_call(reviewer,v,'bank',jsonb_build_object('code','102-01-00'||i,
      'bankId',catalog->(i-1)->>'bankId','validFrom',CASE WHEN i=4 THEN '2026-08-19' ELSE '2026-01-01' END));
  END LOOP;
  SELECT array_agg((x->>'id')::uuid ORDER BY x->>'code') INTO bank
    FROM jsonb_array_elements(v#>'{books,draft,accounts}') x WHERE x->>'bankId' IS NOT NULL;
  IF cardinality(bank) IS DISTINCT FROM 5 OR orig=ANY(bank) THEN RAISE EXCEPTION 'Catálogo bancario de B'; END IF;

  -- El saldo bancario puede diferir del auxiliar, pero la apertura debe explicar la diferencia.
  data:=jsonb_build_object('accountId',bank[1],'date','2026-01-01','currency','MXN',
    'nominal','980.00','bankBalance','1000.00','mxn','980.00','rate','1','transit',transit);
  PERFORM pg_temp.rb_reject(reviewer,v,'opening',data,'preparación por el revisor','42501');
  PERFORM pg_temp.rb_reject(prep,v,'opening',jsonb_set(data,'{transit,0,evidence}',to_jsonb('sha256:'||repeat('0',64))),
    'soporte de apertura válido con tránsito sin documento','P0001');
  PERFORM pg_temp.rb_reject(prep,v,'opening',data||'{"transit":[]}','diferencia sin soporte','P0001','El saldo bancario');
  PERFORM pg_temp.rb_reject(prep,v,'opening',data||jsonb_build_object('transit',transit||transit),
    'doble uso del tránsito','P0001','Partida en tránsito inválida');
  PERFORM pg_temp.rb_reject(prep,v,'opening',data||'{"date":"2026-08-19"}',
    'confundir arranque de ERP con apertura','P0001','Apertura fuera de vigencia');
  PERFORM pg_temp.rb_reject(prep,v,'opening',data||'{"nominal":980}',
    'convertir número JSON sin escala en dinero','P0001','Importe decimal inválido');
  PERFORM pg_temp.rb_reject(prep,v,'opening',data||jsonb_build_object('accountId',orig),
    'abrir el 001 del corte histórico','P0001');
  prop:=gen_random_uuid(); before_action:=v;
  v:=pg_temp.rb_call(prep,v,'opening',data,prop);
  IF v IS DISTINCT FROM pg_temp.rb_call(prep,before_action,'opening',data,prop)
    OR NOT EXISTS(SELECT FROM jsonb_array_elements(v#>'{cash,openings}') o
      WHERE o->>'status'='pending' AND o->>'proposal'=prop::text)
    OR NOT EXISTS(SELECT FROM jsonb_array_elements(v#>'{books,draft,accounts}') a
      WHERE a->>'id'=bank[1]::text AND a->'opening'='null')
    THEN RAISE EXCEPTION 'Apertura pendiente aplicada o duplicada'; END IF;
  reply:=pg_temp.rb_approve(prop)||jsonb_build_object('accountId',bank[1]);
  PERFORM pg_temp.rb_reject(prep,v,'reviewOpening',reply,'autorizar la propia apertura','42501');
  PERFORM pg_temp.rb_reject(reviewer,before_action,'reviewOpening',reply,'firma sobre revisión obsoleta','40001');
  v:=pg_temp.rb_call(reviewer,v,'reviewOpening',reply);
  PERFORM pg_temp.rb_reject(prep,v,'opening',data,'repetir apertura','P0001','La cuenta ya tiene');
  IF NOT EXISTS (SELECT FROM jsonb_array_elements(v#>'{books,draft,accounts}') a
       WHERE a->>'id'=bank[1]::text AND (a->>'opening')::numeric=980 AND a->'months'='[]')
    OR NOT EXISTS (SELECT FROM jsonb_array_elements(v#>'{cash,openings}') o
       WHERE o->>'status'='approved' AND (o->>'bankBalance')::numeric=1000
       AND (o#>>'{transit,0,amount}')::numeric=-20)
    THEN RAISE EXCEPTION 'Apertura MXN no concilia'; END IF;

  data:=jsonb_build_object('accountId',bank[2],'date','2026-01-01','currency','USD','nominal','100.01',
    'bankBalance','100.01','mxn','1755.73','rate','17.55555556','transit','[]'::jsonb);
  PERFORM pg_temp.rb_reject(prep,v,'opening',data||'{"rate":"1","mxn":"100.01"}',
    'paridad USD uno','P0001','Tipo de cambio inválido');
  PERFORM pg_temp.rb_reject(prep,v,'opening',data||'{"mxn":"1755.74"}',
    'diferencia de un centavo','P0001','El equivalente en MXN');
  PERFORM pg_temp.rb_reject(prep,v,'opening',data||jsonb_build_object('accountId',bank[4],'date','2026-08-19'),
    'apertura repetida al incorporarse la cuenta','P0001','La apertura de una cuenta nueva');
  prop:=gen_random_uuid();
  v:=pg_temp.rb_call(prep,v,'opening',data,prop);
  v:=pg_temp.rb_call(reviewer,v,'reviewOpening',pg_temp.rb_approve(prop)||jsonb_build_object('accountId',bank[2]));
  IF NOT EXISTS (SELECT FROM jsonb_array_elements(v#>'{books,draft,accounts}') a
     WHERE a->>'id'=bank[2]::text AND (a->>'opening')::numeric=1755.73)
    OR NOT EXISTS (SELECT FROM jsonb_array_elements(v#>'{cash,openings}') o
       WHERE o->>'status'='approved' AND o->>'currency'='USD' AND (o->>'nominal')::numeric=100.01
       AND (o->>'rate')::numeric=17.55555556 AND (o->>'mxn')::numeric=1755.73)
    THEN RAISE EXCEPTION 'Apertura sin nominal USD o sin valuación'; END IF;

  -- Un rechazo conserva la decisión y permite una nueva propuesta. Cero aprobado difiere de desconocido.
  data:=jsonb_build_object('accountId',bank[3],'date','2026-01-01','currency','MXN',
    'nominal','0.00','bankBalance','0.00','mxn','0.00','rate','1','transit','[]'::jsonb);
  prop:=gen_random_uuid();
  v:=pg_temp.rb_call(prep,v,'opening',data,prop);
  reply:=jsonb_build_object('accountId',bank[3],'proposal',prop,'decision','reject');
  v:=pg_temp.rb_call(reviewer,v,'reviewOpening',reply||'{"reason":"Falta la confirmación del saldo inicial"}');
  IF NOT EXISTS(SELECT FROM jsonb_array_elements(v#>'{cash,openings}') o
     WHERE o->>'proposal'=prop::text AND o->>'status'='rejected') THEN RAISE EXCEPTION 'Rechazo perdido'; END IF;
  prop:=gen_random_uuid();
  v:=pg_temp.rb_call(prep,v,'opening',data,prop);
  v:=pg_temp.rb_call(reviewer,v,'reviewOpening',pg_temp.rb_approve(prop)||jsonb_build_object('accountId',bank[3]));
  IF NOT EXISTS(SELECT FROM jsonb_array_elements(v#>'{books,draft,accounts}') a
      WHERE a->>'id'=bank[3]::text AND (a->>'opening')::numeric=0)
    OR NOT EXISTS(SELECT FROM jsonb_array_elements(v#>'{books,draft,accounts}') a
      WHERE a->>'id'=bank[4]::text AND a->'opening'='null')
    OR v#>>'{books,draft,journals}' IS DISTINCT FROM '0'
    THEN RAISE EXCEPTION 'Saldo cero confundido con apertura pendiente o se creó una póliza'; END IF;

  -- Septiembre en el banco, octubre en el diario. La prueba conserva las dos fechas.
  data:=jsonb_build_object('accountId',bank[1],'date','2026-09-30','currency','MXN','amount','100.00','sourceKey','sep-01');
  PERFORM pg_temp.rb_reject(reviewer,v,'record',data,'captura bancaria por revisor','42501');
  PERFORM pg_temp.rb_reject(prep,v,'record',data||'{"currency":"USD"}','moneda ajena a la cuenta');
  PERFORM pg_temp.rb_reject(prep,v,'record',data||'{"date":"2027-01-01"}','movimiento fuera del ejercicio');
  PERFORM pg_temp.rb_reject(prep,v,'record',data||jsonb_build_object('accountId',orig),'entrada al histórico');
  before_action:=v;
  v:=pg_temp.rb_call(prep,v,'record',data,deposit);
  IF v IS DISTINCT FROM pg_temp.rb_call(prep,before_action,'record',data,deposit)
    THEN RAISE EXCEPTION 'Reintento de alta en banco'; END IF;
  PERFORM pg_temp.rb_reject(prep,v,'record',data,'capturar dos veces el mismo origen');
  data:=data||'{"date":"2026-10-08","sourceKey":"oct-02","amount":"-30.00"}';
  v:=pg_temp.rb_call(prep,v,'record',data,fee1);
  v:=pg_temp.rb_call(prep,v,'record',data||'{"sourceKey":"oct-03","amount":"-70.00"}',fee2);
  data:=data||jsonb_build_object('accountId',bank[2],'date','2026-10-09','sourceKey','oct-04','currency','USD','amount','100.01');
  v:=pg_temp.rb_call(prep,v,'record',data,usd);
  data:=data||jsonb_build_object('accountId',bank[1],'date','2026-10-10','sourceKey','oct-05','currency','MXN','amount','20.00');
  v:=pg_temp.rb_call(prep,v,'record',data,one);
  v:=pg_temp.rb_call(prep,v,'record',data||jsonb_build_object('accountId',bank[3],'amount','60.00'),two);
  v:=pg_temp.rb_call(prep,v,'record',data||'{"date":"2026-10-11","sourceKey":"oct-06","amount":"110.00"}',open_line);
  IF jsonb_array_length(v#>'{cash,lines}') IS DISTINCT FROM 7 OR v#>>'{books,draft,journals}' IS DISTINCT FROM '0'
    THEN RAISE EXCEPTION 'Alta duplicada o con póliza automática'; END IF;

  -- Un depósito cubre dos cobros. Reservar no equivale a aplicar. Un rechazo libera ambos lados.
  parts:=jsonb_build_array(pg_temp.rb_part(deposit,'mov-1-gen','60.00'),pg_temp.rb_part(deposit,'mov-2-gen','40.00'));
  data:=reason||jsonb_build_object('parts',parts);
  PERFORM pg_temp.rb_reject(prep,v,'allocate',reason||jsonb_build_object('parts',
    jsonb_build_array(pg_temp.rb_part(deposit,'mov-3-gen','20.00'))),'entrada bancaria contra egreso');
  PERFORM pg_temp.rb_reject(prep,v,'allocate',reason||jsonb_build_object('parts',
    jsonb_build_array(pg_temp.rb_part(deposit,'mov-1-gen','60.01'))),'exceso de un centavo sobre el movimiento');
  PERFORM pg_temp.rb_reject(prep,v,'allocate',reason||jsonb_build_object('parts',
    jsonb_build_array(pg_temp.rb_part(deposit,'mov-6-gen','100.01'))),'exceso de un centavo sobre el depósito');
  prop:=gen_random_uuid();
  v:=pg_temp.rb_call(prep,v,'allocate',data,prop);
  SELECT x INTO STRICT l FROM jsonb_array_elements(v#>'{cash,lines}') x WHERE x->>'id'=deposit::text;
  IF (l->>'reserved')::numeric IS DISTINCT FROM 100 OR (l->>'applied')::numeric IS DISTINCT FROM 0
    OR (l->>'remaining')::numeric IS DISTINCT FROM 0 OR v#>>'{books,draft,journals}' IS DISTINCT FROM '0'
    THEN RAISE EXCEPTION 'Reserva pendiente registrada como aplicada'; END IF;
  PERFORM pg_temp.rb_reject(prep,v,'reviewGroup',pg_temp.rb_approve(prop),'autoaprobación de grupo','42501');
  PERFORM pg_temp.rb_reject(prep,v,'allocate',reason||jsonb_build_object('parts',
    jsonb_build_array(pg_temp.rb_part(deposit,'mov-6-gen','1.00'))),'reusar un depósito reservado');
  PERFORM pg_temp.rb_reject(prep,v,'allocate',reason||jsonb_build_object('parts',
    jsonb_build_array(pg_temp.rb_part(open_line,'mov-1-gen','1.00'))),'reusar un cobro reservado');
  reply:=jsonb_build_object('journal','pol-1','accounts',jsonb_build_object('mov-1-gen',bank[1]));
  PERFORM pg_temp.rb_reject(prep,v,'propose',reply,'duplicar la póliza en preparación por otra ruta');
  v:=pg_temp.rb_call(reviewer,v,'reviewGroup',jsonb_build_object('proposal',prop,'decision','reject',
    'reason','Falta validar la distribución del depósito'));
  SELECT x INTO STRICT l FROM jsonb_array_elements(v#>'{cash,lines}') x WHERE x->>'id'=deposit::text;
  IF (l->>'remaining')::numeric IS DISTINCT FROM 100 OR NOT EXISTS(
      SELECT FROM jsonb_array_elements(v#>'{cash,groups}') g WHERE g->>'proposal'=prop::text AND g->>'status'='rejected')
    THEN RAISE EXCEPTION 'Importe retenido o rechazo sin rastro'; END IF;

  prop:=gen_random_uuid(); req:=gen_random_uuid();
  v:=pg_temp.rb_call(prep,v,'allocate',data,prop);
  before_action:=v;
  v:=pg_temp.rb_call(reviewer,v,'reviewGroup',pg_temp.rb_approve(prop),req);
  IF v IS DISTINCT FROM pg_temp.rb_call(reviewer,before_action,'reviewGroup',pg_temp.rb_approve(prop),req)
    OR v#>>'{books,draft,journals}' IS DISTINCT FROM '2'
    OR NOT EXISTS(SELECT FROM jsonb_array_elements(v#>'{cash,lines}') x
       WHERE x->>'id'=deposit::text AND x->>'date'='2026-09-30'
         AND (x->>'applied')::numeric=100 AND (x->>'reserved')::numeric=0)
    THEN RAISE EXCEPTION 'Dos documentos deben explicar una sola entrada'; END IF;

  -- Dos retiros cubren un egreso. La contrapartida debe quedar registrada una vez.
  parts:=jsonb_build_array(pg_temp.rb_part(fee1,'mov-3-gen','30.00'),pg_temp.rb_part(fee2,'mov-3-gen','70.00'));
  prop:=gen_random_uuid();
  v:=pg_temp.rb_call(prep,v,'allocate',reason||jsonb_build_object('parts',parts),prop);
  v:=pg_temp.rb_call(reviewer,v,'reviewGroup',pg_temp.rb_approve(prop));
  IF v#>>'{books,draft,journals}' IS DISTINCT FROM '3' OR
    (SELECT sum((x->>'applied')::numeric) FROM jsonb_array_elements(v#>'{cash,lines}') x
      WHERE x->>'id' IN (fee1::text,fee2::text) AND (x->>'amount')::numeric<0) IS DISTINCT FROM 100
    THEN RAISE EXCEPTION 'El egreso agrupado perdió importe o signo'; END IF;

  -- La cuenta genérica MXN no informa por sí sola la moneda del pago. Probar la valuación explícita.
  PERFORM pg_temp.rb_reject(prep,v,'allocate',reason||jsonb_build_object('parts',
    jsonb_build_array(pg_temp.rb_part(usd,'mov-4-gen','100.01'))),'USD a paridad uno','P0001','Tipo de cambio inválido');
  PERFORM pg_temp.rb_reject(prep,v,'allocate',reason||jsonb_build_object('parts',
    jsonb_build_array(pg_temp.rb_part(usd,'mov-4-gen','100.01','17.55555556','1755.72'))),'valuación incorrecta');
  PERFORM pg_temp.rb_reject(prep,v,'allocate',reason||jsonb_build_object('parts',jsonb_build_array(
    pg_temp.rb_part(usd,'mov-4-gen','10.00','17','170.00'),pg_temp.rb_part(one,'mov-5-gen','20.00'))),
    'mezclar pesos y dólares en el mismo grupo');
  prop:=gen_random_uuid();
  data:=reason||jsonb_build_object('parts',jsonb_build_array(pg_temp.rb_part(usd,'mov-4-gen','100.01','17.55555556','1755.73')));
  v:=pg_temp.rb_call(prep,v,'allocate',data,prop);
  v:=pg_temp.rb_call(reviewer,v,'reviewGroup',pg_temp.rb_approve(prop));
  SELECT x INTO STRICT l FROM jsonb_array_elements(v#>'{cash,lines}') x WHERE x->>'id'=usd::text;
  SELECT x INTO STRICT m FROM jsonb_array_elements(v#>'{cash,movements}') x WHERE x->>'id'='mov-4-gen';
  IF (l->>'applied')::numeric IS DISTINCT FROM 100.01 OR (m->>'applied')::numeric IS DISTINCT FROM 1755.73
    OR m->'posted' IS DISTINCT FROM 'true'::jsonb OR v#>>'{books,draft,journals}' IS DISTINCT FROM '4'
    THEN RAISE EXCEPTION 'Se mezcló efectivo USD con su equivalente contable en MXN'; END IF;

  -- Reclasificar la misma partida entre dos bancos requiere propuestas distintas.
  parts:=jsonb_build_array(pg_temp.rb_part(one,'mov-5-gen','20.00'),pg_temp.rb_part(two,'mov-5-gen','60.00'));
  PERFORM pg_temp.rb_reject(prep,v,'allocate',reason||jsonb_build_object('parts',parts),'dos cuentas en un solo grupo');
  FOR i IN 0..1 LOOP
    prop:=gen_random_uuid();
    v:=pg_temp.rb_call(prep,v,'allocate',reason||jsonb_build_object('parts',jsonb_build_array(parts->i)),prop);
    v:=pg_temp.rb_call(reviewer,v,'reviewGroup',pg_temp.rb_approve(prop));
    SELECT x INTO STRICT m FROM jsonb_array_elements(v#>'{cash,movements}') x WHERE x->>'id'='mov-5-gen';
    IF i=0 THEN
      IF (m->>'remaining')::numeric IS DISTINCT FROM 60 OR (m->>'applied')::numeric IS DISTINCT FROM 20
        OR m->'posted' IS DISTINCT FROM 'false'::jsonb OR v#>>'{books,draft,journals}' IS DISTINCT FROM '4'
        THEN RAISE EXCEPTION 'Una parte no cubre la póliza completa'; END IF;
      PERFORM pg_temp.rb_reject(prep,v,'propose',jsonb_build_object('journal','pol-5',
        'accounts',jsonb_build_object('mov-5-gen',bank[3])),'duplicar una reclasificación parcial aprobada');
    ELSIF (m->>'remaining')::numeric IS DISTINCT FROM 0 OR (m->>'applied')::numeric IS DISTINCT FROM 80
      OR m->'posted' IS DISTINCT FROM 'true'::jsonb OR v#>>'{books,draft,journals}' IS DISTINCT FROM '5'
      THEN RAISE EXCEPTION 'No se completó la reclasificación entre bancos'; END IF;
  END LOOP;

  -- Una propuesta aún sin revisar. Remanentes distintos en el banco y en el diario.
  prop:=gen_random_uuid();
  data:=reason||jsonb_build_object('parts',jsonb_build_array(pg_temp.rb_part(open_line,'mov-6-gen','100.00')));
  view_data:=pg_temp.rb_call(prep,v,'allocate',data,prop);
  SELECT x INTO STRICT l FROM jsonb_array_elements(view_data#>'{cash,lines}') x WHERE x->>'id'=open_line::text;
  SELECT x INTO STRICT m FROM jsonb_array_elements(view_data#>'{cash,movements}') x WHERE x->>'id'='mov-6-gen';
  IF (l->>'remaining')::numeric IS DISTINCT FROM 10 OR (l->>'reserved')::numeric IS DISTINCT FROM 100
    OR (m->>'remaining')::numeric IS DISTINCT FROM 20 OR (m->>'reserved')::numeric IS DISTINCT FROM 100
    OR (m->>'applied')::numeric IS DISTINCT FROM 0 OR m->'posted' IS DISTINCT FROM 'false'::jsonb
    OR view_data#>>'{books,draft,journals}' IS DISTINCT FROM '5'
    OR view_data#>>'{books,snapshot,journals}' IS DISTINCT FROM '6' OR view_data->>'sourceChanged' IS DISTINCT FROM 'false'
    THEN RAISE EXCEPTION 'El remanente reservado se perdió o se contabilizó dos veces'; END IF;
  -- VISTA_DEMO

  -- USD 0.02 a 17.50 equivalen a MXN 0.35. Dividir en dos centavos daría 0.18 + 0.18.
  -- Rechazar incluso la primera mitad si el resto ya no se puede expresar al mismo tipo.
  req:=gen_random_uuid();
  v:=pg_temp.rb_call(prep,view_data,'record',jsonb_build_object('accountId',bank[2],'date','2026-10-10',
    'currency','USD','amount','0.02','sourceKey','oct-centavos'),req);
  PERFORM pg_temp.rb_reject(prep,v,'allocate',reason||jsonb_build_object('parts',jsonb_build_array(
    pg_temp.rb_part(req,'mov-6-gen','0.01','17.50','0.18'))),'un centavo extra al dividir la conversión');
  PERFORM pg_temp.rb_reject(prep,v,'allocate',reason||jsonb_build_object('parts',jsonb_build_array(
    pg_temp.rb_part(req,'mov-6-gen','0.01','0.50','0.01'))),'agotamiento del equivalente con nominal pendiente');
  -- Un error en el segundo renglón debe revertir la primera reserva y también el grupo.
  parts:=jsonb_build_array(pg_temp.rb_part(req,'mov-6-gen','0.01','17','0.17'),
    pg_temp.rb_part(req,'mov-ajeno','0.01','17','0.17'));
  PERFORM pg_temp.rb_reject(prep,v,'allocate',reason||jsonb_build_object('parts',parts),
    'segundo movimiento ajeno al corte','22023','Referencia bancaria o partida ajena');
  reply:=public.rebuild_exercise(co,yr,'read');
  IF reply->'cash' IS DISTINCT FROM v->'cash' OR reply->'revision' IS DISTINCT FROM v->'revision'
    THEN RAISE EXCEPTION 'Un fallo dejó una reserva, un grupo o un evento sin su aplicación'; END IF;

  -- La misma división sí cuadra a 17.00. Primero queda un centavo libre y después se liquida.
  data:=reason||jsonb_build_object('parts',jsonb_build_array(parts->0));
  FOR i IN 1..2 LOOP
    prop:=gen_random_uuid();
    v:=pg_temp.rb_call(prep,v,'allocate',data,prop);
    v:=pg_temp.rb_call(reviewer,v,'reviewGroup',pg_temp.rb_approve(prop));
    SELECT x INTO STRICT l FROM jsonb_array_elements(v#>'{cash,lines}') x WHERE x->>'id'=req::text;
    SELECT x INTO STRICT m FROM jsonb_array_elements(v#>'{cash,movements}') x WHERE x->>'id'='mov-6-gen';
    IF (l->>'remaining')::numeric IS DISTINCT FROM 0.02-0.01*i
      OR (l->>'applied')::numeric IS DISTINCT FROM 0.01*i
      OR (m->>'remaining')::numeric IS DISTINCT FROM 20-0.17*i
      OR (m->>'applied')::numeric IS DISTINCT FROM 0.17*i
      OR (m->>'reserved')::numeric IS DISTINCT FROM 100 OR m->'posted' IS DISTINCT FROM 'false'::jsonb
      THEN RAISE EXCEPTION 'No se conservó cada centavo en las dos monedas'; END IF;
    IF i=1 THEN
      PERFORM pg_temp.rb_reject(prep,v,'allocate',reason||jsonb_build_object('parts',jsonb_build_array(
        pg_temp.rb_part(req,'mov-6-gen','0.01','18','0.18'))),'cambiar la tasa de la segunda mitad de una línea');
    END IF;
  END LOOP;
  -- El retiro se reconoció antes de 2026. El banco lo liquidó en enero.
  DECLARE
    initial_id uuid; withdrawal uuid:=gen_random_uuid();
    arrival uuid:=gen_random_uuid(); incoming_id uuid:=gen_random_uuid();
    match_data jsonb; other_data jsonb; baseline jsonb:=v->'books';
  BEGIN
    SELECT (x->>'proposal')::uuid INTO STRICT initial_id FROM jsonb_array_elements(v#>'{cash,openings}') x
      WHERE x->>'accountId'=bank[1]::text AND x->>'status'='approved';
    v:=pg_temp.rb_call(prep,v,'record',jsonb_build_object('accountId',bank[1],'date','2026-01-03',
      'currency','MXN','amount','-20.00','sourceKey','ene-transito'),withdrawal);
    match_data:=reason||jsonb_build_object('opening',initial_id,'transitId','pendiente-01','line',withdrawal);
    PERFORM pg_temp.rb_reject(reviewer,v,'clearTransit',match_data,'revisor propone desahogo','42501');
    PERFORM pg_temp.rb_reject(prep,v,'clearTransit',match_data||jsonb_build_object('line',one),
      'mismo importe con signo opuesto','22023','El tránsito y la línea');
    PERFORM pg_temp.rb_reject(prep,v,'clearTransit',match_data||jsonb_build_object('line',fee1),
      'importe distinto','22023','El tránsito y la línea');
    PERFORM pg_temp.rb_reject(prep,v,'clearTransit',match_data||'{"transitId":"otro"}','identidad ajena');
    PERFORM pg_temp.rb_reject(prep,v,'clearTransit',match_data||jsonb_build_object('opening',gen_random_uuid()),
      'apertura ajena');
    prop:=gen_random_uuid(); before_action:=v;
    v:=pg_temp.rb_call(prep,v,'clearTransit',match_data,prop);
    SELECT x INTO STRICT l FROM jsonb_array_elements(v#>'{cash,lines}') x WHERE x->>'id'=withdrawal::text;
    IF (l->>'remaining')::numeric IS DISTINCT FROM 0 OR (l->>'reserved')::numeric IS DISTINCT FROM 20
      OR (l->>'applied')::numeric IS DISTINCT FROM 0
      OR v IS DISTINCT FROM pg_temp.rb_call(prep,before_action,'clearTransit',match_data,prop)
      THEN RAISE EXCEPTION 'Reserva de tránsito repetida o tratada como aprobación'; END IF;
    PERFORM pg_temp.rb_reject(prep,v,'clearTransit',match_data,'repetir tránsito pendiente');
    PERFORM pg_temp.rb_reject(prep,v,'reviewTransit',pg_temp.rb_approve(prop),'autoaprobar desahogo','42501');
    PERFORM pg_temp.rb_reject(reviewer,v,'reviewTransit',jsonb_build_object('proposal',prop,'decision','reject'),
      'rechazo sin explicación');
    v:=pg_temp.rb_call(reviewer,v,'reviewTransit',jsonb_build_object('proposal',prop,'decision','reject',
      'reason','Corroborar la referencia bancaria'));
    SELECT x INTO STRICT l FROM jsonb_array_elements(v#>'{cash,lines}') x WHERE x->>'id'=withdrawal::text;
    IF (l->>'remaining')::numeric IS DISTINCT FROM 20 OR (l->>'reserved')::numeric IS DISTINCT FROM 0
      OR NOT EXISTS(SELECT FROM jsonb_array_elements(v#>'{cash,clearances}') x
        WHERE x->>'proposal'=prop::text AND x->>'status'='rejected')
      THEN RAISE EXCEPTION 'El rechazo no liberó la línea o perdió su rastro'; END IF;
    prop:=gen_random_uuid(); req:=gen_random_uuid();
    v:=pg_temp.rb_call(prep,v,'clearTransit',match_data,prop);
    before_action:=v;
    v:=pg_temp.rb_call(reviewer,v,'reviewTransit',pg_temp.rb_approve(prop),req);
    SELECT x INTO STRICT l FROM jsonb_array_elements(v#>'{cash,lines}') x WHERE x->>'id'=withdrawal::text;
    IF (l->>'remaining')::numeric IS DISTINCT FROM 0 OR (l->>'reserved')::numeric IS DISTINCT FROM 0
      OR (l->>'applied')::numeric IS DISTINCT FROM 20 OR v->'books' IS DISTINCT FROM baseline
      OR v IS DISTINCT FROM pg_temp.rb_call(reviewer,before_action,'reviewTransit',pg_temp.rb_approve(prop),req)
      OR NOT EXISTS(SELECT FROM jsonb_array_elements(v#>'{cash,clearances}') x
        WHERE x->>'opening'=initial_id::text AND x->>'line'=withdrawal::text AND x->>'status'='approved')
      THEN RAISE EXCEPTION 'Se duplicó en el diario un retiro ya incluido en la apertura'; END IF;
    PERFORM pg_temp.rb_reject(prep,v,'clearTransit',match_data,'reutilizar tránsito liquidado');
    PERFORM pg_temp.rb_reject(reviewer,v,'reviewTransit',pg_temp.rb_approve(prop),'confirmar desahogo dos veces');

    -- Una reserva de grupo excluye la línea completa para tránsito y viceversa.
    v:=pg_temp.rb_call(prep,v,'opening',jsonb_build_object('accountId',bank[5],'date','2026-01-01',
      'currency','MXN','bankBalance','100.00','nominal','120.00','mxn','120.00','rate','1',
      'transit',jsonb_build_array(jsonb_build_object('id','cobro-anterior','amount','20.00',
        'evidence',pg_temp.rb_evidence()))),incoming_id);
    v:=pg_temp.rb_call(reviewer,v,'reviewOpening',pg_temp.rb_approve(incoming_id)||jsonb_build_object('accountId',bank[5]));
    v:=pg_temp.rb_call(prep,v,'record',jsonb_build_object('accountId',bank[5],'date','2026-01-04',
      'currency','MXN','amount','20.00','sourceKey','ene-deposito'),arrival);
    baseline:=v->'books';
    other_data:=reason||jsonb_build_object('opening',incoming_id,'transitId','cobro-anterior','line',arrival);
    PERFORM pg_temp.rb_reject(prep,v,'clearTransit',other_data||jsonb_build_object('line',one),
      'misma moneda e importe en otro banco','22023','El tránsito y la línea');
    data:=reason||jsonb_build_object('parts',jsonb_build_array(pg_temp.rb_part(arrival,'mov-6-gen','10.00')));
    prop:=gen_random_uuid();
    v:=pg_temp.rb_call(prep,v,'allocate',data,prop);
    PERFORM pg_temp.rb_reject(prep,v,'clearTransit',other_data,'tránsito sobre línea parcialmente reservada',
      '22023','La línea ya tiene aplicaciones');
    v:=pg_temp.rb_call(reviewer,v,'reviewGroup',jsonb_build_object('proposal',prop,'decision','reject',
      'reason','El depósito corresponde al cierre anterior'));
    prop:=gen_random_uuid();
    v:=pg_temp.rb_call(prep,v,'clearTransit',other_data,prop);
    PERFORM pg_temp.rb_reject(prep,v,'allocate',data,'grupo sobre línea reservada por tránsito');
    v:=pg_temp.rb_call(reviewer,v,'reviewTransit',pg_temp.rb_approve(prop));
    PERFORM pg_temp.rb_reject(prep,v,'allocate',data,'grupo sobre línea liquidada por tránsito');
    IF v->'books' IS DISTINCT FROM baseline THEN RAISE EXCEPTION 'El desahogo alteró el diario o la apertura'; END IF;
  END;
  -- VISTA_TRANSITO
  RESET ROLE;

  -- Control del diario independiente del resumen de pantalla. Sin efectos sobre el banco ni sobre A.
  IF (SELECT sum(debit) FROM public.rebuild_lines WHERE account_id=orig) IS DISTINCT FROM 2055.73
    OR (SELECT sum(credit) FROM public.rebuild_lines WHERE account_id=orig) IS DISTINCT FROM 100
    OR (SELECT count(*) FROM public.polizas WHERE company_id=co)<>6
    OR EXISTS(SELECT FROM public.bank_statement_lines WHERE company_id=co)
    OR (SELECT sum(debit) FROM public.rebuild_lines WHERE account_id=bank[1]) IS DISTINCT FROM 120
    OR (SELECT sum(credit) FROM public.rebuild_lines WHERE account_id=bank[1]) IS DISTINCT FROM 100
    OR (SELECT sum(debit) FROM public.rebuild_lines WHERE account_id=bank[2]) IS DISTINCT FROM 1755.73
    OR (SELECT sum(debit) FROM public.rebuild_lines WHERE account_id=bank[3]) IS DISTINCT FROM 60
    OR (SELECT sum(debit) FROM public.rebuild_lines WHERE book_id=draft) IS DISTINCT FROM 2035.73
    OR EXISTS(SELECT FROM public.rebuild_lines WHERE book_id=draft GROUP BY journal_id HAVING sum(debit)<>sum(credit))
    OR EXISTS(SELECT FROM public.rebuild_journals WHERE book_id=draft AND period<>10)
    THEN RAISE EXCEPTION 'Asiento desbalanceado, duplicado o registrado en otro periodo'; END IF;
  IF (SELECT count(*) FROM public.rebuild_events WHERE run_id=(v->>'run')::uuid)
        IS DISTINCT FROM (v->>'revision')::integer+1
    OR EXISTS(SELECT FROM public.rebuild_groups g WHERE g.book_id=draft AND
      NOT EXISTS(SELECT FROM public.rebuild_parts p WHERE p.book_id=draft AND p.proposal=g.proposal))
    OR EXISTS(SELECT FROM public.rebuild_events WHERE run_id=(view_data->>'run')::uuid AND
      actor<>CASE WHEN operation IN ('reviewOpening','reviewGroup','reviewTransit','bank') THEN reviewer ELSE prep END)
    OR EXISTS(SELECT FROM public.rebuild_openings WHERE book_id=draft
      AND status='approved' AND (proposed_by<>prep OR decided_by<>reviewer))
    THEN RAISE EXCEPTION 'Hueco en la bitácora o actor improcedente'; END IF;
END $qa$;
ROLLBACK;
