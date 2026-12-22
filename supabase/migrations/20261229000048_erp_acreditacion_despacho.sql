-- Un responsable independiente verifica al personal. Sin altas implícitas, acceso
-- desde la API o cuentas precargadas. La baja es efectiva en la siguiente operación.
CREATE TABLE public.fiscal_staff_accreditations (
  workspace_id text NOT NULL CHECK (btrim(workspace_id)<>''),
  user_id text NOT NULL CHECK (btrim(user_id)<>''),
  approved_by text NOT NULL CHECK (approved_by ~ '^[^[:space:]](.*[^[:space:]])?$'
    AND lower(approved_by)<>lower(user_id)),
  approved_at timestamptz NOT NULL CHECK (isfinite(approved_at)),
  revoked_at timestamptz,
  reason text NOT NULL CHECK (reason ~ '[^[:space:]]'),
  PRIMARY KEY (workspace_id,user_id)
);
ALTER TABLE public.fiscal_staff_accreditations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.fiscal_staff_accreditations
  FROM PUBLIC,anon,authenticated,authenticator,service_role;

-- La acreditación no suple la membresía, el ámbito ni el rol efectivo.
CREATE OR REPLACE FUNCTION public.fiscal_dossier_staff(p_company text, p_permission text)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $staff$
  WITH assigned AS (
    SELECT m.role, coalesce(a.role_override,m.role) AS effective_role,
      EXISTS (
        SELECT FROM public.fiscal_staff_accreditations f
        WHERE f.workspace_id=m.workspace_id AND f.user_id=m.user_id
          AND f.revoked_at IS NULL AND f.approved_at<=statement_timestamp()
          AND lower(f.approved_by) NOT IN (lower(m.user_id),lower(c.user_id))
      ) AS accredited,
      CASE WHEN a.member_id IS NOT NULL THEN a.user_id IS NULL OR a.user_id=m.user_id
        ELSE m.access_scope='ALL_COMPANIES' AND NOT EXISTS (
          SELECT FROM public.company_member_access x WHERE x.member_id=m.id
        ) END AS in_scope
    FROM public.companies c
    JOIN public.workspace_members m ON m.workspace_id=c.organization_id
    LEFT JOIN public.company_member_access a ON a.member_id=m.id AND a.company_id=c.id
    WHERE c.id=p_company AND m.status='ACTIVO' AND m.user_id=auth.uid()::text
  )
  SELECT public.lc_customer_actor() IS TRUE
    AND EXISTS (SELECT FROM public.user_profiles WHERE id=auth.uid()::text AND status='ACTIVO')
    AND public.has_company_role(p_company,p_permission) IS TRUE
    AND count(*)=1 AND bool_and(accredited AND in_scope IS TRUE AND role IN ('SOCIO','CONTADOR','AUXILIAR')
      AND CASE p_permission
        WHEN 'AUXILIAR' THEN effective_role IN ('SOCIO','CONTADOR','AUXILIAR')
        WHEN 'CONTADOR' THEN effective_role IN ('SOCIO','CONTADOR')
        ELSE false END) IS TRUE
  FROM assigned
$staff$;
REVOKE ALL ON FUNCTION public.fiscal_dossier_staff(text,text)
  FROM PUBLIC,anon,authenticated,authenticator,service_role;

NOTIFY pgrst,'reload schema';
