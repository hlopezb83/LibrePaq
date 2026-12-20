BEGIN;
CREATE FUNCTION pg_temp.expect_review_error(co text,ev uuid,hdr jsonb,lines jsonb,code text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM public.lc_review(co,ev,'approve',NULL,hdr,lines);
  RAISE EXCEPTION 'Se esperaba %',code;
EXCEPTION WHEN raise_exception THEN IF SQLERRM<>code THEN RAISE; END IF;
END $$;
DO $test$
DECLARE
  actor uuid:=gen_random_uuid(); org uuid:=gen_random_uuid(); co text:='accrual-'||org;
  token text:=md5(co)||md5(co); src uuid:=gen_random_uuid(); shipment uuid:=gen_random_uuid();
  seller uuid:=gen_random_uuid(); fee uuid:=gen_random_uuid(); settlement uuid:=gen_random_uuid();
  ev uuid:=gen_random_uuid(); next_ev uuid; previous text;
  cash text:=co||'cash'; asset text:=co||'asset'; liability text:=co||'liability';
  income text:=co||'income'; cost text:=co||'cost'; seg text:=co||'seg';
  evidence jsonb:=jsonb_build_object('shipmentId',shipment,'mode','SEA','reference','ABC','amount',100);
  dist jsonb:=jsonb_build_object('shipmentId',shipment,'businessSegmentId',seg);
  data0 jsonb:='{"currency":"MXN","rate":1,"date":"2026-01-20","reference":"QA","state":"active","amount":100}';
  hdr jsonb:='{"fecha":"2026-01-31","tipo":"DIARIO"}';
  charge jsonb:='{"cargo":100,"abono":0}'; credit jsonb:='{"cargo":0,"abono":100}';
  base jsonb; msg jsonb; ack jsonb; lines jsonb; data1 jsonb;
BEGIN
  INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test');
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Provisiones',actor);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,actor,co,'Prueba','XAXX010101001','601','64000');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  PERFORM public.lc_set_enabled(co,true);
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash) VALUES(co,org,'XAXX010101001','2026-01-01',token);
  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,initial_balance,currency)
    VALUES(cash,co,'101.01','Caja','ACTIVO','DEUDORA',3,true,'101.01',0,'MXN'),
      (asset,co,'105.01','Por facturar','ACTIVO','DEUDORA',3,true,'105.01',0,'MXN'),
      (liability,co,'201.01','Por pagar','PASIVO','ACREEDORA',3,true,'201.01',0,'MXN'),
      (income,co,'401.01','Ingresos','INGRESOS','ACREEDORA',3,true,'401.01',0,'MXN'),
      (cost,co,'501.01','Costos','COSTOS','DEUDORA',3,true,'501.01',0,'MXN');
  INSERT INTO public.business_segments(id,company_id,code,name,is_active) VALUES(seg,co,'M','Marítimo',true);
  INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(co,'role:accrual_income',asset),
    (co,'role:accrual_cost',liability),(co,'role:cost',cost),(co,'role:revenue',income),
    (co,'role:commission_payable',liability),(co,'cash:MXN',cash);
  INSERT INTO public.lc_mappings(company_id,key,segment_id) VALUES(co,'mode:SEA',seg);

  -- La aprobación exige el mismo expediente, signos, periodo y soporte que el cálculo.
  data1:=data0||jsonb_build_object('support',src,'originalAmount',100,'coveredAmount',0,'allocations',jsonb_build_array(evidence));
  base:=jsonb_build_object('org',org,'source',src,'kind','accrual_income');
  msg:=base||jsonb_build_object('id',ev,'version',1,'data',data1);
  PERFORM public.lc_receive(token,msg);
  lines:=jsonb_build_array(charge||jsonb_build_object('accountId',asset),credit||dist||jsonb_build_object('accountId',income));
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',gen_random_uuid(),'role','authenticated')::text,true);
  PERFORM pg_temp.expect_review_error(co,ev,hdr,lines,'LC_FORBIDDEN');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  PERFORM pg_temp.expect_review_error(co,ev,hdr,lines#-'{1,shipmentId}','LC_ACCRUAL_ACCOUNT');
  PERFORM pg_temp.expect_review_error(co,ev,hdr,jsonb_set(lines,'{1,accountId}',to_jsonb(cost)),'LC_ACCRUAL_ACCOUNT');
  PERFORM pg_temp.expect_review_error(co,ev,hdr,lines#-'{1,businessSegmentId}','LC_ACCRUAL_ACCOUNT');
  IF EXISTS(SELECT FROM public.polizas WHERE company_id=co) THEN RAISE EXCEPTION 'Impacto sin aprobación'; END IF;
  PERFORM public.lc_review(co,ev,'approve',NULL,hdr,lines);
  PERFORM public.lc_review(co,ev,'approve',NULL,hdr,lines);
  SELECT poliza_id INTO previous FROM public.lc_proposals WHERE id=ev AND status='approved' AND reviewed_by=actor;
  IF previous IS NULL OR (SELECT count(*) FROM public.polizas WHERE company_id=co)<>1 THEN RAISE EXCEPTION 'Aprobación duplicada'; END IF;
  ack:=public.lc_receive(token,msg||jsonb_build_object('id',gen_random_uuid(),'version',2));
  IF ack->>'status' IS DISTINCT FROM 'linked' THEN RAISE EXCEPTION 'Falta acuse al reenviar'; END IF;
  ack:=public.lc_receive(token,base||jsonb_build_object('id',gen_random_uuid(),'version',3,'data',data1||'{"state":"pending"}'));
  IF ack->>'status' IS DISTINCT FROM 'blocked' THEN RAISE EXCEPTION 'Falta evidencia'; END IF;
  ack:=public.lc_receive(token,msg||jsonb_build_object('id',gen_random_uuid(),'version',4));
  IF ack->>'status' IS DISTINCT FROM 'linked' THEN RAISE EXCEPTION 'Se propuso de nuevo el mismo saldo'; END IF;

  -- Ya se facturaron 40, sólo quedan 60 en febrero. El mes original está cerrado.
  INSERT INTO public.period_locks(company_id,ejercicio,periodo,is_locked) VALUES(co,2026,1,true);
  ev:=gen_random_uuid();
  data1:=data1||'{"coveredAmount":40,"coveredOn":"2026-02-02"}';
  PERFORM public.lc_receive(token,base||jsonb_build_object('id',ev,'version',5,'data',data1));
  PERFORM pg_temp.expect_review_error(co,ev,hdr,lines,'LC_PERIOD_LOCKED');
  PERFORM pg_temp.expect_review_error(co,ev,hdr||'{"fecha":"2026-02-01"}',lines,'LC_DATE_MISMATCH');
  hdr:=hdr||'{"fecha":"2026-02-28"}';
  PERFORM pg_temp.expect_review_error(co,ev,hdr,lines,'LC_ACCRUAL_SUPPORT');
  ev:=gen_random_uuid();
  data1:=jsonb_set(data1||'{"amount":60}','{allocations,0,amount}','60');
  PERFORM public.lc_receive(token,base||jsonb_build_object('id',ev,'version',6,'data',data1));
  lines:=jsonb_set(jsonb_set(lines,'{0,cargo}','60'),'{1,abono}','60');
  PERFORM public.lc_review(co,ev,'approve',NULL,hdr,lines);
  IF public.lc_posted(co,previous,NULL) OR (SELECT sum(abono-cargo) FROM public.poliza_movements WHERE account_id=income)<>60
    THEN RAISE EXCEPTION 'Provisión parcial duplicada'; END IF;
  ev:=gen_random_uuid();
  msg:=base||jsonb_build_object('id',ev,'version',7,'data',data1||'{"state":"cancelled","cancelledOn":"2026-03-02","amount":0}');
  PERFORM public.lc_receive(token,msg);
  PERFORM pg_temp.expect_review_error(co,ev,hdr,'[]','LC_REVERSAL_DATE');
  PERFORM public.lc_review(co,ev,'approve',NULL,hdr||'{"fecha":"2026-03-03"}','[]');
  PERFORM public.lc_receive(token,msg||jsonb_build_object('id',gen_random_uuid(),'version',8));
  IF (SELECT sum(abono-cargo) FROM public.poliza_movements WHERE account_id=income)<>0
    OR (SELECT count(*) FROM public.polizas WHERE company_id=co)<>4
    OR (SELECT count(*) FROM public.lc_shipments WHERE company_id=co)<>4
    THEN RAISE EXCEPTION 'Quedó una provisión abierta o se perdió el expediente'; END IF;

  -- El peso adicional del redondeo se atribuye al primer expediente en empate.
  src:=gen_random_uuid();
  ev:=gen_random_uuid();
  data1:=data0||jsonb_build_object('currency','USD','rate',17.5,'amount',0.02,'originalAmount',0.02,'coveredAmount',0,
    'support',src,'allocations',jsonb_build_array(evidence||'{"amount":0.01}',
      evidence||jsonb_build_object('amount',0.01,'shipmentId',gen_random_uuid())));
  PERFORM public.lc_receive(token,jsonb_build_object('org',org,'kind','accrual_cost','source',src,'id',ev,'version',1,'data',data1));
  lines:=jsonb_build_array(
    dist||jsonb_build_object('accountId',cost,'cargo',0.18,'abono',0,'cargoMe',0.01,'abonoMe',0,'tipoCambio',17.5,'monedaOrigen','USD'),
    dist||jsonb_build_object('accountId',cost,'cargo',0.17,'abono',0,'cargoMe',0.01,'abonoMe',0,'tipoCambio',17.5,'monedaOrigen','USD',
      'shipmentId',data1#>>'{allocations,1,shipmentId}'),
    jsonb_build_object('accountId',liability,'cargo',0,'abono',0.35));
  PERFORM pg_temp.expect_review_error(co,ev,hdr,jsonb_set(jsonb_set(lines,'{0,cargo}','0.17'),'{1,cargo}','0.18'),'LC_ACCRUAL_ACCOUNT');
  PERFORM public.lc_review(co,ev,'approve',NULL,hdr,lines);

  -- Cero inicial y cero corregido desde origen. Nunca convertirlos en pólizas vacías.
  hdr:=hdr||'{"fecha":"2026-02-20"}';
  data0:=data0||jsonb_build_object('date','2026-02-20','category','vendedor','thirdParty',seller);
  data1:=data0||jsonb_build_object('support',gen_random_uuid(),'allocations',jsonb_build_array(evidence));
  base:=jsonb_build_object('org',org,'kind','commission','source',fee);
  ack:=public.lc_receive(token,base||jsonb_build_object('id',gen_random_uuid(),'version',1,'data',data1||'{"state":"excluded","amount":0}'));
  IF ack->>'status' IS DISTINCT FROM 'superseded' THEN RAISE EXCEPTION 'No se excluyó la comisión'; END IF;
  ack:=public.lc_receive(token,base||jsonb_build_object('id',gen_random_uuid(),'version',2,'data',data1||'{"amount":0}'));
  IF ack->>'status' IS DISTINCT FROM 'blocked' OR (SELECT count(*) FROM public.polizas WHERE company_id=co)<>5 THEN
    RAISE EXCEPTION 'Cero sin control'; END IF;
  ev:=gen_random_uuid();
  PERFORM public.lc_receive(token,base||jsonb_build_object('id',ev,'version',3,'data',data1));
  next_ev:=gen_random_uuid();
  msg:=jsonb_build_object('org',org,'kind','commission_payment','source',settlement,'id',next_ev,'version',1,
    'data',data0||jsonb_build_object('method','01','commissions',jsonb_build_array(jsonb_build_object('source',fee,'amount',100))));
  PERFORM public.lc_receive(token,msg);
  lines:=jsonb_build_array(charge||jsonb_build_object('accountId',liability),credit||jsonb_build_object('accountId',cash));
  PERFORM pg_temp.expect_review_error(co,next_ev,hdr,lines,'LC_COMMISSION_SOURCE');
  PERFORM public.lc_review(co,ev,'approve',NULL,hdr,jsonb_build_array(
    charge||dist||jsonb_build_object('accountId',cost),credit||jsonb_build_object('accountId',liability)));
  -- La comisión existe y sigue libre. Ni otro beneficiario ni otro importe
  -- pueden consumirla antes de la liquidación que realmente corresponde.
  ev:=gen_random_uuid();
  PERFORM public.lc_receive(token,jsonb_set(msg,'{data,thirdParty}',to_jsonb(gen_random_uuid()))
    ||jsonb_build_object('id',ev,'source',gen_random_uuid()));
  PERFORM pg_temp.expect_review_error(co,ev,hdr,lines,'LC_COMMISSION_SOURCE');
  ev:=gen_random_uuid();
  PERFORM public.lc_receive(token,jsonb_set(msg,'{data,commissions,0,amount}','99.99')
    ||jsonb_build_object('id',ev,'source',gen_random_uuid()));
  PERFORM pg_temp.expect_review_error(co,ev,hdr,lines,'LC_COMMISSION_SOURCE');
  PERFORM public.lc_review(co,next_ev,'approve',NULL,hdr,lines);
  ev:=gen_random_uuid();
  PERFORM public.lc_receive(token,msg||jsonb_build_object('id',ev,'source',gen_random_uuid()));
  PERFORM pg_temp.expect_review_error(co,ev,hdr,lines,'LC_COMMISSION_SOURCE');
  IF (SELECT sum(abono-cargo) FROM public.poliza_movements WHERE account_id=cash)<>100 THEN RAISE EXCEPTION 'Doble pago'; END IF;
  ev:=gen_random_uuid();
  PERFORM public.lc_receive(token,base||jsonb_build_object('id',ev,'version',4,'data',data1||'{"state":"cancelled","amount":0}'));
  PERFORM pg_temp.expect_review_error(co,ev,hdr,'[]','LC_COMMISSION_SETTLED');
  next_ev:=gen_random_uuid();
  PERFORM public.lc_receive(token,msg||jsonb_build_object('id',next_ev,'version',2,'data',(msg->'data')||'{"state":"cancelled"}'));
  PERFORM public.lc_review(co,next_ev,'approve',NULL,hdr,'[]');
  PERFORM public.lc_review(co,ev,'approve',NULL,hdr,'[]');
  IF (SELECT sum(abono-cargo) FROM public.poliza_movements WHERE account_id=cash)<>0
    OR (SELECT sum(cargo-abono) FROM public.poliza_movements WHERE account_id=cost)<>0.35
    THEN RAISE EXCEPTION 'Se perdió el costo previo o se duplicó una comisión'; END IF;
END $test$;
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;
