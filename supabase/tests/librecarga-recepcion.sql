-- Recepción, revisión y libro real. Fixtures independientes de usuarios o empresas preexistentes.
BEGIN;
CREATE FUNCTION pg_temp.ck(ok boolean, msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'Libro de LibrePaq: %',msg; END IF; END $$;
CREATE FUNCTION pg_temp.envelope(event_id uuid,org_id uuid,kind text,source text,version integer,data jsonb) RETURNS jsonb
LANGUAGE sql AS $$ SELECT jsonb_build_object('id',event_id,'org',org_id,'source',source,'kind',kind,'version',version,'data',data); $$;
CREATE FUNCTION pg_temp.entries(debit text,credit text,nominal numeric,fx numeric,currency text) RETURNS jsonb
LANGUAGE sql AS $$ SELECT jsonb_build_array(
 jsonb_build_object('accountId',debit,'cargo',round(nominal*fx,2),'abono',0,'cargoMe',nominal,'abonoMe',0,'tipoCambio',fx,'monedaOrigen',currency),
 jsonb_build_object('accountId',credit,'cargo',0,'abono',round(nominal*fx,2),'abonoMe',nominal,'cargoMe',0,'tipoCambio',fx,'monedaOrigen',currency)); $$;

DO $suite$
DECLARE
  owner_a uuid:=gen_random_uuid(); owner_b uuid:=gen_random_uuid();
  org_a uuid:=gen_random_uuid(); org_b uuid:=gen_random_uuid();
  coa text:='qa_'||org_a; cob text:='qa_'||org_b; hash_a text:=repeat('a',64); hash_b text:=repeat('b',64);
  ar text:=coa||':ar'; cash text:=coa||':bank'; equity text:=coa||':open'; sales text:=coa||':revenue'; costs text:=coa||':costs';
  day0 date:=date '2026-03-01'; open_id uuid:=gen_random_uuid(); pay_id uuid:=gen_random_uuid();
  next_id uuid:=gen_random_uuid(); undo_id uuid:=gen_random_uuid(); last_id uuid:=gen_random_uuid();
  event jsonb; datum jsonb; ack jsonb; again jsonb; hdr jsonb; journal text; initial_journal text;
  metric jsonb; docuuid uuid:=gen_random_uuid(); diff boolean; idx integer; rep uuid:=gen_random_uuid(); rep_b uuid:=gen_random_uuid(); rep_doc uuid:=gen_random_uuid(); chosen uuid;
  income_id uuid:=gen_random_uuid(); expense_id uuid:=gen_random_uuid(); supplier text:=coa||':ap';
BEGIN
  INSERT INTO auth.users(id,email) VALUES(owner_a,owner_a||'@example.test'),(owner_b,owner_b||'@example.test');
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(coa,'Despacho de prueba A',owner_a),(cob,'Despacho de prueba B',owner_b);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(coa,owner_a,coa,'Empresa prueba A','XEXX010101001','601','64000'),(cob,owner_b,cob,'Empresa prueba B','XAXX010101002','601','64000');
  PERFORM pg_temp.ck(NOT EXISTS(SELECT FROM public.companies WHERE id IN (coa,cob) AND librecarga_enabled),
    'Sin activación implícita para empresas nuevas');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',owner_a,'role','authenticated')::text,true);
  PERFORM public.lc_set_enabled(coa,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',owner_b,'role','authenticated')::text,true);
  PERFORM public.lc_set_enabled(cob,true);
  INSERT INTO public.lc_links(company_id,org_id,rfc,cutoff,token_hash)
    VALUES(coa,org_a,'XEXX010101001',day0,hash_a),(cob,org_b,'XAXX010101002',day0,hash_b);
  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,initial_balance)
    VALUES(ar,coa,'105.01','Clientes','ACTIVO','DEUDORA',1,true,'105.01',100),
      (cash,coa,'102.01','Banco','ACTIVO','DEUDORA',1,true,'102.01',0),
      (equity,coa,'301.01','Apertura','CAPITAL','ACREEDORA',1,true,'301.01',0),
      (sales,coa,'401.01','Ingresos','INGRESOS','ACREEDORA',1,true,'401.01',0),
      (costs,coa,'501.01','Costos','COSTOS','DEUDORA',1,true,'501.01',0),(supplier,coa,'201.01','Proveedores','PASIVO','ACREEDORA',1,true,'201.01',0);
  INSERT INTO public.lc_mappings(company_id,key,account_id) VALUES(coa,'role:receivable',ar),(coa,'bank:bank',cash);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',owner_a,'role','authenticated')::text,true);
  PERFORM pg_temp.ck(public.has_company_role(coa,'CONTADOR') AND NOT public.has_company_role(cob,'CONTADOR'),'Actor autorizado en una sola empresa');
  datum:=jsonb_build_object('date',day0-15,'amount',116,'currency','USD','rate',20,'openAmount',80,'reference','Apertura F-1','state','active','uuid',docuuid);
  event:=pg_temp.envelope(open_id,org_a,'sale','old-invoice',1,datum);
  ack:=public.lc_receive(hash_a,event);
  PERFORM pg_temp.ck(ack->>'status'='pending' AND (SELECT (data->>'existingBalance')::numeric=100 AND (data->>'opening')::boolean
      FROM public.lc_proposals WHERE id=open_id),'Factura anterior compara saldo histórico con saldo real ya cargado');
  PERFORM pg_temp.ck(public.lc_receive(hash_a,event)=ack AND (SELECT count(*)=1 FROM public.lc_proposals WHERE id=open_id),'Reintento de entrega antes de revisar sin duplicar');
  hdr:=jsonb_build_object('fecha',day0,'tipo','DIARIO','openingVerified',true,'openingSourceAmount',75);
  ack:=public.lc_review(coa,open_id,'approve','Saldo verificado en dólares',hdr,pg_temp.entries(ar,equity,75,20,'USD'));
  initial_journal:=ack->>'poliza_id';
  PERFORM pg_temp.ck(ack->>'status'='approved' AND initial_journal IS NOT NULL,'Apertura reconocida únicamente por diferencia de 1500 MXN');
  again:=public.lc_review(coa,open_id,'approve','Reintento',hdr,pg_temp.entries(ar,equity,75,20,'USD'));
  PERFORM pg_temp.ck(again->>'poliza_id'=initial_journal AND (SELECT count(*)=1 FROM public.polizas WHERE company_id=coa),'Doble aprobación conserva la póliza');
  PERFORM pg_temp.ck((public.lc_balances(coa,day0-1)->>'cxc')::numeric=100 AND (public.lc_balances(coa,day0)->>'cxc')::numeric=1600,'Inclusividad exacta de la fecha de corte');
  PERFORM pg_temp.ck((SELECT sum(l.amount)=1500 FROM public.lc_ledger(coa,day0) l WHERE l.category='cxc' AND l.day=day0 AND l.poliza_id=initial_journal
    AND l.reference='Apertura F-1' AND l.event_id=open_id),'Libro enlaza fecha, póliza, referencia, cuenta y evento de apertura');
  PERFORM pg_temp.ck((SELECT count(*)=2 FROM public.poliza_movements m JOIN public.lc_foreign_currency c ON c.movement_id=m.id
    WHERE m.poliza_id=initial_journal AND m.tipo_cambio=20 AND c.currency='USD' AND m.abono_me+m.cargo_me=75),'Registro conserva 75 USD a 20 en los dos movimientos');
  diff:=false;
  BEGIN PERFORM public.lc_receive(hash_a,event||jsonb_build_object('data',datum||'{"amount":120}'));
  EXCEPTION WHEN raise_exception THEN diff:=SQLERRM='LC_EVENT_CONFLICT'; END;
  PERFORM pg_temp.ck(diff,'Mismo identificador y contenido distinto no pierde el original');
  diff:=false;
  BEGIN PERFORM public.lc_receive(hash_b,event); EXCEPTION WHEN raise_exception THEN diff:=SQLERRM='LC_NOT_CONNECTED'; END;
  PERFORM pg_temp.ck(diff,'La empresa B conserva su vínculo propio');
  ack:=public.lc_receive(hash_a,pg_temp.envelope(next_id,org_a,'sale','old-invoice',2,datum));
  PERFORM pg_temp.ck(ack->>'status'='linked' AND ack->>'poliza_id'=initial_journal,'Una nueva versión idéntica vincula el asiento existente');
  ack:=public.lc_receive(hash_a,pg_temp.envelope(gen_random_uuid(),org_a,'sale','closed',5,datum||'{"openAmount":0}'));
  PERFORM pg_temp.ck(ack->>'status'='superseded','Documento anterior al corte sin saldo excluido');
  ack:=public.lc_receive(hash_a,pg_temp.envelope(gen_random_uuid(),org_a,'sale','historical-cancel',6,datum||'{"state":"cancelled","cancelledOn":"2026-03-03"}'));
  PERFORM pg_temp.ck(ack->>'status'='blocked','Baja posterior de apertura desconocida se revisa sin generar asiento');
  datum:=jsonb_build_object('date',day0+1,'currency','USD','rate',20,'amount',25,'reference','Parcialidad 01','state','active');
  event:=pg_temp.envelope(pay_id,org_a,'receipt','partial-01',20,datum);
  PERFORM public.lc_receive(hash_a,event);
  hdr:=jsonb_build_object('fecha',day0+1,'tipo','INGRESO');
  ack:=public.lc_review(coa,pay_id,'approve',NULL,hdr,pg_temp.entries(cash,ar,25,20,'USD'));
  journal:=ack->>'poliza_id';
  metric:=public.lc_balances(coa,day0+1);
  PERFORM pg_temp.ck((metric->>'cxc')::numeric=1100 AND (metric->>'banks')::numeric=500 AND (metric->>'revenue')::numeric=0,'Cobro parcial no genera ingreso duplicado');
  ack:=public.lc_receive(hash_a,pg_temp.envelope(last_id,org_a,'receipt','partial-01',21,datum||'{"amount":30}'));
  PERFORM pg_temp.ck(ack->>'status'='pending' AND (SELECT previous_poliza_id=journal FROM public.lc_proposals WHERE id=last_id),'Cambio posterior conserva vínculo a la póliza original');
  ack:=public.lc_review(coa,last_id,'approve',NULL,hdr||jsonb_build_object('fecha',day0+2),pg_temp.entries(cash,ar,30,20,'USD'));
  PERFORM pg_temp.ck(ack->>'reverse_id' IS NOT NULL AND (public.lc_balances(coa,day0+2)->>'banks')::numeric=600 AND
    (public.lc_balances(coa,day0+1)->>'banks')::numeric=500,'Corrección invierte 500 y reconoce 600, sin alterar el cierre del día anterior');
  ack:=public.lc_receive(hash_a,pg_temp.envelope(undo_id,org_a,'receipt','partial-01',22,datum||'{"state":"cancelled","amount":30}'));
  PERFORM pg_temp.ck(ack->>'status'='pending','Reversión de cobro materializado requiere revisión');
  ack:=public.lc_review(coa,undo_id,'approve','Reversión confirmada',hdr||jsonb_build_object('fecha',day0+3),'[]');
  metric:=public.lc_balances(coa,day0+3);
  PERFORM pg_temp.ck(ack->>'status'='approved' AND (metric->>'banks')::numeric=0 AND (metric->>'cxc')::numeric=1600,'La baja restablece caja y cartera');
  PERFORM pg_temp.ck((SELECT sum(l.amount)=0 FROM public.lc_ledger(coa,day0+3) l WHERE category='banks'),'Suma del libro igual al tablero después de dos reversos');
  PERFORM pg_temp.ck((public.lc_balances(cob,day0+3)->>'banks')::numeric=0 AND NOT EXISTS(SELECT FROM public.lc_ledger(cob,day0+3)),'El libro de B queda vacío');
  -- La Bóveda guarda MontoTotalPagos en MXN y mantiene la divisa de cada Pago/DoctoRelacionado.
  INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,receptor_rfc,receptor_nombre,
    concepto_principal,moneda,tipo_cambio,total,xml_raw,uuid_relacionado,related_docs)
    VALUES(rep::text,coa,upper(rep::text),day0+4,'P','EMITIDO','XEXX010101001','Empresa prueba A','CCC010101CC1','Cliente','Pago USD','MXN',1,500,'<qa-rep/>',upper(docuuid::text),jsonb_build_array(jsonb_build_object('idDocumento',docuuid,'numParcialidad',1,'pagoMoneda','USD','pagoTipoCambio',20))),
      (rep_b::text,coa,upper(rep_b::text),day0+4,'P','RECIBIDO','CCC010101CC1','Proveedor','XEXX010101001','Empresa prueba A','Pago proveedor','MXN',1,500,'<qa-proveedor/>',upper(docuuid::text),jsonb_build_array(jsonb_build_object('idDocumento',docuuid,'numParcialidad',1,'pagoMoneda','USD','pagoTipoCambio',20)));
  datum:=jsonb_build_object('date',day0+4,'currency','USD','rate',20,'amount',25,'state','active','uuid',upper(rep::text),'relatedUuid',docuuid,'reference','REP USD 25');
  chosen:=gen_random_uuid();
  ack:=public.lc_receive(hash_a,pg_temp.envelope(chosen,org_a,'rep','issued-rep',1,datum));
  PERFORM pg_temp.ck(ack->>'status'='pending','REP USD 25 a 20 corresponde a los MXN 500 de Bóveda; '||ack::text);
  hdr:=jsonb_build_object('fecha',day0+4,'tipo','DIARIO','evidenceOnly',true);
  ack:=public.lc_review(coa,chosen,'approve','Relacionado con el pago',hdr,'[]');
  PERFORM pg_temp.ck(ack->>'status'='linked' AND ack->>'poliza_id' IS NULL,'Recibo fiscal de evidencia no repite el abono bancario');
  chosen:=gen_random_uuid();
  ack:=public.lc_receive(hash_a,pg_temp.envelope(chosen,org_a,'rep','unexpected-fx',1,datum||'{"rate":19}'));
  PERFORM pg_temp.ck(ack->>'status'='blocked','Tipo de cambio distinto deja la diferencia para revisar');
  chosen:=gen_random_uuid();
  datum:=(datum-'uuid')||'{"state":"pending","issue":"Seleccionar el REP recibido"}';
  ack:=public.lc_receive(hash_a,pg_temp.envelope(chosen,org_a,'rep','supplier:QA',1,datum));
  PERFORM pg_temp.ck(ack->>'status'='blocked','REP de proveedor pendiente hasta identificar el XML de su Bóveda');
  ack:=public.lc_review(coa,chosen,'approve',NULL,hdr||jsonb_build_object('repUuid',rep_b),'[]');
  PERFORM pg_temp.ck(ack->>'status'='linked','Selección de UUID recibido valida la parcialidad y concilia el comprobante sin duplicar pago');
  chosen:=gen_random_uuid();
  PERFORM public.lc_receive(hash_a,pg_temp.envelope(chosen,org_a,'rep','supplier:grouped',1,datum||'{"amount":10}'));
  diff:=false; BEGIN
    PERFORM public.lc_review(coa,chosen,'approve',NULL,hdr||jsonb_build_object('repUuid',rep_b),'[]');
  EXCEPTION WHEN raise_exception THEN diff:=SQLERRM='LC_DOCUMENT_MISMATCH'; END;
  PERFORM pg_temp.ck(diff AND (SELECT status='blocked' FROM public.lc_proposals WHERE id=chosen),'REP agrupado de 500 no liquida por sí solo un pago de 200');
  -- Dos documentos de Bóveda a crédito: venta en marzo y compra en abril.
  INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,receptor_rfc,receptor_nombre,
    concepto_principal,moneda,tipo_cambio,total,subtotal,xml_raw,metodo_pago)
    VALUES(income_id::text,coa,income_id::text,'2026-03-31T12:00:00-06:00','I','EMITIDO','XEXX010101001','Empresa prueba A','CCC010101CC1','Cliente','Honorarios','MXN',1,120,120,'<qa-venta/>','PPD'),
      (expense_id::text,coa,expense_id::text,'2026-04-01T12:00:00-06:00','I','RECIBIDO','CCC010101CC1','Proveedor','XEXX010101001','Empresa prueba A','Flete','USD',20,3,3,'<qa-compra/>','PPD');
  chosen:=gen_random_uuid();
  event:=pg_temp.envelope(chosen,org_a,'sale','current-sale',1,jsonb_build_object('date','2026-03-31','currency','MXN','rate',1,'amount',120,'reference','Venta marzo','state','active','uuid',income_id));
  PERFORM public.lc_receive(hash_a,event);
  ack:=public.lc_review(coa,chosen,'approve',NULL,'{"fecha":"2026-03-31","tipo":"DIARIO"}',pg_temp.entries(ar,sales,120,1,'MXN'));
  PERFORM pg_temp.ck(ack->>'status'='approved' AND (public.lc_balances(coa,'2026-03-31')->>'revenue')::numeric=120,'Documento de marzo entra en el ingreso documental de marzo');
  chosen:=gen_random_uuid();
  event:=pg_temp.envelope(chosen,org_a,'purchase','current-purchase',1,jsonb_build_object('date','2026-04-01','currency','USD','rate',20,'amount',3,'reference','Compra abril','state','active','uuid',expense_id));
  PERFORM public.lc_receive(hash_a,event);
  ack:=public.lc_review(coa,chosen,'approve',NULL,'{"fecha":"2026-04-01","tipo":"DIARIO"}',pg_temp.entries(costs,supplier,3,20,'USD'));
  metric:=public.lc_balances(coa,'2026-04-01');
  PERFORM pg_temp.ck((metric->>'revenue')::numeric=0 AND (metric->>'costs')::numeric=60 AND (metric->>'cxp')::numeric=60
    AND (metric->>'cxc')::numeric=1720 AND (metric->>'banks')::numeric=0,'Abril arrastra cartera sin arrastrar ingresos de marzo, compra a 3 USD × 20');
  PERFORM pg_temp.ck((SELECT count(*)=1 FROM public.lc_ledger(coa,'2026-04-01') l WHERE l.category='costs' AND l.day='2026-04-01'
    AND l.amount=60 AND upper(l.uuid)=upper(expense_id::text) AND l.reference='Compra abril'),'Libro del gasto mantiene UUID, importe en MXN y fecha de la compra');
  ack:=public.lc_receive(hash_a,pg_temp.envelope(gen_random_uuid(),org_a,'receipt','partial-01',19,datum));
  PERFORM pg_temp.ck(ack->>'status'='superseded','Una entrega tardía queda superada');
END $suite$;
ROLLBACK;
