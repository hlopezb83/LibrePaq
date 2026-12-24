-- CFDI con otros servicios además de comisiones. Un solo lector estructural
-- de XML. El lector fiscal estricto y el control de pólizas conservan el
-- requisito del comprobante íntegro. Nunca otorgar IVA por el solo cotejo.
DO $patch$
DECLARE fn regprocedure; ddl text; original text; line record;
BEGIN
 PERFORM set_config('search_path','public',true);
 fn:='public.rebuild_fee_invoice(public.cfdi_documents)'::regprocedure;
 ddl:=replace(pg_get_functiondef(fn),chr(13),'');
 IF md5(ddl)<>'c55ad806af222002a9a5eecb183f3487' THEN RAISE EXCEPTION 'Cambió el lector de comisiones.'; END IF;
 FOR line IN SELECT * FROM (VALUES
   ('public.rebuild_fee_invoice(d cfdi_documents)','public.rebuild_fee_read(d cfdi_documents, mixed boolean)'),
   ('SELECT n,label,base::numeric AS base','SELECT n,label,public.rebuild_fee_concept(label,code) commission,base::numeric AS base'),
   ('AND public.rebuild_fee_concept(label,code)',
     $a$AND (public.rebuild_fee_concept(label,code) OR (mixed AND nullif(btrim(label),'') IS NOT NULL))$a$),
   ($a$'vat',round(vat,2)::text) ORDER BY n) FROM facts$a$,
    $a$'vat',round(vat,2)::text)||CASE WHEN commission THEN '{}' ELSE '{"other":true}' END::jsonb ORDER BY n) FROM facts$a$),
   ('IF jsonb_array_length(lines) IS DISTINCT FROM h.items',
    $a$IF NOT EXISTS(SELECT FROM jsonb_array_elements(lines) l WHERE NOT l ? 'other')
     OR jsonb_array_length(lines) IS DISTINCT FROM h.items$a$)
 ) q(old_part,new_part) LOOP
   IF cardinality(string_to_array(ddl,line.old_part))<>2 THEN RAISE EXCEPTION 'Revisa la lectura por concepto.'; END IF;
   ddl:=replace(ddl,line.old_part,line.new_part);
 END LOOP;
 EXECUTE ddl;
 FOR line IN SELECT * FROM (VALUES
   ('public.exercise_fees(text,int,text,jsonb)','afaba52dc8a5774dac91477d4550f339',
     'public.rebuild_fee_invoice(d) doc','public.rebuild_fee_read(d,true) doc'),
   ('public.rebuild_fee_match(jsonb,jsonb,jsonb,jsonb)','d7b90ecc95caf9c5290efe9b6992cd6a',
     $a$JOIN jsonb_array_elements(invoice->'items') c ON c->'n'=i->'n'$a$,
     $a$JOIN jsonb_array_elements(invoice->'items') c ON c->'n'=i->'n' AND NOT c ? 'other'$a$),
   ('public.exercise_fee_vat(text,int,text,jsonb)','2abc0d2fcf8d2d032cce1e6392f9a3f6',
     'LOCK TABLE public.companies,public.cfdi_documents','LOCK TABLE public.companies,public.accounts,public.cfdi_documents')
 ) q(signature,expected,old_part,new_part) LOOP
   fn:=line.signature::regprocedure;
   original:=replace(pg_get_functiondef(fn),chr(13),'');
   IF md5(original)<>line.expected OR cardinality(string_to_array(original,line.old_part))<>2
      OR has_function_privilege('anon',fn,'EXECUTE') OR has_function_privilege('service_role',fn,'EXECUTE')
      OR has_function_privilege('authenticated',fn,'EXECUTE')<>(line.signature LIKE 'public.exercise_%')
     THEN RAISE EXCEPTION 'Revisa la definición y permisos de %',fn; END IF;
   EXECUTE replace(original,line.old_part,line.new_part);
 END LOOP;
END $patch$;
CREATE OR REPLACE FUNCTION public.rebuild_fee_invoice(d public.cfdi_documents) RETURNS jsonb
 LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT public.rebuild_fee_read(d,false)
$$;
REVOKE ALL ON FUNCTION public.rebuild_fee_read(public.cfdi_documents,boolean),
 public.rebuild_fee_invoice(public.cfdi_documents) FROM PUBLIC,anon,authenticated,authenticator,service_role;
NOTIFY pgrst,'reload schema';
