begin;

insert into private.haiku_inventario_categorias (nombre, orden)
values ('Recepción y oficina', 8) on conflict do nothing;

insert into private.haiku_inventario_articulos (codigo, descripcion, categoria, stock_minimo) values
  ('LEN30','Batas','Lencería',0),
  ('LEN31','Toallas turquesas','Lencería',0),
  ('LEN32','Toallas azules','Lencería',0),
  ('REC01','Artículos de asado','Menaje cabañas',0),
  ('REC02','Pailas','Menaje cabañas',0),
  ('REC03','Pilas para calefont','Mantención',0),
  ('REC04','Pilas para TV','Mantención',0),
  ('REC05','Juegos de mesa','Recepción y oficina',0),
  ('REC06','Pan','Insumos comestibles / cabañas',0),
  ('REC07','Queque','Insumos comestibles / cabañas',0),
  ('REC08','Huevos','Insumos comestibles / cabañas',0),
  ('REC09','Rollos de impresora','Recepción y oficina',0),
  ('REC10','Papel de impresora','Recepción y oficina',0),
  ('REC11','Tinta para impresora','Recepción y oficina',0),
  ('REC12','Café personal','Recepción y oficina',0),
  ('REC13','Azúcar personal','Recepción y oficina',0),
  ('REC14','Plumones','Recepción y oficina',0),
  ('REC15','Lápices','Recepción y oficina',0),
  ('REC16','Corrector','Recepción y oficina',0),
  ('REC17','Sacacorchos','Menaje cabañas',0),
  ('REC18','Sobres','Recepción y oficina',0)
on conflict (codigo) do nothing;

create table private.haiku_stock_ubicacion (
  codigo text not null references private.haiku_inventario_articulos,
  ubicacion text not null,
  cantidad bigint not null default 0 check (cantidad >= 0),
  primary key (codigo, ubicacion)
);

create table private.haiku_stock_operaciones (
  solicitud uuid primary key,
  autor uuid not null,
  accion text not null,
  datos jsonb not null
);

create table private.haiku_stock_traslados (
  id bigint generated always as identity primary key,
  codigo text not null references private.haiku_inventario_articulos,
  origen text,
  destino text,
  cantidad bigint not null check (cantidad >= 0),
  motivo text not null,
  autor uuid,
  creado_en timestamptz not null default now()
);

create table private.haiku_stock_prestamos (
  estadia_id uuid not null references public.prestamos_estadia(estadia_id) on delete cascade,
  item text not null,
  codigo text not null references private.haiku_inventario_articulos,
  base_cantidad integer not null,
  base_devueltos integer not null,
  cantidad integer not null,
  devueltos integer not null,
  primary key (estadia_id,item)
);

alter table private.haiku_stock_ubicacion enable row level security;
alter table private.haiku_stock_operaciones enable row level security;
alter table private.haiku_stock_traslados enable row level security;
alter table private.haiku_stock_prestamos enable row level security;
revoke all on private.haiku_stock_ubicacion,private.haiku_stock_operaciones,
  private.haiku_stock_traslados,private.haiku_stock_prestamos from public,anon,authenticated;

insert into private.haiku_stock_ubicacion (codigo,ubicacion,cantidad)
select codigo,'sin_ubicar',stock from private.haiku_inventario_articulos where stock>0;

create function private.haiku_stock_ajustar(p_codigo text,p_lugar text,p_variacion bigint)
returns void language plpgsql set search_path='' as $$
begin
  insert into private.haiku_stock_ubicacion (codigo,ubicacion) values (p_codigo,p_lugar) on conflict do nothing;
  update private.haiku_stock_ubicacion set cantidad=cantidad+p_variacion
  where codigo=p_codigo and ubicacion=p_lugar and cantidad+p_variacion>=0;
  if not found then
    raise exception 'No hay stock suficiente de % en el origen. Revisa las existencias por lugar.',
      (select descripcion from private.haiku_inventario_articulos where codigo=p_codigo) using errcode='P0001';
  end if;
end $$;

create function private.haiku_stock_mover(p_codigo text,p_origen text,p_destino text,p_cantidad bigint,p_motivo text)
returns void language plpgsql set search_path='' as $$
begin
  if p_origen is not null then perform private.haiku_stock_ajustar(p_codigo,p_origen,-p_cantidad); end if;
  if p_destino is not null then perform private.haiku_stock_ajustar(p_codigo,p_destino,p_cantidad); end if;
  insert into private.haiku_stock_traslados (codigo,origen,destino,cantidad,motivo,autor)
  values (p_codigo,p_origen,p_destino,p_cantidad,p_motivo,auth.uid());
end $$;

-- The v1 catalog keeps its all-location totals. Older clients use the unassigned balance.
create function private.haiku_stock_cambio_catalogo() returns trigger
language plpgsql set search_path='' as $$
declare delta bigint := new.stock - case when tg_op='UPDATE' then old.stock else 0 end;
begin
  if tg_op='UPDATE' and old.retirado_en is null and new.retirado_en is not null and
     exists (select 1 from private.haiku_stock_ubicacion where codigo=new.codigo and ubicacion<>'sin_ubicar' and cantidad>0) then
    raise exception 'El artículo tiene unidades asignadas. Revisa su stock por lugar antes de quitarlo.' using errcode='P0001';
  end if;
  if delta<>0 then perform private.haiku_stock_ajustar(new.codigo,'sin_ubicar',delta); end if;
  return new;
end $$;

create trigger haiku_stock_cambio_catalogo
after insert or update of entradas,salidas,retirado_en on private.haiku_inventario_articulos
for each row execute function private.haiku_stock_cambio_catalogo();

create function private.haiku_stock_es_lugar(p_lugar text)
returns boolean language sql stable set search_path='' as $$
  select coalesce(p_lugar in ('recepcion','bodega','limpia','sucia','lavadora1','lavadora2','lavadora3','secando','sin_ubicar')
    or exists(select 1 from public.cabanas c where 'cab:'||c.numero::text=p_lugar and c.activa),false)
$$;

create function private.haiku_stock_leer(p_vista text)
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
    'articulos',(select jsonb_agg(jsonb_build_object('codigo',codigo,'descripcion',descripcion,'categoria',categoria)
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

create function private.haiku_stock_guardar(p_accion text,p_datos jsonb,p_solicitud uuid)
returns void language plpgsql security definer set search_path='' as $$
declare
  usuario uuid := auth.uid();
  origen text := p_datos->>'origen';
  destino text := p_datos->>'destino';
  lineas jsonb := p_datos->'articulos';
  motivo text := left(btrim(coalesce(p_datos->>'nota','')),250);
  previa private.haiku_stock_operaciones%rowtype;
  linea record;
  articulo private.haiku_inventario_articulos%rowtype;
  actual bigint;
  delta bigint;
  sin_ubicar bigint;
  asignadas bigint;
  maquinas constant text[] := array['lavadora1','lavadora2','lavadora3'];
begin
  if usuario is null or not coalesce(private.haiku_usuario_activo(),false)
     or not coalesce(private.haiku_tiene_permiso('inventario.ver'),false)
     or not coalesce(private.haiku_tiene_permiso('inventario.gestionar'),false) then
    raise exception 'No tienes permiso para modificar Inventario.' using errcode='42501';
  end if;
  if p_solicitud is null or p_accion is null or p_accion not in ('traslado','conteo','entrada','salida')
     or jsonb_typeof(lineas) is distinct from 'object' or lineas='{}'::jsonb
     or (select count(*) from jsonb_object_keys(lineas))>200 then
    raise exception 'Selecciona artículos e indica sus cantidades.' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('haiku_stock:'||p_solicitud::text,0));
  select * into previa from private.haiku_stock_operaciones where solicitud=p_solicitud;
  if found then
    if previa.autor=usuario and previa.accion=p_accion and previa.datos=p_datos then return; end if;
    raise exception 'La solicitud ya se utilizó para otro cambio.' using errcode='22023';
  end if;

  if (p_accion in ('traslado','salida') and not private.haiku_stock_es_lugar(origen))
    or (p_accion in ('traslado','conteo','entrada') and not private.haiku_stock_es_lugar(destino))
    or (p_accion='traslado' and origen=destino) then
    raise exception 'Selecciona lugares de origen y destino válidos.' using errcode='22023';
  end if;
  if (origen=any(maquinas) and (p_accion<>'traslado' or destino not in ('secando','sucia')))
    or (destino=any(maquinas) and (p_accion<>'traslado' or origen<>'sucia'))
    or (destino='secando' and (p_accion<>'traslado' or not (origen=any(maquinas)))) then
    raise exception 'Carga desde ropa sucia y descarga hacia secado o ropa sucia.' using errcode='22023';
  end if;
  if (origen='secando' and (p_accion<>'traslado' or destino not in ('limpia','sucia')))
    or (origen='sucia' and p_accion='traslado' and not (destino=any(maquinas))) then
    raise exception 'Retira la ropa del secado hacia ropa limpia o sucia. La ropa sucia inicia su ciclo en una lavadora.' using errcode='22023';
  end if;
  if p_accion='conteo' and destino not in ('recepcion','bodega','limpia','sucia') and destino not like 'cab:%' then
    raise exception 'Selecciona un lugar de conteo físico.' using errcode='22023';
  end if;

  -- Serialize transfers to or from the washers, including multi-item loads.
  if origen=any(maquinas) or destino=any(maquinas) then
    perform pg_advisory_xact_lock(hashtextextended('haiku_stock:lavadoras',0));
  end if;
  if destino=any(maquinas) and exists(select 1 from private.haiku_stock_ubicacion where ubicacion=destino and cantidad>0) then
    raise exception 'La lavadora ya tiene una carga. Descárgala antes de iniciar otra.' using errcode='P0001';
  end if;

  for linea in select key as codigo,value as valor from jsonb_each_text(lineas) order by key collate "C" loop
    if linea.valor is null or linea.valor !~ '^[0-9]{1,7}$' or (p_accion<>'conteo' and linea.valor::integer=0) then
      raise exception 'Ingresa cantidades enteras válidas.' using errcode='22023';
    end if;
    select * into articulo from private.haiku_inventario_articulos
      where codigo=linea.codigo and retirado_en is null for update;
    if not found then raise exception 'El artículo ya no está disponible.' using errcode='P0001'; end if;
    if articulo.categoria<>'Lencería' and (origen in ('limpia','sucia','secando') or destino in ('limpia','sucia','secando')
      or origen=any(maquinas) or destino=any(maquinas)) then
      raise exception 'Las etapas de Lavandería están reservadas para artículos de Lencería.' using errcode='22023';
    end if;

    if p_accion='traslado' then
      perform private.haiku_stock_mover(articulo.codigo,origen,destino,linea.valor::integer,coalesce(nullif(motivo,''),'Traslado'));
      continue;
    end if;

    delta := linea.valor::integer;
    if p_accion='conteo' then
      select cantidad into actual from private.haiku_stock_ubicacion where codigo=articulo.codigo and ubicacion=destino;
      if (p_datos->'esperado'->>linea.codigo)::bigint is distinct from actual then
        raise exception 'Cambió el saldo de %. Actualiza el stock antes de guardar el conteo.',articulo.descripcion using errcode='P0001';
      end if;
      delta := delta-coalesce(actual,0);
      if actual is null and delta>0 then
        select cantidad into sin_ubicar from private.haiku_stock_ubicacion where codigo=articulo.codigo and ubicacion='sin_ubicar';
        asignadas := least(delta,coalesce(sin_ubicar,0));
        if asignadas>0 then
          perform private.haiku_stock_mover(articulo.codigo,'sin_ubicar',destino,asignadas,'Asignación por conteo');
          delta := delta-asignadas;
        end if;
      end if;
    elsif p_accion='salida' then
      delta := -delta;
    end if;

    if delta<0 then
      origen := case when p_accion='conteo' then destino else p_datos->>'origen' end;
      perform private.haiku_stock_ajustar(articulo.codigo,origen,delta);
      perform private.haiku_stock_ajustar(articulo.codigo,'sin_ubicar',-delta);
    end if;
    if delta<>0 then
      update private.haiku_inventario_articulos
        set entradas=entradas+greatest(delta,0), salidas=salidas+greatest(-delta,0) where codigo=articulo.codigo;
      insert into private.haiku_inventario_movimientos (codigo,tipo,cantidad,fecha,comentario,autor)
        values (articulo.codigo,case when delta>0 then 'entrada' else 'salida' end,abs(delta),
          (now() at time zone 'America/Santiago')::date,coalesce(nullif(motivo,''),'Stock por lugar · '||p_accion),usuario);
    end if;
    if delta>0 then
      perform private.haiku_stock_ajustar(articulo.codigo,'sin_ubicar',-delta);
      perform private.haiku_stock_ajustar(articulo.codigo,destino,delta);
    elsif delta=0 and p_accion='conteo' then
      perform private.haiku_stock_ajustar(articulo.codigo,destino,0);
    end if;
    insert into private.haiku_stock_traslados (codigo,origen,destino,cantidad,motivo,autor)
    values (articulo.codigo,case when delta<0 then origen end,case when p_accion<>'salida' then destino end,
      case when p_accion='conteo' then linea.valor::bigint else abs(delta) end,coalesce(nullif(motivo,''),initcap(p_accion)),usuario);
    origen := p_datos->>'origen';
  end loop;
  insert into private.haiku_stock_operaciones values (p_solicitud,usuario,p_accion,p_datos);
end $$;

create function private.haiku_stock_codigo_prestamo(p_item text,p_label text)
returns text language sql immutable set search_path='' as $$
  select case
    when p_item='batas' or p_label ~ '^batas?$' then 'LEN30'
    when p_item='toallas_azules' or p_label ~ '^toallas? azul(es)?$' then 'LEN32'
    when p_item='toallas_turquesas' or p_label ~ '^toallas? turque[sz]as?$' then 'LEN31'
    when p_item='toallas_mano' or p_label ~ '^toallas? (de |para )?manos?$' then 'LEN01'
    when p_item='toallas_pie' or p_label ~ '^toallas? (de |para )?pies?$' then 'LEN02'
    when p_item='toallas_cuerpo' or p_label ~ '^toallas? (de |para )?cuerpo$' then 'LEN03'
  end
$$;

create function private.haiku_stock_sincronizar_prestamos() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  anteriores jsonb := case when tg_op='INSERT' then '{}'::jsonb else old.items end;
  siguientes jsonb := case when tg_op='DELETE' then '{}'::jsonb else new.items end;
  estadia uuid := case when tg_op='DELETE' then old.estadia_id else new.estadia_id end;
  cambio record;
  previo jsonb;
  siguiente jsonb;
  prestamo private.haiku_stock_prestamos%rowtype;
  ubicacion_estadia text := 'estadia:'||estadia;
  total integer;
  devuelto integer;
  delta integer;
  delta_devuelto integer;
  recepcion_contada boolean;
begin
  for cambio in
    select * from (select k.id,coalesce(p.codigo,private.haiku_stock_codigo_prestamo(k.id,
      lower(btrim(siguientes->k.id->>'label')))) as codigo
    from (select jsonb_object_keys(anteriores||siguientes) as id) k
    left join private.haiku_stock_prestamos p on p.estadia_id=estadia and p.item=k.id
    where anteriores->k.id is distinct from siguientes->k.id) cambios
    order by codigo collate "C" nulls last,id
  loop
    if cambio.codigo is null then continue; end if;
    previo := coalesce(anteriores->cambio.id,'{}'::jsonb);
    siguiente := siguientes->cambio.id;
    perform 1 from private.haiku_inventario_articulos where codigo=cambio.codigo for update;
    select * into prestamo from private.haiku_stock_prestamos where estadia_id=estadia and private.haiku_stock_prestamos.item=cambio.id;

    if siguiente is null or siguiente->>'descartado'='true' then
      if prestamo.cantidad>prestamo.devueltos then
        perform private.haiku_stock_mover(cambio.codigo,ubicacion_estadia,
          case when tg_op='DELETE' then 'sin_ubicar' else 'recepcion' end,
          prestamo.cantidad-prestamo.devueltos,
          case when tg_op='DELETE' then 'Préstamo eliminado · revisar ubicación' else 'Corrección de préstamo' end);
      end if;
      delete from private.haiku_stock_prestamos where estadia_id=estadia and private.haiku_stock_prestamos.item=cambio.id;
      continue;
    end if;

    if prestamo.estadia_id is null then
      -- Loans made before the initial count remain in Checkout until collected.
      if siguiente->>'origen'<>'manual' then continue; end if;
      select exists(select 1 from private.haiku_stock_ubicacion
        where codigo=cambio.codigo and ubicacion='recepcion') into recepcion_contada;
      prestamo.base_cantidad := case when previo->>'descartado'='true' then 0 else coalesce((previo->>'cantidad')::integer,0) end;
      prestamo.base_devueltos := case when previo->>'descartado'='true' then 0 else coalesce((previo->>'devueltos')::integer,0) end;
      if not recepcion_contada then
        if cambio.codigo in ('LEN30','LEN32') and (siguiente->>'cantidad')::integer>prestamo.base_cantidad then
          raise exception 'Registra primero el stock de % en Recepción.',
            (select descripcion from private.haiku_inventario_articulos where codigo=cambio.codigo) using errcode='P0001';
        end if;
        continue;
      end if;
      prestamo.cantidad := 0;
      prestamo.devueltos := 0;
    end if;

    total := greatest((siguiente->>'cantidad')::integer-prestamo.base_cantidad,0);
    devuelto := least(total,greatest((siguiente->>'devueltos')::integer-prestamo.base_devueltos,0));
    delta := total-prestamo.cantidad;
    delta_devuelto := devuelto-prestamo.devueltos;
    if delta>0 then perform private.haiku_stock_mover(cambio.codigo,'recepcion',ubicacion_estadia,delta,'Entrega a huésped'); end if;
    if delta_devuelto>0 then perform private.haiku_stock_mover(cambio.codigo,ubicacion_estadia,'sucia',delta_devuelto,'Devolución de huésped'); end if;
    if delta_devuelto<0 then perform private.haiku_stock_mover(cambio.codigo,'sucia',ubicacion_estadia,-delta_devuelto,'Corrección de devolución'); end if;
    if delta<0 then perform private.haiku_stock_mover(cambio.codigo,ubicacion_estadia,'recepcion',-delta,'Corrección de préstamo'); end if;

    if prestamo.estadia_id is not null or total>0 then
      insert into private.haiku_stock_prestamos values (estadia,cambio.id,cambio.codigo,
        prestamo.base_cantidad,prestamo.base_devueltos,total,devuelto)
      on conflict (estadia_id,item) do update set cantidad=excluded.cantidad,devueltos=excluded.devueltos;
    end if;
  end loop;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;

create trigger haiku_stock_prestamos_movimiento
after insert or update of items on public.prestamos_estadia
for each row execute function private.haiku_stock_sincronizar_prestamos();

create trigger haiku_stock_prestamos_baja
before delete on public.prestamos_estadia
for each row execute function private.haiku_stock_sincronizar_prestamos();

create function public.haiku_stock_leer_v1(p_vista text default 'todo') returns jsonb
language sql stable set search_path='' as $$
  select private.haiku_stock_leer(p_vista)
$$;
create function public.haiku_stock_guardar_v1(p_accion text,p_datos jsonb,p_solicitud uuid) returns void
language sql set search_path='' as $$
  select private.haiku_stock_guardar(p_accion,p_datos,p_solicitud)
$$;

revoke all on function private.haiku_stock_ajustar(text,text,bigint),
  private.haiku_stock_mover(text,text,text,bigint,text),private.haiku_stock_cambio_catalogo(),
  private.haiku_stock_es_lugar(text),private.haiku_stock_codigo_prestamo(text,text),
  private.haiku_stock_sincronizar_prestamos(),
  private.haiku_stock_leer(text),private.haiku_stock_guardar(text,jsonb,uuid),
  public.haiku_stock_leer_v1(text),public.haiku_stock_guardar_v1(text,jsonb,uuid) from public,anon,authenticated;
grant execute on function private.haiku_stock_leer(text),private.haiku_stock_guardar(text,jsonb,uuid),
  public.haiku_stock_leer_v1(text),public.haiku_stock_guardar_v1(text,jsonb,uuid) to authenticated;

commit;
