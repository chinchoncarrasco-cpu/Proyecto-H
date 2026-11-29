begin;

-- Los movimientos se guardan por estadía, con hora y autor. Un paseo no edita
-- el estado de la reserva ni los vehículos o puestos del mapa.
create table private.haiku_mapa_movimientos (
    operacion uuid primary key,
    estadia_id uuid not null references public.reserva_estadias(id) on delete cascade,
    revision integer not null check (revision > 0),
    accion text not null check (accion in ('llegada', 'entrada', 'salida')),
    medio text not null check (medio in ('pie', 'bici')),
    registrado_en timestamptz not null default clock_timestamp(),
    registrado_por uuid not null,
    unique (estadia_id, revision),
    check (accion <> 'llegada' or revision = 1)
);
alter table private.haiku_mapa_movimientos enable row level security;
revoke all on private.haiku_mapa_movimientos from public, anon, authenticated;

create function private.haiku_mapa_movilidad_vigente_v1(e public.reserva_estadias, p_fecha date)
returns boolean language sql immutable security invoker set search_path = '' as $$
    select e.checkout_realizado_en is null and e.fullday_liberado_en is null and (
        (e.estado_estadia = 'hospedada' and p_fecha between e.fecha_ingreso and e.fecha_salida)
        or (e.estado_estadia in ('pendiente', 'confirmada') and e.fecha_ingreso = p_fecha)
    )
$$;

create function private.haiku_mapa_movilidad_estadia_v1(p_estadia uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
    select jsonb_build_object(
        'revision', m.revision, 'accion', m.accion, 'medio', m.medio,
        'llegada_medio', (select l.medio from private.haiku_mapa_movimientos l
            where l.estadia_id = m.estadia_id and l.revision = 1 and l.accion = 'llegada'),
        'ultima_entrada', (select a.registrado_en from private.haiku_mapa_movimientos a
            where a.estadia_id = m.estadia_id and a.accion in ('llegada', 'entrada') order by a.revision desc limit 1),
        'ultima_salida', (select s.registrado_en from private.haiku_mapa_movimientos s
            where s.estadia_id = m.estadia_id and s.accion = 'salida' order by s.revision desc limit 1)
    )
    from private.haiku_mapa_movimientos m
    where m.estadia_id = p_estadia order by m.revision desc limit 1
$$;

create function private.haiku_mapa_movilidad_dia_v1(p_cabanas jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
    v_fecha date := (now() at time zone 'America/Santiago')::date;
    v_resultado jsonb;
begin
    if private.haiku_mapa_permiso_v1('persona', false) is not true
        or private.haiku_tiene_permiso('reservas.ver') is not true then return '{}'::jsonb; end if;

    select coalesce(jsonb_object_agg(e.id,
        coalesce(private.haiku_mapa_movilidad_estadia_v1(e.id), '{"revision":0}'::jsonb)), '{}'::jsonb)
    into v_resultado
    from public.reserva_estadias e
    where private.haiku_mapa_movilidad_vigente_v1(e, v_fecha)
      and e.id in (
          select nullif(cabana->>campo, '')::uuid
          from jsonb_array_elements(p_cabanas) cabana
          cross join unnest(array['ingreso_estadia_id', 'continua_estadia_id', 'fullday_estadia_id', 'salida_estadia_id']) campo
      );
    return v_resultado;
end
$$;

create function private.haiku_mapa_registrar_movilidad_v1(
    p_estadia uuid, p_numero integer, p_accion text, p_medio text, p_revision integer, p_operacion uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
    v_actor uuid := auth.uid();
    v_fecha date := (now() at time zone 'America/Santiago')::date;
    v_estadia public.reserva_estadias;
    v_registro private.haiku_mapa_movimientos;
    v_revision integer;
begin
    if private.haiku_mapa_permiso_v1('persona', true) is not true
        or private.haiku_tiene_permiso('reservas.ver') is not true then
        raise exception 'Tu usuario no puede registrar entradas o salidas.' using errcode = '42501';
    end if;
    if p_estadia is null or p_numero is null or p_numero not between 1 and 11 or
        p_accion is null or p_accion not in ('llegada', 'entrada', 'salida') or
        p_medio is null or p_medio not in ('pie', 'bici') or p_revision is null or p_revision < 0 or p_operacion is null then
        raise exception 'Elige cómo se trasladan los huéspedes.' using errcode = '22023';
    end if;

    -- La fila de la estadía serializa movimientos simultáneos y cambios de check-out.
    select e.* into v_estadia from public.reserva_estadias e
    join public.cabanas c on c.id = e.cabana_id and c.numero = p_numero
    where e.id = p_estadia for no key update of e;
    if not found then
        raise exception 'La estadía cambió de cabaña. Actualiza el mapa.' using errcode = '40001';
    end if;
    select * into v_registro from private.haiku_mapa_movimientos where operacion = p_operacion;
    if found then
        if v_registro.registrado_por <> v_actor or v_registro.estadia_id <> p_estadia or
            v_registro.accion <> p_accion or v_registro.medio <> p_medio or v_registro.revision - 1 <> p_revision then
            raise exception 'El identificador del movimiento ya se usó.' using errcode = '22023';
        end if;
        return private.haiku_mapa_movilidad_estadia_v1(p_estadia);
    end if;
    if private.haiku_mapa_movilidad_vigente_v1(v_estadia, v_fecha) is not true then
        raise exception 'La estadía ya no está disponible para registrar movimientos.' using errcode = '40001';
    end if;

    select revision into v_revision from private.haiku_mapa_movimientos
    where estadia_id = p_estadia order by revision desc limit 1;
    v_revision := coalesce(v_revision, 0);
    if v_revision <> p_revision or (p_accion = 'llegada' and v_revision <> 0) then
        raise exception 'Ya hay otro movimiento registrado. Revisa el estado actualizado.' using errcode = '40001';
    end if;

    insert into private.haiku_mapa_movimientos(operacion, estadia_id, revision, accion, medio, registrado_por)
    values (p_operacion, p_estadia, v_revision + 1, p_accion, p_medio, v_actor);
    return private.haiku_mapa_movilidad_estadia_v1(p_estadia);
end
$$;

create function public.haiku_mapa_registrar_movilidad_v1(
    p_estadia uuid, p_numero integer, p_accion text, p_medio text, p_revision integer, p_operacion uuid)
returns jsonb language sql security invoker set search_path = '' as $$
    select private.haiku_mapa_registrar_movilidad_v1(p_estadia, p_numero, p_accion, p_medio, p_revision, p_operacion)
$$;

revoke all on function private.haiku_mapa_movilidad_vigente_v1(public.reserva_estadias, date),
    private.haiku_mapa_movilidad_estadia_v1(uuid),
    private.haiku_mapa_movilidad_dia_v1(jsonb),
    private.haiku_mapa_registrar_movilidad_v1(uuid, integer, text, text, integer, uuid),
    public.haiku_mapa_registrar_movilidad_v1(uuid, integer, text, text, integer, uuid) from public, anon, authenticated;
grant execute on function private.haiku_mapa_movilidad_dia_v1(jsonb),
    private.haiku_mapa_registrar_movilidad_v1(uuid, integer, text, text, integer, uuid),
    public.haiku_mapa_registrar_movilidad_v1(uuid, integer, text, text, integer, uuid) to authenticated;

-- Se incorpora a la misma consulta que trae las cabañas para evitar una carga adicional.
do $$
declare
    original text := pg_get_functiondef('public.haiku_mapa_dia_v1()'::regprocedure);
    punto constant text := $sql$'cabanas', v_cabanas,$sql$;
begin
    if strpos(original, punto) = 0 then
        raise exception 'No se encontró la lectura de cabañas del mapa.';
    end if;
    execute replace(original, punto, punto || $sql$
        'movilidad', private.haiku_mapa_movilidad_dia_v1(v_cabanas),$sql$);
end
$$;

notify pgrst, 'reload schema';
commit;
