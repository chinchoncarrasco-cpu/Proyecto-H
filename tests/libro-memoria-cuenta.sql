-- Sólo en una base local de prueba. La preparación simula la identidad de Auth,
-- los roles de PostgREST y los dos comprobadores privados de Proyecto H.
-- Ejecutar desde el esquema vacío con psql y ON_ERROR_STOP o en PGlite.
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
  select $1 = 'reservas.ver' and current_setting('test.permiso',true)='si'
$$;
create function private.haiku_libro_es_admin_v1() returns boolean language sql stable as $$
  select current_setting('test.admin',true)='si' and current_setting('test.activo',true)='si'
$$;
revoke all on function private.haiku_libro_es_admin_v1() from public, anon, authenticated;
\ir ../supabase/migrations/20261223033627_haku_memoria_cuenta_v1.sql

insert into auth.users values ('00000000-0000-4000-8000-000000000001'),('00000000-0000-4000-8000-000000000002');
insert into private.haiku_libro_memoria_cuenta_v1 (cuenta,clave,huella,tipo,campos,desde,hasta)
select id,repeat('a',64),repeat('f',64),'alta',0,
  (statement_timestamp() at time zone 'America/Santiago')::date - 31,
  (statement_timestamp() at time zone 'America/Santiago')::date - 31 from auth.users;

do $$
begin
  assert (select relrowsecurity from pg_class where oid='private.haiku_libro_memoria_cuenta_v1'::regclass);
  assert not has_function_privilege('anon','public.haiku_libro_memoria_cuenta_v1(uuid,jsonb)','execute');
  assert not has_function_privilege('service_role','public.haiku_libro_memoria_cuenta_v1(uuid,jsonb)','execute');
  assert not has_table_privilege('authenticated','private.haiku_libro_memoria_cuenta_v1','select,insert,update,delete');
end $$;
set local role authenticated;
do $$
declare
  a uuid := '00000000-0000-4000-8000-000000000001';
  b uuid := '00000000-0000-4000-8000-000000000002';
  hoy date := (statement_timestamp() at time zone 'America/Santiago')::date;
  fin date := (hoy + interval '2 months')::date;
  x jsonb := jsonb_build_object('clave',repeat('a',64),'huella',repeat('b',64),
    'tipo','alta','campos',0,'desde',hoy,'hasta',hoy);
  y jsonb := x || jsonb_build_object('tipo','cambio','campos',65535);
  z jsonb := x || jsonb_build_object('tipo','cierre');
  rsp jsonb;
  lote jsonb;
  bandera text;
begin
  perform set_config('test.admin','si',true);
  perform set_config('test.activo','si',true);
  perform set_config('test.permiso','si',true);
  begin
    perform public.haiku_libro_memoria_cuenta_v1(a);
    raise exception 'Autorizó sin sesión';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',a::text,true);
  foreach bandera in array array['test.admin','test.activo','test.permiso'] loop
    perform set_config(bandera,'no',true);
    begin
      perform public.haiku_libro_memoria_cuenta_v1(a,jsonb_build_array(x));
      raise exception 'Omitió la comprobación de %',bandera;
    exception when insufficient_privilege then null; end;
    perform set_config(bandera,'si',true);
  end loop;
  begin
    perform private.haiku_libro_memoria_cuenta_impl_v1(b,jsonb_build_array(x));
    raise exception 'El acceso directo omitió la identidad';
  exception when insufficient_privilege then null; end;

  -- Todo un lote inválido debe rechazarse antes de incorporar una sola fila.
  for lote in select v from (values
    (null::jsonb),('null'::jsonb),('{}'::jsonb),('[null]'::jsonb),('[17]'::jsonb),
    (jsonb_build_array(x,y - 'huella')),
    (jsonb_build_array(x,y || '{"texto":"prohibido"}')),
    (jsonb_build_array(x,y || '{"huella":"abc"}')),
    (jsonb_build_array(x,y || '{"tipo":"pago"}')),
    (jsonb_build_array(x,y || '{"campos":65536}')),
    (jsonb_build_array(x,y || '{"campos":"2"}')),
    (jsonb_build_array(x,y || '{"desde":"2026-02-30"}')),
    (jsonb_build_array(x,y || jsonb_build_object('hasta',hoy-1))),
    ((select jsonb_agg(x) from generate_series(1,501)))
  ) lotes(v) loop
    begin
      perform public.haiku_libro_memoria_cuenta_v1(a,lote);
      raise exception 'Aceptó un lote no válido';
    exception when invalid_parameter_value then null; end;
  end loop;
  assert public.haiku_libro_memoria_cuenta_v1(a)='{"referencias":[],"parcial":false}'::jsonb;

  -- Dos dispositivos parten del mismo estado y envían sus novedades en orden
  -- inverso. Los reintentos no sobrescriben ni duplican lo anterior.
  rsp := public.haiku_libro_memoria_cuenta_v1(a,jsonb_build_array(y,y));
  assert rsp->'referencias'=jsonb_build_array(y);
  perform public.haiku_libro_memoria_cuenta_v1(a,jsonb_build_array(x));
  perform public.haiku_libro_memoria_cuenta_v1(a,jsonb_build_array(y,z));
  rsp := public.haiku_libro_memoria_cuenta_v1(a,jsonb_build_array(x,x));
  assert jsonb_array_length(rsp->'referencias')=3;
  assert (rsp->'referencias') @> jsonb_build_array(x,y,z);
  begin
    perform public.haiku_libro_memoria_cuenta_v1(b);
    raise exception 'Leyó la cuenta ajena';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',b::text,true);
  assert public.haiku_libro_memoria_cuenta_v1(b)='{"referencias":[],"parcial":false}'::jsonb;
  perform set_config('request.jwt.claim.sub',a::text,true);
  select jsonb_agg(x || jsonb_build_object('desde',dia,'hasta',dia)) into lote
    from unnest(array[hoy-15,hoy-14,fin,fin+1]) dias(dia);
  rsp := public.haiku_libro_memoria_cuenta_v1(a,lote);
  assert jsonb_array_length(rsp->'referencias')=5;
  assert (rsp->'referencias') @> jsonb_build_array(lote->1,lote->2);

  for i in 0..2 loop
    select jsonb_agg(x || jsonb_build_object('clave',lpad(to_hex(n),64,'0'))) into lote
      from generate_series(400*i,400*i+399) casos(n);
    rsp := public.haiku_libro_memoria_cuenta_v1(a,lote);
  end loop;
  assert jsonb_array_length(rsp->'referencias')=1200 and rsp->'parcial'='true'::jsonb;
end $$;
reset role;
do $$
begin
  -- El mantenimiento de A no borra las filas expiradas de B.
  assert (select count(*) from private.haiku_libro_memoria_cuenta_v1
          where cuenta='00000000-0000-4000-8000-000000000001')=1205;
  assert (select count(*) from private.haiku_libro_memoria_cuenta_v1
          where cuenta='00000000-0000-4000-8000-000000000002')=1;
  delete from auth.users where id='00000000-0000-4000-8000-000000000001';
  assert (select count(*) from private.haiku_libro_memoria_cuenta_v1)=1;
end $$;
rollback;
