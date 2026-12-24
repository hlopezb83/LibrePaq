-- La sincronización de varios bancos coincide con las consultas del diario.
-- Esperar un lapso breve por las mismas llaves transaccionales del cierre.
-- Mantener el intento no bloqueante evita formar un ciclo de espera con
-- los bloqueos del vínculo. El plazo es compartido por ambos ejercicios.
CREATE OR REPLACE FUNCTION public.rebuild_next_document_only(co text,from_day date,to_day date,sid uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
DECLARE
 yr int:=extract(year FROM from_day); last_yr int:=extract(year FROM to_day); source_run uuid;
 until_at timestamptz:=statement_timestamp()+interval '2200 milliseconds';
 remaining numeric;
 can_refresh boolean:=current_setting('transaction_isolation') IN ('read committed','read uncommitted');
BEGIN
 IF NOT EXISTS(SELECT FROM public.rebuild_runs WHERE company_id=co) THEN RETURN false; END IF;
 -- erp27_receive_bank limita cada intervalo a 93 días y valida el orden.
 -- El presupuesto incluye el tiempo que tardó la misma llamada en tomar
 -- el vínculo de entrega. Evita acumular plazos por cada recepción en cola.
 FOR lock_year IN yr..last_yr LOOP
   LOOP
     -- En niveles de aislamiento con instantánea fija no podemos certificar
     -- que la lectura posterior al bloqueo refleje un cierre recién confirmado.
     EXIT WHEN can_refresh AND pg_try_advisory_xact_lock(hashtextextended('rebuild:'||co||':'||lock_year,0));
     remaining:=extract(epoch FROM until_at-clock_timestamp());
     IF remaining<=0 OR NOT can_refresh THEN
       -- Sólo PostgREST. La Edge devuelve LC_UNAVAILABLE sin confundir
       -- indisponibilidad temporal con un bloqueo contable LC_BANK_LOCKED.
       IF current_setting('request.method',true)='POST'
          AND current_setting('request.path',true)='/rpc/erp27_receive_bank'
          AND auth.role()='service_role' THEN
         RAISE SQLSTATE 'PGRST' USING
           MESSAGE='{"code":"40001","message":"Recepción bancaria ocupada. Reintenta la misma versión.","details":null,"hint":null}',
           DETAIL='{"status":503,"headers":{"Retry-After":"1"}}';
       END IF;
       RAISE serialization_failure;
     END IF;
     PERFORM pg_sleep(least(remaining,0.025)::double precision);
   END LOOP;
 END LOOP;
 -- Estas consultas VOLATILE se ejecutan después de tomar ambas llaves.
 -- No reutilizar ni una instantánea anterior ni el estado previo a la espera.
 IF EXISTS(SELECT FROM public.rebuild_next_openings WHERE company_id=co AND previous_year BETWEEN yr AND last_yr)
   OR EXISTS(SELECT FROM public.rebuild_carry WHERE company_id=co AND fiscal_year BETWEEN yr+1 AND last_yr+1)
   THEN RAISE EXCEPTION 'LC_BANK_LOCKED'; END IF;
 SELECT o.batch INTO source_run FROM public.rebuild_next_origin(co,yr) o;
 IF NOT FOUND THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT FROM public.rebuild_years y JOIN public.rebuild_runs r ON r.id=y.run_id
     WHERE y.run_id=source_run AND r.company_id=co AND y.enabled AND y.generation>0)
   THEN RAISE EXCEPTION 'LC_SUSPENDED'; END IF;
 IF last_yr<>yr OR public.rebuild_next_accounts(co,yr)='[]'
   OR EXISTS(SELECT FROM public.erp27_bank_origin WHERE company_id=co AND statement_id=sid)
   OR EXISTS(SELECT FROM public.bank_statement_lines b WHERE b.company_id=co AND
       (b.ejercicio=yr OR extract(year FROM b.fecha AT TIME ZONE 'UTC')=yr))
   THEN RAISE EXCEPTION 'LC_BANK_HISTORY'; END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.rebuild_next_document_only(text,date,date,uuid) FROM PUBLIC,anon,authenticated,service_role,authenticator;
NOTIFY pgrst,'reload schema';
