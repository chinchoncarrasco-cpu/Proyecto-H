-- Solo en PostgreSQL o PGlite vacío. Los dos usuarios tienen el mismo aviso
-- histórico sin detalle. El segundo aviso ya tiene una diferencia registrada.
begin;
create schema auth;
create schema private;
create role anon;
create role authenticated;
create role service_role;
grant usage on schema private, auth to authenticated;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
create function private.haiku_tiene_permiso(text) returns boolean language sql stable as $$
  select $1='reservas.ver' and current_setting('test.permiso',true)='si'
$$;
create function private.haiku_libro_es_admin_v1() returns boolean language sql stable as $$
  select current_setting('test.admin',true)='si' and current_setting('test.activo',true)='si'
$$;
revoke all on function private.haiku_libro_es_admin_v1() from public, anon, authenticated;
\ir ../supabase/migrations/20261223033627_haku_memoria_cuenta_v1.sql
\ir ../supabase/preparadas/haiku_libro_memoria_detalle.sql

insert into auth.users values ('00000000-0000-4000-8000-000000000001'),('00000000-0000-4000-8000-000000000002');
insert into private.haiku_libro_memoria_cuenta_v1(cuenta,clave,huella,tipo,campos,desde,hasta)
select id,repeat('a',64),repeat('b',64),'revision',128,
  (statement_timestamp() at time zone 'America/Santiago')::date,
  (statement_timestamp() at time zone 'America/Santiago')::date+3
from auth.users;
insert into private.haiku_libro_memoria_cuenta_v1(cuenta,clave,huella,tipo,campos,desde,hasta,detalle,detectado_en)
select cuenta,repeat('c',64),huella,tipo,campos,desde,hasta,'{"fuente":"pdf","personas":[4,5]}',
  statement_timestamp()-interval '1 day' from private.haiku_libro_memoria_cuenta_v1;

\ir ../supabase/preparadas/haiku_libro_memoria_pdf.sql

do $$
begin
  assert (select count(*) from private.haiku_libro_memoria_cuenta_v1 where pdf is null)=4;
  assert (select relrowsecurity from pg_class where oid='private.haiku_libro_memoria_cuenta_v1'::regclass);
  assert not has_table_privilege('authenticated','private.haiku_libro_memoria_cuenta_v1','select,insert,update,delete');
  assert not has_function_privilege('anon','private.haiku_libro_memoria_cuenta_impl_v1(uuid,jsonb)','execute');
  assert not has_function_privilege('service_role','private.haiku_libro_memoria_cuenta_impl_v1(uuid,jsonb)','execute');
end $$;

set local role authenticated;
do $$
declare
  a uuid := '00000000-0000-4000-8000-000000000001';
  b uuid := '00000000-0000-4000-8000-000000000002';
  hoy date := (statement_timestamp() at time zone 'America/Santiago')::date;
  inicio bigint := extract(epoch from (hoy::timestamp at time zone 'America/Santiago'))*1000;
  ahora bigint := floor(extract(epoch from clock_timestamp())*1000);
  r jsonb := jsonb_build_object('clave',repeat('a',64),'huella',repeat('b',64),
    'tipo','revision','campos',128,'desde',hoy,'hasta',hoy+3);
  segunda jsonb := r||jsonb_build_object('clave',repeat('c',64));
  pdf jsonb := jsonb_build_object('estado','coincide','emitido',ahora,'prueba',repeat('d',64));
  envio jsonb := r||jsonb_build_object('pdf',pdf);
  original jsonb;
  resp jsonb;
  fila jsonb;
  lote jsonb;
  permiso text;
  previo jsonb;
  marca timestamptz;
begin
  perform set_config('test.admin','si',true);
  perform set_config('test.activo','si',true);
  perform set_config('test.permiso','si',true);
  begin
    perform public.haiku_libro_memoria_cuenta_v1(a,jsonb_build_array(envio));
    raise exception 'Aceptó un cotejo sin sesión';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',a::text,true);
  foreach permiso in array array['test.admin','test.activo','test.permiso'] loop
    perform set_config(permiso,'no',true);
    begin
      perform private.haiku_libro_memoria_cuenta_impl_v1(a,jsonb_build_array(envio));
      raise exception 'Omitió el permiso %',permiso;
    exception when insufficient_privilege then null; end;
    perform set_config(permiso,'si',true);
  end loop;
  begin
    perform public.haiku_libro_memoria_cuenta_v1(b,jsonb_build_array(envio));
    raise exception 'Aceptó un cotejo para otra cuenta';
  exception when insufficient_privilege then null; end;
  original := public.haiku_libro_memoria_cuenta_v1(a);
  assert original->'referencias'->0=r;
  previo := original->'referencias'->1;
  assert previo->'detalle'='{"fuente":"pdf","personas":[4,5]}'::jsonb and not (previo ? 'pdf');

  -- El lote completo debe rechazarse si se mezcla con envíos normales, incluye
  -- texto libre o contiene valores ajenos al contrato del recibo.
  for lote in
    select jsonb_build_array(envio,envio||v) from (values
      ('{"texto":"privado"}'::jsonb),('{"detalle":{"fuente":"pdf","personas":[4,5]}}'),
      ('{"tipo":"alta"}'),('{"campos":0}'),('{"campos":"128"}'),('{"desde":"2026-02-30"}'),
      ('{"clave":"incompleta"}'),('{"huella":"incompleta"}'),('{"pdf":null}'),('{"pdf":[]}'),
      ('{"pdf":"coincide"}'),('{"pdf":{}}')
    ) externos(v)
    union all
    select jsonb_build_array(envio,r||jsonb_build_object('pdf',v)) from (values
      (pdf-'estado'),(pdf-'prueba'),(pdf-'emitido'),(pdf||'{"titular":"texto libre"}'),
      (pdf||'{"prueba":"abc"}'),(pdf||jsonb_build_object('prueba',repeat('x',64))),
      (pdf||'{"estado":"aceptado"}'),(pdf||'{"emitido":null}'),
      (pdf||jsonb_build_object('emitido',ahora::text)),(pdf||jsonb_build_object('emitido',ahora+0.5))
    ) internos(v)
    union all select jsonb_build_array(envio,r)
    union all select jsonb_build_array(r,envio)
    union all select jsonb_agg(envio) from generate_series(1,501)
  loop
    begin
      perform public.haiku_libro_memoria_cuenta_v1(a,lote);
      raise exception 'Aceptó el lote inválido %',lote->1;
    exception when invalid_parameter_value then null; end;
  end loop;

  -- Un recibo no crea una fila, no salta de ficha y no sirve fuera del día local.
  lote := jsonb_build_array(
    envio||jsonb_build_object('huella',repeat('e',64)),envio||jsonb_build_object('clave',repeat('e',64)),
    envio||jsonb_build_object('desde',hoy-1),envio||jsonb_build_object('hasta',hoy+1),
    jsonb_set(envio,'{pdf,emitido}',to_jsonb(inicio-1)),
    jsonb_set(envio,'{pdf,emitido}',to_jsonb(ahora+600000)));
  assert public.haiku_libro_memoria_cuenta_v1(a,lote)=original;

  -- Ambas alertas permanecen. La emisión de un PDF no altera detectado_en.
  resp := public.haiku_libro_memoria_cuenta_v1(a,jsonb_build_array(
    segunda||jsonb_build_object('pdf',pdf),envio));
  assert resp->'referencias'=jsonb_build_array(envio,previo||jsonb_build_object('pdf',pdf));
  assert public.haiku_libro_memoria_cuenta_v1(a)=resp;
  assert public.haiku_libro_memoria_cuenta_v1(a,jsonb_build_array(r,segunda))=resp;
  perform set_config('request.jwt.claim.sub',b::text,true);
  assert public.haiku_libro_memoria_cuenta_v1(b)=original;
  perform set_config('request.jwt.claim.sub',a::text,true);

  -- Con la misma emisión gana el resultado prudente. Un reintento desde
  -- otro equipo tampoco puede suplir un PDF posterior con uno anterior.
  fila := jsonb_set(envio,'{pdf,estado}','"sin_fila"');
  resp := public.haiku_libro_memoria_cuenta_v1(a,jsonb_build_array(fila));
  assert resp->'referencias'->0=fila;
  assert public.haiku_libro_memoria_cuenta_v1(a,jsonb_build_array(envio))=resp;
  perform pg_sleep(0.005);
  fila := jsonb_set(jsonb_set(envio,'{pdf,estado}','"revisar"'),'{pdf,emitido}',
    to_jsonb(floor(extract(epoch from clock_timestamp())*1000)::bigint));
  resp := public.haiku_libro_memoria_cuenta_v1(a,jsonb_build_array(fila));
  assert resp->'referencias'->0=fila;
  assert public.haiku_libro_memoria_cuenta_v1(a,jsonb_build_array(envio))=resp;

  -- Una discrepancia nueva invalida la coincidencia incluso si su detalle se
  -- repite. El PDF viejo ya no puede reemplazar la revisión recién detectada.
  marca := (previo->>'detectado_en')::timestamptz;
  resp := public.haiku_libro_memoria_cuenta_v1(a,jsonb_build_array(previo-'detectado_en'));
  assert (resp->'referencias'->1)-'detectado_en'=previo-'detectado_en';
  assert (resp->'referencias'->1->>'detectado_en')::timestamptz>marca;
  assert public.haiku_libro_memoria_cuenta_v1(a,jsonb_build_array(segunda||jsonb_build_object('pdf',pdf)))=resp;
  perform pg_sleep(0.005);
  envio := jsonb_set(envio,'{pdf,emitido}',to_jsonb(floor(extract(epoch from clock_timestamp())*1000)::bigint));
  resp := public.haiku_libro_memoria_cuenta_v1(a,jsonb_build_array(envio));
  assert resp->'referencias'->0=envio;
end $$;

-- Simular la medianoche chilena sin modificar el reloj del entorno.
reset role;
update private.haiku_libro_memoria_cuenta_v1
  set pdf=jsonb_set(pdf,'{emitido}',to_jsonb((extract(epoch from
    (date_trunc('day',statement_timestamp(),'America/Santiago')))*1000)::bigint-1))
  where pdf is not null;
set local role authenticated;
do $$
declare
  resp jsonb := public.haiku_libro_memoria_cuenta_v1(auth.uid());
begin
  assert jsonb_array_length(resp->'referencias')=2;
  assert not exists(select 1 from jsonb_array_elements(resp->'referencias') f where f ? 'pdf');
  assert resp->'referencias'->0->>'tipo'='revision' and resp->'referencias'->0->>'campos'='128';
  assert resp->'referencias'->1 ? 'detalle';
end $$;
rollback;
