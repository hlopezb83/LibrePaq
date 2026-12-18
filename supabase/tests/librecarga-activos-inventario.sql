BEGIN;
DO $$
DECLARE
  owner_id uuid := gen_random_uuid();
  ws text := 'ws_' || left(owner_id::text, 8);
  co text := 'inventory_' || ws;
BEGIN
  PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
  INSERT INTO auth.users(id,email) VALUES(owner_id,owner_id||'@example.test');
  INSERT INTO public.organizations(id,name,owner_user_id) VALUES(ws,'Prueba inventario',owner_id);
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
  INSERT INTO public.inventory_periods(id,company_id,ejercicio,periodo,initial_inventory,final_inventory,poliza_id)
    VALUES(co,co,2026,10,1000,400,'pol_qa');
  BEGIN
    INSERT INTO public.inventory_periods(id,company_id,ejercicio,periodo,initial_inventory,final_inventory)
      VALUES(co,co,2026,10,1000,100)
      ON CONFLICT(company_id,ejercicio,periodo) DO UPDATE SET final_inventory=EXCLUDED.final_inventory;
    RAISE EXCEPTION 'Se modificó inventario con póliza';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE 'El inventario%' THEN RAISE; END IF;
  END;
  UPDATE public.inventory_periods SET poliza_id=NULL WHERE id=co AND final_inventory=400;
  IF NOT FOUND THEN RAISE EXCEPTION 'Saldo alterado'; END IF;
  UPDATE public.inventory_periods SET final_inventory=100 WHERE id=co;
END $$;
ROLLBACK;
