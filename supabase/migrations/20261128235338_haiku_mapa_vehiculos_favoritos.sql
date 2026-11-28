begin;

create table private.haiku_mapa_vehiculos_favoritos (
    id uuid primary key,
    clase text not null check (clase in ('frecuente', 'referencia')),
    nombre text not null check (char_length(nombre) between 1 and 80),
    tipo text not null check (tipo in
        ('Sedán','Hatchback','SUV','Camioneta','Station wagon','Van','Furgón','Minibús','Moto','Otro')),
    patente text,
    modelo text not null check (char_length(modelo) <= 120),
    color text not null check (char_length(color) <= 80),
    nota text not null check (char_length(nota) <= 500),
    usuario_id uuid references public.usuarios(id) on delete cascade,
    revision integer not null default 1 check (revision > 0),
    check (
        (clase = 'frecuente' and usuario_id is null and patente is not null and patente ~ '^[A-Z0-9]{3,12}$')
        or (clase = 'referencia' and usuario_id is not null and patente is null)
    )
);

create unique index haiku_mapa_favoritos_patente
    on private.haiku_mapa_vehiculos_favoritos(patente) where clase = 'frecuente';
alter table private.haiku_mapa_vehiculos_favoritos enable row level security;
revoke all on private.haiku_mapa_vehiculos_favoritos from public, anon, authenticated;

create function private.haiku_mapa_vehiculos_favoritos_v1(
    p_accion text, p_id uuid, p_revision integer, p_datos jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
    v_usuario uuid := auth.uid();
    v_clase text := p_datos->>'clase';
    v_nombre text := nullif(btrim(p_datos->>'nombre'), '');
    v_tipo text := p_datos->>'tipo';
    v_patente text;
    v_modelo text := btrim(coalesce(p_datos->>'modelo', ''));
    v_color text := btrim(coalesce(p_datos->>'color', ''));
    v_nota text := btrim(coalesce(p_datos->>'nota', ''));
    v_favorito private.haiku_mapa_vehiculos_favoritos;
    v_lista jsonb;
begin
    if v_usuario is null or private.haiku_mapa_permiso_v1('vehiculo', true) is not true then
        raise exception 'Tu usuario no tiene acceso a los vehículos favoritos.' using errcode = '42501';
    end if;

    if p_accion = 'listar' then
        select coalesce(jsonb_agg(to_jsonb(f) - 'usuario_id' order by lower(f.nombre), f.id), '[]')
        into v_lista
        from private.haiku_mapa_vehiculos_favoritos f
        where f.usuario_id is null or f.usuario_id = v_usuario;
        return v_lista;
    end if;

    if p_id is null or p_revision is null or p_revision < 0
        or p_accion is null or p_accion not in ('guardar', 'quitar') then
        raise exception 'El cambio del favorito no es válido.' using errcode = '22023';
    end if;

    if p_accion = 'quitar' then
        delete from private.haiku_mapa_vehiculos_favoritos f
        where f.id = p_id and f.revision = p_revision
            and (f.usuario_id is null or f.usuario_id = v_usuario);
        if not found then
            raise exception 'El favorito cambió. Vuelve a abrir la lista.' using errcode = '40001';
        end if;
        return '{}'::jsonb;
    end if;

    if jsonb_typeof(p_datos) is distinct from 'object' or octet_length(p_datos::text) > 6000
        or v_clase is null or v_clase not in ('frecuente', 'referencia')
        or v_nombre is null or v_tipo is null then
        raise exception 'Completa el nombre y el tipo de vehículo.' using errcode = '22023';
    end if;
    if v_clase = 'frecuente' then
        v_patente := private.haiku_patente_vehiculo_v1(p_datos->>'patente');
        if coalesce(v_patente, '') !~ '^[A-Z0-9]{3,12}$' then
            raise exception 'Escribe una patente válida para el vehículo frecuente.' using errcode = '22023';
        end if;
    end if;

    if p_revision = 0 then
        insert into private.haiku_mapa_vehiculos_favoritos
            (id, clase, nombre, tipo, patente, modelo, color, nota, usuario_id)
        values (p_id, v_clase, v_nombre, v_tipo, v_patente, v_modelo, v_color, v_nota,
            case when v_clase = 'referencia' then v_usuario end)
        on conflict (id) do nothing
        returning * into v_favorito;
    else
        update private.haiku_mapa_vehiculos_favoritos f
        set nombre = v_nombre, tipo = v_tipo, patente = v_patente, modelo = v_modelo,
            color = v_color, nota = v_nota, revision = f.revision + 1
        where f.id = p_id and f.clase = v_clase and f.revision = p_revision
            and (f.usuario_id is null or f.usuario_id = v_usuario)
        returning * into v_favorito;
    end if;

    if v_favorito.id is null then
        -- Acepta el mismo guardado si el cliente perdió la respuesta.
        select * into v_favorito
        from private.haiku_mapa_vehiculos_favoritos f
        where f.id = p_id and f.revision = p_revision + 1
            and (f.usuario_id is null or f.usuario_id = v_usuario)
            and row(f.clase,f.nombre,f.tipo,f.patente,f.modelo,f.color,f.nota)
                is not distinct from row(v_clase,v_nombre,v_tipo,v_patente,v_modelo,v_color,v_nota);
        if not found then
            raise exception 'El favorito cambió. Vuelve a abrir la lista.' using errcode = '40001';
        end if;
    end if;

    return to_jsonb(v_favorito) - 'usuario_id';
exception
    when unique_violation then
        raise exception 'Esta patente ya está guardada entre los vehículos frecuentes.' using errcode = '23505';
    when check_violation then
        raise exception 'Revisa el tipo de vehículo y el largo de los campos.' using errcode = '22023';
end
$$;

create function public.haiku_mapa_vehiculos_favoritos_v1(
    p_accion text default 'listar', p_id uuid default null, p_revision integer default 0,
    p_datos jsonb default '{}'::jsonb
) returns jsonb language sql security invoker set search_path = '' as $$
    select private.haiku_mapa_vehiculos_favoritos_v1(p_accion, p_id, p_revision, p_datos);
$$;
revoke all on function private.haiku_mapa_vehiculos_favoritos_v1(text,uuid,integer,jsonb),
    public.haiku_mapa_vehiculos_favoritos_v1(text,uuid,integer,jsonb) from public, anon, authenticated;
grant execute on function private.haiku_mapa_vehiculos_favoritos_v1(text,uuid,integer,jsonb),
    public.haiku_mapa_vehiculos_favoritos_v1(text,uuid,integer,jsonb) to authenticated;

commit;
