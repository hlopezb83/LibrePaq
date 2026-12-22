BEGIN;
DO $$
DECLARE
  owner_id uuid := gen_random_uuid();
  ws text := 'ws_' || left(owner_id::text, 8);
  co text := 'inventory_' || ws;
BEGIN
  PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
  INSERT INTO auth.users(id,email) VALUES(owner_id,owner_id||'@example.test');
  IF NOT EXISTS(SELECT FROM public.organizations WHERE id=ws AND owner_user_id::text=owner_id::text) THEN
    RAISE EXCEPTION 'El alta de Auth no creó el despacho del propietario';
  END IF;
  INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,owner_id,ws,co,'XAXX010101012','605','64000');
  INSERT INTO public.fixed_assets(id,company_id,codigo,nombre,categoria,fecha_adquisicion,monto_original_inversion,tasa_anual_pct)
    VALUES(co,co,'A','Equipo','COMPUTO_30','2026-05-01',12000,30);
  BEGIN
    UPDATE public.fixed_assets SET fecha_baja='2026-04-30' WHERE id=co;
    RAISE EXCEPTION 'Se aceptó una baja anterior a la compra';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE 'La baja%' THEN RAISE; END IF;
  END;
  UPDATE public.fixed_assets SET fecha_baja='2026-06-01' WHERE id=co;
  BEGIN
    UPDATE public.fixed_assets SET fecha_adquisicion='2026-06-02' WHERE id=co;
    RAISE EXCEPTION 'Se aceptó una adquisición posterior a la baja';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE 'La baja%' THEN RAISE; END IF;
  END;
  INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,sat_group_code,is_affectable) VALUES
  ('cst',co,'501-01-001','Costos','COSTOS','DEUDORA',3,'501.01',true),
  ('inv',co,'115-01-001','Almacén','ACTIVO','DEUDORA',3,'115.01',true),
  ('bank',co,'102-01-001','Banco','ACTIVO','DEUDORA',3,'102.01',true);
  PERFORM public.save_inventory_period_with_poliza_atomic(co,
    '{"ejercicio":2026,"periodo":10,"initial_inventory":1000,"purchases_override":0,"final_inventory":400}',
    '{"id":"pol_qa","tipo":"DIARIO","fecha":"2026-10-31","concepto":"Costo","origin":"MANUAL"}',
    '[{"account_id":"cst","cargo":600,"abono":0},{"account_id":"inv","cargo":0,"abono":600}]');
  BEGIN
    PERFORM public.upsert_poliza_atomic(co,
      '{"id":"pol_qa","tipo":"DIARIO","ejercicio":2026,"periodo":10,"fecha":"2026-10-31","concepto":"Costo ajustado","origin":"MANUAL"}',
      '[{"account_id":"cst","cargo":1200,"abono":0},{"account_id":"inv","cargo":0,"abono":1200}]');
    RAISE EXCEPTION 'INV-1 Se modificó la póliza de inventario';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE 'Revierte la póliza%' THEN RAISE; END IF;
  END;
  BEGIN
    UPDATE public.poliza_movements SET cargo=1200 WHERE poliza_id='pol_qa' AND cargo>0;
    RAISE EXCEPTION 'INV-1 Se modificó directamente una partida vinculada';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE 'Revierte la póliza%' THEN RAISE; END IF;
  END;
  BEGIN
    INSERT INTO public.inventory_periods(id,company_id,ejercicio,periodo,initial_inventory,purchases_override,final_inventory)
      VALUES('exceso',co,2026,9,100,0,500);
    RAISE EXCEPTION 'INV-2 Exceso con compras manuales';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE 'El inventario final%' THEN RAISE; END IF;
  END;
  BEGIN
    INSERT INTO public.inventory_periods(id,company_id,ejercicio,periodo,initial_inventory,final_inventory)
      VALUES('exceso',co,2026,9,100,500);
    RAISE EXCEPTION 'INV-2 Exceso con compras automáticas';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE 'El inventario final%' THEN RAISE; END IF;
  END;
  BEGIN
    INSERT INTO public.inventory_periods(id,company_id,ejercicio,periodo,initial_inventory,final_inventory,poliza_id)
      VALUES('faltante',co,2026,8,100,50,'inexistente');
    RAISE EXCEPTION 'INV-3 Se aceptó una póliza inexistente';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE 'La póliza de costo%' THEN RAISE; END IF;
  END;
  BEGIN
    INSERT INTO public.inventory_periods(id,company_id,ejercicio,periodo,initial_inventory,final_inventory,poliza_id)
      VALUES('otro',co,2026,8,100,50,'pol_qa');
    RAISE EXCEPTION 'INV-3 Se aceptó una póliza de otro periodo';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE 'La póliza de costo%' THEN RAISE; END IF;
  END;
  BEGIN
    INSERT INTO public.inventory_periods(id,company_id,ejercicio,periodo,initial_inventory,final_inventory)
      VALUES(co,co,2026,10,1000,100)
      ON CONFLICT(company_id,ejercicio,periodo) DO UPDATE SET final_inventory=EXCLUDED.final_inventory;
    RAISE EXCEPTION 'Se modificó inventario con póliza';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE 'El inventario%' THEN RAISE; END IF;
  END;
  PERFORM public.delete_poliza_atomic(co,'pol_qa');
  UPDATE public.inventory_periods SET final_inventory=100 WHERE company_id=co AND periodo=10 AND final_inventory=400 AND poliza_id IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'No se pudo revertir el inventario'; END IF;
  PERFORM public.upsert_poliza_atomic(co,
    '{"id":"pol_ret","tipo":"DIARIO","ejercicio":2026,"periodo":7,"fecha":"2026-07-15","concepto":"Baja","origin":"MANUAL"}',
    '[{"account_id":"bank","cargo":4000,"abono":0},{"account_id":"inv","cargo":0,"abono":4000}]');
  UPDATE public.fixed_assets SET fecha_baja='2026-07-15', precio_venta=4000, estatus='BAJA', baja_poliza_id='pol_ret' WHERE id=co;
  BEGIN
    UPDATE public.fixed_assets SET fecha_baja='2026-08-01', precio_venta=7000 WHERE id=co;
    RAISE EXCEPTION 'AF-1 Se modificó la baja contabilizada';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE 'Revierte la póliza de baja%' THEN RAISE; END IF;
  END;
  BEGIN
    DELETE FROM public.fixed_assets WHERE id=co;
    RAISE EXCEPTION 'AF-2 Se eliminó la ficha de una baja contabilizada';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE 'Revierte la póliza de baja%' THEN RAISE; END IF;
  END;
  PERFORM public.delete_poliza_atomic(co,'pol_ret');
  UPDATE public.fixed_assets SET meses_depreciados_previos=6 WHERE id=co AND baja_poliza_id IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'No se pudo revertir la baja'; END IF;
  INSERT INTO public.period_locks(company_id,ejercicio,periodo,is_locked) VALUES(co,2026,5,true);
  BEGIN
    UPDATE public.fixed_assets SET meses_depreciados_previos=0 WHERE id=co;
    RAISE EXCEPTION 'AF-3 Se ignoró el cierre de la adquisición';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE 'El periodo de adquisición%' THEN RAISE; END IF;
  END;
END $$;
ROLLBACK;
