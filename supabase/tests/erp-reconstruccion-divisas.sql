-- Controles de moneda de origen y traspaso a dos bancos. Sin documentos ni conexiones.
-- La otra suite valida permisos por RPC. Aquí se aíslan los cálculos sobre dos libros sintéticos.
BEGIN;
CREATE FUNCTION pg_temp.fx_part(line_id uuid, source_id text, nominal text, rate text, mxn text)
RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('line',line_id,'movement',source_id,'nominal',nominal,'rate',rate,'mxn',mxn)
$$;

DO $fx$
DECLARE
  co text:='ensayo-divisas'; prep uuid:=gen_random_uuid(); reviewer uuid:=gen_random_uuid();
  run_id uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid();
  old_usd uuid:=gen_random_uuid(); old_mxn uuid:=gen_random_uuid(); old_fee uuid:=gen_random_uuid();
  usd uuid:=gen_random_uuid(); peso_account uuid:=gen_random_uuid(); fee uuid:=gen_random_uuid();
  deposit uuid:=gen_random_uuid(); withdrawal uuid:=gen_random_uuid(); pesos uuid:=gen_random_uuid();
  penny uuid:=gen_random_uuid(); evidence text:='sha256:'||repeat('d',64);
  sample record; entry jsonb; exit_part jsonb; req uuid; cmd jsonb; label text; bad jsonb;
BEGIN
  INSERT INTO auth.users(id,email) VALUES(reviewer,reviewer||'@example.test'),(prep,prep||'@example.test');
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Prueba',reviewer);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,reviewer,co,'Prueba de divisas','AAA010101AAA','601','64000');
  INSERT INTO public.rebuild_runs(id,company_id,fiscal_year,captured_by,source_digest,source_catalog)
    VALUES(run_id,co,2026,prep,repeat('d',64),'{"accounts":[]}');
  INSERT INTO public.rebuild_books(id,run_id,kind) VALUES(a,run_id,'snapshot'),(b,run_id,'draft');
  INSERT INTO public.rebuild_accounts(id,book_id,source_id,code,name,currency,nature,sat_group,postable,is_bank)
    VALUES(old_usd,a,'usd','102-01-001','Divisas','USD','DEUDORA','102.01',true,true),
          (old_mxn,a,'mxn','102-01-002','Pesos','MXN','DEUDORA','102.01',true,true),
          (old_fee,a,'fee','601-01-001','Comisión','MXN','DEUDORA','601.01',true,false),
          (fee,b,'fee','601-01-001','Comisión','MXN','DEUDORA','601.01',true,false);
  INSERT INTO public.rebuild_accounts(id,book_id,code,name,currency,nature,sat_group,postable,is_bank,
    bank_id,bank_source,valid_from,opening)
    VALUES(usd,b,'102-01-002','Divisas','USD','DEUDORA','102.01',true,true,gen_random_uuid(),'{}','2026-01-01',0),
          (peso_account,b,'102-01-001','Pesos','MXN','DEUDORA','102.01',true,true,gen_random_uuid(),'{}','2026-01-01',5000);
  INSERT INTO public.rebuild_openings(book_id,account_id,proposal,opening_date,currency,nominal,bank_balance,mxn,
    rate,transit,evidence,proposed_by,status,decided_by,decided_at,decision_evidence)
    SELECT b,x.id,gen_random_uuid(),'2026-01-01',x.currency,x.opening,x.opening,x.opening,
      CASE WHEN x.currency='USD' THEN 17.50 ELSE 1 END,'[]',evidence,prep,'approved',reviewer,clock_timestamp(),evidence
    FROM public.rebuild_accounts x WHERE x.book_id=b AND x.is_bank;

  -- Cada variación mantiene la partida doble. Sólo una cumple todos los controles del traspaso.
  FOR sample IN SELECT * FROM (VALUES
    ('ok',100,17.50,1750,0),
    ('sin-nominal',NULL,17.50,1750,0),
    ('nominal-distinto',100.01,17.50,1750,0),
    ('tc-distinto',100,17.500001,1750,0),
    ('tc-uno',100,1,1750,0),
    ('centavo',100,17.50,1750.01,0),
    ('lado-inverso',100,17.50,1750,0.01),
    ('remanente',0.02,17.50,0.35,0)
  ) t(tag,nominal,rate,total,opposite) LOOP
    INSERT INTO public.rebuild_journals VALUES(a,sample.tag,10,'{"fecha":"2026-10-02"}');
    INSERT INTO public.rebuild_lines(book_id,journal_id,source_id,account_id,debit,credit,original)
      VALUES(a,sample.tag,sample.tag||'-in',old_usd,sample.total,0,
        jsonb_build_object('cargo_me',sample.nominal,'abono_me',sample.opposite,'tipo_cambio',sample.rate)),
        (a,sample.tag,sample.tag||'-fee',old_fee,25,0,'{}'),
        (a,sample.tag,sample.tag||'-out',old_mxn,0,sample.total+25,'{}');
  END LOOP;
  INSERT INTO public.rebuild_cash_lines(book_id,id,account_id,source_key,value_date,amount,evidence)
    VALUES(b,deposit,usd,'compra-usd','2026-09-30',100,evidence),
      (b,withdrawal,peso_account,'venta-mxn','2026-09-30',-1775,evidence),
      (b,pesos,peso_account,'entrada-mxn','2026-10-01',1750,evidence),
      (b,penny,usd,'centavo-usd','2026-10-01',0.01,evidence);
  entry:=pg_temp.fx_part(deposit,'ok-in','100','17.50','1750');
  exit_part:=pg_temp.fx_part(withdrawal,'ok-out','1775','1','1775');
  cmd:=jsonb_build_object('run',run_id,'reason','Traspaso documentado entre cuentas propias','evidence',evidence);

  -- Una tasa original distinta bloquea incluso si ambas tasas producen el mismo MXN redondeado.
  FOR label,bad IN SELECT * FROM (VALUES
    ('origen USD sin nominal',entry||'{"movement":"sin-nominal-in"}'),
    ('nominal de origen distinto',entry||'{"movement":"nominal-distinto-in"}'),
    ('tasa contradictoria',entry||'{"movement":"tc-distinto-in"}'),
    ('tasa de uno en el origen',entry||'{"movement":"tc-uno-in"}'),
    ('centavo en el origen',entry||'{"movement":"centavo-in"}'),
    ('nominal en ambas columnas',entry||'{"movement":"lado-inverso-in"}'),
    ('mismos pesos con menos dólares',pg_temp.fx_part(deposit,'ok-in','87.5','20','1750')),
    ('USD conocido contra un depósito MXN',pg_temp.fx_part(pesos,'ok-in','1750','1','1750')),
    ('centavo perdido en remanente del origen',pg_temp.fx_part(penny,'remanente-in','0.01','17.50','0.18'))
  ) t(test_case,part) LOOP
    BEGIN
      PERFORM public.rebuild_allocate(a,b,cmd||jsonb_build_object('request',gen_random_uuid(),
        'parts',jsonb_build_array(bad)),prep);
      RAISE EXCEPTION 'Se aceptó %',label;
    EXCEPTION WHEN invalid_parameter_value THEN
      IF NOT starts_with(SQLERRM,'El remanente o los datos de moneda extranjera')
        AND NOT starts_with(SQLERRM,'Revisa la póliza, el sentido') THEN RAISE; END IF;
    END;
  END LOOP;
  IF EXISTS(SELECT FROM public.rebuild_groups WHERE book_id=b) OR EXISTS(SELECT FROM public.rebuild_parts WHERE book_id=b)
    THEN RAISE EXCEPTION 'Reserva residual tras rechazar una divisa'; END IF;

  -- $1,775 de salida, $1,750 de entrada valuada y $25 de comisión respaldada en la póliza original.
  -- El primer aval deja la entrada en espera. Sólo el segundo permite materializar el asiento entero.
  FOR i IN 1..2 LOOP
    req:=gen_random_uuid();
    PERFORM public.rebuild_allocate(a,b,cmd||jsonb_build_object('request',req,
      'parts',jsonb_build_array(CASE WHEN i=1 THEN entry ELSE exit_part END)),prep);
    IF EXISTS(SELECT FROM public.rebuild_journals WHERE book_id=b) OR EXISTS(SELECT FROM public.rebuild_lines WHERE book_id=b)
      THEN RAISE EXCEPTION 'Traspaso registrado antes de confirmar ambos bancos'; END IF;
    PERFORM public.rebuild_review_group(a,b,jsonb_build_object('proposal',req,'decision','approve','evidence',evidence),reviewer);
  END LOOP;
  IF (SELECT count(*) FROM public.rebuild_journals WHERE book_id=b)<>1
    OR NOT EXISTS(SELECT FROM public.rebuild_journals WHERE book_id=b AND source_id='ok' AND period=10)
    OR (SELECT count(*) FROM public.rebuild_lines WHERE book_id=b)<>3
    OR NOT EXISTS(SELECT FROM public.rebuild_lines WHERE book_id=b AND account_id=fee
      AND source_id='ok-fee' AND debit=25 AND credit=0 AND allocation_id IS NULL)
    OR NOT EXISTS(SELECT FROM public.rebuild_lines l JOIN public.rebuild_parts p ON p.book_id=b AND p.id=l.allocation_id
      WHERE l.book_id=b AND l.account_id=usd AND l.debit=1750 AND l.credit=0
        AND p.line_id=deposit AND p.movement='ok-in' AND p.nominal=100 AND p.rate=17.50)
    OR NOT EXISTS(SELECT FROM public.rebuild_lines l JOIN public.rebuild_parts p ON p.book_id=b AND p.id=l.allocation_id
      WHERE l.book_id=b AND l.account_id=peso_account AND l.credit=1775 AND l.debit=0
        AND p.line_id=withdrawal AND p.movement='ok-out' AND p.nominal=1775 AND p.rate=1)
    THEN RAISE EXCEPTION 'Traspaso duplicado, valuación perdida o comisión incorrecta'; END IF;
END $fx$;
ROLLBACK;
