-- Full Day departures belong to their service day, including completed checkouts.
-- Preserve the existing function signature, authorization, ACL and occupancy rules.
create or replace function private.haiku_operacion_dia_impl(p_fecha date)
returns table(fecha date, cabana_id uuid, numero smallint, nombre text, estado_operativo text, ingreso_estadia_id uuid, ingreso_reserva_id uuid, ingreso_titular text, hora_ingreso_prevista time without time zone, ingreso_checkin_en timestamp with time zone, salida_estadia_id uuid, salida_reserva_id uuid, salida_titular text, salida_checkout_en timestamp with time zone, continua_estadia_id uuid, continua_reserva_id uuid, continua_titular text, fullday_estadia_id uuid, fullday_reserva_id uuid, fullday_titular text, bloqueo_id uuid, bloqueo_motivo text, aseo_id uuid, aseo_estado text, aseo_asignado_a uuid, aseo_asignado_nombre text, revision_id uuid, revision_estado text, revision_resultado text)
language plpgsql
stable security definer
set search_path to 'pg_catalog', 'public', 'private'
as $function$
begin
  if not private.haiku_usuario_activo() then
    raise exception 'Usuario HAIKU inactivo o no registrado' using errcode = '42501';
  end if;

  if not (
    private.haiku_tiene_permiso('cabanas.ver')
    or private.haiku_tiene_permiso('aseos.ver_asignados')
    or private.haiku_tiene_permiso('aseos.ver_todos')
  ) then
    raise exception 'Sin permiso para consultar la operación diaria' using errcode = '42501';
  end if;

  return query
  with limites as (
    select
      (p_fecha::timestamp at time zone 'America/Santiago') as inicio_dia,
      ((p_fecha + 1)::timestamp at time zone 'America/Santiago') as fin_dia
  )
  select
    p_fecha,
    c.id,
    c.numero,
    c.nombre,
    case
      when bl.id is not null then 'bloqueada'
      when fd.id is not null then 'fullday'
      when sal.id is not null and ing.id is not null then 'sale-ingresa'
      when ing.id is not null then 'libre-ingresa'
      when sal.id is not null then 'sale-libre'
      when cont.id is not null then 'continua'
      else 'libre-libre'
    end,
    ing.id, ing.reserva_id, ring.titular_nombre, ing.hora_ingreso_prevista, ing.checkin_realizado_en,
    coalesce(sal.id, fdout.id),
    case when sal.id is not null then sal.reserva_id else fdout.reserva_id end,
    case when sal.id is not null then rsal.titular_nombre else rfdout.titular_nombre end,
    case when sal.id is not null then sal.checkout_realizado_en else fdout.checkout_realizado_en end,
    cont.id, cont.reserva_id, rcont.titular_nombre,
    fd.id, fd.reserva_id, rfd.titular_nombre,
    bl.id, bl.motivo,
    a.id, a.estado, a.asignado_a,
    nullif(btrim(concat_ws(' ', ua.nombre, ua.apellido)), ''),
    rev.id, rev.estado, rev.resultado
  from public.cabanas c
  cross join limites l
  left join lateral (
    select b.* from public.bloqueos_cabana b
    where b.cabana_id = c.id
      and b.estado = 'activo'
      and tstzrange(b.desde, coalesce(b.hasta, 'infinity'::timestamptz), '[)')
          && tstzrange(l.inicio_dia, l.fin_dia, '[)')
    order by b.desde desc, b.creado_en desc limit 1
  ) bl on true
  left join lateral (
    select e.* from public.reserva_estadias e
    where e.cabana_id = c.id and e.tipo_estadia = 'alojamiento'
      and e.fecha_ingreso = p_fecha and e.estado_estadia not in ('cancelada','no_show')
    order by e.creado_en desc limit 1
  ) ing on true
  left join public.reservas ring on ring.id = ing.reserva_id
  left join lateral (
    select e.* from public.reserva_estadias e
    where e.cabana_id = c.id and e.tipo_estadia = 'alojamiento'
      and e.fecha_salida = p_fecha and e.estado_estadia not in ('cancelada','no_show')
    order by e.creado_en desc limit 1
  ) sal on true
  left join public.reservas rsal on rsal.id = sal.reserva_id
  left join lateral (
    select e.* from public.reserva_estadias e
    where e.cabana_id = c.id and e.tipo_estadia = 'alojamiento'
      and p_fecha > e.fecha_ingreso and p_fecha < e.fecha_salida
      and e.estado_estadia not in ('cancelada','no_show')
    order by e.fecha_ingreso desc, e.creado_en desc limit 1
  ) cont on true
  left join public.reservas rcont on rcont.id = cont.reserva_id
  left join lateral (
    select e.* from public.reserva_estadias e
    where e.cabana_id = c.id and e.tipo_estadia = 'fullday'
      and e.fecha_ingreso = p_fecha
      and e.fullday_liberado_en is null
      and e.estado_estadia not in ('cancelada','no_show')
    order by e.creado_en desc limit 1
  ) fd on true
  left join public.reservas rfd on rfd.id = fd.reserva_id
  -- Departure identity survives checkout and early release. Keep the occupancy
  -- joins above unchanged: release must still free the cabin for a new stay.
  left join lateral (
    select e.* from public.reserva_estadias e
    where e.cabana_id = c.id and e.tipo_estadia = 'fullday'
      and e.fecha_ingreso = p_fecha
      and e.estado_estadia not in ('cancelada','no_show')
    order by e.creado_en desc limit 1
  ) fdout on true
  left join public.reservas rfdout on rfdout.id = fdout.reserva_id
  left join lateral (
    select ax.* from public.aseos ax
    where ax.cabana_id = c.id and ax.fecha = p_fecha
    order by ax.creado_en desc limit 1
  ) a on true
  left join public.usuarios ua on ua.id = a.asignado_a
  left join lateral (
    select rx.* from public.revisiones_cabana rx
    where rx.cabana_id = c.id and rx.fecha = p_fecha
    order by rx.creado_en desc limit 1
  ) rev on true
  where c.activa = true
  order by c.orden_visual nulls last, c.numero;
end;
$function$;
