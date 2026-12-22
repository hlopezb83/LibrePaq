-- Solo ensayo local. Se comprueba el nombre exacto de cada regla que rechaza la operación.
BEGIN;
INSERT INTO auth.users(id,email) VALUES ('81000000-0000-4000-8000-000000000041','prueba41@example.test');
INSERT INTO public.organizations(id,name,owner_user_id) VALUES ('org41','Ensayo','81000000-0000-4000-8000-000000000041');
INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
  VALUES ('comp41','81000000-0000-4000-8000-000000000041','org41','Ensayo','AAA010101AAA','601','64000');
INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,sat_group_code)
  SELECT 'acc41-'||n,'comp41',c,c,'ACTIVO','DEUDORA',3,'102.01' FROM (VALUES('a','102.01'),('b','102.02')) acct(n,c);
INSERT INTO public.accounting_rules(id,company_id,operation_account_code,deductible_pct)
  VALUES ('min41','comp41','102.01',0),('max41','comp41','102.02',100);
INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto)
  VALUES ('pol41','comp41','DIARIO',1,'2026-10-01',2026,10,'Prueba');
INSERT INTO public.poliza_movements(id,poliza_id,account_id,account_code,account_name,cargo,abono)
  VALUES ('debit41','pol41','acc41-a','102.01','Prueba',10,0),('credit41','pol41','acc41-b','102.02','Prueba',0,10);
INSERT INTO public.bank_statement_lines(id,company_id,account_id,fecha,ejercicio,periodo,descripcion,cargo_banco,abono_banco)
  VALUES ('line41','comp41','acc41-a','2026-10-01',2026,10,'Prueba',10,0);
INSERT INTO public.bank_statement_matches(id,company_id,bank_line_id,movement_id,poliza_id,matched_amount)
  VALUES ('match41','comp41','line41','debit41','pol41',10);
SET CONSTRAINTS ALL IMMEDIATE;
DO $tests$
DECLARE
  problem text;
  amount numeric;
BEGIN
  FOREACH amount IN ARRAY ARRAY[-1,101] LOOP
    BEGIN
      UPDATE public.accounting_rules SET deductible_pct=amount WHERE id='min41';
      RAISE EXCEPTION 'Deducibilidad inválida aceptada';
    EXCEPTION WHEN check_violation THEN
      GET STACKED DIAGNOSTICS problem=CONSTRAINT_NAME;
      IF problem<>'accounting_rules_deductible_pct_check' THEN RAISE; END IF;
    END;
  END LOOP;
  BEGIN
    INSERT INTO public.bank_statement_matches(id,company_id,bank_line_id,movement_id,poliza_id,matched_amount)
      VALUES ('other41','comp41','line41','debit41','pol41',10);
    RAISE EXCEPTION 'Se duplicó la conciliación';
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS problem=CONSTRAINT_NAME;
    IF problem<>'idx_bank_statement_matches_pair' THEN RAISE; END IF;
  END;
  DELETE FROM public.bank_statement_lines WHERE id='line41';
  IF NOT FOUND OR EXISTS(SELECT FROM public.bank_statement_matches WHERE id='match41') THEN
    RAISE EXCEPTION 'Falló la referencia con borrado en cascada de la línea sintética';
  END IF;
  BEGIN
    INSERT INTO public.polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto)
      VALUES ('repeat41','comp41','DIARIO',1,'2026-10-02',2026,10,'Duplicado');
    RAISE EXCEPTION 'Se duplicó el folio';
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS problem=CONSTRAINT_NAME;
    IF problem<>'uq_polizas_company_folio' THEN RAISE; END IF;
  END;
  FOREACH amount IN ARRAY ARRAY[-1,1] LOOP
    BEGIN
      UPDATE public.poliza_movements SET abono=amount WHERE id='debit41';
      RAISE EXCEPTION 'Se aceptó una partida negativa o con ambos lados positivos';
    EXCEPTION WHEN check_violation THEN
      GET STACKED DIAGNOSTICS problem=CONSTRAINT_NAME;
      IF problem<>'chk_poliza_movements_nonneg_xor' THEN RAISE; END IF;
    END;
  END LOOP;
END $tests$;
ROLLBACK;
