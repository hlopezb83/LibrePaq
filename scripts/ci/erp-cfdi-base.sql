-- Dentro de una transacción de prueba que siempre se revierte.
INSERT INTO auth.users(id,email) VALUES ('81000000-0000-4000-8000-000000000031','qa31@example.test');
INSERT INTO public.organizations(id,name,owner_user_id)
  VALUES ('qa-org','Prueba','81000000-0000-4000-8000-000000000031');
INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
  VALUES ('qa31','81000000-0000-4000-8000-000000000031','qa-org','Ensayo','AAA010101AAA','601','64000');
INSERT INTO public.cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,
  emisor_rfc,emisor_nombre,receptor_rfc,receptor_nombre,concepto_principal,subtotal,iva_trasladado,total,xml_raw,
  base_iva_16,iva_16)
  VALUES ('qa-base','qa31','93000000-0000-4000-8000-000000000031','2026-11-04','I','RECIBIDO',
    'SYN010101AA1','Ejemplo','AAA010101AAA','Ensayo','Prueba',100,16,116,'<fixture/>',100,16);
