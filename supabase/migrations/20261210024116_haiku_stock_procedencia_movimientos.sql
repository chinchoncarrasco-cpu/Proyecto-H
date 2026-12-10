begin;

alter table private.haiku_stock_traslados
  add column accion text check (accion in ('traslado','entrada','salida','conteo')),
  add column referencia_externa text check (referencia_externa is null or (length(referencia_externa) between 1 and 160
    and accion in ('entrada','salida'))),
  add column fecha_movimiento date,
  add column responsable text check (length(responsable)<=120);

create function private.haiku_stock_mover(p_codigo text,p_origen text,p_destino text,p_cantidad bigint,p_motivo text,
  p_fecha date,p_responsable text)
returns void language plpgsql set search_path='' as $$
begin
  if p_origen is not null then perform private.haiku_stock_ajustar(p_codigo,p_origen,-p_cantidad); end if;
  if p_destino is not null then perform private.haiku_stock_ajustar(p_codigo,p_destino,p_cantidad); end if;
  insert into private.haiku_stock_traslados (codigo,origen,destino,cantidad,motivo,autor,accion,fecha_movimiento,responsable)
  values (p_codigo,p_origen,p_destino,p_cantidad,p_motivo,auth.uid(),'traslado',p_fecha,p_responsable);
end $$;

create or replace function private.haiku_stock_mover(
  p_codigo text,p_origen text,p_destino text,p_cantidad bigint,p_motivo text
) returns void language sql set search_path='' as $$
  select private.haiku_stock_mover(p_codigo,p_origen,p_destino,p_cantidad,p_motivo,null,null)
$$;

revoke all on function private.haiku_stock_mover(text,text,text,bigint,text,date,text)
  from public,anon,authenticated;

create or replace function private.haiku_stock_guardar(p_accion text,p_datos jsonb,p_solicitud uuid)
returns void language plpgsql security definer set search_path='' as $$
declare
  usuario uuid := auth.uid();
  origen text := p_datos->>'origen';
  destino text := p_datos->>'destino';
  lineas jsonb := p_datos->'articulos';
  motivo text := left(btrim(coalesce(p_datos->>'nota','')),1000);
  referencia_externa text := nullif(btrim(p_datos->>'referencia_externa'),'');
  responsable text := nullif(btrim(p_datos->>'responsable'),'');
  fecha_movimiento date;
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

  if referencia_externa is not null and (p_accion not in ('entrada','salida') or length(referencia_externa)>160) then
    raise exception 'Ingresa una procedencia o destino externo válido.' using errcode='22023';
  end if;
  if length(responsable)>120 then
    raise exception 'El responsable debe tener hasta 120 caracteres.' using errcode='22023';
  end if;
  if nullif(p_datos->>'fecha','') is not null then
    fecha_movimiento := (p_datos->>'fecha')::date;
    if fecha_movimiento not between date '1900-01-01' and date '9999-12-31' then
      raise exception 'Selecciona una fecha de movimiento válida.' using errcode='22023';
    end if;
  end if;

  if (p_accion in ('traslado','salida') and not private.haiku_stock_es_lugar(origen))
    or (p_accion in ('traslado','conteo','entrada') and not private.haiku_stock_es_lugar(destino))
    or (p_accion='traslado' and origen=destino)
    or (p_accion='entrada' and origen is not null)
    or (p_accion='salida' and destino is not null) then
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
      perform private.haiku_stock_mover(articulo.codigo,origen,destino,linea.valor::integer,coalesce(nullif(motivo,''),'Traslado'),
        fecha_movimiento,responsable);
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
      insert into private.haiku_inventario_movimientos (codigo,tipo,cantidad,fecha,comentario,autor,responsable)
        values (articulo.codigo,case when delta>0 then 'entrada' else 'salida' end,abs(delta),
          coalesce(fecha_movimiento,(now() at time zone 'America/Santiago')::date),
          left(concat_ws(' · ',coalesce(nullif(motivo,''),'Stock por lugar · '||p_accion),referencia_externa),1000),usuario,responsable);
    end if;
    if delta>0 then
      perform private.haiku_stock_ajustar(articulo.codigo,'sin_ubicar',-delta);
      perform private.haiku_stock_ajustar(articulo.codigo,destino,delta);
    elsif delta=0 and p_accion='conteo' then
      perform private.haiku_stock_ajustar(articulo.codigo,destino,0);
    end if;
    insert into private.haiku_stock_traslados
      (codigo,origen,destino,cantidad,motivo,autor,accion,referencia_externa,fecha_movimiento,responsable)
    values (articulo.codigo,case when delta<0 then origen end,case when p_accion<>'salida' then destino end,
      case when p_accion='conteo' then linea.valor::bigint else abs(delta) end,coalesce(nullif(motivo,''),initcap(p_accion)),
      usuario,p_accion,referencia_externa,fecha_movimiento,responsable);
    origen := p_datos->>'origen';
  end loop;
  insert into private.haiku_stock_operaciones values (p_solicitud,usuario,p_accion,p_datos);
end $$;

commit;
