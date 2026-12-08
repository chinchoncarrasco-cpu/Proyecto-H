-- Un comprobante de servicio puede registrarse antes de identificar el cargo.
-- La fecha de ingreso se usa sólo para un comprobante tomado del bloque del Libro.
create or replace function public.haiku_pagos_servicio_sin_fecha_v1(
  p_reserva_id uuid, p_estadia_id uuid
) returns jsonb
language plpgsql security invoker
set search_path = pg_catalog
as $$
declare
  v_ingreso date;
  v_pagos jsonb;
  v_cargos jsonb;
begin
  if auth.uid() is null or not private.haiku_tiene_permiso('pagos.ver') then
    raise exception 'Sin permiso para consultar pagos' using errcode = '42501';
  end if;

  select e.fecha_ingreso into v_ingreso
  from public.reserva_estadias e join public.reservas r on r.id=e.reserva_id
  where e.id=p_estadia_id and e.reserva_id=p_reserva_id
    and e.estado_estadia not in ('cancelada','no_show')
    and r.estado_reserva not in ('cancelada','no_show');
  if not found then raise exception 'La estadía ya no está disponible'; end if;

  with fuentes as (
    select p.id, p.monto, p.medio_pago, p.fecha_pago,
      coalesce(nullif(p.datos_origen->>'concepto',''),'Servicio') as concepto,
      p.datos_origen->>'fuente_fecha_pago' as fuente_fecha,
      p.monto - coalesce((select sum(d.monto) from public.pagos d
        where d.pago_origen_id=p.id and d.tipo_movimiento='devolucion' and d.estado='confirmado'),0)
      - coalesce((select sum(case when m.id=p.id then a.monto_aplicado else -a.monto_aplicado end)
        from public.pago_aplicaciones a join public.pagos m on m.id=a.pago_id
        where m.estado='confirmado' and (m.id=p.id or
          m.pago_origen_id=p.id and m.tipo_movimiento='devolucion')),0) as disponible
    from public.pagos p
    where p.reserva_id=p_reserva_id and p.tipo_movimiento='pago'
      and p.estado='confirmado' and p.etapa_operativa='otro' and p.moneda='CLP'
      and p.datos_origen->>'destino_pago_pendiente'='true'
      and (p.datos_origen->>'estadia_id'=p_estadia_id::text
        or (p.datos_origen->>'estadia_id' is null and
            (select count(*) from public.reserva_estadias e where e.reserva_id=p_reserva_id)=1))
  )
  select coalesce(jsonb_agg(to_jsonb(f) order by f.fecha_pago,f.id),'[]') into v_pagos
  from fuentes f where f.disponible>0;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id',c.cargo_id,'concepto',c.concepto,'saldo',c.saldo_cargo,
    'fecha_servicio',s.fecha_servicio,'hora',s.hora_inicio) order by s.fecha_servicio,s.hora_inicio,c.cargo_id),'[]')
    into v_cargos
  from public.vista_estado_cargos c join public.servicios s on s.id=c.servicio_id
  where c.reserva_id=p_reserva_id and c.estadia_id=p_estadia_id
    and c.estado='activo' and c.tipo_cargo='servicio' and c.saldo_cargo>0;

  return jsonb_build_object('ingreso',v_ingreso,'pagos',v_pagos,'cargos',v_cargos);
end;
$$;

create or replace function public.haiku_registrar_pago_servicio_sin_fecha_v1(
  p_reserva_id uuid, p_estadia_id uuid, p_pago_id uuid, p_concepto text,
  p_monto bigint, p_fecha_pago date, p_medio text, p_comprobante jsonb
) returns jsonb
language plpgsql security invoker
set search_path = pg_catalog
as $$
declare
  v_ingreso date;
  v_fecha date;
  v_folio text := nullif(btrim(p_comprobante->>'folio'),'');
  v_bovtar text := nullif(btrim(p_comprobante->>'bovtar'),'');
  v_codaut text := nullif(btrim(p_comprobante->>'codaut'),'');
  v_glosa text := nullif(btrim(p_comprobante->>'glosa'),'');
  v_token text;
  v_datos jsonb;
  v_pago public.pagos%rowtype;
begin
  if auth.uid() is null or not private.haiku_tiene_permiso('pagos.ver')
    or not private.haiku_tiene_permiso('pagos.registrar')
    or not private.haiku_tiene_permiso('pagos.verificar') then
    raise exception 'Sin permiso para registrar un pago confirmado' using errcode = '42501';
  end if;

  p_concepto := nullif(btrim(p_concepto),'');
  if p_pago_id is null or p_monto is null or p_monto<=0 or p_concepto is null or length(p_concepto)>150 then
    raise exception 'Indica el concepto del servicio y un monto válido';
  end if;
  if p_medio in ('tarjeta_credito','tarjeta_debito','tarjeta_sin_especificar') then
    v_folio:=nullif(regexp_replace(upper(v_folio),'[^0-9A-Z]','','g'),'');
    v_bovtar:=nullif(regexp_replace(upper(v_bovtar),'[^0-9A-Z]','','g'),'');
    if v_folio is null or v_bovtar is null then raise exception 'Indica el folio y el BOVTAR'; end if;
    v_token:='voucher:'||v_folio||':'||v_bovtar;
    v_codaut:=null;
  elsif p_medio in ('webpay_credito','webpay_debito') then
    v_codaut:=nullif(regexp_replace(upper(v_codaut),'[^0-9A-Z]','','g'),'');
    if v_codaut is null then raise exception 'Indica el código de autorización'; end if;
    v_token:='codaut:'||v_codaut;
    v_folio:=null; v_bovtar:=null;
  elsif p_medio in ('transferencia','efectivo') then
    if p_medio='transferencia' and v_glosa is null then raise exception 'Indica la glosa de la transferencia'; end if;
    v_folio:=null; v_bovtar:=null; v_codaut:=null;
  else
    raise exception 'Selecciona un medio de pago válido';
  end if;

  -- Usa las mismas llaves que los triggers financieros del Libro.
  perform pg_advisory_xact_lock(('x'||substr(md5('reserva_finanzas:'||p_reserva_id::text),1,16))::bit(64)::bigint);
  if v_token is not null then
    perform pg_advisory_xact_lock(('x'||substr(md5('pago_identificador:'||v_token),1,16))::bit(64)::bigint);
  end if;

  select e.fecha_ingreso into v_ingreso
  from public.reserva_estadias e join public.reservas r on r.id=e.reserva_id
  where e.id=p_estadia_id and r.id=p_reserva_id and e.estado_estadia not in ('cancelada','no_show')
    and r.estado_reserva not in ('cancelada','no_show');
  if not found then raise exception 'La estadía ya no está disponible'; end if;

  if p_fecha_pago is null and p_comprobante->>'fecha_ingreso_esperada' is distinct from v_ingreso::text then
    raise exception 'La fecha de ingreso cambió. Reabre la ficha y verifica la fecha del Libro';
  end if;
  v_fecha:=coalesce(p_fecha_pago,v_ingreso);
  if v_fecha>(now() at time zone 'America/Santiago')::date then
    raise exception 'La fecha del pago no puede estar en el futuro';
  end if;

  v_datos:=jsonb_strip_nulls(jsonb_build_object(
    'contexto','pago_servicio_sin_fecha','estadia_id',p_estadia_id,'concepto',p_concepto,
    'destino_pago_pendiente',true,'bovtar',v_bovtar,
    'fuente_fecha_pago',case when p_fecha_pago is null then 'ingreso_libro' else 'comprobante' end));
  select * into v_pago from public.pagos where id=p_pago_id;
  if found then
    if v_pago.estado='confirmado' and v_pago.reserva_id=p_reserva_id and v_pago.monto=p_monto and v_pago.medio_pago=p_medio
      and (v_pago.fecha_pago at time zone 'America/Santiago')::date=v_fecha
      and v_pago.folio is not distinct from v_folio and v_pago.bove is not distinct from v_bovtar
      and v_pago.codigo_autorizacion is not distinct from v_codaut
      and v_pago.referencia_externa is not distinct from v_glosa
      and (v_pago.datos_origen-'destino_pago_pendiente') @> (v_datos-'destino_pago_pendiente') then
      return jsonb_build_object('pago_id',p_pago_id,'reintento',true);
    end if;
    raise exception 'El registro cambió. Vuelve a abrir la ficha';
  end if;

  if exists (
    select 1 from public.pagos p
    where p.estado<>'anulado' and p.tipo_movimiento='pago' and (
       (v_codaut is not null and regexp_replace(upper(p.codigo_autorizacion),'[^0-9A-Z]','','g')=v_codaut)
       or (v_folio is not null and regexp_replace(upper(p.folio),'[^0-9A-Z]','','g')=v_folio
         and regexp_replace(upper(coalesce(p.datos_origen->>'bovtar',p.bove)),'[^0-9A-Z]','','g')=v_bovtar)
       or (p_medio='transferencia' and p.reserva_id=p_reserva_id and p.medio_pago=p_medio
         and p.monto=p_monto and (p.fecha_pago at time zone 'America/Santiago')::date=v_fecha
         and lower(btrim(p.referencia_externa))=lower(v_glosa))
    )
  ) then raise exception 'Este comprobante ya está registrado'; end if;

  insert into public.pagos(id,reserva_id,monto,moneda,tipo_movimiento,
    etapa_operativa,medio_pago,estado,fecha_pago,folio,codigo_autorizacion,bove,
    referencia_externa,observaciones,datos_origen,creado_por,verificado_por,verificado_en)
  values(p_pago_id,p_reserva_id,p_monto,'CLP','pago','otro',p_medio,'confirmado',
    (v_fecha+time '12:00') at time zone 'America/Santiago',v_folio,v_codaut,v_bovtar,
    v_glosa,'Pago de servicio por asociar · '||p_concepto,v_datos,auth.uid(),auth.uid(),now());
  return jsonb_build_object('pago_id',p_pago_id,'reintento',false);
end;
$$;

create or replace function public.haiku_asociar_pago_servicio_sin_fecha_v1(
  p_reserva_id uuid, p_estadia_id uuid, p_pago_id uuid, p_cargo_id uuid,
  p_disponible_esperado bigint, p_saldo_esperado bigint
) returns jsonb
language plpgsql security invoker
set search_path = pg_catalog
as $$
declare
  v_detalle jsonb;
  v_disponible bigint;
  v_saldo bigint;
  v_monto bigint;
begin
  if auth.uid() is null or not private.haiku_tiene_permiso('pagos.registrar')
    or not private.haiku_tiene_permiso('pagos.verificar') then
    raise exception 'Sin permiso para asociar pagos' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(('x'||substr(md5('reserva_finanzas:'||p_reserva_id::text),1,16))::bit(64)::bigint);
  v_detalle:=public.haiku_pagos_servicio_sin_fecha_v1(p_reserva_id,p_estadia_id);
  select (item->>'disponible')::bigint into v_disponible
  from jsonb_array_elements(v_detalle->'pagos') item where item->>'id'=p_pago_id::text;
  select (item->>'saldo')::bigint into v_saldo
  from jsonb_array_elements(v_detalle->'cargos') item where item->>'id'=p_cargo_id::text;
  if v_disponible is null or v_saldo is null
    or v_disponible is distinct from p_disponible_esperado
    or v_saldo is distinct from p_saldo_esperado then
    raise exception 'El pago o el saldo cambió. Revisa el detalle y vuelve a intentarlo';
  end if;

  v_monto:=least(v_disponible,v_saldo);
  insert into public.pago_aplicaciones(pago_id,cargo_id,monto_aplicado)
  values(p_pago_id,p_cargo_id,v_monto)
  on conflict(pago_id,cargo_id) do update
    set monto_aplicado=public.pago_aplicaciones.monto_aplicado+excluded.monto_aplicado;
  if v_monto=v_disponible then
    update public.pagos
    set datos_origen=datos_origen||'{"destino_pago_pendiente":false}'::jsonb
    where id=p_pago_id;
  end if;
  return jsonb_build_object('aplicado',v_monto,'disponible',v_disponible-v_monto,'saldo_cargo',v_saldo-v_monto);
end;
$$;

revoke all on function public.haiku_pagos_servicio_sin_fecha_v1(uuid,uuid) from public,anon;
revoke all on function public.haiku_registrar_pago_servicio_sin_fecha_v1(uuid,uuid,uuid,text,bigint,date,text,jsonb) from public,anon;
revoke all on function public.haiku_asociar_pago_servicio_sin_fecha_v1(uuid,uuid,uuid,uuid,bigint,bigint) from public,anon;
grant execute on function public.haiku_pagos_servicio_sin_fecha_v1(uuid,uuid) to authenticated;
grant execute on function public.haiku_registrar_pago_servicio_sin_fecha_v1(uuid,uuid,uuid,text,bigint,date,text,jsonb) to authenticated;
grant execute on function public.haiku_asociar_pago_servicio_sin_fecha_v1(uuid,uuid,uuid,uuid,bigint,bigint) to authenticated;
