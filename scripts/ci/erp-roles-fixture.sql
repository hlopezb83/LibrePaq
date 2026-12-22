-- Exclusivo del contenedor aislado con usuarios ficticios iniciados por GoTrue.
-- ROLLBACK al fallar cualquier precondición. Crear de nuevo el contenedor para repetir.
BEGIN;
DO $$
BEGIN
  IF current_database()<>'postgres' OR inet_server_addr() IS NOT NULL
    OR current_setting('erp.fixture',true) IS DISTINCT FROM 'isolated-26'
    OR current_setting('cron.launch_active_jobs',true) IS DISTINCT FROM 'off'
    OR EXISTS (SELECT FROM auth.users WHERE email IS NULL OR email NOT LIKE '%@example.test')
    OR (SELECT count(*) FROM auth.users)<>17
    OR EXISTS (SELECT FROM public.companies WHERE id IN ('demo-26','other-26')) THEN
    RAISE EXCEPTION 'Se requiere el laboratorio vacío con 17 identidades de prueba';
  END IF;
END $$;

set local request.jwt.claims='{"role":"service_role"}';
create temp table members26 as select id::text uid,email,split_part(lower(email),'@',1) actor from auth.users;
insert into public.companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
select c,uid,'ws_'||left(uid,8),'Ensayo',rfc,'601','64000' from members26 cross join(values ('demo-26','AAA010101AAA'),('other-26','BBB010101BBB')) t(c,rfc) where actor='owner';
insert into public.workspace_members(id, workspace_id,user_id,email,role,status,invited_by,access_scope)
select a.actor,'ws_'||left(b.uid,8),a.uid,a.email,
case when a.actor like 'client%' then 'CLIENTE_LECTURA' when a.actor in ('socio','readonly') then 'SOCIO' when a.actor='auxiliar' then 'AUXILIAR' else 'CONTADOR' end,
case a.actor when 'revoked' then 'REVOCADO' when 'invite' then 'INVITADO' else 'ACTIVO' end,b.uid,case when a.actor in ('socio','contador','auxiliar') then 'ALL_COMPANIES' else 'RESTRICTED' end
from members26 a, members26 b where b.actor='owner' and a.actor not in ('owner','other');
insert into public.company_member_access(id,company_id,member_id,user_id,role_override)
select 'access_'||actor,case when actor='restricted' then 'other-26' else 'demo-26' end,actor,uid,
case actor when 'clientoverride' then 'CONTADOR' when 'limited' then 'AUXILIAR' when 'readonly' then 'CLIENTE_LECTURA' end
from members26 where actor not in ('owner','socio','contador','auxiliar','other');
update public.user_profiles set platform_role=case split_part(email,'@',1) when 'support' then 'SUPPORT_READONLY' when 'admin' then 'SUPERADMIN' when 'billing' then 'BILLING_OPS' else 'NONE' end,status=case when email like 'suspended@%' then 'SUSPENDIDO' else 'ACTIVO' end where id in (select uid from members26);
insert into public.lc_support_sessions(actor,auth_session,company_id) select u.id,s.id,'demo-26' from auth.users u join auth.sessions s on u.id=s.user_id where u.email like 'impersonated@%';
INSERT INTO public.accounts(id,company_id,code,name,type,nature,level,sat_group_code,initial_balance)
 VALUES ('account-a','demo-26','401-01-001','Ingreso','INGRESOS','ACREEDORA',3,'401.01',20.00),
        ('account-b','demo-26','305-01-001','Resultado','CAPITAL','ACREEDORA',3,'305.01',0);

SET LOCAL ROLE postgres;SET LOCAL request.jwt.claims='{"role":"service_role"}';
INSERT INTO public.fiscal_staff_accreditations(workspace_id,user_id,approved_by,approved_at,reason)
 SELECT 'ws_'||left(b.uid,8),a.uid,'revisor-externo',now(),'Ensayo'
 FROM members26 a,members26 b WHERE b.actor='owner' AND a.actor NOT IN ('owner','other');
INSERT INTO public.fiel_credentials(company_id,rfc_titular,nombre_titular,numero_serie,valid_from,valid_to,sha1_fingerprint,cer_base64,key_base64,private_key_pem,has_private_key,encryption_version)
 SELECT id,rfc,'Ejemplo','QA','2026-01-01','2026-12-31','qa','qa','qa','ENC:v1:AAAAAAAAAAAAAAAA:AAAA',true,'aes-256-gcm-v1'
 FROM public.companies WHERE id IN ('demo-26','other-26');
INSERT INTO public.platform_broadcasts(id,title,message,type,starts_at,expires_at) VALUES
('qa37-today','Activo','Prueba','info',now()-interval '1 minute',NULL),
('qa37-expired','Anterior','Prueba','info',now()-interval '2 hours',now()-interval '1 hour'),
('qa37-future','Después','Prueba','info',now()+interval '1 day',NULL);
INSERT INTO public.sat_efos_69b(rfc,nombre,situacion) VALUES('ZZL010101AAA','Prueba','PRESUNTO');
commit;NOTIFY pgrst,'reload schema';
