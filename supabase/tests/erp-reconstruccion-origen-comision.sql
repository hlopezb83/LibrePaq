-- Un CFDI de comisión se concilia contra lo ya pagado. Se protege también
-- una propuesta creada antes de la reserva y aún sin autorizar.
BEGIN;
CREATE FUNCTION pg_temp.fee_entry(batch uuid,bk uuid,actor uuid,proof uuid,part jsonb,step text,yr int)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE req uuid:=gen_random_uuid();
BEGIN
 IF yr=2026 THEN
   INSERT INTO public.rebuild_post_events(run_id,revision,generation,book,actor,request,packet,step,kind,
      reason,evidence,digest,payload,detail,receipt) VALUES
      (batch,10,1,bk,actor,req,req,step,'entry','Ejemplo local de comisión',proof,'ensayo','{}',part,'{}');
 ELSE
   INSERT INTO public.rebuild_next_events(company_id,fiscal_year,book,revision,request,packet,actor,kind,step,
      reason,evidence,support,digest,payload,detail,movements,receipt) VALUES
      ('prueba-fuentes',yr,bk,10,req,req,actor,'entry',step,'Ejemplo local de comisión',proof,'ensayo','ensayo','{}',part,'[]','{}');
 END IF;
END $$;

DO $sources$
DECLARE
 co text:='prueba-fuentes'; actor uuid:=gen_random_uuid(); reviewer uuid:=gen_random_uuid();
 bk uuid:=gen_random_uuid(); run public.rebuild_runs; proof uuid:=gen_random_uuid();
 req uuid:=gen_random_uuid(); new_book uuid; ledger jsonb; acc uuid; ordinary uuid; tx uuid;
 d public.cfdi_documents; choice jsonb; fee jsonb; part jsonb; later jsonb;
 xml_uuid text:=upper(gen_random_uuid()::text); n int; op text; method text;
BEGIN
 IF EXISTS(SELECT FROM pg_proc p CROSS JOIN unnest(ARRAY['anon','authenticated','service_role','authenticator']) u
    WHERE p.pronamespace='public'::regnamespace AND p.proname IN ('rebuild_fee_sources','rebuild_fee_prior',
      'rebuild_doc_exclusion','rebuild_doc_exclusion_before_bank','rebuild_fee_source_guard')
      AND has_function_privilege(u,p.oid,'EXECUTE')) THEN RAISE EXCEPTION 'Función interna pública'; END IF;
 INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test'),(reviewer,reviewer||'@example.test');
 INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Ensayo',actor);
 INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
   VALUES(co,actor,co,'Ejemplo de comisiones','AAA010101AAA','601','64000');
 INSERT INTO public.user_profiles(id,email,platform_role,status) VALUES(actor::text,actor||'@example.test','NONE','ACTIVO')
   ON CONFLICT(id) DO UPDATE SET platform_role='NONE',status='ACTIVO';
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
 INSERT INTO public.fiscal_firms(workspace_id,owner_user_id,verification_ref) VALUES(co,actor,'ensayo');
 proof:=(public.fiscal_dossier(co,202612,jsonb_build_object('action','upload',
   'pdf',encode(convert_to(E'%PDF-1.4\nSimulado\n%%EOF','UTF8'),'base64'),
   'data','{"kind":"support","rfc":"AAA010101AAA","name":"Control.pdf","folio":"S-2026","reason":"Control de pagos inventado",
     "replaces":"","reference":"","paidOn":"","update":0,"surcharge":0,"concepts":[]}'::jsonb))->>'id')::uuid;
 INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,currency) VALUES
   ('src-fee',co,'601-01-005','Comisiones','GASTOS','DEUDORA',3,true,'701.10','MXN'),
   ('src-cost',co,'601-01-001','Gasto','GASTOS','DEUDORA',3,true,'601.01','MXN'),
   ('src-vendor',co,'201-01-001','Proveedor','PASIVO','ACREEDORA',3,true,'201.01','MXN');
 INSERT INTO public.rebuild_runs(company_id,fiscal_year,captured_by,source_digest,source_catalog)
    VALUES(co,2026,actor,repeat('a',64),jsonb_build_object('accounts',(SELECT jsonb_agg(to_jsonb(a))
      FROM public.accounts a WHERE a.company_id=co))) RETURNING * INTO run;
 INSERT INTO public.rebuild_books(id,run_id,kind) VALUES(bk,run.id,'draft');
 INSERT INTO public.rebuild_accounts(book_id,source_id,code,name,currency,nature,sat_group,postable,is_bank,opening)
   SELECT bk,id,code,name,currency,nature,sat_group_code,true,false,0 FROM public.accounts WHERE company_id=co;
 SELECT id INTO STRICT acc FROM public.rebuild_accounts WHERE book_id=bk AND source_id='src-fee';
 SELECT id INTO STRICT ordinary FROM public.rebuild_accounts WHERE book_id=bk AND source_id='src-cost';
 SELECT id INTO STRICT tx FROM public.rebuild_accounts WHERE book_id=bk AND source_id='src-vendor';
 INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,emisor_rfc,emisor_nombre,
    receptor_rfc,receptor_nombre,concepto_principal,xml_raw,moneda,tipo_cambio,subtotal,total,metodo_pago,forma_pago)
 VALUES('src-xml',co,xml_uuid,'2026-10-10 18:00Z','I','RECIBIDO','BAN010101AAA','Banco de prueba',
    'AAA010101AAA','Empresa simulada','Comisión bancaria','<ejemplo/>','MXN',1,10,10,'PPD','03') RETURNING * INTO d;
 choice:=jsonb_build_object('id',d.id,'operation',ordinary,'counter',tx);
 FOREACH method IN ARRAY ARRAY['PPD','PUE'] LOOP
   UPDATE public.cfdi_documents SET metodo_pago=method WHERE id=d.id RETURNING * INTO d;
   IF method='PUE' THEN choice:=(choice-'counter')||jsonb_build_object('line',gen_random_uuid(),'clearing','C1'); END IF;
   BEGIN
    PERFORM public.rebuild_doc_plan(run,bk,choice);
    RAISE EXCEPTION 'Preparó gasto duplicado con CFDI de comisión %',method;
   EXCEPTION WHEN invalid_parameter_value THEN
    IF SQLERRM NOT LIKE '%CFDI de comisiones%' THEN RAISE; END IF;
   END;
 END LOOP;
 IF public.rebuild_fee_prior(co,2026,10) THEN RAISE EXCEPTION 'El ADD sin póliza detuvo el pago'; END IF;
 d.concepto_principal:='Flete internacional';
 IF public.rebuild_paid_exclusion(d,run) IS NOT NULL THEN RAISE EXCEPTION 'Se excluyó un gasto ordinario'; END IF;
 part:=jsonb_build_object('date','2026-10-10','period',10,'lines',jsonb_build_array(
       jsonb_build_object('account',acc,'debit','5.00','credit','0'),
       jsonb_build_object('account',tx,'debit','0','credit','5.00')));
 fee:=part||jsonb_build_object('settlement',jsonb_build_object('kind','foreign','fee',
     jsonb_build_object('document',gen_random_uuid(),'expense',acc,'amountMxn','5.00')));
 -- Un comprobante o asiento que ya existía antes de activar el libro merece
 -- revisión aunque el CFDI no sea apto para cotejar sus conceptos.
 FOR n IN 1..3 LOOP
   BEGIN
    INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,cfdi_uuid,origin,review_status)
      VALUES('src-previous',co,'EGRESO',1,'2026-10-10',2026,10,'Cargo de prueba',CASE WHEN n=1 THEN lower(xml_uuid) END,
        'MANUAL','BORRADOR');
    IF n>1 THEN
      INSERT INTO public.poliza_movements(id,poliza_id,account_id,account_code,account_name,cargo,abono,cfdi_uuid)
       SELECT 'src-line','src-previous',a.id,a.code,a.name,5,0,CASE WHEN n=2 THEN xml_uuid END
       FROM public.accounts a WHERE a.id=CASE WHEN n=2 THEN 'src-cost' ELSE 'src-fee' END;
    END IF;
    IF NOT public.rebuild_fee_prior(co,2026,10) OR public.rebuild_fee_prior(co,2026,11)
        OR public.rebuild_fee_prior('empresa-ajena',2026,10) THEN RAISE EXCEPTION 'Cruce histórico sin alcance'; END IF;
    BEGIN
      PERFORM pg_temp.fee_entry(run.id,bk,actor,proof,fee,'prepare',2026);
      RAISE EXCEPTION 'Se permitió contabilizar dos veces la comisión histórica';
    EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM NOT LIKE '%mismo mes%' THEN RAISE; END IF; END;
    RAISE SQLSTATE 'Z9911';
   EXCEPTION WHEN SQLSTATE 'Z9911' THEN NULL; END;
 END LOOP;
 FOREACH op IN ARRAY ARRAY['prepare','approve'] LOOP
   BEGIN
     PERFORM pg_temp.fee_entry(run.id,bk,actor,proof,part,op,2026);
     RAISE EXCEPTION 'Registró una comisión manual';
   EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM NOT LIKE '%reservado%' THEN RAISE; END IF; END;
   BEGIN
     PERFORM pg_temp.fee_entry(run.id,bk,actor,proof,part||jsonb_build_object('source',jsonb_build_object('id',d.id)),op,2026);
     RAISE EXCEPTION 'Registró el documento reservado';
   EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM NOT LIKE '%CFDI bancario%' THEN RAISE; END IF; END;
 END LOOP;
 BEGIN
   PERFORM pg_temp.fee_entry(run.id,bk,actor,proof,fee,'prepare',2026);
   IF EXISTS(SELECT FROM public.rebuild_fee_sources(co,2026,bk)) THEN RAISE EXCEPTION 'Propuesta sin aprobación'; END IF;
   RAISE SQLSTATE 'Z9911';
 EXCEPTION WHEN SQLSTATE 'Z9911' THEN NULL; END;
 INSERT INTO public.rebuild_years(run_id,owner_id,enabled,generation,active_book) VALUES(run.id,actor,true,1,bk);
 INSERT INTO public.rebuild_post_events(run_id,revision,generation,book,actor,request,packet,step,kind,
    reason,evidence,digest,payload,detail,receipt)
 VALUES(run.id,1,1,bk,actor,req,req,'prepare','close','Cierre de simulación',proof,'test','{}','{}','{}'),
       (run.id,2,1,bk,reviewer,gen_random_uuid(),req,'approve','close','Aprobación de prueba',proof,'test','{}','{}','{}');
 ledger:=public.rebuild_carry_data(public.rebuild_year_book(run.id,bk)||'{"generation":1,"revision":2}');
 INSERT INTO public.rebuild_carry(company_id,fiscal_year,run_id,packet,ledger)
    VALUES(co,2027,run.id,req,ledger) RETURNING rebuild_carry.ledger INTO ledger;
 new_book:=(ledger->>'book')::uuid;
 SELECT (a->>'id')::uuid INTO STRICT acc FROM jsonb_array_elements(ledger->'accounts') a WHERE a->>'code'='601-01-005';
 SELECT (a->>'id')::uuid INTO STRICT ordinary FROM jsonb_array_elements(ledger->'accounts') a WHERE a->>'code'='601-01-001';
 SELECT (a->>'id')::uuid INTO STRICT tx FROM jsonb_array_elements(ledger->'accounts') a WHERE a->>'code'='201-01-001';
 IF NOT EXISTS(SELECT FROM jsonb_array_elements(public.rebuild_next_catalog(ledger)) a
   WHERE a->>'id'=acc::text AND a->>'group'='701.10' AND a->'selectable'='true')
   THEN RAISE EXCEPTION 'Se perdió el grupo del auxiliar o cambió la selección'; END IF;
 later:=jsonb_build_object('date','2027-01-10','period',1,'lines',jsonb_build_array(
    jsonb_build_object('account',acc,'side','debit','nominal','5.00','rate','1'),
    jsonb_build_object('account',tx,'side','credit','nominal','5.00','rate','1')));
 BEGIN
   PERFORM pg_temp.fee_entry(run.id,new_book,actor,proof,
     public.rebuild_next_entry(2027,public.rebuild_next_catalog(ledger),later),'prepare',2027);
   RAISE EXCEPTION 'Se aceptó una comisión manual en la apertura';
 EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM NOT LIKE '%reservado%' THEN RAISE; END IF; END;
 later:=jsonb_set(later,'{lines,0,account}',to_jsonb(ordinary));
 PERFORM pg_temp.fee_entry(run.id,new_book,actor,proof,
   public.rebuild_next_entry(2027,public.rebuild_next_catalog(ledger),later),'prepare',2027);
 IF EXISTS(SELECT FROM public.rebuild_fee_sources(co,2027,new_book)) THEN RAISE EXCEPTION 'Gasto sin comisión'; END IF;
 RAISE NOTICE 'Origen validado. CFDI PUE y PPD, historial, manuales, acceso interno y cuenta ordinaria.';
END $sources$;
ROLLBACK;
