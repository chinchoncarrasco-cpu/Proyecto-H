begin;

update private.haiku_inventario_articulos as a
set descripcion = nombres.descripcion
from (values
  ('AB02','Bálsamo (acondicionador)'),
  ('MC12','Tabla de picar de madera'),
  ('REC01','Kit de asado (conjunto)')
) as nombres(codigo,descripcion)
where a.codigo=nombres.codigo;

insert into private.haiku_inventario_articulos (codigo,descripcion,categoria,stock_minimo) values
  ('REC19','Tenedor grande para asado','Menaje cabañas',0),
  ('REC20','Cuchillo grande para asado','Menaje cabañas',0),
  ('REC21','Pinzas para carne','Menaje cabañas',0),
  ('REC22','Brocheta metálica para anticuchos','Menaje cabañas',0)
on conflict (codigo) do nothing;

-- The inventory sector is for display. The source category still controls laundry operations.
create function private.haiku_inventario_sector_v1(p_codigo text,p_categoria text)
returns text language sql immutable set search_path='' as $$
  select case
    when p_codigo in ('REC06','REC07','REC08','IC04','IC10','IC11','IC12') then 'Cortesías'
    when p_codigo in ('LEN01','LEN02','LEN03','LEN06','LEN07','LEN30','LEN31','LEN32',
                      'MC07','MC12','REC01','REC02','REC05','REC17','REC19','REC20','REC21','REC22',
                      'EL01','EL03') then 'Préstamos'
    when p_codigo in ('REC12','REC13','LEN22','LEN23','LEN24','LEN25','LEN26','LEN27','LEN28','LEN29')
      then 'Personal'
    when p_codigo in ('PL06','PL07','PL08','PL31','PL32') then 'Lavandería y lencería'
    when p_codigo in ('MC46','MC47','MC51','PL36','PL37','PL38','PL39') then 'Mantención y equipamiento'
    when p_codigo='PL12' then 'Recepción y oficina'
    when p_categoria='Amenities de baño' then 'Amenities'
    when p_categoria='Productos de limpieza' then 'Limpieza y reposición'
    when p_categoria='Lencería' then 'Lavandería y lencería'
    when p_categoria in ('Menaje cabañas','Electrodomésticos') then 'Menaje de cabañas'
    when p_categoria='Insumos comestibles / cabañas' then 'Alimentos y bebidas'
    when p_categoria='Mantención' then 'Mantención y equipamiento'
    else p_categoria
  end
$$;

create function private.haiku_inventario_orden_sectores_v1()
returns text[] language sql immutable set search_path='' as $$
  select array['Cortesías','Préstamos','Amenities','Limpieza y reposición','Lavandería y lencería',
    'Menaje de cabañas','Alimentos y bebidas','Mantención y equipamiento','Recepción y oficina','Personal']
$$;

revoke all on function private.haiku_inventario_sector_v1(text,text),
  private.haiku_inventario_orden_sectores_v1() from public,anon,authenticated;

create or replace function private.haiku_inventario_leer_v1(p_vista text,p_filtros jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  datos jsonb;
  pagina integer := greatest(coalesce((p_filtros->>'pagina')::integer,0),0);
  limite integer := least(greatest(coalesce((p_filtros->>'limite')::integer,25),1),100);
  busqueda text := translate(lower(btrim(coalesce(p_filtros->>'busqueda',''))),'áéíóúüñ','aeiouun');
  desde date := nullif(p_filtros->>'desde','')::date;
  hasta date := nullif(p_filtros->>'hasta','')::date;
begin
  if auth.uid() is null or not coalesce(private.haiku_usuario_activo(),false)
     or not coalesce(private.haiku_tiene_permiso('inventario.ver'),false) then
    raise exception using errcode='42501',message='No tienes acceso a Inventario.';
  end if;

  if p_vista in ('existencias','exportar') then
    select jsonb_build_object(
      'sectores',private.haiku_inventario_orden_sectores_v1(),
      'categorias',(select jsonb_agg(c.nombre order by c.orden) from private.haiku_inventario_categorias c),
      'articulos',coalesce(jsonb_agg(jsonb_build_object(
        'codigo',a.codigo,'descripcion',a.descripcion,'categoria',a.categoria,
        'sector',private.haiku_inventario_sector_v1(a.codigo,a.categoria),
        'stock_minimo',a.stock_minimo,'stock',a.stock,'entradas',a.entradas,'salidas',a.salidas,
        'estado',case when a.stock=0 then 'Agotado' when a.stock<a.stock_minimo then 'Crítico' else 'Disponible' end
      ) order by c.orden,a.codigo),'[]'::jsonb),
      'ultimo_movimiento',(select max(m.fecha) from private.haiku_inventario_movimientos m),
      'puede_gestionar',coalesce(private.haiku_tiene_permiso('inventario.gestionar'),false)
    ) into datos
    from private.haiku_inventario_articulos a
    join private.haiku_inventario_categorias c on c.nombre=a.categoria
    where a.retirado_en is null;
    if p_vista='existencias' then return datos; end if;
  elsif p_vista is distinct from 'movimientos' then
    raise exception using errcode='22023',message='Vista de inventario no válida.';
  end if;

  if p_vista='exportar' then
    return datos || jsonb_build_object('movimientos',coalesce((
      select jsonb_agg(jsonb_build_object(
        'codigo',m.codigo,'descripcion',a.descripcion,'categoria',a.categoria,
        'tipo',m.tipo,'cantidad',m.cantidad,'fecha',m.fecha,'comentario',m.comentario,'responsable',m.responsable
      ) order by m.fecha,m.creado_en,m.id)
      from private.haiku_inventario_movimientos m join private.haiku_inventario_articulos a using(codigo)
    ),'[]'::jsonb));
  end if;

  select jsonb_build_object(
    'movimientos',coalesce(jsonb_agg(to_jsonb(fila) - 'creado_en' - 'total' order by fecha desc,creado_en desc,id desc),'[]'::jsonb),
    'total',coalesce(max(fila.total),0)
  ) into datos
  from (
    select m.id,m.codigo,a.descripcion,a.categoria,m.tipo,m.cantidad,m.fecha,m.comentario,m.responsable,m.creado_en,
      count(*) over () as total
    from private.haiku_inventario_movimientos m join private.haiku_inventario_articulos a using(codigo)
    where (nullif(p_filtros->>'codigo','') is null or m.codigo=p_filtros->>'codigo')
      and (nullif(p_filtros->>'tipo','') is null or m.tipo=p_filtros->>'tipo')
      and (desde is null or m.fecha>=desde) and (hasta is null or m.fecha<=hasta)
      and (busqueda='' or strpos(translate(lower(m.codigo || ' ' || a.descripcion),'áéíóúüñ','aeiouun'),busqueda)>0)
    order by m.fecha desc,m.creado_en desc,m.id desc
    limit limite offset (pagina::bigint * limite)
  ) fila;
  return datos;
end;
$$;

create or replace function private.haiku_stock_leer(p_vista text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare lugares text[];
begin
  if auth.uid() is null or not coalesce(private.haiku_usuario_activo(),false)
     or not coalesce(private.haiku_tiene_permiso('inventario.ver'),false) then
    raise exception 'No tienes acceso a Inventario.' using errcode='42501';
  end if;

  if p_vista='recepcion' then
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
