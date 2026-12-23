-- SOLO en una base de prueba desechable. Se necesitan los RPC del Libro,
-- la migración huespedes_total_sin_desglose y una sesión autenticada de prueba
-- con permisos de lectura, creación y edición. C1, C2 y C3 libres en las fechas.
-- Ningún archivo ni identificador procede de una reserva real.
begin;
set local role authenticated;
do $test$
declare
  req jsonb := '[{"tipo":"reserva_nueva","item_id":"test","reserva":{"titular_nombre":"Persona Ficticia"},"estadias":[
    {"cabana_numero":1,"datos":{"tipo_estadia":"alojamiento","fecha_ingreso":"2099-03-04","fecha_salida":"2099-03-05","adultos":null,"ninos":null,"huespedes_total":3,"estado_estadia":"confirmada"}},
    {"cabana_numero":2,"datos":{"tipo_estadia":"alojamiento","fecha_ingreso":"2099-03-04","fecha_salida":"2099-03-05","huespedes_total":2,"estado_estadia":"confirmada"}}]}]';
  cloud jsonb := '{"cabana_numero":3,"titular_nombre":"Ejemplo Sintético","tipo_estadia":"alojamiento","estado_reserva":"pendiente","fecha_ingreso":"2099-03-04","fecha_salida":"2099-03-05","adultos":null,"ninos":null,"huespedes_total":2}';
  previo jsonb := '{"adultos":0,"ninos":0,"huespedes_total":3,"mascotas":0}';
  resp jsonb;
  ficha jsonb;
  oper uuid := gen_random_uuid();
  r uuid;
  e1 uuid;
  e2 uuid;
  c1 uuid;
  invalido jsonb;
begin
  if has_function_privilege('anon','public.haiku_actualizar_ocupacion_estadia_v1(uuid,uuid,integer,integer,integer,integer,jsonb)','execute')
     or has_function_privilege('authenticated','private.haiku_alta_con_total_v1(jsonb,smallint)','execute') then
    raise exception 'La migración amplió permisos indebidos.';
  end if;

  resp := public.haiku_libro_incorporar_titular_rut_v1(oper,req);
  if resp->>'reservas_creadas' is distinct from '1' then raise exception 'No creó la reserva.'; end if;
  r := (resp#>>'{resultados,0,reserva_id}')::uuid;
  ficha := public.haiku_ficha_reserva_core(r);
  e1 := (ficha#>>'{estadias,0,id}')::uuid;
  e2 := (ficha#>>'{estadias,1,id}')::uuid;
  if jsonb_array_length(ficha->'estadias') is distinct from 2
     or (ficha#>'{estadias,0}' @> previo) is not true
     or (ficha#>'{estadias,1}' @> '{"adultos":0,"ninos":0,"huespedes_total":2}') is not true then
    raise exception 'El Libro no conservó cada cantidad por separado.';
  end if;
  resp := public.haiku_incorporar_libro_v1(oper,req);
  if resp->>'reintento' is distinct from 'true' then raise exception 'Reintento no reconocido.'; end if;
  resp := public.haiku_incorporar_libro_v1(gen_random_uuid(),req);
  if resp->>'omitidos' is distinct from '1' then raise exception 'Duplicado no descartado.'; end if;

  begin
    perform public.haiku_actualizar_ocupacion_estadia_v1(gen_random_uuid(),e1,2,null,null,0,previo);
    raise exception 'Se podía editar una estadía en una reserva distinta.';
  exception when insufficient_privilege then null; end;
  begin
    perform public.haiku_actualizar_ocupacion_estadia_v1(r,e1,3,3,1,0,previo);
    raise exception 'Aceptó cifras contradictorias.';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.haiku_actualizar_ocupacion_estadia_v1(r,e1,32767,null,null,0,previo);
    raise exception 'Ignoró la capacidad de la cabaña.';
  exception when invalid_parameter_value then null; end;
  resp := public.haiku_actualizar_ocupacion_estadia_v1(r,e1,2,null,null,1,previo);
  if (resp @> '{"huespedes_total":2,"adultos":null,"ninos":null,"mascotas":1,"estadias_actualizadas":1}') is not true then
    raise exception 'Corrección de total incorrecta.';
  end if;
  begin
    perform public.haiku_actualizar_ocupacion_estadia_v1(r,e1,3,2,1,0,previo);
    raise exception 'Se aceptó una captura antigua.';
  exception when invalid_parameter_value then null; end;
  perform public.haiku_actualizar_ocupacion_estadia_v1(r,e1,2,1,1,1,
    '{"adultos":null,"ninos":null,"huespedes_total":2,"mascotas":1}');
  ficha := public.haiku_ficha_reserva_core(r);
  if (ficha#>'{estadias,0}' @> '{"adultos":1,"ninos":1,"huespedes_total":null,"mascotas":1}') is not true
     or (ficha#>'{estadias,1}' @> '{"adultos":0,"ninos":0,"huespedes_total":2,"mascotas":0}') is not true then
    raise exception 'Editar una cabaña afectó la otra o duplicó su total.';
  end if;
  begin
    perform public.haiku_actualizar_ocupacion_estadia_v1(r,e1,2,null,null,1,
      '{"adultos":1,"ninos":1,"huespedes_total":null,"mascotas":1}');
    raise exception 'Se perdieron edades al reemplazarlas por un total.';
  exception when invalid_parameter_value then null; end;

  -- Un editor anterior conserva el total en una modificación ajena a las edades.
  update public.reserva_estadias set mascotas=1, adultos=0, ninos=0 where id=e2;
  if (select huespedes_total from public.reserva_estadias where id=e2) is distinct from 2 then
    raise exception 'Se perdió el total al añadir una mascota.';
  end if;
  begin
    update public.reserva_estadias set adultos=1 where id=e2;
    raise exception 'Un editor previo contradijo el total.';
  exception when invalid_parameter_value then null; end;
  update public.reserva_estadias set adultos=2 where id=e2;
  if not exists(select from public.reserva_estadias where id=e2 and adultos=2 and huespedes_total is null) then
    raise exception 'La edición anterior no pudo completar un desglose compatible.';
  end if;

  for invalido in select value from jsonb_array_elements('[
    {"huespedes_total":0},{"huespedes_total":1.5},{"huespedes_total":-1},{"huespedes_total":"2"},
    {"huespedes_total":40000},{"huespedes_total":99},{"huespedes_total":3,"ninos":1},
    {"huespedes_total":3,"adultos":3,"ninos":1},{"ocupacion_contradictoria":true},
    {"tipo_estadia":"fullday","fecha_salida":"2099-03-04"}
  ]') loop
    begin
      perform public.haiku_crear_lote_listado_cloudbeds_asistente_v2(jsonb_build_array(cloud||invalido));
      raise exception 'Cloudbeds aceptó un total inválido %', invalido;
    exception when invalid_parameter_value then null; end;
  end loop;

  begin
    perform public.haiku_incorporar_libro_v1(gen_random_uuid(),
      replace(replace(req::text,'2099-03-04','2099-04-04'),'2099-03-05','2099-04-05')::jsonb
      #- '{0,estadias,1,datos,huespedes_total}');
    raise exception 'Se aceptó una segunda cabaña sin datos de ocupación.';
  exception when raise_exception then
    if sqlerrm not like 'La ocupacion de la estadia no es valida%' then raise; end if;
  end;
  if exists(select from public.reserva_estadias where fecha_ingreso='2099-04-04') then
    raise exception 'El fallo de una cabaña dejó otra incorporada.';
  end if;

  resp := public.haiku_crear_lote_listado_cloudbeds_asistente_v2(jsonb_build_array(cloud));
  c1 := (resp#>>'{resultados,0,resultado,estadia_id}')::uuid;
  if not exists(select from public.reserva_estadias where id=c1 and adultos=0 and ninos=0 and huespedes_total=2)
     or (resp#>'{resultados,0}' @> '{"adultos":null,"ninos":null,"huespedes_total":2}') is not true then
    raise exception 'Cloudbeds inventó un adulto.';
  end if;
  resp := public.haiku_crear_lote_listado_cloudbeds_asistente_v2(jsonb_build_array(
    cloud||'{"fecha_ingreso":"2099-03-05","fecha_salida":"2099-03-06","adultos":1,"ninos":1}'::jsonb));
  c1 := (resp#>>'{resultados,0,resultado,estadia_id}')::uuid;
  if not exists(select from public.reserva_estadias where id=c1 and adultos=1 and ninos=1 and huespedes_total is null) then
    raise exception 'Se alteró un desglose válido.';
  end if;
end;
$test$;
rollback;
