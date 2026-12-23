-- Evidencias opacas para reencontrar los casos en el Libro de cada dispositivo.
-- Las fechas acotan la consulta. El contenido de la celda se relee localmente.
create table private.haiku_libro_memoria_cuenta_v1 (
  cuenta uuid not null references auth.users(id) on delete cascade,
  clave text not null check (clave ~ '^[0-9a-f]{64}$'),
  huella text not null check (huella ~ '^[0-9a-f]{64}$'),
  tipo text not null check (tipo in ('alta','cambio','revision','cierre','retiro','cancelacion')),
  campos integer not null check (campos between 0 and 65535),
  desde date not null,
  hasta date not null check (hasta >= desde),
  primary key (cuenta,hasta,desde,clave,huella,tipo,campos)
);

alter table private.haiku_libro_memoria_cuenta_v1 enable row level security;
revoke all on table private.haiku_libro_memoria_cuenta_v1 from public, anon, authenticated, service_role;

-- La tabla y el comprobador de administrador quedan fuera del acceso directo
-- del cliente. La única operación privilegiada verifica la cuenta y los permisos
-- incluso si se invoca sin pasar por el envoltorio de la API.
create function private.haiku_libro_memoria_cuenta_impl_v1(p_cuenta uuid, p_enviar jsonb)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_hoy date := (statement_timestamp() at time zone 'America/Santiago')::date;
  v_fin date := (v_hoy + interval '2 months')::date;
  v_resultado jsonb;
begin
  if v_uid is null or p_cuenta is distinct from v_uid
     or private.haiku_libro_es_admin_v1() is not true
     or private.haiku_tiene_permiso('reservas.ver') is not true then
    raise insufficient_privilege using message = 'No se puede consultar esta memoria.';
  end if;
  if jsonb_typeof(p_enviar) is distinct from 'array' or pg_column_size(p_enviar) > 262144 then
    raise invalid_parameter_value using message = 'Lista de pendientes no válida.';
  end if;
  if jsonb_array_length(p_enviar) > 500 then
    raise invalid_parameter_value using message = 'Demasiadas referencias en un envío.';
  end if;
  if jsonb_array_length(p_enviar) > 0 then
    if exists (
      select 1 from jsonb_array_elements(p_enviar) as envio(r)
      where case when jsonb_typeof(r) <> 'object' then true else (
          r - array['clave','huella','tipo','campos','desde','hasta']::text[] <> '{}'::jsonb
          or jsonb_typeof(r->'clave') is distinct from 'string'
          or jsonb_typeof(r->'huella') is distinct from 'string'
          or jsonb_typeof(r->'campos') is distinct from 'number'
          or (r->>'clave') !~ '^[0-9a-f]{64}$'
          or (r->>'huella') !~ '^[0-9a-f]{64}$'
          or (r->>'tipo' in ('alta','cambio','revision','cierre','retiro','cancelacion')) is not true
          or (r->>'campos') !~ '^[0-9]{1,5}$'
          or (r->>'desde' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') is not true
          or (r->>'hasta' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') is not true
      ) end
    ) then
      raise invalid_parameter_value using message = 'Formato de referencia no válido.';
    end if;
    if exists (
      select 1 from jsonb_to_recordset(p_enviar) as e(desde date, hasta date, campos integer)
      where e.desde > e.hasta or e.campos > 65535
    ) then
      raise invalid_parameter_value using message = 'Fechas o campos no válidos.';
    end if;

    -- Dos equipos pueden enviar lotes distintos al mismo tiempo. La clave
    -- primaria y el orden estable evitan duplicados y bloqueos cruzados.
    delete from private.haiku_libro_memoria_cuenta_v1
      where cuenta = v_uid and hasta < v_hoy - 30;
    insert into private.haiku_libro_memoria_cuenta_v1
      (cuenta,hasta,desde,clave,huella,tipo,campos)
    select distinct v_uid,e.hasta,e.desde,e.clave,e.huella,e.tipo,e.campos
    from jsonb_to_recordset(p_enviar) as e(
      clave text, huella text, tipo text, campos integer, desde date, hasta date
    )
    where e.hasta >= v_hoy - 14 and e.desde <= v_fin
    order by e.hasta,e.desde,e.clave,e.huella,e.tipo,e.campos
    on conflict do nothing;
  end if;

  -- Conservar el día de salida y las estadías que cruzan el período.
  -- La fila adicional distingue una respuesta truncada de una completa.
  with filas as (
    select clave,huella,tipo,campos,desde,hasta
    from private.haiku_libro_memoria_cuenta_v1
    where cuenta = v_uid and hasta >= v_hoy - 14 and desde <= v_fin
    order by hasta,desde,clave,huella,tipo,campos
    limit 1201
  )
  select jsonb_build_object(
    'referencias',coalesce((select jsonb_agg(f) from (select * from filas limit 1200) f),'[]'::jsonb),
    'parcial',(select count(*) > 1200 from filas)
  ) into v_resultado;
  return v_resultado;
exception when invalid_datetime_format or datetime_field_overflow then
  raise invalid_parameter_value using message = 'Fecha de referencia no válida.';
end;
$$;

create function public.haiku_libro_memoria_cuenta_v1(p_cuenta uuid, p_enviar jsonb default '[]'::jsonb)
returns jsonb language sql volatile security invoker set search_path = ''
as $$
  select private.haiku_libro_memoria_cuenta_impl_v1(p_cuenta,p_enviar);
$$;

revoke all on function private.haiku_libro_memoria_cuenta_impl_v1(uuid,jsonb)
  from public, anon, authenticated, service_role;
revoke all on function public.haiku_libro_memoria_cuenta_v1(uuid,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function private.haiku_libro_memoria_cuenta_impl_v1(uuid,jsonb) to authenticated;
grant execute on function public.haiku_libro_memoria_cuenta_v1(uuid,jsonb) to authenticated;
