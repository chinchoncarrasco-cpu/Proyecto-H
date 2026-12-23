-- Solo en PostgreSQL o PGlite vacío. Dos cuentas, dos equipos y datos ficticios.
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
  select case $1 when 'reservas.ver' then current_setting('test.permiso',true)='si'
                 when 'pagos.ver' then current_setting('test.pagos',true)='si' else false end
$$;
create function private.haiku_libro_es_admin_v1() returns boolean language sql stable as $$
  select current_setting('test.admin',true)='si' and current_setting('test.activo',true)='si'
$$;
revoke all on function private.haiku_libro_es_admin_v1() from public, anon, authenticated;
\ir ../supabase/preparadas/haiku_libro_novedades_pdf.sql
insert into auth.users values ('00000000-0000-4000-8000-000000000001'),('00000000-0000-4000-8000-000000000002');
do $$
declare rol text;
begin
  assert (select relrowsecurity from pg_class where oid='private.haiku_libro_novedades_pdf_v1'::regclass);
  foreach rol in array array['anon','authenticated','service_role'] loop
    assert not has_table_privilege(rol,'private.haiku_libro_novedades_pdf_v1','select,insert,update,delete');
    assert has_function_privilege(rol,'public.haiku_libro_novedades_pdf_v1(uuid,jsonb)','execute')=(rol='authenticated');
    assert has_function_privilege(rol,'private.haiku_libro_novedades_pdf_impl_v1(uuid,jsonb)','execute')=(rol='authenticated');
  end loop;
end $$;

set local time zone 'Pacific/Kiritimati';
set local role authenticated;
do $$
declare
  a uuid := '00000000-0000-4000-8000-000000000001';
  b uuid := '00000000-0000-4000-8000-000000000002';
  inicio bigint := extract(epoch from date_trunc('day',clock_timestamp(),'America/Santiago'))*1000;
  ahora bigint := floor(extract(epoch from clock_timestamp())*1000);
  f jsonb := jsonb_build_object('clave',repeat('a',64),'huella',repeat('b',64),
      'entrada','2026-12-23','cabanas',array[3],'estado','confirmada');
  grupo jsonb := f||jsonb_build_object('clave',repeat('c',64),'entrada','2027-01-11',
      'cabanas',array[7,8,9,11],'estado','pendiente','total',2159988,'pagado',0);
  abono jsonb := f||jsonb_build_object('clave',repeat('d',64),'entrada','2026-12-24',
      'cabanas',array[11],'total',185000,'pagado',0);
  sin_par jsonb := f||jsonb_build_object('clave',repeat('e',64));
  primera jsonb := jsonb_build_object('emitido',ahora-3,'filas',jsonb_build_array(f,grupo,abono,sin_par));
  segunda jsonb := jsonb_build_object('emitido',ahora-2,'filas',jsonb_build_array(
      abono||'{"pagado":185000}',f||'{"estado":"hospedada"}',grupo||'{"estado":"confirmada","pagado":1080000}'));
  vacio jsonb := '{"desde":null,"hasta":null,"cambios":[]}';
  resp jsonb;
  lote jsonb;
  otra jsonb;
  permiso text;
begin
  perform set_config('test.admin','si',true);
  perform set_config('test.activo','si',true);
  perform set_config('test.permiso','si',true);
  perform set_config('test.pagos','si',true);
  begin
    perform public.haiku_libro_novedades_pdf_v1(a);
    raise exception 'Aceptó una consulta sin sesión';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',a::text,true);
  begin
    perform public.haiku_libro_novedades_pdf_v1(b,jsonb_build_array(primera));
    raise exception 'Aceptó otra cuenta';
  exception when insufficient_privilege then null; end;

  -- Rechazar todo el lote, incluidos campos libres, referencias repetidas,
  -- una fecha que no existe y emisiones fuera del día local.
  for lote in
    select jsonb_build_array(primera,jsonb_build_object('emitido',ahora,'filas',jsonb_build_array(f||v)))
    from (values ('{"titular":"texto"}'::jsonb),('{"id":1}'),('{"clave":"123"}'),('{"huella":null}'),
      ('{"estado":"activo"}'),('{"entrada":"2026-02-30"}'),('{"cabanas":[]}'),('{"cabanas":[1,1]}'),
      ('{"cabanas":[12]}'),('{"cabanas":[11,7]}'),('{"cabanas":["1"]}'),('{"pagado":5}'),
      ('{"total":1,"pagado":2}'),('{"total":1,"pagado":-1}'),('{"total":"5","pagado":0}')) casos(v)
    union all select jsonb_build_array(v) from (values
      (primera-'emitido'),(primera||'{"pdf":"contenido"}'),(primera||'{"filas":[]}'),
      (primera||jsonb_build_object('emitido',inicio-1)),(primera||jsonb_build_object('emitido',ahora+600000)),
      (primera||jsonb_build_object('emitido',ahora::text)),
      (primera||jsonb_build_object('filas',jsonb_build_array(f,f))),
      (primera||jsonb_build_object('filas',(select jsonb_agg(f) from generate_series(1,501))))
    ) documentos(v)
    union all select jsonb_build_array(primera,primera)
    union all select jsonb_build_array(primera,segunda,primera)
    union all select null::jsonb
  loop
    begin
      perform public.haiku_libro_novedades_pdf_v1(a,lote);
      raise exception 'Aceptó un lote inválido %',left(lote::text,120);
    exception when invalid_parameter_value then null; end;
  end loop;
  assert public.haiku_libro_novedades_pdf_v1(a)=vacio;
  assert public.haiku_libro_novedades_pdf_v1(a,jsonb_build_array(primera))=
         vacio||jsonb_build_object('hasta',ahora-3);

  -- El segundo PC solo tiene el segundo informe. El grupo se cuenta una vez,
  -- las filas sin par se excluyen y no se devuelven importes base.
  resp := public.haiku_libro_novedades_pdf_v1(a,jsonb_build_array(segunda));
  assert resp=jsonb_build_object('desde',ahora-3,'hasta',ahora-2,'cambios',jsonb_build_array(
    f||'{"estadoAnterior":"confirmada","estado":"hospedada"}',
    (abono-'pagado'-'total')||'{"estadoAnterior":"confirmada","pago":185000,"saldo":0}',
    (grupo-'pagado'-'total')||'{"estadoAnterior":"pendiente","estado":"confirmada","pago":1080000,"saldo":1079988}'));
  assert public.haiku_libro_novedades_pdf_v1(a)=resp;
  assert public.haiku_libro_novedades_pdf_v1(a,jsonb_build_array(primera))=resp;
  assert public.haiku_libro_novedades_pdf_v1(a,jsonb_build_array(segunda,primera))=resp;
  assert public.haiku_libro_novedades_pdf_v1(a,jsonb_build_array(primera||jsonb_build_object('emitido',ahora-2)))=resp;

  -- Se comprueba el permiso en cada lectura y directamente en la función privada.
  foreach permiso in array array['test.admin','test.activo','test.permiso'] loop
    perform set_config(permiso,'no',true);
    begin
      perform private.haiku_libro_novedades_pdf_impl_v1(a,'[]');
      raise exception 'Omitió %',permiso;
    exception when insufficient_privilege then null; end;
    perform set_config(permiso,'si',true);
  end loop;
  perform set_config('test.pagos','no',true);
  otra := public.haiku_libro_novedades_pdf_v1(a);
  assert otra->'cambios'=jsonb_build_array(resp#>'{cambios,0}',(resp#>'{cambios,2}')-'pago'-'saldo');
  perform set_config('test.pagos','si',true);
  perform set_config('request.jwt.claim.sub',b::text,true);
  assert public.haiku_libro_novedades_pdf_v1(b)=vacio;
  otra := public.haiku_libro_novedades_pdf_v1(b,jsonb_build_array(segunda));
  assert otra=vacio||jsonb_build_object('hasta',ahora-2);
  assert public.haiku_libro_novedades_pdf_v1(b,jsonb_build_array(primera))=otra;
  assert public.haiku_libro_novedades_pdf_v1(b,jsonb_build_array(primera,
    jsonb_set(segunda,'{filas,0,pagado}','12')))=otra;
  assert public.haiku_libro_novedades_pdf_v1(b,jsonb_build_array(segunda,primera))=resp;

  -- Datos distintos en cualquiera de las referencias, cobro menor, o total
  -- cambiado sin transición de estado no deben generar novedades.
  lote := jsonb_build_array(
    jsonb_build_object('emitido',ahora-1,'filas',jsonb_build_array(f,grupo,abono,sin_par,
      abono||jsonb_build_object('clave',repeat('f',64),'pagado',1000))),
    jsonb_build_object('emitido',ahora,'filas',jsonb_build_array(
      f||jsonb_build_object('huella',repeat('c',64),'estado','cancelada'),
      grupo||'{"entrada":"2027-01-10","estado":"confirmada"}',
      abono||'{"total":185001,"pagado":200}',
      sin_par||'{"cabanas":[2],"estado":"hospedada"}',
      abono||jsonb_build_object('clave',repeat('f',64),'pagado',500))));
  assert public.haiku_libro_novedades_pdf_v1(b,lote)=vacio||jsonb_build_object('desde',ahora-1,'hasta',ahora);
  perform set_config('request.jwt.claim.sub',a::text,true);
  assert public.haiku_libro_novedades_pdf_v1(a)=resp;
  perform set_config('test.pagos','no',true);
  perform public.haiku_libro_novedades_pdf_v1(a,lote);
end $$;
reset role;
do $$
begin
  assert (select count(*) from private.haiku_libro_novedades_pdf_v1)=2;
  assert not exists(select 1 from private.haiku_libro_novedades_pdf_v1,
    lateral jsonb_array_elements(previas||actuales) f
    where cuenta=auth.uid() and f ?| array['total','pagado']);
end $$;
-- Simular que cambió el día en Chile. No se revelan ni se retienen los datos
-- caducados al volver a abrir la cuenta. Los de la otra cuenta quedan aislados.
update private.haiku_libro_novedades_pdf_v1 set dia=dia-1;
set local role authenticated;
do $$
begin
  assert public.haiku_libro_novedades_pdf_v1(auth.uid())='{"desde":null,"hasta":null,"cambios":[]}'::jsonb;
end $$;
reset role;
do $$
begin
  assert (select count(*) from private.haiku_libro_novedades_pdf_v1)=1;
  assert not exists(select 1 from private.haiku_libro_novedades_pdf_v1 where cuenta=auth.uid());
end $$;
rollback;
