begin;

create function private.haiku_stock_entregas_naifi()
returns jsonb language sql stable set search_path='' as $$
  with entregas as (
    select m.id,m.codigo,m.origen,m.destino,m.cantidad,m.motivo,m.referencia_externa,
      m.creado_en,m.fecha_movimiento,m.responsable,a.descripcion
    from private.haiku_stock_traslados m
    join private.haiku_inventario_articulos a using(codigo)
    where m.accion='salida' and m.origen is not null and m.destino is null
      and lower(m.referencia_externa)=lower('Bodega de la Sra. Naifi')
  )
  select jsonb_build_object(
    'articulos',coalesce((
      select jsonb_agg(to_jsonb(a) order by a.descripcion,a.codigo)
      from (
        select codigo,descripcion,sum(cantidad) as cantidad
        from entregas group by codigo,descripcion
      ) a
    ),'[]'::jsonb),
    'historial',coalesce((
      select jsonb_agg(to_jsonb(m) order by m.id desc)
      from (select * from entregas order by id desc limit 40) m
    ),'[]'::jsonb)
  )
$$;

revoke all on function private.haiku_stock_entregas_naifi() from public,anon,authenticated;

create or replace function private.haiku_stock_leer(p_vista text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare lugares text[];
begin
  if auth.uid() is null or not coalesce(private.haiku_usuario_activo(),false)
     or not coalesce(private.haiku_tiene_permiso('inventario.ver'),false) then
    raise exception 'No tienes acceso a Inventario.' using errcode='42501';
  end if;

  if p_vista='bodega_naifi' then
    return private.haiku_stock_entregas_naifi();
  elsif p_vista='recepcion' then
    lugares := array['recepcion'];
  elsif p_vista='lavanderia' then
    lugares := array['bodega','limpia','sucia','lavadora1','lavadora2','lavadora3','secando'];
  elsif p_vista ~ '^cab:[0-9]{1,2}$' then
    lugares := array[p_vista];
  elsif p_vista is distinct from 'todo' then
    raise exception 'Vista de stock no válida.' using errcode='22023';
  end if;

  if lugares is not null then
    return jsonb_build_object(
      'saldos',coalesce((
        select jsonb_agg(jsonb_build_object('ubicacion',s.ubicacion,'codigo',s.codigo,'cantidad',s.cantidad,'descripcion',a.descripcion)
                         order by s.ubicacion,a.descripcion)
        from private.haiku_stock_ubicacion s join private.haiku_inventario_articulos a using(codigo)
        where s.ubicacion=any(lugares) and a.retirado_en is null
      ),'[]'::jsonb)
    );
  end if;

  return jsonb_build_object(
    'puede_gestionar',coalesce(private.haiku_tiene_permiso('inventario.gestionar'),false),
    'sectores',private.haiku_inventario_orden_sectores_v1(),
    'entregas_naifi',private.haiku_stock_entregas_naifi(),
    'articulos',(select jsonb_agg(jsonb_build_object('codigo',codigo,'descripcion',descripcion,'categoria',categoria,
      'sector',private.haiku_inventario_sector_v1(codigo,categoria))
      order by categoria,descripcion) from private.haiku_inventario_articulos where retirado_en is null),
    'saldos',coalesce((select jsonb_agg(to_jsonb(s) order by s.ubicacion,s.codigo)
      from private.haiku_stock_ubicacion s join private.haiku_inventario_articulos a using(codigo) where a.retirado_en is null),'[]'::jsonb),
    'cabanas',coalesce((select jsonb_agg(numero order by numero) from public.cabanas where activa),'[]'::jsonb),
    'prestamos',coalesce((select jsonb_agg(jsonb_build_object('ubicacion','estadia:'||e.id,'cabana',c.numero,
      'salida',e.fecha_salida) order by e.fecha_salida,c.numero)
      from public.reserva_estadias e join public.cabanas c on c.id=e.cabana_id
      where exists (select 1 from private.haiku_stock_ubicacion s where s.ubicacion='estadia:'||e.id and s.cantidad>0)),'[]'::jsonb),
    'historial',coalesce((select jsonb_agg(to_jsonb(m) - 'autor' order by m.id desc)
      from (select * from private.haiku_stock_traslados order by id desc limit 40) m),'[]'::jsonb)
  );
end $$;

commit;
