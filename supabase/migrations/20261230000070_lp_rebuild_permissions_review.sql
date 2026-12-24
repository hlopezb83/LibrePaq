-- Firma válida al decidir y sin interrupción desde que se presentó.
-- La recuperación de un permiso autoriza trabajo nuevo, no rescata una
-- propuesta pendiente de la acreditación anterior.
CREATE FUNCTION public.rebuild_signature_current(co text,yr int,who uuid,mode text,signed_at timestamptz)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT signed_at IS NOT NULL AND public.rebuild_valid_actor(co,yr,who,mode)
    AND EXISTS(SELECT FROM public.fiscal_firm_team(co) t
        JOIN public.companies c ON c.id=co
        JOIN public.fiscal_company_grants g ON g.workspace_id=c.organization_id AND g.company_id=co
          AND g.member_id=t.member_id AND g.user_id=t.user_id AND g.granted_by=c.user_id
          AND g.granted_at<=signed_at AND g.revoked_at IS NULL
        WHERE t.user_id=who::text AND t.authorized AND (mode='prepare' OR t.can_approve))
    AND NOT EXISTS(SELECT FROM public.rebuild_next_access_events e
       WHERE e.company_id=co AND e.fiscal_year=yr AND e.actor=who AND e.recorded>signed_at)
$$;
REVOKE ALL ON FUNCTION public.rebuild_signature_current(text,int,uuid,text,timestamptz)
 FROM PUBLIC,anon,authenticated,authenticator,service_role;

-- El registro que se firmó conserva su destinatario. Las decisiones anteriores
-- sin etiqueta se identifican por UUID, nunca por el correo actual del usuario.
ALTER TABLE public.rebuild_next_access_events
 ADD COLUMN actor_label text,
 ADD COLUMN expired boolean NOT NULL DEFAULT false,
 ALTER COLUMN signed_by DROP NOT NULL,
 ADD CONSTRAINT rebuild_next_expiration_scope CHECK(
   (expired AND signed_by IS NULL AND permission='none' AND grant_id IS NOT NULL)
    OR (NOT expired AND signed_by IS NOT NULL));

CREATE OR REPLACE FUNCTION public.rebuild_next_expire_access() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE previous_row record; rev int; req uuid; label text;
BEGIN
 IF OLD.revoked_at IS NOT NULL OR (TG_OP='UPDATE' AND NEW.revoked_at IS NULL
    AND (NEW.id,NEW.user_id,NEW.workspace_id,NEW.member_id,NEW.company_id,NEW.granted_at,NEW.granted_by,NEW.can_approve)
     IS NOT DISTINCT FROM (OLD.id,OLD.user_id,OLD.workspace_id,OLD.member_id,OLD.company_id,OLD.granted_at,OLD.granted_by,OLD.can_approve))
   THEN RETURN NULL; END IF;
 -- Incluir permisos de apertura anteriores al panel de gestión, sin tocar
 -- la autorización del libro reconstruido ni la de otros clientes.
 FOR previous_row IN
   SELECT a.*,o.ledger FROM public.rebuild_access a CROSS JOIN LATERAL public.rebuild_next_origin(a.company_id,a.fiscal_year) o
   WHERE a.company_id=OLD.company_id AND a.actor::text=OLD.user_id AND OLD.user_id<>OLD.granted_by
     AND o.ledger->>'company'=a.company_id AND o.ledger->'year'=to_jsonb(a.fiscal_year)
   ORDER BY a.fiscal_year FOR UPDATE OF a
 LOOP
   -- Serializa las bajas simultáneas de distintos miembros de la misma
   -- empresa. Una decisión explícita ya bloquea la acreditación para lectura.
   PERFORM pg_advisory_xact_lock(hashtextextended('expire-access:'||OLD.company_id,0));
   SELECT e.actor_label INTO label FROM public.rebuild_next_access_events e WHERE e.company_id=OLD.company_id
     AND e.fiscal_year=previous_row.fiscal_year AND e.actor=previous_row.actor AND e.grant_id=OLD.id
     ORDER BY e.revision DESC LIMIT 1;
   SELECT coalesce(max(e.revision),0)+1 INTO rev FROM public.rebuild_next_access_events e
     WHERE e.company_id=OLD.company_id AND e.fiscal_year=previous_row.fiscal_year;
   DELETE FROM public.rebuild_access a WHERE a.company_id=OLD.company_id AND a.fiscal_year=previous_row.fiscal_year
      AND a.actor=previous_row.actor;
   req:=gen_random_uuid();
   INSERT INTO public.rebuild_next_access_events(company_id,fiscal_year,book,generation,revision,request,signed_by,
       actor,previous,permission,grant_id,reason,payload,receipt,actor_label,expired)
    VALUES(OLD.company_id,previous_row.fiscal_year,(previous_row.ledger->>'book')::uuid,
      (previous_row.ledger->>'generation')::int,rev,req,NULL,previous_row.actor,previous_row.permission,'none',OLD.id,
      'Permiso retirado al cambiar o revocarse la acreditación del expediente.',
      jsonb_build_object('source','fiscal_company_grants'),jsonb_build_object('request',req,'expired',true),label,true);
 END LOOP;
 RETURN NULL;
END $$;

DO $audit$
DECLARE fn regprocedure; ddl text; row_change record;
BEGIN
 PERFORM set_config('search_path','public',true);
 FOR row_change IN SELECT * FROM (VALUES
    ('exercise_next_access',
       'LOCK TABLE public.rebuild_access IN SHARE ROW EXCLUSIVE MODE NOWAIT;',
       $n$LOCK TABLE public.rebuild_access IN ROW EXCLUSIVE MODE NOWAIT;
   PERFORM FROM public.rebuild_access a WHERE a.company_id=p_company AND a.fiscal_year=p_year AND a.actor=target
      FOR UPDATE NOWAIT;$n$),
    ('exercise_next_access',
       $o$'signedBy',e.signed_by,'actor',e.actor,$o$,
       $n$'signedBy',e.signed_by,'actor',e.actor,'label',e.actor_label,'expired',e.expired,$n$),
    ('exercise_next_access',
       'actor,previous,permission,grant_id,reason,payload,receipt)',
       'actor,previous,permission,grant_id,reason,payload,receipt,actor_label)'),
    ('exercise_next_access',
       $o$(member->>'grantId')::uuid,note,p_data,ack);$o$,
       $n$(member->>'grantId')::uuid,note,p_data,ack,member->>'label');$n$),
    ('exercise_next',
       $o$IF original.digest<>seal OR original.recorded<=$o$,
       $n$IF NOT public.rebuild_signature_current(p_company,p_year,original.actor,'prepare',original.recorded)
        OR (last_row.step='review' AND NOT public.rebuild_signature_current(p_company,p_year,last_row.actor,'review',last_row.recorded))
        THEN issues:=issues||'["Cambió el permiso de quien preparó o revisó la propuesta. Devuélvela para solicitar nuevas firmas."]'; END IF;
    IF original.digest<>seal OR original.recorded<=$n$),
    ('exercise_posting',
       $o$IF original.digest<>seal OR original.recorded<=$o$,
       $n$IF NOT public.rebuild_signature_current(p_company,p_year,original.actor,'prepare',original.recorded)
       OR (last_event.step='review' AND NOT public.rebuild_signature_current(p_company,p_year,last_event.actor,'review',last_event.recorded))
       THEN alerts:=alerts||'["Cambió el permiso de quien preparó o revisó la propuesta. Devuélvela para solicitar nuevas firmas."]'; END IF;
   IF original.digest<>seal OR original.recorded<=$n$)
   ) q(name,before_text,after_text)
   UNION ALL
   SELECT name,
     $o$public.rebuild_valid_actor(p_company,p_year,last_row.actor,'prepare')$o$,
     $n$public.rebuild_signature_current(p_company,p_year,last_row.actor,'prepare',last_row.recorded)$n$
   FROM unnest(ARRAY['exercise_fee_issuers','exercise_fee_vat','exercise_fees','exercise_mixed_services']) t(name)
 LOOP
   fn:=('public.'||row_change.name||'(text,int,text,jsonb)')::regprocedure;
   ddl:=replace(pg_get_functiondef(fn),chr(13),'');
   IF cardinality(string_to_array(ddl,row_change.before_text))<>2 OR has_function_privilege('anon',fn,'EXECUTE')
       OR has_function_privilege('service_role',fn,'EXECUTE') OR NOT has_function_privilege('authenticated',fn,'EXECUTE')
     THEN RAISE EXCEPTION 'Revisa el contrato de % en %',fn,row_change.before_text; END IF;
   EXECUTE replace(ddl,row_change.before_text,row_change.after_text);
 END LOOP;
END $audit$;
NOTIFY pgrst,'reload schema';
