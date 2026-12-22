-- En USD, comprobar el nominal y el equivalente documentado. Sin recalcular pólizas históricas.
CREATE FUNCTION public.erp27_usd_amount(in_fx numeric,out_fx numeric,rate numeric,in_mxn numeric,out_mxn numeric)
RETURNS numeric LANGUAGE sql IMMUTABLE SET search_path='' AS $fn$
 SELECT CASE WHEN rate>0 AND rate<'Infinity'::numeric AND coalesce(in_fx,0)>=0 AND coalesce(out_fx,0)>=0
    AND (coalesce(in_fx,0)>0)<>(coalesce(out_fx,0)>0)
    AND (in_mxn>0)<>(out_mxn>0) AND least(in_mxn,out_mxn)=0
    AND round((coalesce(in_fx,0)-coalesce(out_fx,0))*rate,2)=in_mxn-out_mxn
   THEN coalesce(in_fx,0)-coalesce(out_fx,0) END
$fn$;
REVOKE ALL ON FUNCTION public.erp27_usd_amount(numeric,numeric,numeric,numeric,numeric) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.erp27_candidates(c text,a text,y int,p int)
RETURNS TABLE(line_id text,movement_id text,bank_date date,book_date date,amount numeric,
 currency text,bank_ref text,book_ref text,bank_label text,book_label text,token text,exact boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $fn$
WITH bank AS (
 SELECT b.id,b.fecha::date AS dt,b.abono_banco-b.cargo_banco amt,b.referencia ref,b.descripcion label,
 b.xmin::text v,upper(trim(coalesce(b.referencia,''))) k,ac.currency cur
 FROM public.bank_statement_lines b JOIN public.accounts ac ON ac.company_id=c AND ac.id=a
 WHERE b.company_id=c AND b.account_id=a AND b.ejercicio=y AND b.periodo=p AND b.matched_movement_id IS NULL
 AND NOT EXISTS(SELECT FROM public.bank_statement_matches t WHERE t.company_id=c AND t.bank_line_id=b.id)
 AND NOT public.is_period_locked(c,y,p) AND NOT public.is_period_locked(c,y,13)
), book AS (
 SELECT m.id,j.fecha::date AS dt,m.referencia ref,m.concepto label,m.xmin::text||'/'||j.xmin::text v,
 upper(trim(coalesce(m.referencia,''))) k,
 CASE WHEN ac.currency='MXN' THEN m.cargo-m.abono
 WHEN m.tipo_cambio>0 AND (ac.currency<>'USD'
   OR public.erp27_usd_amount(m.cargo_me,m.abono_me,m.tipo_cambio,m.cargo,m.abono) IS NOT NULL)
 THEN coalesce(m.cargo_me,0)-coalesce(m.abono_me,0) END amt
 FROM public.poliza_movements m JOIN public.polizas j ON j.id=m.poliza_id
 JOIN public.accounts ac ON ac.id=m.account_id AND ac.company_id=j.company_id
 WHERE j.company_id=c AND m.account_id=a AND j.review_status='APROBADA'
 AND j.fecha::date BETWEEN make_date(y,p,1)-3 AND (make_date(y,p,1)+interval '1 month')::date+2
 AND NOT public.is_period_locked(c,j.ejercicio,j.periodo) AND NOT public.is_period_locked(c,j.ejercicio,13)
 AND NOT EXISTS(SELECT FROM public.bank_statement_lines bx WHERE bx.company_id=c AND bx.matched_movement_id=m.id)
 AND NOT EXISTS(SELECT FROM public.bank_statement_matches t WHERE t.company_id=c AND t.movement_id=m.id)
), possible AS (
 SELECT b.id bid,m.id mid,b.dt bd,m.dt md,b.amt,b.cur,b.ref br,m.ref mr,b.label bl,m.label ml,
 b.v||'/'||m.v||'/'||b.cur fingerprint,b.k<>'' AND b.k=m.k AND b.dt=m.dt strong
 FROM bank b JOIN book m ON b.amt=m.amt AND b.amt<>0 AND abs(b.dt-m.dt)<=3
)
SELECT bid,mid,bd,md,amt,cur,br,mr,bl,ml,fingerprint,strong
 AND count(*) FILTER(WHERE strong) OVER(PARTITION BY bid)=1
 AND count(*) FILTER(WHERE strong) OVER(PARTITION BY mid)=1
FROM possible ORDER BY bd,bid,md,mid
$fn$;
REVOKE ALL ON FUNCTION public.erp27_candidates(text,text,int,int) FROM PUBLIC,anon,authenticated,service_role;

-- Los accesos previos de conciliación también pasan por este control al reclamar una línea.
CREATE FUNCTION public.erp27_usd_match() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE
  account text; movement text; nominal numeric; bank numeric; grouped boolean:=TG_TABLE_NAME='bank_statement_matches';
BEGIN
  IF NOT EXISTS(SELECT FROM public.erp27_pilot WHERE company_id=NEW.company_id) THEN RETURN NEW; END IF;
  IF grouped THEN
    movement:=NEW.movement_id;
    SELECT b.account_id,b.abono_banco-b.cargo_banco INTO account,bank FROM public.bank_statement_lines b
      WHERE b.id=NEW.bank_line_id AND b.company_id=NEW.company_id;
  ELSE
    movement:=NEW.matched_movement_id;
    account:=NEW.account_id;
    bank:=NEW.abono_banco-NEW.cargo_banco;
  END IF;
  IF movement IS NULL OR NOT EXISTS(SELECT FROM public.accounts a
    WHERE a.id=account AND a.company_id=NEW.company_id AND a.currency='USD') THEN RETURN NEW; END IF;
  SELECT public.erp27_usd_amount(m.cargo_me,m.abono_me,m.tipo_cambio,m.cargo,m.abono)
    INTO nominal FROM public.poliza_movements m JOIN public.polizas j ON j.id=m.poliza_id
    WHERE m.id=movement AND m.account_id=account AND j.company_id=NEW.company_id AND j.review_status='APROBADA'
    FOR SHARE OF j,m;
  IF nominal IS NULL OR sign(nominal) IS DISTINCT FROM sign(bank)
    OR (NOT grouped AND nominal<>bank) THEN
    RAISE EXCEPTION 'Comprueba la póliza aprobada, el importe nominal en USD y el tipo de cambio documentado.';
  END IF;
  IF grouped THEN
    IF NEW.matched_amount<0 OR NEW.matched_amount>abs(bank) THEN
      RAISE EXCEPTION 'El cruce agrupado debe conservar el importe nominal del estado en USD.';
    END IF;
  END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.erp27_usd_match() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER erp27_usd_match BEFORE INSERT OR UPDATE OF matched_movement_id ON public.bank_statement_lines
 FOR EACH ROW WHEN (NEW.matched_movement_id IS NOT NULL) EXECUTE FUNCTION public.erp27_usd_match();
CREATE TRIGGER erp27_usd_group BEFORE INSERT OR UPDATE OF movement_id,bank_line_id,matched_amount ON public.bank_statement_matches
 FOR EACH ROW EXECUTE FUNCTION public.erp27_usd_match();
NOTIFY pgrst,'reload schema';
