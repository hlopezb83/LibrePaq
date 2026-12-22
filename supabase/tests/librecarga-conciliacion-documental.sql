BEGIN;
DO $test$
DECLARE actor uuid:=gen_random_uuid(); co text:='test-'||actor; plan jsonb; pick jsonb; r jsonb; l text;
BEGIN
 INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test');
 INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Prueba',actor::text);
 INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
 VALUES(co,actor::text,co,'Prueba','AAA010101AAA','601','64000');
 INSERT INTO public.user_profiles(id,email,platform_role,status) VALUES(actor::text,actor||'@example.test','NONE','ACTIVO')
 ON CONFLICT(id) DO UPDATE SET platform_role='NONE',status='ACTIVO';
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
 INSERT INTO public.erp27_pilot VALUES(co);
 INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,initial_balance)
 VALUES(co||'ar',co,'105.01','Clientes','ACTIVO','DEUDORA',1,true,'105.01',0),
 (co||'bank',co,'102.01','Banco','ACTIVO','DEUDORA',1,true,'102.01',0);
 FOREACH l IN ARRAY ARRAY['a','b','c'] LOOP
   INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,review_status)
    VALUES(co||l,co,'INGRESO',ascii(l),'2026-10-03',2026,10,'Ejemplo','APROBADA');
   INSERT INTO public.poliza_movements(id,poliza_id,account_id,account_code,account_name,referencia,cargo,abono,line_position)
    VALUES(co||l||'1',co||l,co||'bank','102.01','Banco',CASE WHEN l='c' THEN 'unique' ELSE 'same' END,123,0,1),
          (co||l||'2',co||l,co||'ar','105.01','Clientes','',0,123,2);
   INSERT INTO public.bank_statement_lines(id,company_id,account_id,fecha,ejercicio,periodo,descripcion,referencia,abono_banco,cargo_banco)
   VALUES(co||l,co,co||'bank','2026-10-03',2026,10,'Prueba',CASE WHEN l='c' THEN 'unique' ELSE 'same' END,123,0);
 END LOOP;
 -- Contraparte en divisa. El equivalente MXN no debe cruzarse con el saldo nominal en USD.
 INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code,initial_balance,currency)
 VALUES(co||'usd',co,'102.02','Banco USD','ACTIVO','DEUDORA',1,true,'102.01',0,'USD');
 INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,review_status)
 VALUES(co||'fx',co,'INGRESO',200,'2026-10-03',2026,10,'Ingreso USD','APROBADA');
 INSERT INTO public.poliza_movements(id,poliza_id,account_id,account_code,account_name,referencia,cargo,abono,line_position,cargo_me,abono_me,tipo_cambio)
 VALUES(co||'fx1',co||'fx',co||'usd','102.02','Banco USD','FX',123,0,1,6.15,0,20),
       (co||'fx2',co||'fx',co||'ar','105.01','Clientes','',0,123,2,NULL,NULL,NULL);
 INSERT INTO public.bank_statement_lines(id,company_id,account_id,fecha,ejercicio,periodo,descripcion,referencia,abono_banco,cargo_banco)
 VALUES(co||'fx',co,co||'usd','2026-10-03',2026,10,'Prueba USD','FX',123,0);
 IF public.erp27_bank(co,co||'usd',2026,10)<>'[]' THEN RAISE EXCEPTION 'Confundió equivalencia MXN con nominal USD'; END IF;
 UPDATE public.bank_statement_lines SET abono_banco=6.15 WHERE company_id=co AND id=co||'fx';
 IF (SELECT count(*) FROM jsonb_array_elements(public.erp27_bank(co,co||'usd',2026,10)) t WHERE t->>'exact'='true' AND t->>'currency'='USD')<>1
 THEN RAISE EXCEPTION 'No reconoció importe en divisa'; END IF;
 UPDATE public.bank_statement_lines SET abono_banco=0,cargo_banco=6.15 WHERE company_id=co AND id=co||'fx';
 IF public.erp27_bank(co,co||'usd',2026,10)<>'[]' THEN RAISE EXCEPTION 'Aceptó signo opuesto'; END IF;
 plan:=public.erp27_bank(co,co||'bank',2026,10);
 IF (SELECT count(*) FROM jsonb_array_elements(plan) t WHERE (t->>'exact')::boolean)<>1 OR
   EXISTS(SELECT FROM public.bank_statement_lines WHERE company_id=co AND matched_movement_id IS NOT NULL)
   THEN RAISE EXCEPTION 'Previsualización inválida %',jsonb_array_length(plan);END IF;
 SELECT value INTO pick FROM jsonb_array_elements(plan) WHERE value->>'exact'='true';
 BEGIN
  PERFORM public.erp27_bank(co,co||'bank',2026,10,jsonb_build_array(pick,plan->0));RAISE EXCEPTION 'Empate aceptado';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'BANK_REVIEW_CHANGED' THEN RAISE; END IF; END;
 PERFORM public.erp27_bank(co,co||'bank',2026,10,jsonb_build_array(pick));
 BEGIN
  PERFORM public.erp27_bank(co,co||'bank',2026,10,jsonb_build_array(pick));RAISE EXCEPTION 'Partida reutilizada';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'BANK_REVIEW_CHANGED' THEN RAISE; END IF; END;
 INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,serie,folio,emisor_rfc,emisor_nombre,receptor_rfc,receptor_nombre,
 concepto_principal,xml_raw,moneda,total,is_foreign_no_cfdi,review_origin,poliza_id)
 VALUES(co||'doc',co,'EXT-TEST-1','2026-10-03','I','RECIBIDO','EXT','A1','XEXX010101000','Prueba exterior','AAA010101AAA','Prueba',
 'Flete','','USD',120,true,'{"country":"CHN","taxId":"123"}',NULL);
 UPDATE public.cfdi_documents SET poliza_id=co||'a' WHERE id=co||'doc';
 BEGIN
   UPDATE public.cfdi_documents SET deductible_pct=100 WHERE id=co||'doc';
   RAISE EXCEPTION 'Permitió el dictamen directo';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REVIEW_REQUIRED' THEN RAISE; END IF; END;
 BEGIN
   DELETE FROM public.cfdi_documents WHERE id=co||'doc';
   RAISE EXCEPTION 'Perdió el expediente';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REVIEW_HISTORY' THEN RAISE; END IF; END;
 IF EXISTS(SELECT FROM public.cfdi_documents WHERE company_id=co AND (deductible_pct IS NOT NULL OR poliza_id IS NULL))
 THEN RAISE EXCEPTION 'No debe fijar porcentaje al contabilizar'; END IF;
 BEGIN
  PERFORM public.erp27_fiscal(co,2026,10);RAISE EXCEPTION 'Sin despacho';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REVIEW_STAFF' THEN RAISE; END IF; END;
 INSERT INTO public.fiscal_firms(workspace_id,owner_user_id,verification_ref,verified_at)
 VALUES(co,actor::text,'TEST',statement_timestamp()-interval '1 minute');
 r:=public.erp27_fiscal(co,2026,10)->0;
 IF r->>'decision' IS DISTINCT FROM 'Pendiente' THEN RAISE EXCEPTION 'No se encontró el pendiente'; END IF;
 BEGIN
   INSERT INTO public.period_locks(company_id,ejercicio,periodo,is_locked) VALUES(co,2026,10,true);
   RAISE EXCEPTION 'Permitió cierre con pendiente';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE 'Dictamen fiscal pendiente%' THEN RAISE; END IF; END;
 BEGIN
   INSERT INTO public.period_locks(company_id,ejercicio,periodo,is_locked) VALUES(co,2026,13,true);
   RAISE EXCEPTION 'Cierre anual con pendiente';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE 'Dictamen fiscal pendiente%' THEN RAISE; END IF; END;
 pick:=r;
 r:=public.erp27_fiscal(co,2026,10,r||'{"nature":"Costo","decision":"Parcial","percentage":"42.50","reason":"Soporte validado"}'::jsonb);
 IF (r#>>'{0,percentage}')::numeric IS DISTINCT FROM 42.5 THEN RAISE EXCEPTION 'Dictamen incorrecto'; END IF;
 BEGIN
   PERFORM public.erp27_fiscal(co,2026,10,pick||'{"nature":"Costo","decision":"Procedente","reason":"Versión previa"}'::jsonb);
   RAISE EXCEPTION 'Dictamen anterior aceptado';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REVIEW_STALE' THEN RAISE; END IF; END;
 INSERT INTO public.period_locks(company_id,ejercicio,periodo,is_locked) VALUES(co,2026,10,true);
 IF public.erp27_bank(co,co||'bank',2026,10)<>'[]' THEN RAISE EXCEPTION 'Periodo cerrado'; END IF;
END $test$;
ROLLBACK;
