-- Contrato de la migración sobre una base efímera con las dependencias de pruebas.
begin;
set local role authenticated;
set local test.actor='aux';
do $$
declare
  cmd jsonb;
  doc jsonb;
  docs jsonb := '[]';
  result jsonb;
  a jsonb;
  k text;
begin
  foreach k in array array['declaration','ack','receipt'] loop
    doc := jsonb_build_object('kind',k,'name',k||'.pdf','folio','F01','rfc','AAA010101AAA',
      'replaces','','reason','Cotejo de prueba','reference','B1234','filedOn','2025-01-16','paidOn',case when k='receipt' then '2025-01-17' else '' end,'update',10,'surcharge',25,
      'concepts','[{"code":"IVA-RET","cents":6000},{"code":"ISR","cents":2000}]'::jsonb);
    cmd := jsonb_build_object('action','upload','data',doc,
      'pdf',encode(convert_to('%PDF-1.4'||k||'%%EOF','UTF8'),'base64'));
    result := public.fiscal_dossier('test',202412,cmd);
    docs := docs || (result->'id');
    assert (public.fiscal_dossier('test',202412,cmd)->>'duplicate')::bool;
    assert public.fiscal_dossier('test',202412,jsonb_build_object('action','download','id',result->'id'))->>'pdf' = cmd->>'pdf';
  end loop;
  select jsonb_agg(x order by x collate "C") into docs from jsonb_array_elements_text(docs) x;
  a := jsonb_build_object('action','approve','data',jsonb_build_object('folio','F01','documents',docs,
    'previous','','book',6000,'validated',6000,'deferred',6000,'credit',4500,'expense',1500,
    'origins','UUID-01 POL-01','reason','Validado en banco y en el auxiliar'));
  assert public.fiscal_dossier('test',202412,'{"action":"list"}')->'journal'->0->>'supplier'='AAA010101AAA';
  assert public.fiscal_iva_projection('test',2025,1)='{}';
  begin
    perform public.fiscal_dossier('test',202412,a);
    raise exception 'Auxiliar pudo aprobar';
  exception when insufficient_privilege then null; end;
  perform set_config('test.actor','cliente',true);
  begin
    perform public.fiscal_dossier('test',202412,cmd);
    raise exception 'Cliente pudo cargar';
  exception when insufficient_privilege then null; end;
  begin
    perform 1 from public.fiscal_evidence;
    raise exception 'Tabla accesible por el cliente';
  exception when insufficient_privilege then null; end;
  perform set_config('test.actor','contador',true);
  begin
    perform public.fiscal_dossier('otra',202412,cmd);
    raise exception 'Se cruzaron empresas';
  exception when insufficient_privilege then null; end;
  begin
    perform public.fiscal_dossier('test',202412,jsonb_set(a,'{data,credit}','4501'));
    raise exception 'Se acreditaron accesorios';
  exception when raise_exception then if sqlerrm not like 'Documentos o principal%' then raise; end if; end;
  result := public.fiscal_dossier('test',202412,a);
  assert public.fiscal_iva_projection('test',2025,13)='{"1":{"credit":4500,"expense":1500}}';
  assert public.fiscal_iva_projection('test',2024,13)='{}';
  assert public.fiscal_iva_monitor('{"test":202501,"otra":202501}')='{"test":{"credit":4500,"expense":1500}}';
  begin
    perform public.fiscal_dossier('test',202412,a);
    raise exception 'Reintento duplicado';
  exception when raise_exception then if sqlerrm not like 'Revise versión%' then raise; end if; end;
  a := jsonb_set(a,'{data,previous}',result->'id');
  perform public.fiscal_dossier('test',202412,jsonb_set(a,'{data,credit}','4000'));
  assert public.fiscal_iva_projection('test',2025,1)='{"1":{"credit":4000,"expense":1500}}';
end $$;
reset role;
insert into public.period_locks values ('test',2025,13,true);
set local role authenticated;
set local test.actor='contador';
do $$
begin
  begin
    perform public.fiscal_dossier('test',202412,'{"action":"approve","data":{"folio":"F01","reason":"Nuevo dictamen para enero"}}');
    raise exception 'Se omitió el cierre anual';
  exception when raise_exception then if sqlerrm not like 'Destino cerrado%' then raise; end if; end;
end $$;
rollback;
