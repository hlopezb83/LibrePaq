BEGIN;
DO $test$
DECLARE
  who uuid:=gen_random_uuid(); org uuid:=gen_random_uuid(); bank_id uuid:=gen_random_uuid();
  co text:='mcp-verified-'||who;
  h text:=encode(sha256(convert_to(org::text,'UTF8')),'hex'); k text;
  original jsonb:=jsonb_build_object('org',org,'bankId',bank_id,'id',gen_random_uuid(),'version',1,
    'status','received','currency','MXN','from','2026-01-01','to','2026-01-31',
    'support','sha256:'||repeat('d',64));
  april jsonb:=original||jsonb_build_object('id',gen_random_uuid(),'from','2026-04-01','to','2026-04-30',
    'support','sha256:'||repeat('e',64));
  may jsonb:=original||jsonb_build_object('id',gen_random_uuid(),'from','2026-05-01','to','2026-05-31',
    'support','sha256:'||repeat('f',64));
  withdrawal jsonb:='{"version":2,"status":"withdrawn","lines":[]}';
  path text; doc jsonb; report jsonb; scenario record;
  movements jsonb:=jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'date','2026-01-03',
    'reference','Ficticia','description','Movimiento ficticio','page',1,'amount',25));
BEGIN
  INSERT INTO auth.users(id,email) VALUES(who,who||'@example.test');
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Despacho ficticio',who::text);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,who::text,co,'Cliente ficticio','AAA010101AAA','601','64000');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',who,'role','authenticated')::text,true);
  PERFORM public.lc_set_enabled(co,true);
  INSERT INTO public.fiscal_firms(workspace_id,owner_user_id,verification_ref) VALUES(co,who,'mcp-verified');
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash,source_paused)
    VALUES(co,org,'AAA010101AAA','2026-01-01',h,true);
  INSERT INTO public.erp27_pilot VALUES(co);
  PERFORM public.erp27_publish_banks(h,org,jsonb_build_array(
    jsonb_build_object('bankId',bank_id,'currency','MXN','bank','BBVA','last4','0042')));
  SET LOCAL ROLE authenticated;
  k:=encode(sha256(convert_to(public.erp27_mcp_user(co,'issue',NULL,NULL,'read')->>'secret','UTF8')),'hex');
  RESET ROLE;

  path:=public.erp27_receive_document(h,original,true)->>'objectName';
  INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('librecarga-bank',path,
    '{"mimetype":"application/pdf","size":512}');
  FOR scenario IN SELECT * FROM (VALUES
    ('received','{}'::jsonb,'null'::jsonb),
    ('review','{"version":2,"status":"review","lines":[]}'::jsonb,'null'::jsonb),
    ('verified_empty','{"version":3,"status":"verified","opening":100,"closing":100,"lines":[]}'::jsonb,'0'::jsonb),
    ('verified_with_rows',jsonb_build_object('version',4,'status','verified','opening',100,'closing',125,'lines',movements),'1'::jsonb)
  ) AS cases(reading,patch,expected_rows) LOOP
    PERFORM public.erp27_receive_document(h,original||scenario.patch,false);
    SET LOCAL ROLE service_role;
    report:=public.erp27_mcp_call(k,'recepcion_bancaria','{"year":2026,"month":1}');
    RESET ROLE;
    doc:=report#>'{documents,0}';
    IF doc->>'readingState' IS DISTINCT FROM scenario.reading
      OR doc->'verifiedRows' IS DISTINCT FROM scenario.expected_rows
      OR doc->'receiptMatches' IS DISTINCT FROM 'true'::jsonb
      OR doc->'integrated' IS DISTINCT FROM 'false'::jsonb
      OR report->'sourcePaused' IS DISTINCT FROM 'true'::jsonb
      THEN RAISE EXCEPTION 'Conteo o estado incorrecto en %',scenario.reading; END IF;
  END LOOP;
  IF doc->'opening' IS DISTINCT FROM '100'::jsonb OR doc->'closing' IS DISTINCT FROM '125'::jsonb
    OR (doc#>>'{monthTotals,credits}')::numeric IS DISTINCT FROM 25::numeric
    THEN RAISE EXCEPTION 'Importes nominales cambiaron'; END IF;

  -- Dejar el objeto ficticio por debajo del tamaño mínimo sin quitarlo de Storage.
  UPDATE storage.objects SET metadata=jsonb_set(metadata,'{size}','1'::jsonb)
    WHERE bucket_id='librecarga-bank' AND name=path;
  SET LOCAL ROLE service_role;
  doc:=public.erp27_mcp_call(k,'recepcion_bancaria','{"year":2026,"month":1}')#>'{documents,0}';
  report:=public.erp27_mcp_call(k,'recepcion_bancaria','{"year":2026,"month":3}');
  RESET ROLE;
  IF doc->>'readingState' IS DISTINCT FROM 'proof_incomplete'
    OR doc->'receiptMatches' IS DISTINCT FROM 'false'::jsonb OR doc->'verifiedRows' IS DISTINCT FROM 'null'::jsonb
    OR report->'documents' IS DISTINCT FROM '[]'::jsonb OR report#>>'{accounts,0,status}' IS DISTINCT FROM 'missing'
    THEN RAISE EXCEPTION 'Se reportaron filas sin original o en un mes sin evidencia'; END IF;

  path:=public.erp27_receive_document(h,april,true)->>'objectName';
  INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('librecarga-bank',path,
    '{"mimetype":"application/pdf","size":512}');
  PERFORM public.erp27_receive_document(h,april,false);
  PERFORM public.erp27_receive_document(h,april||withdrawal,false);
  PERFORM public.erp27_receive_document(h,may||withdrawal,false);
  SET LOCAL ROLE service_role;
  FOR scenario IN SELECT unnest(ARRAY[4,5]) AS month LOOP
    report:=public.erp27_mcp_call(k,'recepcion_bancaria',jsonb_build_object('year',2026,'month',scenario.month));
    doc:=report#>'{documents,0}';
    IF doc->>'documentStatus' IS DISTINCT FROM 'withdrawn' OR doc->'verifiedRows' IS DISTINCT FROM 'null'::jsonb
      OR doc->'integrated' IS DISTINCT FROM 'false'::jsonb OR report#>>'{accounts,0,status}' IS DISTINCT FROM 'missing'
      THEN RAISE EXCEPTION 'Retirada con conteo o incorporación en el mes %',scenario.month; END IF;
  END LOOP;
  RESET ROLE;
  IF EXISTS(SELECT FROM public.bank_statement_lines WHERE company_id=co)
    OR EXISTS(SELECT FROM public.polizas WHERE company_id=co)
    THEN RAISE EXCEPTION 'La recepción documental cambió auxiliares o pólizas'; END IF;
END $test$;
ROLLBACK;
