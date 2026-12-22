-- En el ensayo de actualización exclusivamente. Se inserta antes del cambio de esquema.
BEGIN;
SET LOCAL ROLE postgres;
INSERT INTO auth.users(id,email) VALUES ('81000000-0000-4000-8000-000000000037','prueba37@example.test');
INSERT INTO public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
  VALUES ('qa37','81000000-0000-4000-8000-000000000037','ws_81000000','Ensayo','AAA010101AAA','601','64000');
INSERT INTO public.fiel_credentials(company_id,rfc_titular,nombre_titular,numero_serie,valid_from,valid_to,
  sha1_fingerprint,cer_base64,key_base64,private_key_pem,has_private_key,encryption_version)
  VALUES('qa37','AAA010101AAA','Ejemplo','000','2026-01-01','2026-12-31','qa','qa','qa',
    'ensayo-legado',false,'anterior');

-- MIGRACION_37

DO $test$
BEGIN
  UPDATE public.fiel_credentials SET auto_sync_frequency='WEEKLY',auto_sync_consecutive_errors=0
    WHERE company_id='qa37';
  IF NOT FOUND OR NOT EXISTS (SELECT FROM public.fiel_credentials WHERE company_id='qa37'
      AND private_key_pem='ensayo-legado' AND NOT has_private_key AND encryption_version='anterior') THEN
    RAISE EXCEPTION 'Se modificó una credencial histórica';
  END IF;
  BEGIN
    UPDATE public.fiel_credentials SET cer_base64='otro' WHERE company_id='qa37';
    RAISE EXCEPTION 'Se admitió un cambio parcial en el certificado histórico';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    INSERT INTO public.fiel_credentials SELECT * FROM public.fiel_credentials WHERE company_id='qa37';
    RAISE EXCEPTION 'Se admitió material histórico como alta nueva';
  EXCEPTION WHEN check_violation THEN NULL; END;
  UPDATE public.fiel_credentials SET private_key_pem='ENC:v1:AAAAAAAAAAAAAAAA:AAAA',
    has_private_key=true,encryption_version='aes-256-gcm-v1' WHERE company_id='qa37';
  IF NOT FOUND THEN RAISE EXCEPTION 'No se pudo renovar la credencial'; END IF;
END $test$;
ROLLBACK;
