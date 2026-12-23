-- Prueba aislada. Ejecutar únicamente con una base vacía de PostgreSQL o PGlite.
-- Se cargan registros existentes ANTES de ampliar el esquema. Todo se revierte.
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

insert into auth.users values ('00000000-0000-4000-8000-000000000001'),('00000000-0000-4000-8000-000000000002');
insert into private.haiku_libro_memoria_cuenta_v1(cuenta,clave,huella,tipo,campos,desde,hasta)
select id,repeat('a',64),repeat('b',64),'revision',128,
  (statement_timestamp() at time zone 'America/Santiago')::date,
  (statement_timestamp() at time zone 'America/Santiago')::date+3
from auth.users;

\ir ../supabase/preparadas/haiku_libro_memoria_detalle.sql

do $$
begin
  assert (select count(*) from private.haiku_libro_memoria_cuenta_v1 where detalle is null and detectado_en is null)=2;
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
  vieja jsonb := jsonb_build_object('clave',repeat('a',64),'huella',repeat('b',64),
    'tipo','revision','campos',128,'desde',hoy,'hasta',hoy+3);
  personas jsonb := '{"fuente":"pdf","personas":[4,5]}'::jsonb;
  nueva jsonb := vieja || jsonb_build_object('detalle',personas);
  grupo jsonb := '{"fuente":"listado","confirmacion":["confirmada","pendiente"],"grupo":[6,7]}'::jsonb;
  fechas jsonb := jsonb_build_object('fuente','resumen','fechas',jsonb_build_array(hoy,hoy+2));
  rechazo jsonb;
  fila jsonb;
  lote jsonb;
  resp jsonb;
  original jsonb;
  marca timestamptz;
  permiso text;
begin
  perform set_config('test.admin','si',true);
  perform set_config('test.activo','si',true);
  perform set_config('test.permiso','si',true);
  begin
    perform public.haiku_libro_memoria_cuenta_v1(a,jsonb_build_array(nueva));
    raise exception 'Aceptó un detalle sin sesión';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',a::text,true);
  foreach permiso in array array['test.admin','test.activo','test.permiso'] loop
    perform set_config(permiso,'no',true);
    begin
      perform private.haiku_libro_memoria_cuenta_impl_v1(a,jsonb_build_array(nueva));
      raise exception 'Omitió el permiso %',permiso;
    exception when insufficient_privilege then null; end;
    perform set_config(permiso,'si',true);
  end loop;
  begin
    perform public.haiku_libro_memoria_cuenta_v1(b,jsonb_build_array(nueva));
    raise exception 'Actualizó la memoria de otra cuenta';
  exception when insufficient_privilege then null; end;
  original := public.haiku_libro_memoria_cuenta_v1(a);
  assert original=jsonb_build_object('referencias',jsonb_build_array(vieja),'parcial',false);

  -- No se admiten comentarios, identificadores, datos de huéspedes o marcas de tiempo del navegador.
  for rechazo in select v from (values
    ('{"tipo":"alta"}'::jsonb),('{"campos":0}'),('{"tipo":"cambio"}'),
    ('{"detectado_en":"2026-01-01"}'),('{"detalle":null}'),('{"detalle":"sin datos"}'),
    ('{"detalle":{"fuente":"pdf","personas":[4,5],"nota":"texto"}}'),
    ('{"detalle":{"fuente":"otro","personas":[4,5]}}'),('{"detalle":{"personas":[4,5]}}'),
    ('{"detalle":{"fuente":"pdf","grupo":[6,7]}}'),('{"detalle":{"fuente":"pdf"}}'),
    ('{"detalle":{"fuente":"pdf","personas":null}}'),('{"detalle":{"fuente":"pdf","personas":"4"}}'),
    ('{"detalle":{"fuente":"pdf","personas":[null,4]}}'),('{"detalle":{"fuente":"pdf","personas":[1,true]}}'),
    ('{"detalle":{"fuente":"pdf","personas":["1",2]}}'),('{"detalle":{"fuente":"pdf","personas":[0,5]}}'),
    ('{"detalle":{"fuente":"pdf","personas":[1,1000]}}'),('{"detalle":{"fuente":"pdf","personas":[1.5,2]}}'),
    ('{"detalle":{"fuente":"pdf","personas":[2,2]}}'),('{"detalle":{"fuente":"pdf","personas":[3,2,1]}}'),
    ('{"detalle":{"fuente":"pdf","confirmacion":["confirmada","confirmada"]}}'),
    ('{"detalle":{"fuente":"listado","confirmacion":["confirmada","otro"]}}'),
    ('{"detalle":{"fuente":"resumen","fechas":[null,"2027-01-05"]}}'),
    ('{"detalle":{"fuente":"pdf","fechas":["2027-02-29","2027-03-02"]}}'),
    ('{"detalle":{"fuente":"pdf","fechas":["2027-01-01","2026-12-31"]}}'),
    ('{"detalle":{"fuente":"pdf","fechas":["2027-01-01","2027-01-01"]}}'),
    ('{"detalle":{"fuente":"pdf","fechas":["2027-1-01","2027-01-02"]}}'),
    (jsonb_build_object('detalle',jsonb_build_object('fuente','pdf','fechas',jsonb_build_array(hoy,hoy+3)))),
    ('{"detalle":{"fuente":"pdf","personas":[4,5],"grupo":[1]}}'),
    ('{"detalle":{"fuente":"pdf","personas":[4,5],"grupo":[6,6]}}'),
    ('{"detalle":{"fuente":"pdf","personas":[4,5],"grupo":[6,12]}}'),
    ('{"detalle":{"fuente":"pdf","personas":[4,5],"grupo":["6",7]}}')
  ) invalidos(v) loop
    begin
      perform public.haiku_libro_memoria_cuenta_v1(a,jsonb_build_array(nueva,nueva||rechazo));
      raise exception 'Aceptó la entrada no válida %',rechazo;
    exception when invalid_parameter_value then null; end;
  end loop;
  begin
    perform public.haiku_libro_memoria_cuenta_v1(a,jsonb_build_array(nueva,vieja||jsonb_build_object('detalle',grupo)));
    raise exception 'Aceptó detalles contradictorios para la misma referencia';
  exception when invalid_parameter_value then null; end;
  assert public.haiku_libro_memoria_cuenta_v1(a)=original;

  -- Un reintento de un cliente nuevo y otro de uno antiguo preservan el primer instante.
  marca := clock_timestamp();
  resp := public.haiku_libro_memoria_cuenta_v1(a,jsonb_build_array(vieja,nueva,nueva,vieja));
  assert jsonb_array_length(resp->'referencias')=1;
  fila := resp->'referencias'->0;
  assert fila - 'detectado_en'=nueva;
  assert (fila->>'detectado_en')::timestamptz between marca and clock_timestamp();
  perform pg_sleep(0.005);
  assert public.haiku_libro_memoria_cuenta_v1(a,jsonb_build_array(vieja))=resp;
  assert public.haiku_libro_memoria_cuenta_v1(a,jsonb_build_array(nueva,nueva))=resp;
  assert public.haiku_libro_memoria_cuenta_v1(a)=resp;
  marca := (fila->>'detectado_en')::timestamptz;
  lote := jsonb_build_array(
    vieja||jsonb_build_object('detalle',grupo),
    vieja||jsonb_build_object('huella',repeat('c',64),'detalle',fechas),
    vieja||jsonb_build_object('huella',repeat('d',64),'detalle',grupo||'{"personas":[999,1],"grupo":[1,2,3,4,5,6,7,8,9,10,11]}'),
    vieja||jsonb_build_object('huella',repeat('e',64))
  );
  resp := public.haiku_libro_memoria_cuenta_v1(a,lote||lote);
  assert jsonb_array_length(resp->'referencias')=4;
  assert (resp->'referencias') @> lote;
  assert (resp->'referencias'->0->>'detectado_en')::timestamptz > marca;
  assert resp->'referencias'->3=lote->3;
  assert public.haiku_libro_memoria_cuenta_v1(a,jsonb_build_array(vieja))=resp;
  perform set_config('request.jwt.claim.sub',b::text,true);
  assert public.haiku_libro_memoria_cuenta_v1(b)=original;
end $$;
rollback;
