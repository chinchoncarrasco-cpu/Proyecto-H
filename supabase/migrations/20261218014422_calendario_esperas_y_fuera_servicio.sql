-- Las esperas reservan inventario usando un bloqueo real, sin registrar ventas ni pagos.
-- Los datos de contacto solo se consultan desde una ficha con permisos de reservas.
create table private.haiku_esperas_calendario (
  bloqueo_id uuid primary key references public.bloqueos_cabana(id) on delete cascade,
  vence_en timestamptz not null,
  nombre text not null,
  apellido text not null,
  correo text not null,
  telefono text not null
);
alter table private.haiku_esperas_calendario enable row level security;
revoke all on private.haiku_esperas_calendario from public, anon, authenticated;

-- Usar la misma llave que haiku_registrar_bloqueo_calendario antes de validar la estadía.
-- Si recepción y reservas eligen el mismo rango a la vez, el segundo vuelve a validarlo.
create function private.haiku_esperas_serializar_estadia_v1() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.estado_estadia not in ('cancelada','no_show') then
    perform pg_advisory_xact_lock(hashtextextended(new.cabana_id::text, 0));
  end if;
  return new;
end;
$$;
revoke all on function private.haiku_esperas_serializar_estadia_v1() from public, anon, authenticated;
create trigger reserva_estadias_antes_de_bloqueo
before insert or update of cabana_id,fecha_ingreso,fecha_salida,tipo_estadia,estado_estadia
on public.reserva_estadias for each row execute function private.haiku_esperas_serializar_estadia_v1();

create function private.haiku_calendario_apartar_v1(
  p_cabana smallint, p_desde date, p_hasta date, p_tipo text, p_motivo text,
  p_nombre text, p_apellido text, p_correo text, p_telefono text, p_minutos integer
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_cabana_id uuid;
  v_motivo text := nullif(btrim(p_motivo),'');
  v_vence timestamptz;
  v_usuario uuid := auth.uid();
  v_desde timestamptz := p_desde::timestamp at time zone 'America/Santiago';
  v_hasta timestamptz := p_hasta::timestamp at time zone 'America/Santiago';
begin
  if v_usuario is null or not private.haiku_usuario_activo()
    or not private.haiku_tiene_permiso('cabanas.bloquear')
    or not private.haiku_tiene_permiso('cabanas.ver') then
    raise exception 'Sin permiso para bloquear cabañas' using errcode='42501';
  end if;
  if p_tipo is null or p_tipo not in ('tentativa','manual','fuera_servicio') then
    raise exception 'Elige un tipo de bloqueo válido';
  end if;
  if p_desde is null or p_hasta is null or not isfinite(p_desde) or not isfinite(p_hasta)
    or p_hasta <= p_desde then
    raise exception 'La salida debe ser posterior al ingreso';
  end if;
  if p_tipo = 'tentativa' then
    if not private.haiku_tiene_permiso('reservas.crear') or not private.haiku_tiene_permiso('reservas.ver') then
      raise exception 'Sin permiso para crear reservas tentativas' using errcode='42501';
    end if;
    if p_minutos is null or p_minutos <= 0 then raise exception 'Indica una espera positiva'; end if;
    if coalesce(length(btrim(p_nombre)),0) not between 1 and 100
      or coalesce(length(btrim(p_apellido)),0) not between 1 and 100
      or coalesce(length(btrim(p_correo)),0) not between 3 and 254
      or btrim(p_correo) !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
      or coalesce(length(btrim(p_telefono)),0) not between 3 and 40
      or p_telefono !~ '[0-9]' then raise exception 'Revisa los datos de contacto'; end if;
    if v_hasta <= now() then raise exception 'La fecha de salida ya pasó'; end if;
  elsif v_motivo is null or length(v_motivo)>300 then
    raise exception 'Indica el motivo (máximo 300 caracteres)';
  end if;
  select id into v_cabana_id from public.cabanas where activa and numero=p_cabana;
  if v_cabana_id is null then raise exception 'Cabaña no disponible'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_cabana_id::text, 0));
  if exists (
    select 1 from public.bloqueos_cabana b
    where b.cabana_id = v_cabana_id and b.estado='activo'
      and b.desde < v_hasta and (b.hasta is null or b.hasta > v_desde)
  ) or exists (
    select 1 from public.reserva_estadias e
    where e.cabana_id=v_cabana_id and e.estado_estadia not in ('cancelada','no_show') and (
      (e.tipo_estadia='alojamiento' and e.fecha_ingreso < p_hasta and e.fecha_salida > p_desde)
      or (e.tipo_estadia='fullday' and e.fullday_liberado_en is null and e.fecha_ingreso >= p_desde
          and (e.fecha_ingreso < p_hasta or (p_tipo='tentativa' and e.fecha_ingreso = p_hasta)))
    )
  ) then raise exception 'La cabaña ya tiene una reserva o un bloqueo en esas fechas'; end if;
  if p_tipo='tentativa' then
    v_vence := clock_timestamp() + make_interval(mins => p_minutos);
    v_motivo := 'Tentativa · vence ' || to_char(v_vence at time zone 'America/Santiago','DD/MM/YYYY HH24:MI');
  elsif p_tipo='fuera_servicio' then
    v_motivo := 'Fuera de servicio · ' || v_motivo;
  end if;
  insert into public.bloqueos_cabana
    (cabana_id, tipo_bloqueo, motivo, desde, hasta, estado, bloqueado_por, bloqueado_en, observaciones)
  values (v_cabana_id, p_tipo, v_motivo, v_desde, v_hasta, 'activo', v_usuario, now(), 'Calendario HAKU')
  returning id into v_id;
  if p_tipo='tentativa' then
    insert into private.haiku_esperas_calendario(bloqueo_id,vence_en,nombre,apellido,correo,telefono)
    values(v_id,v_vence,btrim(p_nombre),btrim(p_apellido),btrim(p_correo),btrim(p_telefono));
  end if;
  return jsonb_build_object('bloqueo_id', v_id, 'vence_en', v_vence);
end;
$$;

create function public.haiku_calendario_apartar_v1(
  p_cabana smallint, p_desde date, p_hasta date, p_tipo text, p_motivo text default null,
  p_nombre text default null, p_apellido text default null, p_correo text default null,
  p_telefono text default null, p_minutos integer default null
) returns jsonb language sql security invoker set search_path = '' as $$
  select private.haiku_calendario_apartar_v1(p_cabana,p_desde,p_hasta,p_tipo,p_motivo,
    p_nombre,p_apellido,p_correo,p_telefono,p_minutos);
$$;

create function private.haiku_calendario_espera_v1(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not private.haiku_usuario_activo() or
    not private.haiku_tiene_permiso('reservas.ver') or not private.haiku_tiene_permiso('cabanas.ver') then
    raise exception 'Sin permiso para consultar reservas' using errcode='42501';
  end if;
  return (select to_jsonb(e) || jsonb_build_object('cabana',c.numero,
     'desde',(b.desde at time zone 'America/Santiago')::date,
     'hasta',(b.hasta at time zone 'America/Santiago')::date)
     from private.haiku_esperas_calendario e join public.bloqueos_cabana b on b.id=e.bloqueo_id
     join public.cabanas c on b.cabana_id=c.id
     where e.bloqueo_id=p_id and b.tipo_bloqueo='tentativa' and b.estado='activo' and e.vence_en>now());
end;
$$;
create function public.haiku_calendario_espera_v1(p_id uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select private.haiku_calendario_espera_v1(p_id);
$$;
revoke all on function private.haiku_calendario_espera_v1(uuid), public.haiku_calendario_espera_v1(uuid),
  private.haiku_calendario_apartar_v1(smallint,date,date,text,text,text,text,text,text,integer),
  public.haiku_calendario_apartar_v1(smallint,date,date,text,text,text,text,text,text,integer)
  from public,anon,authenticated;
grant execute on function private.haiku_calendario_espera_v1(uuid), public.haiku_calendario_espera_v1(uuid),
  private.haiku_calendario_apartar_v1(smallint,date,date,text,text,text,text,text,text,integer),
  public.haiku_calendario_apartar_v1(smallint,date,date,text,text,text,text,text,text,integer)
  to authenticated;

-- Solo las tentativas creadas aquí tienen fila de vencimiento. Nunca liberar bloqueos normales.
create function private.haiku_calendario_vencer_v1()
returns void language plpgsql security invoker set search_path = '' as $$
begin
  update public.bloqueos_cabana b set estado='liberado', liberado_en=clock_timestamp(), liberado_por=null
    from private.haiku_esperas_calendario e
    where b.id=e.bloqueo_id and b.tipo_bloqueo='tentativa' and b.estado='activo' and e.vence_en<=now();
  delete from private.haiku_esperas_calendario e using public.bloqueos_cabana b
    where b.id=e.bloqueo_id and b.estado<>'activo';
end;
$$;
revoke all on function private.haiku_calendario_vencer_v1() from public,anon,authenticated;
select cron.schedule('haiku_calendario_vencer_v1','15 seconds','select private.haiku_calendario_vencer_v1()');
