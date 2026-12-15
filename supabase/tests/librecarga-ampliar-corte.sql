BEGIN;
CREATE FUNCTION pg_temp.check_lp(result boolean, why text) RETURNS void
LANGUAGE plpgsql AS $$ BEGIN IF result IS DISTINCT FROM true THEN RAISE EXCEPTION 'Prueba: %',why; END IF; END $$;
DO $suite$
DECLARE owner_id uuid:=gen_random_uuid(); cont_id uuid:=owner_id; org uuid:=gen_random_uuid();
  co text:='history_'||org; h text:=encode(sha256(convert_to(co,'UTF8')),'hex');
  sid uuid:=gen_random_uuid(); code text;
  other_hash text:=repeat('f',64);
BEGIN
  INSERT INTO auth.users(id,email) VALUES(owner_id,owner_id||'@example.test');
  INSERT INTO organizations(id,name,owner_user_id) VALUES(co,'Prueba',owner_id);
  INSERT INTO companies(id,user_id,organization_id,name,rfc,regimen_fiscal,codigo_postal)
    VALUES(co,owner_id,co,'Prueba','XEXX010101003','601','64000');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated','session_id',sid)::text,true);
  PERFORM lc_set_enabled(co,true);
  PERFORM lc_connect(lc_issue_code(co),org,'XEXX010101003','2026-11-01',h);
  PERFORM lc_revoke(co);
  code:=lc_issue_code(co);
  BEGIN
    PERFORM lc_connect(code,org,'XEXX010101003','2026-12-01',other_hash);
    RAISE EXCEPTION 'Se permitió perder meses';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_CUTOFF_MISMATCH' THEN RAISE; END IF;
  END;
  PERFORM lc_connect(code,org,'XEXX010101003','2026-01-01',other_hash);
  PERFORM pg_temp.check_lp(lc_connect(code,org,'XEXX010101003','2026-01-01',other_hash)=co,'Acuse perdido');
  BEGIN
    PERFORM lc_connect(code,org,'XEXX010101003','2025-01-01',other_hash);
    RAISE EXCEPTION 'Se alteró un intento completado';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LC_CUTOFF_MISMATCH' THEN RAISE; END IF;
  END;
  PERFORM pg_temp.check_lp((SELECT count(*)=1 FROM lc_links WHERE org_id=org AND active
     AND company_id=co AND cutoff='2026-01-01' AND token_hash=other_hash),'Misma empresa');
  PERFORM pg_temp.check_lp((SELECT count(*)=2 FROM lc_changes WHERE company_id=co AND status='connected'),'Dos vínculos sin duplicar el acuse');
END $suite$;
ROLLBACK;
