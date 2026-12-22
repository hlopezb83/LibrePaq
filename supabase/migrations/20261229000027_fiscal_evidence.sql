-- Expediente privado. Original y metadatos se graban en la misma transacción.
create table public.fiscal_evidence (
  seq bigint generated always as identity primary key,
  id uuid not null unique,
  company_id text not null references public.companies(id) on delete restrict,
  month integer not null,
  target integer,
  payload jsonb not null,
  digest text,
  pdf bytea,
  bank_ref text,
  unique(company_id,digest),
  unique(company_id,bank_ref),
  check ((target is null and pdf is not null and digest is not null)
      or (target is not null and pdf is null and digest is null))
);
create index fiscal_evidence_month on public.fiscal_evidence(company_id,month,seq desc);
create index fiscal_evidence_target on public.fiscal_evidence(company_id,target,seq desc);
alter table public.fiscal_evidence enable row level security;
revoke all on public.fiscal_evidence from public, anon, authenticated, service_role;
-- Los permisos de la tabla no alcanzan a la secuencia que determina la última revisión.
revoke all on sequence public.fiscal_evidence_seq_seq from public, anon, authenticated, service_role;

-- Proyección de importes sin datos bancarios ni acceso a los originales.
create function public.fiscal_iva_projection(p_company text,p_year int,p_period int)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if public.has_company_role(p_company,'CLIENTE_LECTURA') is not true then
    raise exception 'Acceso denegado' using errcode='42501';
  end if;
  return (
    select coalesce(jsonb_object_agg(target%100,jsonb_build_object('credit',payload->'credit','expense',payload->'expense')),'{}')
    from (select distinct on (target) target,payload from public.fiscal_evidence
      where company_id=p_company and target between p_year*100+1 and p_year*100+least(p_period,12)
      order by target,seq desc) v);
end $$;
revoke all on function public.fiscal_iva_projection(text,int,int) from public,anon,service_role;
grant execute on function public.fiscal_iva_projection(text,int,int) to authenticated;

create function public.fiscal_dossier(p_company text,p_month int,p_cmd jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  op text := p_cmd->>'action';
  d jsonb := p_cmd->'data';
  f text := d->>'folio';
  k text := d->>'kind';
  prev text := d->>'replaces';
  new_id uuid := gen_random_uuid();
  rfc text;
  raw_pdf bytea;
  sha text;
  found_doc record;
  banker text;
  reviewer boolean;
  docs jsonb;
  reviews jsonb;
  active_docs jsonb;
  dest int;
  stamp jsonb;
  refs jsonb;
  declared bigint;
  paid bigint;
  applied bigint;
  journal jsonb;
  available bigint;
  liability bigint;
  provision boolean;
begin
  if public.lc_customer_actor() is not true or public.has_company_role(p_company,'AUXILIAR') is not true then
    raise exception 'Acceso exclusivo del despacho' using errcode='42501';
  end if;
  select upper(trim(c.rfc)) into rfc from public.companies c where c.id=p_company and coalesce(c.user_id::text,'') <> 'demo'
    and (c.user_id is not null or c.organization_id is not null);
  if coalesce(rfc,'')='' or p_month is null or p_month not between 200001 and 210012
    or p_month%100 not between 1 and 12 then raise exception 'Empresa o periodo inválido'; end if;
  reviewer := public.has_company_role(p_company,'CONTADOR') is true;
  if op='download' then
    select pdf into raw_pdf from public.fiscal_evidence
      where company_id=p_company and month=p_month and id=(p_cmd->>'id')::uuid;
    if raw_pdf is null then raise exception 'Documento no disponible'; end if;
    return jsonb_build_object('pdf',replace(encode(raw_pdf,'base64'),E'\n',''));
  end if;
  if op in ('upload','approve') then
    perform pg_advisory_xact_lock(hashtextextended('fiscal-evidence:'||p_company,0));
    if public.lc_customer_actor() is not true or
      public.has_company_role(p_company,case when op='approve' then 'CONTADOR' else 'AUXILIAR' end) is not true
      then raise exception 'Permiso insuficiente' using errcode='42501'; end if;
    if jsonb_typeof(d) is distinct from 'object' or octet_length(d::text)>65536
      or jsonb_typeof(d->'reason') is distinct from 'string' or jsonb_typeof(d->'folio') is distinct from 'string'
      or coalesce(f,'') !~ '^[A-Z0-9-]{1,50}$' or length(trim(coalesce(d->>'reason',''))) not between 5 and 500
      then raise exception 'Revise el folio SAT y el motivo'; end if;
  end if;
  select coalesce(jsonb_agg(payload order by seq desc) filter(where target is null),'[]'),
         coalesce(jsonb_agg(payload order by seq desc) filter(where target is not null),'[]')
    into docs,reviews from public.fiscal_evidence where company_id=p_company and month=p_month;
  if op in ('list','approve') then
    dest := p_month+case when p_month%100=12 then 89 else 1 end;
    with ledger as (
      select m.id,a.code,p.id as voucher,c.emisor_rfc as supplier,p.ejercicio*100+p.periodo as period,round(m.cargo*100) as dr,round(m.abono*100) as cr,
        m.referencia as ref,coalesce(m.cfdi_uuid,p.cfdi_uuid) as uuid,
        trim(m.referencia) ~* '^(IVA|ISR)-M[0-9]+$' as is_provision
      from public.poliza_movements m join public.polizas p on p.id=m.poliza_id
      join public.accounts a on a.id=m.account_id and a.company_id=p.company_id
      left join public.cfdi_documents c on c.company_id=p.company_id and c.uuid=coalesce(m.cfdi_uuid,p.cfdi_uuid) and c.direction='RECIBIDO'
      where p.company_id=p_company and (p.ejercicio,p.periodo) in ((p_month/100,p_month%100),(dest/100,dest%100))
        and a.is_affectable and ((a.code='119-01-002' and a.sat_group_code='119.01' and a.type='ACTIVO')
        or (a.code='216-01-002' and a.sat_group_code='216.10' and a.type='PASIVO') or trim(m.referencia) ~* '^(IVA|ISR)-M')
    )
    select coalesce(jsonb_agg(l order by id) filter(where period=p_month and not is_provision),'[]'),
      coalesce(sum(case when period=p_month then dr-cr else -cr end)
        filter(where code='119-01-002' and not is_provision),0),
      coalesce(sum(cr) filter(where code='216-01-002' and period=p_month and not is_provision),0),
      bool_or(period=dest and is_provision)
      into journal,available,liability,provision from ledger l;
  end if;
  if op='list' then
    return jsonb_build_object('documents',docs,'reviews',reviews,'canApprove',reviewer,'journal',journal);
  end if;
  select coalesce(jsonb_agg(x),'[]') into active_docs from jsonb_array_elements(docs) x
    where not exists(select from jsonb_array_elements(docs) y where y->>'replaces'=x->>'id');
  stamp := jsonb_build_object('id',new_id,'author',auth.uid(),'created',clock_timestamp());
  if op='upload' then
    if exists(select from unnest(array['kind','name','rfc','reference','paidOn']) field
        where jsonb_typeof(d->field) is distinct from 'string')
      or coalesce(k,'') not in ('declaration','ack','receipt','support') or d->>'rfc' is distinct from rfc
      or length(coalesce(d->>'name','')) not between 5 and 180 or d->>'name' !~* '^[^/\\[:cntrl:]]+\.pdf$'
      or jsonb_typeof(d->'replaces') is distinct from 'string' or jsonb_typeof(d->'concepts') is distinct from 'array'
      or jsonb_array_length(d->'concepts') > 60 or (k in ('declaration','receipt') and d->'concepts'='[]')
      or exists(select from jsonb_array_elements(d->'concepts') c
        where jsonb_typeof(c->'code') is distinct from 'string' or coalesce(c->>'code','') !~ '^[A-Z0-9-]{1,50}$' or jsonb_typeof(c->'cents') is distinct from 'number'
          or c->>'cents' !~ '^[0-9]{1,12}$'
          or exists (select from unnest(array['favor','update','surcharge']) a
            where c ? a and (jsonb_typeof(c->a) is distinct from 'number' or c->>a !~ '^[0-9]{1,12}$'
              or (k <> 'declaration' and c->>a <> '0')))
          or (coalesce(c->>'favor','0') <> '0' and (c->>'cents' <> '0' or coalesce(c->>'update','0') <> '0'
            or coalesce(c->>'surcharge','0') <> '0')))
      or exists(select from jsonb_array_elements(d->'concepts') c group by c->>'code' having count(*)>1)
      or exists(select from unnest(array['update','surcharge']) a
        where jsonb_typeof(d->a) is distinct from 'number' or d->>a !~ '^[0-9]{1,12}$')
      then raise exception 'Verifique RFC, conceptos e importes del PDF'; end if;
    if coalesce(length(p_cmd->>'pdf'),0) not between 1 and 8388608 then raise exception 'Tamaño inválido'; end if;
    raw_pdf := decode(p_cmd->>'pdf','base64');
    if substring(raw_pdf from 1 for 5) <> convert_to('%PDF-','UTF8')
       or position(convert_to('%%EOF','UTF8') in substring(raw_pdf from greatest(length(raw_pdf)-1023,1)))=0
       then raise exception 'PDF inválido'; end if;
    sha := encode(sha256(raw_pdf),'hex');
    select id,month,payload into found_doc from public.fiscal_evidence where company_id=p_company and digest=sha;
    if found then
      if found_doc.month<>p_month or found_doc.payload->>'kind'<>k or found_doc.payload->>'folio'<>f
        then raise exception 'El original ya existe con otra clasificación'; end if;
      return jsonb_build_object('id',found_doc.id,'duplicate',true);
    end if;
    if (prev<>'' and not exists(select from jsonb_array_elements(active_docs) x where x->>'id'=prev and x->>'kind'=k))
      or (k in ('declaration','ack') and exists(select from jsonb_array_elements(active_docs) x
        where x->>'kind'=k and x->>'folio'=f and x->>'id'<>prev))
      then raise exception 'Revise la versión a sustituir'; end if;
    if k in ('declaration','ack') and (jsonb_typeof(d->'filedOn') is distinct from 'string'
      or d->>'filedOn' !~ '^\d{4}-\d{2}-\d{2}$' or (d->>'filedOn')::date>current_date)
      then raise exception 'Verifique la fecha de presentación'; end if;
    if k='receipt' then
      banker := d->>'reference';
      if coalesce(banker,'') !~ '^[A-Z0-9-]{4,80}$' or coalesce(d->>'paidOn','') !~ '^\d{4}-\d{2}-\d{2}$'
        or (d->>'paidOn')::date > current_date then raise exception 'Revise fecha y referencia bancaria'; end if;
    end if;
    insert into public.fiscal_evidence(id,company_id,month,payload,pdf,digest,bank_ref)
      values(new_id,p_company,p_month,d||stamp||jsonb_build_object('hash',sha),raw_pdf,sha,banker);
  elsif op='approve' then
    if not reviewer then raise exception 'Se requiere contador' using errcode='42501'; end if;
    -- Serializa incluso con la primera inserción de un candado.
    lock table public.period_locks in share mode;
    if exists(select from public.period_locks where company_id=p_company and ejercicio=dest/100 and periodo in (dest%100,13) and is_locked)
      or exists(select from public.fiscal_evidence where company_id=p_company and month=dest and target is null
        and payload->>'kind'='declaration' and payload->'concepts' @> '[{"code":"IVA"}]')
      then raise exception 'Destino cerrado o declarado. Requiere revisión por separado'; end if;
    if jsonb_typeof(d->'origins') is distinct from 'string' or d->>'previous' is distinct from coalesce(reviews->0->>'id','')
      or length(trim(coalesce(d->>'origins',''))) not between 5 and 4000
      or length(trim(d->>'reason')) < 12
      or exists(select from unnest(array['book','validated','deferred','credit','expense']) a
        where jsonb_typeof(d->a) is distinct from 'number' or d->>a !~ '^[0-9]{1,12}$')
      then raise exception 'Revise versión, origen, dictamen e importes'; end if;
    with parts as (
      select x->>'id' as id,x->>'kind' as kind,nullif(x->>'paidOn','') as dt,x->>'filedOn' as filed,
        (select (c->>'cents')::bigint from jsonb_array_elements(x->'concepts') c where c->>'code'='IVA-RET') as amount
      from jsonb_array_elements(active_docs) x where x->>'folio'=f
    )
    select jsonb_agg(id order by id collate "C"),max(amount) filter(where kind='declaration'),
      coalesce(sum(amount) filter(where kind='receipt'),0)
      into refs,declared,paid from parts where kind in ('declaration','ack') or (kind='receipt' and amount>0)
      having count(distinct filed) filter(where kind in ('declaration','ack'))=1
        and count(*) filter(where kind='ack')=1 and count(*) filter(where kind='declaration')=1
        and count(*) filter(where kind='receipt' and to_char(dt::date,'YYYYMM')::int<p_month)=0;
    applied := (d->>'credit')::bigint+(d->>'expense')::bigint;
    if declared is null or refs is distinct from d->'documents' or (d->>'deferred')::bigint>(d->>'book')::bigint
      or (d->>'validated')::bigint>least(declared,paid) or applied>least((d->>'validated')::bigint,(d->>'deferred')::bigint)
      then raise exception 'Documentos o principal insuficientes para la aplicación'; end if;
    if provision or (applied>0 and applied>least(available,liability)) then
      raise exception 'Revise provisión y saldos de origen en 119-01-002 y 216-01-002'; end if;
    insert into public.fiscal_evidence(id,company_id,month,target,payload)
      values(new_id,p_company,p_month,dest,d||stamp||jsonb_build_object('target',dest,'journal',journal));
  else raise exception 'Operación no permitida'; end if;
  return jsonb_build_object('id',new_id);
end $$;
revoke all on function public.fiscal_dossier(text,int,jsonb) from public,anon,service_role;
grant execute on function public.fiscal_dossier(text,int,jsonb) to authenticated;

-- Una consulta por grupo de empresas, sin exponer folios o identificadores bancarios.
create function public.fiscal_iva_monitor(p_targets jsonb)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_object_agg(company_id,jsonb_build_object('credit',payload->'credit','expense',payload->'expense')),'{}')
  from (
    select distinct on (e.company_id) e.company_id,e.payload
    from jsonb_each_text(p_targets) t
    join public.fiscal_evidence e on e.company_id=t.key and e.target=t.value::int
    where public.has_company_role(e.company_id,'CLIENTE_LECTURA') is true
    order by e.company_id,e.seq desc
  ) v
$$;
revoke all on function public.fiscal_iva_monitor(jsonb) from public,anon,service_role;
grant execute on function public.fiscal_iva_monitor(jsonb) to authenticated;
