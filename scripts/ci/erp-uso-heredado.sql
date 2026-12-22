-- Informe opcional de solo lectura para PostgreSQL con pg_stat_statements en extensions.
-- Solo contadores del proyecto. No exportar consultas, parámetros, JWT o filas de clientes.
-- Una ejecución no identifica la aplicación que la originó ni el resultado de negocio.
WITH targets(name,control) AS (VALUES
  ('accept_organization_invitation',false),('close_year_poliza_atomic',false),
  ('import_sat_69b_batch',false),('is_org_member',false),('role_rank',false),
  ('update_poliza_atomic',false),('upsert_demo_fiel_credentials',false),
  ('user_can_write_company',false),('user_has_company_access',false),
  ('upsert_poliza_atomic',true),('admin_delete_workspace_data',true)
), activity AS MATERIALIZED (
  SELECT lower(replace(s.query,'"','')) AS q,s.calls
  FROM extensions.pg_stat_statements s
  WHERE s.dbid=(SELECT oid FROM pg_database WHERE datname=current_database())
    AND s.toplevel AND s.query NOT ILIKE '%pg_stat_statements%'
    AND s.query NOT ILIKE '%pg_get_functiondef%' AND s.query NOT ILIKE '%pg_proc%'
    AND s.query NOT ILIKE '%pg_depend%'
), usage AS (
  SELECT name,control,q,calls,q LIKE '%pgrst%' AS api,
    q ~ '^\s*(with|select|call|execute|prepare|explain)\M' AS direct
  FROM targets LEFT JOIN activity ON q ~ ('\m'||name||'\s*\(')
), dependencies AS (
  SELECT p.proname,count(DISTINCT d.objid) AS policies
  FROM pg_proc p JOIN pg_depend d ON d.refclassid='pg_proc'::regclass AND d.refobjid=p.oid
  WHERE p.pronamespace='public'::regnamespace AND d.classid='pg_policy'::regclass
  GROUP BY p.proname
)
SELECT u.name,u.control,coalesce(sum(calls) FILTER (WHERE api),0) AS postgrest,
  coalesce(sum(calls) FILTER (WHERE direct AND NOT api),0) AS sql_candidate,
  coalesce(sum(calls) FILTER (WHERE NOT direct AND NOT api),0) AS other_mentions,
  CASE WHEN u.name='close_year_poliza_atomic' THEN coalesce(sum(calls) FILTER (
    WHERE (api OR direct) AND q ~ '\mp_usd_(movements|poliza)\M'),0) END AS usd_named,
  coalesce(d.policies,0) AS policies,
  (SELECT stats_reset FROM extensions.pg_stat_statements_info) AS since,
  (SELECT dealloc FROM extensions.pg_stat_statements_info) AS evictions,
  (SELECT count(*) FROM activity WHERE q LIKE '%insufficient privilege%') AS hidden
FROM usage u LEFT JOIN dependencies d ON d.proname=u.name
GROUP BY u.name,u.control,d.policies ORDER BY u.control,u.name;
