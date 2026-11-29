begin;

-- La tarifa del Libro usa el mismo cambio financiero de alojamiento de Haku.
-- El ajuste y el abono seleccionado se guardan en la transacción del Libro.
create function private.haiku_libro_validar_estadia_airbnb_v1(p_reserva uuid,p_datos jsonb)
returns void language plpgsql security invoker set search_path='' as $$
begin
  if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(p_reserva::text,0)) then
    raise exception 'La reserva tiene otra operación financiera en curso. Vuelve a preparar' using errcode='HLC01';
  end if;
  perform 1 from public.reservas r join public.reserva_estadias e on e.reserva_id=r.id
    join public.cabanas c on c.id=e.cabana_id
    where r.id=p_reserva and e.id=(p_datos->>'estadia_id')::uuid and r.grupo_reserva_id is null
      and r.estado_reserva not in ('cancelada','no_show') and e.estado_estadia not in ('cancelada','no_show')
      and e.tipo_estadia='alojamiento' and e.fecha_ingreso=(p_datos->>'ingreso')::date
      and e.fecha_salida=(p_datos->>'salida')::date and c.numero=(p_datos->>'cabana')::integer
      and (select count(*) from public.reserva_estadias x where x.reserva_id=r.id
        and x.estado_estadia not in ('cancelada','no_show'))=1
    for update of r,e nowait;
  if not found then
    raise exception 'Cambió la estadía de alojamiento Airbnb. Vuelve a comparar el Libro' using errcode='HLC01';
  end if;
exception when lock_not_available then
  raise exception 'La reserva está siendo actualizada. Vuelve a preparar' using errcode='HLC01';
end;
$$;

create function private.haiku_libro_tarifa_airbnb_v1(p_item jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  v_reserva uuid := (p_item->>'reserva_id')::uuid;
  v_objetivo bigint := (p_item->>'total_objetivo')::bigint;
  v_total bigint;
  v_pagado bigint;
  v_saldo bigint;
  v_plan jsonb;
begin
  if auth.uid() is null or private.haiku_tiene_permiso('reservas.editar') is distinct from true
     or private.haiku_tiene_permiso('pagos.ver') is distinct from true
     or private.haiku_tiene_permiso('pagos.registrar') is distinct from true then
    raise exception 'Sin permiso para editar la tarifa de alojamiento' using errcode='42501';
  end if;
  if v_objetivo is null or v_objetivo <= 0 or nullif(p_item->'origen'->>'hoja','') is null
     or nullif(p_item->'origen'->>'celda','') is null or coalesce(p_item->>'version_libro','') !~ '^[0-9A-Fa-f]{64}$' then
    raise exception 'Falta el total o el origen de la tarifa Airbnb en el Libro' using errcode='HLC01';
  end if;
  perform private.haiku_libro_validar_estadia_airbnb_v1(v_reserva,p_item);
  select total_alojamiento,pagado_alojamiento,saldo_alojamiento into v_total,v_pagado,v_saldo
  from public.vista_saldos_alojamiento_reserva where reserva_id=v_reserva;
  if not found or v_total is distinct from (p_item->>'total_actual')::bigint
     or v_pagado is distinct from (p_item->>'pagado_actual')::bigint
     or v_saldo is distinct from (p_item->>'saldo_actual')::bigint or v_pagado > v_objetivo then
    raise exception 'La tarifa o el saldo cambiaron. Vuelve a comparar el Libro' using errcode='HLC01';
  end if;
  v_plan := private.haiku_plan_total_financiero_v3(v_reserva,v_objetivo);
  perform public.haiku_cambiar_totales_lote_v1(jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
    'reserva_id',v_reserva,'total_actual',v_total,'total_objetivo',v_objetivo,'firma_iva',v_plan->>'firma'))));
  return jsonb_build_object('tipo','tarifa_airbnb_libro','item_id',p_item->>'item_id','reserva_id',v_reserva,
    'estadia_id',p_item->>'estadia_id','total_anterior',v_total,'total_nuevo',v_objetivo,
    'origen_libro',p_item->'origen','version_libro',p_item->>'version_libro');
end;
$$;

create function private.haiku_libro_validar_pago_airbnb_v1(p_reserva uuid,p_argumentos jsonb,p_origen jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare
  v_tarifa jsonb := p_origen->'tarifa_airbnb_libro_v1';
  v_monto bigint := (p_argumentos->>'p_monto')::bigint;
  v_total bigint;
  v_saldo bigint;
begin
  if p_argumentos->>'p_medio_pago' is distinct from 'airbnb_prepaid_card'
     or p_argumentos->>'p_modo_aplicacion' is distinct from 'alojamiento'
     or p_origen->>'tipo_movimiento' is distinct from 'alojamiento'
     or p_origen ? 'distribucion_manual' or (v_tarifa->>'total')::bigint is distinct from v_monto then
    raise exception 'El pago Airbnb no corresponde al total de alojamiento del Libro' using errcode='HLC01';
  end if;
  perform private.haiku_libro_validar_estadia_airbnb_v1(p_reserva,v_tarifa);
  select total_alojamiento,saldo_alojamiento into v_total,v_saldo
  from public.vista_saldos_alojamiento_reserva where reserva_id=p_reserva;
  if v_total is distinct from v_monto or v_saldo is distinct from v_monto then
    raise exception 'Revisa la tarifa Airbnb y el saldo antes de incorporar el pago' using errcode='HLC01';
  end if;
  if exists (select 1 from public.pagos p where p.reserva_id=p_reserva and p.estado<>'anulado'
    and p.tipo_movimiento='pago' and p.medio_pago='airbnb_prepaid_card' and p.moneda='CLP'
    and (p.monto in (v_monto,(v_tarifa->>'total_viajero')::bigint,(v_tarifa->>'ganancias_anfitrion')::bigint)
      or p.datos_origen->'origen_libro'=p_origen->'origen'
      or p.referencia_externa=nullif(p_argumentos->>'p_referencia_externa',''))) then
    raise exception 'Hay un posible pago Airbnb duplicado. Vuelve a comparar el Libro' using errcode='HLC01';
  end if;
end;
$$;

revoke all on function private.haiku_libro_validar_estadia_airbnb_v1(uuid,jsonb),
  private.haiku_libro_tarifa_airbnb_v1(jsonb),private.haiku_libro_validar_pago_airbnb_v1(uuid,jsonb,jsonb)
from public,anon,authenticated;

do $patch$
declare
  cuerpo text := pg_get_functiondef('public.haiku_incorporar_libro_v1(uuid,jsonb)'::regprocedure);
  puntos text[] := array[
    $$('reserva_nueva', 'estadia', 'pago', 'reserva_actualizar', 'pago_actualizar')$$,
    $$  -- Finalmente registra los pagos y resuelve los destinos recien creados.$$,
    $$    v_folio := nullif(btrim(coalesce(v_argumentos ->> 'p_folio', '')), '');$$,
    $$    if v_origen ? 'distribucion_manual' then$$,
    $$    v_pago_id := (v_pago ->> 'pago_id')::uuid;$$
  ];
  reemplazos text[] := array[
    $$('reserva_nueva', 'estadia', 'pago', 'reserva_actualizar', 'pago_actualizar', 'tarifa_airbnb_libro')$$,
    $$  for v_item in select value from jsonb_array_elements(p_items)
      where value->>'tipo'='tarifa_airbnb_libro' order by value->>'reserva_id' loop
    v_resultado := private.haiku_libro_tarifa_airbnb_v1(v_item);
    v_resultados := v_resultados || jsonb_build_array(v_resultado);
    v_actualizaciones := v_actualizaciones + 1;
  end loop;
$$ || puntos[2],
    $$    if v_medio='airbnb_prepaid_card' and v_argumentos->>'p_fecha_pago' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      v_fecha_pago := ((v_argumentos->>'p_fecha_pago')::date + time '12:00') at time zone 'America/Santiago';
    end if;
$$ || puntos[3],
    $$    if v_origen ? 'tarifa_airbnb_libro_v1' then
      perform private.haiku_libro_validar_pago_airbnb_v1(v_reserva_id,v_argumentos,v_origen);
    end if;
$$ || puntos[4],
    $$    if v_origen ? 'tarifa_airbnb_libro_v1' and (
      (v_pago->>'aplicado')::bigint is distinct from v_monto or (v_pago->>'sin_aplicar')::bigint is distinct from 0
    ) then
      raise exception 'El abono Airbnb debe aplicarse íntegramente al alojamiento' using errcode='HLC01';
    end if;
$$ || puntos[5]
  ];
begin
  for i in 1..array_length(puntos,1) loop
    if length(cuerpo)-length(replace(cuerpo,puntos[i],''))<>length(puntos[i]) then
      raise exception 'Punto de incorporación de tarifa Airbnb inesperado (%)',i;
    end if;
    cuerpo := replace(cuerpo,puntos[i],reemplazos[i]);
  end loop;
  execute cuerpo;
end;
$patch$;

commit;
