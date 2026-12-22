with cols as (
 select c.relname as k, string_agg(a.attname||':'||format_type(a.atttypid,a.atttypmod)||':'||a.attnotnull||':'||coalesce(pg_get_expr(d.adbin,d.adrelid),'')||':'||a.attidentity::text,'|' order by a.attname) as v
 from pg_attribute a join pg_class c on a.attrelid=c.oid left join pg_attrdef d on d.adrelid=c.oid and d.adnum=a.attnum
 where c.relnamespace='public'::regnamespace and c.relkind in ('r','p','v','m') and a.attnum>0 and not a.attisdropped group by c.relname
), catalog(kind,k,v) as (
 select 'columns',k::text,v from cols
 union all select 'tables',relname,concat_ws(':',relkind,relrowsecurity,relforcerowsecurity) from pg_class where relnamespace='public'::regnamespace and relkind in ('r','p','v','m')
 union all select 'views',viewname,definition from pg_views where schemaname='public'
 union all select 'policies',tablename||'.'||policyname,concat_ws('|',roles,cmd,permissive,qual,with_check) from pg_policies where schemaname='public'
 union all select 'functions',proname||'('||oidvectortypes(proargtypes)||')',replace(pg_get_functiondef(oid),chr(13),'') from pg_proc where pronamespace='public'::regnamespace and prokind='f'
 union all select 'exec',proname||'('||oidvectortypes(proargtypes)||')',concat_ws('|',has_function_privilege('anon',oid,'EXECUTE'),has_function_privilege('authenticated',oid,'EXECUTE'),has_function_privilege('service_role',oid,'EXECUTE')) from pg_proc where pronamespace='public'::regnamespace and prokind='f'
 union all select 'grants',relname,string_agg(gr||':'||p||':'||has_table_privilege(gr,oid,p),'|' order by gr,p) from pg_class cross join unnest(array['anon','authenticated','service_role']) gr cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p where relnamespace='public'::regnamespace and relkind in ('r','p','v','m') group by relname
 union all select 'column_acl',c.relname, string_agg(a.attname::text||':'||a.attacl::text, '|' order by a.attname) from pg_class c join pg_attribute a on c.oid=a.attrelid where c.relnamespace='public'::regnamespace and a.attnum>0 and not a.attisdropped and a.attacl is not null group by c.relname
 union all select 'sequences',c.relname,concat_ws('|',s.seqstart,s.seqincrement,s.seqcache,s.seqcycle) from pg_class c join pg_sequence s on s.seqrelid=c.oid where c.relnamespace='public'::regnamespace
 union all select 'indexes',indexname,indexdef from pg_indexes where schemaname='public'
 union all select 'triggers',relname||'.'||tgname,concat_ws('|',pg_get_triggerdef(t.oid),tgenabled) from pg_trigger t join pg_class c on t.tgrelid=c.oid where not tgisinternal and c.relnamespace='public'::regnamespace
 union all select 'constraints',c.relname||'.'||co.conname,pg_get_constraintdef(co.oid) from pg_constraint co join pg_class c on co.conrelid=c.oid where c.relnamespace='public'::regnamespace
 union all select 'auth_hook',tgname,pg_get_triggerdef(oid)||tgenabled::text from pg_trigger
    where tgrelid='auth.users'::regclass and tgname='on_auth_user_created'
 union all select 'seq_acl',relname,string_agg(r||':'||p||':'||has_sequence_privilege(r,oid,p),'|' order by r,p)
    from pg_class cross join unnest(array['anon','authenticated','service_role']) r
    cross join unnest(array['USAGE','SELECT','UPDATE']) p
    where relkind='S' and relnamespace='public'::regnamespace group by relname
 union all select 'schema_access',r,concat_ws(':',has_schema_privilege(r,'public','USAGE'),has_schema_privilege(r,'public','CREATE'))
    from unnest(array['postgres','anon','authenticated','service_role']) r
 union all select 'owners',relname,pg_get_userbyid(relowner) from pg_class where relnamespace='public'::regnamespace and relkind in ('r','p','v','m','S')
 union all select 'function_owners',proname||'('||oidvectortypes(proargtypes)||')',pg_get_userbyid(proowner)
    from pg_proc where pronamespace='public'::regnamespace and prokind='f'
 union all select 'storage',tablename||'.'||policyname,concat_ws('|',roles,cmd,permissive,qual,with_check) from pg_policies where schemaname='storage' and policyname in ('lc_pdf_read','lc_customer_files')
 union all select 'effective_columns',c.relname,string_agg(concat_ws(':',a.attname,r,p,has_column_privilege(r,c.oid,a.attnum,p)),'|' order by a.attname collate "C",r,p)
    from pg_class c join pg_attribute a on a.attrelid=c.oid
    cross join unnest(array['anon','authenticated','service_role']) r
    cross join unnest(array['SELECT','INSERT','UPDATE','REFERENCES']) p
    where c.relnamespace='public'::regnamespace and c.relkind in ('r','p','v','m') and a.attnum>0 and not a.attisdropped group by c.relname
) select md5(string_agg(jsonb_build_array(kind,k,v)::text,E'\n' order by kind collate "C",k collate "C")) from catalog;
