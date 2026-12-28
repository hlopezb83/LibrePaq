-- Póliza A con un cruce directo y otro compartido con B. La segunda línea
-- del grupo sólo es visible desde B, en un periodo distinto.
BEGIN;
DO $test$
DECLARE
  actor uuid:=gen_random_uuid(); co text:='aviso_'||actor; j text:=co||'a'; k text:=co||'b';
  first_check jsonb; next_check jsonb;
BEGIN
  INSERT INTO auth.users(id,email) VALUES(actor,actor||'@example.test');
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(co,'Prueba',actor);
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,actor,co,'Empresa de prueba','XEXX010101001','601','64000');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,is_affectable,sat_group_code)
    SELECT co||n,co,n,n,'ACTIVO','DEUDORA',3,true,n FROM unnest(array['102.01','105.01']) n;
  INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto)
    VALUES(j,co,'INGRESO',1,'2026-08-14',2026,8,'Prueba A'),(k,co,'INGRESO',2,'2026-08-15',2026,8,'Prueba B');
  INSERT INTO public.poliza_movements(id,poliza_id,account_id,account_code,account_name,cargo,abono,line_position)
    SELECT journal||seq,journal,co||acc,acc,acc,dr,cr,seq
    FROM (VALUES(j,1,'102.01',15,0),(j,2,'102.01',25,0),(j,3,'105.01',0,40),
      (k,1,'102.01',35,0),(k,2,'105.01',0,35)) AS lines(journal,seq,acc,dr,cr);
  INSERT INTO public.bank_statement_lines(id,company_id,account_id,fecha,ejercicio,periodo,descripcion,abono_banco,matched_movement_id)
    VALUES(co||'l1',co,co||'102.01','2026-08-14',2026,8,'Directo',15,j||'1'),
          (co||'l2',co,co||'102.01','2026-08-15',2026,8,'Agrupado',30,j||'2'),
          (co||'l3',co,co||'102.01','2026-09-01',2026,9,'Agrupado',30,k||'1');
  INSERT INTO public.bank_statement_matches(id,company_id,bank_line_id,movement_id,poliza_id,matched_amount)
    VALUES(co||'g1',co,co||'l2',j||'2',j,25),(co||'g2',co,co||'l2',k||'1',k,5),
          (co||'g3',co,co||'l3',k||'1',k,30);
  IF has_function_privilege('anon','public.erp_journal_bank_impact(text,text,text)','execute')
    OR NOT has_function_privilege('authenticated','public.erp_journal_bank_impact(text,text,text)','execute')
    THEN RAISE EXCEPTION 'Permisos incorrectos'; END IF;
  BEGIN
    PERFORM public.erp_journal_bank_impact(co,j,actor::text);
    RAISE EXCEPTION 'Se omitió el permiso de Bancos';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  INSERT INTO public.erp27_pilot(company_id) VALUES(co);
  BEGIN
    PERFORM public.erp_journal_bank_impact(co,j,gen_random_uuid()::text);
    RAISE EXCEPTION 'Actor incorrecto';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'BANK_SESSION' THEN RAISE; END IF; END;
  BEGIN
    PERFORM public.erp_journal_bank_impact(co,'ajena',actor::text);
    RAISE EXCEPTION 'Póliza ajena';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'BANK_JOURNAL' THEN RAISE; END IF; END;
  first_check:=public.erp_journal_bank_impact(co,j,actor::text);
  IF NOT first_check @> '{"individual":1,"grouped":2,"otherJournals":1}'::jsonb
    OR first_check IS DISTINCT FROM public.erp_journal_bank_impact(co,j,actor::text)
    THEN RAISE EXCEPTION 'Alcance incorrecto %',first_check; END IF;
  DELETE FROM public.bank_statement_matches WHERE company_id=co;
  UPDATE public.bank_statement_lines SET matched_movement_id=NULL WHERE company_id=co AND id<>co||'l1';
  next_check:=public.erp_journal_bank_impact(co,j,actor::text);
  IF NOT next_check @> '{"individual":1,"grouped":0,"otherJournals":0}'::jsonb
    OR next_check->>'revision' IS NOT DISTINCT FROM first_check->>'revision'
    THEN RAISE EXCEPTION 'Cambio no detectado'; END IF;
  IF NOT public.erp_journal_bank_impact(co,k,actor::text) @> '{"individual":0,"grouped":0,"otherJournals":0}'::jsonb
    THEN RAISE EXCEPTION 'Falso positivo'; END IF;
END $test$;
ROLLBACK;
