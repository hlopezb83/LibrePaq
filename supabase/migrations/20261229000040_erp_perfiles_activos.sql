-- La identidad de plataforma solo se resuelve después de comprobar el perfil.
-- Conservar la configuración previa para cuentas activas sin copiar identificadores en este archivo.
CREATE OR REPLACE FUNCTION public.is_user_suspended() RETURNS boolean LANGUAGE sql
STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT (SELECT auth.uid()) IS NOT NULL AND NOT EXISTS (
    SELECT FROM public.user_profiles WHERE id=(SELECT auth.uid())::text AND status='ACTIVO'
  )
$$;
DO $$
DECLARE
  fn text := replace(pg_get_functiondef('public.get_platform_role()'::regprocedure),chr(13),'');
BEGIN
  IF md5(fn) NOT IN ('1102b166c78958b2ed95ba9a209bedaf','4eb17dfdc89901dcd01341893371a84f')
     OR cardinality(string_to_array(fn,'SELECT CASE'))<2 THEN
    RAISE EXCEPTION 'Revisar función de identidad de plataforma';
  END IF;
  EXECUTE regexp_replace(fn,'SELECT CASE',
    'SELECT CASE WHEN (SELECT auth.uid()) IS NULL OR public.is_user_suspended() THEN ''NONE''');
END $$;
CREATE POLICY erp_perfil_activo ON public.user_profiles AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (NOT public.is_user_suspended()) WITH CHECK (NOT public.is_user_suspended());
CREATE POLICY erp_avisos_activo ON public.platform_broadcasts AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.is_user_suspended()) WITH CHECK (NOT public.is_user_suspended());
CREATE POLICY erp_padron_activo ON public.sat_efos_69b AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT public.is_user_suspended());
NOTIFY pgrst,'reload schema';
