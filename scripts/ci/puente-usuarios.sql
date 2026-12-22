-- Sólo en el laboratorio cruzado. Los usuarios de la prueba de integración
-- ya completaron la bienvenida y omitieron el teléfono. No dar consentimiento.
DO $test$
DECLARE
  actors text[]:=ARRAY['lp-owner@puente.example.test','lp-owner-b@puente.example.test',
    'lp-contador@puente.example.test','lp-independiente@puente.example.test'];
BEGIN
  IF current_database()<>'postgres' OR inet_server_addr() IS NOT NULL
    OR to_regclass('puente_test.migrations') IS NULL
    OR NOT EXISTS (SELECT FROM public.companies WHERE id='pc_empresa_b' AND rfc='PCO010101AA1')
    OR (SELECT count(*) FROM auth.users WHERE email=ANY(actors))<>4
    OR EXISTS(SELECT FROM auth.users WHERE email IS NULL OR email NOT LIKE '%@puente.example.test') THEN
    RAISE EXCEPTION 'Se requieren las empresas y los usuarios ficticios del puente';
  END IF;
  UPDATE public.user_profiles p SET whatsapp_prompt_dismissed_at=now()
    FROM auth.users u WHERE p.id=u.id::text AND p.email=u.email AND u.email=ANY(actors)
      AND p.whatsapp_prompt_dismissed_at IS NULL;
  IF EXISTS(SELECT FROM auth.users u LEFT JOIN public.user_profiles p ON p.id=u.id::text
      WHERE u.email=ANY(actors) AND p.whatsapp_prompt_dismissed_at IS NULL) THEN
    RAISE EXCEPTION 'Falta un perfil de la prueba de navegador';
  END IF;
END $test$;
