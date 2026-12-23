-- Sólo en el laboratorio desechable del puente después del ensayo HTTP y antes de apagarlo.
-- Ejecutar por socket con psql -X -v ON_ERROR_STOP=1 -U supabase_admin -d postgres.
BEGIN;
DO $check$
BEGIN
  IF current_database()<>'postgres' OR inet_server_addr() IS NOT NULL
    OR current_setting('cron.launch_active_jobs',true) IS DISTINCT FROM 'off'
    OR to_regclass('puente_test.migrations') IS NULL
    OR NOT EXISTS(SELECT FROM public.companies WHERE id='pc_empresa_b' AND rfc='PCO010101AA1')
    OR NOT EXISTS(SELECT FROM auth.users WHERE email='lp-owner@puente.example.test')
    OR EXISTS(SELECT FROM auth.users WHERE email IS NULL OR email NOT LIKE '%@puente.example.test')
    THEN RAISE EXCEPTION 'Se requiere el laboratorio local del puente con identidades ficticias'; END IF;
END $check$;
CREATE EXTENSION IF NOT EXISTS dblink WITH SCHEMA extensions;
SET LOCAL lock_timeout='500ms';
DO $test$
DECLARE
  original public.erp27_bank_evidence;
  same_ack boolean;
  other_currency text;
BEGIN
  SELECT e.* INTO STRICT original FROM public.erp27_bank_evidence e
    JOIN public.lc_links l ON l.company_id=e.company_id AND l.active AND l.source_paused
    JOIN public.companies c ON c.id=e.company_id
    JOIN public.fiscal_firms f ON f.workspace_id=c.organization_id AND f.verification_ref='prueba-local'
    JOIN public.accounts a ON a.id=e.account_id AND a.company_id=c.id
    WHERE a.id='auxQA01' AND a.code='102.4671' AND a.currency='USD'
      AND e.version=1 AND e.payload->>'status'='received' AND e.starts='2027-02-01'
      AND EXISTS(SELECT FROM public.erp27_bank_evidence v WHERE v.company_id=e.company_id
        AND v.statement_id=e.statement_id AND v.version=3 AND v.payload->>'status'='verified');
  other_currency:=CASE original.payload->>'currency' WHEN 'USD' THEN 'MXN' ELSE 'USD' END;
  PERFORM extensions.dblink_connect('acuse',
    'host=/var/run/postgresql dbname=postgres user=supabase_admin options=-cstatement_timeout=5000');
  BEGIN
    PERFORM extensions.dblink_exec('acuse','BEGIN');
    SELECT ok INTO STRICT same_ack FROM extensions.dblink('acuse',format(
      'SELECT public.erp27_receive_bank(l.token_hash,e.payload,true)=e.receipt
         FROM public.erp27_bank_evidence e JOIN public.lc_links l ON l.company_id=e.company_id
         WHERE e.company_id=%L AND e.statement_id=%L AND e.version=1',
      original.company_id,original.statement_id)) AS replay(ok boolean);
    IF same_ack IS NOT TRUE THEN RAISE EXCEPTION 'Cambió el acuse durante la reentrega'; END IF;
    BEGIN
      UPDATE public.accounts SET currency=other_currency WHERE id=original.account_id;
      RAISE EXCEPTION 'La actualización no esperó a la reentrega';
    EXCEPTION WHEN lock_not_available THEN NULL; END;
    PERFORM extensions.dblink_exec('acuse','ROLLBACK');
  EXCEPTION WHEN OTHERS THEN
    PERFORM extensions.dblink_disconnect('acuse');
    RAISE;
  END;
  PERFORM extensions.dblink_disconnect('acuse');
  BEGIN
    UPDATE public.accounts SET currency=other_currency WHERE id=original.account_id;
    RAISE EXCEPTION 'El auxiliar quedó desprotegido después del reintento';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE 'Este auxiliar de LibreCarga debe conservar%' THEN RAISE; END IF; END;
  IF (SELECT public.erp27_receive_bank(token_hash,original.payload,false)
        FROM public.lc_links WHERE company_id=original.company_id) IS DISTINCT FROM original.receipt
    THEN RAISE EXCEPTION 'No se recuperó el acuse después del intento concurrente'; END IF;
END $test$;
ROLLBACK;
