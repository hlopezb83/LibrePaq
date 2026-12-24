-- Guardas del mayor y del estado. Se aplican también a las rutas heredadas y RPC de servicio.
CREATE FUNCTION public.bank_registry_require(p_company text,p_account text,p_start date,p_end date)
RETURNS public.bank_registry_entries LANGUAGE plpgsql SET search_path='' AS $$
DECLARE entry public.bank_registry_entries;
BEGIN
  SELECT e.* INTO entry FROM public.bank_registry_entries e
    JOIN public.accounts a ON a.company_id=e.company_id AND a.id=e.account_id AND a.currency=e.currency
    WHERE e.company_id=p_company AND e.account_id=p_account AND NOT e.suspended
      AND a.is_affectable AND a.type='ACTIVO' AND a.nature='DEUDORA'
      AND public.bank_registry_is_bank(a) AND NOT public.bank_registry_generic(a.code)
      AND p_start<=p_end AND isfinite(p_start) AND isfinite(p_end)
      AND e.valid_from<=p_start AND (e.valid_to IS NULL OR e.valid_to>=p_end)
    FOR SHARE OF a,e;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Selecciona un banco acreditado en esta empresa y vigente durante todo el periodo de la operación.';
  END IF;
  RETURN entry;
END $$;

CREATE FUNCTION public.bank_registry_check_line(j public.polizas,m public.poliza_movements)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE a public.accounts; d date:=public.lc_posting_day(j.fecha,j.ejercicio,j.periodo);
BEGIN
  SELECT * INTO a FROM public.accounts WHERE company_id=j.company_id AND id=m.account_id FOR SHARE;
  IF NOT FOUND OR (a.code IS DISTINCT FROM m.account_code AND
      (public.bank_registry_is_bank(a) OR btrim(m.account_code) ~ '^102([.-]|$)' OR EXISTS(
        SELECT FROM public.accounts b WHERE b.company_id=j.company_id AND b.code=m.account_code
          AND public.bank_registry_is_bank(b))))
    THEN RAISE EXCEPTION 'Comprueba la empresa, el código y el auxiliar de la partida.'; END IF;
  IF NOT public.bank_registry_is_bank(a) THEN RETURN; END IF;
  IF extract(year FROM d)<>j.ejercicio OR (j.periodo<>13 AND extract(month FROM d)<>j.periodo)
    THEN RAISE EXCEPTION 'La fecha bancaria no corresponde al periodo de la póliza.'; END IF;
  PERFORM public.bank_registry_require(j.company_id,a.id,d,d);
  IF a.currency='USD' AND (coalesce(m.tipo_cambio,0)<=1
      OR public.erp27_usd_amount(m.cargo_me,m.abono_me,m.tipo_cambio,m.cargo,m.abono) IS NULL)
    THEN RAISE EXCEPTION 'Verifica el nominal en USD, la paridad mayor a uno y su equivalente en MXN.'; END IF;
END $$;

CREATE FUNCTION public.bank_registry_journal_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j public.polizas; m public.poliza_movements;
BEGIN
  IF TG_TABLE_NAME='polizas' THEN
    IF OLD.company_id<>NEW.company_id AND
      (public.bank_registry_guard_active(OLD.company_id) OR public.bank_registry_guard_active(NEW.company_id))
      THEN RAISE EXCEPTION 'No se puede transferir una póliza a otra empresa.'; END IF;
    IF ((OLD.fecha,OLD.ejercicio,OLD.periodo) IS DISTINCT FROM (NEW.fecha,NEW.ejercicio,NEW.periodo)
          OR (OLD.review_status IS DISTINCT FROM NEW.review_status AND NEW.review_status='APROBADA'))
        AND public.bank_registry_guard_active(NEW.company_id) THEN
      FOR m IN SELECT * FROM public.poliza_movements WHERE poliza_id=OLD.id LOOP
        PERFORM public.bank_registry_check_line(NEW,m);
      END LOOP;
    END IF;
  ELSE
    SELECT * INTO j FROM public.polizas WHERE id=NEW.poliza_id;
    IF TG_OP='UPDATE' AND (OLD.poliza_id,OLD.account_id) IS DISTINCT FROM (NEW.poliza_id,NEW.account_id)
      AND EXISTS(SELECT FROM public.polizas h JOIN public.accounts a ON a.company_id=h.company_id
        WHERE h.id=OLD.poliza_id AND a.id=OLD.account_id AND public.bank_registry_guard_active(h.company_id)
          AND public.bank_registry_is_bank(a))
      THEN RAISE EXCEPTION 'Conserva el historial del banco y revisa cada partida antes de reclasificar.'; END IF;
    IF public.bank_registry_guard_active(j.company_id) THEN
      SELECT * INTO j FROM public.polizas WHERE id=NEW.poliza_id FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'No se encontró la póliza de la partida.'; END IF;
      PERFORM public.bank_registry_check_line(j,NEW);
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER bank_registry_line BEFORE INSERT OR UPDATE ON public.poliza_movements
  FOR EACH ROW EXECUTE FUNCTION public.bank_registry_journal_guard();
CREATE TRIGGER bank_registry_journal BEFORE UPDATE OF company_id,fecha,ejercicio,periodo,review_status ON public.polizas
  FOR EACH ROW EXECUTE FUNCTION public.bank_registry_journal_guard();

CREATE FUNCTION public.bank_registry_statement_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d date; b public.bank_statement_lines; j public.polizas; m public.poliza_movements;
BEGIN
  IF TG_OP='UPDATE' AND OLD.company_id<>NEW.company_id AND
    (public.bank_registry_guard_active(OLD.company_id) OR public.bank_registry_guard_active(NEW.company_id))
    THEN RAISE EXCEPTION 'No se puede transferir un movimiento bancario a otra empresa.'; END IF;
  IF NOT public.bank_registry_guard_active(NEW.company_id) THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME='bank_statement_matches' THEN
    SELECT * INTO b FROM public.bank_statement_lines WHERE company_id=NEW.company_id AND id=NEW.bank_line_id;
    b.matched_movement_id:=NEW.movement_id;
  ELSE
    b:=NEW;
  END IF;
  d:=(b.fecha AT TIME ZONE 'UTC')::date;
  IF extract(year FROM d)<>b.ejercicio OR extract(month FROM d)<>b.periodo
    THEN RAISE EXCEPTION 'Comprueba la fecha y el periodo del estado de cuenta.'; END IF;
  PERFORM public.bank_registry_require(b.company_id,b.account_id,d,d);
  IF b.matched_movement_id IS NOT NULL THEN
    SELECT * INTO m FROM public.poliza_movements WHERE id=b.matched_movement_id AND account_id=b.account_id FOR SHARE;
    SELECT * INTO j FROM public.polizas WHERE company_id=b.company_id AND id=m.poliza_id AND review_status='APROBADA' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Confirma el cruce con una póliza aprobada del mismo banco y empresa.'; END IF;
    PERFORM public.bank_registry_check_line(j,m);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER bank_registry_statement BEFORE INSERT OR UPDATE OF company_id,account_id,fecha,ejercicio,periodo,
  cargo_banco,abono_banco,matched_movement_id ON public.bank_statement_lines
  FOR EACH ROW EXECUTE FUNCTION public.bank_registry_statement_guard();
CREATE TRIGGER bank_registry_group BEFORE INSERT OR UPDATE ON public.bank_statement_matches
  FOR EACH ROW EXECUTE FUNCTION public.bank_registry_statement_guard();

-- La ficha del auxiliar no es una puerta alternativa para cambiar identidad ni cargar saldos.
CREATE FUNCTION public.bank_registry_account_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE protected boolean; active boolean;
BEGIN
  IF TG_OP='UPDATE' THEN
    IF (OLD.company_id,OLD.id,OLD.code,OLD.type,OLD.nature,OLD.parent_code,OLD.sat_group_code,
        OLD.currency,OLD.is_affectable,OLD.initial_balance) IS NOT DISTINCT FROM
       (NEW.company_id,NEW.id,NEW.code,NEW.type,NEW.nature,NEW.parent_code,NEW.sat_group_code,
        NEW.currency,NEW.is_affectable,NEW.initial_balance) THEN RETURN NEW; END IF;
    active:=public.bank_registry_guard_active(OLD.company_id);
    protected:=EXISTS(SELECT FROM public.bank_registry_entries
      WHERE company_id=OLD.company_id AND account_id=OLD.id);
    IF protected OR (active AND public.bank_registry_is_bank(OLD)
       AND (public.bank_registry_generic(OLD.code) OR NOT OLD.is_affectable
        OR EXISTS(SELECT FROM public.poliza_movements WHERE account_id=OLD.id)
        OR EXISTS(SELECT FROM public.bank_statement_lines WHERE company_id=OLD.company_id AND account_id=OLD.id)
        OR EXISTS(SELECT FROM public.accounts WHERE company_id=OLD.company_id AND parent_code=OLD.code)))
      THEN RAISE EXCEPTION 'Conserva la identidad, moneda y saldo inicial del auxiliar bancario. Revisa su padrón e historial.'; END IF;
  END IF;
  IF public.bank_registry_guard_active(NEW.company_id) AND public.bank_registry_is_bank(NEW) THEN
    IF NEW.initial_balance<>0 THEN
      RAISE EXCEPTION 'Revisa la apertura bancaria antes de registrar un saldo inicial.'; END IF;
    IF TG_OP='UPDATE' AND NOT public.bank_registry_is_bank(OLD)
       AND (EXISTS(SELECT FROM public.poliza_movements WHERE account_id=OLD.id)
         OR EXISTS(SELECT FROM public.accounts WHERE company_id=OLD.company_id AND parent_code=OLD.code))
      THEN RAISE EXCEPTION 'No conviertas partidas existentes en bancarias editando el catálogo.'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER bank_registry_account BEFORE INSERT OR UPDATE ON public.accounts
  FOR EACH ROW EXECUTE FUNCTION public.bank_registry_account_guard();
REVOKE ALL ON FUNCTION public.bank_registry_require(text,text,date,date),
  public.bank_registry_check_line(public.polizas,public.poliza_movements),
  public.bank_registry_journal_guard(),public.bank_registry_statement_guard(),public.bank_registry_account_guard()
  FROM PUBLIC,anon,authenticated,service_role,authenticator;
